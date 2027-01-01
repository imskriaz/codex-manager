import { normalizeModelCapacityCooldownMinutes, normalizeModelCapacityFailures } from '../../infrastructure/config/extensionSettings';
import * as vscode from "vscode";
import { getDashboardCopy } from "../../application/dashboard/copy";
import type { DashboardSettingKey } from "../../domain/dashboard/types";
import {
  ExtensionSettingsStore,
  getCodexManagerConfiguration,
  normalizeAutoRefreshMinutes,
  normalizeDailyTokenUsageIntervalMinutes,
  normalizeWorkspaceTextFileLimitMb,
  normalizeWorkspaceFileLimitMb,
  normalizeStandaloneCapacityRetryDelaySeconds,
  normalizeCurrentAutoRefreshMinutes,
  normalizeAutoSwitchLockMinutes,
  normalizeAutoSwitchDelayMinutes,
  normalizeAutoSwitchThreshold,
  normalizeAutoResetWeeklyThreshold,
  normalizeDashboardTheme,
  normalizeQuotaWarningThreshold,
  normalizeQuotaWarningWeeklyThreshold,
  normalizeUsageHistoryRetentionDays,
  normalizeTokenHistoryRetentionDays,
  normalizeSyncHeartbeatMinutes
} from "../../infrastructure/config/extensionSettings";
import { isDashboardLanguageOption } from "../../localization/languages";
import { normalizeQuotaColorThresholds } from "../../utils";
import { setPersistentLogLevel, setPersistentLoggingEnabled, setPersistentLogRetentionDays } from "../../utils/persistentLog";
import { removeRelayStartup } from '../../utils/relayStartup';
import { runCrossWindowExclusive } from '../../utils/crossWindowOperations';
import { getSqliteStateStore } from '../../storage/sqliteState';
import { randomUUID } from 'node:crypto';

export type DashboardConfigurationKey = DashboardSettingKey | "codexAppPath" | "codexCliPath";

