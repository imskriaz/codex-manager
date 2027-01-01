import { onDidChangeConfiguration } from "../../storage/configurationEvents";
import { DEFAULT_CODEX_FALLBACK_MODEL_IDS } from '../../domain/codexModelFallback';
import * as vscode from "vscode";
import { workspaceSessionProviderLabels } from '../../domain/dashboard/workspaceSessionProviders';
import type {
  DashboardCodexSessionTransport,
  DashboardSettings,
  DashboardThemeOption,
  WorkspaceSessionProvider
} from "../../domain/dashboard/types";
import { DashboardLanguage, DashboardLanguageOption, resolveDashboardLanguage } from "../../localization/languages";
import { normalizeQuotaColorThresholds } from "../../utils";
import { getAutoQueueQuotaFreshnessMs, normalizeAutoQueueThreshold } from "../../domain/autoQueuePolicy";
import { getPersistentLogLevel, getPersistentLogRetentionDays, isPersistentLoggingEnabled } from "../../utils/persistentLog";
import { sqliteConfiguration } from "../../storage/sqliteContext";
import { normalizeWorkspaceFileLimitMb } from "../../domain/workspaceFileLimits";
export { normalizeWorkspaceFileLimitMb } from "../../domain/workspaceFileLimits";

const CODEX_ACCOUNTS_SECTION = "codexManager";

export function normalizeWorkspaceTextFileLimitMb(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.min(16, Math.round(value))) : 10;
}

export function normalizeStandaloneCapacityRetryDelaySeconds(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.min(60, Math.round(value))) : 5;
}

export function normalizeAutoSwitchDelayMinutes(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(60, Math.round(value))) : 0;
}

export function getAutoSwitchDelayMs(config = getCodexManagerConfiguration()): number {
  return normalizeAutoSwitchDelayMinutes(config.get<number>("autoSwitchDelayMinutes", 0)) * 60_000;
}

