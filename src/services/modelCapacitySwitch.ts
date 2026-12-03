import { listCodexSessionLiveStates } from './codexSessionLive';
import { waitWithin } from '../utils/concurrency';
import * as vscode from 'vscode';
import type { AccountsRepository } from '../storage';
import type { RefreshView } from '../application/accounts/quota';
import { maybeAutoSwitchForActiveQuota } from '../application/accounts/quota';
import { isModelCapacityTag, isCodexCapacityInterruption, isCodexQuotaInterruption } from '../domain/codexSessionState';
import { getCodexManagerConfiguration, normalizeModelCapacityFailures } from '../infrastructure/config/extensionSettings';
import { getSqliteStateStore } from '../storage/sqliteState';
import { onDidChangeConfiguration } from '../storage/configurationEvents';
import { runCrossWindowExclusive } from '../utils/crossWindowOperations';
import { captureSessionAccount, readRecordedSessionAccount } from './sessionRecording';
import { onDidInspectRunningCodexSessions, readRecentRunningCodexSessionIds, observeRunningCodexSession, readRunningCodexSessionIds, resolveCodexHome } from './codexSessionResume';
import { publishDashboardRealtime, subscribeDashboardRealtime } from './dashboardRealtime';

type CapacityFailures = { accountId: string; count: number; seen: string[]; failures?: number[] };
export const CAPACITY_TAG_TTL_MS = 60 * 60_000;
// The retry service can hold this lease for up to 30 seconds while awaiting
// dispatch confirmation. Give its terminal outcome time to reach the counter.
const CAPACITY_LEASE_WAIT_MS = 40_000;
type CapacityTagEntry = { taggedAt: number; tags: string[] };
type CapacityTagLedger = Record<string, number | CapacityTagEntry>;
function capacityTagEntry(entry: number | CapacityTagEntry): CapacityTagEntry {
  return typeof entry === 'number' ? { taggedAt: entry, tags: ['Capacity'] } : entry;
}
export function isCapacityTagExpired(taggedAt: number, now = Date.now()): boolean {
  return Number.isFinite(taggedAt) && now - taggedAt >= CAPACITY_TAG_TTL_MS;
}

async function setCapacityTag(repo: AccountsRepository, view: RefreshView, accountId: string, count: number, canUseAccount: (id: string) => boolean, ownedTags: string[] = [], beforeAdd?: (alreadyTagged: boolean, collision: boolean) => boolean): Promise<{ saved: boolean; owned: boolean }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const account = (await waitWithin(repo.listAccounts(), 5000, 'Accounts could not be read for the Capacity tag.')).find(item => item.id === accountId);
    if (!account) return { saved: true, owned: false };
    if (!canUseAccount(accountId)) return { saved: false, owned: false };
    const tags = (account.tags ?? []).filter(tag => !ownedTags.includes(tag));
    const collision = tags.some(tag => tag.toLowerCase() === `c${count}`);
    if (count > 0) {
      const alreadyTagged = (account.tags ?? []).some(isModelCapacityTag);
      if (beforeAdd?.(alreadyTagged, collision) === false) return { saved: true, owned: false };
    }
    const next = count > 0 && !collision ? [...tags, `C${count}`] : tags;
    if (next.length === (account.tags ?? []).length && next.every((tag, index) => tag === account.tags?.[index])) return { saved: true, owned: count > 0 && !collision };
    try { await waitWithin(repo.setAccountTags(accountId, next, account.tags ?? []), 5000, 'The Capacity tag save was not confirmed.'); view.refresh(); return { saved: true, owned: count > 0 && !collision }; }
    catch (error) { if (attempt || !/tags changed/i.test(String(error))) throw error; }
  }
  return { saved: false, owned: false };
}

