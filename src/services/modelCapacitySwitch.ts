import { waitWithin } from '../utils/concurrency';
import * as vscode from 'vscode';
import type { AccountsRepository } from '../storage';
import type { RefreshView } from '../application/accounts/quota';
import { maybeAutoSwitchForActiveQuota } from '../application/accounts/quota';
import { isModelCapacityTag, isCodexCapacityInterruption, isCodexQuotaInterruption } from '../domain/codexSessionState';
import { getCapacityHistoryRetentionDays, getCodexManagerConfiguration, normalizeModelCapacityCooldownMinutes, normalizeModelCapacityFailures } from '../infrastructure/config/extensionSettings';
import { getSqliteStateStore, isSqliteBusy } from '../storage/sqliteState';
import { pruneCapacityHistory, recordCapacityFailure } from '../storage/sqliteCapacityHistory';
import { onDidChangeConfiguration } from '../storage/configurationEvents';
import { CrossWindowOperationBusyError, runCrossWindowExclusive } from '../utils/crossWindowOperations';
import { captureSessionAccount, readRecordedSessionAccount } from './sessionRecording';
import { onDidInspectRunningCodexSessions, readRecentRunningCodexSessionIds, observeRunningCodexSession, resolveCodexHome } from './codexSessionResume';
import { publishDashboardRealtime, subscribeDashboardRealtime } from './dashboardRealtime';
import { recordPersistentEvent, toLogRef } from '../utils/persistentLog';