export async function handleDashboardSettingUpdate(
  key: DashboardConfigurationKey,
  value: string | number | boolean,
  target?: vscode.ConfigurationTarget
): Promise<boolean> {
  const config = getCodexManagerConfiguration();
  let updated = false;

  switch (key) {
    case 'standaloneQuotaFastResume':
      if (typeof value !== 'boolean' || vscode.env.appHost !== 'node' || !process.env['CODEX_MANAGER_STANDALONE_QUOTA_HOME'])
        throw new Error('Fast quota recovery requires a dedicated standalone host.');
      await updateDashboardConfiguration(config, key, value, vscode.ConfigurationTarget.Global);
      return config.get<boolean>(key, !value) === value;
    case 'autoResumeRuntime':
      if (value !== 'original-first' && value !== 'standalone') throw new Error('Choose a supported Auto Resume runtime.');
      await updateDashboardConfiguration(config, key, value, target);
      return true;
    case 'codexModuleEnabled':
    case 'claudeModuleEnabled':
    case 'antigravityModuleEnabled':
      if (value === true) throw new Error('Open the module setup modal to verify or install the runtime before enabling it.');
      if (value !== false) return false;
      getSqliteStateStore()?.set('runtime', `${key.replace('ModuleEnabled', '')}-module-intent`, randomUUID());
      await updateDashboardConfiguration(config, key, false, vscode.ConfigurationTarget.Global);
      return config.get<boolean>(key, true) === false;
    case "alwaysActive":
      if (typeof value !== "boolean") return false;
      await updateDashboardConfiguration(config, key, value, vscode.ConfigurationTarget.Global);
      return config.get<boolean>(key, !value) === value;
    case "alwaysActiveStartWithSystem":
      if (typeof value !== "boolean") return false;
      if (value) throw new Error('Open Start with system setup and choose Verify and enable before enabling system startup.');
      await runCrossWindowExclusive('host:windows-startup', 'System startup setup', async () => {
        await removeRelayStartup(vscode.env.appHost === 'node' ? process.env['CODEX_MANAGER_CONFIG_PATH'] : undefined, 'boot').catch(() => undefined);
        await updateDashboardConfiguration(config, key, value, vscode.ConfigurationTarget.Global);
      });
      return config.get<boolean>(key, !value) === value;
    case "alwaysActiveStartWithWindows":
      if (typeof value !== "boolean") return false;
      if (value) throw new Error('Use Start with Windows setup to verify startup before enabling it.');
      await runCrossWindowExclusive('host:windows-startup', 'System startup setup', async () => {
        await removeRelayStartup(vscode.env.appHost === 'node' ? process.env['CODEX_MANAGER_CONFIG_PATH'] : undefined, 'login').catch(() => undefined);
        await updateDashboardConfiguration(config, key, value, vscode.ConfigurationTarget.Global);
      });
      return config.get<boolean>(key, !value) === value;
    case "persistentLogLevel":
      if (typeof value === "string") { await setPersistentLogLevel(value); updated = true; }
      break;
    case "persistentLogRetentionDays":
      if (typeof value === "number") {
        await setPersistentLogRetentionDays(value);
        updated = true;
      }
      break;
    case "persistentLoggingEnabled":
      if (typeof value === "boolean") {
        await setPersistentLoggingEnabled(value);
        updated = true;
      }
      break;
    case "dashboardTheme":
      if (typeof value === "string") {
        await updateDashboardConfiguration(config, key, normalizeDashboardTheme(value), target);
        updated = true;
      }
      break;
    case "teamWorkspaceEnabled":
    case "privacyMode":
    case "modelCapacityAutoSwitchEnabled":
    case "modelCapacityTagsEnabled":
    case "autoSwitchEnabled":
    case "autoSwitchWaitForSessionsEnabled":
    case "autoResumeEnabled":
    case "crossWindowAccountModeEnabled":
    case "autoSwitchRefreshAllBeforeSwitchEnabled":
    case "autoResetEnabled":
    case "cliIntegrationEnabled":
    case "apiAccessEnabled":
    case "quotaWarningEnabled":
    case "dailyTokenUsageEnabled":
    case "encryptedSyncEnabled":
    case "encryptedSyncClaimAllAccountsEnabled":
    case "fullCrossPcAccountSyncEnabled":
    case "webDashboardEnabled":
    case "webSocketServerEnabled":
      if (typeof value === "boolean") {
        await updateDashboardConfiguration(config, key, value, target);
        updated = true;
      }
      break;
    case "encryptedSyncVsCodeHeartbeatMinutes":
      if (typeof value === "number") {
        await updateDashboardConfiguration(config, key, normalizeSyncHeartbeatMinutes(value), target);
        updated = true;
      }
      break;
    case "cloudflaredDomain":
      if (typeof value === "string") {
        const normalized = normalizeCloudflaredDomain(value);
        if (normalized !== undefined) {
          await updateDashboardConfiguration(config, key, normalized, target);
          updated = true;
        }
      }
      break;
    case "officeWorkspaceRoot":
    case "officePostgresUrl":
      if (typeof value === "string") {
        await updateDashboardConfiguration(config, key, value.trim(), target);
        updated = true;
      }
      break;
    case "officeDatabaseProvider":
      if (value === "sqlite" || value === "postgres") {
        await updateDashboardConfiguration(config, key, value, target);
        updated = true;
      }
      break;
    case "modelCapacityFailureCount":
      if (typeof value === 'number' && Number.isFinite(value)) {
        await updateDashboardConfiguration(config, key, normalizeModelCapacityFailures(value), target); updated = true;
      }
      break;
    case "modelCapacityCooldownMinutes":
      if (typeof value === 'number' && Number.isFinite(value)) {
        await updateDashboardConfiguration(config, key, normalizeModelCapacityCooldownMinutes(value), target);
        updated = true;
      }
      break;
    case "autoSwitchHourlyThreshold":
    case "autoSwitchWeeklyThreshold":
      if (typeof value === "number") {
        await updateDashboardConfiguration(config, key, normalizeAutoSwitchThreshold(value, 0), target);
        updated = true;
      }
      break;
    case "autoResetWeeklyThreshold":
      if (typeof value === "number") {
        await updateDashboardConfiguration(config, key, normalizeAutoResetWeeklyThreshold(value), target);
        updated = true;
      }
      break;
    case "quotaWarningThreshold":
      if (typeof value === "number") {
        // Materialize the inherited weekly value before changing the legacy
        // shared key so existing users keep their prior warning behavior.
        if (!hasExplicitConfigurationValue(config, "quotaWarningWeeklyThreshold")) {
          const inheritedTarget = target ?? resolveConfigurationTarget(config, key);
          await updateDashboardConfiguration(
            config,
            "quotaWarningWeeklyThreshold",
            normalizeQuotaWarningWeeklyThreshold(config.get<number>("quotaWarningThreshold", 10)),
            inheritedTarget
          );
        }
        await updateDashboardConfiguration(config, key, normalizeQuotaWarningThreshold(value), target);
        updated = true;
      }
      break;
    case "quotaWarningWeeklyThreshold":
      if (typeof value === "number") {
        await updateDashboardConfiguration(config, key, normalizeQuotaWarningWeeklyThreshold(value), target);
        updated = true;
      }
      break;
    case "quotaGreenThreshold":
      if (typeof value === "number") {
        const normalized = normalizeQuotaColorThresholds(
          snapToAllowed(value, [50, 60, 70, 80, 90], 60),
          config.get<number>("quotaYellowThreshold", 20)
        );
        await updateDashboardConfiguration(config, key, normalized.green, target);
        updated = true;
      }
      break;
    case "quotaYellowThreshold":
      if (typeof value === "number") {
        const normalized = normalizeQuotaColorThresholds(
          config.get<number>("quotaGreenThreshold", 60),
          snapToAllowed(value, [10, 20, 30, 40, 50], 20)
        );
        await updateDashboardConfiguration(config, key, normalized.yellow, target);
        updated = true;
      }
      break;
    case "autoSwitchLockMinutes":
      if (typeof value === "number") {
        await updateDashboardConfiguration(config, key, normalizeAutoSwitchLockMinutes(value), target);
        updated = true;
      }
      break;
    case "autoRefreshMinutes":
      if (typeof value === "number") {
        await updateDashboardConfiguration(config, key, normalizeAutoRefreshMinutes(value), target);
        updated = true;
      }
      break;
    case "autoRefreshCurrentMinutes":
      if (typeof value === "number") {
        await updateDashboardConfiguration(config, key, normalizeCurrentAutoRefreshMinutes(value), target);
        updated = true;
      }
      break;
    case "tokenHistoryRetentionDays":
      if (typeof value === "number") {
        await updateDashboardConfiguration(config, key, normalizeTokenHistoryRetentionDays(value), target);
        updated = true;
      }
      break;
    case "dailyTokenUsageIntervalMinutes":
      if (typeof value === "number") {
        await updateDashboardConfiguration(config, key, normalizeDailyTokenUsageIntervalMinutes(value), target);
        updated = true;
      }
      break;
    case "standaloneCapacityRetryDelaySeconds":
      if (typeof value === 'number' && Number.isFinite(value)) {
        await updateDashboardConfiguration(config, key, normalizeStandaloneCapacityRetryDelaySeconds(value), target);
        updated = true;
      }
      break;
    case "autoSwitchDelayMinutes":
      if (typeof value === "number" && Number.isFinite(value)) {
        await updateDashboardConfiguration(config, key, normalizeAutoSwitchDelayMinutes(value), target);
        updated = true;
      }
      break;
    case "workspaceTextFileLimitMb":
      if (typeof value === 'number' && Number.isFinite(value)) {
        await updateDashboardConfiguration(config, key, normalizeWorkspaceTextFileLimitMb(value), target);
        updated = true;
      }
      break;
    case "workspaceFileLimitMb":
      if (typeof value === 'number' && Number.isFinite(value)) {
        await updateDashboardConfiguration(config, key, normalizeWorkspaceFileLimitMb(value), target);
        updated = true;
      }
      break;
    case "capacityHistoryRetentionDays":
    case "usageHistoryRetentionDays":
      if (typeof value === "number") {
        await updateDashboardConfiguration(config, key, normalizeUsageHistoryRetentionDays(value), target);
        updated = true;
      }
      break;
    case "displayLanguage":
      if (typeof value === "string" && isDashboardLanguageOption(value)) {
        await updateDashboardConfiguration(config, key, value, target);
        updated = true;
      }
      break;
    case "codexAppPath":
    case "codexCliPath":
      if (typeof value === "string") {
        await updateDashboardConfiguration(config, key, value, target);
        updated = true;
      }
      break;
    default:
      return false;
  }

  return updated;
}

