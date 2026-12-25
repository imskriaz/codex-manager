import type { DashboardSettings } from "../../src/domain/dashboard/types";

const teamModules = ["webDashboardEnabled", "teamWorkspaceEnabled"] as const;
const SETTINGS_MODULE_KEYS: Record<string, readonly (keyof DashboardSettings)[]> = {
  dashboard: ["webDashboardEnabled"],
  connections: ["webDashboardEnabled", "webSocketServerEnabled"],
  sync: ["encryptedSyncEnabled"],
  usage: ["dailyTokenUsageEnabled"],
  "system-log": ["persistentLoggingEnabled"],
  users: teamModules, workspace: teamModules, mcp: teamModules, database: teamModules, logs: teamModules,
  proxy: [...teamModules, "apiAccessEnabled"]
};

export function settingsGroup(section: string): string {
  if (['dashboard', 'connections', 'sync'].includes(section)) return 'connections';
  if (['sessions', 'desktop'].includes(section)) return 'sessions';
  if (['data', 'usage', 'system-log'].includes(section)) return 'data';
  if (['users', 'workspace', 'mcp', 'database', 'logs', 'proxy'].includes(section)) return 'users';
  return section;
}

export function isSettingsSectionEnabled(section: string, settings: DashboardSettings, canManageTeam: boolean): boolean {
  if (settingsGroup(section) === "users" && !canManageTeam) return false;
  return (SETTINGS_MODULE_KEYS[section] ?? []).every(key => settings[key] === true);
}

export function matchesSettingsSearch(text: string, query: string): boolean {
  const normalized = text.toLocaleLowerCase();
  return query.trim().toLocaleLowerCase().split(/\s+/).every(word => normalized.includes(word));
}
