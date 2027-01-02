import type { DashboardLanguage, DashboardLanguageOption } from "../../localization/languages";
import type { MaintenanceJob, MaintenancePreview, MaintenancePage, MaintenanceTool, MaintenanceReport, CodexInspection } from "../maintenance";
import type {
  CodexDailyUsageBreakdown,
  CodexImportPreviewSummary,
  CodexImportResultSummary,
  CodexIndexHealthSummary
} from "../../core/types";

export type DashboardSettingKey =
  | "dashboardTheme"
  | "privacyMode"
  | "persistentLoggingEnabled"
  | "persistentLogRetentionDays"
  | "persistentLogLevel"
  | "cliIntegrationEnabled"
  | "codexModuleEnabled"
  | "claudeModuleEnabled"
  | "antigravityModuleEnabled"
  | "apiAccessEnabled"
  | "workspaceFileLimitMb"
  | "workspaceTextFileLimitMb"
  | "standaloneCapacityRetryDelaySeconds"
  | "autoRefreshMinutes"
  | "autoRefreshCurrentMinutes"
  | "usageHistoryRetentionDays"
  | "capacityHistoryRetentionDays"
  | "tokenHistoryRetentionDays"
  | "dailyTokenUsageEnabled"
  | "dailyTokenUsageIntervalMinutes"
  | "modelCapacityAutoSwitchEnabled"
  | "modelCapacityTagsEnabled"
  | "modelCapacityFailureCount"
  | "modelCapacityCooldownMinutes"
  | "autoSwitchEnabled"
  | "autoSwitchDelayMinutes"
  | "autoSwitchWaitForSessionsEnabled"
  | "autoResumeEnabled"
  | "autoResumeRuntime"
  | "standaloneQuotaFastResume"
  | "crossWindowAccountModeEnabled"
  | "autoSwitchHourlyThreshold"
  | "autoSwitchWeeklyThreshold"
  | "autoSwitchRefreshAllBeforeSwitchEnabled"
  | "autoResetEnabled"
  | "autoResetWeeklyThreshold"
  | "autoSwitchLockMinutes"
  | "quotaWarningEnabled"
  | "quotaWarningThreshold"
  | "quotaWarningWeeklyThreshold"
  | "quotaGreenThreshold"
  | "quotaYellowThreshold"
  | "encryptedSyncEnabled"
  | "encryptedSyncClaimAllAccountsEnabled"
  | "fullCrossPcAccountSyncEnabled"
  | "encryptedSyncVsCodeHeartbeatMinutes"
  | "webDashboardEnabled"
  | "webSocketServerEnabled"
  | "alwaysActive"
  | "alwaysActiveStartWithWindows"
  | "alwaysActiveStartWithSystem"
  | "cloudflaredDomain"
  | "officeWorkspaceRoot"
  | "teamWorkspaceEnabled"
  | "officeDatabaseProvider"
  | "officePostgresUrl"
  | "displayLanguage";

export interface DashboardSettings {
  codexFallbackModelIds?: string;
  dashboardTheme: DashboardThemeOption;
  systemInfoEnabled?: boolean;
  /** Shared privacy preference used by every dashboard and details surface. */
  privacyMode?: boolean;
  /** Local file-backed diagnostic preference, disabled by default. */
  persistentLoggingEnabled?: boolean;
  standaloneHost?: boolean;
  persistentLogRetentionDays?: number;
  persistentLogLevel?: "debug" | "info" | "warning" | "error";
  /** Master gate for local Codex session access. */
  cliIntegrationEnabled?: boolean;
  codexModuleEnabled?: boolean;
  claudeModuleEnabled?: boolean;
  antigravityModuleEnabled?: boolean;
  apiAccessEnabled?: boolean;
  workspaceFileLimitMb?: number;
  workspaceTextFileLimitMb?: number;
  standaloneCapacityRetryDelaySeconds?: number;
  /** Default dashboard session surface. */
  /** Backend transport for embedded local Codex sessions. */
  codexSessionTransport?: DashboardCodexSessionTransport;
  autoRefreshMinutes: number;
  autoRefreshCurrentMinutes: number;
  /** Shared candidate freshness bound in milliseconds. */
  quotaFreshnessMs?: number;
  usageHistoryRetentionDays: number;
  capacityHistoryRetentionDays?: number;
  tokenHistoryRetentionDays?: number;
  dailyTokenUsageEnabled?: boolean;
  dailyTokenUsageIntervalMinutes?: number;
  modelCapacityAutoSwitchEnabled?: boolean;
  modelCapacityTagsEnabled?: boolean;
  modelCapacityFailureCount?: number;
  modelCapacityCooldownMinutes?: number;
  autoSwitchEnabled: boolean;
  autoSwitchDelayMinutes?: number;
  autoSwitchWaitForSessionsEnabled?: boolean;
  hourlyQuotaControlEnabled: boolean;
  /** Restore local parent Codex conversation tabs after VS Code restarts. */
  autoResumeEnabled?: boolean;
  autoResumeRuntime?: 'original-first' | 'standalone';
  standaloneQuotaFastResume?: boolean;
  /** Assign independent accounts and CODEX_HOME values to VS Code windows. */
  crossWindowAccountModeEnabled?: boolean;
  autoSwitchHourlyThreshold: number;
  autoSwitchWeeklyThreshold: number;
  /** Refresh every enabled account before evaluating an automatic switch. */
  autoSwitchRefreshAllBeforeSwitchEnabled?: boolean;
  /** Automatically consume a reset credit when all enabled accounts are out of quota. */
  autoResetEnabled?: boolean;
  /** Weekly quota percentage at or below which a reset-credit candidate may be used. */
  autoResetWeeklyThreshold?: number;
  autoSwitchLockMinutes: number;
  codexAppPath: string;
  resolvedCodexAppPath: string;
  /** Optional custom executable/script path used by dashboard-started Codex CLI turns. */
  codexCliPath?: string;
  quotaWarningEnabled: boolean;
  quotaWarningThreshold: number;
  quotaWarningWeeklyThreshold: number;
  quotaGreenThreshold: number;
  quotaYellowThreshold: number;
  encryptedSyncEnabled: boolean;
  encryptedSyncClaimAllAccountsEnabled?: boolean;
  fullCrossPcAccountSyncEnabled?: boolean;
  encryptedSyncVsCodeHeartbeatMinutes?: number;
  encryptedSyncRegistryOverrideEnabled: boolean;
  webDashboardEnabled: boolean;
  webSocketServerEnabled?: boolean;
  alwaysActive?: boolean;
  alwaysActiveStartWithWindows?: boolean;
  alwaysActiveStartWithSystem?: boolean;
  /** Optional public HTTPS origin used when the dashboard is exposed by Cloudflared. */
  cloudflaredDomain?: string;
  /** Root folder for per-user office workspaces. Master data stays local. */
  officeWorkspaceRoot?: string;
  teamWorkspaceEnabled?: boolean;
  officeDatabaseProvider?: "sqlite" | "postgres";
  officePostgresUrl?: string;
  displayLanguage: DashboardLanguageOption;
}

