import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as path from 'node:path';
import { getSqliteStateStore } from '../storage/sqliteState';
import { readNativeCodexSessionRunning } from './codexNativeSessionStatus';
import { runCrossWindowExclusive } from '../utils/crossWindowOperations';
import { publishDashboardRealtime } from './dashboardRealtime';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { waitWithin } from '../utils/concurrency';

const execute = promisify(execFile);
const namespace = 'desktop-resume-dispatch';
const key = (home: string, id: string) => JSON.stringify([path.resolve(home), id]);
const monitorLimitMs = 120_000;
const monitoring = new Set<string>();
const warn = (message: string) => publishDashboardRealtime({ type: 'dashboard:notice', level: 'warning', message });

/** The desktop app can own a chat without exposing its native IPC socket to Manager. Keep the standalone view live from its transcript. */
async function monitorDesktopConversation(home: string, id: string, text: string, dispatchedAt: number): Promise<void> {
  const identity = key(home, id);
  if (monitoring.has(identity)) return;
  monitoring.add(identity);
  const streamId = randomUUID();
  const deadline = Date.now() + monitorLimitMs;
  let sequence = 0;
  let turnId: string | undefined;
  let lastSignature = '';
  try {
    const { readDesktopRecoveryTurn, resolveCodexHome } = await import('./codexSessionResume');
    while (Date.now() < deadline && path.resolve(resolveCodexHome()) === path.resolve(home)) {
      const turn = await waitWithin(readDesktopRecoveryTurn(home, id, dispatchedAt, text), 3_000, 'Desktop history is busy.').catch(() => undefined);
      if (path.resolve(resolveCodexHome()) !== path.resolve(home)) return;
      if (turn && (!turnId || turn.turnId === turnId)) {
        turnId = turn.turnId;
        const state = { ...turn, messages: turn.messages.slice(-20) };
        const signature = JSON.stringify(state);
        if (signature !== lastSignature) {
          lastSignature = signature;
          if (turn.status !== 'running') {
            try { getSqliteStateStore()?.set(namespace, identity, undefined); }
            catch { warn('The desktop turn ended, but Manager could not clear its saved dispatch. Check the chat before retrying.'); }
          }
          publishDashboardRealtime({
            type: 'dashboard:codex-session-live',
            state: { ...state, sessionId: id, streamId, sequence: ++sequence, updatedAt: Date.now() }
          });
          if (turn.status !== 'running') return;
        }
      }
      await delay(1_000, undefined, { ref: false });
    }
    if (path.resolve(resolveCodexHome()) !== path.resolve(home)) return;
    if (turnId) publishDashboardRealtime({
      type: 'dashboard:codex-session-live',
      state: { sessionId: id, streamId, turnId, sequence: ++sequence, status: 'disconnected', updatedAt: Date.now(), messages: [] }
    });
    warn('Manager could not verify desktop Auto Resume. Check the original chat in ChatGPT. The saved dispatch prevents a duplicate prompt.');
  } catch {
    warn('Manager could not monitor desktop Auto Resume. Check the original chat in ChatGPT.');
  } finally {
    monitoring.delete(identity);
  }
}

export function hasDesktopRecoveryDispatch(home: string, id: string): boolean {
  return Boolean(getSqliteStateStore()?.get(namespace, key(home, id)));
}

/** Queue through the desktop daemon, preserving its exclusive conversation ownership. */
export async function resumeDesktopConversation(home: string, id: string, text: string, signal?: AbortSignal): Promise<void> {
  return runCrossWindowExclusive(`codex:desktop-resume:${key(home, id)}`, 'Resume desktop conversation', async leaseSignal => {
    signal = signal ? AbortSignal.any([signal, leaseSignal]) : leaseSignal;
    signal?.throwIfAborted();
    const store = getSqliteStateStore();
    if (!store) throw new Error('Desktop recovery needs durable storage before sending a fallback prompt.');
    const identity = key(home, id);
    const pending = store.get<{ dispatchedAt?: number; prompt?: string }>(namespace, identity);
    if (pending) {
      if (pending.dispatchedAt !== undefined) void monitorDesktopConversation(home, id, pending.prompt ?? text, pending.dispatchedAt);
      throw new Error('A desktop continuation was already dispatched. Check the ChatGPT chat before retrying.');
    }
    if (process.platform !== 'win32') throw new Error('The desktop owner is unavailable. Close the chat in its owning app and retry recovery.');
    const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction Stop | Select-Object -First 1 -ExpandProperty InstallLocation"
    ], { windowsHide: true, timeout: 5_000, maxBuffer: 16 * 1024, signal });
    const location = stdout.trim();
    if (!path.isAbsolute(location)) throw new Error('The installed ChatGPT desktop runtime could not be located.');
    const cli = path.join(location, 'app', 'resources', 'codex.exe');
    const options = { windowsHide: true, timeout: 10_000, maxBuffer: 128 * 1024, signal, env: { ...process.env, CODEX_HOME: home } };
    const help = await execute(cli, ['queue', '--help'], options);
    if (!/--resume\b/.test(help.stdout)) throw new Error('Update ChatGPT desktop to use queued Auto Resume. This runtime has no queue --resume command.');
    signal?.throwIfAborted();
    // Persist before dispatch. A lost CLI reply must never replay the queued message.
    const dispatchedAt = Date.now();
    store.set(namespace, identity, { dispatchedAt, prompt: text });
    try {
      const queued = await execute(cli, ['queue', '--thread', id, '--message', text, '--resume'], options);
      if (!/\bQueued message\b/i.test(queued.stdout)) throw new Error('The desktop CLI did not confirm queueing.');
      const nativeRunning = await readNativeCodexSessionRunning(home, id, signal).catch(() => undefined);
      if (nativeRunning === true) {
        getSqliteStateStore()?.set(namespace, identity, undefined);
      } else {
        void monitorDesktopConversation(home, id, text, dispatchedAt);
      }
      if (queued.stderr.trim() || nativeRunning !== true)
        warn('Auto Resume queued a prompt in ChatGPT desktop. Open the original chat there if it does not start.');
    } catch (error) {
      throw new Error(`Desktop fallback outcome requires review. ${error instanceof Error ? error.message : String(error)} The dispatch was retained to prevent duplicate prompts.`);
    }
  });
}
