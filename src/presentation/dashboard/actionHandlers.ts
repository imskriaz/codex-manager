import { checkSystemStartup } from '../../services/systemStartupCheck';
import { clearModelCapacityTags } from '../../services/modelCapacitySwitch';
import { ClaudeTurnCancelledError } from '../../services/claudeSessions';
import { CodexAccountQuotaRejectedError } from '../../services/codexAppServerRpc';
import { normalizeWorkspaceModel, providerForWorkspaceModel, workspaceSessionProviderLabels } from '../../domain/dashboard/workspaceSessionProviders';
import { saveCodexFallbackCatalog } from '../../services/codexFallbackCatalog';
import { loadCodexModels, testCodexModel } from '../../services/codexSessionResume';
import { apiAccountValidation, clearApiAccountSelection, importCurrentApiAccounts, isApiAccountId, listApiAccounts, removeApiAccount, selectApiAccount, setApiAccountEnabled, setApiAccountQueuePriority, refreshApiAccounts, saveValidatedApiAccount } from '../../services/apiAccounts';
import { nativeProviderLabels } from '../../services/nativeLogins';
import { cancelProviderSignIn, nativeAccountProvider, nativeProviders, providerAccountHasLogin, providerSignIn, readProviderAccounts, refreshProviderAccount, removeProviderAccount, setProviderAccountEnabled, setProviderAccountPriority, setProviderAccountTags, startProviderSignIn, submitProviderSignInCode, switchProviderAccount, unloadProviderAccount, importProviderLogin, type NativeProvider } from '../../services/providerAccounts';
import { isProviderBusy } from '../../services/providerActivity';
import { readClaudeAdaptiveEffort, readClaudeProxyContextWindows, readClaudeProxyMapping, saveClaudeProxyMapping } from '../../services/aiProxyModelMapping';
import { requestLocalTeamSettings } from '../../services/teamSettingsRequest';
import { AlwaysOnlineServer } from '../../services/alwaysOnlineServer';
import { MASTER_USERNAME_ENV, normalizeMasterOfficeUsername, resolveMasterOfficeUsername } from '../../services/officeUsers';
import { runCrossWindowExclusive } from '../../utils/crossWindowOperations';
import { localMasterActor, recordDashboardOfficeAudit, recordSessionInitiator, withOfficeActor, withSessionInitiator, type OfficeActor } from '../../services/officeAudit';
import { readNativeCodexSessionRunning } from "../../services/codexNativeSessionStatus";
import { chatAttachmentPreviews, prepareChatInput } from '../../domain/chatAttachments';
import { browseWorkspaceFolders, createWorkspaceFolder, createWorkspaceProject, readWorkspaceProjects, renameWorkspaceProject, removeWorkspaceProject } from '../../services/workspaceProjects';
import { moveProjectTask, startProjectTaskSession } from '../../services/projectTaskMovement';
import { clearPersistentLogs, exportPersistentLogs, recordPersistentEvent } from "../../utils/persistentLog";
import { dismissMaintenanceProject, getMaintenanceJob, readMaintenancePage, inspectMaintenanceStorage, previewMaintenance, runMaintenance } from "../../services/maintenance";
import { reopenCodexUi } from "../../services/codexUiRecovery";
import { restartManagerHost, stopManagerHost } from '../../utils/managerHostRestart';
import { resumeCodexSessionWork } from "../../services/codexSessionRecovery";
import { normalizeNativePath } from "../../utils/nativePaths";
import { runAccountBatch } from "../../application/accounts/batch";
import * as vscode from "vscode";
import { readWorkspaceTerminalActivity } from "../../services/dashboardRealtime";
import { workspaceTerminal } from '../../services/workspaceTerminalPty';
import { workspaceBrowser } from '../../services/workspaceBrowser';
import { manageSessionArtifacts } from '../../services/sessionArtifacts';
import { readSessionImageChunk } from '../../services/codexSessionImages';
import { isSessionImageReference } from '../../domain/sessionImageSource';
import { workspaceSurface } from '../../services/workspaceSurfaces';
import { workspaceGit } from '../../services/workspaceGit';
import { workspaceGitHub } from '../../services/workspaceGitHub';
import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { resolveAccountHealth } from "../../application/accounts/health";
import { refreshImportedAccountQuota, refreshSingleQuota } from "../../application/accounts/quota";
import type { QuotaRefreshResult } from "../../services/quota";
import { redeemAccountResetCredit } from "../../application/accounts/resetCreditRedemption";
import { fetchResetCredits } from "../../services/quota";
import { fetchAccountDailyUsage } from "../../services/usage";
import {
  archiveCodexCliSession,
  isAppServerTurnSettling,
  cancelCodexCliSessionTurn,
  CodexCliTurnCancelledError,
  deleteCodexCliSession,
  forkCodexCliSession,
  openCodexSessionInVsCode,
  openNewCodexWebview,
  readCodexCliComposerConfig,
  readCodexSkills,
  readCodexArchiveMaintenanceState,
  readCodexCliSessionSummary,
  resolveCodexHome,
  resolveRecordedSessionProject,
  readNewCodexCliSessionSummary,
  readCodexCliSessions,
  getCodexSessionReadNotice,
  readCodexCliSessionMessages,
  readCodexCliSessionMessagePage,
  renameCodexCliSession,
  moveCodexCliSession,
  setCodexSessionGoalStatus,
  clearCodexSessionGoal,
  resumeCodexSessionGoal,
  setCodexSessionAutoResume,
  setCodexSessionQueue,
  setCodexSessionAccess,
  startCodexCliSession,
  sendCodexCliSessionMessage,
  steerCodexCliSessionTurn,
  unarchiveCodexCliSession,
  withCodexAppServerTransport,
  browserCodexAppServerTransport
} from "../../services/codexSessionResume";
import { getCodexManagerConfiguration, isRuntimeModuleEnabled } from "../../infrastructure/config/extensionSettings";
import { isCodexSessionAutoResumeEnabled } from "../../services/codexSessionPreferences";
import { listPendingCodexAppServerPrompts, respondCodexAppServerPrompt } from "../../services/codexAppServerPrompts";
import { getCodexSessionLiveState } from "../../services/codexSessionLive";
import { unloadAuthFile, runCodexHomeOperation } from "../../codex";
import { queryDashboardUsage, saveDashboardUsageHistory } from "../../services/dashboardUsageHistory";
import { loadDailyTokenUsage } from "../../services/dailyTokenUsage";
import {
  cancelWorkspaceTerminalCommand,
  closeWorkspaceTerminal,
  commitWorkspaceChanges,
  pushWorkspaceBranch,
  deleteWorkspaceFile,
  listWorkspaceTerminals,
  createWorkspaceTerminal,
  focusWorkspaceTerminal,
  listWorkspaceFiles,
  readWorkspaceFile,
  readWorkspaceFileDownload,
  saveWorkspaceFileDownload,
  readWorkspaceFileRevision,
  readWorkspaceEnvironment,
  runWorkspaceTerminalCommand,
  saveWorkspaceFile,
  WorkspaceTerminalCommandError
} from "../../services/workspaceTools";
import { stabilizeSessionProjectPaths } from "../../services/sessionProjectBindings";
import { getEncryptedSyncSettingsFailure } from "../../services/encryptedSync";
import type {
  DashboardActionName,
  DashboardActionPayload, DashboardActionResultPayload,
  DashboardBatchResultFailure,
  DashboardBatchResult,
  DashboardCliSessionSummary,
  DashboardClientMessage,
  DashboardHostMessage,
  DashboardNotice,
  DashboardSessionQuotaLimit
} from "../../domain/dashboard/types";
import type { CodexManagerAccountRecord, CodexManagerBackup } from "../../core/types";
import type { DashboardLanguage } from "../../localization/languages";
import { getErrorMessage } from "../../core";
import type { SwitchAccountCommandResult } from "../../application/accounts/commandService";
import { AccountsRepository } from "../../storage";
import { normalizeAccountTags } from '../../domain/accountTags';
import { waitWithin } from "../../utils/concurrency";
import { coordinateCodexSessions } from '../../services/sessionCoordination';
import { t } from "../../utils";
import { appendImportedDebugLogs, getDebugLogSnapshot, showNetworkDebugLogs } from "../../utils/debug";
import { isAutoSwitchLocked, updateAutoSwitchLock } from "../workbench/autoSwitchState";
import { getTokenAutomationSnapshot } from "../workbench/tokenAutomationState";
import { copyDashboardApiToken, createDashboardApiToken, listDashboardApiTokens, revokeDashboardApiToken } from '../../services/dashboardApiToken';
import { readProjectBoard, readSavedProjectBoard, readProjectTaskDetails } from '../../services/projectBoard';
import { getSqliteStateStore } from '../../storage/sqliteState';
import { clearCapacityHistory } from '../../storage/sqliteCapacityHistory';
import { isConfirmedSessionDeleted } from '../../storage/sqliteSessions';
import { providerConversation } from '../../services/sessionProviders';
import { deleteProjectTask, saveProjectTaskWithAttachments, addProjectCommentWithAttachments, readProjectAttachment, createProjectShare, revokeProjectShares, resetProjectTaskStart } from '../../services/projectTasks';
import { resolveWorkspaceProjectPathAsync } from '../../services/workspaceTools';
import {
  clearQueuedAccountSwitch,
  getCurrentWindowRuntimeAccountKey,
  setCurrentWindowRuntimeAccountId
} from "../workbench/windowRuntimeAccount";
import { parseSharedJsonInput, toFailureMessage, toImportActionPayload } from "./actionUtils";
import { homedir } from "node:os";
import { manageWorkspaceRuntime } from '../../services/workspaceRuntimes';
import { readApiProxyHistory, clearApiProxyHistory } from '../../services/aiProxyHistory';

import type { DashboardOAuthCoordinator } from "./oauthCoordinator";
import { ExtensionSettingsStore } from "../../infrastructure/config/extensionSettings";
import { handleDashboardSettingUpdate, normalizeCloudflaredDomain } from "./settings";
import {
  deferWindowReloadForAccount,
  handleCodexAppRestartPreference,
  promptWindowReloadForAccount
} from "../../application/accounts/switchEffects";
import { consumeDashboardActionNotice, shouldSuppressDashboardNotifications } from "../../utils/notificationPolicy";
import { runWithPersistentOperation } from "../../utils/persistentLog";
import { DailyUsageUnavailableError } from "../../domain/dailyUsage";
import { markOnboardingCompleted } from "../../services/onboarding";
import { cancelCodexSessionAutoResume, withCodexSessionRecovery } from "../../services/codexSessionAutoResume";
import { filterCliSessionsBySection, interruptedMcpAntigravityModel, isCodexQuotaInterruption } from "../../domain/codexSessionState";
import {
  clearTokenAutomationError,
  markTokenAutomationRefreshFailure,
  markTokenAutomationRefreshSuccess
} from "../workbench/tokenAutomationState";

export type DashboardActionContext = {
  context: vscode.ExtensionContext;
  repo: AccountsRepository;
  resolveLanguage: () => DashboardLanguage;
  schedulePublishState: () => void;
  publishState: (force?: boolean) => Promise<void>;
  oauth: DashboardOAuthCoordinator;
  /** Browser actions must never open VS Code-owned prompts or confirmations. */
  hostKind?: "webview" | "browser";
  localMasterAccess?: boolean;
  authenticatedMasterAccess?: boolean;
  actor?: OfficeActor;
  startLocalWebDashboard?: () => Promise<void>;
  configureEncryptedSync?: (passphrase: string, confirmation: string, currentPassphrase?: string, deferSync?: boolean) => Promise<boolean>;
  syncEncryptedAccounts?: () => Promise<boolean>;
  setEncryptedSyncRegistryOverride?: (enabled: boolean, passphrase?: string) => Promise<boolean>;
  getRemoteCliSessions?: () => DashboardCliSessionSummary[];
};

const ACCOUNT_REQUIRED_ACTIONS = new Set<DashboardActionName>([
  "exportAuthFile",
  "setAutoSwitchLock",
  "reauthorize",
  "resyncProfile",
  "dismissHealthIssue",
  "details",
  "refresh",
  "remove",
  "toggleAccountEnabled",
  "setAccountQueuePriority",
  "setAccountTags",
  "setAccountTokenRefreshEnabled",
  "setAccountAutoResetAllowed",
  "refreshToken",
  "getResetCredits",
  "getDailyUsage",
  "consumeResetCredit"
]);

type SessionActionResult = Awaited<ReturnType<typeof executeDashboardActionMessageCore>>;
type SessionActionRequest = { fingerprint: string; expiresAt: number; result: Promise<SessionActionResult> };
const sessionActionRequestsByContext = new WeakMap<vscode.ExtensionContext, {
  active: Map<string, SessionActionRequest>;
  receipts: Map<string, SessionActionRequest>;
  fingerprints: Map<string, SessionActionRequest>;
}>();
const SESSION_REQUEST_TTL_MS = 10 * 60_000;
const SESSION_DUPLICATE_FENCE_MS = 5_000;
const MAX_SESSION_REQUESTS = 128;
const MAX_SESSION_RECEIPTS = 2048;
const ROUTINE_DASHBOARD_ACTIONS = new Set<DashboardActionName>([
  'getMasterUsername', 'getDailyUsage', 'getUsageGraph', 'viewLogs', 'downloadLogs', 'clearLogs', 'getMaintenanceStatus',
  'getMaintenancePage', 'getCodexSkills', 'listCodexCliSessions', 'getCodexCliSessionMessages', 'getCodexSubAgentMessages',
  'getWorkspaceEnvironment', 'listWorkspaceFiles', 'readWorkspaceFile', 'listWorkspaceTerminals', 'getProjectBoard',
  'getProjectTaskDetails', 'refreshView'
]);

function retainSessionReceipt(cache: Map<string, SessionActionRequest>, key: string, receipt: SessionActionRequest): void {
  if (cache.size >= MAX_SESSION_RECEIPTS) cache.delete(cache.keys().next().value!);
  cache.set(key, receipt);
}

export function executeDashboardActionMessage(
  ctx: DashboardActionContext,
  message: Extract<DashboardClientMessage, { type: "dashboard:action" }>
): ReturnType<typeof executeDashboardActionMessageInTransport> {
  const actor = ctx.actor ?? (ctx.hostKind !== "browser" ? localMasterActor : { id: "host", name: "Host service" });
  return withOfficeActor(actor, async () => {
    const audit = message.payload?.automatic !== true && !message.requestId?.startsWith?.("auto-") && !ROUTINE_DASHBOARD_ACTIONS.has(message.action);
    const recordingStarted = audit ? recordDashboardOfficeAudit(message.action, "started", actor, message.payload?.sessionId) : undefined;
    const outcome = await withCodexAppServerTransport(ctx.hostKind === "browser" ? browserCodexAppServerTransport() : "stdio", () => executeDashboardActionMessageInTransport(ctx, message));
    const result = { ...outcome, ...(outcome.payload ? { payload: { ...outcome.payload } } : {}) };
    const warn = (message: string) => {
      const notice = result.payload?.notice;
      result.payload = { ...result.payload, notice: { level: 'warning', message: notice ? `${notice.message} ${message}` : message } };
    };
    const sessionId = result.payload?.cliSession?.id ?? message.payload?.sessionId;
    if (result.status === "completed" && sessionId && ["startCodexCliSession", "sendCodexCliSessionMessage", "steerCodexCliSessionTurn"].includes(message.action)) {
      try { recordSessionInitiator(sessionId, actor); }
      catch { warn('The session action completed, but its user attribution could not be saved.'); }
    }
    if (result.payload?.cliSession) {
      const releasedForView = result.payload.cliSession.mcpReleased === true;
      result.payload.cliSession = { ...withSessionInitiator(result.payload.cliSession), ...(releasedForView ? { mcpReleased: true } : {}) };
    }
    if (result.payload?.cliSessions) result.payload.cliSessions = result.payload.cliSessions.map(withSessionInitiator);
    if (audit) {
      const [started, finished] = await Promise.all([recordingStarted, recordDashboardOfficeAudit(message.action, result.status, actor, sessionId)]);
      if (!started || !finished) warn('The action finished, but its audit record could not be saved.');
    }
    return result;
  });
}

