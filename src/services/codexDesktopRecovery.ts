import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as path from 'node:path';
import { getSqliteStateStore } from '../storage/sqliteState';
import { runCrossWindowExclusive } from '../utils/crossWindowOperations';
import { publishDashboardRealtime } from './dashboardRealtime';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { waitWithin } from '../utils/concurrency';
import { recordPersistentEvent } from '../utils/persistentLog';
import { discoverWindowsDesktopCodexCli } from './codexCliRuntime';

const execute = promisify(execFile);
const namespace = 'desktop-resume-dispatch';
const key = (home: string, id: string) => JSON.stringify([path.resolve(home), id]);
const monitorLimitMs = 120_000;
const maxMonitors = 30;
const monitoring = new Set<string>();
const warn = (message: string) => publishDashboardRealtime({ type: 'dashboard:notice', level: 'warning', message });
type DesktopDispatch = { dispatchedAt: number; prompt?: string; turnId?: string };

function clearObservedDispatch(identity: string, dispatchedAt: number): void {
  const store = getSqliteStateStore();
  store?.transaction(() => {
    if (store.get<DesktopDispatch>(namespace, identity)?.dispatchedAt === dispatchedAt)
      store.set(namespace, identity, undefined);
  });
}

function saveObservedTurn(identity: string, dispatchedAt: number, turnId: string): void {
  const store = getSqliteStateStore();
  store?.transaction(() => {
    const current = store.get<DesktopDispatch>(namespace, identity);
    if (current?.dispatchedAt === dispatchedAt && !current.turnId)
      store.set(namespace, identity, { ...current, turnId });
  });
}

async function inspectDispatch(home: string, id: string, prompt: string, dispatchedAt: number, signal?: AbortSignal, turnId?: string) {
  const { readDesktopRecoveryTurn } = await import('./codexSessionResume');
  return waitWithin(turnId ? readDesktopRecoveryTurn(home, id, dispatchedAt, prompt, turnId) : readDesktopRecoveryTurn(home, id, dispatchedAt, prompt), 3_000, 'Desktop history is busy.', signal)
    .catch(error => { signal?.throwIfAborted(); recordPersistentEvent('debug', 'desktop-recovery', 'Dispatch history is unavailable', undefined, error); return undefined; });
}

