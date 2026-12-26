import * as vscode from "vscode";
import { unwatchFile, watchFile } from 'node:fs';
import type { AccountsRepository } from "../storage";
import type { WebDashboardServer } from "./webDashboardServer";
import { getAutoRefreshMinutes, getAutoRefreshCurrentMinutes, getCodexManagerConfiguration, isRuntimeModuleEnabled } from "../infrastructure/config/extensionSettings";
import { getAuthJsonPath } from '../codex/authFile';
import { initAutoSwitchRuntimeState } from "../presentation/workbench/autoSwitchState";
import { registerAutoRefreshScheduler, registerTokenRefreshScheduler } from "../presentation/workbench/schedulerRegistration";
import { registerSessionRecording } from "./sessionRecording";
import { registerCodexSessionQueue } from "./codexSessionQueue";
import { registerCodexGoalContinuation } from "./codexGoalContinuation";
import { registerCompletedGoalCleanup } from './completedGoalCleanup';
import { registerStorageMaintenance } from './storageMaintenance';
import { registerStandaloneCapacityRetry } from './standaloneCapacityRetry';
import { registerWorkspaceTerminalMonitoring } from "./workspaceTools";
import { registerModelCapacitySwitch } from "./modelCapacitySwitch";
import { registerStandaloneQuotaRecovery } from "./standaloneQuotaRecovery";
import { registerQuotaRecoveryAutoResume } from "./quotaRecoveryAutoResume";
import { registerCodexSessionAutoResumeTracking, resumePersistedCodexSessions, scheduleCodexSessionAutoResume } from "./codexSessionAutoResume";
import { resumeNativeProviderSessions } from './codexSessionResume';
import { AccountsCommandService } from "../application/accounts/commandService";
import { waitWithin } from '../utils/concurrency';
import { resolveCodexHome } from './codexSessionResume';
import { prepareAccountForAutoResume, refreshSingleQuota } from '../application/accounts/quota';
import { setupManagerMcp } from './codexManagerMcpSetup';
import { CrossWindowOperationBusyError } from '../utils/crossWindowOperations';
import { isSqliteBusy } from '../storage/sqliteState';

/** Start only after this host owns the port, so a rejected competing host cannot automate accounts. */
export function registerNodeBackgroundServices(context: vscode.ExtensionContext, repo: AccountsRepository, dashboard: WebDashboardServer,
  canUseAccount: (accountId: string) => boolean = () => !getCodexManagerConfiguration().get<boolean>("encryptedSyncEnabled", false)): void {
  initAutoSwitchRuntimeState(context);
  void setupManagerMcp(context, true).catch(error => console.warn('[codexManager] automatic local MCP setup failed:', error));
  const refresh = () => dashboard.publishLocalStateChange();
  const authPath = getAuthJsonPath();
  let authRetry: NodeJS.Timeout | undefined;
  let authWatcherDisposed = false;
  const reconcileAuth = () => {
    clearTimeout(authRetry);
    if (authWatcherDisposed || !isRuntimeModuleEnabled('codex')) return;
    void repo.syncActiveAccountFromAuthFile({ importMissing: true }).then(refresh)
      .catch(error => {
        if (authWatcherDisposed) return;
        if (error instanceof CrossWindowOperationBusyError || isSqliteBusy(error)) {
          clearTimeout(authRetry);
          authRetry = setTimeout(reconcileAuth, 1_000).unref();
        } else console.warn('[codexManager] standalone Codex login sync deferred:', error);
      });
  };
  watchFile(authPath, { persistent: false, interval: 1_000 }, reconcileAuth);
  context.subscriptions.push({ dispose: () => {
    authWatcherDisposed = true;
    clearTimeout(authRetry);
    unwatchFile(authPath, reconcileAuth);
  } });
  reconcileAuth();
  const view = { refresh };
  const commands = new AccountsCommandService(context, repo, view, canUseAccount, undefined, canUseAccount);
  const canResume = async () => {
    if (await prepareAccountForAutoResume(repo, view, canUseAccount)) return true;
    await waitWithin(Promise.resolve(context.workspaceState.update(`codexManager.quotaRecovery:${resolveCodexHome()}`, true)), 5000, 'Startup recovery could not save deferred work.');
    return false;
  };
  context.subscriptions.push(
    vscode.commands.registerCommand("codexManager.refreshQuota", (account: Parameters<AccountsCommandService["refreshQuota"]>[0]) => commands.refreshQuota(account)),
    vscode.commands.registerCommand("codexManager.refreshAllQuotas", (options: Parameters<AccountsCommandService["refreshAllQuotas"]>[0]) => commands.refreshAllQuotas(options))
  );
  registerWorkspaceTerminalMonitoring(context);
  registerSessionRecording(context);
  registerCodexSessionQueue(context);
  registerCodexGoalContinuation(context, repo, canUseAccount);
  registerCompletedGoalCleanup(context);
  registerStorageMaintenance(context);
  registerStandaloneCapacityRetry(context, repo, canUseAccount);
  context.subscriptions.push(
    registerCodexSessionAutoResumeTracking(context),
    registerModelCapacitySwitch(repo, view, canUseAccount),
    registerStandaloneQuotaRecovery(repo, canUseAccount, account => refreshSingleQuota(repo, view, account.id, {
      announce: false, warnQuota: false, forceRefresh: true, skipDisabled: true, allowTokenRefresh: false, canUseAccount
    }), refresh),
    registerQuotaRecoveryAutoResume(context, repo, canUseAccount, undefined, { observeRejectedTurns: false }),
    registerAutoRefreshScheduler({ context, repo, onRefresh: refresh, canRefreshAccount: canUseAccount }),
    registerTokenRefreshScheduler({ context, repo, view, checkIntervalMs: 15 * 60_000, skewSeconds: 5 * 60, canRefreshAccount: canUseAccount }),
    scheduleCodexSessionAutoResume(async signal => {
      if (!(await canResume())) return "account-not-ready";
      if (signal.aborted) return;
      await resumeNativeProviderSessions(signal);
      const result = await resumePersistedCodexSessions(context, undefined, undefined, canResume);
      // Automatic standalone recovery is reflected by live session/account state; it must not block the UI with a toast.
      return result.failed.some(failure => !failure.held) ? "saved-session-recovery-incomplete" : false;
    }, 0)
  );
  // Standalone has no VS Code activation refresh pass; check quotas once after
  // ownership is established instead of waiting for the first interval.
  if (getAutoRefreshMinutes() > 0 || getAutoRefreshCurrentMinutes() > 0) {
    void commands.refreshAllQuotas({ silent: true, forceRefresh: true, respectQuotaCheckGap: false })
      .catch(error => console.warn("[codexManager] standalone quota refresh failed:", error));
  }
}