async function executeDashboardActionMessageInTransport(
  ctx: DashboardActionContext,
  message: Extract<DashboardClientMessage, { type: "dashboard:action" }>
): Promise<{
  status: Extract<DashboardHostMessage, { type: "dashboard:action-result" }>["status"];
  payload?: Extract<DashboardHostMessage, { type: "dashboard:action-result" }>["payload"];
  errorMessage?: string;
  expected?: boolean;
}> {
  if (["startCodexCliSession", "sendCodexCliSessionMessage", "steerCodexCliSessionTurn", "cancelCodexCliSessionTurn",
    "openNewCodexWebview", "reopenCodexUi", "resumeCodexSessions", "setCodexSessionGoalStatus", "setCodexSessionAccess", "renameCodexCliSession",
    "forkCodexCliSession", "archiveCodexCliSession", "unarchiveCodexCliSession", "deleteCodexCliSession"].includes(message.action) ||
    (message.action === "openCodexCliSession" && (ctx.hostKind !== "browser" || message.payload?.openInVsCode === true)))
    cancelCodexSessionAutoResume("Auto Resume was cancelled for this manual action.");
  // Routine reads and the console itself must not generate audit traffic.
  if (message.action === 'sessionArtifact') {
    if (ctx.hostKind === 'browser' && ctx.authenticatedMasterAccess !== true && ctx.actor?.id !== 'local-mcp') {
      return { status: 'failed', errorMessage: 'Artifacts are managed from the master dashboard or local Codex Manager MCP.' };
    }
    if (message.payload?.artifactRequest?.operation === 'list') return executeDashboardActionMessageCore(ctx, message);
  }
  if (["viewLogs", "downloadLogs", "clearLogs", "getMaintenanceStatus", "getMaintenancePage",
    "getUsageGraph", "getCodexSkills", "listCodexCliSessions", "getCodexCliSessionMessages", "getCodexSubAgentMessages",
    "getWorkspaceEnvironment", "listWorkspaceFiles", "readWorkspaceFile", "listWorkspaceTerminals", "workspaceTerminal", "workspaceBrowser", "workspacePanel", "coordinateCodexSessions"
  ].includes(message.action)) return executeDashboardActionMessageCore(ctx, message);
  const execute = () => runWithPersistentOperation(
    `dashboard:${message.action}`,
    () => executeDashboardActionMessageCore(ctx, message),
    { hostKind: ctx.hostKind ?? "webview" },
    (result) => ({ status: result.status, errorMessage: result.errorMessage, expected: result.expected })
  );
  if (!["sessionArtifact", "createWorkspaceProject", "startCodexCliSession", "sendCodexCliSessionMessage", "steerCodexCliSessionTurn", "resumeCodexSessions", "setCodexSessionGoalStatus", "respondCodexServerRequest", "setCodexSessionAccess"].includes(message.action)) return execute();
  if (typeof message.requestId !== "string" || !message.requestId.trim() || message.requestId.length > 256)
    return { status: "failed", errorMessage: "The session request identifier is invalid. Refresh the session and try again." };
  let sessionActionRequests = sessionActionRequestsByContext.get(ctx.context);
  if (!sessionActionRequests) {
    sessionActionRequests = { active: new Map(), receipts: new Map(), fingerprints: new Map() };
    sessionActionRequestsByContext.set(ctx.context, sessionActionRequests);
  }
  const { active, receipts, fingerprints } = sessionActionRequests;
  const now = Date.now();
  for (const [key, receipt] of receipts) if (receipt.expiresAt <= now) receipts.delete(key);
  for (const [key, receipt] of fingerprints) if (receipt.expiresAt <= now) fingerprints.delete(key);
  const scope = [ctx.actor?.id ?? (ctx.hostKind === 'browser' ? 'host' : localMasterActor.id), ctx.authenticatedMasterAccess === true];
  const key = JSON.stringify([...scope, message.requestId]);
  const fingerprint = createHash('sha256').update(JSON.stringify([...scope, message.action, message.accountId, message.payload])).digest('hex');
  const existing = active.get(key) ?? receipts.get(key);
  if (existing) return existing.fingerprint === fingerprint ? existing.result : {
    status: "failed", errorMessage: "This request identifier was already used for a different session action. Refresh and try again."
  };
  const recent = fingerprints.get(fingerprint);
  if (recent) {
    const alias = { ...recent, expiresAt: now + SESSION_REQUEST_TTL_MS };
    retainSessionReceipt(receipts, key, alias);
    void recent.result.then(result => {
      alias.result = Promise.resolve(compactSessionActionResult(result));
      alias.expiresAt = Date.now() + SESSION_REQUEST_TTL_MS;
    });
    return recent.result;
  }
  if (active.size >= MAX_SESSION_REQUESTS) return {
    status: "failed", errorMessage: "The session request queue is full. Wait for active requests to finish before retrying."
  };
  const settle = (result: SessionActionResult): SessionActionResult => {
    active.delete(key);
    // Retain the outcome, without retaining transcripts, attachments or live snapshots.
    const receipt = { fingerprint, expiresAt: Date.now() + SESSION_REQUEST_TTL_MS,
      result: Promise.resolve(message.action === 'sessionArtifact' ? result : compactSessionActionResult(result)) };
    retainSessionReceipt(receipts, key, receipt);
    if (fingerprints.get(fingerprint) === request) fingerprints.set(fingerprint, { ...receipt, expiresAt: request.expiresAt });
    return result;
  };
  const request = { fingerprint, expiresAt: now + SESSION_DUPLICATE_FENCE_MS,
    result: Promise.resolve().then(execute).then(settle, (error: unknown) => settle({ status: 'failed', errorMessage: getErrorMessage(error) })) };
  active.set(key, request);
  if (["startCodexCliSession", "sendCodexCliSessionMessage", "steerCodexCliSessionTurn"].includes(message.action)) {
    retainSessionReceipt(fingerprints, fingerprint, request);
  }
  return request.result;
}

function compactSessionActionResult(result: SessionActionResult): SessionActionResult {
  return { status: result.status, errorMessage: result.errorMessage,
    payload: result.payload ? { cliSession: result.payload.cliSession, notice: result.payload.notice, sessionQuotaLimit: result.payload.sessionQuotaLimit } : undefined };
}