export interface DashboardOfficeView {
  /** Shared availability only; never contains account identities or quota details. */
  availability?: import('../quotaAvailability').QuotaAvailability;
  id: string;
  username: string;
  displayName: string;
  role: "admin" | "user" | "unrestricted-admin";
  features: string[];
  defaultPrompt: string;
  workspacePath: string;
  mcpServers: string[];
}

export type DashboardThemeOption = "auto" | "dark" | "light";
export type DashboardCodexSessionTransport = "app-server-stdio" | "cli";

export interface DashboardCopy {
  panelTitle: string;
  brandSub: string;
  refreshPage: string;
  githubProject: string;
  githubProjectTip: string;
  addAccount: string;
  importCurrent: string;
  refreshAll: string;
  shareToken: string;
  shareTokenDisabledTip: string;
  shareTokenModeHint: string;
  tokenAutomationTitle: string;
  tokenAutomationSub: string;
  tokenAutomationOn: string;
  tokenAutomationOnDesc: string;
  tokenAutomationOff: string;
  tokenAutomationOffDesc: string;
  tokenAutomationLastCheck: string;
  tokenAutomationLastRefresh: string;
  tokenAutomationNextCheck: string;
  tokenAutomationLastFailure: string;
  tokenAutomationHealthy: string;
  tokenAutomationExpiring: string;
  tokenAutomationRefreshFailed: string;
  tokenAutomationReauthorize: string;
  tokenAutomationDisabled: string;
  tokenAutomationQuota: string;
  resyncProfileBtn: string;
  syncProfileBtn: string;
  /** Legacy translation keys retained so older resource bundles remain loadable. */
  editTagsBtn?: string;
  addTagsBtn?: string;
  removeTagsBtn?: string;
  batchActionsTitle: string;
  batchRefreshBtn: string;
  batchResyncBtn: string;
  batchRemoveBtn: string;
  batchExportBtn: string;
  batchSelectedCount: string;
  batchResultTitle: string;
  batchResultSuccess: string;
  batchResultFailed: string;
  batchResultOverwrite: string;
  batchResultFailures: string;
  tagsLabel?: string;
  tagsPlaceholder?: string;
  tagsHelp?: string;
  tagsRequiredError?: string;
  tagsTooManyError?: string;
  tagsTooLongError?: string;
  saveTagsBtn?: string;
  clearTagsBtn?: string;
  lockAutoSwitchBtn: string;
  unlockAutoSwitchBtn: string;
  autoSwitchLockedUntil: string;
  autoSwitchRuleQuota: string;
  recoveryTitle: string;
  recoveryRestored: string;
  recoveryCorrupted: string;
  recoveryBackups: string;
  recoveryLastError: string;
  recoveryRestoreBackupBtn: string;
  recoveryRestoreAuthBtn: string;
  recoveryImportJsonBtn: string;
  dashboardTitle: string;
  dashboardSub: string;
  empty: string;
  noActiveAccountTitle: string;
  noActiveAccountSub: string;
  primaryAccount: string;
  current: string;
  disabledTag: string;
  authErrorTag: string;
  quotaErrorTag: string;
  reauthorizeBtn: string;
  reloadBtn: string;
  hourlyLabel: string;
  weeklyLabel: string;
  reviewLabel: string;
  userId: string;
  lastRefresh: string;
  accountId: string;
  organization: string;
  savedAccounts: string;
  savedAccountsSub: string;
  teamName: string;
  login: string;
  switchBtn: string;
  refreshBtn: string;
  resetCreditsBtn: string;
  resetCreditsLabel: string;
  detailsBtn: string;
  removeBtn: string;
  settingsTitle: string;
  addAccountModalTitle: string;
  shareTokenModalTitle: string;
  oauthTab: string;
  importJsonTab: string;
  authorizationLink: string;
  copyLink: string;
  openInBrowser: string;
  manualCallbackLabel: string;
  manualCallbackPlaceholder: string;
  authorizedContinue: string;
  cancelOauthConfirm: string;
  continueOauthBtn: string;
  cancelOauthBtn: string;
  oauthReadyHint: string;
  jsonPreview: string;
  copyJson: string;
  copySuccess: string;
  downloadJson: string;
  importJson: string;
  importJsonPlaceholder: string;
  importJsonSessionHint: string;
  importJsonSubmit: string;
  importJsonHint: string;
  importJsonValidate: string;
  importJsonSummaryTitle: string;
  importJsonSummaryTotal: string;
  importJsonSummaryValid: string;
  importJsonSummaryOverwrite: string;
  importJsonSummaryInvalid: string;
  importJsonSummaryFailures: string;
  importJsonResultsTitle: string;
  importJsonResultsSuccess: string;
  importJsonResultsOverwrite: string;
  importJsonResultsFailed: string;
  importJsonExamplesSummary: string;
  importJsonExamplesHint: string;
  importJsonSingleExampleLabel: string;
  importJsonBatchExampleLabel: string;
  importJsonChooseFile: string;
  importJsonFileReadError: string;
  shareSelectedCount: string;
  closeModal: string;
  showSensitive: string;
  hideSensitive: string;
  codexAppRestartTitle: string;
  codexAppRestartSub: string;
  restartModeAuto: string;
  restartModeAutoDesc: string;
  restartModeManual: string;
  restartModeManualDesc: string;
  restartModeNote: string;
  autoRefreshTitle: string;
  autoRefreshSub: string;
  autoRefreshCurrentTitle: string;
  autoRefreshCurrentSub: string;
  autoRefreshCurrentValueDescTemplate: string;
  autoRefreshOn: string;
  autoRefreshOnDesc: string;
  autoRefreshOff: string;
  autoRefreshOffDesc: string;
  autoRefreshValueTemplate: string;
  autoRefreshValueDescTemplate: string;
  autoSwitchTitle: string;
  autoSwitchSub: string;
  autoSwitchOn: string;
  autoSwitchOnDesc: string;
  autoSwitchOff: string;
  autoSwitchOffDesc: string;
  autoSwitchThresholdSuffix: string;
  autoSwitchThresholdDescTemplate: string;
  autoSwitchAnyNote: string;
  autoSwitchReloadTitle: string;
  autoSwitchReloadSub: string;
  autoResumeTitle: string;
  autoResumeSub: string;
  crossWindowAccountModeTitle?: string;
  crossWindowAccountModeSub?: string;
  autoSwitchLockMinutesTitle: string;
  autoSwitchLockMinutesSub: string;
  autoSwitchLockOff: string;
  autoSwitchLockValueTemplate: string;
  autoSwitchLockValueDescTemplate: string;
  autoSwitchToastSwitched: string;
  autoSwitchToastSwitchedAndReloaded: string;
  autoResetTitle?: string;
  autoResetSub?: string;
  autoResetThresholdDescTemplate?: string;
  autoSwitchRefreshAllTitle?: string;
  autoSwitchRefreshAllSub?: string;
  appPathTitle: string;
  appPathSub: string;
  appPathEmpty: string;
  pickPath: string;
  clearPath: string;
  dashboardSettingsTitle: string;
  dashboardSettingsSub: string;
  showReviewOn: string;
  showReviewOnDesc: string;
  showReviewOff: string;
  showReviewOffDesc: string;
  warningTitle: string;
  warningSub: string;
  warningOn: string;
  warningOnDesc: string;
  warningOff: string;
  warningOffDesc: string;
  warningValueDescTemplate: string;
  colorThresholdTitle: string;
  colorThresholdSub: string;
  colorThresholdGreenTitle: string;
  colorThresholdYellowTitle: string;
  colorThresholdGreenDescTemplate: string;
  colorThresholdYellowDescTemplate: string;
  colorThresholdRedNoteTemplate: string;
  languageTitle: string;
  languageSub: string;
  languageAuto: string;
  languageZh: string;
  languageEn: string;
  languageNote: string;
  statusShort: string;
  selectAccount: string;
  deselectAccount: string;
  statusToggleTip: string;
  statusToggleTipChecked: string;
  statusLimitTip: string;
  accountEnableTip: string;
  accountDisableTip: string;
  accountDisabledTag: string;
  unknown: string;
  never: string;
  resetUnknown: string;
}

