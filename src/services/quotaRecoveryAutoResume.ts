import * as vscode from "vscode";
import type { AccountsRepository } from "../storage";
import { accountQuotaAvailability } from "../utils/quotaWindows";
import { waitWithin } from "../utils/concurrency";
import { recordPersistentEvent, runWithDebugOperation, toLogRef } from "../utils/persistentLog";
import { getAccountAutoQueuePolicy, toAutoQueueOrderValue } from "../application/accounts/autoQueueOrder";
import { isAutoQueueSnapshotFresh } from "../domain/autoQueuePolicy";
import { needsWindowReloadForAccount } from "../presentation/workbench/windowRuntimeAccount";
import { autoSwitchSessionProviderForQuota, resolveCodexHome } from "./codexSessionResume";
import { quotaRecoveryPausedText } from '../domain/dashboard/notificationText';
import {
  formatAutoResumeResult,
  isAutoResumeAvailable,
  persistRunningCodexSessions,
  resumePersistedCodexSessions
} from "./codexSessionAutoResume";
import { publishDashboardRealtime, subscribeDashboardRealtime } from "./dashboardRealtime";
import { isCodexQuotaInterruption } from '../domain/codexSessionState';
import { getQuotaIssueKind } from '../utils/quotaIssue';
import { onDidRecordAccountQuotaCheck } from "./quotaCheckCoordination";
import type { CodexManagerAccountRecord } from "../core/types";
import { getSqliteStateStore } from "../storage/sqliteState";
import { onDidChangeConfiguration } from "../storage/configurationEvents";
import { readRecordedSessionAccount } from './sessionRecording';
import { getCodexManagerConfiguration } from '../infrastructure/config/extensionSettings';
import { hasPendingStandaloneQuotaRecovery } from './standaloneQuotaState';

const MAX_RECOVERY_ATTEMPTS = 3;