function isSessionQuotaError(message: string): boolean {
  return isCodexQuotaInterruption(message) || /\b(?:you(?:'ve| have) )?hit your limit\b/i.test(message);
}

async function executeDashboardActionMessageCore(
  ctx: DashboardActionContext,
  message: Extract<DashboardClientMessage, { type: "dashboard:action" }>
): Promise<{
  status: Extract<DashboardHostMessage, { type: "dashboard:action-result" }>["status"];
  payload?: Extract<DashboardHostMessage, { type: "dashboard:action-result" }>["payload"];
  errorMessage?: string;
  expected?: boolean;
}> {
  let status: Extract<DashboardHostMessage, { type: "dashboard:action-result" }>["status"] = "completed";
  let payload: Extract<DashboardHostMessage, { type: "dashboard:action-result" }>["payload"];
  let errorMessage: string | undefined;
  let expected = false;

  try {
    if (ACCOUNT_REQUIRED_ACTIONS.has(message.action) && !message.accountId) {
      throw new Error("This action requires an account. Refresh the dashboard and try again.");
    }
    const selectionGeneration = message.action === 'switch' && message.accountId && ctx.hostKind === 'browser' && !nativeAccountProvider(message.accountId)
      ? await ctx.repo.beginManualAccountSelection?.() : undefined;
    if (message.accountId && isApiAccountId(message.accountId)) {
      const account = listApiAccounts().find(item => item.id === message.accountId);
      if (!account) throw new Error('That API account no longer exists. Refresh and retry.');
      let notice: DashboardNotice;
      if (message.action === 'switch') {
        if (selectionGeneration !== undefined && await ctx.repo.readManualAccountSelectionGeneration() !== selectionGeneration)
          throw new Error('This switch was cancelled because a newer manual account selection replaced it.');
        selectApiAccount(account.id);
        notice = { level: 'info', message: `Selected ${account.name} for new ${account.provider === 'openai' ? 'OpenAI' : 'Claude'} turns. Running turns keep their credentials.` };
      } else if (message.action === 'toggleAccountEnabled') {
        const enabled = typeof message.payload?.enabled === 'boolean' ? message.payload.enabled : account.enabled === false;
        setApiAccountEnabled(account.id, enabled);
        notice = { level: 'info', message: `${account.name} was ${enabled ? 'enabled' : 'disabled'}.` };
      } else if (message.action === 'setAccountQueuePriority') {
        const queuePriority = message.payload?.queuePriority === true;
        setApiAccountQueuePriority(account.id, queuePriority);
        notice = { level: 'info', message: `${account.name} was ${queuePriority ? 'starred' : 'unstarred'}.` };
      } else if (message.action === 'remove') {
        if (message.payload?.confirmed !== true) throw new Error('Confirm removal in the account list before retrying.');
        removeApiAccount(account.id);
        notice = { level: 'info', message: `Removed ${account.name}.` };
      } else if (message.action === 'refresh') {
        await refreshApiAccounts([account.id]);
        ctx.schedulePublishState();
        const error = apiAccountValidation(account)?.error;
        if (error) return { status: 'failed', errorMessage: error };
        return { status: 'completed', payload: {} };
      } else throw new Error('This API account supports selection, starring, enable/disable, key verification and removal from the account list.');
      ctx.schedulePublishState();
      return { status: 'completed', payload: { notice, ...(message.action === 'switch' ? { selectedAccountId: account.id } : {}) } };
    }
    const provider = nativeAccountProvider(message.accountId);
    if (provider) {
      const result = await runProviderAccountAction(provider, message.accountId!, message.action, message.payload);
      ctx.schedulePublishState();
      return { status: 'completed', payload: result };
    }
    const account = message.accountId ? await ctx.repo.getAccount(message.accountId) : undefined;
    if (message.accountId && !account) {
      throw new Error("That account no longer exists. Refresh the dashboard and try again.");
    }
    payload = await runDashboardAction(ctx, message.action, message.payload, account, message.requestId, selectionGeneration);
  } catch (error) {
    status =
      error instanceof CodexCliTurnCancelledError || error instanceof ClaudeTurnCancelledError ||
      (error instanceof WorkspaceTerminalCommandError && error.result.status === "cancelled")
        ? "cancelled"
        : "failed";
    if (error instanceof WorkspaceTerminalCommandError) payload = { terminalResult: error.result };
    errorMessage = toFailureMessage(error);
    if (status === 'failed' && ['startCodexCliSession', 'sendCodexCliSessionMessage'].includes(message.action) &&
      (error instanceof CodexAccountQuotaRejectedError || isSessionQuotaError(errorMessage))) {
      const { sessionId, model } = message.payload ?? {};
      const current = sessionId ? await readCodexCliSessionSummary(sessionId, undefined, 'display', false).catch(() => undefined) : undefined;
      payload = { sessionQuotaLimit: { sessionId, provider: model ? providerForWorkspaceModel(model) : current?.provider ?? 'codex', model: model ?? current?.model } };
    }
    expected = error instanceof DailyUsageUnavailableError;
    if (!["viewLogs", "downloadLogs", "clearLogs"].includes(message.action))
      console[expected ? 'warn' : 'error'](`[codexManager] dashboard action failed: ${message.action}`, error);
    if (!shouldSuppressDashboardNotifications() && (message.action === "switch" || message.action === "refreshToken")) {
      void vscode.window.showErrorMessage(
        `Unable to ${message.action === "switch" ? "switch account" : "refresh token"}: ${errorMessage}`
      );
    }
  }

  const notice = consumeDashboardActionNotice();
  if (notice && !payload?.notice && !payload?.batchResult?.failedCount) payload = { ...payload, notice };
  return { status, payload, errorMessage, ...(expected ? { expected } : {}) };
}

async function runDashboardAction(
  ctx: DashboardActionContext,
  action: DashboardActionName,
  payload: DashboardActionPayload | undefined,
  account?: Awaited<ReturnType<AccountsRepository["getAccount"]>>,
  requestId?: string,
  selectionGeneration?: number
): Promise<Extract<DashboardHostMessage, { type: "dashboard:action-result" }>["payload"] | undefined> {
  const translate = t(ctx.resolveLanguage());
  if (payload?.sessionId && ["workspaceBrowser", "workspaceTerminal", "workspaceGit", "workspaceGitHub", "getWorkspaceEnvironment", "listWorkspaceFiles", "readWorkspaceFile", "saveWorkspaceFile", "deleteWorkspaceFile", "createWorkspaceTerminal", "runWorkspaceTerminalCommand", "commitWorkspaceChanges", "pushWorkspaceBranch"].includes(action)) {
    payload = { ...payload, projectPath: await waitWithin(resolveRecordedSessionProject(payload.sessionId, payload.projectPath, action !== 'getWorkspaceEnvironment'),
      5_000, "This session's project folder is unavailable. Retry when it is connected.") };
  }

  switch (action) {
    case 'sessionArtifact': {
      const config = getCodexManagerConfiguration();
      const request = payload?.artifactRequest;
      const sessionId = payload?.sessionId;
      if (request?.operation === 'create') {
        if (!config.get<boolean>('webDashboardEnabled', false)) throw new Error('Enable Web Dashboard before publishing a session artifact.');
      }
      const result = await manageSessionArtifacts(sessionId, request, {
        dashboardOrigin: normalizeCloudflaredDomain(config.get<string>('cloudflaredDomain', '')),
        confirmed: payload?.confirmed === true,
        resolveProject: async () => {
          if (!sessionId) throw new Error('Open a local session to share a project file.');
          const session = readNewCodexCliSessionSummary(sessionId) ?? await waitWithin(readCodexCliSessionSummary(sessionId, undefined, 'display'), 3_000,
            'This session could not be verified. Refresh the session and try again.');
          if (!session) throw new Error('This session no longer exists on the dashboard host.');
          return waitWithin(resolveRecordedSessionProject(sessionId, payload?.projectPath), 5_000, "This session's project folder is unavailable.");
        }
      });
      return {
        sessionArtifacts: result.sessionArtifacts,
        artifact: result.artifact,
        ...(result.warning ? { notice: { level: 'warning', message: result.warning } } : {})
      };
    }
    case 'saveApiAccount': {
      if (!payload?.apiAccount) throw new Error('Enter the API account details.');
      const saved = await saveValidatedApiAccount(payload.apiAccount, payload.apiAccountId, payload.apiAccountRevision);
      ctx.schedulePublishState();
      return { apiAccountSaved: { id: saved.id }, notice: { level: 'info', message: `Verified and saved ${saved.name}. Use Select to switch accounts.` } };
    }
    case "teamSettingsRequest": {
      if (ctx.hostKind === "browser" || (payload?.targetDeviceId && payload.targetDeviceId !== "local")) throw new Error("Manage Team settings on this system in VS Code or its authenticated browser dashboard.");
      const config = getCodexManagerConfiguration();
      if (config.get<boolean>("webDashboardEnabled", false) !== true) throw new Error("Enable Web Dashboard in Modules settings first.");
      if (!payload?.teamSettingsRequest?.path.startsWith('/api/email/') && config.get<boolean>("teamWorkspaceEnabled", false) !== true) throw new Error("Enable Team workspace in Modules settings first.");
      await ctx.startLocalWebDashboard?.();
      return { teamSettingsResponse: await requestLocalTeamSettings(payload?.teamSettingsRequest) };
    }
    case "getMasterUsername":
    case "rotateMasterUsername": {
      if (ctx.hostKind === "browser" && ctx.localMasterAccess !== true && (action !== "getMasterUsername" || ctx.authenticatedMasterAccess !== true)) throw new Error("The master username is available only in VS Code, the local dashboard, or an authenticated master session (read only).");
      if (payload?.targetDeviceId && payload.targetDeviceId !== "local") throw new Error("Manage the master username on this system locally.");
      if (action === "rotateMasterUsername" && (!payload?.confirmed || !payload.masterUsername)) throw new Error("Confirm rotation of the current master username first.");
      const masterUsername = await resolveMasterOfficeUsername(action === "rotateMasterUsername" ? payload?.masterUsername : undefined, action === "rotateMasterUsername" ? payload?.newMasterUsername : undefined);
      return {
        masterUsername,
        masterUsernameManaged: process.env[MASTER_USERNAME_ENV] !== undefined,
        ...(action === "rotateMasterUsername" ? { notice: { level: "info" as const, message: payload?.newMasterUsername === undefined
          ? "Master username rotated. Use the new username for your next sign-in."
          : "Master username saved. Use it for your next sign-in." } } : {})
      };
    }
    case 'coordinateCodexSessions': {
      const result = await coordinateCodexSessions(payload?.projectPath, payload?.sessionId, payload?.coordinationRequest);
      const operation = payload?.coordinationRequest?.operation;
      return { sessionCoordination: result, notice: { level: result.warning ? 'warning' : 'info', message: result.warning ?? result.control?.message ??
        (operation === 'send' ? 'Coordination message queued. The recipient must read and acknowledge it through MCP.' :
          operation === 'status' ? 'Session activity updated.' : operation === 'acknowledge' ? 'Coordination messages acknowledged.' : 'Coordination data loaded.') } };
    }
    case 'workspacePanel':
      return { workspacePanel: await workspaceSurface(payload?.projectPath, payload?.panelRequest, payload?.panelLocalOnly) };
    case 'checkSystemStartup':
      return { systemStartupCheck: await checkSystemStartup() };
    case 'enableSystemStartup':
      await new AlwaysOnlineServer(ctx.context).enableSystemStartup();
      ctx.schedulePublishState();
      return { notice: { level: 'info', message: 'System startup registration verified and enabled.' } };
    case 'enableWindowsStartup':
      await new AlwaysOnlineServer(ctx.context).enableWindowsStartup();
      ctx.schedulePublishState();
      return { notice: { level: 'info', message: 'Start with Windows sign-in was registered and verified.' } };
    case 'restartManagerHost':
      await restartManagerHost(ctx.context);
      return { notice: { level: 'info', message: 'Manager host restart started. Reconnect when the dashboard returns.' } };
    case 'stopManagerHost':
      if (payload?.confirmed !== true) throw new Error('Confirm before stopping the Manager host.');
      stopManagerHost();
      return { notice: { level: 'info', message: 'Manager is shutting down. Start Manager again to reconnect.' } };
    case 'workspaceBrowser':
      return { workspaceBrowser: await workspaceBrowser(await resolveWorkspaceProjectPathAsync(payload?.projectPath), payload?.browserRequest) };
    case "setCrossPcSyncEnabled": {
      if (typeof payload?.enabled !== "boolean") {
        throw new Error("The cross-PC sync request is invalid. Refresh the dashboard and try again.");
      }
      await handleDashboardSettingUpdate("encryptedSyncEnabled", payload.enabled, vscode.ConfigurationTarget.Global);
      ctx.schedulePublishState();
      return {
        notice: {
          level: "info",
          message: payload.enabled
            ? "Sync and Claim enabled. Full account and token sync remains controlled by its separate setting."
            : "Sync and Claim disabled. Cross-PC account and token sync is inactive on this PC."
        }
      };
    }
    case "addAccount":
      await vscode.commands.executeCommand("codexManager.addAccount");
      return undefined;
    case 'copyApiToken':
      return { apiToken: await copyDashboardApiToken(ctx.context, payload?.tokenId), apiTokenId: payload?.tokenId, apiTokens: await listDashboardApiTokens(ctx.context) };
    case 'clearApiProxyLogs':
      return { apiProxy: clearApiProxyHistory(), notice: { level: 'info', message: 'Proxy request logs cleared.' } };
    case 'editApiToken':
    case "generateApiToken": {
      if (action === 'editApiToken' && (!payload?.tokenId || !payload.expectedApiToken)) throw new Error('Refresh and choose an API key to edit.');
      if (typeof payload?.tokenName !== 'string' || !payload.tokenName.trim() || payload.tokenName.trim().length > 80) throw new Error('Name the token using at most 80 characters.');
      if (!getCodexManagerConfiguration().get<boolean>("apiAccessEnabled", false)) {
        throw new Error("Enable API access in Settings before generating a token.");
      }
      if (payload?.tokenProjectPaths !== undefined && (!Array.isArray(payload.tokenProjectPaths) || !payload.tokenProjectPaths.length || payload.tokenProjectPaths.length > 32 || payload.tokenProjectPaths.some(item => typeof item !== 'string' || !item.trim()))) throw new Error('Choose between 1 and 32 project folders.');
      const created = await createDashboardApiToken(ctx.context, { name: payload?.tokenName, permissions: payload?.tokenPermissions, requestId,
        ...(action === 'editApiToken' ? { id: payload?.tokenId, expected: payload?.expectedApiToken } : {}),
        projectPaths: payload?.tokenProjectPaths ? await Promise.all(payload.tokenProjectPaths.map(project => resolveWorkspaceProjectPathAsync(project))) : undefined,
        projectPath: payload?.projectPath ? await resolveWorkspaceProjectPathAsync(payload.projectPath) : undefined });
      return { ...(action === 'generateApiToken' ? { apiToken: created.token, apiTokenId: created.record.id } : {}), apiTokens: created.tokens, apiEndpoint:'/api/message (POST)' };
    }
    case 'saveApiProxyModelMapping': {
      const windows = payload?.claudeContextWindows === undefined ? undefined : { value: payload.claudeContextWindows, expected: payload.expectedClaudeContextWindows };
      const claudeMapping = await saveClaudeProxyMapping(ctx.context, payload?.claudeMapping, payload?.expectedClaudeMapping, [], payload?.adaptiveEffort, payload?.expectedAdaptiveEffort, windows);
      const catalogue = await waitWithin(readCodexCliComposerConfig(undefined, false), 8_000, 'Mapping saved, but model discovery timed out. Refresh models to retry.')
        .catch((error: unknown) => ({ models: [], modelDiscoveryWarning: error instanceof Error ? error.message : 'Mapping saved, but models could not be loaded. Refresh to retry.' }));
      const apiTokens = await listDashboardApiTokens(ctx.context);
      return { apiTokens, apiProxy: { ...readApiProxyHistory(apiTokens.map(token => token.id)), models: catalogue.models.map(model => ({ id: model.id, name: model.label })), modelDiscoveryWarning: catalogue.modelDiscoveryWarning, claudeMapping, claudeContextWindows: readClaudeProxyContextWindows(ctx.context), adaptiveEffort: readClaudeAdaptiveEffort(ctx.context) } };
    }
    case 'listApiTokens': {
      const [apiTokens, catalogue] = await Promise.all([
        listDashboardApiTokens(ctx.context),
        waitWithin(readCodexCliComposerConfig(undefined, false, true), 8_000, 'Codex model discovery timed out. Refresh models to retry.')
          .catch((error: unknown) => ({ models: [], modelDiscoveryWarning: error instanceof Error ? error.message : 'Codex models could not be loaded. Refresh models to retry.' }))
      ]);
      return { apiTokens, apiProxy: { ...readApiProxyHistory(apiTokens.map(token => token.id)), models: catalogue.models.map(model => ({ id: model.id, name: model.label })), modelDiscoveryWarning: catalogue.modelDiscoveryWarning, claudeMapping: readClaudeProxyMapping(ctx.context), claudeContextWindows: readClaudeProxyContextWindows(ctx.context), adaptiveEffort: readClaudeAdaptiveEffort(ctx.context) }, apiProjects: (vscode.workspace.workspaceFolders ?? []).map(folder => ({id:folder.uri.fsPath,path:folder.uri.fsPath,label:folder.name})) };
    }
    case 'revokeApiToken':
      return { apiTokens: await revokeDashboardApiToken(ctx.context, payload?.tokenId), notice: { level:'info', message:'API token revoked.' } };
    case 'getProjectBoard':
      return { projectBoard: payload?.taskSavedOnly === true ? readSavedProjectBoard(await resolveWorkspaceProjectPathAsync(payload.projectPath)) : await readProjectBoard(payload?.projectPath) };
    case 'getProjectTaskDetails':
      if (!payload?.taskId) throw new Error('Choose a task first.');
      return { projectTaskDetails: await readProjectTaskDetails(await resolveWorkspaceProjectPathAsync(payload.projectPath), payload.taskId, payload.taskView, payload.taskBefore) };
    case 'deleteProjectTask': {
      const project = await resolveWorkspaceProjectPathAsync(payload?.projectPath);
      if (!payload?.taskId || !Number.isSafeInteger(payload.taskRevision)) throw new Error('Choose a task and refresh before deleting it.');
      const warning = await deleteProjectTask(project, payload.taskId, payload.taskRevision!);
      return { projectBoard: readSavedProjectBoard(project), notice: { level: warning ? 'warning' : 'info', message: warning ?? 'Task deleted.' } };
    }
    case 'saveProjectTask': {
      if (!payload?.task) throw new Error('The task draft is missing.');
      const project = await resolveWorkspaceProjectPathAsync(payload.projectPath);
      await saveProjectTaskWithAttachments(project, payload.task);
      return { projectBoard: readSavedProjectBoard(project), notice: { level: 'info', message: payload.task.hidden === true ? 'Session hidden from boards.' : payload.task.hidden === false ? 'Session restored to boards.' : 'Task saved.' } };
    }
    case 'addProjectComment': {
      if (!payload?.comment) throw new Error('The comment is missing.');
      const project = await resolveWorkspaceProjectPathAsync(payload.projectPath);
      await addProjectCommentWithAttachments(project, payload.comment);
      return { projectBoard: readSavedProjectBoard(project), notice: { level: 'info', message: 'Comment added.' } };
    }
    case 'moveProjectTask': {
      ensureCliIntegrationEnabled();
      const project = await resolveWorkspaceProjectPathAsync(payload?.projectPath);
      if (!payload?.taskId) throw new Error('Choose a task to move.');
      return { projectBoard: await moveProjectTask(project, payload.taskId, payload.taskRevision, payload.taskStage, payload.taskToBoard === true), notice: { level: 'info', message: 'Task move confirmed.' } };
    }
    case 'startProjectSubtask':
    case 'startProjectTask': {
      ensureCliIntegrationEnabled();
      const project = await resolveWorkspaceProjectPathAsync(payload?.projectPath);
      if (!payload?.taskId) throw new Error('Choose a custom task before starting a session.');
      if (action === 'startProjectSubtask' && typeof payload.text !== 'string') throw new Error('Write an initial prompt for this session subtask.');
      return { projectBoard: await startProjectTaskSession(project, payload.taskId, payload.taskRevision, action === 'startProjectSubtask' ? payload.text : undefined), notice: { level: 'info', message: action === 'startProjectSubtask' ? 'Subtask session created and started.' : 'Task started in Codex.' } };
    }
    case 'shareProjectBoard':
      return { projectShare: createProjectShare(await resolveWorkspaceProjectPathAsync(payload?.projectPath), payload?.sharePermissions, payload?.shareDays, payload?.shareBoardConfig, payload?.shareToken) };
    case 'resetProjectTaskStart': {
      if (!payload?.taskId || payload.confirmed !== true) throw new Error('Review the session list and confirm that the previous start was not accepted before allowing a retry.');
      const project = await resolveWorkspaceProjectPathAsync(payload.projectPath);
      resetProjectTaskStart(project, payload.taskId, payload.taskRevision);
      return { projectBoard: readSavedProjectBoard(project), notice: { level: 'info', message: 'Task startup was reset after your review.' } };
    }
    case 'revokeProjectShares':
      revokeProjectShares(await resolveWorkspaceProjectPathAsync(payload?.projectPath));
      return { notice: { level: 'info', message: 'All public links for this project were revoked.' } };
    case "setPrivacyMode": {
      if (typeof payload?.privacyMode !== "boolean") {
        throw new Error("The privacy mode request is invalid. Refresh the dashboard and try again.");
      }
      if (
        !(await handleDashboardSettingUpdate("privacyMode", payload.privacyMode, vscode.ConfigurationTarget.Global))
      ) {
        throw new Error("Privacy mode could not be updated. Try again.");
      }
      ctx.schedulePublishState();
      return {
        notice: {
          level: "info" as const,
          message: payload.privacyMode
            ? "Privacy mode enabled across Codex Manager."
            : "Privacy mode disabled across Codex Manager."
        }
      };
    }
    case "importCurrent": return importCurrentLogins(async (): Promise<DashboardActionResultPayload | undefined> => {
      const apiAccounts = await importCurrentApiAccounts(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath);
      if (apiAccounts.length) {
        ctx.schedulePublishState();
        return { notice: { level: 'info', message: `Imported ${apiAccounts.length} API account${apiAccounts.length === 1 ? '' : 's'}: ${apiAccounts.map(account => account.name).join(', ')}. Use Select to switch and Refresh to verify keys.` } };
      }
      if (ctx.hostKind === "browser") {
        const imported = await ctx.repo.importCurrentAuth();
        clearApiAccountSelection('openai');
        const quotaResult = await refreshImportedAccountQuota(ctx.repo, imported.id);
        const reloadRequired = deferWindowReloadForAccount(imported.id);
        ctx.schedulePublishState();
        return {
          email: imported.email,
          reloadRequired,
          reloadAccountId: imported.id,
          notice: {
            level: quotaResult.error ? ("warning" as const) : ("info" as const),
            message: quotaResult.error
              ? `Imported ${imported.email}, but quota refresh failed: ${quotaResult.error.message}`
              : `Imported ${imported.email}.`
          }
        };
      }
      await vscode.commands.executeCommand("codexManager.importCurrentAuth");
      {
        const imported = (await ctx.repo.listAccounts()).find((candidate) => candidate.isActive);
        if (!imported) return undefined;
        const reloadRequired = deferWindowReloadForAccount(imported.id);
        return { reloadRequired, reloadAccountId: imported.id, email: imported.email };
      }
    });
    case "inspectCurrentAuth": {
      const identity = await ctx.repo.inspectCurrentAuth();
      return {
        currentAuthEmail: identity.email,
        currentAuthAlreadyAdded: identity.alreadyAdded
      };
    }
    case "completeOnboarding": {
      if (ctx.hostKind === "browser" && (ctx.localMasterAccess !== true || (payload?.targetDeviceId && payload.targetDeviceId !== "local")))
        throw new Error("Complete setup in VS Code or on the local dashboard.");
      const hasCredentials = payload?.newMasterUsername !== undefined || payload?.passphrase !== undefined || payload?.passphraseConfirmation !== undefined;
      if (hasCredentials) {
        const username = normalizeMasterOfficeUsername(payload?.newMasterUsername);
        const password = payload?.passphrase;
        if (typeof password !== "string" || password.length < 8 || password.length > 256 || password !== payload?.passphraseConfirmation)
          throw new Error("Enter and confirm a password between 8 and 256 characters.");
        await runCrossWindowExclusive("state:dashboard-onboarding", "Dashboard setup", async () => {
          const current = await resolveMasterOfficeUsername();
          if (process.env[MASTER_USERNAME_ENV] !== undefined && username !== current)
            throw new Error("The master username is configured by the host. Use the username shown in setup.");
          const saved = ctx.hostKind === "browser"
            ? await ctx.configureEncryptedSync?.(password, password, undefined, true)
            : await vscode.commands.executeCommand<boolean>("codexManager.configureEncryptedSync", {
                passphrase: password, confirmation: password, deferSync: true
              });
          if (!saved) throw new Error("The shared password could not be saved. If one is already configured, enter that password.");
          if (username !== current) await resolveMasterOfficeUsername(current, username);
          await markOnboardingCompleted(ctx.context);
        }, { waitMs: 2_000 });
      } else {
        // Migrate the completion marker from older dashboards.
        await markOnboardingCompleted(ctx.context);
      }
      ctx.schedulePublishState();
      return {
        notice: {
          level: "info" as const,
          message: "Setup completed. Onboarding will stay dismissed after extension updates."
        }
      };
    }
    case "refreshAll":
      return { batchResult: await addProviderBatch(
        await vscode.commands.executeCommand<DashboardBatchResult>("codexManager.refreshAllQuotas") ?? { kind: "batch_refresh", successCount: 0, failedCount: 0, failures: [] },
        await providerAccountIds((account, currentId) => account.enabled && (account.id === currentId || nativeAccountProvider(account.id) === "claude" && providerAccountHasLogin(account))), refreshProviderAccount) };
    case "shareTokens":
      return handleShareTokens(ctx.repo, payload, translate);
    case "viewLogs": {
      const logs = await exportPersistentLogs();
      return { logDownload: { filename: logs.filename, text: logs.text }, notice: { level: "info" as const, message: "Logs refreshed." } };
    }
    case "clearLogs":
      await clearPersistentLogs();
      return { notice: { level: "info" as const, message: "System log cleared." } };
    case "previewMaintenance":
      return { maintenancePreview: await previewMaintenance(payload?.maintenanceTool) };
    case "inspectMaintenanceStorage":
      return { maintenanceReport: await inspectMaintenanceStorage(payload?.maintenanceInspection) };
    case "dismissMaintenanceProject":
      dismissMaintenanceProject(payload?.maintenanceProjectPath);
      return { maintenanceReport: await inspectMaintenanceStorage("projects"), notice: { level: "info" as const, message: "Project entry removed. Files and conversations were kept." } };
    case "reopenCodexUi":
      return { maintenanceReport: await reopenCodexUi() };
    case "runMaintenance":
      return { maintenanceJob: runMaintenance(payload?.maintenanceToken ?? "", payload?.confirmed === true, payload?.maintenanceIds, payload?.maintenanceOperation), notice: { level: "info" as const, message: "Operation started. Progress is shown in Tools." } };
    case "getMaintenancePage":
      return { maintenancePage: readMaintenancePage(payload?.maintenanceToken ?? "", payload?.maintenanceQuery, payload?.maintenanceOffset) };
    case "getMaintenanceStatus":
    case "cancelMaintenance":
      return { maintenanceJob: getMaintenanceJob(payload?.maintenanceJobId ?? "", action === "cancelMaintenance", payload?.maintenanceToken) };
    case "downloadLogs": {
      const logs = await exportPersistentLogs();
      const notice = { level: logs.limited ? "warning" as const : "info" as const,
        message: logs.limited ? "Recent logs prepared; older records exceeded the download limit." : "Logs prepared for download." };
      if (ctx.hostKind === "browser") return { logDownload: { filename: logs.filename, text: logs.text }, notice };
      const saved = await handleDownloadJsonFile({ filename: logs.filename, text: logs.text });
      return saved?.notice ? saved : { notice: { ...notice, message: logs.limited ? "Recent logs saved; older records exceeded the download limit." : "Logs saved." } };
    }
    case "exportBackup":
      return handleExportBackup(ctx.repo);
    case "configureEncryptedSync":
      if (ctx.hostKind === "browser") {
        if (!payload?.passphrase || !payload.passphraseConfirmation) {
          throw new Error("Enter and confirm the shared password in the browser dashboard.");
        }
        if (!ctx.configureEncryptedSync) {
          throw new Error("Encrypted sync is unavailable in the browser dashboard host.");
        }
        if (
          !(await ctx.configureEncryptedSync(
            payload.passphrase,
            payload.passphraseConfirmation,
            payload.currentPassphrase
          ))
        ) {
          throw new Error("Encrypted sync was not configured. Check the password and try again.");
        }
        ctx.schedulePublishState();
        return { notice: { level: "info" as const, message: "Shared sync password saved." } };
      }
      if (payload?.passphrase && payload.passphraseConfirmation) {
        if (
          !(await vscode.commands.executeCommand<boolean>("codexManager.configureEncryptedSync", {
            passphrase: payload.passphrase,
            confirmation: payload.passphraseConfirmation,
            currentPassphrase: payload.currentPassphrase,
            deferSync: payload.deferSync === true
          }))
        ) {
          throw new Error("Encrypted sync was not configured. Check the password and try again.");
        }
        ctx.schedulePublishState();
        return {
          notice: {
            level: "info" as const,
            message: payload.deferSync
              ? "Shared sync password saved. Initial sync is continuing in the background."
              : "Shared sync password saved."
          }
        };
      }
      // Passwords must be collected by the dashboard modal. Never fall back
      // to a VS Code showInputBox, which is easy to miss and breaks the
      // shared in-screen password flow.
      ctx.schedulePublishState();
      throw new Error("Enter and confirm the shared password in the dashboard.");
    case "syncNow": {
      const synced = ctx.hostKind === "browser" && ctx.syncEncryptedAccounts
        ? await ctx.syncEncryptedAccounts()
        : await vscode.commands.executeCommand<boolean>("codexManager.syncNow");
      ctx.schedulePublishState();
      if (synced !== true) {
        throw new Error(
          consumeDashboardActionNotice()?.message ?? getEncryptedSyncSettingsFailure() ??
            "Cross-PC sync has no authenticated connection. In VS Code, open Accounts > Turn on Settings Sync; or check the shared address and password in Codex Manager > Settings > General."
        );
      }
      return { notice: consumeDashboardActionNotice() ?? { level: "info" as const, message: "Cross-PC claim sync completed." } };
    }
    case "setEncryptedSyncRegistryOverride":
      if (typeof payload?.enabled !== "boolean") {
        throw new Error("The rescue override request is invalid.");
      }
      if (ctx.hostKind === "browser") {
        if (!ctx.setEncryptedSyncRegistryOverride) {
          throw new Error("The rescue override is unavailable in the browser dashboard host.");
        }
        if (payload.enabled && !payload.passphrase) {
          throw new Error("Enter the shared password in the browser dashboard.");
        }
        if (!(await ctx.setEncryptedSyncRegistryOverride(payload.enabled, payload.passphrase))) {
          throw new Error(
            payload.enabled
              ? "Rescue override was not enabled. Check the shared password and try again."
              : "Rescue override could not be disabled. Try again."
          );
        }
        ctx.schedulePublishState();
        return {
          notice: {
            level: payload.enabled ? ("warning" as const) : ("info" as const),
            message: payload.enabled
              ? "Rescue enabled. Automation resumed and quotas are refreshing. Foreign claims show warnings."
              : "Rescue override disabled. The synchronized registry is enforced again."
          }
        };
      }
      if (
        (await vscode.commands.executeCommand<boolean>(
          "codexManager.setEncryptedSyncRegistryOverride",
          payload.enabled,
          { passphrase: payload.passphrase }
        )) !== true
      ) {
        ctx.schedulePublishState();
        throw new Error(
          payload.enabled
            ? "Rescue override was not enabled. Verify the shared password and try again."
            : "Rescue override could not be disabled. Try again."
        );
      }
      ctx.schedulePublishState();
      return undefined;
    case "openNetworkLogs":
      showNetworkDebugLogs();
      return undefined;
    case "exportAuthFile":
      return handleExportAuthFile(ctx.repo, account);
    case "restoreFromBackup":
      return handleRestoreFromBackup(ctx.repo, ctx.schedulePublishState, translate);
    case "restoreFromAuthJson":
      return handleRestoreFromAuthJson(ctx.repo, ctx.schedulePublishState, translate);
    case "copyText":
      return handleCopyText(payload);
    case "openDashboard":
      await vscode.commands.executeCommand("codexManager.showQuotaSummary");
      return undefined;
    case "openWebDashboard": {
      if (payload?.copyDashboardLink === true && ctx.hostKind === 'browser') throw new Error('Copy this link from the browser.');
      const openResult = await vscode.commands.executeCommand<"opened" | "copied" | "cancelled" | "unavailable">(
        "codexManager.openWebDashboard",
        { pathname: payload?.path, ...(payload?.copyDashboardLink === true ? { copy: true } : {}) }
      );
      return {
        notice:
          openResult === "copied" ? { level: "info" as const, message: "Session browser link copied." } : openResult === "opened"
            ? {
                level: "info" as const,
                message:
                  payload?.path === "/workspace"
                    ? "Opened the Codex workspace in the Web Dashboard."
                    : payload?.path?.startsWith("/workspace/") ? "Opened the session in your browser." : "Opened the Web Dashboard."
              }
            : openResult === "cancelled"
              ? { level: "warning" as const, message: "Opening the Web Dashboard was cancelled." }
              : {
                  level: "warning" as const,
                  message: "The Web Dashboard is unavailable. Enable it and configure Encrypted Sync, then try again."
                }
      };
    }
    case "openExternalUrl":
      if (ctx.hostKind === "browser") throw new Error("Open links from this browser. Reload the dashboard and try again.");
      return handleOpenExternalUrl(payload);
    case "downloadJsonFile":
      if (ctx.hostKind === "browser") {
        if (!payload?.text) throw new Error("There is no data to download.");
        return { fileDownload: { filename: path.basename(payload.filename?.trim() || "codex-manager-export.json"), text: payload.text },
          notice: { level: "info" as const, message: "Download prepared for this browser." } };
      }
      return handleDownloadJsonFile(payload);
    case "importSharedJson":
      return handleImportSharedJson(ctx.repo, ctx.schedulePublishState, payload, translate);
    case "previewImportSharedJson":
      return handlePreviewImportSharedJson(ctx.repo, payload, translate);
    case "prepareOAuthSession":
      return ctx.oauth.prepareSession(translate, account?.id);
    case "cancelOAuthSession":
      ctx.oauth.cancelSession(payload?.oauthSessionId);
      return undefined;
    case "startOAuthAutoFlow":
      return ctx.oauth.startAutoFlow(payload?.oauthSessionId, translate);
    case "completeOAuthSession":
      return ctx.oauth.completeSession(payload?.oauthSessionId, payload?.callbackUrl, translate);
    case "refreshView":
      await ctx.publishState(true);
      return undefined;
    case "setAutoSwitchLock":
      return handleAutoSwitchLock(payload, account, ctx.schedulePublishState);
    case "batchRefresh":
      return handleBatchRefresh(ctx.repo, ctx.schedulePublishState, payload, translate);
    case "batchResyncProfile":
      return handleBatchResync(ctx.repo, ctx.schedulePublishState, payload, translate);
    case "batchRemove":
      return handleBatchRemove(ctx.repo, payload, translate, ctx.schedulePublishState, ctx.hostKind === "browser");
    case "enableAllValid":
      return handleEnableAllValid(ctx.repo, ctx.schedulePublishState);
    case "disableAll":
      return handleDisableAll(ctx.repo, ctx.schedulePublishState);
    case "batchSetAccountAutoResetAllowed": {
      if (typeof payload?.autoResetAllowed !== 'boolean' || !Array.isArray(payload.accountIds) || !payload.accountIds.length || payload.accountIds.some(id => typeof id !== 'string' || !id.trim())) throw new Error('Choose accounts and a valid Auto Reset option.');
      const allowed = payload.autoResetAllowed;
      const batchResult = await runAccountBatch(ctx.repo, payload.accountIds, async id => { await ctx.repo.setAccountAutoResetAllowed(id, allowed); }, { kind: 'batch_auto_reset', onComplete: ctx.schedulePublishState });
      return { batchResult, notice: { level: batchResult.failedCount ? 'warning' as const : 'info' as const, message: `Allow auto reset ${allowed ? 'enabled' : 'disabled'} for ${batchResult.successCount} accounts.${batchResult.failedCount ? ` ${batchResult.failedCount} failed. ${batchResult.failures[0]?.message ?? ''}` : ''}` } };
    }
    case "unloadAuth": {
      return runCodexHomeOperation("Sign out", async () => {
      const activeAccount = (await ctx.repo.listAccounts()).find((candidate) => candidate.isActive);
      await unloadAuthFile();
      let releaseWarning: string | undefined;
      if (activeAccount) {
        try {
          // Unloading is also an explicit release on this PC. Use the normal
          // enablement path so encrypted sync publishes the disabled record
          // and another PC can safely claim the session.
          await ctx.repo.setAccountEnabled(activeAccount.id, false);
        } catch (error) {
          releaseWarning = getErrorMessage(error);
        }
      }
      await ctx.repo.syncActiveAccountFromAuthFile();
      await ctx.context.workspaceState.update(getCurrentWindowRuntimeAccountKey(), undefined);
      setCurrentWindowRuntimeAccountId(undefined);
      clearQueuedAccountSwitch();
      ctx.schedulePublishState();
      return {
        notice: {
          level: releaseWarning ? ("warning" as const) : ("info" as const),
          message: releaseWarning
            ? `Codex auth was unloaded, but the account's shared claim could not be released: ${releaseWarning}. Disable it manually and run Sync Now.`
            : activeAccount
              ? "Codex auth unloaded and the account was disabled on this PC. Its sync release is queued; reloading now."
              : "Codex auth unloaded. Reloading; Codex will stay signed out until you log in or switch an account."
        }
      };
          });
    }
    case "reloadPrompt":
      if (vscode.env.appHost === "node") {
        await ctx.repo.syncActiveAccountFromAuthFile();
        await ctx.publishState(true);
      }
      return handleReloadPrompt(account, payload, ctx.hostKind === "browser");
    case "reauthorize":
      if (account) {
        await vscode.commands.executeCommand("codexManager.reauthorizeAccount", account);
      }
      return undefined;
    case "resyncProfile":
      if (account) {
        await resyncAccountInfo(ctx.repo, account.id);
        ctx.schedulePublishState();
      }
      return undefined;
    case "dismissHealthIssue":
      if (account) {
        await ctx.repo.dismissHealthIssue(account.id, payload?.issueKey);
        ctx.schedulePublishState();
      }
      return undefined;
    case "details":
      if (account) {
        await vscode.commands.executeCommand("codexManager.openDetails", account);
      }
      return undefined;
    case "switch": {
      let rescueEnabledForSwitch = false;
      if (payload?.passphrase) {
        const enabled =
          ctx.hostKind === "browser"
            ? await ctx.setEncryptedSyncRegistryOverride?.(true, payload.passphrase)
            : await vscode.commands.executeCommand<boolean>("codexManager.setEncryptedSyncRegistryOverride", true, {
                passphrase: payload.passphrase
              });
        if (enabled !== true) {
          ctx.schedulePublishState();
          throw new Error("The claimed account was not switched. Check the shared password and try again.");
        }
        rescueEnabledForSwitch = true;
      }
      if (ctx.hostKind === "browser") {
        if (!account) {
          throw new Error("Choose an account in the browser dashboard, then try again.");
        }
        const currentAccount = await ctx.repo.getAccount(account.id);
        if (!currentAccount) {
          throw new Error("That account no longer exists. Refresh the dashboard and try again.");
        }
        const alreadyActive = currentAccount.isActive && (selectionGeneration === undefined
          ? await ctx.repo.lockAutoSwitchForManualSelection?.(currentAccount.id)
          : await ctx.repo.lockAutoSwitchForManualSelection(currentAccount.id, selectionGeneration)) !== false;
        if (alreadyActive) {
          if (selectionGeneration !== undefined && await ctx.repo.readManualAccountSelectionGeneration() !== selectionGeneration)
            throw new Error('This switch was cancelled because a newer manual account selection replaced it.');
          clearApiAccountSelection('openai');
          const held = isAutoSwitchLocked(currentAccount.id);
          const reloadNeeded = deferWindowReloadForAccount(currentAccount.id);
          const reloadScheduled = reloadNeeded;
          ctx.schedulePublishState();
          return {
            selectedAccountId: currentAccount.id,
            notice: {
              level: "info" as const,
              message: `${currentAccount.email} is already active.${held ? " Auto Switch paused for 15 min. Unlock in More." : ""}${reloadNeeded ? reloadScheduled ? " Reloading Codex…" : " Reload VS Code to apply this account." : ""}`
            },
            reloadScheduled
          };
        }
        try {
          await ctx.repo.switchAccount(currentAccount.id, {
            forceTokenRefresh: currentAccount.tokenRefreshEnabled === true,
            ...(selectionGeneration !== undefined ? { manualSelectionGeneration: selectionGeneration } : {})
          });
        } catch (error) {
          ctx.schedulePublishState();
          throw error;
        }
        if (selectionGeneration !== undefined && await ctx.repo.readManualAccountSelectionGeneration() !== selectionGeneration) {
          ctx.schedulePublishState();
          return { notice: { level: 'warning', message: 'This account selection was saved. A newer selection is pending.' } };
        }
        clearApiAccountSelection('openai');
        const held = isAutoSwitchLocked(currentAccount.id);
        clearTokenAutomationError(currentAccount.id);
        void handleCodexAppRestartPreference({ allowManualPrompt: false });
        const reloadRequired = deferWindowReloadForAccount(currentAccount.id);
        const reloadScheduled = reloadRequired;
        ctx.schedulePublishState();
        return {
          selectedAccountId: currentAccount.id,
          notice: {
            level: "info" as const,
            message: `Switched to ${currentAccount.email}.${held ? " Auto Switch paused for 15 min. Unlock in More." : ""}${rescueEnabledForSwitch && !held ? " Rescue enabled. Automation resumed." : ""}${reloadRequired ? reloadScheduled ? " Reloading Codex…" : " Reload VS Code to apply this account." : ""}`
          },
          reloadScheduled
        };
      }
      {
        const result = await vscode.commands.executeCommand<SwitchAccountCommandResult>(
          "codexManager.switchAccount",
          account
        );
        if (account) {
          clearTokenAutomationError(account.id);
        }
        ctx.schedulePublishState();
        if (result?.status === "cancelled") {
          return { notice: { level: "warning" as const, message: "Account switch cancelled." } };
        }
        if ((result?.status === "switched" || result?.status === "already-active") && result.account) {
          const reloadRequired =
            result.reloadNeeded && !result.reloaded ? deferWindowReloadForAccount(result.account.id) : false;
          const reloadScheduled = reloadRequired;
          const held = isAutoSwitchLocked(result.account.id);
          return {
            notice: {
              level: "info" as const,
              message: `${result.status === "already-active" ? `${result.account.email} is already active.` : `Switched to ${result.account.email}.`}${held ? " Auto Switch paused for 15 min. Unlock in More." : ""}${rescueEnabledForSwitch && !held ? " Rescue enabled. Automation resumed." : ""}${reloadRequired ? reloadScheduled ? " Reloading Codex…" : " Reload VS Code to apply this account." : ""}`
            },
            reloadScheduled
          };
        }
      }
      return undefined;
    }
    case "refresh":
      if (account) {
        const result = await vscode.commands.executeCommand<QuotaRefreshResult>("codexManager.refreshQuota", account);
        if (result?.error || result?.skipped) throw new Error(result.error?.message ?? "Quota refresh was skipped.");
      }
      return undefined;
    case "remove":
      if (account) {
        if (payload?.confirmed === true) {
          await ctx.repo.removeAccount(account.id);
          ctx.schedulePublishState();
          return {
            notice: { level: "info" as const, message: `Removed account ${account.email}.` }
          };
        }
        if (ctx.hostKind === "browser") {
          throw new Error("Confirm account removal in the browser dashboard, then try again.");
        }
        await vscode.commands.executeCommand("codexManager.removeAccount", account);
      }
      return undefined;
    case "toggleAccountEnabled":
      if (account) {
        const enabled = typeof payload?.enabled === "boolean" ? payload.enabled : account.enabled === false;
        try {
          await ctx.repo.setAccountEnabled(account.id, enabled);
        } finally {
          ctx.schedulePublishState();
        }
        return {
          notice: {
            level: "info" as const,
            message: enabled
              ? `${account.email} was enabled on this PC. Sync is queued.`
              : account.isActive
                ? `${account.email} was disabled on this PC. It stays loaded until you manually choose Unload. Sync is queued.`
                : `${account.email} was disabled on this PC. Sync is queued.`
          }
        };
      }
      return undefined;
    case "setAccountQueuePriority":
      if (account) {
        await ctx.repo.setAccountQueuePriority(account.id, payload?.queuePriority === true);
        ctx.schedulePublishState();
      }
      return undefined;
    case 'manageAccountTag': {
      const tag = normalizeAccountTags([payload?.tagName])[0];
      const operation = payload?.tagOperation;
      if (!tag || !['rename', 'remove', 'enable', 'disable'].includes(operation ?? '') || payload?.confirmed !== true) throw new Error('Review a tag and confirm its action first.');
      const replacement = operation === 'rename' ? normalizeAccountTags([payload?.tagReplacement])[0] : undefined;
      if (operation === 'rename' && !replacement) throw new Error('Enter a replacement tag.');
      const reviewed = payload?.accountIds;
      if (!Array.isArray(reviewed) || !reviewed.length || reviewed.length > 1000 || reviewed.some(id => typeof id !== 'string' || !id || id.length > 256) || new Set(reviewed).size !== reviewed.length) throw new Error('Review between 1 and 1,000 tagged accounts.');
      const matches = (account: { tags?: string[] }) => (account.tags ?? []).some(value => value.toLowerCase() === tag.toLowerCase());
      const accounts = (await ctx.repo.listAccounts()).filter(matches);
      if (JSON.stringify(accounts.map(account => account.id).sort()) !== JSON.stringify([...reviewed].sort())) throw new Error('Tagged accounts changed. Refresh tags and review the action again.');
      const changed: NonNullable<import('../../domain/dashboard/types').DashboardActionResultPayload['tagResult']>['accounts'] = [], errors: string[] = [];
      let failedCount = 0;
      const deadline = Date.now() + 15_000;
      for (const account of accounts) {
        if (Date.now() >= deadline) { failedCount = accounts.length - changed.length; if (errors.length < 20) errors.push('The action reached its time limit. Remaining accounts were kept unchanged.'); break; }
        try {
          const updated = await waitWithin((async () => {
            if (operation === 'enable' || operation === 'disable') {
              const current = await ctx.repo.getAccount(account.id);
              if (!current || !matches(current)) throw new Error('Tag membership changed; this account was kept unchanged.');
              if (operation === 'enable') {
                const tokens = await ctx.repo.getTokens(account.id);
                const health = resolveAccountHealth(current, tokens, getTokenAutomationSnapshot());
                if (!tokens?.accessToken?.trim() || !tokens.idToken?.trim() || health.kind === 'reauthorize' || health.kind === 'disabled') throw new Error('An account needs valid credentials before it can be enabled.');
              }
              return ctx.repo.setAccountEnabled(account.id, operation === 'enable');
            }
            const tags = (account.tags ?? []).flatMap(value => value.toLowerCase() === tag.toLowerCase() ? replacement ? [replacement] : [] : [value]);
            return ctx.repo.setAccountTags(account.id, tags, account.tags ?? []);
          })(), 5_000, 'An account update was not confirmed. Check the accounts before retrying.');
          changed.push({ accountId: updated.id, tags: updated.tags ?? [], updatedAt: updated.updatedAt, ...(operation === 'enable' || operation === 'disable' ? { enabled: updated.enabled !== false } : {}) });
        } catch (error) {
          failedCount++; const reason = toFailureMessage(error);
          if (errors.length < 20) errors.push(reason.slice(0, 300));
          if (reason.includes('update was not confirmed')) { failedCount = accounts.length - changed.length; break; }
        }
      }
      ctx.schedulePublishState();
      const message = `${changed.length} account${changed.length === 1 ? '' : 's'} updated${failedCount ? `; ${failedCount} failed or unconfirmed` : ''}.${operation === 'disable' && accounts.some(account => account.isActive) ? ' The current account stays loaded until you unload it.' : ''}`;
      return { tagResult: { successCount: changed.length, failedCount, errors, accounts: changed }, notice: { level: failedCount ? 'warning' : 'info', message } };
    }
    case 'clearCapacityTags': {
      if (!getCodexManagerConfiguration().get<boolean>('modelCapacityTagsEnabled', true)) throw new Error('Enable Caps before clearing capacity tags.');
      const result = await clearModelCapacityTags(ctx.repo);
      ctx.schedulePublishState();
      return { notice: { level: result.failed ? 'warning' : 'info', message: `Capacity tags and counters cleared for ${result.cleared} account${result.cleared === 1 ? '' : 's'}.${result.failed ? ` ${result.failed} failed or unconfirmed. ${result.errors.join(' ')}` : ''} Issue history is kept.` } };
    }
    case 'setAccountTags': {
      if (!payload?.tags) throw new Error('Enter tags as a list of text labels.');
      const updated = await ctx.repo.setAccountTags(account!.id, payload.tags, payload.expectedTags);
      ctx.schedulePublishState();
      return { accountTags: { accountId: updated.id, tags: updated.tags ?? [], updatedAt: updated.updatedAt }, notice: { level: 'info', message: updated.tags?.length ? 'Account tags saved.' : 'Account tags removed.' } };
    }
    case "setAccountTokenRefreshEnabled":
      if (account) {
        await ctx.repo.setAccountTokenRefreshEnabled(account.id, payload?.tokenRefreshEnabled !== false);
        ctx.schedulePublishState();
      }
      return undefined;
    case 'setAccountAutoResetAllowed':
      if (!account || typeof payload?.autoResetAllowed !== 'boolean') throw new Error('Choose an account and a valid Auto Reset option.');
      await ctx.repo.setAccountAutoResetAllowed(account.id, payload.autoResetAllowed);
      ctx.schedulePublishState();
      return { notice: { level: 'info', message: payload.autoResetAllowed ? 'Auto Reset allowed for this account. Auto Switch must be enabled.' : 'Automatic resets disabled for this account, including global Auto Reset.' } };
    case "refreshToken":
      return handleRefreshToken(ctx.repo, account, ctx.schedulePublishState, ctx.resolveLanguage());
    case "getResetCredits":
      return handleGetResetCredits(ctx.repo, account);
    case "getDailyUsage":
      if (payload?.automatic === true && !getCodexManagerConfiguration().get<boolean>("dailyTokenUsageEnabled", false)) {
        return { notice: { level: "warning", message: "Automatic token history is disabled. Saved history remains available." } };
      }
      return handleGetDailyUsage(ctx.context, ctx.repo, account, payload?.days, payload?.automatic !== true);
    case "clearUsageHistory":
      await saveDashboardUsageHistory(ctx.context, []);
      ctx.schedulePublishState();
      return { notice: { level: "info", message: "Quota graph history cleared. New snapshots continue recording." } };
    case "clearCapacityHistory": {
      if (payload?.confirmed !== true) throw new Error('Confirm clearing the capacity log before continuing.');
      const store = getSqliteStateStore();
      if (!store) throw new Error('Capacity log storage is unavailable. Reconnect or try again.');
      await clearCapacityHistory(store);
      ctx.schedulePublishState();
      return { notice: { level: 'info', message: 'Capacity log cleared. New capacity events will continue recording.' } };
    }
    case "getUsageGraph":
      return { usageGraph: queryDashboardUsage(ctx.context, payload?.usageGraph) };
    case "openNewCodexWebview":
      return handleOpenNewCodexWebview();
    case "resumeCodexSessions":
      return handleResumeCodexSessions(ctx.context, payload?.sessionId);
    case "releaseMcpSession": {
      ensureCliIntegrationEnabled();
      if (!payload?.sessionId) throw new Error('Choose an MCP session first.');
      const session = await ensureCliSessionIsActive(payload.sessionId, true);
      if (session.status !== 'idle' || session.locked || session.writerLocked)
        throw new Error('Wait for the active turn to finish before releasing the session.');
      return { cliSession: { ...withSessionInitiator(session), mcpReleased: true }, notice: { level: 'info', message: 'Session released for this view. Reopening it will show the MCP notice again.' } };
    }
    case "startCodexCliSession":
      return handleStartCodexCliSession(payload);
    case "listCodexCliSessions":
      return handleListCodexCliSessions(ctx.context, ctx.getRemoteCliSessions, payload?.automatic !== true);
    case "getCodexSubAgentMessages": {
      ensureCliIntegrationEnabled();
      if (!payload?.sessionId) throw new Error("Choose a sub-agent from the parent session first.");
      const agent = await readCodexCliSessionSummary(payload.sessionId, undefined, "display");
      if (!agent?.subAgent) throw new Error("This sub-agent was not found. Refresh the parent session and try again.");
      return { cliSubAgentSession: agent, cliSubAgentMessages: await readCodexCliSessionMessages(agent.id, undefined, false, canReadSessionImageReferences(ctx)) };
    }
    case "getCodexCliSessionMessages":
      return handleGetCodexCliSessionMessages(payload?.sessionId, payload?.projectPath, payload?.sessionHistory, canReadSessionImageReferences(ctx));
    case "sendCodexCliSessionMessage":
      return handleSendCodexCliSessionMessage(payload);
    case "steerCodexCliSessionTurn":
      return handleSteerCodexCliSessionTurn(payload);
    case "cancelCodexCliSessionTurn":
      return handleCancelCodexCliSessionTurn(payload?.sessionId);
    case "setCodexSessionAccess": {
      ensureCliIntegrationEnabled();
      if (!payload?.sessionId || !payload.sandboxMode && payload.autoApprove === undefined) throw new Error('Choose a session and permissions or approval policy first.');
      const session = await ensureCliSessionIsActive(payload.sessionId);
      if (payload.projectPath && session.projectPath && await canonicalProjectPath(payload.projectPath) !== await canonicalProjectPath(session.projectPath)) throw new Error('This session belongs to a different project. Refresh before changing access.');
      const access = await setCodexSessionAccess(payload.sessionId, payload.sandboxMode, payload.autoApprove);
      return { cliSession: { ...session, access, sandboxMode: access.mode }, notice: { level: 'info' as const, message: session.provider === 'claude' ? session.status === 'running' ? 'Claude permission settings saved for the next turn. The active turn keeps its current permissions.' : 'Claude permission settings saved.' : payload.autoApprove === true ? 'Auto approval is active in Manager, including permission requests in the current turn. Access changes apply to the next turn.' : payload.autoApprove === false ? 'Auto approval is off for new permission requests. Responses already sent cannot be withdrawn.' : session.status === 'running' ? 'Access synced with Codex for the next turn. The active turn keeps its current permissions.' : 'Access synced with Codex.' } };
    }
    case "respondCodexServerRequest": {
      if (!payload?.codexRequestId || !payload.codexDecision) throw new Error("Choose a Codex prompt response before continuing.");
      const request = listPendingCodexAppServerPrompts().find(item => item.id === payload.codexRequestId);
      await respondCodexAppServerPrompt(payload.codexRequestId, payload.codexDecision, payload.codexAnswers);
      const provider = request?.provider === 'antigravity' ? 'Antigravity' : 'Codex';
      return { notice: { level: "info" as const, message: payload.codexDecision === "approve" ? "Response sent to " + provider + "." : provider + " request declined." } };
    }
    case "openCodexCliSession":
      return handleOpenCodexCliSession(payload?.sessionId, ctx.hostKind === "browser" && payload?.openInVsCode !== true);
    case "renameCodexCliSession":
      return handleRenameCodexCliSession(payload?.sessionId, payload?.text);
    case "setCodexSessionGoalStatus":
      return handleSetCodexSessionGoalStatus(payload);
    case "setCodexSessionAutoResume":
      return handleSetCodexSessionAutoResume(payload);
    case "setCodexSessionQueue":
      return handleSetCodexSessionQueue(payload);
    case "forkCodexCliSession":
      return handleForkCodexCliSession(payload?.sessionId);
    case "archiveCodexCliSession":
      return handleArchiveCodexCliSession(payload?.sessionId);
    case "unarchiveCodexCliSession":
      return handleUnarchiveCodexCliSession(payload?.sessionId);
    case "deleteCodexCliSession":
      return handleDeleteCodexCliSession(payload, ctx.actor);
    case 'manageWorkspaceRuntime': {
      if (ctx.hostKind === 'browser' && ctx.localMasterAccess !== true && ctx.authenticatedMasterAccess !== true && !(ctx.actor?.id === 'local-mcp' && ['check', 'checkUpdate'].includes(payload?.runtimeRequest?.operation ?? ''))) throw new Error('Runtime setup requires the local dashboard or a signed-in master account.');
      const request = payload?.runtimeRequest;
      if (!request || !['codex', 'claude', 'antigravity'].includes(request.provider) || !['check', 'checkUpdate', 'enable', 'update'].includes(request.operation)) throw new Error('Choose Codex, Claude, or Antigravity and check, enable, or update its runtime.');
      const workspaceRuntime = await manageWorkspaceRuntime(request.provider, request.operation);
      ctx.schedulePublishState();
      return { workspaceRuntime };
    }
    case 'manageProviderAccount': {
      if (ctx.hostKind === 'browser' && ctx.localMasterAccess !== true && ctx.authenticatedMasterAccess !== true && !(ctx.actor?.id === 'local-mcp' && payload?.providerAccountRequest?.operation === 'status')) throw new Error('Signing in to a provider requires the local dashboard or a signed-in master account.');
      const request = payload?.providerAccountRequest, provider = request?.provider;
      if (!request || !provider || !nativeProviders.includes(provider)) throw new Error('Choose Claude or Antigravity.');
      let providerSignInState;
      switch (request.operation) {
        case 'signIn': providerSignInState = await startProviderSignIn(provider, () => isProviderBusy(provider), request.email); break;
        case 'submitCode': providerSignInState = submitProviderSignInCode(provider, request.code); break;
        case 'cancel': providerSignInState = cancelProviderSignIn(provider); break;
        case 'status': providerSignInState = providerSignIn(provider); break;
        default: throw new Error('Choose signIn, status, submitCode or cancel.');
      }
      if (providerSignInState?.status === 'completed') ctx.schedulePublishState();
      return { providerSignIn: providerSignInState };
    }
    case 'manageCodexModels': {
      ensureCliIntegrationEnabled();
      const request = payload?.codexModelRequest;
      if (request?.operation === 'load') {
        const codexModels = await loadCodexModels();
        ctx.schedulePublishState();
        return { codexModels };
      }
      if (request?.operation === 'save') {
        if (typeof request.ids !== 'string' || typeof request.expected !== 'string') throw new Error('Enter fallback model IDs and reload their saved values before saving.');
        const ids = await saveCodexFallbackCatalog(request.ids, request.expected);
        ctx.schedulePublishState();
        return { codexModels: { ids, message: 'Fallback models saved. The model picker will refresh.' } };
      }
      if (request?.operation !== 'test' || typeof request.model !== 'string') throw new Error('Choose a model to test or save the fallback list.');
      return { codexModels: { message: await testCodexModel(request.model) } };
    }
    case "getCodexSkills": {
      ensureCliIntegrationEnabled();
      const result = await readCodexSkills(await resolveWorkspaceProjectPathAsync(payload?.projectPath));
      return { cliSkills: result.skills, ...(result.warning ? { notice: { level: 'warning' as const, message: result.warning } } : {}) };
    }
    case "getWorkspaceEnvironment":
      return { workspaceEnvironment: await readWorkspaceEnvironment(payload?.projectPath, payload?.includeBranchDiff === true, payload?.gitHistory) };
    case 'browseWorkspaceFolders':
      return { workspaceFolders: await browseWorkspaceFolders(payload?.parentFolder) };
    case 'createWorkspaceFolder':
      return { workspaceFolder: await createWorkspaceFolder(payload?.folderName, payload?.parentFolder) };
    case "createWorkspaceProject": {
      const workspaceProject = await createWorkspaceProject(payload?.projectName, payload?.parentFolder);
      return { workspaceProject, notice: { level: 'info' as const, message: `Project ready: ${workspaceProject.label}.` } };
    }
    case "renameWorkspaceProject": {
      if (!readWorkspaceProjects().some(project => project.path === payload?.projectPath)) await createWorkspaceProject(undefined, await resolveWorkspaceProjectPathAsync(payload?.projectPath));
      const workspaceProject = renameWorkspaceProject(payload?.projectPath, payload?.projectName);
      return { workspaceProject, notice: { level: 'info' as const, message: `Project renamed to ${workspaceProject.label}.` } };
    }
    case "removeWorkspaceProject":
      if (payload?.confirmed !== true) throw new Error('Confirm removing the saved project first.');
      removeWorkspaceProject(payload?.projectPath);
      return { notice: { level: 'info' as const, message: "Project removed from the list. Files and conversations were kept." } };
    case "moveCodexCliSession": {
      if (!payload?.sessionId || !payload.projectPath || !payload.destinationProjectPath) throw new Error('Choose a session and destination project.');
      const cliSession = await moveCodexCliSession(payload.sessionId, payload.destinationProjectPath, payload.projectPath);
      return { cliSession, notice: { level: 'info' as const, message: 'Session moved. Future work will use the destination project folder.' } };
    }
    case 'workspaceTerminal':
      return { ...await workspaceTerminal(await resolveWorkspaceProjectPathAsync(payload?.projectPath), payload?.terminalId, payload?.terminalRequest, payload?.terminalProfile, payload?.terminalName), workspaceTerminals: listWorkspaceTerminals() };
    case 'workspaceGit':
      return { workspaceGit: await workspaceGit(payload?.projectPath, payload?.gitRequest, payload?.confirmed === true) };
    case 'workspaceGitHub':
      return { workspaceGitHub: await workspaceGitHub(payload?.projectPath, payload?.githubRequest, payload?.confirmed === true) };
    case "listWorkspaceFiles": {
      const result = await listWorkspaceFiles(payload?.projectPath);
      return { workspaceFiles: result.files, workspaceFilesWarning: result.warning, ...(result.warning ? { notice: { level: "warning" as const, message: result.warning } } : {}) };
    }
    case "readWorkspaceFile":
      if (payload?.filePath && isSessionImageReference(payload.filePath) && payload.fileDownloadOffset !== undefined) {
        if (!canReadSessionImageReferences(ctx)) throw new Error('Open the conversation in the dashboard to view this image.');
        return { workspaceFileDownload: await readSessionImageChunk(payload.filePath, payload.fileDownloadOffset, payload.fileDownloadRevision) };
      }
      if (payload?.fileDownloadNative && ctx.hostKind !== 'browser') return { notice: { level: 'info', message: await saveWorkspaceFileDownload(payload.projectPath, payload.filePath) } };
      if (payload?.fileDownloadOffset !== undefined) return { workspaceFileDownload: await readWorkspaceFileDownload(payload.projectPath, payload.filePath, payload.fileDownloadOffset, payload.fileDownloadRevision) };
      if (payload?.filePath?.startsWith('@manager-attachment/')) {
        if (!payload.taskId) throw new Error('Choose the task that owns this attachment.');
        return { workspaceFile: await readProjectAttachment(await resolveWorkspaceProjectPathAsync(payload.projectPath), payload.taskId, payload.filePath) };
      }
      return { workspaceFile: await readWorkspaceFile(payload?.projectPath, payload?.filePath) };
    case "saveWorkspaceFile":
      return {
        workspaceFile: await saveWorkspaceFile(
          payload?.projectPath,
          payload?.filePath,
          payload?.fileContent,
          payload?.fileRevision
        ),
        notice: { level: "info" as const, message: "File saved." }
      };
    case "deleteWorkspaceFile": {
      // A tree entry has no content hash. Capture one at confirmation time so
      // deleting directly from the tree still keeps the stale-edit guard.
      const revision = payload?.fileRevision ?? await readWorkspaceFileRevision(payload?.projectPath, payload?.filePath);
      const deletedPath = await deleteWorkspaceFile(payload?.projectPath, payload?.filePath, revision);
      try {
        const result = await listWorkspaceFiles(payload?.projectPath);
        return { deletedWorkspaceFilePath: deletedPath, workspaceFiles: result.files, workspaceFilesWarning: result.warning,
          notice: { level: result.warning ? "warning" as const : "info" as const, message: `Deleted ${deletedPath}.${result.warning ? ` ${result.warning}` : ""}` } };
      } catch (error) {
        return { deletedWorkspaceFilePath: deletedPath, notice: { level: "warning" as const,
          message: `Deleted ${deletedPath}, but the file list could not refresh: ${error instanceof Error ? error.message : String(error)}` } };
      }
    }
    case "listWorkspaceTerminals":
      return { workspaceTerminals: listWorkspaceTerminals(), ...readWorkspaceTerminalActivity() };
    case "createWorkspaceTerminal":
      return {
        workspaceTerminal: await createWorkspaceTerminal(
          payload?.projectPath,
          payload?.terminalProfile,
          payload?.terminalName
        ),
        workspaceTerminals: listWorkspaceTerminals(),
        notice: { level: "info" as const, message: "Terminal opened." }
      };
    case "focusWorkspaceTerminal":
      return {
        workspaceTerminal: focusWorkspaceTerminal(payload?.terminalId),
        workspaceTerminals: listWorkspaceTerminals(),
        notice: { level: "info" as const, message: "Terminal focused." }
      };
    case "runWorkspaceTerminalCommand": {
      const terminalResult = await runWorkspaceTerminalCommand(payload ?? {});
      return {
        terminalResult,
        workspaceTerminals: listWorkspaceTerminals().map(terminal => ({ ...terminal, isActive: terminal.id === terminalResult.terminalId })),
        notice: terminalResult.status === "untracked"
          ? { level: "warning" as const, message: vscode.env.appHost === 'node' ? 'Command sent to the native shell. Read its terminal screen to check output and completion.' : "Command sent to VS Code, but this shell does not expose live output. View the terminal tab for status." }
          : { level: "info" as const, message: terminalResult.status === "running" ? "Terminal command started; output is streaming live." : "Terminal command completed." }
      };
    }
    case "cancelWorkspaceTerminalCommand":
      if (!cancelWorkspaceTerminalCommand(payload?.terminalId)) {
        throw new Error("There is no running command to stop in this terminal.");
      }
      return { notice: { level: "warning" as const, message: "Stopping the terminal command…" } };
    case "closeWorkspaceTerminal":
      if (!closeWorkspaceTerminal(payload?.terminalId)) throw new Error("That VS Code terminal is no longer open. Refresh the terminal list.");
      return { workspaceTerminals: listWorkspaceTerminals().filter(terminal => terminal.id !== payload?.terminalId), notice: { level: "info" as const, message: vscode.env.appHost === 'node' ? 'Terminal closed.' : "VS Code terminal closed." } };
    case "commitWorkspaceChanges":
      return {
        workspaceEnvironment: await commitWorkspaceChanges(
          payload?.projectPath,
          payload?.commitMessage,
          payload?.confirmed
        ),
        notice: { level: "info" as const, message: "Workspace changes committed." }
      };
    case "pushWorkspaceBranch":
      return {
        workspaceEnvironment: await pushWorkspaceBranch(payload?.projectPath, payload?.confirmed),
        notice: { level: "info" as const, message: "Current branch pushed." }
      };
    case "consumeResetCredit":
      return handleConsumeResetCredit(
        ctx.repo,
        account,
        ctx.schedulePublishState,
        ctx.resolveLanguage(),
        ctx.hostKind === "browser",
        payload
      );
    default:
      throw new Error(`Unsupported dashboard action: ${String(action)}`);
  }
}

async function handleRefreshToken(
  repo: AccountsRepository,
  account: Awaited<ReturnType<AccountsRepository["getAccount"]>>,
  schedulePublishState: () => void,
  lang: DashboardLanguage
) {
  if (!account) {
    throw new Error("Account not found");
  }

  try {
    // Token refresh is an explicit recovery action; bypass the short-lived
    // repository cache so a rotation performed by another window cannot
    // replay an already-invalid refresh token.
    const tokens = await repo.getTokens(account.id, { bypassCache: true });
    if (!tokens?.refreshToken?.trim()) {
      throw new Error("No refresh token is available. Reauthorize this account.");
    }

    await repo.refreshAccountTokens(account.id, { force: true });
    markTokenAutomationRefreshSuccess(account.id);
    schedulePublishState();

    const zh = lang === "zh" || lang === "zh-hant";
    if (!shouldSuppressDashboardNotifications()) void vscode.window.showInformationMessage(
      zh ? `${account.email} 的令牌已刷新。` : `Token refreshed for ${account.email}.`
    );
    return { notice: { level: 'info' as const, message: zh ? '令牌已刷新。' : 'Account token refreshed.' } };
  } catch (error) {
    markTokenAutomationRefreshFailure(account.id, toFailureMessage(error));
    schedulePublishState();
    throw error;
  }
}

async function handleShareTokens(
  repo: AccountsRepository,
  payload: DashboardActionPayload | undefined,
  translate: ReturnType<typeof t>
) {
  try {
    const accountIds = payload?.accountIds ?? [];
    const shared = await repo.exportSharedAccounts(accountIds);
    if (shared.length === 0) {
      const message = translate("message.shareTokensFailed", { message: "No accounts selected" });
      void vscode.window.showErrorMessage(message);
      throw new Error(message);
    }

    void vscode.window.showInformationMessage(
      translate("message.shareTokensReady", {
        count: shared.length
      })
    );
    return {
      sharedJson: JSON.stringify(shared, null, 2)
    };
  } catch (error) {
    const message = translate("message.shareTokensFailed", {
      message: toFailureMessage(error)
    });
    void vscode.window.showErrorMessage(message);
    throw new Error(message);
  }
}

async function handleExportBackup(repo: AccountsRepository) {
  const accounts = await repo.listAccounts();
  const shared = await repo.exportSharedAccounts(accounts.map((account) => account.id));
  const currentSettings = new ExtensionSettingsStore().getDashboardSettings();
  const settings = Object.fromEntries(
    Object.entries(currentSettings).filter(
      ([key, value]) =>
        key !== "resolvedCodexAppPath" &&
        key !== "persistentLoggingEnabled" &&
        key !== "persistentLogRetentionDays" &&
        key !== "persistentLogLevel" &&
        key !== "encryptedSyncEnabled" &&
        key !== "encryptedSyncClaimAllAccountsEnabled" &&
        key !== "encryptedSyncVsCodeHeartbeatMinutes" &&
        key !== "fullCrossPcAccountSyncEnabled" &&
        key !== "crossWindowAccountModeEnabled" &&
        key !== "encryptedSyncRegistryOverrideEnabled" &&
        ["string", "number", "boolean"].includes(typeof value)
    )
  ) as CodexManagerBackup["settings"];
  const backup: CodexManagerBackup = {
    format: "codex-manager-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    accounts: shared,
    activeAccountId: accounts.find((account) => account.isActive)?.id,
    settings,
    logs: getDebugLogSnapshot()
  };
  return { sharedJson: JSON.stringify(backup, null, 2) };
}

async function handleExportAuthFile(
  repo: AccountsRepository,
  account: Awaited<ReturnType<AccountsRepository["getAccount"]>>
) {
  if (!account) {
    throw new Error("Account not found");
  }
  const authJson = await repo.exportAuthFile(account.id);
  if (!authJson) {
    throw new Error("Account tokens are unavailable");
  }
  return { authJson };
}

async function handleRestoreFromBackup(
  repo: AccountsRepository,
  schedulePublishState: () => void,
  translate: ReturnType<typeof t>
) {
  try {
    const restored = await repo.restoreIndexFromLatestBackup();
    schedulePublishState();
    void vscode.window.showInformationMessage(
      translate("message.restoreFromBackupSuccess", {
        count: restored.restoredCount
      })
    );
    return {
      restoredCount: restored.restoredCount
    };
  } catch (error) {
    const message = translate("message.restoreFromBackupFailed", {
      message: toFailureMessage(error)
    });
    void vscode.window.showErrorMessage(message);
    throw new Error(message);
  }
}

async function handleRestoreFromAuthJson(
  repo: AccountsRepository,
  schedulePublishState: () => void,
  translate: ReturnType<typeof t>
) {
  try {
    const restored = await repo.restoreAccountsFromAuthFile();
    schedulePublishState();
    void vscode.window.showInformationMessage(
      translate("message.restoreFromAuthSuccess", {
        count: restored.restoredCount
      })
    );
    return {
      restoredCount: restored.restoredCount
    };
  } catch (error) {
    const message = translate("message.restoreFromAuthFailed", {
      message: toFailureMessage(error)
    });
    void vscode.window.showErrorMessage(message);
    throw new Error(message);
  }
}

async function handleCopyText(payload: DashboardActionPayload | undefined) {
  const text = payload?.text ?? "";
  if (!text) {
    throw new Error("There is no text to copy.");
  }
  await vscode.env.clipboard.writeText(text);
  return undefined;
}

async function handleOpenExternalUrl(payload: DashboardActionPayload | undefined) {
  const url = payload?.url?.trim();
  if (!url) {
    throw new Error("There is no URL to open.");
  }
  if (!isSafeExternalUrl(url)) {
    throw new Error("Only HTTP or HTTPS links without embedded credentials can be opened.");
  }
  const opened = await vscode.env.openExternal(vscode.Uri.parse(url));
  if (!opened) {
    throw new Error("VS Code could not open the requested URL.");
  }
  return undefined;
}

/** Restrict externally opened links to normal web URLs. */
export function isSafeExternalUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

async function handleDownloadJsonFile(payload: DashboardActionPayload | undefined) {
  const text = payload?.text ?? "";
  const defaultName = payload?.filename?.trim() ?? "codex-manager-share.json";
  if (!text) {
    throw new Error("There is no data to save.");
  }

  const target = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.file(path.join(homedir(), defaultName)),
    filters: {
      JSON: ["json"]
    },
    saveLabel: "Save JSON"
  });
  if (!target) {
    return { notice: { level: "info" as const, message: "Download cancelled." } };
  }

  await vscode.workspace.fs.writeFile(target, Buffer.from(text, "utf8"));
  return undefined;
}

