import type * as vscode from 'vscode';
import { getCodexHomeStateKey, runCodexHomeOperation } from '../codex/authFile';
import { needsTokenRefresh } from '../auth/oauth';
import { compareCodexManagerAccountAutoQueueOrder, getAccountAutoQueuePolicy, toAutoQueueOrderValue } from '../application/accounts/autoQueueOrder';
import type { CodexManagerAccountRecord } from '../core/types';
import { hasAutoQueueCapability, isAutoQueueCandidateEligible } from '../domain/autoQueuePolicy';
import { getAutoResumeDelayMs, getAutoSwitchDelayMs, getCodexManagerConfiguration, getQuotaWarningThresholds, isAutoResumeEnabled, isRuntimeModuleEnabled } from '../infrastructure/config/extensionSettings';
import { isAutoSwitchLocked } from '../presentation/workbench/autoSwitchState';
import type { AccountsRepository } from '../storage';
import { getSqliteStateStore } from '../storage/sqliteState';
import { onDidChangeConfiguration } from '../storage/configurationEvents';
import { waitWithin } from '../utils/concurrency';
import { runCrossWindowExclusive } from '../utils/crossWindowOperations';
import { recordPersistentEvent, runWithDebugOperation, toLogRef } from '../utils/persistentLog';
import { activeApiAccount } from './apiAccounts';
import { readCodexSessionPreferences } from './codexSessionPreferences';
import { isExplicitSessionGoalPause } from './codexSessionGoals';
import { listPendingCodexAppServerPrompts } from './codexAppServerPrompts';
import { onDidReleaseCodexSessionLiveSlot } from './codexSessionLive';
import { onDidRecordAccountQuotaCheck } from './quotaCheckCoordination';
import { dispatchStandaloneQuotaContinuation, hasStandaloneQuotaWriters, readCodexCliSessionSummary, readRunningCodexSessionIds, readStandaloneQuotaTurnEvidence, resolveCodexHome } from './codexSessionResume';
import { publishDashboardRealtime } from './dashboardRealtime';
import {
  hasStandaloneQuotaVerification, isDedicatedStandaloneQuotaHome, pruneStandaloneQuotaRecovery, readStandaloneQuotaAuth, standaloneQuotaFastPathEnabled,
  standaloneQuotaJobs, standaloneQuotaTokenBinding, updateStandaloneQuotaJob, type StandaloneQuotaJob
} from './standaloneQuotaState';

const retryMs = 5_000;
const maxAttempts = 3;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const notice = (level: 'info' | 'warning', text: string) => publishDashboardRealtime({ type: 'dashboard:notice', level, message: text });

function quotaUsable(account: CodexManagerAccountRecord, afterSwitch = false): boolean {
  const policy = getAccountAutoQueuePolicy();
  const value = toAutoQueueOrderValue(account);
  if (value.windows.some(window => typeof window.resetAt === 'number' && window.resetAt > 0 && window.resetAt <= policy.nowMs / 1000)) return false;
  if (!afterSwitch) return isAutoQueueCandidateEligible(value, policy);
  return isAutoQueueCandidateEligible({ ...value, sessionStartedAt: undefined }, policy);
}