type DashboardMetricKey = string;

export interface DashboardMetricViewModel {
  scope?: string;
  key: DashboardMetricKey;
  label: string;
  period?: "hourly" | "weekly" | "monthly";
  percentage?: number;
  resetAt?: number;
  requestsLeft?: number;
  requestsLimit?: number;
  visible: boolean;
}

export interface DashboardUsageSample {
  at: number;
  accountId: string;
  hourly?: number;
  weekly?: number;
  review?: number;
}

export interface DashboardDailyUsageCacheEntry {
  accountId: string;
  accountLabel?: string;
  fetchedAt: number;
  usage: CodexDailyUsageBreakdown;
}

export interface DashboardUsageGraphQuery {
  mode: "quota" | "tokens";
  from: number;
  to: number;
}

export interface DashboardUsageGraphData extends DashboardUsageGraphQuery {
  history: DashboardUsageSample[];
  dailyUsageCache: DashboardDailyUsageCacheEntry[];
  oldestAt?: number;
  truncated: boolean;
}

export interface DashboardUsageSummary {
  revision: number;
  count: number;
}

export type CapacityInterval = 'minute' | 'hour' | 'day';
export interface CapacitySeries {
  from: number;
  to: number;
  buckets: Array<{ slot: number; count: number; overloaded?: number }>;
}

export interface DashboardCapacityAccountHistory {
  accountId: string;
  count: number;
  overloaded: number;
  errors: Array<{ at: number; message: string }>;
  recent?: Record<'minute' | 'hour', CapacitySeries>;
  timeline?: {
    fromDay: number;
    toDay: number;
    days: Array<{ day: number; count: number; overloaded?: number }>;
  };
}

export interface DashboardAccountViewModel {
  provider?: 'codex' | 'claude' | 'antigravity';
  tags?: string[];
  id: string;
  /** Last durable account-record change, used to order authenticated peer events. */
  updatedAt?: number;
  displayName: string;
  email: string;
  authMode?: "chatgpt" | "oauth" | "apiKey";
  apiBaseUrl?: string;
  /** Safe display-only hint; never contains the API key itself. */
  apiKeyHint?: string;
  /** Recorded Manager session totals; input includes cached input. */
  apiTokenUsage?: { input?: number; cachedInput?: number; output?: number };
  accountName?: string;
  authProviderLabel: string;
  accountStructureLabel: string;
  workspaceLabel: string;
  isTeamWorkspace: boolean;
  subscriptionText: string;
  subscriptionTitle: string;
  subscriptionColor?: string;
  subscriptionExpiresAt?: number;
  addMethodLabel: string;
  addedAtLabel: string;
  addedAt?: number;
  loginAt?: number;
  sessionStartedAt?: number;
  lastSelectedAt?: number;
  totalUsageMs?: number;
  runningDeviceName?: string;
  runningOnThisDevice?: boolean;
  runningDeviceOnline?: boolean;
  enablementSyncPending?: boolean;
  statusColor?: string;
  planTypeLabel: string;
  creditsText?: string;
  creditsBalance?: number;
  creditsUnlimited?: boolean;
  userId?: string;
  accountId?: string;
  organizationId?: string;
  isActive: boolean;
  switchQueued: boolean;
  isCurrentWindowAccount: boolean;
  enabled: boolean;
  queuePriority: boolean;
  tokenRefreshEnabled: boolean;
  autoResetAllowed?: boolean;
  canRefreshToken: boolean;
  showInStatusBar: boolean;
  canToggleStatusBar: boolean;
  statusToggleTitle: string;
  hasQuota402: boolean;
  hasQuotaError?: boolean;
  quotaIssueKind?: "disabled" | "auth" | "quota";
  healthKind: "healthy" | "expiring" | "refresh_failed" | "reauthorize" | "disabled" | "quota";
  healthLabel: string;
  healthMessage?: string;
  healthIssueKey?: string;
  dismissedHealth: boolean;
  lastTokenCheckAt?: number;
  lastTokenRefreshAt?: number;
  lastTokenRefreshError?: string;
  lastQuotaAt?: number;
  resetCreditsAvailable?: number;
  resetCreditsNextExpiresAt?: number;
  hasPendingResetCreditAttempt?: boolean;
  autoSwitchLockedUntil?: number;
  autoSwitchedAt?: number;
  metrics: DashboardMetricViewModel[];
}

export interface DashboardTokenAutomationViewModel {
  enabled: boolean;
  lastCheckAt?: number;
  nextCheckAt?: number;
  lastRefreshAt?: number;
  lastFailureMessage?: string;
}

export type DashboardBatchResultKind =
  "batch_refresh" | "batch_resync" | "batch_remove" | "enable_all_valid" | "disable_all" | "batch_auto_reset";

export interface DashboardBatchResultFailure {
  accountId?: string;
  email?: string;
  message: string;
}

export interface DashboardBatchResult {
  kind: DashboardBatchResultKind;
  successCount: number;
  failedCount: number;
  overwriteCount?: number;
  failures: DashboardBatchResultFailure[];
}

export interface DashboardState {
  lang: DashboardLanguage;
  panelTitle: string;
  brandSub: string;
  logoUri: string;
  apiBaseUrl?: string;
  /** Durable extension-owned marker; unlike webview storage, survives extension updates. */
  onboardingCompleted?: boolean;
  settings: DashboardSettings;
  /** Authenticated office identity. User dashboards receive a reduced state. */
  office?: DashboardOfficeView;
  encryptedSyncNeedsConfiguration?: boolean;
  encryptedSyncNeedsSettingsSync?: boolean;
  encryptedSyncLastCompletedAt?: number;
  encryptedSyncSessionCount?: number;
  encryptedSyncEnabledSessionCount?: number;
  copy: DashboardCopy;
  tokenAutomation: DashboardTokenAutomationViewModel;
  indexHealth: CodexIndexHealthSummary;
  accounts: DashboardAccountViewModel[];
  /** Recent terminal result shown by the dashboard's top toast. */
  terminalNotice?: DashboardNotice & { createdAt: number };
  /** Shared by the VS Code panel and browser dashboard; omitted by older hosts. */
  usageHistory?: DashboardUsageSample[];
  dailyUsageCache?: DashboardDailyUsageCacheEntry[];
  usageSummary?: DashboardUsageSummary;
  capacityHistory?: { accounts: DashboardCapacityAccountHistory[]; unavailable?: boolean };
  connectedPeers?: DashboardPeerView[];
  /** Account/card state published by connected PCs over the peer WebSocket. */
  peerAccounts?: Record<string, DashboardAccountViewModel[]>;
  /** Enabled providers with no account yet. */
  providersNeedingSignIn?: Array<'claude' | 'antigravity'>;
}

