import { isModelCapacityTag } from '../../domain/codexSessionState';
import { isCredentialRejection } from '../../utils/quotaIssue';
import { getTokenAutomationSnapshot } from '../../presentation/workbench/tokenAutomationState';
import { onDidChangeConfiguration } from "../../storage/configurationEvents";
import * as vscode from "vscode";
import { waitWithin } from "../../utils/concurrency";
import { sharedResourceKey } from "../../utils/crossWindowOperations";
import { runWithBulkProviderRequests } from "../../utils/network";
import { publishDashboardRealtime } from "../../services/dashboardRealtime";
import { readRunningCodexSessionIds } from "../../services/codexSessionResume";
import {
  CrossWindowOperationBusyError,
  runCrossWindowExclusive,
  runSharedMaintenance
} from "../../utils/crossWindowOperations";
import { getCodexHomeStateKey } from "../../codex";
import { createError } from "../../core";
import { CodexManagerAccountRecord, CodexTokens } from "../../core/types";
import {
  getCodexManagerConfiguration,
  getAutoResumeDelayMs,
  getAutoSwitchDelayMs,
  getAutoRefreshMinutes,
  getQuotaWarningThresholds
} from "../../infrastructure/config/extensionSettings";
import { QuotaRefreshResult, refreshQuota, fetchResetCredits } from "../../services";
import {
  recordAccountQuotaCheck,
  getCoordinatedQuotaSnapshot,
  wasAccountQuotaCheckedWithin,
  wasQuotaCheckedWithin
} from "../../services/quotaCheckCoordination";
import { AccountsRepository } from "../../storage";
import { needsWindowReloadForAccount } from "../../presentation/workbench/windowRuntimeAccount";
import {
  clearAutoSwitchLock,
  consumeAutoSwitchNotice,
  getAutoSwitchRuntimeSnapshot,
  isAutoSwitchLocked,
  queueAutoSwitchNotice,
  recordAutoSwitchDashboardNotice,
  recordAutoSwitchReason
} from "../../presentation/workbench/autoSwitchState";
import { clearTokenAutomationError } from "../../presentation/workbench/tokenAutomationState";
import { getCommandCopy, getLanguage, getQuotaWarningCopy, resolveLongQuotaLabel } from "../../utils";
import { getQuotaIssueKind } from "../../utils/quotaIssue";
import { recordDashboardActionPrompt, shouldSuppressDashboardNotifications } from "../../utils/notificationPolicy";
import { withMirroredActionPrompt } from "../../utils/notificationMirror";
import type { DashboardActionPrompt } from "../../domain/dashboard/types";
import { getDashboardCopy } from "../dashboard/copy";
import { redeemAccountResetCredit, verifyAccountResetCredit } from "./resetCreditRedemption";
import {
  isAutoQueueCandidateEligible,
  isAutoQueueSnapshotFresh,
  usableAutoQueueResetCount
} from "../../domain/autoQueuePolicy";
import {
  compareCodexManagerAccountAutoQueueOrder,
  getCodexManagerAccountAutoQueueEfficiency,
  hasComparableHourlyWindow,
  hasComparableWeeklyWindow,
  toAutoQueueOrderValue,
  getAccountAutoQueuePolicy,
  allAccountsWeeklyExhausted, selectAccountResetOverride
} from "./autoQueueOrder";
import {
  autoReloadWindowForAccount,
  handleCodexAppRestartPreference
} from "./switchEffects";
import { accountQuotaAvailability } from "../../utils/quotaWindows";
import { rememberStandaloneQuotaVerification } from "../../services/standaloneQuotaState";
import { recordPersistentEvent, runWithDebugOperation, toLogRef } from "../../utils/persistentLog";

const AUTO_SWITCH_ENABLED = "autoSwitchEnabled";
const QUOTA_WARNING_ENABLED = "quotaWarningEnabled";
// One native warning is enough while the same account/dimension remains below
// the same threshold. The count resets after recovery or a threshold change.
const MAX_WARNINGS_PER_CYCLE = 1;
const quotaWarningCounts = new Map<string, number>();
let autoSwitchInFlight: Promise<boolean> | undefined;
type AutoSwitchOptions = {
  source?: string;
  quotaRejectedAccountId?: string;
  modelCapacityAccountId?: string;
  capacityStillNeeded?: () => boolean;
  ignoreEnabled?: boolean;
  userInitiated?: boolean;
  canUseAccount?: (accountId: string) => boolean;
  /** During a quota sweep, use verified snapshots and leave pending checks to the sweep. */
  verifiedOnly?: boolean;
  onSwitchScheduled?: (completion: Promise<boolean>) => void;
  delayedSource?: { home: string; id: string; sessionStartedAt?: number; manualGeneration: number };
};
type ScheduledAutoSwitch = {
  source: NonNullable<AutoSwitchOptions["delayedSource"]>;
  triggeredAt: number;
  request: { view: RefreshView; options: AutoSwitchOptions };
  completion: Promise<boolean>;
  cancel(reason: string): void;
};
const scheduledAutoSwitches = new Map<string, ScheduledAutoSwitch>();
const elapsedAutoSwitchDelays = new Map<string, Pick<ScheduledAutoSwitch, "source" | "triggeredAt">>();
let autoSwitchManualOverride: {
  controller: AbortController;
  options: AutoSwitchOptions;
  guards: Array<(accountId: string) => boolean>;
} | undefined;
let lastBlockedAutoSwitchKey: string | undefined;
let lastAutoSwitchFailure: { key: string; shownAt: number } | undefined;
let lastAutoSwitchSafetyRefreshAt = 0;
let autoSwitchSafetyRefreshInFlight: Promise<boolean> | undefined;
const silentQuotaRefreshes = new Map<string, Promise<QuotaRefreshResult>>();
const AUTO_SWITCH_FAILURE_NOTICE_COOLDOWN_MS = 15 * 60 * 1000;

export type RefreshView = {
  refresh(): void;
  /** HTTP inference uses saved credentials directly and must finish before any host reload. */
  deferHostReload?: boolean;
  markObservedAuthIdentity?: (accountId?: string) => void;
};

type RefreshSingleQuotaOptions = {
  announce?: boolean;
  allowTokenRefresh?: boolean;
  skipDisabled?: boolean;
  awaitSubscriptionRefresh?: boolean;
  forceRefresh?: boolean;
  refreshView?: boolean;
  warnQuota?: boolean;
  reconcileResetAttempt?: boolean;
  canUseAccount?: (accountId: string) => boolean;
};

export async function refreshSingleQuota(
  repo: AccountsRepository,
  view: RefreshView,
  accountId: string,
  options: RefreshSingleQuotaOptions = {}
): Promise<QuotaRefreshResult> {
  const account = await repo.getAccount(accountId);
  if (!account) throw createError.accountNotFound(accountId);
  if (options.skipDisabled && account.enabled === false) {
    if (options.announce !== false) void vscode.window.showWarningMessage(formatDisabledQuotaSkip(formatAccountToastLabel(account)));
    return { skipped: "disabled" };
  }
  const tokens = await repo.getTokens(accountId, { bypassCache: true });
  // Background/manual batch refreshes frequently converge on the same account
  // (scheduler, safety sweep, and a dashboard click). Share one request for
  // silent callers so token reads, network fetches, and index writes are not
  // duplicated. User-facing calls keep their own notification semantics.
  if (options.announce === false && !options.awaitSubscriptionRefresh) {
    const requestKey = sharedResourceKey("quota-caller", [accountId, tokens, options]);
    const existing = silentQuotaRefreshes.get(requestKey);
    if (existing) return existing;
    const task = coordinatedQuotaRefresh(repo, view, accountId, options, tokens).finally(() => {
      if (silentQuotaRefreshes.get(requestKey) === task) silentQuotaRefreshes.delete(requestKey);
    });
    silentQuotaRefreshes.set(requestKey, task);
    return task;
  }
  return coordinatedQuotaRefresh(repo, view, accountId, options, tokens);
}

async function coordinatedQuotaRefresh(
  repo: AccountsRepository,
  view: RefreshView,
  accountId: string,
  options: RefreshSingleQuotaOptions,
  tokens: CodexTokens | undefined
): Promise<QuotaRefreshResult> {
  const execute = () => runAndFlush(repo, () => refreshSingleQuotaInternal(repo, view, accountId, options, tokens));
  const run = (): Promise<QuotaRefreshResult> => options.announce === false && !options.forceRefresh ? runWithBulkProviderRequests(execute) : execute();
  if (options.announce !== false || options.forceRefresh === true) return run();
  const key = sharedResourceKey("network:account-quota", [accountId, tokens, options]);
  const result = await runSharedMaintenance(key, "Quota refresh", 15_000, run);
  if (result.ran) return result.value!;
  // Another window completed the maintenance request. Re-read its durable
  // result instead of rotating OAuth tokens and querying quota again.
  repo.invalidateCachedIndex?.();
  const account = await repo.getAccount(accountId);
  view.refresh();
  if (!account) throw createError.accountNotFound(accountId);
  if (account.resetCreditAttempt) {
    throw new Error(
      "Another window owns the quota refresh. Retry refresh to verify the pending reset after it completes."
    );
  }
  return { quota: account.quotaSummary, error: account.quotaError };
}