type CapacityFailures = { accountId: string; count: number; seen: string[]; failures?: number[]; retrying?: string[]; terminalOnly?: true; clearedAt?: number };
export const CAPACITY_TAG_TTL_MS = 60 * 60_000;
function capacityCooldownMs(): number {
  return normalizeModelCapacityCooldownMinutes(getCodexManagerConfiguration().get<number>('modelCapacityCooldownMinutes', 60)) * 60_000;
}
function capacityTagsEnabled(): boolean {
  return getCodexManagerConfiguration().get<boolean>('modelCapacityTagsEnabled', true);
}
// The retry service can hold this lease for up to 30 seconds while awaiting
// dispatch confirmation. Give its terminal outcome time to reach the counter.
const CAPACITY_LEASE_WAIT_MS = 40_000;
type CapacityTagEntry = { taggedAt: number; tags: string[] };
type CapacityTagLedger = Record<string, number | CapacityTagEntry>;
function capacityTagEntry(entry: number | CapacityTagEntry): CapacityTagEntry {
  return typeof entry === 'number' ? { taggedAt: entry, tags: ['Capacity'] } : entry;
}
export function isCapacityTagExpired(taggedAt: number, now = Date.now(), cooldown = capacityCooldownMs()): boolean {
  return Number.isFinite(taggedAt) && now - taggedAt >= cooldown;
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
  const now = Date.now(), cooldown = capacityCooldownMs();
  // Counters must expire even when automatic tag storage failed or a manual tag won.
  for (const counterKey of store.keys('model-capacity')) {
    let identity: unknown;
    try { identity = JSON.parse(counterKey); } catch { continue; }
    if (!Array.isArray(identity) || identity[0] !== home) continue;
    const counter = store.get<CapacityFailures>('model-capacity', counterKey);
    if (!counter || !canUseAccount(counter.accountId)) continue;
    const failures = recentCapacityFailures(counter, now, cooldown);
    if (counter.count !== failures.length) store.set('model-capacity', counterKey, { ...counter, failures, count: failures.length });
  }
  for (const [accountId, entry] of Object.entries(ledger)) {
    if (!canUseAccount(accountId)) continue;
    const owned = capacityTagEntry(entry);
    const counter = store.get<CapacityFailures>('model-capacity', JSON.stringify([home, accountId]));
    const taggingEnabled = capacityTagsEnabled();
    if ((!taggingEnabled || !counter?.failures) && !isCapacityTagExpired(owned.taggedAt, now, cooldown)) continue;
    const count = taggingEnabled ? counter?.count ?? 0 : 0;
    const nextTag = `C${count}`;
    const result = await setCapacityTag(repo, view, accountId, count, id => canUseAccount(id) && (!count || capacityTagsEnabled()), owned.tags, (_tagged, collision) => {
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
function recentCapacityFailures(counter: CapacityFailures | undefined, now = Date.now(), cooldown = capacityCooldownMs()): number[] {
  return (counter?.terminalOnly && Array.isArray(counter.failures) ? counter.failures : [])
    .filter(time => Number.isFinite(time) && !isCapacityTagExpired(time, now, cooldown));
}

/** Clear restrictions while keeping history and duplicate fences for old failures. */
export async function clearModelCapacityTags(repo: AccountsRepository): Promise<{ cleared: number; failed: number; errors: string[] }> {
  const home = resolveCodexHome();
  return runCrossWindowExclusive(`model-capacity:${home}`, 'Clear capacity tags', async () => {
    const store = getSqliteStateStore();
    if (!store) throw new Error('Capacity storage is unavailable. No tags were cleared.');
    const key = JSON.stringify([home]);
    const accounts = await waitWithin(repo.listAccounts(), 5000, 'Accounts could not be read. No capacity tags were cleared.');
    const errors: string[] = [];
    let cleared = 0, failed = 0;
    const deadline = Date.now() + 15_000;
    for (const account of accounts) {
      if (Date.now() >= deadline) { failed += accounts.length - cleared - failed; errors.push('Time limit reached; remaining accounts were kept unchanged.'); break; }
      try {
        if (resolveCodexHome() !== home) throw new Error('Codex home changed. Remaining tags were kept.');
        const tags = account.tags ?? [];
        const next = tags.filter(tag => !isModelCapacityTag(tag));
        if (next.length !== tags.length) await waitWithin(repo.setAccountTags(account.id, next, tags), 5000, 'A capacity tag update was not confirmed. Refresh before retrying.');
        const counterKey = JSON.stringify([home, account.id]);
        const previous = store.get<CapacityFailures>('model-capacity', counterKey) ?? store.get<CapacityFailures>('model-capacity', key);
        store.set('model-capacity', counterKey, { accountId: account.id, count: 0, failures: [], seen: previous?.accountId === account.id ? previous.seen : [], terminalOnly: true, clearedAt: Date.now() });
        const ledger = store.get<CapacityTagLedger>('model-capacity-tags', key) ?? {};
        delete ledger[account.id];
        store.set('model-capacity-tags', key, ledger);
        cleared++;
      } catch (error) {
        failed++;
        if (errors.length < 10) errors.push(error instanceof Error ? error.message : String(error));
      }
    }
    return { cleared, failed, errors };
  });
}

export function countModelCapacityOutcome(previous: CapacityFailures | undefined, accountId: string, eventId: string, capacity: boolean | undefined): CapacityFailures {
  const state: CapacityFailures = previous?.accountId === accountId && Number.isSafeInteger(previous.count) && previous.count >= 0 && Array.isArray(previous.seen) && previous.seen.every(id => typeof id === 'string') ? previous : { accountId, count: 0, seen: [] };
  // Old counters mixed terminal failures and retry notices. Retain the
  // terminal duplicate fence, but do not authorize switching from old totals.
  const seen = Array.isArray(state.retrying) ? state.seen.filter(id => !state.retrying?.includes(id)) : state.seen;
  if (state.terminalOnly && seen.includes(eventId)) return state;
  const now = Date.now();
  const recent = recentCapacityFailures(state, now);
  let failures = recent;
  if (!seen.includes(eventId)) {
    if (capacity === true) failures = [...recent, now].slice(-1000);
    else if (capacity === false) failures = [];
  }
  return {
    accountId, count: failures.length, failures, ...(state.clearedAt ? { clearedAt: state.clearedAt } : {}),
    seen: [...new Set([...seen, eventId])].slice(-512), terminalOnly: true
  };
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
  const capacityRetryEvidence = new Set<string>();
  const historyRetries = new Map<string, NodeJS.Timeout>();
  let disposed = false, revision = 0, queued = 0;
  let pending = Promise.resolve();
  const saveHistory = (accountId: string, eventId: string, at: number, message: string, attempt = 0): void => {
    if (disposed || historyRetries.has(eventId)) return;
    try {
      const store = getSqliteStateStore();
      if (!store) throw new Error('Capacity history storage is unavailable.');
      recordCapacityFailure(store, accountId, eventId, at, message);
    } catch (error) {
      if (attempt < 2 && historyRetries.size < 128 && isSqliteBusy(error)) {
        const timer = setTimeout(() => {
          historyRetries.delete(eventId);
          saveHistory(accountId, eventId, at, message, attempt + 1);
        }, 250 * (attempt + 1));
        timer.unref?.();
        historyRetries.set(eventId, timer);
      } else console.warn('[codexManager] Capacity history could not save a failure', error);
    }
  };
  let historyCleanupAt = 0, lastRetention: number | undefined;
  let expiryInFlight: Promise<unknown> | undefined;
  const expire = () => {
    const days = getCapacityHistoryRetentionDays(getCodexManagerConfiguration());
    if (days !== lastRetention || Date.now() >= historyCleanupAt) {
      try {
        const store = getSqliteStateStore();
        if (store) pruneCapacityHistory(store, days);
        lastRetention = days;
        historyCleanupAt = Date.now() + 60 * 60_000;
      } catch (error) { console.warn('[codexManager] Capacity history cleanup deferred', error); }
    }
    if (expiryInFlight) return;
    expiryInFlight = expireCapacityTags(repo, view, resolveCodexHome(), canUseAccount).catch(error => {
      if (error instanceof CrossWindowOperationBusyError)
        recordPersistentEvent("debug", "auto-switch", "Capacity tag expiry deferred", { reason: "maintenance-in-progress" });
      else recordPersistentEvent("warning", "auto-switch", "Capacity tag expiry failed", undefined, error);
    }).finally(() => { expiryInFlight = undefined; });
  };
  const expiryTimer = setInterval(expire, 60_000);
  expiryTimer.unref?.();
  expire();
  const enabled = () => {
    const config = getCodexManagerConfiguration();
    return config.get<boolean>('autoSwitchEnabled', true) && config.get<boolean>('modelCapacityAutoSwitchEnabled', true);
  };
  const stop = subscribeDashboardRealtime(message => {
    if (disposed || message.type !== 'dashboard:codex-session-live' || message.state.deviceId || message.state.provider === 'claude') return;
    const state = message.state, home = resolveCodexHome();
    const accountId = readRecordedSessionAccount(state.streamId, home) ?? sources.get(state.streamId)?.accountId ?? captureSessionAccount();
    if (!accountId || !Number.isSafeInteger(state.updatedAt) || state.updatedAt < startedAt || state.updatedAt > Date.now() + 5 * 60_000) return;
    if (!sources.has(state.streamId)) {
      sources.set(state.streamId, { home, accountId });
      if (sources.size > 512) sources.delete(sources.keys().next().value!);
    }
    const source = sources.get(state.streamId)!;
    if (source.home !== home || source.accountId !== accountId) return;
    const activeAccount = captureSessionAccount() === accountId;
    const eventId = JSON.stringify([state.sessionId, state.turnId ?? state.streamId]);
    const retryEvidenceKey = `${home}:${state.sessionId}:${state.turnId ?? state.streamId}`;
    const live = state.status === 'running' || state.status === 'starting';
    if (live && activeAccount) revision++;
    const failure = JSON.stringify([state.error, state.messages.filter(item => item.kind === 'error' && (live ? item.status === 'inProgress' : true))]);
    const capacity = (live || state.status === 'failed') && !isCodexQuotaInterruption(failure) &&
      (isCodexCapacityInterruption(failure) || capacityRetryEvidence.has(retryEvidenceKey));
    if (live ? !capacity : state.status !== 'failed' && state.status !== 'completed') return;
    const retryMessage = state.messages.find(item => item.kind === 'error' && item.status === 'inProgress' && isCodexCapacityInterruption(JSON.stringify(item)));
    const observationId = live ? JSON.stringify(['retry', eventId, retryMessage?.id]) : eventId;
    if (observed.has(observationId)) return;
    if (capacity) {
      if (live) capacityRetryEvidence.add(retryEvidenceKey);
      // Keep only a safe diagnostic. Provider payloads can include private details.
      const message = /\b(?:server|provider)[_ -]*(?:is[_ -]*)?(?:server[_ -]*)?overloaded\b/i.test(failure)
        ? 'Server overloaded' : 'Selected model is at capacity';
      saveHistory(accountId, live ? observationId : eventId, state.updatedAt, message);
    }
    if (live || !canUseAccount(accountId)) return;
    const policyEnabled = enabled();
    const taggingEnabled = capacityTagsEnabled();
    observed.add(observationId); if (observed.size > 512) observed.delete(observed.values().next().value!);
    const epoch = ++revision;
    if (queued >= 128) { observed.delete(observationId); warn('Model-capacity recovery is busy. This failure was not counted; no switch was requested.'); return; }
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
      if (previous?.clearedAt && state.updatedAt <= previous.clearedAt) return;
      const tagLedger = () => store.get<CapacityTagLedger>('model-capacity-tags', key) ?? {};
      const outcome: boolean | undefined = capacity
        ? ((policyEnabled && enabled()) || (taggingEnabled && capacityTagsEnabled()) ? true : undefined)
        : state.status === 'completed' || state.status === 'failed' ? false : undefined;
      const next = countModelCapacityOutcome(previous, accountId, eventId, outcome);
      if (!live) capacityRetryEvidence.delete(retryEvidenceKey);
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
      if (capacity || previous?.count) recordPersistentEvent('debug', 'auto-switch', 'Model capacity count evaluated', {
        sessionRef: toLogRef(state.sessionId), turnRef: toLogRef(state.turnId), accountRef: toLogRef(accountId),
        capacity, status: state.status, previousCount: previous?.count ?? 0, count: next.count, threshold,
        switchingEnabled: policyEnabled && enabled(), taggingEnabled, activeAccount
      });
      if (outcome !== true || disposed || !canUseAccount(accountId) || !next.count) return;
      if (taggingEnabled && capacityTagsEnabled()) try {
        const tags = tagLedger();
        const owned = tags[accountId] === undefined ? undefined : capacityTagEntry(tags[accountId]);
        const wasManaged = !!owned;
        const tagged = await setCapacityTag(repo, view, accountId, next.count, id => capacityTagsEnabled() && home === resolveCodexHome() && captureSessionAccount() === accountId && canUseAccount(id), owned?.tags, (alreadyTagged, collision) => {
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
      if (!policyEnabled || !enabled() || next.count < threshold) return;
      const needed = () => !disposed && epoch === revision && enabled() && recentCapacityFailures(next).length >= normalizeModelCapacityFailures(getCodexManagerConfiguration().get<number>('modelCapacityFailureCount', 3)) && home === resolveCodexHome() && captureSessionAccount() === accountId;
      if (!needed()) return;
      if (!activeAccount) return;
      const reportDeferred = () => warn('Model capacity threshold reached. Automatic switching was deferred by account availability, ownership or lock rules. The capacity failure was saved for recovery.');
      let scheduled = false;
      const switched = await maybeAutoSwitchForActiveQuota(repo, view, { source: "terminal-model-capacity-failure", canUseAccount, modelCapacityAccountId: accountId, capacityStillNeeded: needed,
        onSwitchScheduled: completion => { scheduled = true; void completion.then(result => { if (!result && needed()) reportDeferred(); }); }
      });
      if (!switched && !scheduled) reportDeferred();
    }, { background: true, waitMs: CAPACITY_LEASE_WAIT_MS })).catch(error => {
      observed.delete(observationId);
      console.warn('[codexManager] model capacity recovery could not complete', error);
      warn(error instanceof Error ? error.message : 'Model capacity recovery could not complete. Refresh before retrying.');
    }).finally(() => { queued--; });
  });
  const changed = onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('codexManager.modelCapacityCooldownMinutes')) expire();
    if (event.affectsConfiguration('codexManager.modelCapacityFailureCount')) {
      if (queued >= 128) { warn('Model-capacity recovery is busy. The new threshold was saved; switching will be checked on the next failure.'); return; }
      const accountId = captureSessionAccount(), home = resolveCodexHome(), epoch = ++revision;
      if (!accountId) return;
      queued++;
      pending = pending.then(() => runCrossWindowExclusive(`model-capacity:${home}`, 'Model capacity threshold change', async () => {
        const needed = () => {
          const counter = getSqliteStateStore()?.get<CapacityFailures>('model-capacity', JSON.stringify([home, accountId]));
          const count = recentCapacityFailures(counter).length;
          return !disposed && epoch === revision && enabled() && home === resolveCodexHome() && captureSessionAccount() === accountId && canUseAccount(accountId) && count >= normalizeModelCapacityFailures(getCodexManagerConfiguration().get<number>('modelCapacityFailureCount', 3));
        };
        if (!needed()) return;
        const reportDeferred = () => warn('The saved capacity count meets the new threshold. Switching was deferred by account availability, ownership, lock or running-session rules.');
        let scheduled = false;
        const switched = await maybeAutoSwitchForActiveQuota(repo, view, { source: "capacity-threshold-changed", canUseAccount, modelCapacityAccountId: accountId, capacityStillNeeded: needed,
          onSwitchScheduled: completion => { scheduled = true; void completion.then(result => { if (!result && needed()) reportDeferred(); }); }
        });
        if (!switched && !scheduled) reportDeferred();
      }, { background: true, waitMs: CAPACITY_LEASE_WAIT_MS })).catch(error => warn(error instanceof Error ? error.message : 'The new capacity threshold could not be checked.')).finally(() => { queued--; });
      return;
    }
    if (!event.affectsConfiguration('codexManager.autoSwitchEnabled') && !event.affectsConfiguration('codexManager.modelCapacityAutoSwitchEnabled')) return;
    revision++;
  });
  const inspections = onDidInspectRunningCodexSessions(home => {
    if (disposed || home !== resolveCodexHome()) return;
    for (const id of readRecentRunningCodexSessionIds(home) ?? []) observeRunningCodexSession({ id, title: id, status: 'running' });
  });
  return { dispose() {
    disposed = true; revision++; clearInterval(expiryTimer);
    for (const timer of historyRetries.values()) clearTimeout(timer);
    historyRetries.clear(); stop(); changed.dispose(); inspections.dispose(); sources.clear(); observed.clear();
  } };
}