export interface DashboardPeerView {
  id: string;
  name: string;
  sessionCount: number;
  connected: boolean;
  local?: boolean;
  systemStatus?: import('../systemStatus').SystemStatus;
}

export type ManagerUpdateRequest = { operation: 'check' | 'status' } | { operation: 'configure'; enabled: boolean } | { operation: 'install'; version?: string };
export type ManagerUpdateStatus = { host: 'standalone' | 'vsix'; current: string; enabled: boolean; latest?: string; notes?: string; available?: boolean; message?: string };

export type DashboardActionName =
  | "manageManagerUpdate"
  | "manageWorkspaceRuntime"
  | "manageProviderAccount"
  | "manageCodexModels"
  | "saveApiAccount"
  | "checkSystemStartup"
  | "enableSystemStartup"
  | "enableWindowsStartup"
  | "restartManagerHost"
  | "stopManagerHost"
  | "workspaceBrowser"
  | "sessionArtifact"
  | "workspacePanel"
  | "coordinateCodexSessions"
  | "browseWorkspaceFolders"
  | "createWorkspaceFolder"
  | "createWorkspaceProject"
  | "renameWorkspaceProject"
  | "removeWorkspaceProject"
  | "moveCodexCliSession"
  | "addAccount"
  | "setPrivacyMode"
  | "setCrossPcSyncEnabled"
  | "importCurrent"
  | "inspectCurrentAuth"
  | "completeOnboarding"
  | "refreshAll"
  | "shareTokens"
  | "exportBackup"
  | "downloadLogs"
  | "viewLogs"
  | "clearLogs"
  | "previewMaintenance"
  | "runMaintenance"
  | "getMaintenanceStatus"
  | "getMaintenancePage"
  | "cancelMaintenance"
  | "inspectMaintenanceStorage"
  | "dismissMaintenanceProject"
  | "reopenCodexUi"
  | "configureEncryptedSync"
  | "syncNow"
  | "setEncryptedSyncRegistryOverride"
  | "openNetworkLogs"
  | "exportAuthFile"
  | "restoreFromBackup"
  | "restoreFromAuthJson"
  | "copyText"
  | "getMasterUsername"
  | "teamSettingsRequest"
  | "rotateMasterUsername"
  | "openDashboard"
  | "openWebDashboard"
  | "openExternalUrl"
  | "generateApiToken"
  | "editApiToken"
  | "copyApiToken"
  | "saveApiProxyModelMapping"
  | "listApiTokens"
  | "clearApiProxyLogs"
  | "revokeApiToken"
  | "getProjectBoard"
  | "getProjectTaskDetails"
  | "saveProjectTask"
  | "deleteProjectTask"
  | "addProjectComment"
  | "startProjectSubtask"
  | "startProjectTask"
  | "moveProjectTask"
  | "resetProjectTaskStart"
  | "shareProjectBoard"
  | "revokeProjectShares"
  | "downloadJsonFile"
  | "previewImportSharedJson"
  | "importSharedJson"
  | "prepareOAuthSession"
  | "cancelOAuthSession"
  | "startOAuthAutoFlow"
  | "completeOAuthSession"
  | "setAutoSwitchLock"
  | "batchRefresh"
  | "batchResyncProfile"
  | "batchRemove"
  | "enableAllValid"
  | "batchSetAccountAutoResetAllowed"
  | "disableAll"
  | "refreshView"
  | "unloadAuth"
  | "reloadPrompt"
  | "reauthorize"
  | "resyncProfile"
  | "dismissHealthIssue"
  | "details"
  | "switch"
  | "refresh"
  | "remove"
  | "toggleAccountEnabled"
  | "setAccountQueuePriority"
  | "setAccountTags"
  | "manageAccountTag"
  | "clearCapacityTags"
  | "setAccountTokenRefreshEnabled"
  | "setAccountAutoResetAllowed"
  | "refreshToken"
  | "getDailyUsage"
  | "getUsageGraph"
  | "clearUsageHistory"
  | "clearCapacityHistory"
  | "openNewCodexWebview"
  | "resumeCodexSessions"
  | "setCodexSessionGoalStatus"
  | "setCodexSessionAutoResume"
  | "setCodexSessionQueue"
  | "startCodexCliSession"
  | "getCodexSkills"
  | "listCodexCliSessions"
  | "getCodexSubAgentMessages"
  | "getCodexCliSessionMessages"
  | "sendCodexCliSessionMessage"
  | "steerCodexCliSessionTurn"
  | "setCodexSessionAccess"
  | "cancelCodexCliSessionTurn"
  | "respondCodexServerRequest"
  | "openCodexCliSession"
  | "renameCodexCliSession"
  | "forkCodexCliSession"
  | "archiveCodexCliSession"
  | "unarchiveCodexCliSession"
  | "deleteCodexCliSession"
  | "getWorkspaceEnvironment"
  | "workspaceTerminal"
  | "workspaceGit"
  | "workspaceGitHub"
  | "listWorkspaceFiles"
  | "readWorkspaceFile"
  | "saveWorkspaceFile"
  | "deleteWorkspaceFile"
  | "listWorkspaceTerminals"
  | "createWorkspaceTerminal"
  | "focusWorkspaceTerminal"
  | "runWorkspaceTerminalCommand"
  | "cancelWorkspaceTerminalCommand"
  | "closeWorkspaceTerminal"
  | "commitWorkspaceChanges"
  | "pushWorkspaceBranch"
  | "getResetCredits"
  | "consumeResetCredit";

export interface DashboardOAuthSessionDescriptor {
  sessionId: string;
  authUrl: string;
  redirectUri: string;
}

