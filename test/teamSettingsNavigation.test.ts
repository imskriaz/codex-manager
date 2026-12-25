import { describe, expect, it } from "vitest";
import { canShowTeamSettings, shouldPatchDashboardSettingOptimistically } from "../webview-src/dashboard/settingsOverlay";
import type { DashboardOfficeView, DashboardSettings } from "../src/domain/dashboard/types";
import { settingsGroup, isSettingsSectionEnabled, matchesSettingsSearch } from "../webview-src/dashboard/settingsNavigation";

const enabled = { webDashboardEnabled: true, teamWorkspaceEnabled: true } as DashboardSettings;
const admin = { id: "master", role: "unrestricted-admin" } as DashboardOfficeView;

describe("conditional Settings sections", () => {
  it('groups related module options into common sections while retaining the Modules tab', () => {
    expect(['dashboard','connections','sync'].map(settingsGroup)).toEqual(['connections','connections','connections']);
    expect(['usage','system-log','data'].map(settingsGroup)).toEqual(['data','data','data']);
    expect(settingsGroup('desktop')).toBe('sessions'); expect(settingsGroup('mcp')).toBe('users'); expect(settingsGroup('modules')).toBe('modules');
  });
  it.each([
    ["dashboard", "webDashboardEnabled"],
    ["sync", "encryptedSyncEnabled"],
    ["usage", "dailyTokenUsageEnabled"], ["system-log", "persistentLoggingEnabled"],
    ["connections", "webSocketServerEnabled"]
  ])("shows %s only when its module is enabled", (section, key) => {
    expect(isSettingsSectionEnabled(section, { ...enabled, [key]: true }, true)).toBe(true);
    expect(isSettingsSectionEnabled(section, { ...enabled, [key]: false }, true)).toBe(false);
  });
  it('keeps Workspace setup accessible when its modules are disabled', () => {
    expect(isSettingsSectionEnabled('sessions', {cliIntegrationEnabled:false} as DashboardSettings, false)).toBe(true);
  });
  it("searches option text with all words regardless of case or order", () => {
    expect(matchesSettingsSearch("Capacity retry delay seconds", "RETRY capacity")).toBe(true);
    expect(matchesSettingsSearch("Capacity retry delay seconds", "retry database")).toBe(false);
  });
  it("requires Team administration and the API module for proxy activity", () => {
    expect(isSettingsSectionEnabled("proxy", { ...enabled, apiAccessEnabled: true }, true)).toBe(true);
    expect(isSettingsSectionEnabled("proxy", { ...enabled, apiAccessEnabled: false }, true)).toBe(false);
    expect(isSettingsSectionEnabled("proxy", { ...enabled, apiAccessEnabled: true }, false)).toBe(false);
  });
  it.each(["connections", "users", "workspace", "mcp", "database", "logs", "proxy"])("hides %s when Web Dashboard is off even if its own module is on", section => {
    const settings = { ...enabled, apiAccessEnabled: true, webSocketServerEnabled: true };
    expect(isSettingsSectionEnabled(section, settings, true)).toBe(true);
    expect(isSettingsSectionEnabled(section, { ...settings, webDashboardEnabled: false }, true)).toBe(false);
  });
  it.each(["webDashboardEnabled", "teamWorkspaceEnabled", "apiAccessEnabled", "webSocketServerEnabled"] as const)("waits for the confirmed value of %s", key => {
    expect(shouldPatchDashboardSettingOptimistically(key)).toBe(false);
  });
  it("shows the same Team sections to the local VS Code user and browser administrators", () => {
    expect(canShowTeamSettings(enabled)).toBe(true);
    expect(canShowTeamSettings(enabled, admin, true)).toBe(true);
  });
  it.each(["webDashboardEnabled", "teamWorkspaceEnabled"] as const)("hides Team sections when %s is off", key => {
    expect(canShowTeamSettings({ ...enabled, [key]: false })).toBe(false);
    expect(canShowTeamSettings({ ...enabled, [key]: false }, admin, true)).toBe(false);
  });
  it("retains browser authorization and keeps host settings off remote system tabs", () => {
    expect(canShowTeamSettings(enabled, undefined, true)).toBe(false);
    expect(canShowTeamSettings(enabled, { ...admin, role: "user" }, true)).toBe(false);
    expect(canShowTeamSettings(enabled, admin, true, "other-system")).toBe(false);
    expect(canShowTeamSettings(enabled, undefined, false, "other-system")).toBe(false);
  });
});