export class ExtensionSettingsStore {
  getDashboardSettings(): DashboardSettings {
    const config = getCodexManagerConfiguration();
    const warningThresholds = getQuotaWarningThresholds(config);
    const thresholds = normalizeQuotaColorThresholds(
      config.get<number>("quotaGreenThreshold", 60),
      config.get<number>("quotaYellowThreshold", 20)
    );

    return {
      dashboardTheme: normalizeDashboardTheme(config.get<string>("dashboardTheme", "auto")),
      privacyMode: config.get<boolean>("privacyMode", false),
      persistentLoggingEnabled: isPersistentLoggingEnabled(),
      standaloneHost: vscode.env.appHost === 'node',
      persistentLogRetentionDays: getPersistentLogRetentionDays(),
      persistentLogLevel: getPersistentLogLevel(),
      cliIntegrationEnabled: config.get<boolean>("cliIntegrationEnabled", false),
      codexModuleEnabled: isRuntimeModuleEnabled('codex'),
      claudeModuleEnabled: isRuntimeModuleEnabled('claude'),
      antigravityModuleEnabled: isRuntimeModuleEnabled('antigravity'),
      codexFallbackModelIds: config.get<string>('codexFallbackModelIds', DEFAULT_CODEX_FALLBACK_MODEL_IDS),
      apiAccessEnabled: config.get<boolean>("apiAccessEnabled", false),
      workspaceFileLimitMb: normalizeWorkspaceFileLimitMb(config.get<number>('workspaceFileLimitMb', 100)),
      workspaceTextFileLimitMb: normalizeWorkspaceTextFileLimitMb(config.get<number>('workspaceTextFileLimitMb', 10)),
      standaloneCapacityRetryDelaySeconds: normalizeStandaloneCapacityRetryDelaySeconds(config.get<number>('standaloneCapacityRetryDelaySeconds', 5)),
      codexSessionTransport: readCodexSessionTransport(config),
      autoRefreshMinutes: normalizeAutoRefreshMinutes(config.get<number>("autoRefreshMinutes", 10)),
      autoRefreshCurrentMinutes: normalizeCurrentAutoRefreshMinutes(config.get<number>("autoRefreshCurrentMinutes", 1)),
      quotaFreshnessMs: getAutoQueueQuotaFreshnessMs(
        normalizeAutoRefreshMinutes(config.get<number>("autoRefreshMinutes", 10))
      ),
      usageHistoryRetentionDays: normalizeUsageHistoryRetentionDays(config.get<number>("usageHistoryRetentionDays", 30)),
      capacityHistoryRetentionDays: getCapacityHistoryRetentionDays(config),
      tokenHistoryRetentionDays: normalizeTokenHistoryRetentionDays(config.get<number>("tokenHistoryRetentionDays", 30)),
      dailyTokenUsageIntervalMinutes: normalizeDailyTokenUsageIntervalMinutes(config.get<number>("dailyTokenUsageIntervalMinutes", 60)),
      dailyTokenUsageEnabled: config.get<boolean>("dailyTokenUsageEnabled", false),
      autoSwitchEnabled: config.get<boolean>("autoSwitchEnabled", true),
      autoSwitchDelayMinutes: getAutoSwitchDelayMs(config) / 60_000,
      modelCapacityAutoSwitchEnabled: config.get<boolean>('modelCapacityAutoSwitchEnabled', true),
      modelCapacityTagsEnabled: config.get<boolean>('modelCapacityTagsEnabled', true),
      modelCapacityFailureCount: normalizeModelCapacityFailures(config.get<number>('modelCapacityFailureCount', 3)),
      modelCapacityCooldownMinutes: normalizeModelCapacityCooldownMinutes(config.get<number>('modelCapacityCooldownMinutes', 60)),
      autoSwitchWaitForSessionsEnabled: config.get<boolean>("autoSwitchWaitForSessionsEnabled", false),
      // The 5-hour quota is always part of automatic quota control. Keep the
      // legacy field in the dashboard model for old snapshots, but do not read
      // the removed user setting anymore.
      hourlyQuotaControlEnabled: true,
      autoResumeEnabled: isAutoResumeEnabled(config),
      autoResumeRuntime: config.get<string>('autoResumeRuntime', 'original-first') === 'standalone' ? 'standalone' : 'original-first',
      ...(vscode.env.appHost === 'node' && process.env['CODEX_MANAGER_STANDALONE_QUOTA_HOME']
        ? { standaloneQuotaFastResume: config.get<boolean>('standaloneQuotaFastResume', false) } : {}),
      crossWindowAccountModeEnabled: config.get<boolean>("crossWindowAccountModeEnabled", false),
      autoSwitchHourlyThreshold: normalizeAutoSwitchThreshold(config.get<number>("autoSwitchHourlyThreshold", 0)),
      autoSwitchWeeklyThreshold: normalizeAutoSwitchThreshold(config.get<number>("autoSwitchWeeklyThreshold", 0), 0),
      autoSwitchRefreshAllBeforeSwitchEnabled: config.get<boolean>("autoSwitchRefreshAllBeforeSwitchEnabled", true),
      autoResetEnabled: config.get<boolean>("autoResetEnabled", true),
      autoResetWeeklyThreshold: normalizeAutoResetWeeklyThreshold(config.get<number>("autoResetWeeklyThreshold", 0)),
      autoSwitchLockMinutes: normalizeAutoSwitchLockMinutes(config.get<number>("autoSwitchLockMinutes", 0)),
      codexAppPath: config.get<string>("codexAppPath", ""),
      resolvedCodexAppPath: "",
      codexCliPath: config.get<string>("codexCliPath", ""),
      systemInfoEnabled: true,
      quotaWarningEnabled: config.get<boolean>("quotaWarningEnabled", true),
      quotaWarningThreshold: warningThresholds.hourly,
      quotaWarningWeeklyThreshold: warningThresholds.weekly,
      quotaGreenThreshold: thresholds.green,
      quotaYellowThreshold: thresholds.yellow,
      encryptedSyncEnabled: config.get<boolean>("encryptedSyncEnabled", false),
      encryptedSyncClaimAllAccountsEnabled: config.get<boolean>("encryptedSyncClaimAllAccountsEnabled", false) === true,
      fullCrossPcAccountSyncEnabled: config.get<boolean>("fullCrossPcAccountSyncEnabled", false),
      encryptedSyncVsCodeHeartbeatMinutes: normalizeSyncHeartbeatMinutes(config.get<number>("encryptedSyncVsCodeHeartbeatMinutes", 10)),
      // Runtime-owned and passphrase-gated; buildDashboardState replaces this placeholder.
      encryptedSyncRegistryOverrideEnabled: false,
      webDashboardEnabled: config.get<boolean>("webDashboardEnabled", false),
      webSocketServerEnabled: config.get<boolean>("webSocketServerEnabled", false),
      alwaysActive: config.get<boolean>("alwaysActive", false),
      alwaysActiveStartWithWindows: config.get<boolean>("alwaysActiveStartWithWindows", false),
      alwaysActiveStartWithSystem: config.get<boolean>("alwaysActiveStartWithSystem", false),
      cloudflaredDomain: config.get<string>("cloudflaredDomain", "").trim(),
      officeWorkspaceRoot: config.get<string>("officeWorkspaceRoot", "").trim(),
      teamWorkspaceEnabled: config.get<boolean>("teamWorkspaceEnabled", false),
      officeDatabaseProvider: config.get<"sqlite" | "postgres">("officeDatabaseProvider", "sqlite") === "postgres" && Boolean(config.get<string>("officePostgresUrl", "").trim()) ? "postgres" : "sqlite",
      officePostgresUrl: "", // Database credentials are only read by the Team storage service.
      displayLanguage: config.get<DashboardLanguageOption>("displayLanguage", "en")
    };
  }