export interface DashboardActionPayload {
  managerUpdateRequest?: ManagerUpdateRequest;
  /** Sign in to a Claude or Antigravity account. `code` is the one-time code the sign-in page shows. */
  providerAccountRequest?: { provider: 'claude' | 'antigravity'; operation: 'signIn' | 'status' | 'submitCode' | 'cancel'; code?: string; /** Fills in the account on the provider's sign-in page. */ email?: string };
  runtimeRequest?: { provider: WorkspaceSessionProvider; operation: 'check' | 'checkUpdate' | 'enable' | 'update' };
  codexModelRequest?: { operation: 'save' | 'load' | 'test'; ids?: string; expected?: string; model?: string };
  apiAccount?: import('../apiAccounts').ApiAccountInput;
  apiAccountId?: string;
  apiAccountRevision?: number;
  coordinationRequest?: import('../sessionCoordination').SessionCoordinationRequest;
  masterUsername?: string;
  newMasterUsername?: string;
  teamSettingsRequest?: { path: string; method: string; body?: unknown };
  tags?: string[];
  expectedTags?: string[];
  tagName?: string;
  tagOperation?: 'rename' | 'remove' | 'enable' | 'disable';
  tagReplacement?: string;
  tokenId?: string;
  expectedApiToken?: import('./apiActions').DashboardApiToken;
  adaptiveEffort?: string;
  claudeContextWindows?: import("./apiProxy").ClaudeProxyContextWindows;
  expectedClaudeContextWindows?: import("./apiProxy").ClaudeProxyContextWindows;
  expectedAdaptiveEffort?: string;
  claudeMapping?: import('./apiProxy').ClaudeProxyMapping;
  expectedClaudeMapping?: import('./apiProxy').ClaudeProxyMapping;
  tokenName?: string;
  tokenPermissions?: string[];
  tokenProjectPaths?: string[];
  task?: import('../projectTasks').ProjectTaskMutation;
  taskId?: string;
  taskRevision?: number;
  taskStage?: import('../projectTasks').TaskStage;
  taskToBoard?: boolean;
  taskSavedOnly?: boolean;
  taskBefore?: string;
  sessionHistory?: { before?: string; includeMedia?: boolean };
  sharePermissions?: import('../projectTasks').ProjectSharePermission[];
  shareDays?: number;
  shareBoardConfig?: import('../projectTasks').ProjectBoardConfig;
  shareToken?: string;
  taskView?: 'activities' | 'files' | 'changes' | 'overview';
  comment?: import('../projectTasks').ProjectCommentInput;
  goalStatus?: "active" | "paused" | "clear";
  autoResumeEnabled?: boolean;
  queueEnabled?: boolean;
  sessionQueuePriority?: number;
  maintenanceTool?: MaintenanceTool;
  maintenanceInspection?: CodexInspection;
  maintenanceProjectPath?: string;
  maintenanceToken?: string;
  maintenanceQuery?: string;
  maintenanceOffset?: number;
  maintenanceIds?: string[];
  maintenanceOperation?: "delete" | "restore";
  maintenanceJobId?: string;
  accountIds?: string[];
  jsonText?: string;
  text?: string;
  attachments?: import("../chatAttachments").ChatAttachment[];
  url?: string;
  path?: string;
  copyDashboardLink?: boolean;
  filename?: string;
  oauthSessionId?: string;
  callbackUrl?: string;
  issueKey?: string;
  recoveryMode?: boolean;
  lockMinutes?: number;
  privacyMode?: boolean;
  queuePriority?: boolean;
  tokenRefreshEnabled?: boolean;
  autoResetAllowed?: boolean;
  enabled?: boolean;
  days?: number;
  automatic?: boolean;
  usageGraph?: DashboardUsageGraphQuery;
  sessionId?: string;
  /** Open the official VS Code editor even when initiated from a browser. */
  openInVsCode?: boolean;
  /** Fence steering to the active turn observed by this client. */
  expectedTurnId?: string;
  model?: string;
  reasoningEffort?: string;
  sandboxMode?: DashboardCliSandboxMode;
  autoApprove?: boolean;
  projectPath?: string;
  filePath?: string;
  fileDownloadOffset?: number;
  fileDownloadRevision?: string;
  fileDownloadNative?: boolean;
  projectName?: string;
  folderName?: string;
  destinationProjectPath?: string;
  parentFolder?: string;
  includeBranchDiff?: boolean;
  gitHistory?: DashboardWorkspaceGitRequest;
  terminalRequest?: WorkspaceTerminalRequest;
  browserRequest?: import('../workspaceBrowser').WorkspaceBrowserRequest;
  artifactRequest?: import('../sessionArtifacts').SessionArtifactRequest;
  panelRequest?: import('../workspaceSurface').WorkspaceSurfaceRequest;
  /** Enforced by project-scoped API authorization, not by the dashboard client. */
  panelLocalOnly?: boolean;
  gitRequest?: WorkspaceGitRequest;
  githubRequest?: WorkspaceGitHubRequest;
  fileContent?: string;
  fileRevision?: string;
  command?: string;
  terminalId?: string;
  terminalName?: string;
  codexRequestId?: string;
  codexDecision?: "approve" | "decline";
  codexAnswers?: Record<string, string>;
  terminalProfile?: "default" | "powershell" | "cmd" | "bash";
  commitMessage?: string;
  /** Browser-dashboard confirmation supplied by an in-page modal. */
  confirmed?: boolean;
  /** Explicit dashboard Reload button intent; bypasses stale runtime markers. */
  forceReload?: boolean;
  /** Secret collected by a browser passphrase modal. Never persisted in dashboard state. */
  passphrase?: string;
  passphraseConfirmation?: string;
  /** Existing shared password required when rotating to a new value. */
  currentPassphrase?: string;
  /** Save sync configuration now and perform the initial network sync in the background. */
  deferSync?: boolean;
  /** Target PC for a hub-routed action; omitted for local execution. */
  targetDeviceId?: string;
}

export interface DashboardCodexSessionGoal {
  objective: string;
  status: string;
  elapsedMs?: number;
  detail?: string;
}

export interface DashboardCliSessionSummary {
  recommendedSkills?:string[];
  provider?: WorkspaceSessionProvider;
  nativeQuota?: { checkedAt: number; accountKey?: string; limits: Array<{ kind: string; status: string; usedPercent?: number; resetsAt?: number; scope?: string }> };
  modelProfile?: import('../officeModels').OfficeProfile;
  modelSelection?: 'auto' | import('../officeModels').OfficeProfile;
  startedBy?: import("../../services/officeAudit").OfficeActor;
  lastRunBy?: import("../../services/officeAudit").OfficeActor;
  access?: import("../codexSessionAccess").CodexSessionAccess;
  id: string;
  title: string;
  model?: string;
  reasoningEffort?: string;
  sandboxMode?: DashboardCliSandboxMode;
  tokenUsage?: DashboardCodexSessionLiveState["tokenUsage"];
  /** Start of the currently running turn, in epoch milliseconds, when recorded. */
  runningSince?: number;
  responseRetry?: { attempt: number; maxAttempts: number; retryAt: number; capacity: boolean };
  /** A recorded unfinished turn or retained reload recovery can be reopened. */
  interrupted?: boolean;
  /** The latest turn was stopped before finishing. Display ordering only. */
  stopped?: boolean;
  updatedAt?: string;
  status: "running" | "idle" | "unknown";
  /** Runtime observation time, independent of transcript modification time. */
  statusCheckedAt?: number;
  /** Inspection failure retained while read-only history remains available. */
  statusError?: string;
  archived?: boolean;
  /** The PC that owns this session. Local sessions omit this metadata. */
  deviceId?: string;
  deviceName?: string;
  /** Project working directory associated with this session, when known. */
  projectPath?: string;
  /** Surface that originally created the session, when recorded by Codex. */
  sessionSurface?: "cli" | "vscode" | "desktop" | "app-server" | "other";
  /** An idle conversation still has a verified writer in another process. */
  writerLocked?: boolean;
  /** The latest saved Codex turn ended at a provider usage limit. */
  quotaLimited?: boolean;
  quotaRecovery?: { status: 'waiting' | 'switching' | 'starting' | 'accepted' | 'held' | 'done' };
  /** Human-readable owner shown while another surface holds the session lock. */
  runningBy?: string;
  /** A Codex writer lock exists, even when no active turn can be confirmed. */
  locked?: boolean;
  /** Whether this Codex Manager process owns the running turn and can stop it. */
  canStop?: boolean;
  /** Exact active turn reachable through the private connection or verified native owner. */
  steerTurnId?: string;
  remote?: boolean;
  subAgent?: boolean;
  parentSessionId?: string;
  agentName?: string;
  /** Null means native storage confirms no goal; undefined supports older hosts. */
  goal?: DashboardCodexSessionGoal | null;
  /** Effective per-session recovery switch after the global setting is applied. */
  autoResumeEnabled?: boolean;
  /** Keep this session in the deferred recovery queue. */
  queueEnabled?: boolean;
  /** Queue order; equal priorities may recover together. */
  queuePriority?: number;
  queueError?: string;
  queueRetryAt?: number;
  queuePosition?:number;
}