/** The desktop app can own a chat without exposing its native IPC socket to Manager. Keep the standalone view live from its transcript. */
async function monitorDesktopConversation(home: string, id: string, text: string, dispatchedAt: number, turnId?: string): Promise<void> {
  const identity = key(home, id);
  if (monitoring.has(identity)) return;
  if (monitoring.size >= maxMonitors) {
    warn('Desktop recovery monitoring is full. The saved dispatch was kept. Check the original chat for progress.');
    return;
  }
  monitoring.add(identity);
  const streamId = randomUUID();
  const deadline = Date.now() + monitorLimitMs;
  let sequence = 0;
  let lastSignature = '';
  let lastVerified = Date.now();
  let warnedUnavailable = false;
  try {
    const { resolveCodexHome } = await import('./codexSessionResume');
    while ((turnId || Date.now() < deadline) && path.resolve(resolveCodexHome()) === path.resolve(home)) {
      const saved = getSqliteStateStore()?.get<DesktopDispatch>(namespace, identity);
      if (!saved || saved.dispatchedAt !== dispatchedAt) return;
      const turn = await inspectDispatch(home, id, text, dispatchedAt, undefined, turnId);
      if (path.resolve(resolveCodexHome()) !== path.resolve(home)) return;
      if (turn?.status === 'superseded') {
        clearObservedDispatch(identity, dispatchedAt);
        return;
      }
      if (turn && (!turnId || turn.turnId === turnId)) {
        turnId = turn.turnId;
        lastVerified = Date.now();
        warnedUnavailable = false;
        if (!saved.turnId && turn.status === 'running') {
          try { saveObservedTurn(identity, dispatchedAt, turnId); }
          catch (error) { recordPersistentEvent('warning', 'desktop-recovery', 'Accepted desktop turn bookkeeping is still pending', undefined, error); }
        }
        const state = { ...turn, messages: turn.messages.slice(-20) };
        const signature = JSON.stringify(state);
        if (signature !== lastSignature) {
          lastSignature = signature;
          if (turn.status !== 'running') {
            try { clearObservedDispatch(identity, dispatchedAt); }
            catch { warn('The desktop turn ended, but Manager could not clear its saved dispatch. Check the chat before retrying.'); }
          }
          publishDashboardRealtime({
            type: 'dashboard:codex-session-live',
            state: { ...state, sessionId: id, streamId, sequence: ++sequence, updatedAt: Date.now() }
          });
          if (turn.status !== 'running') return;
        }
      }
      if (turnId && !warnedUnavailable && Date.now() - lastVerified >= monitorLimitMs) {
        warnedUnavailable = true;
        warn('Manager confirmed the desktop turn started. Its history is temporarily unavailable. Check the original chat for progress.');
      }
      await delay(warnedUnavailable ? 5_000 : 1_000, undefined, { ref: false });
    }
    if (path.resolve(resolveCodexHome()) !== path.resolve(home)) return;
    warn('Manager could not verify desktop Auto Resume. Check the original chat in ChatGPT. The saved dispatch prevents a duplicate prompt.');
  } catch {
    warn('Manager could not monitor desktop Auto Resume. Check the original chat in ChatGPT.');
  } finally {
    monitoring.delete(identity);
  }
}

export function observeSavedDesktopRecovery(home: string): void {
  const store = getSqliteStateStore();
  if (!store) return;
  for (const [identity, pending] of store.entries<DesktopDispatch>(namespace)) {
    if (!pending?.turnId || !Number.isFinite(pending.dispatchedAt) || monitoring.size >= maxMonitors) continue;
    const ids: unknown = JSON.parse(identity);
    if (!Array.isArray(ids) || ids[0] !== path.resolve(home) || typeof ids[1] !== 'string') continue;
    void monitorDesktopConversation(home, ids[1], pending.prompt ?? 'Continue if not completed', pending.dispatchedAt, pending.turnId);
  }
}

/** Resolve an earlier dispatch from the matching journal turn, including after a reboot. */
export async function reconcileDesktopRecoveryDispatch(home: string, id: string, signal?: AbortSignal): Promise<'running' | 'idle' | 'superseded' | undefined> {
  const identity = key(home, id);
  const pending = getSqliteStateStore()?.get<DesktopDispatch>(namespace, identity);
  if (!pending) return undefined;
  const { toSessionLogRef } = await import('./codexSessionResume');
  const details = { sessionRef: toSessionLogRef(id), dispatchedAt: pending.dispatchedAt };
  if (!Number.isFinite(pending.dispatchedAt)) throw new Error('The saved desktop continuation cannot be verified. Check the original ChatGPT chat before retrying.');
  const prompt = pending.prompt ?? 'Continue if not completed';
  const turn = await inspectDispatch(home, id, prompt, pending.dispatchedAt, signal, pending.turnId);
  signal?.throwIfAborted();
  if (!turn) {
    void monitorDesktopConversation(home, id, prompt, pending.dispatchedAt, pending.turnId);
    throw new Error('A desktop continuation was already dispatched, but its start is unconfirmed. Check the original ChatGPT chat. Recovery was kept to avoid sending a second prompt.');
  }
  recordPersistentEvent('info', 'desktop-recovery', 'Desktop continuation verified in history', { ...details, status: turn.status });
  if (turn.status === 'running') {
    try { saveObservedTurn(identity, pending.dispatchedAt, turn.turnId); }
    catch (error) { recordPersistentEvent('warning', 'desktop-recovery', 'Accepted desktop turn bookkeeping is still pending', undefined, error); }
    void monitorDesktopConversation(home, id, prompt, pending.dispatchedAt, turn.turnId);
    return 'running';
  }
  clearObservedDispatch(identity, pending.dispatchedAt);
  // A later turn now determines whether recovery is necessary.
  if (turn.status === 'superseded') return 'superseded';
  if (turn.status === 'failed') throw new Error(turn.error || 'The desktop continuation failed. The saved dispatch was cleared for recovery to retry.');
  return 'idle';
}