async function expireCapacityTags(repo: AccountsRepository, view: RefreshView, home: string, canUseAccount: (id: string) => boolean): Promise<void> {
  return runCrossWindowExclusive(`model-capacity:${home}`, 'Expire Capacity tags', async () => {
  const store = getSqliteStateStore();
  if (!store) return;
  const key = JSON.stringify([home]);
  const ledger = store.get<CapacityTagLedger>('model-capacity-tags', key) ?? {};
  // Counters must expire even when automatic tag storage failed or a manual tag won.
  for (const counterKey of store.keys('model-capacity')) {
    let identity: unknown;
    try { identity = JSON.parse(counterKey); } catch { continue; }
    if (!Array.isArray(identity) || identity[0] !== home) continue;
    const counter = store.get<CapacityFailures>('model-capacity', counterKey);
    if (!counter || !canUseAccount(counter.accountId)) continue;
    const failures = (Array.isArray(counter.failures) ? counter.failures : []).filter(time => Number.isFinite(time) && !isCapacityTagExpired(time));
    if (counter.count !== failures.length) store.set('model-capacity', counterKey, { ...counter, failures, count: failures.length });
  }
  for (const [accountId, entry] of Object.entries(ledger)) {
    if (!canUseAccount(accountId)) continue;
    const owned = capacityTagEntry(entry);
    const counter = store.get<CapacityFailures>('model-capacity', JSON.stringify([home, accountId]));
    if (!counter?.failures && !isCapacityTagExpired(owned.taggedAt)) continue;
    const count = counter?.count ?? 0;
    const nextTag = `C${count}`;
    const result = await setCapacityTag(repo, view, accountId, count, canUseAccount, owned.tags, (_tagged, collision) => {
      ledger[accountId] = { taggedAt: owned.taggedAt, tags: collision ? owned.tags : [...new Set([...owned.tags, nextTag])] };
      store.set('model-capacity-tags', key, ledger);
      return true;
    });
    if (!result.saved) continue;
    if (count && result.owned) ledger[accountId] = { taggedAt: owned.taggedAt, tags: [nextTag] };
    else delete ledger[accountId];
    store.set('model-capacity-tags', key, ledger);
  }
  }, { background: true });
}
export function countModelCapacityOutcome(previous: CapacityFailures | undefined, accountId: string, eventId: string, capacity: boolean | undefined): CapacityFailures {
  const state = previous?.accountId === accountId && Number.isSafeInteger(previous.count) && previous.count >= 0 && Array.isArray(previous.seen) && previous.seen.every(id => typeof id === 'string') ? previous : { accountId, count: 0, seen: [] };
  if (state.seen.includes(eventId)) return state;
  const now = Date.now();
  const recent = (Array.isArray(state.failures) ? state.failures : []).filter(time => Number.isFinite(time) && !isCapacityTagExpired(time, now));
  const failures = capacity === undefined ? recent : capacity ? [...recent, now].slice(-1000) : [];
  return { accountId, count: failures.length, failures, seen: [...state.seen, eventId].slice(-512) };
}