/** Remember exhaustion across restarts; resume through the existing verified native recovery path. */
export function registerQuotaRecoveryAutoResume(
  context: vscode.ExtensionContext,
  repo: AccountsRepository,
  canUseAccount: (id: string) => boolean,
  selectAfterRejection?: (accountId: string, onSwitchScheduled?: (completion: Promise<boolean>) => void) => Promise<boolean>,
  { observeRejectedTurns = true }: { observeRejectedTurns?: boolean } = {}
): vscode.Disposable {
  let disposed = false,
    running = false,
    dirty = false,
    retryAt = 0;
  let exhaustionHome: string | undefined;
  let observedAccountId: string | undefined;
  const interrupted = new Set<string>();
  const observedFailures = new Set<string>();
  let quotaRefresh: { accountId?: string } | undefined, lastFailureAt = 0;
  let lastFailureAccountId: string | undefined;
  let verifiedReplacementId: string | undefined;
  let selectionAccepted = false;
  let scheduledSelection: Promise<boolean> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let verificationAttempts = 0;
  let retryHome: string | undefined;
  let lastBlocker: string | undefined;
  let exhaustedAccountId: string | undefined;
  const heldSessions = new Set<string>();
  const providerRecoveryAttempts = new Map<string, number>();
  const providerRecoveryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const reportBlocker = (reason: string, accountId?: string) => {
    const key = JSON.stringify([reason, accountId, attempts]);
    if (key === lastBlocker) return;
    lastBlocker = key;
    recordPersistentEvent("debug", "auto-resume", "Quota recovery blocked", { reason, accountRef: toLogRef(accountId), attempts });
  };
  const switchEnabled = () => Boolean(selectAfterRejection) && getCodexManagerConfiguration().get<boolean>('autoSwitchEnabled', true);
  const requestSelection = (accountId: string) => {
    const home = resolveCodexHome();
    const onSwitchScheduled = (completion: Promise<boolean>) => {
      if (scheduledSelection === completion) return;
      scheduledSelection = completion;
      recordPersistentEvent("debug", "auto-resume", "Waiting for quota rejection switch", {
        reason: "auto-switch-delay", accountRef: toLogRef(accountId)
      });
      void completion.then(switched => {
        if (scheduledSelection !== completion) return;
        scheduledSelection = undefined;
        if (disposed || home !== resolveCodexHome() || lastFailureAccountId !== accountId) return;
        recordPersistentEvent("debug", "auto-resume", "Delayed quota rejection switch settled", {
          accountRef: toLogRef(accountId), switched
        });
        selectionAccepted = switched;
        void check();
      });
    };
    const configuredDelay = getCodexManagerConfiguration().get<number>('autoSwitchDelayMinutes', 0);
    return typeof configuredDelay === 'number' && configuredDelay > 0
      ? selectAfterRejection!(accountId, onSwitchScheduled)
      : selectAfterRejection!(accountId);
  };
  const resetRetry = () => {
    attempts = 0;
    verificationAttempts = 0;
    retryAt = 0;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = undefined;
    lastBlocker = undefined;
    heldSessions.clear();
  };
  const scheduleRetry = (reason: string, count = attempts) => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = undefined;
    if (disposed || count >= MAX_RECOVERY_ATTEMPTS) {
      if (!disposed) recordPersistentEvent("debug", "auto-resume", "Quota recovery retry limit reached", { reason, attempts: count });
      return;
    }
    const delay = (vscode.env.appHost === 'node' ? 5_000 : 60_000) * 2 ** Math.max(0, count - 1);
    retryAt = Date.now() + delay;
    const details = { reason, delayMs: delay, dueAt: retryAt, attempts: count, accountRef: toLogRef(observedAccountId) };
    recordPersistentEvent("debug", "auto-resume", "Quota recovery retry scheduled", details);
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      recordPersistentEvent("debug", "auto-resume", "Quota recovery retry timer elapsed", details);
      void check();
    }, delay);
    retryTimer.unref?.();
  };
  const check = async () => {
    if (disposed) return;
    if (running) { dirty = true; return; }
    running = true;
    dirty = false;
    try {
      const home = resolveCodexHome(),
        key = `codexManager.quotaRecovery:${home}`;
      if (retryHome !== home) {
        if (retryHome !== undefined) {
          interrupted.clear(); lastFailureAt = 0; lastFailureAccountId = undefined; verifiedReplacementId = undefined; selectionAccepted = false; scheduledSelection = undefined;
          exhaustedAccountId = undefined;
        }
        retryHome = home; observedAccountId = undefined; resetRetry();
      }
      let pending = context.workspaceState.get<boolean>(key) === true;
      if (!isAutoResumeAvailable()) {
        const needsSelection = switchEnabled() && lastFailureAccountId && !selectionAccepted;
        if (!needsSelection) resetRetry();
        exhaustionHome = undefined;
        interrupted.clear();
        if (pending)
          await waitWithin(
            Promise.resolve(context.workspaceState.update(key, undefined)),
            5_000,
            "Quota recovery state could not be cleared."
          );
        pending = false;
        if (!needsSelection) return;
      }
      if (exhaustionHome === home) {
        await waitWithin(
          Promise.resolve(context.workspaceState.update(key, true)),
          5_000,
          "Quota recovery could not save exhaustion."
        );
        exhaustionHome = undefined;
        pending = true;
      }
      if (interrupted.size) {
        const captured = [...interrupted];
        await persistRunningCodexSessions(context, () => Promise.resolve(captured));
        for (const id of captured) interrupted.delete(id);
        await waitWithin(Promise.resolve(context.workspaceState.update(key, true)), 5_000, 'Session recovery could not be saved.');
        pending = true;
      }
      const accounts = await waitWithin(repo.listAccounts(), 5_000, "Quota recovery could not read accounts.");
      if (disposed || home !== resolveCodexHome()) return;
      const active = accounts.find((account) => account.isActive);
      if (!active || active.enabled === false || !canUseAccount(active.id)) {
        if (pending) reportBlocker(!active ? "no-active-account" : active.enabled === false ? "active-account-disabled" : "active-account-not-owned", active?.id);
        return;
      }
      const switched = observedAccountId !== undefined && observedAccountId !== active.id;
      observedAccountId = active.id;
      const availability = accountQuotaAvailability(active);
      const exhausted = availability === "exhausted" || accountQuotaAvailability({ ...active, quotaError: undefined }) === "exhausted";
      if (exhausted) exhaustedAccountId = active.id;
      else if (availability === "available" && exhaustedAccountId === active.id && !quotaRefresh &&
          (lastFailureAccountId !== active.id || (active.lastQuotaAt ?? 0) >= lastFailureAt) &&
          isAutoQueueSnapshotFresh(toAutoQueueOrderValue(active), getAccountAutoQueuePolicy())) {
        exhaustedAccountId = undefined;
        resetRetry();
        selectionAccepted = true;
      }
      const activeQueue = toAutoQueueOrderValue(active);
      const fresh = isAutoQueueSnapshotFresh(activeQueue, getAccountAutoQueuePolicy());
      // A replacement account must not inherit the failed account's retry delay.
      // This also covers a failure recorded after the active account had already
      // changed, when observedAccountId still points at that same replacement.
      const replacementReady = Boolean(lastFailureAccountId && lastFailureAccountId !== active.id && verifiedReplacementId !== active.id &&
        availability === "available" && !quotaRefresh && !active.resetCreditAttempt &&
        !needsWindowReloadForAccount(active.id) && fresh);
      if (replacementReady) {
        verifiedReplacementId = active.id;
        if (attempts > 0 || retryAt > 0) {
          recordPersistentEvent("debug", "auto-resume", "Quota recovery delay cleared", {
            reason: "replacement-account-ready", accountRef: toLogRef(active.id), previousDueAt: retryAt || undefined
          });
          resetRetry();
        }
        selectionAccepted = true;
      }
      if (Date.now() < retryAt && !switched && !replacementReady) return;
      if (switched) {
        recordPersistentEvent("debug", "auto-resume", "Quota recovery delay cleared", {
          reason: "active-account-changed", accountRef: toLogRef(active.id), previousDueAt: retryAt || undefined
        });
        scheduledSelection = undefined; resetRetry();
      }
      if (switched && isAutoResumeAvailable()) {
        await waitWithin(Promise.resolve(context.workspaceState.update(key, true)), 5_000, 'Account switch recovery could not be saved.');
        pending = true;
      }
      // Failure notifications can arrive before the rejected writer releases its turn.
      if (!scheduledSelection && (pending || !isAutoResumeAvailable()) && lastFailureAt > 0 && lastFailureAccountId === active.id && selectAfterRejection && switchEnabled() && !selectionAccepted && !quotaRefresh) {
        if (attempts >= MAX_RECOVERY_ATTEMPTS) return;
        attempts++;
        scheduleRetry("quota-rejection-selection-pending");
        if (await waitWithin(requestSelection(active.id), 30_000, 'Automatic quota selection is still pending. Saved recovery was retained.')) { selectionAccepted = true; dirty = true; }
        else if (!scheduledSelection && attempts >= MAX_RECOVERY_ATTEMPTS)
          publishDashboardRealtime({ type: 'dashboard:notice', level: 'warning', message: 'Quota switch paused. Check account quota.' });
        return;
      }
      if (!isAutoResumeAvailable()) return;
      const canResume = async () => {
        const latest = (await waitWithin(repo.listAccounts(), 5_000, 'Quota recovery could not verify the active account.'))
          .find(account => account.isActive);
        return !disposed && home === resolveCodexHome() && isAutoResumeAvailable() && latest?.id === active.id &&
          latest.enabled !== false && !latest.resetCreditAttempt && canUseAccount(latest.id) && !needsWindowReloadForAccount(latest.id) &&
          (!quotaRefresh || Boolean(quotaRefresh.accountId && quotaRefresh.accountId !== latest.id)) &&
          (lastFailureAt === 0 || Boolean(lastFailureAccountId && lastFailureAccountId !== latest.id) || (latest.lastQuotaAt ?? 0) >= lastFailureAt) &&
          accountQuotaAvailability(latest) === 'available' && isAutoQueueSnapshotFresh(toAutoQueueOrderValue(latest), getAccountAutoQueuePolicy());
      };
      // Switching starts an account session, which invalidates its pre-switch quota snapshot.
      const needsReplacementCheck = lastFailureAccountId && active.id !== lastFailureAccountId ||
        !observeRejectedTurns && active.sessionStartedAt !== undefined && (active.lastQuotaAt ?? 0) < active.sessionStartedAt;
      if (pending && needsReplacementCheck && !fresh && !quotaRefresh &&
          !active.resetCreditAttempt && !needsWindowReloadForAccount(active.id) && verificationAttempts < MAX_RECOVERY_ATTEMPTS) {
        verificationAttempts++;
        scheduleRetry("replacement-quota-verification", verificationAttempts);
        await waitWithin(Promise.resolve(vscode.commands.executeCommand('codexManager.refreshQuota', active)), 30_000,
          'Replacement quota verification timed out. Saved recovery was retained.');
        if (!observeRejectedTurns && await canResume()) resetRetry();
        dirty = true;
        return;
      }
      // A failed refresh does not erase previously confirmed exhaustion.
      if (exhausted) {
        reportBlocker("quota-exhausted", active.id);
        if (!pending)
          await waitWithin(
            Promise.resolve(context.workspaceState.update(key, true)),
            5_000,
            "Quota recovery could not save its pending state."
          );
        return;
      }
      if (!pending) { lastBlocker = undefined; return; }
      const blocker = heldSessions.size ? "waiting-for-original-runtime-or-dedicated-recovery" :
        scheduledSelection ? "scheduled-switch-pending" :
        attempts >= MAX_RECOVERY_ATTEMPTS ? "retry-limit-reached" :
        quotaRefresh && (!quotaRefresh.accountId || quotaRefresh.accountId === active.id) ? "quota-refresh-pending" :
        lastFailureAt > 0 && (!lastFailureAccountId || lastFailureAccountId === active.id) && (active.lastQuotaAt ?? 0) < lastFailureAt ? "quota-older-than-failure" :
        availability !== "available" ? "quota-unavailable" :
        active.resetCreditAttempt ? "quota-reset-pending" :
        needsWindowReloadForAccount(active.id) ? "host-reload-pending" :
        !fresh ? "quota-stale" : undefined;
      if (blocker) {
        reportBlocker(blocker, active.id);
        return;
      }
      lastBlocker = undefined;
      attempts++;
      scheduleRetry("continuation-result-pending");
      let deferred = false;
      const result = await runWithDebugOperation("auto-resume", "Recover after quota or account change", async () => {
        await persistRunningCodexSessions(context).catch(error => {
          if (observeRejectedTurns) throw error;
          recordPersistentEvent('warning', 'auto-resume', 'Account switch capture deferred; checking saved recovery', undefined, error);
        });
        if (!await canResume()) return undefined;
        return resumePersistedCodexSessions(context, undefined, undefined, async () => {
            const ready = await canResume();
            deferred ||= !ready;
            return ready;
          });
      }, {
        reason: switched ? "active-account-changed" : "verified-quota-available",
        accountRef: toLogRef(active.id), attempt: attempts, observeRejectedTurns
      }, recovery => recovery ? { attempted: recovery.attempted, opened: recovery.opened, failed: recovery.failed.length, deferred } :
        { outcome: "deferred", reason: "account-no-longer-ready" });
      if (!result) return;
      if (result.failed.length && result.failed.every(failure => failure.held)) {
        for (const failure of result.failed) heldSessions.add(failure.sessionId);
        if (retryAt) recordPersistentEvent("debug", "auto-resume", "Quota recovery retry cancelled", {
          reason: "sessions-awaiting-runtime", dueAt: retryAt, held: heldSessions.size, accountRef: toLogRef(active.id)
        });
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = undefined;
        retryAt = 0;
        reportBlocker("waiting-for-original-runtime-or-dedicated-recovery", active.id);
      }
      const paused = result.failed.find(failure => !failure.held);
      const hitRetryLimit = paused && attempts >= MAX_RECOVERY_ATTEMPTS;
      if (hitRetryLimit) recordPersistentEvent('warning', 'auto-resume', 'Quota recovery paused at retry limit', {
        attempts, sessionRef: toLogRef(paused.sessionId), reason: paused.message
      });
      const message = hitRetryLimit
        ? quotaRecoveryPausedText(attempts)
        : formatAutoResumeResult(result);
      if (vscode.env.appHost === 'node') {
        if (message) recordPersistentEvent(result.failed.length ? 'warning' : 'info', 'auto-resume', "Quota recovery outcome", {
          attempted: result.attempted, opened: result.opened, failed: result.failed.length, held: heldSessions.size
        });
        if (message && result.failed.length && (heldSessions.size || attempts >= MAX_RECOVERY_ATTEMPTS))
          publishDashboardRealtime({ type: 'dashboard:notice', level: 'warning', message });
      } else if (message) {
        publishDashboardRealtime({ type: 'dashboard:notice', level: result.failed.length ? 'warning' : 'info', message });
      }
      if (!result.failed.length && !deferred) {
        await waitWithin(
          Promise.resolve(context.workspaceState.update(key, undefined)),
          5_000,
          "Quota recovery completion could not be saved."
        );
        if (retryTimer) {
          clearTimeout(retryTimer);
          recordPersistentEvent("debug", "auto-resume", "Quota recovery retry cancelled", { reason: "recovery-confirmed", attempts, dueAt: retryAt });
        }
        retryTimer = undefined;
      }
    } catch (error) {
      if (attempts < MAX_RECOVERY_ATTEMPTS && Date.now() >= retryAt) {
        scheduleRetry("recovery-check-failed");
        console.warn("[codexManager] quota recovery deferred; saved work retained", error);
      }
    } finally {
      running = false;
      if (dirty && !disposed) queueMicrotask(() => { void check(); });
    }
  };
  const stopQuotaChecks = onDidRecordAccountQuotaCheck((account) => {
    if (!account.isActive || !isAutoResumeAvailable() || !canUseAccount(account.id)) return;
    if (accountQuotaAvailability(account as CodexManagerAccountRecord) === "exhausted") {
      exhaustedAccountId = account.id;
      exhaustionHome = resolveCodexHome();
    }
    void check();
  });
  const stopStorage = getSqliteStateStore()?.subscribe(["accounts", "usage", "state"], topics => {
    if ((heldSessions.size || attempts >= MAX_RECOVERY_ATTEMPTS) && topics?.size === 1 && topics.has("state")) return;
    void check();
  });
  const stopLive = subscribeDashboardRealtime(message => {
    if (message.type !== 'dashboard:codex-session-live' || message.state.deviceId) return;
    if (message.state.provider === 'claude' && ['failed', 'disconnected'].includes(message.state.status)) {
      const detail = JSON.stringify([message.state.error, message.state.messages?.filter(item => item.kind === 'error')]);
      if (isCodexQuotaInterruption(detail) && isAutoResumeAvailable() && !providerRecoveryTimers.has(message.state.sessionId)) {
        const attempts = providerRecoveryAttempts.get(message.state.sessionId) ?? 0;
        if (attempts < 3) {
          providerRecoveryAttempts.set(message.state.sessionId, attempts + 1);
          const timer = setTimeout(() => {
            providerRecoveryTimers.delete(message.state.sessionId);
            void autoSwitchSessionProviderForQuota(message.state.sessionId).catch(error => console.warn('[codexManager] provider quota recovery deferred', error));
          }, 5_000);
          timer.unref?.();
          providerRecoveryTimers.set(message.state.sessionId, timer);
        }
      }
      return;
    }
    if (message.state.provider === 'claude' || message.state.provider === 'antigravity') return;
    if (heldSessions.has(message.state.sessionId) && (message.state.status === 'running' || message.state.status === 'completed')) {
      recordPersistentEvent("debug", "auto-resume", "Held quota recovery will recheck", {
        reason: "live-turn-changed", sessionRef: toLogRef(message.state.sessionId), status: message.state.status
      });
      resetRetry();
      void check();
    }
    if (message.state.status === 'completed') {
      if (observedAccountId && readRecordedSessionAccount(message.state.streamId) === observedAccountId) resetRetry();
      return;
    }
    if (!['failed', 'disconnected'].includes(message.state.status) || (!isAutoResumeAvailable() && !selectAfterRejection)) return;
    const detail = JSON.stringify([message.state.error, message.state.messages?.filter(item => item.kind === 'error')]);
    const quotaRejected = isCodexQuotaInterruption(detail);
    if (!quotaRejected && (!observeRejectedTurns || getQuotaIssueKind({ message: detail, timestamp: Date.now() }) !== 'auth')) return;
    if (!observeRejectedTurns && hasPendingStandaloneQuotaRecovery(resolveCodexHome(), message.state.sessionId)) return;
    if (observedFailures.has(message.state.streamId)) return;
    observedFailures.add(message.state.streamId);
    if (observedFailures.size > 256) observedFailures.delete(observedFailures.values().next().value!);
    if (interrupted.size >= 200) { recordPersistentEvent('warning', 'auto-resume', 'Session recovery queue is full; automatic recovery retained'); return; }
    if (isAutoResumeAvailable()) interrupted.add(message.state.sessionId);
    // A turn can fail after recovery has already acknowledged its start.
    lastFailureAt = Date.now();
    verifiedReplacementId = undefined;
    selectionAccepted = false;
    lastFailureAccountId = readRecordedSessionAccount(message.state.streamId) ?? observedAccountId;
    recordPersistentEvent("debug", "auto-resume", "Turn rejection triggered quota recovery", {
      reason: isCodexQuotaInterruption(detail) ? "quota-rejection" : "credential-rejection",
      sessionRef: toLogRef(message.state.sessionId), accountRef: toLogRef(lastFailureAccountId), status: message.state.status
    });
    if (attempts > 0 && attempts < MAX_RECOVERY_ATTEMPTS && !retryTimer) scheduleRetry("another-turn-rejected");
    if (attempts >= MAX_RECOVERY_ATTEMPTS && lastFailureAccountId === observedAccountId)
      publishDashboardRealtime({ type: 'dashboard:notice', level: 'warning', message: quotaRecoveryPausedText(attempts) });
    if (!quotaRefresh || quotaRefresh.accountId !== observedAccountId) {
      const rejectedAccountId = lastFailureAccountId;
      const refresh = { accountId: rejectedAccountId };
      quotaRefresh = refresh;
      void waitWithin((async () => {
        const active = (await repo.listAccounts()).find(account => account.isActive);
        if (!disposed && active && active.enabled !== false && canUseAccount(active.id) && (!refresh.accountId || refresh.accountId === active.id)) {
          refresh.accountId = active.id;
          lastFailureAccountId = active.id;
          if (selectAfterRejection && switchEnabled() && rejectedAccountId === active.id) {
            if (await requestSelection(active.id)) { selectionAccepted = true; return; }
            if (scheduledSelection) return;
          }
          if (disposed) return;
          await vscode.commands.executeCommand('codexManager.refreshQuota', active);
        }
      })(), 30_000, 'Quota refresh is still pending. Saved recovery will retry.')
        .catch(error => console.warn('[codexManager] quota failure refresh deferred', error))
        .finally(() => { if (quotaRefresh === refresh) quotaRefresh = undefined; void check(); });
    }
    void check();
  });
  const stopConfiguration = onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('codexManager.autoSwitchEnabled')) { resetRetry(); void check(); }
    else if (event.affectsConfiguration('codexManager.autoResumeEnabled') || event.affectsConfiguration('codexManager.autoResumeRuntime') ||
        event.affectsConfiguration('codexManager.codexHome')) { resetRetry(); void check(); }
  });
  void check();
  const timer = setInterval(() => {
    void check();
  }, 60_000);
  timer.unref?.();
  return {
    dispose() {
      disposed = true;
      stopQuotaChecks();
      stopLive();
      stopStorage?.();
      stopConfiguration.dispose();
      clearInterval(timer);
      if (retryTimer) clearTimeout(retryTimer);
    }
  };
}