/** Queue through the desktop daemon, preserving its exclusive conversation ownership. */
export async function resumeDesktopConversation(
  home: string, id: string, text: string, signal?: AbortSignal,
  beforeDispatch?: (signal: AbortSignal) => Promise<'running' | 'idle' | undefined>
): Promise<'running' | 'idle' | void> {
  return runCrossWindowExclusive(`codex:desktop-resume:${key(home, id)}`, 'Resume desktop conversation', async leaseSignal => {
    signal = signal ? AbortSignal.any([signal, leaseSignal]) : leaseSignal;
    signal?.throwIfAborted();
    const store = getSqliteStateStore();
    if (!store) throw new Error('Desktop recovery needs durable storage before sending a fallback prompt.');
    const identity = key(home, id);
    const pending = store.get<DesktopDispatch>(namespace, identity);
    if (pending) {
      const earlier = await reconcileDesktopRecoveryDispatch(home, id, signal);
      if (!earlier || earlier === 'superseded')
        throw new Error('The earlier continuation was delivered before a newer turn. Refresh the chat before starting another turn.');
      return earlier;
    }
    if (process.platform !== 'win32') throw new Error('The desktop owner is unavailable. Close the chat in its owning app and retry recovery.');
    // Desktop runs its extracted CLI from LocalAppData. Windows can deny direct
    // execution of the copy inside the Store package.
    let [cli] = await discoverWindowsDesktopCodexCli();
    if (!cli) {
      const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction Stop | Select-Object -First 1 -ExpandProperty InstallLocation"
      ], { windowsHide: true, timeout: 5_000, maxBuffer: 16 * 1024, signal });
      const location = stdout.trim();
      if (!path.isAbsolute(location)) throw new Error('The installed ChatGPT desktop runtime could not be located.');
      cli = path.join(location, 'app', 'resources', 'codex.exe');
    }
    const options = { windowsHide: true, timeout: 10_000, maxBuffer: 128 * 1024, signal, env: { ...process.env, CODEX_HOME: home } };
    signal.throwIfAborted();
    const help = await execute(cli, ['queue', '--help'], options);
    if (!/--resume\b/.test(help.stdout)) throw new Error('Update ChatGPT desktop to use queued Auto Resume. This runtime has no queue --resume command.');
    const current = await beforeDispatch?.(signal);
    signal.throwIfAborted();
    if (current) return current;
    // Persist before dispatch. A lost CLI reply must never replay the queued message.
    const dispatchedAt = Date.now();
    store.set(namespace, identity, { dispatchedAt, prompt: text });
    try {
      const queued = await execute(cli, ['queue', '--thread', id, '--message', text, '--resume'], options);
      if (!/\bQueued message\b/i.test(queued.stdout)) throw new Error('The desktop CLI did not confirm queueing.');
      recordPersistentEvent('info', 'desktop-recovery', 'Desktop daemon accepted queue request', { dispatchAt: dispatchedAt, resumeWarning: Boolean(queued.stderr.trim()) });
    } catch (error) {
      throw new Error(`Desktop fallback outcome requires review. ${error instanceof Error ? error.message : String(error)} The dispatch was retained to prevent duplicate prompts.`);
    }
    // The daemon can acknowledge queueing while declining to start the turn.
    await reconcileDesktopRecoveryDispatch(home, id, signal);
    return undefined;
  });
}
