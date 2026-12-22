import * as vscode from "vscode";
import type { AccountsRepository } from "../storage";
import { accountQuotaAvailability } from "../utils/quotaWindows";
import { waitWithin } from "../utils/concurrency";
import { recordPersistentEvent, runWithDebugOperation, toLogRef } from "../utils/persistentLog";
import { getAccountAutoQueuePolicy, toAutoQueueOrderValue } from "../application/accounts/autoQueueOrder";
import { isAutoQueueSnapshotFresh } from "../domain/autoQueuePolicy";
import { needsWindowReloadForAccount } from "../presentation/workbench/windowRuntimeAccount";
import { onDidCommitAutoSwitch } from "../presentation/workbench/autoSwitchState";
import { resolveCodexHome } from "./codexSessionResume";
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
import { getAutoResumeDelayMs, getCodexManagerConfiguration } from '../infrastructure/config/extensionSettings';
import { hasPendingStandaloneQuotaRecovery, readStandaloneQuotaAuth, standaloneQuotaTokenBinding } from './standaloneQuotaState';

const MAX_RECOVERY_ATTEMPTS = 3;

/** Remember exhaustion across restarts; resume through the existing verified native recovery path. */
export function registerQuotaRecoveryAutoResume(
  context: vscode.ExtensionContext,
  repo: AccountsRepository,
  canUseAccount: (id: string) => boolean,
  selectAfterRejection?: (accountId: string, onSwitchScheduled?: (completion: Promise<boolean>) => void) => Promise<boolean>,
  { observeRejectedTurns = true, accountClaimsReady }: { observeRejectedTurns?: boolean; accountClaimsReady?: Promise<boolean> } = {}
): vscode.Disposable {
  let disposed = false,
    running = false,
    dirty = false,
    retryAt = 0;
  let exhaustionHome: string | undefined;
  let observedAccountId: string | undefined;
  let committedSwitch: { home: string; accountId: string; committedAt: number } | undefined;
  let switchDelayTimer: ReturnType<typeof setTimeout> | undefined;
  const interrupted = new Set<string>();
  const observedFailures = new Set<string>();
  let quotaRefresh: { accountId?: string } | undefined, lastFailureAt = 0;
  let lastFailureAccountId: string | undefined;
  let selectionAccepted = false;
  let scheduledSelection: Promise<boolean> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let verificationAttempts = 0;
  let retryHome: string | undefined;
  let lastBlocker: string | undefined;
  const heldSessions = new Set<string>();
  let writerRecheckAt = 0;
  const reportBlocker = (reason: string, accountId?: string) => {
    const key = JSON.stringify([reason, accountId, attempts]);
    if (key === lastBlocker) return;
    lastBlocker = key;
    recordPersistentEvent("debug", "auto-resume", "Quota recovery blocked", { reason, accountRef: toLogRef(accountId), attempts });
  };
  const switchEnabled = () => Boolean(selectAfterRejection) && getCodexManagerConfiguration().get<boolean>('autoSwitchEnabled', true);
  const cancelSwitchDelayTimer = () => {
    if (switchDelayTimer) clearTimeout(switchDelayTimer);
    switchDelayTimer = undefined;
  };
  const isSwitchDelayed = (home: string) =>
    committedSwitch?.home === home && Date.now() < committedSwitch.committedAt + getAutoResumeDelayMs(getCodexManagerConfiguration());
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
    writerRecheckAt = 0;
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
          interrupted.clear(); lastFailureAt = 0; lastFailureAccountId = undefined; selectionAccepted = false; scheduledSelection = undefined;
        }
        retryHome = home; observedAccountId = undefined; resetRetry();
      }
      let pending = context.workspaceState.get<boolean>(key) === true;
      if (!isAutoResumeAvailable()) {
        if (pending || committedSwitch?.home === home) reportBlocker("auto-resume-disabled", committedSwitch?.accountId);
        committedSwitch = undefined;
        cancelSwitchDelayTimer();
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
        await persistRunningCodexSessions(context, () => Promise.resolve(captured), undefined, "quota-rejection");
        for (const id of captured) interrupted.delete(id);
        await waitWithin(Promise.resolve(context.workspaceState.update(key, true)), 5_000, 'Session recovery could not be saved.');
        pending = true;
      }
      const accounts = await waitWithin(repo.listAccounts(), 5_000, "Quota recovery could not read accounts.");
      if (disposed || home !== resolveCodexHome()) return;
      const active = accounts.find((account) => account.isActive);
      // SQLite can publish the new selection before the switch callback runs.
      if (active?.sessionStartedAt && observedAccountId && observedAccountId !== active.id &&
          (committedSwitch?.home !== home || committedSwitch.accountId !== active.id) &&
          Date.now() < active.sessionStartedAt + getAutoResumeDelayMs(getCodexManagerConfiguration())) {
        cancelSwitchDelayTimer();
        committedSwitch = { home, accountId: active.id, committedAt: active.sessionStartedAt };
      }
      if (committedSwitch && isSwitchDelayed(home)) {
        reportBlocker('post-switch-delay', committedSwitch.accountId);
        if (!switchDelayTimer) {
          const configuredDelayMs = getAutoResumeDelayMs(getCodexManagerConfiguration());
          const dueAt = committedSwitch.committedAt + configuredDelayMs;
          const details = { reason: 'configured-post-switch-delay', delayMs: configuredDelayMs, dueAt, accountRef: toLogRef(committedSwitch.accountId) };
          recordPersistentEvent('debug', 'auto-resume', 'Post-switch recovery timer scheduled', details);
          switchDelayTimer = setTimeout(() => {
            switchDelayTimer = undefined;
            recordPersistentEvent('debug', 'auto-resume', 'Post-switch recovery timer elapsed', details);
            void check();
          }, Math.max(0, dueAt - Date.now()));
          switchDelayTimer.unref?.();
        }
        return;
      }
      if (!active || active.enabled === false || !canUseAccount(active.id)) {
        if (pending) reportBlocker(!active ? "no-active-account" : active.enabled === false ? "active-account-disabled" : "active-account-not-owned", active?.id);
        return;
      }
      const switchToApply = committedSwitch?.home === home && committedSwitch.accountId === active.id ? committedSwitch : undefined;
      const switchWasCommitted = switchToApply !== undefined;
      const switched = switchWasCommitted || observedAccountId !== undefined && observedAccountId !== active.id;
      observedAccountId = active.id;
      // A replacement account must not inherit the failed account's retry delay.
      if (Date.now() < retryAt && !switched) return;
      if (switched) {
        recordPersistentEvent("debug", "auto-resume", "Quota recovery delay cleared", {
          reason: "active-account-changed", accountRef: toLogRef(active.id), previousDueAt: retryAt || undefined
        });
        scheduledSelection = undefined; resetRetry();
      }
      if (switched && isAutoResumeAvailable()) {
        await waitWithin(Promise.resolve(context.workspaceState.update(key, true)), 5_000, 'Account switch recovery could not be saved.');
        if (switchToApply && committedSwitch === switchToApply) committedSwitch = undefined;
        pending = true;
      }
      // Failure notifications can arrive before the rejected writer releases its turn.
      if (!scheduledSelection && (pending || !isAutoResumeAvailable()) && lastFailureAt > 0 && lastFailureAccountId === active.id && selectAfterRejection && switchEnabled() && !selectionAccepted && !quotaRefresh) {
        if (attempts >= MAX_RECOVERY_ATTEMPTS) return;
        attempts++;
        scheduleRetry("quota-rejection-selection-pending");
        if (await waitWithin(requestSelection(active.id), 30_000, 'Automatic quota selection is still pending. Saved recovery was retained.')) { selectionAccepted = true; dirty = true; }
        else if (!scheduledSelection && attempts >= MAX_RECOVERY_ATTEMPTS)
          publishDashboardRealtime({ type: 'dashboard:notice', level: 'warning', message: 'Automatic quota switching paused after 3 attempts. Saved work was kept. Check account availability and resume manually.' });
        return;
      }
      if (!isAutoResumeAvailable()) return;
      const availability = accountQuotaAvailability(active);
      const activePolicy = getAccountAutoQueuePolicy();
      const activeQueue = toAutoQueueOrderValue(active);
      const fresh = isAutoQueueSnapshotFresh(activeQueue, activePolicy);
      const canResume = async () => {
        const latest = (await waitWithin(repo.listAccounts(), 5_000, 'Quota recovery could not verify the active account.'))
          .find(account => account.isActive);
        return !disposed && home === resolveCodexHome() && isAutoResumeAvailable() && latest?.id === active.id &&
          latest.enabled !== false && !latest.resetCreditAttempt && !scheduledSelection && !isSwitchDelayed(home) && canUseAccount(latest.id) && !needsWindowReloadForAccount(latest.id) &&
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
      if (availability === "exhausted" || accountQuotaAvailability({ ...active, quotaError: undefined }) === "exhausted") {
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
      if (writerRecheckAt && Date.now() >= writerRecheckAt) {
        recordPersistentEvent('debug', 'auto-resume', 'Rechecking after the original writer had time to release', { held: heldSessions.size });
        resetRetry();
      }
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
        if (!await canResume()) {
          reportBlocker("account-no-longer-ready", active.id);
          return undefined;
        }
        let replacementAuth: string | undefined;
        const verifyQuotaFallback = async () => {
          if (!await canResume()) return false;
          const [savedAuth, tokens] = await Promise.all([
            readStandaloneQuotaAuth(home),
            waitWithin(repo.getTokens(active.id, { bypassCache: true }), 5_000, 'The replacement account credentials could not be verified.')
          ]);
          if (!savedAuth || savedAuth !== standaloneQuotaTokenBinding(tokens) || replacementAuth && replacementAuth !== savedAuth) {
            reportBlocker("replacement-credentials-changed-or-unavailable", active.id);
            return false;
          }
          replacementAuth = savedAuth;
          return canResume();
        };
        return observeRejectedTurns ? resumePersistedCodexSessions(context) :
          resumePersistedCodexSessions(context, undefined, undefined, async () => {
            const ready = await canResume();
            deferred ||= !ready;
            return ready;
          }, vscode.env.appHost === 'node' ? verifyQuotaFallback : undefined);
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
        if (result.failed.some(failure => failure.held === 'writer-release-pending')) {
          const delayMs = 5_000;
          writerRecheckAt = Date.now() + delayMs;
          recordPersistentEvent('debug', 'auto-resume', 'Writer release recheck scheduled', { delayMs, dueAt: writerRecheckAt, held: heldSessions.size });
          retryTimer = setTimeout(() => { retryTimer = undefined; void check(); }, delayMs);
          retryTimer.unref?.();
        }
        reportBlocker("waiting-for-original-runtime-or-dedicated-recovery", active.id);
      }
      const message = result.failed.some(failure => !failure.held) && attempts >= MAX_RECOVERY_ATTEMPTS
        ? `Automatic quota recovery paused after ${attempts} attempts. Saved work was kept. Review the conversation before resuming. ${result.failed[0]!.message}`
        : formatAutoResumeResult(result);
      if (vscode.env.appHost === 'node') {
        if (message) recordPersistentEvent(result.failed.length ? 'warning' : 'info', 'auto-resume', "Quota recovery outcome", {
          attempted: result.attempted, opened: result.opened, started: result.started ?? 0, alreadyRunning: result.alreadyRunning ?? 0,
          failed: result.failed.length, held: heldSessions.size
        });
        if (message && result.failed.length && (heldSessions.size || attempts >= MAX_RECOVERY_ATTEMPTS))
          publishDashboardRealtime({ type: 'dashboard:notice', level: 'warning', message });
      } else if (message) {
        publishDashboardRealtime({ type: 'dashboard:notice', level: result.failed.length ? 'warning' : 'info', message });
        if (result.failed.length) void vscode.window.showWarningMessage(message);
        else void vscode.window.showInformationMessage(message);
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
      }
      recordPersistentEvent("warning", "auto-resume", "Quota recovery check deferred", {
        attempts, dueAt: retryAt > Date.now() ? retryAt : undefined, accountRef: toLogRef(observedAccountId)
      }, error);
    } finally {
      running = false;
      if (dirty && !disposed) queueMicrotask(() => { void check(); });
    }
  };
  const stopSwitches = onDidCommitAutoSwitch(accountId => {
    if (observedAccountId === accountId) return;
    cancelSwitchDelayTimer();
    const delayMs = getAutoResumeDelayMs(getCodexManagerConfiguration());
    committedSwitch = { accountId, home: resolveCodexHome(), committedAt: Date.now() };
    recordPersistentEvent('debug', 'auto-resume', 'Account switch triggered recovery check', { accountRef: toLogRef(accountId), delayMs, dueAt: committedSwitch.committedAt + delayMs });
    void check();
  });
  const stopQuotaChecks = onDidRecordAccountQuotaCheck((account) => {
    if (!account.isActive || !isAutoResumeAvailable() || !canUseAccount(account.id)) return;
    if (accountQuotaAvailability(account as CodexManagerAccountRecord) === "exhausted")
      exhaustionHome = resolveCodexHome();
    void check();
  });
  const stopStorage = getSqliteStateStore()?.subscribe(["accounts", "usage", "state"], topics => {
    if ((heldSessions.size || attempts >= MAX_RECOVERY_ATTEMPTS) && topics?.size === 1 && topics.has("state")) return;
    void check();
  });
  const stopLive = subscribeDashboardRealtime(message => {
    if (message.type !== 'dashboard:codex-session-live' || message.state.deviceId || message.state.provider === 'claude') return;
    if (heldSessions.has(message.state.sessionId) && ['running', 'completed', 'failed', 'cancelled', 'disconnected'].includes(message.state.status)) {
      recordPersistentEvent("debug", "auto-resume", "Held quota recovery will recheck", {
        reason: "live-turn-changed", sessionRef: toLogRef(message.state.sessionId), status: message.state.status,
        action: "recheck-after-owner-event"
      });
      resetRetry();
      void check();
    }
    if (message.state.status === 'completed') {
      if (!heldSessions.size && observedAccountId && readRecordedSessionAccount(message.state.streamId) === observedAccountId) resetRetry();
      return;
    }
    if (!['failed', 'disconnected'].includes(message.state.status) || (!isAutoResumeAvailable() && !selectAfterRejection)) return;
    const detail = JSON.stringify([message.state.error, message.state.messages?.filter(item => item.kind === 'error')]);
    const quotaRejected = isCodexQuotaInterruption(detail);
    if (!observeRejectedTurns) {
      // Dedicated recovery owns its own receipt. Capture other confirmed quota failures
      // before idle sessions disappear from the next account-switch snapshot.
      if (vscode.env.appHost !== 'node' || !quotaRejected || hasPendingStandaloneQuotaRecovery(resolveCodexHome(), message.state.sessionId)) return;
    } else if (!quotaRejected && getQuotaIssueKind({ message: detail, timestamp: Date.now() }) !== 'auth') return;
    if (observedFailures.has(message.state.streamId)) return;
    observedFailures.add(message.state.streamId);
    if (observedFailures.size > 256) observedFailures.delete(observedFailures.values().next().value!);
    if (interrupted.size >= 200) { recordPersistentEvent('warning', 'auto-resume', 'Session recovery queue is full; automatic recovery retained'); return; }
    if (isAutoResumeAvailable()) interrupted.add(message.state.sessionId);
    // A turn can fail after recovery has already acknowledged its start.
    lastFailureAt = Date.now();
    selectionAccepted = false;
    lastFailureAccountId = readRecordedSessionAccount(message.state.streamId) ?? observedAccountId;
    recordPersistentEvent("debug", "auto-resume", "Turn rejection triggered quota recovery", {
      reason: quotaRejected ? "quota-rejection" : "credential-rejection",
      sessionRef: toLogRef(message.state.sessionId), accountRef: toLogRef(lastFailureAccountId), status: message.state.status
    });
    if (attempts > 0 && attempts < MAX_RECOVERY_ATTEMPTS && !retryTimer) scheduleRetry("another-turn-rejected");
    if (attempts >= MAX_RECOVERY_ATTEMPTS && lastFailureAccountId === observedAccountId)
      publishDashboardRealtime({ type: 'dashboard:notice', level: 'warning', message: `Automatic quota recovery paused after ${attempts} attempts. Saved work was kept. Review the conversation before resuming.` });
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
    if (event.affectsConfiguration('codexManager.autoResumeDelaySeconds')) {
      cancelSwitchDelayTimer();
      void check();
    }
    else if (event.affectsConfiguration('codexManager.autoSwitchEnabled')) { resetRetry(); void check(); }
    else if (event.affectsConfiguration('codexManager.autoResumeEnabled') || event.affectsConfiguration('codexManager.autoResumeRuntime') ||
        event.affectsConfiguration('codexManager.codexHome')) { resetRetry(); void check(); }
  });
  void accountClaimsReady?.then(ready => {
    if (!ready || disposed) return;
    recordPersistentEvent("debug", "auto-resume", "Account claims ready; rechecking saved recovery");
    void check();
  });
  void check();
  const timer = setInterval(() => {
    void check();
  }, 60_000);
  timer.unref?.();
  return {
    dispose() {
      disposed = true;
      cancelSwitchDelayTimer();
      stopQuotaChecks();
      stopSwitches();
      stopLive();
      stopStorage?.();
      stopConfiguration.dispose();
      clearInterval(timer);
      if (retryTimer) clearTimeout(retryTimer);
    }
  };
}