/** Normalize the optional Cloudflared public origin entered in dashboard settings. */
export function normalizeCloudflaredDomain(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (
      parsed.protocol !== "https:" ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    ) {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}

function snapToAllowed(value: number, allowed: readonly number[], fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return allowed.reduce(
    (closest, candidate) => (Math.abs(candidate - value) < Math.abs(closest - value) ? candidate : closest),
    fallback
  );
}

function hasExplicitConfigurationValue(config: vscode.WorkspaceConfiguration, key: string): boolean {
  const inspected = config.inspect?.(key);
  return Boolean(
    inspected &&
    (inspected.workspaceFolderLanguageValue !== undefined ||
      inspected.workspaceFolderValue !== undefined ||
      inspected.workspaceLanguageValue !== undefined ||
      inspected.workspaceValue !== undefined ||
      inspected.globalLanguageValue !== undefined ||
      inspected.globalValue !== undefined)
  );
}

async function updateDashboardConfiguration(
  config: vscode.WorkspaceConfiguration,
  key: DashboardConfigurationKey,
  value: string | number | boolean,
  target?: vscode.ConfigurationTarget
): Promise<void> {
  await config.update(key, value, target ?? resolveConfigurationTarget(config, key));
}

function resolveConfigurationTarget(
  config: vscode.WorkspaceConfiguration,
  key: DashboardConfigurationKey
): vscode.ConfigurationTarget {
  // Workspace access exposes local files, terminals, and CLI sessions. Keep
  // its master gate in this machine's user settings even if an older install
  // left a workspace-level override behind in a shared repository.
  if (
    key === "cliIntegrationEnabled" ||
    key === "codexModuleEnabled" ||
    key === "claudeModuleEnabled" ||
    key === "antigravityModuleEnabled" ||
    key === "modelCapacityAutoSwitchEnabled" ||
    key === "modelCapacityTagsEnabled" ||
    key === "modelCapacityFailureCount" ||
    key === "modelCapacityCooldownMinutes" ||
    key === "standaloneCapacityRetryDelaySeconds" ||
    key === "capacityHistoryRetentionDays" ||
    key === "autoResumeEnabled" ||
    key === "autoResumeRuntime" ||
    key === "privacyMode" ||
    key === "encryptedSyncEnabled" ||
    key === "encryptedSyncClaimAllAccountsEnabled" ||
    key === "autoSwitchWaitForSessionsEnabled" ||
    key === "autoSwitchDelayMinutes" ||
    key === "fullCrossPcAccountSyncEnabled" ||
    key === "encryptedSyncVsCodeHeartbeatMinutes" ||
    key === "crossWindowAccountModeEnabled" ||
    key === "alwaysActive" ||
    key === "alwaysActiveStartWithWindows" ||
    key === "alwaysActiveStartWithSystem"
  ) {
    return vscode.ConfigurationTarget.Global;
  }
  const inspected = config.inspect(key);
  if (inspected?.workspaceFolderValue !== undefined) {
    return vscode.ConfigurationTarget.WorkspaceFolder;
  }
  if (inspected?.workspaceValue !== undefined) {
    return vscode.ConfigurationTarget.Workspace;
  }
  return vscode.ConfigurationTarget.Global;
}

export async function pickDashboardCodexAppPath(
  settingsStore: Pick<ExtensionSettingsStore, "resolveLanguage">
): Promise<boolean> {
  const pickerCopy = getDashboardCopy(settingsStore.resolveLanguage());
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: true,
    canSelectMany: false,
    openLabel: pickerCopy.pickPath
  });

  if (!selected?.[0]) {
    return false;
  }

  const config = getCodexManagerConfiguration();
  const target = resolveConfigurationTarget(config, "codexAppPath");
  await config.update("codexAppPath", selected[0].fsPath, target);
  return true;
}

export async function pickDashboardCodexCliPath(
  settingsStore: Pick<ExtensionSettingsStore, "resolveLanguage">
): Promise<boolean> {
  const pickerCopy = getDashboardCopy(settingsStore.resolveLanguage());
  const selected = await vscode.window.showOpenDialog({
    canSelectFiles: true,
    canSelectFolders: false,
    canSelectMany: false,
    openLabel: pickerCopy.pickPath
  });
  if (!selected?.[0]) return false;

  const config = getCodexManagerConfiguration();
  const target = resolveConfigurationTarget(config, "codexCliPath");
  await config.update("codexCliPath", selected[0].fsPath, target);
  return true;
}