async function handleImportSharedJson(
  repo: AccountsRepository,
  schedulePublishState: () => void,
  payload: DashboardActionPayload | undefined,
  translate: ReturnType<typeof t>
) {
  let parsed: ReturnType<typeof parseSharedJsonInput>;
  try {
    parsed = parseSharedJsonInput(payload?.jsonText ?? "", (message) =>
      translate("message.sharedJsonParseFailed", { message })
    );
  } catch (error) {
    const message = toFailureMessage(error);
    void vscode.window.showErrorMessage(message);
    throw error;
  }

  try {
    const backup = parseAccountsBackup(parsed);
    const accountInput = backup
      ? backup.accounts
      : (parsed as Exclude<ReturnType<typeof parseSharedJsonInput>, CodexManagerBackup>);
    const result = payload?.recoveryMode
      ? await repo.restoreAccountsFromSharedJson(accountInput)
      : await repo.importSharedAccountsWithSummary(accountInput);
    const attemptedCount = Array.isArray(accountInput) ? accountInput.length : 1;
    const importedCount = "successCount" in result ? result.successCount : result.restoredCount;
    if (importedCount === 0) {
      throw new Error(
        "failures" in result && result.failures[0]
          ? `No accounts were imported. First error: ${result.failures[0].message}`
          : attemptedCount === 0
            ? "The JSON file contains no accounts to import."
            : "No accounts were imported. Check that the file contains valid account tokens."
      );
    }
    if (backup && payload?.recoveryMode === true) {
      await applyBackupSettings(backup.settings);
      appendImportedDebugLogs(backup.logs);
      if (backup.activeAccountId && (await repo.getAccount(backup.activeAccountId))) {
        await repo.switchAccount(backup.activeAccountId);
      }
    }
    schedulePublishState();
    const response = toImportActionPayload(result);
    if ("failedCount" in result && result.failedCount > 0) {
      const warning = `Imported ${result.successCount} account${result.successCount === 1 ? "" : "s"}; ${result.failedCount} failed. First error: ${result.failures[0]?.message ?? "unknown error"}`;
      response.notice = { level: "warning", message: warning };
      void vscode.window.showWarningMessage(warning);
    } else {
      void vscode.window.showInformationMessage(
        translate(payload?.recoveryMode ? "message.restoreFromSharedSuccess" : "message.importSharedJsonSuccess", {
          count: importedCount
        })
      );
    }
    return response;
  } catch (error) {
    const message = translate(
      payload?.recoveryMode ? "message.restoreFromSharedFailed" : "message.importSharedJsonFailed",
      {
        message: toFailureMessage(error)
      }
    );
    void vscode.window.showErrorMessage(message);
    throw new Error(message);
  }
}