export interface DashboardCliSessionMessage {
  id: string;
  /** Provider turn identity, when present in history or live events. */
  turnId?: string;
  kind?:
    | "message"
    | "reasoning"
    | "plan"
    | "command"
    | "file-change"
    | "tool-call"
    | "collaboration"
    | "web-search"
    | "image"
    | "review"
    | "compaction"
    | "model-change"
    | "error";
  role?: "user" | "assistant";
  text: string;
  title?: string;
  subtitle?: string;
  status?: "inProgress" | "completed" | "failed" | "declined" | "interrupted" | "unknown";
  command?: string;
  cwd?: string;
  output?: string;
  exitCode?: number;
  durationMs?: number;
  arguments?: string;
  result?: string;
  /** Most recent progress text from a running tool. */
  toolProgress?: string;
  /** Raw provider payload retained behind the optional Debug details disclosure. */
  debug?: string;
  changes?: Array<{
    path: string;
    kind: string;
    diff?: string;
  }>;
  /** Original image count survives bounded live preview storage. */
  imageCount?: number;
  images?: Array<{
    src: string;
    alt?: string;
  }>;
  textAttachments?: Array<{ name: string; text: string }>;
  questions?: Array<{ title: string; options?: string[]; view?:'grid'|'list'; previews?: Array<{option:string;image:string;description?:string}> }>;
  timestamp?: string;
}

export type DashboardCliSandboxMode = "read-only" | "workspace-write" | "danger-full-access";

/** Bounded current-turn snapshot shared by both dashboard hosts. */
export interface DashboardCodexSessionLiveState {
  provider?: WorkspaceSessionProvider;
  sessionId: string;
  deviceId?: string;
  streamId: string;
  sequence: number;
  turnId?: string;
  status: "starting" | "running" | "completed" | "cancelled" | "failed" | "disconnected";
  updatedAt: number;
  messages: DashboardCliSessionMessage[];
  plan?: { explanation?: string; steps: Array<{ step: string; status: "pending" | "inProgress" | "completed" }> };
  diff?: string;
  tokenUsage?: { total?: number; input?: number; cachedInput?: number; output?: number; reasoningOutput?: number; contextWindow?: number; contextTokens?: number };
  rateLimits?: {
    primary?: { usedPercent: number; windowDurationMins?: number; resetsAt?: number };
    secondary?: { usedPercent: number; windowDurationMins?: number; resetsAt?: number };
  };
  error?: string;
  truncated?: boolean;
}

export interface DashboardCliModelOption {
  id: string;
  label: string;
  provider?: WorkspaceSessionProvider;
  description?: string;
  defaultReasoningEffort?: string;
  reasoningEfforts: string[];
}

export interface DashboardCliComposerConfig {
  workspaceSkills?:string[];
  presentation?:import('../officePresentation').PublicOfficePresentation;
  recommendedSkills?:string[];
  modelMode?: 'manual' | 'auto';
  profilePicker?:boolean;
  modelDiscoveryWarning?: string;
  standalone?: boolean;
  terminalSupported?: boolean;
  models: DashboardCliModelOption[];
  /** Workspace folders available as the Codex project working directory. */
  projects?: DashboardCliProject[];
  hiddenProjectPaths?: string[];
  defaultModel?: string;
  defaultReasoningEffort?: string;
  defaultSandboxMode: DashboardCliSandboxMode;
}

export interface DashboardCliProject {
  id: string;
  label: string;
  path: string;
  localFolder?: { name: string };
}

export interface DashboardWorkspaceGitRequest { offset?: number; ref?: string; commit?: string }
export interface DashboardWorkspaceGitHistory {
  ref?: string;
  offset: number;
  hasMore: boolean;
  commits: Array<{ hash: string; author: string; date: string; subject: string }>;
}
export interface DashboardWorkspaceEnvironment {
  projectPath: string;
  projectName: string;
  availability?: 'missing' | 'unavailable';
  warning?: string;
  isGitRepository: boolean;
  branch?: string;
  upstream?: string;
  changes: number;
  additions: number;
  deletions: number;
  ahead: number;
  behind: number;
  hasRemote: boolean;
  hasOriginRemote?: boolean;
  changedFiles?: Array<{ path: string; originalPath?: string; index: string; worktree: string }>;
  changedFilesTruncated?: boolean;
  branchDiff?: string;
  branchDiffBase?: string;
  branchDiffTruncated?: boolean;
  gitHistory?: DashboardWorkspaceGitHistory;
  gitCommit?: { hash: string; diff: string; truncated: boolean };
}

export interface DashboardWorkspaceFileEntry {
  path: string;
  name: string;
  type: "file" | "directory";
  depth: number;
}

export interface DashboardWorkspaceFile {
  path: string;
  content: string;
  language: string;
  kind: "text" | "binary" | "image" | "audio" | "video" | "pdf" | "document";
  previewWarning?: string;
  mimeType: string;
  size: number;
  revision: string;
  dataUrl?: string;
}

export interface WorkspaceFileDownload {
  path: string;
  revision: string;
  offset: number;
  size: number;
  data: string;
  mimeType?: string;
}

export interface DashboardWorkspaceTerminalResult {
  id: string;
  deviceId?: string;
  terminalId: string;
  command: string;
  cwd: string;
  output: string;
  exitCode?: number;
  durationMs: number;
  status: "running" | "completed" | "failed" | "cancelled" | "timedOut" | "untracked";
  finishedAt: string;
}

export interface WorkspaceTerminalRequest {
  operation: 'create' | 'read' | 'input' | 'resize' | 'claim' | 'rename' | 'close';
  clientId: string;
  operationId?: string;
  epoch?: string;
  sequence?: number;
  data?: string;
  cols?: number;
  rows?: number;
  takeControl?: boolean;
}

export interface WorkspaceTerminalSnapshot {
  id: string;
  epoch: string;
  sequence: number;
  inputSequence: number;
  cols: number;
  rows: number;
  content?: string;
  writable: boolean;
  exited: boolean;
  exitCode?: number;
}

export interface WorkspaceGitRequest {
  operation: 'read' | 'diff' | 'init' | 'addRemote' | 'authStart' | 'authStatus' | 'authCancel' | 'stage' | 'unstage' | 'discard' | 'fetch' | 'pull' | 'push' | 'commit' | 'switch' | 'createBranch' | 'renameBranch' | 'deleteBranch' | 'merge' | 'abortMerge' | 'stash' | 'applyStash' | 'popStash' | 'dropStash';
  operationId?: string;
  revision?: string;
  path?: string;
  ref?: string;
  name?: string;
  remote?: string;
  message?: string;
  staged?: boolean;
}