/** Each receipt belongs to one standalone conversation and one rejected request. */
export function registerStandaloneQuotaRecovery(
  repo: AccountsRepository, canUseAccount: (id: string) => boolean,
  refreshAccount: (account: CodexManagerAccountRecord) => Promise<unknown>, refreshDashboard: () => void
): vscode.Disposable {
  const controller = new AbortController();
  const store = getSqliteStateStore();
  let running = false;
  let wakeAgain = false;
  let wakeTimer: ReturnType<typeof setTimeout> | undefined;
  let configuredDelayTimer: ReturnType<typeof setTimeout> | undefined;
  let configuredDelayDueAt = 0;
  const retryAt = new Map<string, number>();
  let preparation: AbortController | undefined;
  let lastPreparationAt: number | undefined;
  const optionsEnabled = () => isRuntimeModuleEnabled('codex') && isAutoResumeEnabled() && getCodexManagerConfiguration().get<boolean>('cliIntegrationEnabled', false);
  const available = (item: CodexManagerAccountRecord) => item.enabled !== false && !item.resetCreditAttempt && canUseAccount(item.id);
  const findBackup = async (home: string, accounts: CodexManagerAccountRecord[], signal: AbortSignal) => {
    const candidates = accounts.filter(item => !item.isActive && available(item) && !item.tags?.some(tag => /^capacity$|^c[1-9][0-9]*$/i.test(tag))).sort(compareCodexManagerAccountAutoQueueOrder);
    let unchecked: CodexManagerAccountRecord | undefined;
    for (const account of candidates) {
      const tokens = await waitWithin(repo.getTokens(account.id, { bypassCache: true }), 1_000, 'Backup credentials could not be verified.', signal)
        .catch(error => {
          signal.throwIfAborted();
          recordPersistentEvent('debug', 'auto-resume', 'Standalone backup credentials could not be read', undefined, error);
          return undefined;
        });
      const binding = standaloneQuotaTokenBinding(tokens);
      if (!tokens || !binding || needsTokenRefresh(tokens, 0)) continue;
      if (quotaUsable(account) && hasStandaloneQuotaVerification(home, account, binding)) return { verified: { account, binding } };
      unchecked ??= account;
    }
    return { unchecked };
  };
  const prepareBackup = async () => {
    if (controller.signal.aborted || preparation || !optionsEnabled() || !standaloneQuotaFastPathEnabled() ||
      (lastPreparationAt !== undefined && Date.now() - lastPreparationAt < 60_000)) return;
    const home = resolveCodexHome();
    if (!await isDedicatedStandaloneQuotaHome(home) || preparation || controller.signal.aborted) return;
    const pending = new AbortController();
    preparation = pending;
    try {
      const accounts = await repo.listAccounts();
      const current = accounts.find(item => item.isActive);
      if (!current || !available(current) || current.quotaError || !current.quotaSummary) return;
      const thresholds = getQuotaWarningThresholds(getCodexManagerConfiguration());
      const windows = toAutoQueueOrderValue(current).windows;
      const warnSoon = windows.some((window, i) => typeof window.percentage === 'number' && window.percentage > 0 &&
        window.percentage <= (i === 0 ? thresholds.hourly : thresholds.weekly));
      if (!warnSoon) return;
      const { verified, unchecked } = await findBackup(home, accounts, AbortSignal.any([pending.signal, AbortSignal.timeout(5_000)]));
      if (verified || !unchecked || pending.signal.aborted || resolveCodexHome() !== home ||
        !optionsEnabled() || !standaloneQuotaFastPathEnabled()) return;
      lastPreparationAt = Date.now();
      await waitWithin(refreshAccount(unchecked), 5_000, 'Backup quota verification is still pending.', pending.signal);
    } catch (error) {
      recordPersistentEvent('debug', 'auto-resume', 'Standalone backup account preparation was deferred', undefined, error);
    } finally { preparation = undefined; }
  };
  const run = async (home: string, receipt: StandaloneQuotaJob) => {
    let job = receipt;
    let accepted = false;
    let deferReason: string | undefined;
    let waitingForConfiguredDelay = false;
    const fast = standaloneQuotaFastPathEnabled();
    const details = { sessionRef: toLogRef(receipt.sessionId), failedTurnRef: toLogRef(receipt.failedTurnId), fastPath: fast, phase: receipt.phase };
    const defer = (reason: string, extra?: Record<string, unknown>) => {
      deferReason = reason;
      recordPersistentEvent('debug', 'standalone-recovery', 'Quota recovery deferred', { ...details, phase: job.phase, reason, ...extra });
    };
    const waitForConfiguredDelay = (reason: string, delayMs: number, dueAt: number) => {
      const remainingMs = dueAt - Date.now();
      if (remainingMs <= 0) return false;
      waitingForConfiguredDelay = true;
      defer(reason, { delayMs, dueAt, remainingMs, attemptsUsed: job.tries ?? 0, limit: maxAttempts });
      if (!configuredDelayTimer || dueAt < configuredDelayDueAt) {
        clearTimeout(configuredDelayTimer);
        configuredDelayDueAt = dueAt;
        configuredDelayTimer = setTimeout(() => {
          configuredDelayTimer = undefined;
          wake();
        }, remainingMs);
        configuredDelayTimer.unref?.();
      }
      return true;
    };
    const attempt = new AbortController();
    const deadline = setTimeout(() => attempt.abort(new Error('Standalone quota recovery timed out.')), 12_000);
    const signal = AbortSignal.any([controller.signal, attempt.signal]);
    const assertCurrent = () => {
      signal.throwIfAborted();
      if (home !== resolveCodexHome() || !optionsEnabled() || fast && !standaloneQuotaFastPathEnabled() || activeApiAccount('openai'))
        throw new Error('Standalone recovery settings or the account context changed.');
      const preference = readCodexSessionPreferences(home, [job.sessionId]).get(job.sessionId);
      if (preference?.manualStop || preference?.autoResume === false || preference?.queue || preference?.queueClaimId ||
        preference?.queueClaimedAt || preference?.queueError || isExplicitSessionGoalPause(home, job.sessionId) ||
        listPendingCodexAppServerPrompts().some(prompt => prompt.threadId === job.sessionId))
        throw new Error('The conversation was stopped, paused, queued, or is awaiting an answer.');
    };
    const save = (phase: StandaloneQuotaJob['phase'], values?: Partial<StandaloneQuotaJob>) => {
      const previous = job.phase;
      job = updateStandaloneQuotaJob(home, job, phase, values);
      if (previous !== phase)
        recordPersistentEvent('debug', 'standalone-recovery', 'Quota recovery phase changed', {
          ...details, previousPhase: previous, phase, acceptedTurnRef: toLogRef(job.acceptedTurnId), reason: values?.reason
        });
    };
    try {
      if (job.phase === 'accepted') {
        const turn = await readStandaloneQuotaTurnEvidence(home, job.sessionId, signal);
        if (turn.turnId === job.acceptedTurnId && turn.status === 'terminal') save('done');
        else if (turn.turnId === job.acceptedTurnId && ['failed', 'quota-paused', 'stopped'].includes(turn.status))
          save('held', { reason: 'The continuation ended without completing. Review the conversation.' });
        return;
      }
      if (job.phase === 'starting') {
        save('held', { reason: 'A previous continuation may have been accepted. Review this conversation before retrying.' });
        notice('warning', job.reason!);
        return;
      }
      if (job.phase === 'switching') {
        save('held', { reason: 'The account switch was interrupted. Verify the active account and review the saved conversation.' });
        notice('warning', job.reason!);
        return;
      }
      assertCurrent();
      if (!job.failedTurnId) throw new Error('The provider rejected the request before returning a turn ID. Review the original conversation before retrying.');
      const session = await waitWithin(readCodexCliSessionSummary(job.sessionId, home, false), 4_000, 'Conversation verification timed out.', signal);
      assertCurrent();
      if (!session || session.status !== 'idle' || session.locked || session.writerLocked || session.archived || session.subAgent ||
        session.parentSessionId || session.interrupted !== true || session.provider === 'claude') {
        defer('session-not-eligible', { status: session?.status, locked: session?.locked, writerLocked: session?.writerLocked, interrupted: session?.interrupted });
        return;
      }
      const turn = await readStandaloneQuotaTurnEvidence(home, job.sessionId, signal);
      if (turn.turnId && turn.turnId !== job.failedTurnId) { save('done'); return; }
      if (turn.turnId !== job.failedTurnId || !['failed', 'quota-paused'].includes(turn.status)) {
        defer('failed-turn-could-not-be-confirmed', { turnStatus: turn.status });
        return;
      }
      const accounts = await repo.listAccounts();
      const source = accounts.find(item => item.isActive);
      const homeAuth = await readStandaloneQuotaAuth(home);
      if (!source || !homeAuth || standaloneQuotaTokenBinding(await repo.getTokens(source.id, { bypassCache: true })) !== homeAuth)
        throw new Error('The active selection and its on-disk credentials do not match.');
      const generation = await repo.readManualAccountSelectionGeneration();
      let replacement = source;
      if (homeAuth === job.auth) {
        const switchEnabled = () => getCodexManagerConfiguration().get<boolean>('autoSwitchEnabled', true) === true;
        if (!switchEnabled()) { defer('auto-switch-disabled'); return; }
        const delayMs = getAutoSwitchDelayMs();
        const dueAt = job.createdAt + delayMs;
        if (waitForConfiguredDelay('configured-auto-switch-delay', delayMs, dueAt)) return;
        if (delayMs > 0) recordPersistentEvent('debug', 'standalone-recovery', 'Configured switch delay elapsed', {
          ...details, delayMs, dueAt, durationMs: Date.now() - job.createdAt, attemptsUsed: job.tries ?? 0
        });
        const busy = async () => await hasStandaloneQuotaWriters(home, signal) ||
          getCodexManagerConfiguration().get<boolean>('autoSwitchWaitForSessionsEnabled', false) &&
          (await readRunningCodexSessionIds(home, signal)).length > 0;
        if (!available(source) || isAutoSwitchLocked(source.id)) throw new Error('The exhausted account is locked or unavailable for automatic switching.');
        if (await busy()) { defer('running-session-or-writer'); return; }
        const { verified, unchecked } = await findBackup(home, accounts, signal);
        assertCurrent();
        if (!verified) {
          defer(unchecked ? 'backup-quota-needs-verification' : 'no-verified-backup');
          if (unchecked && available(unchecked)) await waitWithin(refreshAccount(unchecked), 5_000, 'Backup quota verification is pending.', signal);
          return;
        }
        const { account: backup, binding } = verified;
        recordPersistentEvent('debug', 'auto-switch', 'Standalone quota replacement selected', {
          ...details, trigger: 'quota-rejection', fromAccountRef: toLogRef(source.id), toAccountRef: toLogRef(backup.id)
        });
        save('switching', { replacement: backup.id, replacementAuth: binding, replacementQuotaAt: backup.lastQuotaAt, replacementQuota: JSON.stringify(backup.quotaSummary) });
        replacement = await repo.switchAccount(backup.id, {
          expectedActiveAccountId: source.id, manualSelectionGeneration: generation,
          verifyBeforeCommit: async () => {
            assertCurrent();
            const candidate = await repo.getAccount(backup.id);
            const tokens = await repo.getTokens(backup.id, { bypassCache: true });
            if (!switchEnabled() || !candidate || !available(candidate) || !tokens || needsTokenRefresh(tokens, 0) ||
              !quotaUsable(candidate) || candidate.lastQuotaAt !== backup.lastQuotaAt ||
              !hasStandaloneQuotaVerification(home, candidate, binding) ||
              JSON.stringify(candidate.quotaSummary) !== JSON.stringify(backup.quotaSummary) ||
              standaloneQuotaTokenBinding(tokens) !== binding ||
              await readStandaloneQuotaAuth(home) !== job.auth || isAutoSwitchLocked(source.id) ||
              await busy())
              throw new Error('The backup quota, active credentials, or running sessions changed during the account switch.');
            assertCurrent();
          }
        });
        recordPersistentEvent('debug', 'auto-switch', 'Standalone quota switch committed', {
          ...details, fromAccountRef: toLogRef(source.id), toAccountRef: toLogRef(replacement.id)
        });
        save('waiting', { replacementSwitchedAt: Date.now() });
        queueMicrotask(refreshDashboard);
      }
      const postSwitchDelay = (account: CodexManagerAccountRecord) => {
        const switchedAt = Math.max(account.sessionStartedAt ?? 0, job.replacement === account.id ? job.replacementSwitchedAt ?? 0 : 0);
        const delayMs = getAutoResumeDelayMs(getCodexManagerConfiguration());
        return delayMs > 0 && switchedAt > 0 && waitForConfiguredDelay('configured-post-switch-delay', delayMs, switchedAt + delayMs);
      };
      if (postSwitchDelay(replacement)) return;
      let binding = standaloneQuotaTokenBinding(await repo.getTokens(replacement.id, { bypassCache: true }));
      const carriedQuota = fast && job.replacement === replacement.id && job.replacementAuth === binding &&
        replacement.lastQuotaAt === job.replacementQuotaAt && JSON.stringify(replacement.quotaSummary) === job.replacementQuota &&
        quotaUsable(replacement, true);
      const requiresQuotaRefresh = !carriedQuota && !quotaUsable(replacement);
      recordPersistentEvent('debug', 'standalone-recovery', 'Replacement quota checked', {
        ...details, accountRef: toLogRef(replacement.id), carriedQuota, requiresQuotaRefresh
      });
      if (requiresQuotaRefresh) {
        await waitWithin(refreshAccount(replacement), 5_000, 'Replacement quota verification is pending.', signal);
        const updated = await repo.getAccount(replacement.id);
        if (!updated?.isActive || !quotaUsable(updated)) { defer('replacement-quota-still-unverified'); return; }
        replacement = updated;
        binding = standaloneQuotaTokenBinding(await repo.getTokens(replacement.id, { bypassCache: true }));
      }
      if (!binding || binding === job.auth || !available(replacement) || !hasStandaloneQuotaVerification(home, replacement, binding)) {
        defer('replacement-credentials-or-quota-unverified', { accountRef: toLogRef(replacement.id) });
        return;
      }
      const selected = replacement;
      const expectedAuth = binding;
      const verify = async (auth: string) => {
        assertCurrent();
        const current = await repo.getAccount(selected.id);
        if (current?.isActive && postSwitchDelay(current)) throw new Error('The configured delay after the account switch is still pending.');
        const tokens = await repo.getTokens(selected.id, { bypassCache: true });
        if (!current?.isActive || !available(current) || !tokens || needsTokenRefresh(tokens, 0) ||
          standaloneQuotaTokenBinding(tokens) !== expectedAuth || auth !== expectedAuth || !hasStandaloneQuotaVerification(home, current, expectedAuth) ||
          !hasAutoQueueCapability(toAutoQueueOrderValue(current), getAccountAutoQueuePolicy()) || !quotaUsable(current, carriedQuota) ||
          carriedQuota && (current.lastQuotaAt !== job.replacementQuotaAt || JSON.stringify(current.quotaSummary) !== job.replacementQuota) ||
          (await repo.readManualAccountSelectionGeneration()) !== generation || await readStandaloneQuotaAuth(home) !== expectedAuth)
          throw new Error('The verified replacement credentials or quota changed before the continuation.');
        assertCurrent();
      };
      await runCodexHomeOperation('Standalone quota continuation', async () => {
        recordPersistentEvent('debug', 'standalone-recovery', 'Standalone quota continuation dispatching', {
          ...details, runtime: 'private-app-server', accountRef: toLogRef(selected.id)
        });
        await verify(expectedAuth);
        const turnId = await waitWithin(dispatchStandaloneQuotaContinuation(home, session, job.failedTurnId, {
          verify,
          beforeDispatch: async auth => { await verify(auth); save('starting'); },
          onAccepted: acceptedTurnId => {
            accepted = true;
            clearTimeout(deadline);
            try { save('accepted', { acceptedTurnId }); }
            catch (error) {
              recordPersistentEvent('warning', 'auto-resume', 'Standalone continuation receipt could not be saved', undefined, error);
              notice('warning', 'The continuation started, but its receipt could not be saved. Check this conversation before retrying.');
            }
          }
        }, signal), 12_000, 'Standalone continuation acceptance could not be verified.', signal);
        if (turnId && job.phase === 'accepted') notice('info', 'Standalone resumed the interrupted conversation with a verified account.');
        if (!turnId && job.phase === 'waiting') save('done');
      });
    } catch (error) {
      if (accepted || controller.signal.aborted || waitingForConfiguredDelay) return;
      deferReason = 'verification-or-dispatch-failed';
      if (job.phase === 'starting' || job.phase === 'switching') save('held', { reason: message(error) });
      else retryAt.set(job.dispatchId, Date.now() + retryMs);
      if (job.phase === 'held') notice('warning', 'Standalone recovery is on hold. Check the account and conversation before retrying.');
      recordPersistentEvent('warning', 'auto-resume', 'Standalone quota recovery was deferred', { reason: message(error) });
    } finally {
      clearTimeout(deadline);
      // Waiting for a configured gap does not consume a recovery attempt.
      if (job.phase === 'waiting' && !controller.signal.aborted && !waitingForConfiguredDelay) {
        const dueAt = Date.now() + retryMs;
        retryAt.set(job.dispatchId, dueAt);
        if ((job.tries ?? 0) + 1 >= maxAttempts) {
          save('held', { reason: 'No verified account or released writer became available.' });
          recordPersistentEvent('debug', 'standalone-recovery', 'Quota recovery retry limit reached', {
            ...details, reason: deferReason, attempts: (job.tries ?? 0) + 1, limit: maxAttempts
          });
          notice('warning', 'Standalone could not confirm a safe quota recovery. Your work is saved in the conversation.');
        } else {
          save('waiting', { tries: (job.tries ?? 0) + 1 });
          recordPersistentEvent('debug', 'standalone-recovery', 'Quota recovery retry scheduled', {
            ...details, reason: deferReason, delayMs: retryMs, dueAt, tries: job.tries
          });
        }
      } else retryAt.delete(job.dispatchId);
      recordPersistentEvent('debug', 'standalone-recovery', 'Quota recovery attempt outcome', {
        ...details, phase: job.phase, accepted, cancelled: controller.signal.aborted, reason: deferReason
      });
    }
  };
  const check = async () => {
    if (controller.signal.aborted) return;
    if (running) { wakeAgain = true; return; }
    running = true;
    try {
      const home = resolveCodexHome();
      if (!await isDedicatedStandaloneQuotaHome(home) || !optionsEnabled()) return;
      await runCrossWindowExclusive('standalone:quota:' + getCodexHomeStateKey(home), 'Standalone quota recovery', async () => {
        pruneStandaloneQuotaRecovery(home);
        for (const job of standaloneQuotaJobs(home)) {
          if (controller.signal.aborted) break;
          if (job.phase === 'waiting' && Math.max(retryAt.get(job.dispatchId) ?? 0, standaloneQuotaFastPathEnabled() ? 0 : job.createdAt + retryMs) <= Date.now() ||
              job.phase === 'starting' || job.phase === 'switching' || job.phase === 'accepted') {
            await runWithDebugOperation('standalone-recovery', 'Standalone quota recovery', () => run(home, job), {
              trigger: 'quota-rejection', sessionRef: toLogRef(job.sessionId), phase: job.phase,
              fastPath: standaloneQuotaFastPathEnabled(), queuedMs: Date.now() - job.createdAt
            });
          }
        }
      }, { background: true });
    } catch (error) {
      recordPersistentEvent('warning', 'auto-resume', 'Standalone quota recovery check deferred', undefined, error);
    } finally {
      running = false;
      if (wakeAgain) { wakeAgain = false; wake(); }
    }
  };
  const wake = () => {
    if (controller.signal.aborted || wakeTimer) return;
    wakeTimer = setTimeout(() => { wakeTimer = undefined; void check(); }, 25);
    wakeTimer.unref?.();
  };
  const unsubscribe = store?.subscribe(['state', 'accounts', 'sessions'], wake);
  const release = onDidReleaseCodexSessionLiveSlot(wake);
  const onQuota = onDidRecordAccountQuotaCheck(account => { if (account.isActive) void prepareBackup(); });
  const configuration = onDidChangeConfiguration(event => {
    if (event.affectsConfiguration('codexManager.autoSwitchDelayMinutes') || event.affectsConfiguration('codexManager.autoResumeDelaySeconds')) {
      clearTimeout(configuredDelayTimer);
      configuredDelayTimer = undefined;
      wake();
    }
  });
  const timer = setInterval(() => { wake(); void prepareBackup(); }, retryMs);
  timer.unref?.();
  wake();
  return { dispose() { controller.abort(); preparation?.abort(); clearInterval(timer); clearTimeout(wakeTimer); clearTimeout(configuredDelayTimer); unsubscribe?.(); release(); onQuota(); configuration.dispose(); } };
}