async function handlePreviewImportSharedJson(
  repo: AccountsRepository,
  payload: DashboardActionPayload | undefined,
  translate: ReturnType<typeof t>
) {
  const jsonText = payload?.jsonText?.trim();
  if (!jsonText) {
    return {
      importPreview: {
        total: 0,
        valid: 0,
        overwriteCount: 0,
        invalidCount: 0,
        invalidEntries: []
      }
    };
  }

  const parsed = parseSharedJsonInput(jsonText, (message) => translate("message.sharedJsonParseFailed", { message }));
  const backup = parseAccountsBackup(parsed);
  const importPreview = await repo.previewSharedAccountsImport(
    backup ? backup.accounts : (parsed as Exclude<ReturnType<typeof parseSharedJsonInput>, CodexManagerBackup>)
  );
  return {
    importPreview: {
      ...importPreview,
      backupSettingsAvailable: Boolean(backup),
      restoreSettings: Boolean(backup && payload?.recoveryMode === true),
      activeAccountAvailable: Boolean(backup?.activeAccountId),
      restoreActiveAccount: Boolean(backup?.activeAccountId && payload?.recoveryMode === true)
    }
  };
}

export function parseAccountsBackup(value: ReturnType<typeof parseSharedJsonInput>): CodexManagerBackup | undefined {
  if (!value || Array.isArray(value) || typeof value !== "object") {
    return undefined;
  }
  const candidate = value as Partial<CodexManagerBackup>;
  if (candidate.format !== "codex-manager-backup") {
    return undefined;
  }
  if (
    candidate.version !== 1 ||
    typeof candidate.exportedAt !== "string" ||
    Number.isNaN(Date.parse(candidate.exportedAt)) ||
    !Array.isArray(candidate.accounts) ||
    (candidate.activeAccountId !== undefined &&
      (typeof candidate.activeAccountId !== "string" || candidate.activeAccountId.length > 4096)) ||
    !candidate.settings ||
    typeof candidate.settings !== "object" ||
    Array.isArray(candidate.settings) ||
    Object.values(candidate.settings).some((setting) => !["string", "number", "boolean"].includes(typeof setting)) ||
    !Array.isArray(candidate.logs) ||
    candidate.logs.some((line) => typeof line !== "string")
  ) {
    throw new Error("The Codex Manager backup file is invalid or unsupported.");
  }
  return candidate as CodexManagerBackup;
}