export interface WorkspaceGitState {
  revision: string;
  head?: string;
  branch?: string;
  branches: Array<{ name: string; current: boolean; remote: boolean }>;
  stashes: Array<{ hash: string; name: string; subject: string }>;
  diff?: string;
  truncated?: boolean;
  output?: string;
  warning?: string;
  environment?: DashboardWorkspaceEnvironment;
  auth?: WorkspaceGitAuthState;
}

export interface WorkspaceGitAuthState {
  status: 'starting' | 'waiting' | 'completed' | 'cancelled' | 'failed';
  code?: string;
  message?: string;
}

export interface WorkspaceGitHubRequest {
  operation: 'read' | 'connect' | 'detail' | 'create' | 'comment' | 'close' | 'reopen' | 'merge' | 'review' | 'cancelRun' | 'rerun' | 'dispatch' | 'publishRelease' | 'deleteRelease';
  section: 'pulls' | 'issues' | 'actions' | 'releases';
  operationId?: string;
  page?: number;
  state?: 'open' | 'closed' | 'all';
  number?: number;
  title?: string;
  body?: string;
  head?: string;
  base?: string;
  expectedHead?: string;
  expectedUpdatedAt?: string;
  draft?: boolean;
  method?: 'merge' | 'squash' | 'rebase';
  review?: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT';
  ref?: string;
  tag?: string;
  prerelease?: boolean;
  inputs?: Record<string, string>;
}

export interface WorkspaceGitHubItem {
  id: number;
  number?: number;
  title: string;
  state: string;
  url: string;
  author?: string;
  updatedAt?: string;
  body?: string;
  head?: string;
  base?: string;
  headSha?: string;
  draft?: boolean;
  ref?: string;
}

export interface WorkspaceGitHubState {
  refreshFailed?: boolean;
  repository: string;
  url: string;
  authenticated: boolean;
  canWrite: boolean;
  defaultBranch?: string;
  items: WorkspaceGitHubItem[];
  page: number;
  hasMore: boolean;
  detail?: WorkspaceGitHubItem;
  comments?: Array<{ id: number; author: string; body: string; createdAt: string }>;
  checks?: Array<{ id: number; name: string; status: string; url?: string }>;
  files?: Array<{ path: string; status: string; additions: number; deletions: number; patch?: string }>;
  workflows?: Array<{ id: number; name: string; state: string }>;
  warning?: string;
}

/** Incremental output emitted while a workspace terminal command is running. */
export interface DashboardWorkspaceTerminalOutput {
  raw?: boolean;
  cols?: number;
  rows?: number;
  exited?: boolean;
  id: string;
  deviceId?: string;
  terminalId: string;
  command: string;
  cwd: string;
  chunk: string;
  stream: "stdout" | "stderr" | "terminal";
  sequence: number;
}

export interface DashboardCodexServerRequest {
  id: string;
  provider?: WorkspaceSessionProvider;
  mcpDelegated?: boolean;
  createdAt?: number;
  sourceMessageId?: string;
  threadId: string;
  kind: "command" | "file-change" | "permissions" | "question" | "mcp";
  title: string;
  detail?: string;
  cwd?: string;
  mcp?: { mode: "form" | "url" | "external"; url?: string; warning?: string };
  approvalWarning?: string;
  questions?: Array<{
    id: string;
    header: string;
    question: string;
    isSecret: boolean;
    field?: import("../codexMcpElicitation").McpFormField;
    options?: Array<{ label: string; description: string }>;
  }>;
  deviceId?: string;
}

export interface DashboardWorkspaceTerminalInfo {
  shared?: boolean;
  id: string;
  name: string;
  state: "running" | "idle" | "unknown";
  cwd?: string;
  shellPath?: string;
  processId?: number;
  isActive?: boolean;
}

export type WorkspaceSessionProvider = 'codex' | 'claude' | 'antigravity';

export interface DashboardSessionQuotaLimit {
  sessionId?: string;
  provider: WorkspaceSessionProvider;
  model?: string;
  availability?: import('../quotaAvailability').QuotaAvailability;
}
export type ProviderSignIn = { provider: 'claude' | 'antigravity'; id: string; status: 'waiting' | 'completed' | 'failed' | 'cancelled'; /** Official sign-in page to open on any device. */ url?: string; accountId?: string; message?: string };
export type WorkspaceRuntime = { provider: WorkspaceSessionProvider; available: boolean; enabled?: boolean; executable?: string; version?: string; latestVersion?: string; updateAvailable?: boolean; loginCommand?: string; message: string };