async function refreshSingleQuotaInternal(
  repo: AccountsRepository,
  view: RefreshView,
  accountId: string,
  options: RefreshSingleQuotaOptions,
  tokens: CodexTokens | undefined
): Promise<QuotaRefreshResult> {
  const announce = options.announce ?? true;
  const forceRefresh = options.forceRefresh ?? announce;
  const awaitSubscriptionRefresh = options.awaitSubscriptionRefresh ?? false;
  const shouldRefreshView = options.refreshView ?? true;
  const warnQuota = options.warnQuota ?? true;
  const account = await repo.getAccount(accountId);
  if (!account) {
    throw createError.accountNotFound(accountId);
  }
  if (account.enabled === false && options.skipDisabled) {
    if (announce) {
      void vscode.window.showWarningMessage(formatDisabledQuotaSkip(formatAccountToastLabel(account)));
    }
    return { skipped: "disabled" };
  }

  if (!tokens) {
    throw createError.accountNotFound(account.email);
  }

  const allowTokenRefresh = (options.allowTokenRefresh ?? true) && account.tokenRefreshEnabled === true;
  const refreshStartedAt = Date.now();
  let result = await refreshQuota(account, tokens, forceRefresh, {
    allowTokenRefresh,
    ...(repo.refreshAccountTokens ? { renewTokens: () => repo.refreshAccountTokens(accountId) } : {})
  });
  let effectiveTokens = tokens;
  if (!allowTokenRefresh && account.isActive && getQuotaIssueKind(result.error) === "auth") {
    const retry = await retryQuotaFromTrackedAuthFile(repo, accountId, account, tokens, result);
    result = retry.result;
    effectiveTokens = retry.tokens;
  }
  if (
    account.resetCreditAttempt &&
    result.requestStartedAt !== undefined &&
    result.requestStartedAt < account.resetCreditAttempt.attemptedAt
  ) {
    // Joining an older in-flight request cannot establish post-reset quota.
    throw new Error("Quota refresh began before the reset. Refresh quota again to verify its outcome.");
  }
  const updatedAccount = await repo.updateQuota(
    accountId,
    result.quota,
    result.error,
    result.updatedTokens,
    result.updatedPlanType,
    result.updatedSubscriptionActiveUntil,
    effectiveTokens
  );
  recordAccountQuotaCheck(updatedAccount, updatedAccount.lastQuotaAt ?? Date.now());
  if (!result.error && result.quota) await rememberStandaloneQuotaVerification(updatedAccount, result.updatedTokens ?? effectiveTokens);
  // 后台异步拉取重置次数明细（含最新可用次数与最近到期时间），不阻塞配额刷新
  let resetSnapshotVerified = false;
  if (!result.error && updatedAccount.quotaSummary) {
    const credTokens = result.updatedTokens ?? effectiveTokens;
    const credAccountId = updatedAccount.accountId ?? account.accountId ?? undefined;
    resetSnapshotVerified = await syncResetCreditsSnapshot(
      repo,
      view,
      accountId,
      updatedAccount,
      credTokens.accessToken,
      credAccountId
    );
  }
  if (!result.error) {
    clearTokenAutomationError(accountId);
    // A fresh successful refresh can reconcile a reset interrupted by a reboot
    // or uncertain response. Failed refreshes leave the durable fence intact.
    const reconciled = await repo.getAccount(accountId);
    if (
      options.reconcileResetAttempt !== false &&
      resetSnapshotVerified &&
      reconciled?.resetCreditAttempt &&
      forceRefresh &&
      (result.requestStartedAt ?? refreshStartedAt) >= reconciled.resetCreditAttempt.attemptedAt &&
      (reconciled.quotaSummary?.resetCreditsAvailable ?? Number.POSITIVE_INFINITY) <
        reconciled.resetCreditAttempt.availableBefore
    ) {
      await verifyAccountResetCredit(repo, accountId).catch(() => undefined);
    }
  }
  if (shouldRefreshView) {
    view.refresh();
  }
  if (warnQuota && account.isActive) {
    await refreshAllBeforeAutomationIfNeeded(repo, view, updatedAccount, announce, options.canUseAccount);
    await maybeAutoSwitchForActiveQuota(repo, view, { source: "quota-refresh", canUseAccount: options.canUseAccount });
  }
  if (warnQuota) {
    // Keep the warning check independent from auto-switch. If auto-switch
    // succeeds the new active account normally has enough quota, while a
    // locked/failed/disabled switch still surfaces the warning choices.
    await maybeWarnForAccount(repo, accountId, options.canUseAccount);
  }

  if (announce) {
    const copy = getCommandCopy();
    const label = formatAccountToastLabel(account);
    if (result.error) {
      void vscode.window.showWarningMessage(copy.failedToRefresh(label, result.error.message));
    } else {
      void vscode.window.showInformationMessage(copy.quotaRefreshed(label));
    }
  }
  const subscriptionRefresh = awaitSubscriptionRefresh
    ? repo.refreshSubscriptionState(accountId, forceRefresh)
    : runWithBulkProviderRequests(() => repo.refreshSubscriptionState(accountId, forceRefresh));
  if (awaitSubscriptionRefresh) {
    await subscriptionRefresh;
  } else {
    // Subscription enrichment persists separately; quota/reset verification is already complete.
    void subscriptionRefresh.then(async () => {
      await repo.flush?.();
      view.refresh();
    }).catch((error: unknown) => {
      const message = `Quota refresh finished, but subscription details could not refresh: ${error instanceof Error ? error.message : String(error)}`;
      publishDashboardRealtime({ type: "dashboard:notice", level: "warning", message });
      if (!shouldSuppressDashboardNotifications()) void vscode.window.showWarningMessage(message);
    });
  }
  return result;
}

export async function refreshImportedAccountQuota(
  repo: AccountsRepository,
  accountId: string
): Promise<QuotaRefreshResult> {
  const work = runAndFlush(repo, () => refreshImportedAccountQuotaInternal(repo, accountId));
  void work.catch((error: unknown) => {
    const message = `The account was saved, but initial quota refresh failed: ${error instanceof Error ? error.message : String(error)}. Refresh quota to retry.`;
    publishDashboardRealtime({ type: "dashboard:notice", level: "warning", message });
    if (!shouldSuppressDashboardNotifications()) void vscode.window.showWarningMessage(message);
  });
  try {
    return await waitWithin(work, 500, "Initial quota refresh is still pending. The account is saved; refresh quota later to verify it.");
  } catch (error) {
    return { error: { message: error instanceof Error ? error.message : String(error), timestamp: Math.floor(Date.now() / 1000) } };
  }
}

async function runAndFlush<T>(repo: AccountsRepository, task: () => Promise<T>): Promise<T> {
  try {
    return await task();
  } finally {
    await repo.flush?.();
  }
}

async function refreshImportedAccountQuotaInternal(
  repo: AccountsRepository,
  accountId: string
): Promise<QuotaRefreshResult> {
  const account = await repo.getAccount(accountId);
  if (!account) {
    throw createError.accountNotFound(accountId);
  }
  const tokens = await repo.getTokens(accountId);
  if (!tokens) {
    throw createError.accountNotFound(account.email);
  }

  const result = await refreshQuota(account, tokens, true, {
    allowTokenRefresh: account.tokenRefreshEnabled === true,
    ...(repo.refreshAccountTokens ? { renewTokens: () => repo.refreshAccountTokens(accountId) } : {})
  });
  const updatedAccount = await repo.updateQuota(
    accountId,
    result.quota,
    result.error,
    result.updatedTokens,
    result.updatedPlanType,
    result.updatedSubscriptionActiveUntil,
    tokens
  );
  if (!result.error && updatedAccount.quotaSummary) {
    const credTokens = result.updatedTokens ?? tokens;
    const credAccountId = updatedAccount.accountId ?? account.accountId ?? undefined;
    await syncResetCreditsSnapshot(repo, undefined, accountId, updatedAccount, credTokens.accessToken, credAccountId);
  }
  if (!result.error) {
    clearTokenAutomationError(accountId);
  }
  void repo.refreshSubscriptionState(accountId, true).then(async () => {
    await repo.flush?.();
  }).catch((error: unknown) => {
    const message = `The account was saved, but subscription details could not refresh: ${error instanceof Error ? error.message : String(error)}`;
    publishDashboardRealtime({ type: "dashboard:notice", level: "warning", message });
    if (!shouldSuppressDashboardNotifications()) void vscode.window.showWarningMessage(message);
  });
  return result;
}

async function retryQuotaFromTrackedAuthFile(
  repo: AccountsRepository,
  accountId: string,
  account: CodexManagerAccountRecord,
  tokens: CodexTokens,
  originalResult: QuotaRefreshResult
): Promise<{ result: QuotaRefreshResult; tokens: CodexTokens }> {
  if (typeof repo.syncActiveAccountFromAuthFile !== "function") {
    return { result: originalResult, tokens };
  }
  try {
    await repo.syncActiveAccountFromAuthFile();
    const [latestAccount, latestTokens] = await Promise.all([
      repo.getAccount(accountId),
      repo.getTokens(accountId, { bypassCache: true })
    ]);
    if (!latestAccount || !latestTokens || tokenSnapshot(latestTokens) === tokenSnapshot(tokens)) {
      return { result: originalResult, tokens };
    }

    return {
      result: await refreshQuota(latestAccount, latestTokens, true, { allowTokenRefresh: false }),
      tokens: latestTokens
    };
  } catch (error) {
    console.warn(`[codexManager] unable to retry quota from tracked auth.json for ${account.email}:`, error);
    return { result: originalResult, tokens };
  }
}

function tokenSnapshot(tokens: CodexTokens): string {
  return [tokens.idToken, tokens.accessToken, tokens.refreshToken ?? "", tokens.accountId ?? ""].join("\u0000");
}

async function syncResetCreditsSnapshot(
  repo: AccountsRepository,
  view: RefreshView | undefined,
  accountId: string,
  updatedAccount: CodexManagerAccountRecord,
  accessToken: string,
  remoteAccountId?: string
): Promise<boolean> {
  try {
    const excludedIds = updatedAccount.quotaSummary?.resetCreditsExcludedIds ?? [];
    const snapshot = excludedIds.length
      ? await fetchResetCredits(accessToken, remoteAccountId, excludedIds)
      : await fetchResetCredits(accessToken, remoteAccountId);
    if (updatedAccount.quotaSummary) {
      updatedAccount.quotaSummary.resetCreditsAvailable = snapshot.availableCount;
      updatedAccount.quotaSummary.resetCreditsNextExpiresAt = snapshot.nextExpiresAt;
      updatedAccount.quotaSummary.resetCreditsAvailableIds = snapshot.credits
        .filter((credit) => credit.status === undefined || credit.status === "available")
        .map((credit) => credit.id)
        .filter((id): id is string => Boolean(id));
    }
    const availableIds = updatedAccount.quotaSummary?.resetCreditsAvailableIds ?? [];
    // Always replace the persisted ID list, including with an empty list, so
    // credits fenced by the provider cannot leave a stale reset action behind.
    const update = repo.updateResetCreditsSnapshot(
      accountId,
      snapshot.availableCount,
      snapshot.nextExpiresAt,
      availableIds,
      snapshot.requestStartedAt,
      snapshot.generation
    );
    const applied = await update;
    if (applied === false) return false;
    view?.refresh();
    return true;
  } catch (error) {
    // A fresh quota response must not renew the age of a reset snapshot that
    // could not be reconciled. Retain rejection IDs, invalidate usable reserves.
    console.warn("[codexManager] reset reserves could not be verified", error);
    if (updatedAccount.quotaSummary) {
      updatedAccount.quotaSummary.resetCreditsAvailable = 0;
      updatedAccount.quotaSummary.resetCreditsNextExpiresAt = undefined;
      updatedAccount.quotaSummary.resetCreditsAvailableIds = [];
    }
    await repo.updateResetCreditsSnapshot(accountId, 0, undefined, []);
    await repo.flush?.();
    return false;
  }
}

export async function refreshSingleQuotaSafely(
  repo: AccountsRepository,
  view: RefreshView,
  accountId: string,
  options: {
    allowTokenRefresh?: boolean;
    forceRefresh?: boolean;
    announceFailure?: boolean;
    skipDisabled?: boolean;
    canUseAccount?: (accountId: string) => boolean;
  } = {}
): Promise<boolean> {
  try {
    if (options.canUseAccount && !options.canUseAccount(accountId)) {
      return false;
    }
    const result = await refreshSingleQuota(repo, view, accountId, {
      announce: false,
      allowTokenRefresh: options.allowTokenRefresh,
      skipDisabled: options.skipDisabled ?? true,
      forceRefresh: options.forceRefresh ?? false,
      refreshView: false,
      warnQuota: false,
      canUseAccount: options.canUseAccount
    });
    return !result.error && !result.skipped;
  } catch (error) {
    const account = await repo.getAccount(accountId);
    const label = account ? formatAccountToastLabel(account) : accountId;
    console.warn(`[codexManager] auto refresh failed for ${label}:`, error);
    if (options.announceFailure) {
      const message = error instanceof Error ? error.message : String(error);
      void vscode.window.showWarningMessage(getCommandCopy().failedToRefresh(label, message));
    }
    return false;
  }
}

