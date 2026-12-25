import { describe, expect, it } from "vitest";
import { buildDashboardStateSignature } from "../src/presentation/dashboard/signature";
import type { DashboardState } from "../src/domain/dashboard/types";

it.each(["webDashboardEnabled", "teamWorkspaceEnabled"] as const)("publishes a change to %s", key => {
  const state = createState();
  const before = buildDashboardStateSignature(state);
  state.settings[key] = true;
  expect(buildDashboardStateSignature(state)).not.toBe(before);
});

it('publishes workspace file limit changes to connected dashboards', () => {
  const state = createState(), original = buildDashboardStateSignature(state);
  state.settings.workspaceTextFileLimitMb = 16;
  expect(buildDashboardStateSignature(state)).not.toBe(original);
  const fileLimit = buildDashboardStateSignature(state);
  state.settings.standaloneCapacityRetryDelaySeconds = 10;
  expect(buildDashboardStateSignature(state)).not.toBe(fileLimit);
});

it('publishes tag-only and favorite-only changes, including removals', () => {
  const state = createState(), original = buildDashboardStateSignature(state);
  state.accounts[0]!.addedAt = 100;
  expect(buildDashboardStateSignature(state)).not.toBe(original);
  state.accounts[0]!.addedAt = undefined;
  state.accounts[0]!.tags = ['Work'];
  expect(buildDashboardStateSignature(state)).not.toBe(original);
  state.accounts[0]!.tags = [];
  expect(buildDashboardStateSignature(state)).toBe(original);
  state.accounts[0]!.queuePriority = true;
  expect(buildDashboardStateSignature(state)).not.toBe(original);
  state.accounts[0]!.queuePriority = false;
  expect(buildDashboardStateSignature(state)).toBe(original);
});

it("refreshes both dashboards when peer presence or remote accounts change", () => {
  const state = createState();
  const peers = [{ id: "other", name: "Other system", connected: true, sessionCount: 1 }];
  const connected = { ...state, connectedPeers: peers, peerAccounts: { other: state.accounts } };
  expect(buildDashboardStateSignature(connected)).not.toBe(buildDashboardStateSignature(state));
  expect(buildDashboardStateSignature({ ...connected, connectedPeers: [{ ...peers[0]!, connected: false }] })).not.toBe(buildDashboardStateSignature(connected));
  expect(buildDashboardStateSignature({ ...connected, peerAccounts: { other: [] } })).not.toBe(buildDashboardStateSignature(connected));
});

function createState(overrides?: {
  resetCreditsAvailable?: number;
  resetCreditsNextExpiresAt?: number;
  totalUsageMs?: number;
  runningDeviceName?: string;
  encryptedSyncNeedsSettingsSync?: boolean;
  privacyMode?: boolean;
}): DashboardState {
  return {
    lang: "zh",
    panelTitle: "title",
    brandSub: "sub",
    logoUri: "logo",
    encryptedSyncNeedsSettingsSync: overrides?.encryptedSyncNeedsSettingsSync,
    settings: {
      dashboardTheme: "dark",
      privacyMode: overrides?.privacyMode,
      displayLanguage: "zh",
      autoRefreshMinutes: 0,
      autoRefreshCurrentMinutes: 0,
      autoSwitchEnabled: false,
      hourlyQuotaControlEnabled: false,
      autoSwitchReloadWindowEnabled: false,
      autoSwitchHourlyThreshold: 20,
      autoSwitchWeeklyThreshold: 20,
      autoSwitchLockMinutes: 0,
      quotaWarningEnabled: false,
      quotaWarningThreshold: 20,
      quotaWarningWeeklyThreshold: 20,
      quotaGreenThreshold: 60,
      quotaYellowThreshold: 20,
      codexAppRestartEnabled: false,
      codexAppRestartMode: "manual",
      codexAppPath: "",
      resolvedCodexAppPath: ""
    },
    copy: {} as DashboardState["copy"],
    tokenAutomation: {
      enabled: true
    },
    indexHealth: {
      status: "healthy",
      availableBackups: 0
    },
    accounts: [
      {
        id: "account-1",
        email: "dev@example.com",
        displayName: "dev@example.com",
        tags: [],
        planTypeLabel: "Plus",
        isActive: true,
        showInStatusBar: false,
        healthKind: "healthy",
        dismissedHealth: false,
        metrics: [],
        resetCreditsAvailable: overrides?.resetCreditsAvailable,
        resetCreditsNextExpiresAt: overrides?.resetCreditsNextExpiresAt,
        totalUsageMs: overrides?.totalUsageMs,
        runningDeviceName: overrides?.runningDeviceName
      } as DashboardState["accounts"][number]
    ]
  };
}

describe("buildDashboardStateSignature", () => {
  it.each(["apiAccessEnabled"] as const)("publishes %s changes to other open clients", key => {
    const state = createState();
    const before = buildDashboardStateSignature(state);
    state.settings[key] = key === "apiAccessEnabled";
    expect(buildDashboardStateSignature(state)).not.toBe(before);
    state.settings[key] = key !== "apiAccessEnabled";
    expect(buildDashboardStateSignature(state)).toBe(before);
  });
  it("publishes changes to the automatic token history gap", () => {
    const state = createState();
    const before = buildDashboardStateSignature(state);
    state.settings.dailyTokenUsageIntervalMinutes = 1440;
    expect(buildDashboardStateSignature(state)).not.toBe(before);
  });

  it("publishes queue fairness and pending reset changes", () => {
    const state = createState();
    const initial = buildDashboardStateSignature(state);
    state.accounts[0].lastSelectedAt = 123;
    const selected = buildDashboardStateSignature(state);
    expect(selected).not.toBe(initial);
    state.accounts[0].hasPendingResetCreditAttempt = true;
    expect(buildDashboardStateSignature(state)).not.toBe(selected);
  });
  it("changes when shared privacy mode changes", () => {
    const before = buildDashboardStateSignature(createState({ privacyMode: false }));
    const after = buildDashboardStateSignature(createState({ privacyMode: true }));

    expect(after).not.toBe(before);
  });

  it("changes when reset credits expiry changes", () => {
    const before = buildDashboardStateSignature(createState({ resetCreditsAvailable: 1 }));
    const after = buildDashboardStateSignature(
      createState({ resetCreditsAvailable: 1, resetCreditsNextExpiresAt: 1_800_000_000 })
    );

    expect(after).not.toBe(before);
  });

  it("changes when account usage duration changes", () => {
    const before = buildDashboardStateSignature(createState({ totalUsageMs: 60_000 }));
    const after = buildDashboardStateSignature(createState({ totalUsageMs: 120_000 }));

    expect(after).not.toBe(before);
  });

  it("changes when a synced PC starts running the account", () => {
    const before = buildDashboardStateSignature(createState());
    const after = buildDashboardStateSignature(createState({ runningDeviceName: "Office PC" }));

    expect(after).not.toBe(before);
  });

  it("changes when VS Code Settings Sync becomes inactive", () => {
    const before = buildDashboardStateSignature(createState());
    const after = buildDashboardStateSignature(createState({ encryptedSyncNeedsSettingsSync: true }));

    expect(after).not.toBe(before);
  });
});