export interface DashboardActionResultPayload {
  sessionQuotaLimit?: DashboardSessionQuotaLimit;
  /** Account whose new-turn selection was committed by this switch. */
  selectedAccountId?: string;
  systemStartupCheck?: import('../systemStartup').SystemStartupCheck;
  managerUpdate?: ManagerUpdateStatus;
  workspaceRuntime?: WorkspaceRuntime;
  providerSignIn?: ProviderSignIn;
  codexModels?: { ids?: string; message: string };
  apiAccountSaved?: { id: string };
  teamSettingsResponse?: unknown;
  masterUsername?: string;
  masterUsernameManaged?: boolean;
  workspaceBrowser?: import('../workspaceBrowser').WorkspaceBrowserState;
  sessionArtifacts?: import('../sessionArtifacts').SessionArtifact[];
  artifact?: import('../sessionArtifacts').SessionArtifact;
  workspacePanel?: import('../workspaceSurface').WorkspaceSurfaceResult;
  sessionCoordination?: import('../sessionCoordination').SessionCoordinationResult;
  workspaceFolder?: string;
  workspaceFolders?: { path: string; parent: string; folders: Array<{ name: string; path: string }>; roots: string[]; warning?: string };
  workspaceProject?: DashboardCliProject;
  terminalSnapshot?: WorkspaceTerminalSnapshot;
  workspaceGit?: WorkspaceGitState;
  workspaceGitHub?: WorkspaceGitHubState;
  accountTags?: { accountId: string; tags: string[]; updatedAt: number };
  tagResult?: import('../accountTags').AccountTagResult;
  /** A relayed session list replaces only this system's rows. */
  cliSessionsDeviceId?: string;
  cliSessionsPartial?: boolean;
  projectBoard?: import('../projectTasks').ProjectBoard;
  projectTaskDetails?: import('../projectTasks').ProjectTaskDetails;
  projectShare?: { token: string; expiresAt: number; permissions: import('../projectTasks').ProjectSharePermission[] };
  maintenancePreview?: MaintenancePreview;
  maintenancePage?: MaintenancePage;
  maintenanceJob?: MaintenanceJob;
  maintenanceReport?: MaintenanceReport;
  notice?: DashboardNotice;
  /** Choice prompts raised while a dashboard action was running. */
  actionPrompts?: DashboardActionPrompt[];
  logDownload?: { filename: string; text: string };
  fileDownload?: { filename: string; text: string };
  sharedJson?: string;
  apiToken?: string;
  apiTokenId?: string;
  apiEndpoint?: string;
  apiProjects?: DashboardCliProject[];
  apiTokens?: import('./apiActions').DashboardApiToken[];
  apiProxy?: import('./apiProxy').ApiProxySnapshot;
  authJson?: string;
  oauthSession?: DashboardOAuthSessionDescriptor;
  importPreview?: CodexImportPreviewSummary;
  importResult?: CodexImportResultSummary;
  batchResult?: DashboardBatchResult;
  importedCount?: number;
  importedEmails?: string[];
  currentAuthEmail?: string;
  currentAuthAlreadyAdded?: boolean;
  email?: string;
  restoredCount?: number;
  resetCredits?: import("../../core/types").CodexResetCreditsSnapshot;
  dailyUsage?: CodexDailyUsageBreakdown;
  dailyUsageFetchedAt?: number;
  usageGraph?: DashboardUsageGraphData;
  cliSessions?: DashboardCliSessionSummary[];
  cliSession?: DashboardCliSessionSummary;
  cliSessionMessages?: DashboardCliSessionMessage[];
  cliSessionDeleted?: true;
  cliSessionHistory?: { olderThan?: string; warnings: string[] };
  cliSessionLive?: DashboardCodexSessionLiveState;
  /** Approvals and questions blocking the session that was read. */
  codexRequests?: DashboardCodexServerRequest[];
  cliSubAgentSession?: DashboardCliSessionSummary;
  cliSubAgentMessages?: DashboardCliSessionMessage[];
  cliSkills?: Array<{ name: string; description: string }>;
  cliComposerConfig?: DashboardCliComposerConfig;
  workspaceEnvironment?: DashboardWorkspaceEnvironment;
  workspaceFiles?: DashboardWorkspaceFileEntry[];
  workspaceFilesWarning?: string;
  workspaceFile?: DashboardWorkspaceFile;
  workspaceFileDownload?: WorkspaceFileDownload;
  workspaceTerminals?: DashboardWorkspaceTerminalInfo[];
  workspaceTerminal?: DashboardWorkspaceTerminalInfo;
  deletedWorkspaceFilePath?: string;
  terminalResult?: DashboardWorkspaceTerminalResult;
  terminalLiveOutputs?: DashboardWorkspaceTerminalOutput[];
  terminalResults?: DashboardWorkspaceTerminalResult[];
  terminalActivityEpoch?: string;
  terminalActivityDeviceId?: string;
  /** Monotonic server revision used to discard stale realtime session lists. */
  realtimeRevision?: number;
  /** The active credentials changed and this VS Code window should be reloaded. */
  reloadRequired?: boolean;
  /** Account that should be used when presenting an in-dashboard reload confirmation. */
  reloadAccountId?: string;
  /** Deliver this action result before restarting the extension host. */
  reloadScheduled?: boolean;
}

export type DashboardActionPrompt =
  | {
      kind: "quotaWarning";
      targetDeviceId?: string;
      accountId: string;
      message: string;
      switchAccountId?: string;
      switchLabel?: string;
      resetLabel?: string;
      selectLabel: string;
      laterLabel: string;
    }
  | {
      kind: "disabledActiveAccount";
      targetDeviceId?: string;
      accountId: string;
      message: string;
      unloadLabel: string;
      keepUsingLabel: string;
    };

export interface DashboardNotice {
  level: "info" | "warning" | "error";
  message: string;
  systemName?: string;
  notificationId?: string;
  actions?: string[];
  actionPrompt?: DashboardActionPrompt;
}

export type DashboardHostMessage =
  | { type: 'dashboard:browser-changed'; projectPath: string; sessionId?: string; deviceId?: string }
  | { type: 'dashboard:workspace-command'; requestId: string; projectPath: string; sessionId?: string; targetDeviceId?: string; request: import('../workspaceSurface').WorkspaceSurfaceRequest }
  | import("./hostReload").DashboardHostReload
  | { type: 'dashboard:maintenance-progress'; job: import('../maintenance').MaintenanceJob; deviceId?: string }
  | { type: 'dashboard:project-changed'; projectPath: string }
  | {
      type: "dashboard:snapshot";
      state: DashboardState;
    }
  | {
      type: "dashboard:connection";
      transport: "websocket";
      connected: boolean;
    }
  | {
      type: "dashboard:host-status";
      stage: "connecting" | "live" | "degraded" | "reconnecting" | "unreachable" | "offline";
      lastSyncAt?: number;
      timings?: { socketMs?: number; firstLiveMs?: number; reconnectMs?: number };
      retryInMs?: number;
      detail?: string;
      retrying?: boolean;
    }
  | {
      type: "dashboard:action-result";
      requestId: string;
      action: DashboardActionName;
      accountId?: string;
      status: "completed" | "cancelled" | "failed";
      payload?: DashboardActionResultPayload;
      error?: string;
    }
  | {
      type: "dashboard:terminal-output";
      output: DashboardWorkspaceTerminalOutput;
    }
  | {
      type: "dashboard:terminal-complete";
      result: DashboardWorkspaceTerminalResult;
    }
  | { type: "dashboard:codex-request"; request: DashboardCodexServerRequest }
  | { type: "dashboard:codex-requests"; requests: DashboardCodexServerRequest[] }
  | { type: "dashboard:codex-session-access"; sessionId: string; deviceId?: string; access: import("../codexSessionAccess").CodexSessionAccess }
  | { type: "dashboard:codex-session-live"; state: DashboardCodexSessionLiveState }
  | { type: "dashboard:codex-request-resolved"; requestId: string; deviceId?: string; automatic?: boolean; answered?: boolean }
  | {
      type: "dashboard:oauth-authorized";
      oauthSessionId: string;
      email: string;
    }
  | ({ type: "dashboard:notice" } & DashboardNotice)
  | { type: "dashboard:notification-dismissed"; notificationId: string };

export type DashboardClientMessage =
  | { type: "dashboard:native-tool"; tool: "files" | "git" | "reviews" | "terminal" | "env" | "browser"; projectPath?: string; filePath?: string; url?: string }
  | { type: 'dashboard:workspace-surface'; state?: import('../workspaceSurface').WorkspaceSurfaceState }
  | { type: 'dashboard:workspace-command-result'; requestId: string; state?: import('../workspaceSurface').WorkspaceSurfaceState; error?: string; content?: unknown }
  | { type: "dashboard:ready" }
  | { type: "dashboard:retry-connection" }
  /** Browser workspace-viewer lease; used to gate CLI session monitoring. */
  | { type: "dashboard:workspace-presence"; viewing: boolean; targetDeviceId?: string }
  | { type: "dashboard:usage-history"; samples: DashboardUsageSample[] }
  | {
      type: "dashboard:action";
      requestId: string;
      action: DashboardActionName;
      accountId?: string;
      payload?: DashboardActionPayload;
    }
  | {
      type: "dashboard:setting";
      key: DashboardSettingKey;
      value: string | number | boolean;
    }
  | {
      type: "dashboard:notification-response";
      notificationId: string;
      action?: string;
    }
  | { type: "dashboard:pickCodexAppPath" }
  | { type: "dashboard:clearCodexAppPath" }
  | { type: "dashboard:pickCodexCliPath" }
  | { type: "dashboard:clearCodexCliPath" };