async function applyBackupSettings(settings: Record<string, unknown>): Promise<void> {
  const supported = new Set([
    "dashboardTheme",
    "autoRefreshMinutes",
    "autoRefreshCurrentMinutes",
    "usageHistoryRetentionDays",
    "capacityHistoryRetentionDays",
    "tokenHistoryRetentionDays",
    "dailyTokenUsageEnabled",
    "dailyTokenUsageIntervalMinutes",
    "workspaceTextFileLimitMb",
    "workspaceFileLimitMb",
    "standaloneCapacityRetryDelaySeconds",
    "autoSwitchEnabled",
    "autoSwitchDelayMinutes",
    "modelCapacityAutoSwitchEnabled",
    "modelCapacityTagsEnabled",
    "modelCapacityFailureCount",
    "modelCapacityCooldownMinutes",
    "autoSwitchWaitForSessionsEnabled",
    "autoResumeEnabled",
    "autoResumeRuntime",
    "crossWindowAccountModeEnabled",
    "autoSwitchRefreshAllBeforeSwitchEnabled",
    "autoSwitchHourlyThreshold",
    "autoSwitchWeeklyThreshold",
    "autoResetEnabled",
    "autoResetWeeklyThreshold",
    "autoSwitchLockMinutes",
    "quotaWarningEnabled",
    "quotaWarningThreshold",
    "quotaWarningWeeklyThreshold",
    "quotaGreenThreshold",
    "quotaYellowThreshold",
    "displayLanguage",
    "codexAppPath",
    "codexCliPath"
  ]);
  for (const [key, value] of Object.entries(settings)) {
    if (!supported.has(key) || !["string", "number", "boolean"].includes(typeof value)) {
      continue;
    }
    if (
      (key === "codexAppPath" || key === "codexCliPath") &&
      typeof value === "string" &&
      value &&
      !(await pathExists(value))
    ) {
      continue;
    }
    await handleDashboardSettingUpdate(
      key as Parameters<typeof handleDashboardSettingUpdate>[0],
      value as string | number | boolean,
      vscode.ConfigurationTarget.Global
    );
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(vscode.Uri.file(filePath));
    return true;
  } catch {
    return false;
  }
}

async function handleAutoSwitchLock(
  payload: DashboardActionPayload | undefined,
  account: CodexManagerAccountRecord | undefined,
  schedulePublishState: () => void
) {
  const lockAccountId = account?.id ?? payload?.accountIds?.[0];
  const lockMinutes = typeof payload?.lockMinutes === "number" ? payload.lockMinutes : Number.NaN;
  if (!lockAccountId) {
    throw new Error("This action requires an account. Refresh the dashboard and try again.");
  }

  if (!Number.isFinite(lockMinutes) || !Number.isInteger(lockMinutes) || lockMinutes < 0 || lockMinutes > 120) {
    throw new Error("Choose an unlock action or a whole lock duration from 1 to 120 minutes.");
  }

  await updateAutoSwitchLock(lockAccountId, lockMinutes);
  schedulePublishState();
  return {
    notice: {
      level: "info" as const,
      message:
        lockMinutes > 0
          ? `Auto-switch locked for ${lockMinutes} minute${lockMinutes === 1 ? "" : "s"}.`
          : "Auto-switch lock removed."
    }
  };
}

async function handleBatchRefresh(
  repo: AccountsRepository,
  schedulePublishState: () => void,
  payload: DashboardActionPayload | undefined,
  translate: ReturnType<typeof t>
) {
  const apiIds = payload?.accountIds?.filter(isApiAccountId) ?? [];
  await refreshApiAccounts(apiIds);
  const batchResult = await runAccountBatch(repo, payload?.accountIds?.filter(id => !isApiAccountId(id) && !nativeAccountProvider(id)) ?? [], async id => {
        const result = await refreshSingleQuota(repo, { refresh() {} }, id, {
          announce: false, forceRefresh: true, refreshView: false, warnQuota: false
        });
        if (result.error || result.skipped) throw new Error(result.error?.message ?? "Quota refresh was skipped.");
  }, { kind: "batch_refresh", onComplete: schedulePublishState });
  for (const id of apiIds) {
    const account = listApiAccounts().find(item => item.id === id);
    const error = account ? apiAccountValidation(account)?.error : 'API account not found.';
    if (error) { batchResult.failedCount++; batchResult.failures.push({ accountId: id, message: error }); }
    else batchResult.successCount++;
  }
  await addProviderBatch(batchResult, payload?.accountIds?.filter(id => nativeAccountProvider(id)) ?? [], refreshProviderAccount);
  const success = batchResult.successCount;
  const failed = batchResult.failedCount;
  schedulePublishState();
  const message = translate("message.batchRefreshSummary", {
    success,
    failed
  });
  if (failed > 0) {
    void vscode.window.showWarningMessage(message);
  } else {
    void vscode.window.showInformationMessage(message);
  }
  return { batchResult };
}

async function handleBatchResync(
  repo: AccountsRepository,
  schedulePublishState: () => void,
  payload: DashboardActionPayload | undefined,
  translate: ReturnType<typeof t>
) {
  const batchResult = await runAccountBatch(repo, payload?.accountIds ?? [], async id => {
        await resyncAccountInfo(repo, id);
  }, { kind: "batch_resync", onComplete: schedulePublishState });
  const success = batchResult.successCount;
  const failed = batchResult.failedCount;
  schedulePublishState();
  const message = translate("message.batchResyncSummary", {
    success,
    failed
  });
  if (failed > 0) {
    void vscode.window.showWarningMessage(message);
  } else {
    void vscode.window.showInformationMessage(message);
  }
  return { batchResult };
}

async function resyncAccountInfo(repo: AccountsRepository, accountId: string): Promise<void> {
  await repo.refreshAccountProfileMetadata(accountId);
  const result = await refreshSingleQuota(repo, { refresh() {} }, accountId, {
    announce: false,
    awaitSubscriptionRefresh: true,
    forceRefresh: true,
    refreshView: false,
    warnQuota: false
  });
  if (result.error || result.skipped) throw new Error(result.error?.message ?? "Quota refresh was skipped.");
}

async function handleBatchRemove(
  repo: AccountsRepository,
  payload: DashboardActionPayload | undefined,
  translate: ReturnType<typeof t>,
  schedulePublishState: () => void,
  browserHost = false
) {
  const targetIds = payload?.accountIds ?? [];
  if (!targetIds.length) {
    return undefined;
  }
  const accountsById = new Map(
    await Promise.all(targetIds.map(async (id) => [id, await repo.getAccount(id)] as const))
  );
  if (payload?.confirmed !== true && browserHost) {
    throw new Error("Confirm account removal in the browser dashboard, then try again.");
  }
  if (payload?.confirmed !== true) {
    const choice = await vscode.window.showWarningMessage(
      translate("message.batchRemoveConfirm", { count: targetIds.length }),
      { modal: true },
      translate("confirm.removeButton")
    );
    if (choice !== translate("confirm.removeButton")) {
      return undefined;
    }
  }
  let removed = 0;
  let failed = 0;
  const failures: DashboardBatchResultFailure[] = [];
  for (const id of targetIds) {
    try {
      const provider = nativeAccountProvider(id);
      if (provider) await removeProviderAccount(provider, id, () => isProviderBusy(provider));
      else if (isApiAccountId(id)) removeApiAccount(id);
      else await repo.removeAccount(id);
      removed += 1;
    } catch (error) {
      failed += 1;
      failures.push({
        accountId: id,
        email: accountsById.get(id)?.email,
        message: toFailureMessage(error)
      });
      console.warn(`[codexManager] batch remove failed for ${id}:`, error);
    }
  }
  schedulePublishState();
  const message = translate("message.batchRemoveSummary", {
    count: removed,
    failed
  });
  if (browserHost) {
    // The batch result is rendered as a terminal browser toast.
  } else if (failed > 0) {
    void vscode.window.showWarningMessage(message);
  } else {
    void vscode.window.showInformationMessage(message);
  }
  return {
    batchResult: {
      kind: "batch_remove" as const,
      successCount: removed,
      failedCount: failed,
      failures
    }
  };
}

async function handleDisableAll(repo: AccountsRepository, schedulePublishState: () => void) {
  const accounts = await repo.listAccounts();
  const enabledAccounts = accounts.filter((candidate) => candidate.enabled !== false);
  let success = accounts.length - enabledAccounts.length;
  let failed = 0;
  const failures: DashboardBatchResultFailure[] = [];

  for (const account of enabledAccounts) {
    try {
      await repo.setAccountEnabled(account.id, false);
      success += 1;
    } catch (error) {
      failed += 1;
      failures.push({
        accountId: account.id,
        email: account.email,
        message: toFailureMessage(error)
      });
      console.warn(`[codexManager] disable-all failed for ${account.id}:`, error);
    }
  }

  const providerResult = await addProviderBatch({ kind: "disable_all", successCount: 0, failedCount: 0, failures },
    await providerAccountIds(() => true), (provider, id) => setProviderAccountEnabled(provider, id, false));
  success += providerResult.successCount;
  failed += providerResult.failedCount;
  schedulePublishState();
  return {
    batchResult: {
      kind: "disable_all" as const,
      successCount: success,
      failedCount: failed,
      failures
    },
    ...(failed === 0
      ? {
          notice: {
            level: "info" as const,
            message: `Disabled ${success} account${success === 1 ? "" : "s"}.`
          }
        }
      : {})
  };
}

/** Imports what Codex, Claude and Antigravity already use on this system. One missing login does not stop the others. */
async function importCurrentLogins(importCodex: () => Promise<DashboardActionResultPayload | undefined>): Promise<DashboardActionResultPayload | undefined> {
  const providers = nativeProviders.filter(isRuntimeModuleEnabled), imported: string[] = [], missing: string[] = [];
  const [codex] = await Promise.allSettled([importCodex(), ...providers.map(async provider => {
    const label = nativeProviderLabels[provider];
    try {
      const account = await importProviderLogin(provider);
      if (account) imported.push(`${account.email} (${label})`); else missing.push(`${label} is not signed in on this system.`);
    } catch (error) { missing.push(`${label}: ${error instanceof Error ? error.message : String(error)}`); }
  })]);
  const others = [...(imported.length ? [`Imported ${imported.sort().join(' and ')}.`] : []), ...missing.sort()].join(' ');
  if (codex.status === 'rejected') {
    const reason = codex.reason instanceof Error ? codex.reason.message : String(codex.reason);
    if (!imported.length) throw others ? new Error(`${reason.replace(/\.?$/, '.')} ${others}`) : codex.reason;
    return { notice: { level: 'info', message: `${others} Codex was not imported: ${reason}` } };
  }
  if (!others) return codex.value;
  const notice = codex.value?.notice;
  return { ...codex.value, notice: { level: notice?.level ?? 'info', message: [notice?.message ?? (codex.value?.email ? `Imported ${codex.value.email}.` : ''), others].filter(Boolean).join(' ') } };
}