  resolveLanguage(): DashboardLanguage {
    const configured = getCodexManagerConfiguration().get<string>("displayLanguage", "en");
    return resolveDashboardLanguage(configured, vscode.env.language);
  }

  onDidChange(listener: () => void): vscode.Disposable {
    return onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration(CODEX_ACCOUNTS_SECTION)) {
        listener();
      }
    });
  }
}

export function normalizeDashboardTheme(value: string | undefined): DashboardThemeOption {
  return value === "dark" || value === "light" || value === "auto" ? value : "auto";
}

/** Retired transport preferences migrate to the single supported App Server connection. */
export function normalizeCodexSessionTransport(_value: string | undefined): DashboardCodexSessionTransport {
  return "app-server-stdio";
}

export function readCodexSessionTransport(_config?: vscode.WorkspaceConfiguration): DashboardCodexSessionTransport {
  return "app-server-stdio";
}

export function normalizeSyncHeartbeatMinutes(value: number): number {
  if (!Number.isFinite(value)) return 10;
  return Math.max(1, Math.min(60, Math.round(value)));
}

export function getSyncHeartbeatMinutes(): number {
  return normalizeSyncHeartbeatMinutes(getCodexManagerConfiguration().get<number>("encryptedSyncVsCodeHeartbeatMinutes", 10));
}

export function normalizeDailyTokenUsageIntervalMinutes(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.min(1440, Math.round(value))) : 60;
}

export function normalizeAutoRefreshMinutes(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }

  return Math.max(5, Math.min(60, Math.round(value)));
}

export function normalizeCurrentAutoRefreshMinutes(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.max(1, Math.min(60, Math.round(value)));
}

export function normalizeUsageHistoryRetentionDays(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 30;
  }

  return Math.max(1, Math.min(90, Math.round(value)));
}

export function getCodexManagerConfiguration(): vscode.WorkspaceConfiguration {
  return sqliteConfiguration(vscode.workspace.getConfiguration(CODEX_ACCOUNTS_SECTION));
}

export function getCapacityHistoryRetentionDays(config = getCodexManagerConfiguration()): number {
  return normalizeUsageHistoryRetentionDays(config.get<number>('capacityHistoryRetentionDays', 30));
}

export function isAutoResumeEnabled(config = getCodexManagerConfiguration()): boolean {
  return (
    config.get<boolean>("autoSwitchEnabled", true) === true && config.get<boolean>("autoResumeEnabled", true) === true
  );
}