/** Count terminal attempts once across sessions and reloads, using the normal switch guards. */
export function registerModelCapacitySwitch(repo: AccountsRepository, view: RefreshView, canUseAccount: (id: string) => boolean): vscode.Disposable {
  const warn = (message: string) => {
    if (vscode.env.appHost === 'node') console.warn('[codexManager] model capacity recovery:', message);
    else publishDashboardRealtime({ type: 'dashboard:notice', level: 'warning', message });
  };
  const sources = new Map<string, { home: string; accountId: string }>();
  const startedAt = Date.now();
  const observed = new Set<string>();
  let disposed = false, revision = 0, queued = 0;
  let pending = Promise.resolve();
  const expiryTimer = setInterval(() => { void expireCapacityTags(repo, view, resolveCodexHome(), canUseAccount).catch(error => console.warn('[codexManager] Capacity tag expiry failed', error)); }, 60_000);
  expiryTimer.unref?.();
  void expireCapacityTags(repo, view, resolveCodexHome(), canUseAccount).catch(error => console.warn('[codexManager] Capacity tag expiry failed', error));
  const enabled = () => {
    const config = getCodexManagerConfiguration();
    return config.get<boolean>('autoSwitchEnabled', true) && config.get<boolean>('modelCapacityAutoSwitchEnabled', true);
  };
  const stop = subscribeDashboardRealtime(message => {
    if (disposed || message.type !== 'dashboard:codex-session-live' || message.state.deviceId || message.state.provider === 'claude') return;
    const state = message.state, home = resolveCodexHome();
    const accountId = readRecordedSessionAccount(state.streamId, home) ?? sources.get(state.streamId)?.accountId ?? captureSessionAccount();
    if (!accountId || state.updatedAt < startedAt) return;
    if (!sources.has(state.streamId)) {
      sources.set(state.streamId, { home, accountId });
      if (sources.size > 512) sources.delete(sources.keys().next().value!);
    }
    const source = sources.get(state.streamId)!;
    if (source.home !== home || source.accountId !== accountId || captureSessionAccount() !== accountId) return;
    if (['running', 'starting'].includes(state.status)) { revision++; return; }
    if (!['failed', 'completed', 'cancelled', 'disconnected'].includes(state.status)) return;
    const eventId = JSON.stringify([state.sessionId, state.turnId ?? state.streamId]);
    const failure = JSON.stringify([state.error, state.messages.filter(item => item.kind === 'error')]);
    const capacity = state.status === 'failed' && !isCodexQuotaInterruption(failure) && isCodexCapacityInterruption(failure);
    const policyEnabled = enabled();
    if (observed.has(eventId)) return;
    observed.add(eventId); if (observed.size > 512) observed.delete(observed.values().next().value!);
    const anotherRunning = listCodexSessionLiveStates().some(other => other.sessionId !== state.sessionId && !other.deviceId && ['running', 'starting'].includes(other.status));
    const epoch = ++revision;
    if (queued >= 128) { observed.delete(eventId); warn('Model-capacity recovery is busy. This failure was not counted; no switch was requested.'); return; }
    queued++;
    pending = pending.then(() => runCrossWindowExclusive(`model-capacity:${home}`, 'Model capacity recovery', async () => {
      if (disposed || home !== resolveCodexHome() || captureSessionAccount() !== accountId) return;
      try { await expireCapacityTags(repo, view, home, canUseAccount); }
      catch (error) { console.warn('[codexManager] Capacity tag expiry deferred', error); }
      const store = getSqliteStateStore();
      if (!store) throw new Error('Model capacity recovery could not save its failure count. No account was switched.');
      const key = JSON.stringify([home]);
      const counterKey = JSON.stringify([home, accountId]);
      const previous = store.get<CapacityFailures>('model-capacity', counterKey) ?? store.get<CapacityFailures>('model-capacity', key);
      const tagLedger = () => store.get<CapacityTagLedger>('model-capacity-tags', key) ?? {};
      let outcome: boolean | undefined = policyEnabled && enabled() && capacity;
      if (capacity && policyEnabled && enabled()) {
        const running = anotherRunning || (await waitWithin(readRunningCodexSessionIds(home), 5000, 'Running sessions could not be verified. The model-capacity failure was not counted.')).some(id => id !== state.sessionId);
        if (running) outcome = undefined;
      }
      if (disposed || home !== resolveCodexHome() || captureSessionAccount() !== accountId) return;
      const next = countModelCapacityOutcome(previous, accountId, eventId, outcome);
      if (next === previous) return;
      if (next.count === 0 && outcome !== undefined && canUseAccount(accountId)) {
        const tags = tagLedger();
        const owned = tags[accountId] === undefined ? undefined : capacityTagEntry(tags[accountId]);
        if (owned && state.updatedAt >= owned.taggedAt && (await setCapacityTag(repo, view, accountId, 0, canUseAccount, owned.tags)).saved) {
          delete tags[accountId];
          store.set('model-capacity-tags', key, tags);
        }
      }
      store.set('model-capacity', counterKey, next);
      const threshold = normalizeModelCapacityFailures(getCodexManagerConfiguration().get<number>('modelCapacityFailureCount', 3));
      if (outcome !== true || disposed || !enabled() || !canUseAccount(accountId)) return;
      try {
        const tags = tagLedger();
        const owned = tags[accountId] === undefined ? undefined : capacityTagEntry(tags[accountId]);
        const wasManaged = !!owned;
        const tagged = await setCapacityTag(repo, view, accountId, next.count, id => home === resolveCodexHome() && captureSessionAccount() === accountId && canUseAccount(id), owned?.tags, (alreadyTagged, collision) => {
          if (alreadyTagged && !wasManaged) {
            // A simultaneous manual tag wins the compare-and-set.
            if (Object.hasOwn(tags, accountId)) {
              delete tags[accountId];
              store.set('model-capacity-tags', key, tags);
            }
            return false;
          }
          tags[accountId] = { taggedAt: Date.now(), tags: collision ? owned?.tags ?? [] : [...new Set([...(owned?.tags ?? []), `C${next.count}`])] };
          store.set('model-capacity-tags', key, tags);
          return true;
        });
        if (tagged.saved && tagged.owned && tags[accountId] && capacityTagEntry(tags[accountId]).tags.includes(`C${next.count}`)) {
          tags[accountId] = { taggedAt: capacityTagEntry(tags[accountId]).taggedAt, tags: [`C${next.count}`] };
          store.set('model-capacity-tags', key, tags);
        } else if (tagged.saved && !tagged.owned && tags[accountId]) {
          delete tags[accountId];
          store.set('model-capacity-tags', key, tags);
        }
      } catch (error) {
        warn(`The Capacity tag could not be saved. Existing tags were kept. ${error instanceof Error ? error.message : ''}`);
      }
      if (next.count < threshold) return;
      const switched = await maybeAutoSwitchForActiveQuota(repo, view, { canUseAccount, modelCapacityAccountId: accountId, capacityStillNeeded: () => !disposed && epoch === revision && enabled() && (next.failures ?? []).filter(time => !isCapacityTagExpired(time)).length >= normalizeModelCapacityFailures(getCodexManagerConfiguration().get<number>('modelCapacityFailureCount', 3)) && home === resolveCodexHome() && captureSessionAccount() === accountId });
      if (!switched) warn('Model capacity threshold reached. Automatic switching was deferred by account availability, ownership, lock or running-session rules. The capacity failure was saved for recovery.');
    }, { background: true, waitMs: CAPACITY_LEASE_WAIT_MS })).catch(error => {
      observed.delete(eventId);
      console.warn('[codexManager] model capacity recovery could not complete', error);
      warn(error instanceof Error ? error.message : 'Model capacity recovery could not complete. Refresh before retrying.');
    }).finally(() => { queued--; });
  });
  const changed = onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('codexManager.modelCapacityFailureCount')) {
      if (queued >= 128) { warn('Model-capacity recovery is busy. The new threshold was saved; switching will be checked on the next failure.'); return; }
      const accountId = captureSessionAccount(), home = resolveCodexHome(), epoch = ++revision;
      if (!accountId) return;
      queued++;
      pending = pending.then(() => runCrossWindowExclusive(`model-capacity:${home}`, 'Model capacity threshold change', async () => {
        const needed = () => {
          const counter = getSqliteStateStore()?.get<CapacityFailures>('model-capacity', JSON.stringify([home, accountId]));
          const count = (Array.isArray(counter?.failures) ? counter.failures : []).filter(time => Number.isFinite(time) && !isCapacityTagExpired(time)).length;
          return !disposed && epoch === revision && enabled() && home === resolveCodexHome() && captureSessionAccount() === accountId && canUseAccount(accountId) && count >= normalizeModelCapacityFailures(getCodexManagerConfiguration().get<number>('modelCapacityFailureCount', 3));
        };
        if (!needed()) return;
        const switched = await maybeAutoSwitchForActiveQuota(repo, view, { canUseAccount, modelCapacityAccountId: accountId, capacityStillNeeded: needed });
        if (!switched) warn('The saved capacity count meets the new threshold. Switching was deferred by account availability, ownership, lock or running-session rules.');
      }, { background: true, waitMs: CAPACITY_LEASE_WAIT_MS })).catch(error => warn(error instanceof Error ? error.message : 'The new capacity threshold could not be checked.')).finally(() => { queued--; });
      return;
    }
    if (!event.affectsConfiguration('codexManager.autoSwitchEnabled') && !event.affectsConfiguration('codexManager.modelCapacityAutoSwitchEnabled')) return;
    revision++;
    const store = getSqliteStateStore(), accountId = captureSessionAccount();
    if (!store || !accountId) return;
    try { store.set('model-capacity', JSON.stringify([resolveCodexHome(), accountId]), { accountId, count: 0, seen: [], failures: [] }); }
    catch (error) { console.warn('[codexManager] model capacity counter reset failed', error); }
  });
  const inspections = onDidInspectRunningCodexSessions(home => {
    if (disposed || home !== resolveCodexHome()) return;
    for (const id of readRecentRunningCodexSessionIds(home) ?? []) observeRunningCodexSession({ id, title: id, status: 'running' });
  });
  return { dispose() { disposed = true; revision++; clearInterval(expiryTimer); stop(); changed.dispose(); inspections.dispose(); sources.clear(); observed.clear(); } };
}