/** The same account actions ChatGPT accounts have, for logins kept by another provider's CLI. */
async function runProviderAccountAction(provider: NativeProvider, id: string, action: DashboardActionName, payload: DashboardActionPayload | undefined) {
  const label = nativeProviderLabels[provider], done = (message: string) => ({ notice: { level: 'info' as const, message } });
  switch (action) {
    case 'switch': {
      const account = await switchProviderAccount(provider, id, () => isProviderBusy(provider), true);
      if (provider === 'claude') clearApiAccountSelection('anthropic');
      return { selectedAccountId: id, ...done(`${label} now uses ${account.email} for new turns.`) };
    }
    case 'unloadAuth': return done(`${(await unloadProviderAccount(provider, id, () => isProviderBusy(provider))).email} was unloaded and disabled on this PC. Switch to it to use it again.`);
    case 'refresh': return done(`${(await refreshProviderAccount(provider, id)).email} was refreshed.`);
    case 'toggleAccountEnabled': {
      const { accounts } = await readProviderAccounts(provider);
      const enabled = typeof payload?.enabled === 'boolean' ? payload.enabled : accounts.find(account => account.id === id)?.enabled === false;
      const account = setProviderAccountEnabled(provider, id, enabled);
      const others = accounts.some(item => item.id !== id && item.enabled);
      return done(`${account.email} was ${enabled ? 'enabled' : 'disabled'}.${enabled || others ? '' : ` ${label} models are hidden until you enable an account.`}`);
    }
    case 'setAccountQueuePriority': {
      const account = setProviderAccountPriority(provider, id, payload?.queuePriority === true);
      return done(`${account.email} was ${account.queuePriority ? 'starred' : 'unstarred'}.`);
    }
    case 'setAccountTags': {
      const tags = [...new Map((Array.isArray(payload?.tags) ? payload.tags : []).map(tag => String(tag).trim()).filter(tag => tag && tag.length <= 64).map(tag => [tag.toLowerCase(), tag])).values()].slice(0, 20);
      return done(`Tags saved for ${setProviderAccountTags(provider, id, tags).email}.`);
    }
    case 'remove':
      if (payload?.confirmed !== true) throw new Error('Confirm removal in the account list before retrying.');
      return done(`Removed ${(await removeProviderAccount(provider, id, () => isProviderBusy(provider))).email}.`);
    default: throw new Error(`${label} accounts support switch, unload, refresh, enable, star, tags and remove.`);
  }
}

/** Applies a bulk action to accounts outside the ChatGPT repository and adds the outcome to its result. */
async function addProviderBatch(result: DashboardBatchResult, ids: string[], work: (provider: NativeProvider, id: string) => unknown): Promise<DashboardBatchResult> {
  for (const id of ids) {
    try { await work(nativeAccountProvider(id)!, id); result.successCount++; }
    catch (error) { result.failedCount++; result.failures.push({ accountId: id, message: toFailureMessage(error) }); }
  }
  return result;
}
async function providerAccountIds(filter: (account: Awaited<ReturnType<typeof readProviderAccounts>>['accounts'][number], currentId?: string) => boolean): Promise<string[]> {
  if (!getSqliteStateStore()) return [];
  const states = await Promise.all(nativeProviders.filter(isRuntimeModuleEnabled).map(provider => readProviderAccounts(provider)));
  return states.flatMap(state => state.accounts.filter(account => filter(account, state.currentId)).map(account => account.id));
}

async function handleEnableAllValid(repo: AccountsRepository, schedulePublishState: () => void) {
  const accounts = await repo.listAccounts();
  const automation = getTokenAutomationSnapshot();
  let success = 0;
  let skipped = 0;
  let failed = 0;
  const failures: DashboardBatchResultFailure[] = [];

  for (const account of accounts) {
    try {
      const tokens = await repo.getTokens(account.id);
      const health = resolveAccountHealth(account, tokens, automation);
      const hasCredentials = Boolean(tokens?.accessToken?.trim() && tokens.idToken?.trim());
      if (!hasCredentials || health.kind === "reauthorize" || health.kind === "disabled") {
        skipped += 1;
        continue;
      }
      if (account.enabled === false) {
        await repo.setAccountEnabled(account.id, true);
      }
      success += 1;
    } catch (error) {
      failed += 1;
      failures.push({
        accountId: account.id,
        email: account.email,
        message: toFailureMessage(error)
      });
      console.warn(`[codexManager] enable-all-valid failed for ${account.id}:`, error);
    }
  }

  const providerResult = await addProviderBatch({ kind: "enable_all_valid", successCount: 0, failedCount: 0, failures },
    await providerAccountIds((account, currentId) => providerAccountHasLogin(account, currentId)), (provider, id) => setProviderAccountEnabled(provider, id, true));
  success += providerResult.successCount;
  failed += providerResult.failedCount;
  schedulePublishState();
  const summary = `Enabled ${success} valid account${success === 1 ? "" : "s"}; skipped ${skipped} invalid account${skipped === 1 ? "" : "s"}.`;
  const firstFailure = failures[0]?.message;
  return {
    batchResult: {
      kind: "enable_all_valid" as const,
      successCount: success,
      failedCount: failed,
      failures
    },
    notice: {
      level: failed > 0 ? ("warning" as const) : ("info" as const),
      message:
        failed > 0
          ? `${summary} ${failed} account${failed === 1 ? "" : "s"} failed.${firstFailure ? ` First error: ${firstFailure}` : ""}`
          : summary
    }
  };
}

async function handleReloadPrompt(
  account: CodexManagerAccountRecord | undefined,
  payload: DashboardActionPayload | undefined,
  browserHost = false
) {
  if (vscode.env.appHost === "node") {
    return {
      reloadScheduled: false,
      notice: { level: "info" as const, message: "Standalone host is already active; account state was refreshed." }
    };
  }
  if (browserHost || payload?.confirmed === true || payload?.forceReload || !account) {
    return {
      reloadScheduled: true,
      notice: { level: "info" as const, message: "Reloading VS Code…" }
    };
  }
  const reloaded = await promptWindowReloadForAccount(account);
  return reloaded
    ? { notice: { level: "info" as const, message: "Reloading VS Code…" } }
    : {
        notice: {
          level: "warning" as const,
          message: "Reload was not started. This window is already using that account, or the reload was postponed."
        }
      };
}

async function handleGetResetCredits(
  repo: AccountsRepository,
  account?: Awaited<ReturnType<AccountsRepository["getAccount"]>>
) {
  if (!account) {
    throw new Error("Account not found");
  }

  const tokens = await repo.getTokens(account.id);
  if (!tokens?.accessToken) {
    throw new Error("No access token available");
  }

  const accountId = account.accountId ?? undefined;
  const snapshot = await fetchResetCredits(
    tokens.accessToken,
    accountId,
    account.quotaSummary?.resetCreditsExcludedIds ?? []
  );
  return { resetCredits: snapshot };
}

async function handleGetDailyUsage(
  context: vscode.ExtensionContext,
  repo: AccountsRepository,
  account: Awaited<ReturnType<AccountsRepository["getAccount"]>>,
  requestedDays: number | undefined,
  manual = false
) {
  if (!account) {
    throw new Error("Account not found");
  }
  const days = Math.min(30, Math.max(1, Math.round(typeof requestedDays === "number" && Number.isFinite(requestedDays) ? requestedDays : 30)));
  const entry = await loadDailyTokenUsage(context, account.id, signal => fetchAccountDailyUsage(repo, account, days, signal), { manual, accountLabel: account.email });
  return { dailyUsage: entry.usage, dailyUsageFetchedAt: entry.fetchedAt };
}

function ensureCliIntegrationEnabled(): void {
  if (!getCodexManagerConfiguration().get<boolean>("cliIntegrationEnabled", false)) {
    throw new Error("Session Integration is disabled. Enable it in Settings before opening sessions.");
  }
}

/** Keep a just-created/just-updated session visible even when Codex has not
 * flushed its session index to disk by the time the action response is read. */
export function upsertCliSessionInList(
  sessions: DashboardCliSessionSummary[],
  session: DashboardCliSessionSummary
): DashboardCliSessionSummary[] {
  const withoutSession = sessions.filter((candidate) => candidate.id !== session.id);
  return [session, ...withoutSession].sort((left, right) =>
    String(right.updatedAt ?? "").localeCompare(String(left.updatedAt ?? ""))
  );
}

async function handleListCodexCliSessions(
  context: vscode.ExtensionContext,
  getRemoteCliSessions?: () => DashboardCliSessionSummary[],
  force = false
) {
  ensureCliIntegrationEnabled();
  const [localSessions, cliComposerConfig] = await Promise.all([readCodexCliSessions(undefined, undefined, force), readCodexCliComposerConfig()]);
  const remoteSessions = getRemoteCliSessions?.() ?? [];
  const stabilizedLocalSessions = await stabilizeSessionProjectPaths(
    context,
    withCodexSessionRecovery(context, localSessions),
    cliComposerConfig.projects
  );
  return {
    cliSessions: [...stabilizedLocalSessions, ...remoteSessions].sort((left, right) =>
      String(right.updatedAt ?? "").localeCompare(String(left.updatedAt ?? ""))
    ),
    cliComposerConfig,
    notice: getCodexSessionReadNotice(localSessions)
  };
}

async function handleStartCodexCliSession(
  payload: DashboardActionPayload | undefined
) {
  ensureCliIntegrationEnabled();
  const input = prepareChatInput(payload?.text ?? '', payload?.attachments);
  const sessionId = await startCodexCliSession({
    text: payload?.text ?? '',
    attachments: input.attachments,
    model: payload?.model,
    reasoningEffort: payload?.reasoningEffort,
    sandboxMode: payload?.sandboxMode,
    autoApprove: payload?.autoApprove,
    projectPath: payload?.projectPath
  });
  // Creation already has the accepted thread identity. Do not hold its terminal
  // feedback behind unrelated session-list and model-catalog round trips.
  const existingSession = readNewCodexCliSessionSummary(sessionId) ?? await readCodexCliSessionSummary(sessionId);
  const visibleSession = existingSession ? {
    ...existingSession,
    projectPath: existingSession.projectPath ?? payload?.projectPath?.trim()
  } : {
    id: sessionId,
    title: "New Codex chat",
    status: "idle" as const,
    archived: false,
    ...(payload?.projectPath?.trim() ? { projectPath: payload.projectPath.trim() } : {})
  };
  return {
    cliSession: visibleSession,
    cliSessionMessages: [{ id: `initial-${sessionId}`, kind: 'message' as const, role: 'user' as const, text: payload?.text?.trim() || 'Please review the attached files.',
      images: input.attachments?.filter(file => file.kind === 'image').map(file => ({ src: file.data, alt: file.name })), textAttachments: chatAttachmentPreviews(input.attachments ?? []) }],
    cliSessionLive: getCodexSessionLiveState(sessionId),
    notice: { level: "info" as const, message: existingSession?.provider === "antigravity" ? "New Antigravity chat is ready." : existingSession?.provider === "claude" ? "New Claude chat is ready." : "New Codex chat is ready." }
  };
}

function canReadSessionImageReferences(ctx: DashboardActionContext): boolean {
  return ctx.hostKind !== 'browser' || !ctx.actor || ctx.authenticatedMasterAccess === true;
}

async function handleGetCodexCliSessionMessages(sessionId: string | undefined, requestedProjectPath: string | undefined, history: DashboardActionPayload['sessionHistory'], imageReferences: boolean) {
  ensureCliIntegrationEnabled();
  if (!sessionId) throw new Error("Choose a session first.");
  const home = resolveCodexHome();
  if (providerConversation(sessionId)?.deleted) return { cliSessionDeleted: true as const };
  const paged = Boolean(history);
  const cliSession = await readCodexCliSessionSummary(sessionId, home, "display", !paged);
  if (!cliSession) {
    const store = getSqliteStateStore();
    if (store && isConfirmedSessionDeleted(store, home, sessionId)) return { cliSessionDeleted: true as const };
    throw new Error("Saved messages are safe. Retry when the original storage is available.");
  }
  if (
    requestedProjectPath?.trim() &&
    cliSession.projectPath?.trim() &&
    (await canonicalProjectPath(requestedProjectPath)) !== (await canonicalProjectPath(cliSession.projectPath))
  ) {
    throw new Error("This session belongs to a different project. Open it from that project’s workspace.");
  }
  if (cliSession.archived) throw new Error("Archived sessions cannot be opened. Restore the session first.");
  if (cliSession.provider !== 'claude' && !history?.before) void readNativeCodexSessionRunning(home, sessionId).catch(error => console.warn('[codexManager] live session settings are unavailable', error));
  const page = paged && history ? await readCodexCliSessionMessagePage(sessionId, history.before, home, { imageReferences, stableCursor: true }) : undefined;
  const cliSessionMessages = page?.messages ?? await readCodexCliSessionMessages(sessionId, home, false, imageReferences);
  if (resolveCodexHome() !== home) throw new Error("Conversation storage changed. Saved messages were kept. Refresh to retry.");
  // Lets a client without the live channel see and answer what is blocking the turn.
  const codexRequests = listPendingCodexAppServerPrompts().filter(request => request.threadId === sessionId);
  const cliSessionLive = getCodexSessionLiveState(sessionId);
  const provider = cliSession.provider ?? 'codex';
  const latestPrompt = cliSessionMessages.map(message => message.role).lastIndexOf('user');
  const latestPromptTime = Date.parse(cliSessionMessages[latestPrompt]?.timestamp ?? '');
  const currentLive = cliSessionLive && !(latestPromptTime > cliSessionLive.updatedAt) &&
    !(cliSession.runningSince && cliSession.runningSince > cliSessionLive.updatedAt) ? cliSessionLive : undefined;
  const liveQuotaNotice = provider === 'claude' && currentLive && !['completed', 'cancelled'].includes(currentLive.status) &&
    currentLive.messages.some(message => message.id.startsWith('claude-quota-') && isSessionQuotaError(message.text));
  const liveQuotaFailure = currentLive?.status === 'failed' && isSessionQuotaError(currentLive.error ?? '');
  const savedQuotaFailure = cliSession.status === 'idle' && (!currentLive || currentLive.status === 'failed') && !history?.before &&
    cliSessionMessages.slice(latestPrompt + 1).some(message => message.kind === 'error' && message.status !== 'inProgress' && isSessionQuotaError(message.text));
  const recovery = cliSession.quotaRecovery?.status;
  const quotaPending = recovery === 'waiting' || recovery === 'switching' || recovery === 'starting';
  let sessionQuotaLimit: DashboardSessionQuotaLimit | undefined;
  if (quotaPending || liveQuotaNotice || liveQuotaFailure || cliSession.status !== 'running' &&
    (cliSession.quotaLimited || cliSession.goal?.status === 'usage_limited' || savedQuotaFailure)) {
    sessionQuotaLimit = { sessionId, provider, model: cliSession.model };
  }
  return { cliSession, cliSessionMessages, cliSessionLive: currentLive, sessionQuotaLimit, ...(codexRequests.length ? { codexRequests } : {}), notice: getCodexSessionReadNotice([cliSession]), ...(page ? { cliSessionHistory: { olderThan: page.olderThan, warnings: page.warnings } } : {}) };
}

async function canonicalProjectPath(projectPath: string): Promise<string> {
  const resolved = path.resolve(normalizeNativePath(projectPath.trim()));
  const canonical = await realpath(resolved).catch(() => resolved);
  return process.platform === "win32" ? canonical.toLocaleLowerCase("en-US") : canonical;
}

async function handleSendCodexCliSessionMessage(payload: DashboardActionPayload | undefined) {
  ensureCliIntegrationEnabled();
  if (!payload?.sessionId) throw new Error("Choose a session first.");
  const currentSession = await ensureCliSessionIsActive(payload.sessionId, true, true);
  const live = getCodexSessionLiveState(payload.sessionId);
  const settling = live?.status === "cancelled" || currentSession.runningBy === "Codex Manager" && live &&
    ["completed", "failed"].includes(live.status) && (!currentSession.steerTurnId || currentSession.steerTurnId === live.turnId);
  if (currentSession.status === "running" && !settling) {
    if (payload.model && currentSession.model && normalizeWorkspaceModel(payload.model) !== normalizeWorkspaceModel(currentSession.model))
      throw new Error('Stop the active turn before changing model or provider. Your message was not sent.');
    if (!currentSession.steerTurnId && currentSession.sessionSurface === 'desktop')
      throw new Error('Follow-up unsent. Refresh the chat or finish the turn in ChatGPT, then use Open Connected ChatGPT Desktop.');
    if (!currentSession.steerTurnId)
      throw new Error(`This session has an active writer${currentSession.runningBy ? ` in ${currentSession.runningBy}` : ""}. The active turn cannot accept a follow-up yet.`);
    return handleSteerCodexCliSessionTurn({ ...payload, expectedTurnId: currentSession.steerTurnId });
  }
  if (currentSession.status !== "unknown" && (currentSession.status === "running" || currentSession.locked) && !settling) {
    throw new Error(`This session has an active writer${currentSession.runningBy ? ` in ${currentSession.runningBy}` : ""}. Wait for the current turn to finish before sending.`);
  }
  if (
    payload.projectPath?.trim() && currentSession.projectPath?.trim() &&
    await canonicalProjectPath(payload.projectPath) !== await canonicalProjectPath(currentSession.projectPath)
  ) throw new Error("This session belongs to a different project. Open it from that project’s workspace.");
  const sessionProjectPath = currentSession.projectPath ?? payload.projectPath;
  const model = payload.model || (currentSession.interrupted ? interruptedMcpAntigravityModel(withSessionInitiator(currentSession)) : undefined);
  const destination = model ? providerForWorkspaceModel(model) : currentSession.provider ?? 'codex';
  const switching = destination !== (currentSession.provider ?? 'codex');
  const outcome = await sendCodexCliSessionMessage({
    sessionId: payload.sessionId,
    text: payload.text ?? "",
    attachments: payload.attachments,
    model,
    reasoningEffort: payload.reasoningEffort,
    sandboxMode: payload.sandboxMode,
    projectPath: sessionProjectPath,
    clearManualStop: true
  });
  if (outcome === 'steered') return {
    cliSession: { ...currentSession, status: 'running' as const, locked: true },
    cliSessionLive: getCodexSessionLiveState(payload.sessionId),
    notice: { level: 'info' as const, message: 'Follow-up sent to the active Codex turn.' }
  };
  let cliSessionMessages;
  const label = workspaceSessionProviderLabels[destination];
  let notice: DashboardNotice = { level: "info", message: switching ? label + " accepted the handoff." : label + " completed the turn." };
  try {
    cliSessionMessages = await waitWithin(readCodexCliSessionMessages(payload.sessionId), 500, "Conversation history is still loading");
  } catch (error) {
    recordPersistentEvent("warning", "dashboard", "Conversation history refresh failed after turn completion", undefined, error);
    notice = { level: "warning", message: "Turn complete. Refresh the chat to see the reply." };
  }
  const visibleSession = {
    ...currentSession,
    status: "idle" as const,
    locked: false,
    canStop: false,
    ...(switching || destination !== 'codex' ? await readCodexCliSessionSummary(payload.sessionId) : {}),
    ...(sessionProjectPath?.trim() ? { projectPath: sessionProjectPath.trim() } : {})
  };
  return {
    cliSession: visibleSession,
    cliSessionMessages,
    cliSessionLive: getCodexSessionLiveState(payload.sessionId),
    notice
  };
}