export function getAutoRefreshMinutes(): number {
  return normalizeAutoRefreshMinutes(getCodexManagerConfiguration().get<number>("autoRefreshMinutes", 10));
}

export function getAutoRefreshCurrentMinutes(): number {
  return normalizeCurrentAutoRefreshMinutes(getCodexManagerConfiguration().get<number>("autoRefreshCurrentMinutes", 1));
}

export function isAutoSwitchRefreshAllBeforeSwitchEnabled(): boolean {
  const config = getCodexManagerConfiguration();
  return (
    config.get<boolean>("autoSwitchRefreshAllBeforeSwitchEnabled", true) &&
    (config.get<boolean>("autoSwitchEnabled", true) || config.get<boolean>("quotaWarningEnabled", true))
  );
}

export function isHourlyQuotaControlEnabled(): boolean {
  return true;
}

export function normalizeAutoSwitchThreshold(value: number, fallback = 0): number {
  return normalizeAutoQueueThreshold(value, fallback, 20);
}

export function normalizeAutoResetWeeklyThreshold(value: number): number {
  return normalizeAutoQueueThreshold(value, 0, 100);
}

export function normalizeQuotaWarningThreshold(value: number): number {
  if (!Number.isFinite(value)) {
    return 20;
  }

  return Math.max(0, Math.min(90, Math.round(value)));
}

export function normalizeQuotaWarningWeeklyThreshold(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.min(90, Math.round(value)));
}

export function getQuotaWarningThresholds(config: vscode.WorkspaceConfiguration = getCodexManagerConfiguration()): {
  hourly: number;
  weekly: number;
} {
  const hourly = normalizeQuotaWarningThreshold(config.get<number>("quotaWarningThreshold", 10));
  const configuredWeekly = getExplicitNumberConfiguration(config, "quotaWarningWeeklyThreshold");
  const weeklyInspection = config.inspect?.<number>("quotaWarningWeeklyThreshold");
  return {
    hourly,
    // A real VS Code configuration exposes the manifest default through
    // inspect(); lightweight callers that do not provide inspect() retain the
    // legacy shared hourly value for compatibility.
    weekly:
      configuredWeekly !== undefined
        ? normalizeQuotaWarningWeeklyThreshold(configuredWeekly)
        : typeof weeklyInspection?.defaultValue === "number"
          ? normalizeQuotaWarningWeeklyThreshold(weeklyInspection.defaultValue)
          : hourly
  };
}

function getExplicitNumberConfiguration(config: vscode.WorkspaceConfiguration, key: string): number | undefined {
  const inspected = config.inspect?.<number>(key);
  return (
    inspected?.workspaceFolderLanguageValue ??
    inspected?.workspaceFolderValue ??
    inspected?.workspaceLanguageValue ??
    inspected?.workspaceValue ??
    inspected?.globalLanguageValue ??
    inspected?.globalValue
  );
}

export function normalizeAutoSwitchLockMinutes(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.min(120, Math.round(value)));
}

export function normalizeTokenHistoryRetentionDays(value: number): number {
  return normalizeUsageHistoryRetentionDays(Number.isFinite(value) && value > 0 ? value : 30);
}

export function normalizeModelCapacityFailures(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.min(10, Math.round(value))) : 3;
}

export function normalizeModelCapacityCooldownMinutes(value: number): number {
  return Number.isFinite(value) ? Math.max(5, Math.min(240, Math.round(value / 5) * 5)) : 60;
}

export function isRuntimeModuleEnabled(provider: WorkspaceSessionProvider): boolean {
  return getCodexManagerConfiguration().get<boolean>(`${provider}ModuleEnabled`, false) === true;
}

export function assertRuntimeModuleEnabled(provider: WorkspaceSessionProvider): void {
  if (!isRuntimeModuleEnabled(provider)) throw new Error(`Enable the ${workspaceSessionProviderLabels[provider]} module in Settings > Workspace > Session modules before starting or continuing a session.`);
}