function formatDisabledQuotaSkip(label: string): string {
  const lang = getLanguage();
  if (lang === "zh") {
    return `已跳过 ${label} 的配额刷新，因为该账号已禁用。`;
  }
  if (lang === "zh-hant") {
    return `已略過 ${label} 的配額重新整理，因為該帳號已停用。`;
  }
  return `Skipped quota refresh for ${label} because the account is disabled.`;
}

export async function maybeWarnForActiveQuota(repo: AccountsRepository): Promise<void> {
  const accounts = (await repo.listAccounts()).map(applyCoordinatedQuotaSnapshot);
  const active = accounts.find((account) => account.isActive);
  if (!active) {
    return;
  }
  await maybeWarnForAccount(repo, active.id);
}

let deferredForSessions = false;
let sessionWaitNotice: string | undefined;

export function isAutoSwitchWaitingForSessions(): boolean {
  const config = getCodexManagerConfiguration();
  return deferredForSessions && config.get<boolean | undefined>(AUTO_SWITCH_ENABLED, undefined) !== false &&
    config.get<boolean | undefined>("autoSwitchWaitForSessionsEnabled", undefined) !== false;
}

async function deferAutoSwitchForSessions(userInitiated = false): Promise<boolean> {
  const config = getCodexManagerConfiguration();
  const manual = autoSwitchManualOverride?.controller.signal;
  if (userInitiated || manual?.aborted || !config.get<boolean>(AUTO_SWITCH_ENABLED, true) || !config.get<boolean>("autoSwitchWaitForSessionsEnabled", false)) {
    deferredForSessions = false;
    sessionWaitNotice = undefined;
    return false;
  }
  let message: string | undefined;
  let waiting = false;
  let interrupt: (() => void) | undefined;
  const inspection = new AbortController();
  const configuration = onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration(`codexManager.${AUTO_SWITCH_ENABLED}`) || event.affectsConfiguration("codexManager.autoSwitchWaitForSessionsEnabled")) {
      if (!getCodexManagerConfiguration().get<boolean>(AUTO_SWITCH_ENABLED, true) || !getCodexManagerConfiguration().get<boolean>("autoSwitchWaitForSessionsEnabled", false)) inspection.abort(new Error("Session waiting is disabled."));
    }
  });
  try {
    const running = await Promise.race([
      waitWithin(readRunningCodexSessionIds(undefined, inspection.signal), 5_000, "Session inspection timed out", inspection.signal),
      new Promise<string[]>(resolve => {
        interrupt = () => resolve([]);
        if (manual?.aborted) interrupt();
        else manual?.addEventListener("abort", interrupt, { once: true });
      })
    ]);
    recordPersistentEvent("debug", "auto-switch", "Running sessions checked", { runningCount: running.length, interrupted: manual?.aborted === true });
    if (!manual?.aborted && running.length) { waiting = true; message = `Auto Switch is waiting for ${running.length} running session${running.length === 1 ? "" : "s"} to finish. Manual switching is still available.`; }
  } catch (error) {
    recordPersistentEvent("debug", "auto-switch", "Running sessions could not be verified", undefined, error);
    waiting = true;
    message = `Running sessions could not be verified. Auto Switch is waiting until session state can be verified. Manual switching is still available. ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    if (interrupt) manual?.removeEventListener("abort", interrupt);
    configuration?.dispose();
    inspection.abort();
  }
  if (manual?.aborted || !getCodexManagerConfiguration().get<boolean>(AUTO_SWITCH_ENABLED, true) ||
      !getCodexManagerConfiguration().get<boolean>("autoSwitchWaitForSessionsEnabled", false)) {
    waiting = false;
    message = undefined;
  }
  deferredForSessions = waiting;
  if (message && message !== sessionWaitNotice) {
    if (userInitiated) {
      recordAutoSwitchDashboardNotice(message, "warning");
      void vscode.window.showWarningMessage(message);
    } else {
      console.info("[codexManager] automatic switch waiting for running sessions", message);
    }
  }
  sessionWaitNotice = message;
  return deferredForSessions;
}

export function maybeAutoSwitchForActiveQuota(
  repo: AccountsRepository,
  view: RefreshView,
  options: AutoSwitchOptions = {}
): Promise<boolean> {
  return runWithDebugOperation("auto-switch", "Account selection", () => runAutoSwitchForActiveQuota(repo, view, options), {
    source: options.source ?? (options.userInitiated ? "auto-select-command" : "quota-evaluation"),
    trigger: autoSwitchTrigger(options),
    retry: options.delayedSource ? "configured-delay" : undefined,
    verifiedOnly: options.verifiedOnly === true,
    accountRef: toLogRef(options.modelCapacityAccountId ?? options.quotaRejectedAccountId ?? options.delayedSource?.id)
  }, switched => ({ outcome: switched ? "applied" : "no-change" }));
}

async function runAutoSwitchForActiveQuota(
  repo: AccountsRepository,
  view: RefreshView,
  options: AutoSwitchOptions
): Promise<boolean> {
  if (options.userInitiated) {
    for (const scheduled of scheduledAutoSwitches.values()) scheduled.cancel("manual-selection");
    elapsedAutoSwitchDelays.clear();
  }
  if (autoSwitchInFlight) {
    recordPersistentEvent("debug", "auto-switch", "Account selection already in progress", {
      action: options.quotaRejectedAccountId || options.delayedSource ? "wait-and-recheck" : options.userInitiated ? "promote-to-manual" : "join"
    });
    if (autoSwitchManualOverride && !options.verifiedOnly) autoSwitchManualOverride.options.verifiedOnly = false;
    if (options.quotaRejectedAccountId || options.delayedSource) {
      await autoSwitchInFlight;
      return maybeAutoSwitchForActiveQuota(repo, view, options);
    }
    if (options.userInitiated && autoSwitchManualOverride) {
      // Promote the serialized operation rather than queueing a second auth
      // mutation. A click interrupts only optional session inspection; all
      // existing and newly supplied ownership guards still apply.
      autoSwitchManualOverride.options.userInitiated = true;
      autoSwitchManualOverride.options.ignoreEnabled ||= options.ignoreEnabled;
      if (options.canUseAccount) autoSwitchManualOverride.guards.push(options.canUseAccount);
      autoSwitchManualOverride.controller.abort();
    }
    return autoSwitchInFlight;
  }

  const guards = options.canUseAccount ? [options.canUseAccount] : [];
  const runOptions = { ...options, canUseAccount: (accountId: string) => guards.every(guard => guard(accountId)) };
  const override = { controller: new AbortController(), options: runOptions, guards };
  autoSwitchManualOverride = override;

  // Rescue override is a local, passphrase-gated escape hatch for the shared
  // enablement registry. While it is active, automatic switching must be
  // allowed to consider accounts claimed by another PC as well.
  const task = runCrossWindowExclusive(
    `automation:account-switch:${getCodexHomeStateKey()}`,
    "Automatic account selection",
    async () => {
      repo.invalidateCachedIndex?.();
      return evaluateAutoSwitchForActiveQuota(repo, view, runOptions);
    }
  );
  autoSwitchInFlight = task;
  try {
    return await task;
  } catch (error) {
    const busy = error instanceof CrossWindowOperationBusyError;
    recordPersistentEvent("debug", "auto-switch", busy ? "Account selection busy in another host" : "Account selection failed", undefined, error);
    if (busy && !runOptions.userInitiated) return false;
    showAutoSwitchFailure(error, runOptions.userInitiated);
    return false;
  } finally {
    if (autoSwitchInFlight === task) {
      autoSwitchInFlight = undefined;
      if (autoSwitchManualOverride === override) autoSwitchManualOverride = undefined;
    }
  }
}

function autoSwitchTrigger(options: AutoSwitchOptions): "capacity" | "rejection" | "quota" {
  return options.modelCapacityAccountId ? "capacity" : options.quotaRejectedAccountId ? "rejection" : "quota";
}

async function deferAutoSwitchForConfiguredDelay(
  repo: AccountsRepository, view: RefreshView, active: CodexManagerAccountRecord, options: AutoSwitchOptions,
  matchedRules: string[]
): Promise<boolean> {
  const trigger = autoSwitchTrigger(options);
  const details = { trigger, matchedRules, accountRef: toLogRef(active.id) };
  if (options.userInitiated || options.delayedSource || getAutoSwitchDelayMs() === 0) {
    recordPersistentEvent("debug", "auto-switch", "Configured delay bypassed", {
      ...details, reason: options.userInitiated ? "manual-selection" : options.delayedSource ? "timer-already-elapsed" : "delay-disabled"
    });
    return false;
  }
  const home = getCodexHomeStateKey();
  const previous = scheduledAutoSwitches.get(trigger);
  const manualGeneration = await repo.readManualAccountSelectionGeneration();
  if (previous?.source.home === home && previous.source.id === active.id && previous.source.sessionStartedAt === active.sessionStartedAt && previous.source.manualGeneration === manualGeneration) {
    if (!options.verifiedOnly || previous.request.options.verifiedOnly) previous.request = { view, options };
    recordPersistentEvent("debug", "auto-switch", "Existing switch delay retained", {
      ...details, reason: "same-trigger-and-account", scheduledAt: previous.triggeredAt, dueAt: previous.triggeredAt + getAutoSwitchDelayMs()
    });
    options.onSwitchScheduled?.(previous.completion);
    return true;
  }
  previous?.cancel("source-changed");
  const delayMs = getAutoSwitchDelayMs();
  if (options.userInitiated || delayMs === 0) return false;
  const source = { home, id: active.id, sessionStartedAt: active.sessionStartedAt, manualGeneration };
  const elapsed = elapsedAutoSwitchDelays.get(trigger);
  const sameSource = elapsed?.source.home === home && elapsed.source.id === active.id &&
    elapsed.source.sessionStartedAt === active.sessionStartedAt && elapsed.source.manualGeneration === manualGeneration;
  const triggeredAt = sameSource ? elapsed.triggeredAt : Date.now();
  const scheduleDetails = { ...details, scheduledAt: triggeredAt };
  if (Date.now() >= triggeredAt + delayMs) {
    recordPersistentEvent("debug", "auto-switch", "Configured delay already satisfied", { ...scheduleDetails, delayMs, durationMs: Date.now() - triggeredAt });
    options.delayedSource = source;
    return false;
  }
  let resolve!: (switched: boolean) => void;
  const completion = new Promise<boolean>(settle => { resolve = settle; });
  let timer: ReturnType<typeof setTimeout>;
  const detach = () => {
    clearTimeout(timer);
    configuration.dispose();
    if (scheduledAutoSwitches.get(trigger) === scheduled) scheduledAutoSwitches.delete(trigger);
    if (elapsedAutoSwitchDelays.get(trigger)?.source.manualGeneration === source.manualGeneration) elapsedAutoSwitchDelays.delete(trigger);
  };
  const scheduled: ScheduledAutoSwitch = {
    source, triggeredAt, request: { view, options }, completion,
    cancel(reason) {
      detach();
      recordPersistentEvent("debug", "auto-switch", "Switch delay cancelled", { ...scheduleDetails, reason, durationMs: Date.now() - triggeredAt });
      resolve(false);
    }
  };
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (home !== getCodexHomeStateKey()) { scheduled.cancel("home-changed"); return; }
      detach();
      recordPersistentEvent("debug", "auto-switch", "Switch delay elapsed", { ...scheduleDetails, durationMs: Date.now() - triggeredAt });
      elapsedAutoSwitchDelays.set(trigger, { source, triggeredAt });
      void maybeAutoSwitchForActiveQuota(repo, scheduled.request.view, {
        ...scheduled.request.options, onSwitchScheduled: undefined, delayedSource: source
      }).then(resolve, () => resolve(false));
    }, Math.max(0, triggeredAt + getAutoSwitchDelayMs() - Date.now()));
    timer.unref?.();
  };
  const configuration = onDidChangeConfiguration(event => {
    if (event.affectsConfiguration("codexManager.codexHome") && home !== getCodexHomeStateKey()) {
      scheduled.cancel("home-changed");
    } else if (event.affectsConfiguration("codexManager.autoSwitchEnabled") &&
        !getCodexManagerConfiguration().get<boolean>(AUTO_SWITCH_ENABLED, true)) {
      scheduled.cancel("auto-switch-disabled");
    } else if (event.affectsConfiguration("codexManager.autoSwitchDelayMinutes")) {
      const updatedDelayMs = getAutoSwitchDelayMs();
      recordPersistentEvent("debug", "auto-switch", "Switch delay updated", {
        ...scheduleDetails, reason: "delay-setting-changed", delayMs: updatedDelayMs, dueAt: triggeredAt + updatedDelayMs
      });
      arm();
    }
  });
  scheduledAutoSwitches.set(trigger, scheduled);
  arm();
  recordPersistentEvent("debug", "auto-switch", "Switch delay scheduled", {
    ...scheduleDetails, reason: "configured-delay", delayMs, dueAt: triggeredAt + delayMs
  });
  options.onSwitchScheduled?.(completion);
  return true;
}

/** Prefer a switch/reset first, but positive quota remains usable below switch thresholds. */
export async function prepareAccountForAutoResume(
  repo: AccountsRepository,
  view: RefreshView,
  canUseAccount?: (accountId: string) => boolean
): Promise<boolean> {
  const config = getCodexManagerConfiguration();
  if (config.get<boolean>(AUTO_SWITCH_ENABLED, true)) {
    await maybeAutoSwitchForActiveQuota(repo, view, { source: "auto-resume-account-preparation", canUseAccount });
  }
  const active = (await repo.listAccounts()).find(account => account.isActive);
  const lastSwitch = getAutoSwitchRuntimeSnapshot().lastReason;
  const delayMs = getAutoResumeDelayMs(config);
  const dueAt = delayMs && lastSwitch?.fromAccountId !== lastSwitch?.toAccountId &&
    lastSwitch?.toAccountId === active?.id ? (lastSwitch?.createdAt ?? 0) + delayMs : 0;
  const reason = !active ? "no-active-account" :
    active.enabled === false ? "active-account-disabled" :
    !(canUseAccount?.(active.id) ?? true) ? "active-account-not-owned" :
    active.resetCreditAttempt ? "reset-pending" :
    needsWindowReloadForAccount(active.id) ? "host-reload-pending" :
    dueAt > Date.now() ? "post-switch-delay" :
    accountQuotaAvailability(active) !== "available" ? "quota-unavailable" :
    !isAutoQueueSnapshotFresh(toAutoQueueOrderValue(active), getAccountAutoQueuePolicy()) ? "quota-stale" : "verified-quota-available";
  const ready = reason === "verified-quota-available";
  recordPersistentEvent("debug", "auto-resume", "Recovery account readiness checked", {
    accountRef: toLogRef(active?.id), ready, reason, ...(reason === "post-switch-delay" ? { delayMs, dueAt } : {})
  });
  return ready;
}

function needsReauthorization(account: CodexManagerAccountRecord): boolean {
  return getQuotaIssueKind(account.quotaError) === 'auth' || isCredentialRejection(getTokenAutomationSnapshot().accounts[account.id]?.lastError);
}

function capacityReplacementAllowed(account: CodexManagerAccountRecord): boolean {
  return !account.tags?.some(isModelCapacityTag);
}

function isAutoSwitchCandidate(account: CodexManagerAccountRecord, options: AutoSwitchOptions): boolean {
  return !account.isActive &&
    capacityReplacementAllowed(account) &&
    (options.canUseAccount?.(account.id) ?? true) &&
    (options.ignoreEnabled || account.enabled !== false) &&
    !!account.quotaSummary && !account.quotaError && !needsReauthorization(account) &&
    isAutoQueueCandidateEligible(
      { ...toAutoQueueOrderValue(account), disabled: options.ignoreEnabled ? false : account.enabled === false },
      getAccountAutoQueuePolicy()
    );
}

async function evaluateAutoSwitchForActiveQuota(
  repo: AccountsRepository,
  view: RefreshView,
  options: AutoSwitchOptions,
  refreshedStaleCandidates = false,
  failedCandidateVerification = false,
  refreshedActive = false
): Promise<boolean> {
  const config = getCodexManagerConfiguration();
  const skip = (reason: string, details?: Record<string, unknown>): false => {
    recordPersistentEvent("debug", "auto-switch", "Account selection skipped", { reason, ...details });
    return false;
  };
  if (!options.ignoreEnabled && !config.get<boolean>(AUTO_SWITCH_ENABLED, true)) {
    lastBlockedAutoSwitchKey = undefined;
    deferredForSessions = false;
    elapsedAutoSwitchDelays.clear();
    return skip("auto-switch-disabled");
  }

  // Keep the runtime fallback aligned with the manifest and settings store.
  // Missing configuration must not silently use the old 20% emergency value,
  // otherwise auto-switch can fire well before the configured 5% default.
  const modelCapacity = options.modelCapacityAccountId !== undefined;
  const quotaRejected = options.quotaRejectedAccountId !== undefined;
  const rejectionAllowed = () => getCodexManagerConfiguration().get<boolean>('autoSwitchEnabled', true) && (options.canUseAccount?.(options.quotaRejectedAccountId!) ?? true);
  const capacityAllowed = () => getCodexManagerConfiguration().get<boolean>('autoSwitchEnabled', true) && getCodexManagerConfiguration().get<boolean>('modelCapacityAutoSwitchEnabled', true) && options.capacityStillNeeded?.() === true;
  if (modelCapacity && !capacityAllowed()) return skip("capacity-switch-disabled-or-no-longer-needed");
  const policy = getAccountAutoQueuePolicy();
  const hourlyThreshold = policy.hourlyThreshold;
  const weeklyThreshold = policy.weeklyThreshold;
  const hourlyQuotaControlEnabled = true;
  const accounts = (await repo.listAccounts()).map(applyCoordinatedQuotaSnapshot);
  const active = accounts.find((account) => account.isActive);
  const accountRef = toLogRef(active?.id);
  const scheduledSource = options.delayedSource;
  if (scheduledSource && (getCodexHomeStateKey() !== scheduledSource.home || active?.id !== scheduledSource.id || active.sessionStartedAt !== scheduledSource.sessionStartedAt ||
      await repo.readManualAccountSelectionGeneration() !== scheduledSource.manualGeneration))
    return skip("delayed-selection-source-changed", { accountRef, scheduledAccountRef: toLogRef(scheduledSource.id) });
  if (quotaRejected && (!active || active.id !== options.quotaRejectedAccountId || !rejectionAllowed()))
    return skip("rejected-account-no-longer-active-or-eligible", { accountRef });
  if (modelCapacity && (!active || active.id !== options.modelCapacityAccountId || !(options.canUseAccount?.(active.id) ?? true)))
    return skip("capacity-account-no-longer-active-or-eligible", { accountRef });
  const reauthorization = !!active && needsReauthorization(active);
  if (
    active && !modelCapacity && !quotaRejected && !reauthorization &&
    !refreshedActive && !options.verifiedOnly &&
    (options.ignoreEnabled || active.enabled !== false) &&
    (!hasFreshQuotaSnapshot(active) || active.quotaError || !active.quotaSummary)
  ) {
    recordPersistentEvent("debug", "auto-switch", "Verifying active account quota", { accountRef });
    const verified = await refreshSingleQuotaSafely(repo, view, active.id, {
      forceRefresh: true,
      skipDisabled: !options.ignoreEnabled,
      canUseAccount: options.canUseAccount
    });
    if (verified)
      return evaluateAutoSwitchForActiveQuota(
        repo,
        view,
        options,
        refreshedStaleCandidates,
        failedCandidateVerification,
        true
      );
  }
  if (
    !active ||
    (!options.ignoreEnabled && active.enabled === false) ||
    (!modelCapacity && !quotaRejected && !reauthorization && (!active.quotaSummary || active.quotaError || !hasFreshQuotaSnapshot(active)))
  ) {
    if (options.userInitiated) {
      void vscode.window.showWarningMessage("Auto Select unavailable — refresh the active account and retry.");
    }
    return skip(!active ? "no-active-account" : active.enabled === false ? "active-account-disabled" :
      active.quotaError ? "active-quota-error" : !active.quotaSummary ? "active-quota-missing" : "active-quota-stale", { accountRef });
  }
  if (isAutoSwitchLocked(active.id)) {
    if (options.userInitiated) {
      void vscode.window.showInformationMessage("Auto Select skipped — active account is locked.");
    }
    return skip("active-account-locked", { accountRef });
  }

  const activeHourlyTriggered =
    !reauthorization && !!active.quotaSummary && hourlyQuotaControlEnabled &&
    hasComparableHourlyWindow(active) &&
    active.quotaSummary!.hourlyPercentage <= hourlyThreshold;
  const activeWeeklyTriggered =
    !reauthorization && !!active.quotaSummary && hasComparableWeeklyWindow(active) && active.quotaSummary!.weeklyPercentage <= weeklyThreshold;
  const shouldSwitch = quotaRejected || modelCapacity || reauthorization || activeHourlyTriggered || activeWeeklyTriggered;
  const matchedRules = quotaRejected ? ["quota-rejected"] : modelCapacity ? ["model-capacity"] : reauthorization ? ["reauthorize"] : [
    ...(activeHourlyTriggered ? ["hourly-threshold"] : []), ...(activeWeeklyTriggered ? ["weekly-threshold"] : [])
  ];
  recordPersistentEvent("debug", "auto-switch", "Switch rules evaluated", {
    accountRef, matchedRules, hourlyThreshold, weeklyThreshold,
    hourlyRemaining: active.quotaSummary?.hourlyPercentage, weeklyRemaining: active.quotaSummary?.weeklyPercentage,
    delayMs: getAutoSwitchDelayMs(), waitForSessions: config.get<boolean>("autoSwitchWaitForSessionsEnabled", false),
    autoResetEnabled: policy.autoResetEnabled, manual: options.userInitiated === true
  });
  if (!shouldSwitch) {
    if (!options.delayedSource) scheduledAutoSwitches.get(autoSwitchTrigger(options))?.cancel("switch-rule-no-longer-matches");
    elapsedAutoSwitchDelays.delete(autoSwitchTrigger(options));
    lastBlockedAutoSwitchKey = undefined;
    deferredForSessions = false;
    sessionWaitNotice = undefined;
    if (options.userInitiated) {
      void vscode.window.showInformationMessage("No switch needed — active account has enough quota.");
    }
    return skip("no-matching-switch-rule", { accountRef });
  }

  if (await deferAutoSwitchForConfiguredDelay(repo, view, active, options, matchedRules)) return skip("configured-delay", { accountRef });
  const delayedSource = options.delayedSource;
  if (!reauthorization && await deferAutoSwitchForSessions(options.userInitiated)) return skip("waiting-for-sessions", { accountRef });

  const candidates = accounts
    .filter(account => isAutoSwitchCandidate(account, options))
    .sort(createAutoSwitchComparator());

  const next = candidates[0];
  if (!next) {
    if (options.verifiedOnly) return skip("no-verified-candidate-during-quota-sweep", { accountRef, accountCount: accounts.length });
    // The dashboard can show usable quota from the last snapshot while Auto
    // Select correctly refuses to switch on a stale or pre-session snapshot.
    // Refresh those otherwise eligible accounts once before reporting that no
    // capable account exists. A failed refresh remains inconclusive.
    const unverifiedCandidates = accounts.filter(
      (account) =>
        !account.isActive &&
        capacityReplacementAllowed(account) &&
        (options.canUseAccount?.(account.id) ?? true) &&
        (options.ignoreEnabled || account.enabled !== false) &&
        (!account.quotaSummary || account.quotaError || !hasFreshQuotaSnapshot(account))
    );
    if (unverifiedCandidates.length && !refreshedStaleCandidates) {
      recordPersistentEvent("debug", "auto-switch", "Verifying replacement quota", { accountRef, candidateCount: unverifiedCandidates.length });
      let verificationFailed = false;
      for (const candidate of unverifiedCandidates) {
        const refreshed = await refreshSingleQuotaSafely(repo, view, candidate.id, {
          forceRefresh: true,
          skipDisabled: !options.ignoreEnabled,
          canUseAccount: options.canUseAccount
        });
        if (!refreshed) verificationFailed = true;
        const verified = await repo.getAccount(candidate.id);
        // Continue selection as soon as one replacement passes verification.
        // The normal quota sweep can check the remaining pending accounts.
        if (refreshed && verified && isAutoSwitchCandidate(verified, options)) break;
      }
      view.refresh();
      return evaluateAutoSwitchForActiveQuota(repo, view, options, true, verificationFailed, true);
    }

    if (modelCapacity || quotaRejected) {
      recordAutoSwitchDashboardNotice(`${quotaRejected ? 'Quota rejection' : 'Model capacity'} switch deferred: no verified capable account is available.`, 'warning', { accountId: active.id });
      return skip("no-verified-candidate", { accountRef, matchedRules });
    }

    if (reauthorization) {
      const key = `reauthorize:${active.id}`;
      if (lastBlockedAutoSwitchKey !== key) {
        lastBlockedAutoSwitchKey = key;
        recordAutoSwitchDashboardNotice('The active account needs reauthorization. No verified replacement account is available; session recovery is retained.', 'warning', { accountId: active.id });
      }
      return skip("no-verified-reauthorization-replacement", { accountRef });
    }
    if (!active.quotaSummary) return skip("reset-requires-active-quota", { accountRef });
    const ownedAccounts = accounts.filter(account => options.canUseAccount?.(account.id) ?? true);
    const optedInReset = getAccountAutoQueuePolicy().autoResetEnabled ? undefined : selectAccountResetOverride(ownedAccounts);
    if (optedInReset) {
      if (optedInReset.isActive) return executeActiveResetPlan(repo, view, active, hourlyThreshold, weeklyThreshold, 0, options.canUseAccount, options.userInitiated, true);
      return executeResetPlan(repo, view, active, optedInReset, hourlyThreshold, weeklyThreshold, 0, options.canUseAccount, options.userInitiated, true, delayedSource?.manualGeneration);
    }
    if (getAccountAutoQueuePolicy().autoResetEnabled) {
      const resetThreshold = getAccountAutoQueuePolicy().resetWeeklyThreshold;
      if (
        usableAutoQueueResetCount(toAutoQueueOrderValue(active), getAccountAutoQueuePolicy()) > 0 &&
        hasComparableWeeklyWindow(active) &&
        active.quotaSummary!.weeklyPercentage <= resetThreshold
      ) {
        try {
          const resetResult = await executeActiveResetPlan(
            repo,
            view,
            active,
            hourlyThreshold,
            weeklyThreshold,
            resetThreshold,
            options.canUseAccount,
            options.userInitiated
          );
          if (!resetResult && options.userInitiated) {
            void vscode.window.showWarningMessage(
              "Auto Select cancelled — account state changed. Refresh and try again."
            );
          }
          return resetResult;
        } catch (error) {
          const fallback = findResetFailureFallback(
            (await repo.listAccounts()).filter((account) => options.canUseAccount?.(account.id) ?? true),
            active.id,
            options.ignoreEnabled === true,
            hourlyQuotaControlEnabled,
            hourlyThreshold,
            weeklyThreshold
          );
          if (!fallback) {
            throw error;
          }
          const fallbackResult = await executeResetFailureFallbackSwitch(
            repo,
            view,
            active,
            fallback,
            active,
            error,
            hourlyThreshold,
            weeklyThreshold,
            options.canUseAccount,
            options.userInitiated,
            delayedSource?.manualGeneration
          );
          if (!fallbackResult && options.userInitiated) {
            void vscode.window.showWarningMessage(
              "Auto Select cancelled — account state changed. Refresh and try again."
            );
          }
          return fallbackResult;
        }
      }
      const resetCandidate = accounts
        .filter(
          (account) =>
            !account.isActive &&
            (options.canUseAccount?.(account.id) ?? true) &&
            (options.ignoreEnabled || account.enabled !== false) &&
            !account.quotaError &&
            hasFreshQuotaSnapshot(account) &&
            usableAutoQueueResetCount(toAutoQueueOrderValue(account), getAccountAutoQueuePolicy()) > 0 &&
            hasComparableWeeklyWindow(account) &&
            account.quotaSummary!.weeklyPercentage <= resetThreshold
        )
        .sort(createAutoSwitchComparator())[0];
      if (resetCandidate) {
        try {
          const resetResult = await executeResetPlan(
            repo,
            view,
            active,
            resetCandidate,
            hourlyThreshold,
            weeklyThreshold,
            resetThreshold,
            options.canUseAccount,
            options.userInitiated,
            false,
            delayedSource?.manualGeneration
          );
          if (!resetResult && options.userInitiated) {
            void vscode.window.showWarningMessage(
              "Auto Select cancelled — account state changed. Refresh and try again."
            );
          }
          return resetResult;
        } catch (error) {
          const fallback = findResetFailureFallback(
            (await repo.listAccounts()).filter((account) => options.canUseAccount?.(account.id) ?? true),
            active.id,
            options.ignoreEnabled === true,
            hourlyQuotaControlEnabled,
            hourlyThreshold,
            weeklyThreshold
          );
          if (!fallback) {
            throw error;
          }
          const fallbackResult = await executeResetFailureFallbackSwitch(
            repo,
            view,
            active,
            fallback,
            resetCandidate,
            error,
            hourlyThreshold,
            weeklyThreshold,
            options.canUseAccount,
            options.userInitiated,
            delayedSource?.manualGeneration
          );
          if (!fallbackResult && options.userInitiated) {
            void vscode.window.showWarningMessage(
              "Auto Select cancelled — account state changed. Refresh and try again."
            );
          }
          return fallbackResult;
        }
      }
    }
    const blockedKey = [
      active.id,
      activeHourlyTriggered ? `hourly:${active.quotaSummary.hourlyPercentage}` : "",
      activeWeeklyTriggered ? `weekly:${active.quotaSummary.weeklyPercentage}` : "",
      `candidates:${accounts.length - 1}`,
      unverifiedCandidates.length || failedCandidateVerification ? "unverified" : "unavailable"
    ].join("|");
    if (options.userInitiated) {
      lastBlockedAutoSwitchKey = blockedKey;
      const message =
        unverifiedCandidates.length || failedCandidateVerification
          ? "Auto Select could not verify quota for an available account. Refresh its quota and retry."
          : accountQuotaAvailability(active) === 'available'
            ? "The current account still has quota. No replacement exceeds the switch thresholds; continuing on the current account."
            : "No account to switch — no capable account has enough quota remaining.";
      recordAutoSwitchDashboardNotice(message, "warning");
      void vscode.window.showWarningMessage(message);
    } else if (blockedKey !== lastBlockedAutoSwitchKey) {
      lastBlockedAutoSwitchKey = blockedKey;
      console.info("[codexManager] automatic account switch deferred until a safe candidate is available", { blockedKey });
    }
    return skip("no-eligible-replacement-or-reset", { accountRef, accountCount: accounts.length, unverifiedCount: unverifiedCandidates.length, failedCandidateVerification });
  }

  lastBlockedAutoSwitchKey = undefined;
  const recordedRules = quotaRejected || modelCapacity || reauthorization ? matchedRules : buildMatchedRules();
  const selection = { fromAccountRef: accountRef, toAccountRef: toLogRef(next.id), candidateCount: candidates.length };
  recordPersistentEvent("debug", "auto-switch", "Replacement account selected", { ...selection, matchedRules });
  // Session inspection can await native process checks. Complete it before
  // reading the state used to authorize the switch, since the user can switch
  // accounts or change automation settings while that inspection is pending.
  if (!reauthorization && await deferAutoSwitchForSessions(options.userInitiated)) return skip("waiting-for-sessions-before-commit", selection);
  // Revalidate the active identity immediately before mutating auth state. A
  // manual/dashboard switch may have won a race while candidate selection was
  // running; never switch based on that stale list snapshot.
  const latestAccounts = (await repo.listAccounts()).map(applyCoordinatedQuotaSnapshot);
  const latestActive = latestAccounts.find((account) => account.isActive);
  const latestNext = latestAccounts.find((account) => account.id === next.id);
  const latestPolicy = getAccountAutoQueuePolicy();
  if (
    !latestActive ||
    latestActive.id !== active.id ||
    isAutoSwitchLocked(active.id) ||
    !(quotaRejected ? rejectionAllowed() && latestActive.id === options.quotaRejectedAccountId && latestActive.enabled !== false : modelCapacity ? capacityAllowed() && latestActive.enabled !== false : reauthorization ? needsReauthorization(latestActive) && (options.ignoreEnabled || latestActive.enabled !== false) && (options.ignoreEnabled || getCodexManagerConfiguration().get<boolean>(AUTO_SWITCH_ENABLED, true)) : isAutoSelectionStillNeeded(latestActive, options.ignoreEnabled === true)) ||
    !latestNext ||
    !capacityReplacementAllowed(latestNext) ||
    latestNext.isActive ||
    !(options.canUseAccount?.(latestNext.id) ?? true) ||
    (!options.ignoreEnabled && latestNext.enabled === false) ||
    latestNext.quotaError || needsReauthorization(latestNext) ||
    latestNext.resetCreditAttempt ||
    !latestNext.quotaSummary ||
    !hasFreshQuotaSnapshot(latestNext) ||
    !isAutoQueueCandidateEligible(
      { ...toAutoQueueOrderValue(latestNext), disabled: options.ignoreEnabled ? false : latestNext.enabled === false },
      latestPolicy
    )
  ) {
    if (options.userInitiated) {
      void vscode.window.showWarningMessage("Auto Select cancelled — account state changed. Refresh and try again.");
    }
    return skip("active-account-or-replacement-failed-revalidation", {
      ...selection, latestActiveRef: toLogRef(latestActive?.id), replacementPresent: !!latestNext
    });
  }
  recordPersistentEvent("debug", "auto-switch", "Committing account switch", selection);
  await repo.switchAccount(latestNext.id, {
    expectedActiveAccountId: active.id,
    ...(delayedSource ? { manualSelectionGeneration: delayedSource.manualGeneration } : {}),
    ...(modelCapacity ? { verifyBeforeCommit: async () => {
      if (await deferAutoSwitchForSessions(options.userInitiated) || !capacityAllowed()) {
        throw new Error('Model capacity switching was deferred because running sessions or recovery settings changed.');
      }
    } } : {})
  });
  recordPersistentEvent("debug", "auto-switch", "Account switch committed", { ...selection, reloadNeeded: needsWindowReloadForAccount(latestNext.id) });
  console.info("[codexManager] auto switch completed", {
    trigger: quotaRejected ? 'quota_rejected' : modelCapacity ? "model_capacity" : reauthorization ? "reauthorize" :
      activeHourlyTriggered && activeWeeklyTriggered
        ? "hourly_and_weekly"
        : activeHourlyTriggered
          ? "hourly"
          : "weekly",
    reloadNeeded: needsWindowReloadForAccount(latestNext.id)
  });
  clearAutoSwitchLock(active.id);
  recordAutoSwitchReason({
    fromAccountId: active.id,
    fromEmail: active.email,
    toAccountId: latestNext.id,
    toEmail: latestNext.email,
    trigger: quotaRejected ? 'quota_rejected' : modelCapacity ? "model_capacity" : reauthorization ? "reauthorize" :
      activeHourlyTriggered && activeWeeklyTriggered
        ? "hourly_and_weekly"
        : activeHourlyTriggered
          ? "hourly"
          : "weekly",
    matchedRules: recordedRules,
    hourlyThreshold,
    weeklyThreshold,
    createdAt: Date.now()
  });
  view.markObservedAuthIdentity?.(latestNext.id);
  view.refresh();

  const decisionReason = getCodexManagerAccountAutoQueueEfficiency(latestNext, autoQueueScoringOptions()).reason;
  const switchMessage = quotaRejected ? `The backend rejected the previous account quota; switched to ${latestNext.email}.` : modelCapacity ? `Consecutive model-capacity failures; switched to ${latestNext.email}.` : reauthorization ? `The previous account needs reauthorization; switched to ${latestNext.email}.` : buildAutoSwitchSuccessMessage(latestNext, false, decisionReason);
  deferredForSessions = false; sessionWaitNotice = undefined;

  await finishAutoSwitchReload(latestNext, switchMessage, options.userInitiated, 'info', view.deferHostReload);
  return true;
}

async function refreshAllBeforeAutomationIfNeeded(
  repo: AccountsRepository,
  view: RefreshView,
  account: CodexManagerAccountRecord,
  bypassGap: boolean,
  canUseAccount?: (accountId: string) => boolean
): Promise<void> {
  if (!account.isActive || !account.quotaSummary || account.enabled === false) {
    return;
  }
  const config = getCodexManagerConfiguration();
  const warningThresholds = getQuotaWarningThresholds(config);
  const hourlyEnabled = true;
  const warningThresholdReached =
    (hourlyEnabled &&
      hasComparableHourlyWindow(account) &&
      account.quotaSummary.hourlyPercentage <= warningThresholds.hourly) ||
    (hasComparableWeeklyWindow(account) && account.quotaSummary.weeklyPercentage <= warningThresholds.weekly);
  const switchThresholds = getAccountAutoQueuePolicy();
  const switchThresholdReached =
    (hasComparableHourlyWindow(account) && account.quotaSummary.hourlyPercentage <= switchThresholds.hourlyThreshold) ||
    (hasComparableWeeklyWindow(account) && account.quotaSummary.weeklyPercentage <= switchThresholds.weeklyThreshold);
  if ((config.get<boolean>(QUOTA_WARNING_ENABLED, true) && warningThresholdReached) ||
      (config.get<boolean>(AUTO_SWITCH_ENABLED, true) && switchThresholdReached)) {
    await refreshAllBeforeAutoSwitchIfDue(repo, view, config, bypassGap, canUseAccount);
  }
}

/**
 * Refresh all enabled non-current accounts before switching or warning when
 * the safety toggle is enabled. The regular all-account refresh interval is
 * also the minimum gap between these safety sweeps; the current-account
 * scheduler remains independent.
 */
async function refreshAllBeforeAutoSwitchIfDue(
  repo: AccountsRepository,
  view: RefreshView,
  config: vscode.WorkspaceConfiguration,
  bypassGap = false,
  canUseAccount?: (accountId: string) => boolean
): Promise<boolean> {
  if (!config.get<boolean>("autoSwitchRefreshAllBeforeSwitchEnabled", true)) {
    return true;
  }
  const intervalMinutes = getAutoRefreshMinutes();
  const now = Date.now();
  const minGapMs = intervalMinutes * 60_000;
  if (!bypassGap && intervalMinutes > 0 && now - lastAutoSwitchSafetyRefreshAt < minGapMs) {
    return true;
  }
  if (autoSwitchSafetyRefreshInFlight) {
    return autoSwitchSafetyRefreshInFlight;
  }

  lastAutoSwitchSafetyRefreshAt = now;
  let allRefreshed = true;
  const task = (async (): Promise<boolean> => {
    const accounts = (await repo.listAccounts()).filter(
      (account) => account.enabled !== false && !account.isActive && (canUseAccount?.(account.id) ?? true)
    );
    for (const account of accounts) {
      if (
        !bypassGap &&
        (wasAccountQuotaCheckedWithin(account, minGapMs) ||
          wasQuotaCheckedWithin(account.id, minGapMs) ||
          (typeof account.lastQuotaAt === "number" && Date.now() - account.lastQuotaAt < minGapMs))
      ) {
        continue;
      }
      const refreshed = await refreshSingleQuotaSafely(repo, view, account.id, {
        allowTokenRefresh: true,
        forceRefresh: true,
        announceFailure: false,
        skipDisabled: true,
        canUseAccount
      });
      if (!refreshed) allRefreshed = false;
      if (refreshed && vscode.env.appHost === 'node') {
        const verified = await repo.getAccount(account.id);
        if (verified && isAutoSwitchCandidate(verified, { canUseAccount })) {
          await maybeAutoSwitchForActiveQuota(repo, view, { source: "pre-switch-quota-verification", canUseAccount, verifiedOnly: true });
        }
      }
    }
    return allRefreshed;
  })();
  autoSwitchSafetyRefreshInFlight = task;
  try {
    return await task;
  } finally {
    if (autoSwitchSafetyRefreshInFlight === task) {
      autoSwitchSafetyRefreshInFlight = undefined;
    }
  }
}

async function executeActiveResetPlan(
  repo: AccountsRepository,
  view: RefreshView,
  active: CodexManagerAccountRecord,
  hourlyThreshold: number,
  weeklyThreshold: number,
  resetThreshold: number,
  canUseAccount?: (accountId: string) => boolean,
  userInitiated = false,
  accountOverride = false
): Promise<boolean> {
  const details = { accountRef: toLogRef(active.id), resetThreshold, accountOverride };
  recordPersistentEvent("debug", "auto-switch", "Current account reset selected", details);
  if (await deferAutoSwitchForSessions(userInitiated)) return false;
  if (!(await isExpectedActiveAccount(repo, active.id))) {
    return false;
  }
  const redeemed = await redeemAccountResetCredit(
    repo,
    active.id,
    async (account) => account.isActive && !isAutoSwitchLocked(active.id) && (canUseAccount?.(account.id) ?? true) &&
      isAutoSelectionStillNeeded(account) && isAutomaticResetAllowed(account, accountOverride) &&
      (!accountOverride || allAccountsWeeklyExhausted((await repo.listAccounts()).filter(candidate => canUseAccount?.(candidate.id) ?? true))),
    () => refreshResetQuota(repo, view, active.id)
  );
  recordPersistentEvent("debug", "auto-switch", "Current account reset settled", { ...details, redeemed });
  if (!redeemed) return false;
  if (!(await isExpectedActiveAccount(repo, active.id))) {
    return false;
  }
  clearAutoSwitchLock(active.id);
  recordAutoSwitchReason({
    fromAccountId: active.id,
    fromEmail: active.email,
    toAccountId: active.id,
    toEmail: active.email,
    trigger: "reset",
    matchedRules: ["quota", "reset_plan", "active_account"],
    hourlyThreshold,
    weeklyThreshold,
    createdAt: Date.now()
  });
  view.refresh();
  const message = `Reset quota for ${active.email}; staying on the current account (weekly threshold ${resetThreshold}%).`;
  recordAutoSwitchDashboardNotice(message, "info", { accountId: active.id });
  void vscode.window.showInformationMessage(message);
  return true;
}

async function executeResetPlan(
  repo: AccountsRepository,
  view: RefreshView,
  active: CodexManagerAccountRecord,
  next: CodexManagerAccountRecord,
  hourlyThreshold: number,
  weeklyThreshold: number,
  resetThreshold: number,
  canUseAccount?: (accountId: string) => boolean,
  userInitiated = false,
  accountOverride = false,
  manualSelectionGeneration?: number
): Promise<boolean> {
  const details = { fromAccountRef: toLogRef(active.id), toAccountRef: toLogRef(next.id), resetThreshold, accountOverride };
  recordPersistentEvent("debug", "auto-switch", "Replacement account reset selected", details);
  if (await deferAutoSwitchForSessions(userInitiated)) return false;
  if (!(await isExpectedActiveAccount(repo, active.id))) {
    return false;
  }
  const redeemed = await redeemAccountResetCredit(
    repo,
    next.id,
    async (account) =>
      !account.isActive &&
      !isAutoSwitchLocked(active.id) &&
      (canUseAccount?.(account.id) ?? true) &&
      isAutomaticResetAllowed(account, accountOverride) &&
      (!accountOverride || allAccountsWeeklyExhausted((await repo.listAccounts()).filter(candidate => canUseAccount?.(candidate.id) ?? true))) &&
      isAutoSelectionStillNeeded((await repo.getAccount(active.id)) ?? active),
    () => refreshResetQuota(repo, view, next.id)
  );
  recordPersistentEvent("debug", "auto-switch", "Replacement account reset settled", { ...details, redeemed });
  if (!redeemed) return false;
  if (await deferAutoSwitchForSessions(userInitiated)) return false;
  if (!(await isExpectedActiveAccount(repo, active.id))) {
    return false;
  }
  const latestActive = await repo.getAccount(active.id);
  const latestNext = await repo.getAccount(next.id);
  if (
    !latestActive ||
    !isAutoSelectionStillNeeded(latestActive) ||
    !latestNext ||
    !(canUseAccount?.(next.id) ?? true) ||
    !isAutoQueueCandidateEligible(toAutoQueueOrderValue(latestNext), getAccountAutoQueuePolicy())
  )
    return false;
  await repo.switchAccount(next.id, {
    expectedActiveAccountId: active.id,
    ...(manualSelectionGeneration !== undefined ? { manualSelectionGeneration } : {})
  });
  recordPersistentEvent("debug", "auto-switch", "Switch after reset committed", details);
  clearAutoSwitchLock(active.id);
  recordAutoSwitchReason({
    fromAccountId: active.id,
    fromEmail: active.email,
    toAccountId: next.id,
    toEmail: next.email,
    trigger: "reset",
    matchedRules: ["quota", "reset_plan"],
    hourlyThreshold,
    weeklyThreshold,
    createdAt: Date.now()
  });
  view.markObservedAuthIdentity?.(next.id);
  view.refresh();
  const switchMessage = `Reset quota for ${next.email} and switched to it (weekly threshold ${resetThreshold}%).`;
  await finishAutoSwitchReload(next, switchMessage, userInitiated, 'info', view.deferHostReload);
  return true;
}

function findResetFailureFallback(
  accounts: CodexManagerAccountRecord[],
  activeAccountId: string,
  ignoreEnabled: boolean,
  hourlyEnabled: boolean,
  hourlyThreshold: number,
  weeklyThreshold: number
): CodexManagerAccountRecord | undefined {
  return accounts
    .filter(
      (account) =>
        !account.isActive &&
        account.id !== activeAccountId &&
        !account.tags?.some(isModelCapacityTag) &&
        (ignoreEnabled || account.enabled !== false) &&
        !!account.quotaSummary &&
        !account.quotaError &&
        isAutoQueueCandidateEligible(
          { ...toAutoQueueOrderValue(account), disabled: ignoreEnabled ? false : account.enabled === false },
          {
            ...getAccountAutoQueuePolicy(),
            hourlyEnabled,
            hourlyThreshold,
            weeklyThreshold
          }
        )
    )
    .sort(createAutoSwitchComparator())[0];
}

async function executeResetFailureFallbackSwitch(
  repo: AccountsRepository,
  view: RefreshView,
  active: CodexManagerAccountRecord,
  next: CodexManagerAccountRecord,
  resetAccount: CodexManagerAccountRecord,
  resetError: unknown,
  hourlyThreshold: number,
  weeklyThreshold: number,
  canUseAccount?: (accountId: string) => boolean,
  userInitiated = false,
  manualSelectionGeneration?: number
): Promise<boolean> {
  recordPersistentEvent("debug", "auto-switch", "Fallback switch after reset failure selected", {
    fromAccountRef: toLogRef(active.id), toAccountRef: toLogRef(next.id), resetAccountRef: toLogRef(resetAccount.id)
  }, resetError);
  if (await deferAutoSwitchForSessions(userInitiated)) return false;
  if (!(await isExpectedActiveAccount(repo, active.id))) {
    return false;
  }
  const latestActive = await repo.getAccount(active.id);
  const latestNext = await repo.getAccount(next.id);
  if (
    !latestActive ||
    !isAutoSelectionStillNeeded(latestActive) ||
    !latestNext ||
    !(canUseAccount?.(next.id) ?? true) ||
    !isAutoQueueCandidateEligible(toAutoQueueOrderValue(latestNext), getAccountAutoQueuePolicy())
  )
    return false;
  const detail = resetError instanceof Error ? resetError.message : String(resetError);
  await repo.switchAccount(next.id, {
    expectedActiveAccountId: active.id,
    ...(manualSelectionGeneration !== undefined ? { manualSelectionGeneration } : {})
  });
  lastBlockedAutoSwitchKey = undefined;
  clearAutoSwitchLock(active.id);
  recordAutoSwitchReason({
    fromAccountId: active.id,
    fromEmail: active.email,
    toAccountId: next.id,
    toEmail: next.email,
    trigger: "reset",
    matchedRules: ["quota", "reset_plan", "reset_failed_fallback"],
    hourlyThreshold,
    weeklyThreshold,
    createdAt: Date.now()
  });
  view.markObservedAuthIdentity?.(next.id);
  view.refresh();

  const switchMessage = `Automatic reset failed for ${resetAccount.email} (${detail}); switched to ${next.email}.`;
  // The reset failure is actionable context and must remain visible even when
  // the account switch also requires a window reload or prompt.
  recordAutoSwitchDashboardNotice(switchMessage, "warning", { accountId: next.id, switchResult: "switched" });
  void vscode.window.showWarningMessage(switchMessage);
  await finishAutoSwitchReload(next, switchMessage, userInitiated, "warning", view.deferHostReload);
  return true;
}

async function finishAutoSwitchReload(
  account: CodexManagerAccountRecord,
  message: string,
  userInitiated = false,
  level: "info" | "warning" = "info",
  deferHostReload = false
): Promise<void> {
  recordPersistentEvent("debug", "auto-switch", "Switch follow-up evaluated", {
    accountRef: toLogRef(account.id), reloadDeferred: deferHostReload, reloadNeeded: needsWindowReloadForAccount(account.id),
    host: vscode.env.appHost === "node" ? "standalone" : "vscode", userInitiated
  });
  recordAutoSwitchDashboardNotice(message, level, { accountId: account.id, switchResult: "switched" });
  if (deferHostReload) return;
  void handleCodexAppRestartPreference({ allowManualPrompt: false });
  if (vscode.env.appHost === 'node') return;
  if (level === "info") void vscode.window.showInformationMessage(message);
  if (!needsWindowReloadForAccount(account.id)) return;
  queueAutoSwitchNotice(`${message} Codex reloaded.`, account.id);
  try {
    const reloaded = await autoReloadWindowForAccount(account.id, !userInitiated);
    if (!reloaded) {
      consumeAutoSwitchNotice();
      const pending = needsWindowReloadForAccount(account.id);
      const notice = `${message}${pending ? " Automatic reload was cancelled. Reload VS Code to apply this account." : " Reload not needed."}`;
      recordAutoSwitchDashboardNotice(notice, pending ? "warning" : level, { accountId: account.id, switchResult: "switched" });
      if (pending) void vscode.window.showWarningMessage(notice);
    }
  } catch (error) {
    consumeAutoSwitchNotice();
    throw new Error(`${message} VS Code could not reload: ${error instanceof Error ? error.message : String(error)}. Run Developer: Reload Window to apply this account.`);
  }
}

async function isExpectedActiveAccount(repo: AccountsRepository, accountId: string): Promise<boolean> {
  const account = await repo.getAccount(accountId);
  return account?.isActive === true && !isAutoSwitchLocked(accountId);
}

export async function maybeWarnForAccount(
  repo: AccountsRepository,
  accountId: string,
  canUseAccount?: (accountId: string) => boolean
): Promise<void> {
  const config = getCodexManagerConfiguration();
  if (!config.get<boolean>(QUOTA_WARNING_ENABLED, true)) {
    quotaWarningCounts.clear();
    return;
  }

  const warningThresholds = getQuotaWarningThresholds(config);
  const hourlyQuotaControlEnabled = true;
  let account = applyOptionalCoordinatedQuotaSnapshot(await repo.getAccount(accountId));
  if (!account) {
    clearQuotaWarningCountsForAccount(accountId);
    return;
  }
  if (
    !account?.isActive ||
    !account.quotaSummary ||
    account.quotaError ||
    account.enabled === false ||
    !hasFreshQuotaSnapshot(account)
  ) {
    clearQuotaWarningCountsForAccount(accountId);
    return;
  }

  const copy = getQuotaWarningCopy();
  const warningThresholdReached =
    (hourlyQuotaControlEnabled &&
      hasComparableHourlyWindow(account) &&
      account.quotaSummary.hourlyPercentage <= warningThresholds.hourly) ||
    (hasComparableWeeklyWindow(account) && account.quotaSummary.weeklyPercentage <= warningThresholds.weekly);
  if (warningThresholdReached) {
    // Refresh non-current accounts only after the warning limit is reached, so
    // the notification's recommended switch target is based on fresh data.
    // The helper is throttled by autoRefreshMinutes to prevent refresh storms.
    const safetyReady = await refreshAllBeforeAutoSwitchIfDue(repo, { refresh: () => undefined }, config);
    if (!safetyReady) {
      return;
    }
    account = applyOptionalCoordinatedQuotaSnapshot(await repo.getAccount(accountId));
    if (
      !account?.quotaSummary ||
      account.quotaError ||
      account.enabled === false ||
      !account.isActive ||
      !hasFreshQuotaSnapshot(account)
    ) {
      clearQuotaWarningCountsForAccount(accountId);
      return;
    }
  }

  const accounts = (await repo.listAccounts()).map(applyCoordinatedQuotaSnapshot);
  // A switch can complete while the safety refresh/list operation is in flight.
  // Re-read the target before constructing the warning to avoid using stale
  // state from the previous active session.
  account = applyOptionalCoordinatedQuotaSnapshot(await repo.getAccount(accountId));
  if (
    !account?.isActive ||
    !account.quotaSummary ||
    account.quotaError ||
    account.enabled === false ||
    !hasFreshQuotaSnapshot(account)
  ) {
    clearQuotaWarningCountsForAccount(accountId);
    return;
  }

  const checks: Array<{
    dimension: "hourly" | "weekly";
    label: string;
    value: number;
    threshold: number;
  }> = [];
  const weeklyLabel = hasComparableWeeklyWindow(account)
    ? resolveLongQuotaLabel(account.planType, account.quotaSummary.weeklyWindowMinutes, getLanguage(), copy.weeklyLabel)
    : undefined;
  if (hourlyQuotaControlEnabled && hasComparableHourlyWindow(account)) {
    checks.push({
      dimension: "hourly",
      label: copy.hourlyLabel,
      value: account.quotaSummary.hourlyPercentage,
      threshold: warningThresholds.hourly
    });
  } else {
    clearQuotaWarningCount(account.id, "hourly");
  }
  if (weeklyLabel) {
    checks.push({
      dimension: "weekly",
      label: weeklyLabel,
      value: account.quotaSummary.weeklyPercentage,
      threshold: warningThresholds.weekly
    });
  } else {
    clearQuotaWarningCount(account.id, "weekly");
  }

  for (const check of checks) {
    const warnKey = `${account.id}:${check.dimension}:${check.threshold}`;
    if (typeof check.value !== "number" || check.value > check.threshold) {
      quotaWarningCounts.delete(warnKey);
      continue;
    }

    const warningCount = quotaWarningCounts.get(warnKey) ?? 0;
    if (warningCount >= MAX_WARNINGS_PER_CYCLE) {
      continue;
    }

    quotaWarningCounts.set(warnKey, warningCount + 1);
    const accountLabel = account.email;
    const switchTarget = selectQuotaWarningSwitchTarget(
      accounts.filter((candidate) => canUseAccount?.(candidate.id) ?? true),
      account,
      check.dimension,
      check.threshold
    );
    // Native notification actions have very limited horizontal space. The
    // destination email is unambiguous here; omit workspace/plan prefixes.
    const switchAccount = switchTarget ? copy.switchAccount(switchTarget.email) : undefined;
    const resetAccount = copy.resetAccount(accountLabel);
    const resetAvailable = (account.quotaSummary.resetCreditsAvailable ?? 0) > 0;
    const actions = [
      ...(switchAccount ? [switchAccount] : []),
      ...(resetAvailable ? [resetAccount] : []),
      copy.selectAccount,
      copy.later
    ];
    const warningMessage =
      copy.message(accountLabel, check.label, check.value, check.threshold) +
      (check.dimension !== "weekly" && weeklyLabel
        ? ` ${copy.balanceSummary(weeklyLabel, account.quotaSummary.weeklyPercentage)}`
        : "");
    const prompt: DashboardActionPrompt = {
        kind: "quotaWarning",
        accountId: account.id,
        message: warningMessage,
        switchAccountId: switchTarget?.id,
        switchLabel: switchAccount,
        resetLabel: resetAvailable ? resetAccount : undefined,
        selectLabel: copy.selectAccount,
        laterLabel: copy.later
    };
    if (shouldSuppressDashboardNotifications() && recordDashboardActionPrompt(prompt)) {
      continue;
    }
    void withMirroredActionPrompt(prompt, () => vscode.window.showWarningMessage(warningMessage, ...actions)).then((selection) => {
      if (switchAccount && switchTarget && selection === switchAccount) {
        void vscode.commands.executeCommand("codexManager.switchAccount", switchTarget);
      } else if (selection === resetAccount) {
        void vscode.commands.executeCommand("codexManager.consumeResetCredit", account);
      } else if (selection === copy.selectAccount) {
        void vscode.commands.executeCommand("codexManager.switchAccount");
      }
    });
  }
}

function hasFreshQuotaSnapshot(account: CodexManagerAccountRecord, now = Date.now()): boolean {
  return isAutoQueueSnapshotFresh(toAutoQueueOrderValue(account), getAccountAutoQueuePolicy(now));
}

function applyOptionalCoordinatedQuotaSnapshot(
  account: CodexManagerAccountRecord | undefined
): CodexManagerAccountRecord | undefined {
  return account ? applyCoordinatedQuotaSnapshot(account) : undefined;
}

function applyCoordinatedQuotaSnapshot(account: CodexManagerAccountRecord): CodexManagerAccountRecord {
  const snapshot = getCoordinatedQuotaSnapshot(account);
  if (!snapshot || !account.quotaSummary) return account;
  // Timestamp-only or partial peer messages may suppress duplicate fetches,
  // but cannot refresh the age of a missing local quota dimension.
  if (
    account.quotaError ||
    (hasComparableHourlyWindow(account) && snapshot.hourlyPercentage === undefined) ||
    (hasComparableWeeklyWindow(account) && snapshot.weeklyPercentage === undefined)
  )
    return account;
  return {
    ...account,
    lastQuotaAt: snapshot.checkedAt,
    quotaSummary: {
      ...account.quotaSummary,
      hourlyPercentage: snapshot.hourlyPercentage ?? account.quotaSummary.hourlyPercentage,
      hourlyResetTime: snapshot.hourlyResetTime ?? account.quotaSummary.hourlyResetTime,
      weeklyPercentage: snapshot.weeklyPercentage ?? account.quotaSummary.weeklyPercentage,
      weeklyResetTime: snapshot.weeklyResetTime ?? account.quotaSummary.weeklyResetTime,
      // Reset IDs/exclusions are local verified metadata. A peer count alone
      // must not resurrect a rejected credit or carry another count's expiry.
      resetCreditsAvailable: hasFreshQuotaSnapshot(account) ? account.quotaSummary.resetCreditsAvailable : undefined,
      resetCreditsNextExpiresAt: hasFreshQuotaSnapshot(account)
        ? account.quotaSummary.resetCreditsNextExpiresAt
        : undefined
    }
  };
}

export function selectQuotaWarningSwitchTarget(
  accounts: CodexManagerAccountRecord[],
  active: CodexManagerAccountRecord,
  dimension: "hourly" | "weekly",
  threshold: number
): CodexManagerAccountRecord | undefined {
  return accounts
    .filter((candidate) => {
      if (candidate.id === active.id || candidate.isActive || candidate.enabled === false) return false;
      if (candidate.tags?.some(isModelCapacityTag)) return false;
      if (!candidate.quotaSummary || candidate.quotaError) return false;
      if (!isAutoQueueCandidateEligible(toAutoQueueOrderValue(candidate), getAccountAutoQueuePolicy())) return false;
      if (dimension === "hourly") {
        return !hasComparableHourlyWindow(candidate) || candidate.quotaSummary.hourlyPercentage > threshold;
      }
      return !hasComparableWeeklyWindow(candidate) || candidate.quotaSummary.weeklyPercentage > threshold;
    })
    .sort(createAutoSwitchComparator())[0];
}

function clearQuotaWarningCount(accountId: string, dimension: "hourly" | "weekly"): void {
  const prefix = `${accountId}:${dimension}:`;
  for (const key of quotaWarningCounts.keys()) {
    if (key.startsWith(prefix)) {
      quotaWarningCounts.delete(key);
    }
  }
}

function clearQuotaWarningCountsForAccount(accountId: string): void {
  const prefix = `${accountId}:`;
  for (const key of quotaWarningCounts.keys()) {
    if (key.startsWith(prefix)) {
      quotaWarningCounts.delete(key);
    }
  }
}

export function formatAccountToastLabel(account: CodexManagerAccountRecord): string {
  const team = account.accountName?.trim();
  if (team) {
    return `${team} · ${account.email}`;
  }
  return account.email;
}

function createAutoSwitchComparator() {
  const policy = getAccountAutoQueuePolicy();
  return (left: CodexManagerAccountRecord, right: CodexManagerAccountRecord) =>
    compareCodexManagerAccountAutoQueueOrder(left, right, policy);
}

function autoQueueScoringOptions() {
  return getAccountAutoQueuePolicy();
}

function isAutomaticResetAllowed(account: CodexManagerAccountRecord, accountOverride = false): boolean {
  const policy = getAccountAutoQueuePolicy();
  return (
    account.autoResetAllowed === true &&
    (accountOverride ? policy.autoSwitchEnabled : policy.autoResetEnabled) &&
    account.enabled !== false &&
    !account.quotaError &&
    hasFreshQuotaSnapshot(account) &&
    hasComparableWeeklyWindow(account) &&
    account.quotaSummary!.weeklyPercentage <= (accountOverride ? 0 : policy.resetWeeklyThreshold)
  );
}

async function refreshResetQuota(
  repo: AccountsRepository,
  view: RefreshView,
  accountId: string
): Promise<QuotaRefreshResult> {
  const result = await refreshSingleQuota(repo, view, accountId, {
    announce: false,
    warnQuota: false,
    forceRefresh: true,
    refreshView: false,
    reconcileResetAttempt: false
  });
  if (result.error || result.skipped)
    throw new Error(result.error?.message ?? "Reset quota could not be verified. Refresh before retrying.");
  const account = await repo.getAccount(accountId);
  if (
    account?.resetCreditAttempt &&
    result.requestStartedAt !== undefined &&
    result.requestStartedAt < account.resetCreditAttempt.attemptedAt
  ) {
    throw new Error("Quota refresh began before the reset. Refresh quota again to verify its outcome.");
  }
  if (
    !account ||
    !isAutoQueueCandidateEligible(
      { ...toAutoQueueOrderValue(account), resetCreditAttempt: false },
      getAccountAutoQueuePolicy()
    )
  ) {
    throw new Error("Reset did not restore enough usable quota. The account was not selected.");
  }
  return result;
}

export { getAccountAutoQueuePolicy } from "./autoQueueOrder";

function isAutoSelectionStillNeeded(active: CodexManagerAccountRecord, ignoreEnabled = false): boolean {
  const policy = getAccountAutoQueuePolicy();
  if (!active.isActive || isAutoSwitchLocked(active.id)) return false;
  if (
    !ignoreEnabled &&
    (!getCodexManagerConfiguration().get<boolean>(AUTO_SWITCH_ENABLED, true) || active.enabled === false)
  )
    return false;
  if (!active.quotaSummary || active.quotaError || !hasFreshQuotaSnapshot(active)) return false;
  return (
    (hasComparableHourlyWindow(active) && active.quotaSummary.hourlyPercentage <= policy.hourlyThreshold) ||
    (hasComparableWeeklyWindow(active) && active.quotaSummary.weeklyPercentage <= policy.weeklyThreshold)
  );
}

function buildMatchedRules(): string[] {
  return ["quota"];
}

function buildAutoSwitchSuccessMessage(
  account: CodexManagerAccountRecord,
  reloaded = false,
  reason?: ReturnType<typeof getCodexManagerAccountAutoQueueEfficiency>["reason"]
): string {
  const copy = getDashboardCopy(getLanguage());
  const template = reloaded ? copy.autoSwitchToastSwitchedAndReloaded : copy.autoSwitchToastSwitched;
  const message = template.replace("{account}", account.email);
  if (reloaded || !reason) return message;
  if (reason === "quota-expiring") return `${message} Selected to use quota before its next reset.`;
  if (reason === "long-window-protected") return `${message} Selected while protecting scarce long-window quota.`;
  if (reason === "starred-priority") return `${message} Selected by queue priority.`;
  return `${message} Selected for the best usable quota balance.`;
}

function showAutoSwitchFailure(error: unknown, userInitiated = false): void {
  const detail = error instanceof Error ? error.message : String(error);
  const key = detail.trim().toLowerCase();
  const now = Date.now();
  if (
    !userInitiated &&
    lastAutoSwitchFailure?.key === key &&
    now - lastAutoSwitchFailure.shownAt < AUTO_SWITCH_FAILURE_NOTICE_COOLDOWN_MS
  ) {
    return;
  }
  lastAutoSwitchFailure = { key, shownAt: now };
  const message = `Auto switch failed: ${detail}. Check the account and retry.`;
  if (!userInitiated) {
    console.warn("[codexManager] automatic account switch failed; it will retry", detail);
    return;
  }
  recordAutoSwitchDashboardNotice(message, "error");
  void vscode.window.showErrorMessage(message);
}