async function handleSteerCodexCliSessionTurn(payload: DashboardActionPayload | undefined) {
  ensureCliIntegrationEnabled();
  if (!payload?.sessionId) throw new Error("Choose a session first.");
  if (typeof payload.expectedTurnId !== "string" || !payload.expectedTurnId.trim() || payload.expectedTurnId.length > 256)
    throw new Error("The active turn changed. Refresh this session before sending a follow-up.");
  const session = await ensureCliSessionIsActive(payload.sessionId);
  if (payload.model && session.model && normalizeWorkspaceModel(payload.model) !== normalizeWorkspaceModel(session.model) || payload.reasoningEffort && session.reasoningEffort && payload.reasoningEffort !== session.reasoningEffort)
    throw new Error('Stop the active turn before changing model or provider. Your follow-up was not sent.');
  if (payload.projectPath?.trim() && session.projectPath?.trim() &&
    await canonicalProjectPath(payload.projectPath) !== await canonicalProjectPath(session.projectPath))
    throw new Error("This session belongs to a different project. Open it from that project’s workspace.");
  // The dashboard can submit the turn ID from the previous render just after
  // Auto Resume accepts a new turn. Use the verified session snapshot so a
  // stale browser render does not make the first steer fail unnecessarily.
  const expectedTurnId = session.steerTurnId ?? payload.expectedTurnId;
  await steerCodexCliSessionTurn({ sessionId: payload.sessionId, expectedTurnId,
    text: payload.text ?? "", attachments: payload.attachments, projectPath: session.projectPath });
  return { cliSessionLive: getCodexSessionLiveState(payload.sessionId),
    notice: { level: "info" as const, message: session.provider === "antigravity" ? "Follow-up queued for the next Antigravity turn." : "Follow-up sent to the active session." } };
}

async function handleCancelCodexCliSessionTurn(sessionId: string | undefined) {
  ensureCliIntegrationEnabled();
  if (!sessionId) throw new Error("Choose a session first.");
  if (!(await cancelCodexCliSessionTurn(sessionId))) {
    throw new Error("Codex did not confirm a controllable turn to stop. Refresh this session before retrying.");
  }
  return {
    notice: {
      level: "warning" as const,
      message: "Stop requested. Waiting for the turn to end."
    }
  };
}

async function handleOpenCodexCliSession(sessionId: string | undefined, openInBrowser: boolean) {
  ensureCliIntegrationEnabled();
  if (!sessionId) throw new Error("Choose a session first.");
  const session = await ensureCliSessionIsActive(sessionId);
  if (openInBrowser || vscode.env.appHost === "node" || !vscode.extensions.getExtension('openai.chatgpt')) {
    return {
      cliSession: session,
      cliSessionMessages: await readCodexCliSessionMessages(sessionId),
      cliSessionLive: getCodexSessionLiveState(sessionId),
      notice: { level: "info" as const, message: vscode.env.appHost === "node" ? "Opened the session in the standalone dashboard." : openInBrowser ? "Opened the session in the browser dashboard." : "Opened the session in Manager Workspace." }
    };
  }
  await openCodexSessionInVsCode(sessionId, undefined, true);
  return { notice: { level: "info" as const, message: "Opened the session in the Codex extension." } };
}

async function handleOpenNewCodexWebview() {
  ensureCliIntegrationEnabled();
  await openNewCodexWebview();
  return { notice: { level: "info" as const, message: "Opened a new chat in the Codex Webview." } };
}

async function handleResumeCodexSessions(context: vscode.ExtensionContext, sessionId?: string) {
  ensureCliIntegrationEnabled();
  const sessions = sessionId ? [await ensureCliSessionIsActive(sessionId)] :
    filterCliSessionsBySection(withCodexSessionRecovery(context, await readCodexCliSessions(), true), "active")
      .filter(session => session.status === "running" || session.interrupted);
  if (!sessions.length) return { notice: { level: "info" as const, message: "No running or interrupted sessions to reopen." } };
  const deadline = Date.now() + 60_000;
  const failures: string[] = [];
  let opened = 0;
  let continuationPrompts = 0;
  for (const session of sessions) {
    if (session.subAgent || session.parentSessionId || session.archived || session.status === "unknown") { failures.push(session.title); continue; }
    if (Date.now() >= deadline) { failures.push("Remaining sessions timed out"); break; }
    const controller = new AbortController();
    try {
      if (vscode.env.appHost === "node" || !vscode.extensions.getExtension('openai.chatgpt') || session.provider === 'claude' || session.provider === 'antigravity') {
        // Standalone owns the private app-server; opening a VS Code webview
        // would fail even though the saved session can still be recovered.
        const result = await waitWithin(
          resumeCodexSessionWork(session.id, controller.signal, "user", "private"),
          Math.min(45_000, Math.max(1, deadline - Date.now())),
          "Background recovery was not confirmed",
          controller.signal
        );
        if (result === "continued" || result === "running" || result === "goal") opened++;
        if (result === "continued") continuationPrompts++;
      } else {
        await waitWithin(openCodexSessionInVsCode(session.id, controller.signal, true), Math.min(45_000, deadline - Date.now()), "Opening the conversation timed out", controller.signal);
        opened++;
        if (await waitWithin(resumeCodexSessionWork(session.id, controller.signal, "user"), Math.min(25_000, Math.max(1, deadline - Date.now())), "Resuming the conversation was not confirmed", controller.signal) === "continued") continuationPrompts++;
      }
    } catch (error) {
      failures.push(`${session.title}: ${toFailureMessage(error)}`);
    } finally { controller.abort(); }
  }
  const standalone = vscode.env.appHost === "node" || !vscode.extensions.getExtension('openai.chatgpt') || sessions.every(session => session.provider === 'claude');
    const cliSessionLive = sessionId ? getCodexSessionLiveState(sessionId) : undefined;
    const cliSession = sessionId ? await waitWithin(readCodexCliSessionSummary(sessionId), 500, 'Session details are still refreshing.').catch(() => undefined) : undefined;
    return { cliSession, cliSessionLive, notice: { level: failures.length ? "warning" as const : "info" as const,
      message: `${!opened && !failures.length ? 'No unfinished work was found. No continuation was sent.' : `${opened} conversation${opened === 1 ? "" : "s"} ${standalone ? "recovered in the background" : sessions.some(session => session.provider === 'claude') ? "recovered" : "opened in VS Code"}.`}${continuationPrompts ? ` ${continuationPrompts} continuation prompt${continuationPrompts === 1 ? " was" : "s were"} sent for interrupted non-goal session${continuationPrompts === 1 ? "" : "s"}.` : ""}${failures.length ? ` Some could not recover; recovery was kept. ${failures[0]}` : ""}` } };
}

async function handleSetCodexSessionGoalStatus(payload?: DashboardActionPayload) {
  ensureCliIntegrationEnabled();
  if (payload?.goalStatus === 'clear') {
    if (!payload.sessionId || payload.confirmed !== true) throw new Error('Confirm deletion of this goal before retrying.');
    const session = await ensureCliSessionIsActive(payload.sessionId);
    if (session.subAgent || session.parentSessionId) throw new Error('Open the parent session to delete its goal.');
    if (session.status !== 'idle') throw new Error('Stop this conversation before deleting its goal.');
    if (session.goal) await clearCodexSessionGoal(session.id);
    return { cliSession: { ...session, goal: null }, notice: { level: 'info' as const, message: 'Goal deleted. Conversation kept.' } };
  }
  if (!payload?.sessionId || !["active", "paused"].includes(payload.goalStatus ?? "")) throw new Error("Choose a session and Pause or Resume for its goal.");
  const status = payload.goalStatus!;
  const session = await ensureCliSessionIsActive(payload.sessionId);
  if (session.subAgent || session.parentSessionId || !session.goal || !["active", "paused", "blocked", "usageLimited", "usage_limited"].includes(session.goal.status))
    throw new Error("This goal cannot be paused or resumed here. Refresh its current state in Codex.");
  const changed = session.goal.status !== status;
  const privateRuntime = vscode.env.appHost === 'node' || !vscode.extensions.getExtension('openai.chatgpt');
  const standaloneResume = privateRuntime && status === "active" && session.status !== "running";
  let confirmedStatus = session.goal.status;
  if (changed && !standaloneResume) {
    await setCodexSessionGoalStatus(session.id, status);
    confirmedStatus = status;
  }
  let notice = { level: "info" as "info" | "warning", message: session.status === "running" ? "Goal paused. The current turn can finish." : "Goal paused." };
  let continuation: Awaited<ReturnType<typeof resumeCodexSessionGoal>> | undefined;
  if (status === "active") {
    const controller = new AbortController();
    try {
      if (session.status === "running") continuation = "running";
      else {
        if (!privateRuntime) await waitWithin(openCodexSessionInVsCode(session.id, controller.signal, true), 45_000, "Opening this goal timed out.", controller.signal);
        continuation = await resumeCodexSessionGoal({ ...session, goal: { ...session.goal, status: confirmedStatus } }, controller.signal, "user", ...(standaloneResume ? [true] as const : []));
      }
      confirmedStatus = status;
      notice = continuation === "started" ? { level: "info", message: "Goal resumed and continuation started." }
        : continuation === "running" ? { level: "info", message: "The goal is active and a turn is already running." }
        : { level: "warning", message: "The goal is active. Codex did not confirm starting a turn. Check the conversation before retrying." };
    } catch (error) {
      notice = { level: "warning", message: `Goal continuation was not confirmed. ${toFailureMessage(error)} Check the session before retrying.` };
    } finally { controller.abort(); }
  }
  return {
    cliSession: { ...session, ...(continuation === "started" || continuation === "running" ? { stopped: false, interrupted: false } : {}), goal: { ...session.goal, status: confirmedStatus } },
    ...(status === "active" ? { cliSessionLive: getCodexSessionLiveState(session.id) } : {}),
    notice
  };
}

async function handleSetCodexSessionAutoResume(payload?: DashboardActionPayload) {
  ensureCliIntegrationEnabled();
  if (!payload?.sessionId || typeof payload.autoResumeEnabled !== "boolean") throw new Error("Choose a session and Auto Resume state.");
  const session = await ensureCliSessionIsActive(payload.sessionId);
  setCodexSessionAutoResume(session.id, payload.autoResumeEnabled);
  const enabled = payload.autoResumeEnabled && isCodexSessionAutoResumeEnabled(resolveCodexHome(), session.id);
  return { cliSession: { ...session, autoResumeEnabled: enabled, queueEnabled: false, queuePriority: undefined }, notice: { level: "info" as const, message: enabled ? "Auto Resume enabled for this session." : "Auto Resume disabled for this session." } };
}

async function handleSetCodexSessionQueue(payload?: DashboardActionPayload) {
  ensureCliIntegrationEnabled();
  if (!payload?.sessionId || typeof payload.queueEnabled !== "boolean") throw new Error("Choose a session and queue state.");
  const priority = payload.queueEnabled ? payload.sessionQueuePriority ?? 3 : 3;
  const session = await ensureCliSessionIsActive(payload.sessionId);
  setCodexSessionQueue(session.id, payload.queueEnabled, priority);
  return { cliSession: { ...session, queueEnabled: payload.queueEnabled, queueError: undefined, ...(payload.queueEnabled ? { queuePriority: priority, autoResumeEnabled: false } : { queuePriority: undefined }) }, notice: { level: "info" as const, message: payload.queueEnabled ? `Session queued at priority ${priority}.` : "Session removed from the recovery queue." } };
}

async function handleRenameCodexCliSession(sessionId: string | undefined, name: string | undefined) {
  ensureCliIntegrationEnabled();
  if (!sessionId) throw new Error("Choose a session first.");
  const session = await ensureCliSessionIsActive(sessionId);
  await renameCodexCliSession(sessionId, name ?? "");
  const refreshed = await refreshSessionListAfterMutation();
  return {
    ...refreshed,
    cliSession: { ...(refreshed.cliSessions?.find((candidate) => candidate.id === sessionId) ?? session), title: name!.trim().replace(/\s+/g, ' ') },
    notice: refreshed.notice ?? { level: "info" as const, message: "Session renamed." }
  };
}

async function handleForkCodexCliSession(sessionId: string | undefined) {
  ensureCliIntegrationEnabled();
  if (!sessionId) throw new Error("Choose a session first.");
  const sourceSession = await ensureCliSessionIsActive(sessionId);
  const forkedId = await forkCodexCliSession(sessionId);
  const refreshed = await refreshSessionListAfterMutation();
  const cliSessions = refreshed.cliSessions;
  const forkedSession = cliSessions?.find((session) => session.id === forkedId) ?? {
    id: forkedId,
    title: `${sourceSession.title} (fork)`,
    status: "idle" as const,
    archived: false,
    ...(sourceSession.projectPath ? { projectPath: sourceSession.projectPath } : {})
  };
  return {
    ...(cliSessions ? { cliSessions: cliSessions.some((session) => session.id === forkedId) ? cliSessions : [forkedSession, ...cliSessions] } : {}),
    cliSession: forkedSession,
    notice: refreshed.notice ?? { level: "info" as const, message: "Session fork created." }
  };
}

async function handleArchiveCodexCliSession(sessionId: string | undefined) {
  ensureCliIntegrationEnabled();
  if (!sessionId) throw new Error("Choose a session first.");
  const current = await readCodexArchiveMaintenanceState(sessionId, resolveCodexHome(), true);
  if (!current) throw new Error('This session was not found. Refresh sessions before retrying.');
  if (current.archived) return { notice: { level: 'info' as const, message: 'Session is already in Archive.' } };
  if (current.status !== 'idle' && !isAppServerTurnSettling(resolveCodexHome(), sessionId)) throw new Error('Stop the active turn and refresh its running state before archiving.');
  await archiveCodexCliSession(sessionId);
  return {
    notice: { level: "info" as const, message: "Session moved to Archive." }
  };
}

async function handleUnarchiveCodexCliSession(sessionId: string | undefined) {
  ensureCliIntegrationEnabled();
  if (!sessionId) throw new Error("Choose a session first.");
  const session = await readCodexArchiveMaintenanceState(sessionId);
  if (!session) throw new Error('This session was not found. Refresh sessions before retrying.');
  if (!session.archived) return { notice: { level: 'info' as const, message: 'Session is already restored.' } };
  await unarchiveCodexCliSession(sessionId);
  return {
    notice: { level: "info" as const, message: "Session restored." }
  };
}

async function handleDeleteCodexCliSession(payload: DashboardActionPayload | undefined, actor?: OfficeActor) {
  ensureCliIntegrationEnabled();
  if (!payload?.sessionId) throw new Error("Choose a session first.");
  const session = await readCodexCliSessionSummary(payload.sessionId, undefined, "display").catch(() => undefined);
  const mcpOwned = actor?.id === "local-mcp" && session?.startedBy?.id === "local-mcp";
  if (payload.confirmed !== true && !mcpOwned) throw new Error("Confirm permanent deletion, then try again.");
  await deleteCodexCliSession(payload.sessionId);
  return {
    notice: { level: "info" as const, message: mcpOwned ? "MCP-created session permanently deleted." : "Codex session permanently deleted." }
  };
}

async function refreshSessionListAfterMutation() {
  try {
    return { cliSessions: await waitWithin(readCodexCliSessions(undefined, undefined, true), 500, "Session discovery is still pending") };
  } catch (error) {
    recordPersistentEvent("warning", "dashboard", "Session list refresh failed after a completed action", undefined, error);
    return { notice: { level: "warning" as const, message: "Action complete. Refresh the session list to see it." } };
  }
}

async function findCliSession(sessionId: string) {
  const session = await readCodexCliSessionSummary(sessionId);
  if (!session) throw new Error("This Codex session was not found. Refresh the session list and try again.");
  return session;
}

async function ensureCliSessionIsActive(sessionId: string, freshStatus = false, allowUnknown = false) {
  const session = freshStatus
    ? await readCodexCliSessionSummary(sessionId, undefined, true)
    : await findCliSession(sessionId);
  if (!session) throw new Error("This Codex session was not found. Refresh the session list and try again.");
  if (session.archived) throw new Error("Restore this archived session before opening or continuing it.");
  if (session.status === "unknown" && !allowUnknown) throw new Error(`Session running state could not be verified. Refresh before retrying. ${session.statusError ?? ""}`.trim());
  return session;
}

async function handleConsumeResetCredit(
  repo: AccountsRepository,
  account?: Awaited<ReturnType<AccountsRepository["getAccount"]>>,
  schedulePublishState?: () => void,
  lang?: string,
  browserHost = false,
  payload?: DashboardActionPayload
) {
  if (!account) {
    throw new Error("Account not found");
  }

  const available = account.quotaSummary?.resetCreditsAvailable;
  if (available == null || available <= 0) {
    throw new Error("No reset credits available");
  }

  // 使用 Dashboard 语言设置而非 VS Code UI 语言
  const isZh = (lang ?? vscode.env.language).toLowerCase().startsWith("zh");
  const title = isZh ? "要重置你的使用量吗？" : "Reset your usage?";
  const body = isZh
    ? `重置速率限制后，继续不间断地工作。你还有 ${available} 次重置 可用。`
    : `Reset your rate limit and keep working without interruption. You have ${available} reset(s) available.`;
  const confirmBtn = isZh ? "重置速率限制" : "Reset Rate Limit";

  if (payload?.confirmed !== true && browserHost) {
    throw new Error("Confirm the rate-limit reset in the browser dashboard, then try again.");
  }
  if (payload?.confirmed !== true) {
    const choice = await vscode.window.showWarningMessage(`${title}

${body}`, { modal: true }, confirmBtn);
    if (choice !== confirmBtn) {
      return { notice: { level: "info" as const, message: "Quota reset cancelled." } };
    }
  }

  let redeemed = false;
  try {
    redeemed = await redeemAccountResetCredit(repo, account.id, undefined, async () => {
    const refreshed = await refreshSingleQuota(repo, { refresh() { schedulePublishState?.(); } }, account.id, {
      announce: false, refreshView: true, warnQuota: false, forceRefresh: true, reconcileResetAttempt: false
    });
    schedulePublishState?.();
    if (refreshed.error || refreshed.skipped) throw new Error("Reset was submitted, but quota refresh failed. Refresh quota before retrying.");
    return refreshed;
    });
  } finally {
    schedulePublishState?.();
  }
  if (!redeemed) throw new Error("Quota reset cancelled because the account or reset credit changed. Refresh quota and try again.");
  const successMessage = isZh ? "速率限制已重置，你可以继续工作了。" : "Rate limit has been reset. You can continue working.";
  if (!browserHost) void vscode.window.showInformationMessage(successMessage);
  return { notice: { level: "info" as const, message: successMessage } };

}
