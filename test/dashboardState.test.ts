import { beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from 'vscode';

const { needsTokenRefreshMock, refreshTokensMock } = vi.hoisted(() => ({
  needsTokenRefreshMock: vi.fn(),
  refreshTokensMock: vi.fn()
}));

vi.mock("../src/auth/oauth", () => ({
  needsTokenRefresh: needsTokenRefreshMock,
  refreshTokens: refreshTokensMock
}));
vi.mock("../src/utils/codexApp", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/utils/codexApp")>(),
  resolveCodexAppLaunchPath: vi.fn().mockResolvedValue(undefined)
}));

import {
  buildDashboardState,
  buildMetrics,
  resolveTerminalNotice,
  resolveDashboardQueuedSwitch,
  sortDashboardAccounts
} from "../src/application/dashboard/buildDashboardState";
import { formatPlanType, getDashboardCopy } from "../src/application/dashboard/copy";

vi.mock("../src/application/dashboard/antigravityAccount", () => ({ antigravityDashboardAccount: vi.fn().mockResolvedValue(undefined) }));

beforeEach(() => {
  needsTokenRefreshMock.mockReset();
  refreshTokensMock.mockReset();
});

describe("sortDashboardAccounts", () => {
  it("always puts the active Codex account first even when window state is stale", () => {
    const accounts = [
      { id: "active", isActive: true, createdAt: 3, email: "active@example.com" },
      { id: "current", isActive: false, createdAt: 2, email: "current@example.com" },
      { id: "other", isActive: false, createdAt: 1, email: "other@example.com" }
    ];

    const sorted = sortDashboardAccounts(accounts, "current");

    expect(sorted.map((account) => account.id)).toEqual(["active", "current", "other"]);
  });
});

describe("buildDashboardState token recovery", () => {
  it("builds peer accounts while a token refresh is still running", async () => {
    needsTokenRefreshMock.mockReturnValue(true);
    let finish!: (tokens: { idToken: string; accessToken: string; refreshToken: string }) => void;
    const pending = new Promise<{ idToken: string; accessToken: string; refreshToken: string }>(resolve => { finish = resolve; });
    const account = { id: "peer-slow-refresh", email: "peer@example.com", createdAt: 1, updatedAt: 1 };
    const repo = {
      getIndexHealthSummary: vi.fn().mockResolvedValue({ status: "healthy", availableBackups: 0 }),
      listAccounts: vi.fn().mockResolvedValue([account]),
      getTokens: vi.fn().mockResolvedValue({ idToken: "id", accessToken: "expired", refreshToken: "refresh" }),
      refreshAccountTokens: vi.fn().mockReturnValue(pending),
      getAccount: vi.fn().mockResolvedValue(account)
    };
    const settings = { resolveLanguage: () => "en", getDashboardSettings: () => ({ dashboardTheme: "dark" }) };
    vi.useFakeTimers();
    try {
      const snapshot = buildDashboardState(repo as never, settings as never, "logo", undefined, { waitForTokenRefresh: false });
      await vi.advanceTimersByTimeAsync(0);
      await expect(snapshot).resolves.toMatchObject({ accounts: [{ id: account.id, healthKind: "expiring" }] });
      expect(repo.refreshAccountTokens).toHaveBeenCalledOnce();
    } finally {
      finish({ idToken: "id-new", accessToken: "access-new", refreshToken: "refresh-new" });
      await vi.advanceTimersByTimeAsync(0);
      vi.useRealTimers();
    }
  });

  it("does not hold the first dashboard snapshot on a slow token refresh", async () => {
    needsTokenRefreshMock.mockReturnValue(true);
    let finish!: (value: { idToken: string; accessToken: string; refreshToken: string }) => void;
    refreshTokensMock.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const account = { id: "slow-refresh", email: "slow@example.com", createdAt: 1, updatedAt: 1 };
    const repo = {
      getIndexHealthSummary: vi.fn().mockResolvedValue({ status: "healthy", availableBackups: 0 }),
      listAccounts: vi.fn().mockResolvedValue([account]),
      getTokens: vi.fn().mockResolvedValue({ idToken: "id", accessToken: "expired", refreshToken: "refresh" }),
      refreshAccountTokens: vi.fn(async (id: string) => { const tokens = await refreshTokensMock(); await repo.updateTokens(id, tokens); return tokens; }),
      getAccount: vi.fn(async () => await repo.updateTokens.mock.results.at(-1)?.value ?? account),
      updateTokens: vi.fn().mockResolvedValue(account)
    };
    const settingsStore = {
      resolveLanguage: () => "en",
      getDashboardSettings: () => ({ dashboardTheme: "dark", displayLanguage: "en" })
    };

    const snapshot = buildDashboardState(repo as never, settingsStore as never, "logo");
    await expect(snapshot).resolves.toMatchObject({ accounts: [{ id: "slow-refresh", healthKind: "expiring" }] });
    expect((await buildDashboardState(repo as never, settingsStore as never, "logo")).accounts[0]?.healthKind).toBe("expiring");
    expect(refreshTokensMock).toHaveBeenCalledOnce();

    finish({ idToken: "id-2", accessToken: "access-2", refreshToken: "refresh-2" });
    await vi.waitFor(() => expect(repo.updateTokens).toHaveBeenCalledOnce());
  });

  it("reports stalled required storage without returning an empty account list", async () => {
    vi.useFakeTimers();
    const repo = { getIndexHealthSummary: vi.fn().mockResolvedValue({ status: "healthy" }), listAccounts: vi.fn().mockReturnValue(new Promise(() => undefined)) };
    const settings = { resolveLanguage: () => "en", getDashboardSettings: () => ({ dashboardTheme: "dark" }) };
    try {
      const work = expect(buildDashboardState(repo as never, settings as never, "logo")).rejects.toThrow("Saved accounts were preserved");
      await vi.advanceTimersByTimeAsync(4_000);
      await work;
    } finally { vi.useRealTimers(); }
  });

  it("renders available accounts while a credential read is stalled, then recovers", async () => {
    vi.useFakeTimers();
    const account = { id: "slow-credentials", email: "slow@example.com", createdAt: 1, updatedAt: 1 };
    const getTokens = vi.fn().mockReturnValueOnce(new Promise(() => undefined)).mockResolvedValue({ accessToken: "valid", idToken: "id" });
    const repo = { getIndexHealthSummary: vi.fn().mockResolvedValue({ status: "healthy", availableBackups: 0 }), listAccounts: vi.fn().mockResolvedValue([account]), getTokens };
    const settings = { resolveLanguage: () => "en", getDashboardSettings: () => ({ dashboardTheme: "dark", displayLanguage: "en" }) };
    try {
      const work = buildDashboardState(repo as never, settings as never, "logo");
      await vi.advanceTimersByTimeAsync(500);
      expect((await work).accounts[0]).toMatchObject({ id: "slow-credentials", healthKind: "expiring", healthMessage: expect.stringContaining("still loading") });
      expect((await buildDashboardState(repo as never, settings as never, "logo")).accounts[0]?.healthKind).toBe("healthy");
    } finally { vi.useRealTimers(); }
  });

  it("isolates a credential read failure and recovers that account on the next snapshot", async () => {
    const accounts = ["storage-unavailable", "storage-healthy"].map((id) => ({ id, email: `${id}@example.com`, createdAt: 1, updatedAt: 1 }));
    const tokens = { idToken: "id", accessToken: "valid", refreshToken: "refresh" };
    const getTokens = vi.fn().mockRejectedValueOnce(new Error("Secret Storage unavailable")).mockResolvedValue(tokens);
    const repo = { getIndexHealthSummary: vi.fn().mockResolvedValue({ status: "healthy", availableBackups: 0 }), listAccounts: vi.fn().mockResolvedValue(accounts), getTokens };
    const settings = { resolveLanguage: () => "en", getDashboardSettings: () => ({ dashboardTheme: "dark", displayLanguage: "en" }) };
    const failed = await buildDashboardState(repo as never, settings as never, "logo");
    expect(failed.accounts).toHaveLength(2);
    expect(failed.accounts.find((account) => account.id === "storage-unavailable")).toMatchObject({ healthKind: "refresh_failed", healthMessage: expect.stringContaining("Secret Storage unavailable") });
    expect(failed.accounts.find((account) => account.id === "storage-healthy")?.healthKind).toBe("healthy");
    const recovered = await buildDashboardState(repo as never, settings as never, "logo");
    expect(recovered.accounts.every((account) => account.healthKind === "healthy")).toBe(true);
  });
  it("clears a stale refresh failure after another path restores a valid access token", async () => {
    needsTokenRefreshMock.mockImplementation((tokens: { accessToken: string }) => tokens.accessToken === "expired");
    refreshTokensMock.mockRejectedValue(new Error("temporary provider outage"));

    const account = {
      id: "recovered-after-failure",
      email: "recovered@example.com",
      isActive: false,
      createdAt: 1,
      updatedAt: 1
    };
    const repo = {
      getIndexHealthSummary: vi.fn().mockResolvedValue({ status: "healthy", availableBackups: 0 }),
      listAccounts: vi.fn().mockResolvedValue([account]),
      getTokens: vi
        .fn()
        .mockResolvedValueOnce({ idToken: "id", accessToken: "expired", refreshToken: "refresh" })
        .mockResolvedValueOnce({ idToken: "id", accessToken: "valid", refreshToken: "refresh" }),
      refreshAccountTokens: vi.fn(async (id: string) => { const tokens = await refreshTokensMock(); await repo.updateTokens(id, tokens); return tokens; }),
      getAccount: vi.fn(async () => await repo.updateTokens.mock.results.at(-1)?.value ?? account),
      updateTokens: vi.fn()
    };
    const settingsStore = {
      resolveLanguage: () => "en",
      getDashboardSettings: () => ({ dashboardTheme: "dark", displayLanguage: "en" })
    };

    const failed = await buildDashboardState(repo as never, settingsStore as never, "logo");
    const recovered = await buildDashboardState(repo as never, settingsStore as never, "logo");

    expect(failed.accounts[0]?.healthKind).toBe("refresh_failed");
    expect(recovered.accounts[0]?.healthKind).toBe("healthy");
    expect(refreshTokensMock).toHaveBeenCalledTimes(1);
  });

  it("retries a failed dashboard refresh after the cooldown instead of leaving the account expired", async () => {
    vi.useFakeTimers();
    try {
      needsTokenRefreshMock.mockImplementation((tokens: { accessToken: string }) => tokens.accessToken === "access-1");
      refreshTokensMock.mockRejectedValueOnce(new Error("temporary provider outage")).mockResolvedValueOnce({
        idToken: "id-2",
        accessToken: "access-2",
        refreshToken: "refresh"
      });

      const account = {
        id: "retry-expired-account",
        email: "retry@example.com",
        isActive: false,
        createdAt: 1,
        updatedAt: 1
      };
      const repo = {
        getIndexHealthSummary: vi.fn().mockResolvedValue({ status: "healthy", availableBackups: 0 }),
        listAccounts: vi.fn().mockResolvedValue([account]),
        getTokens: vi.fn().mockResolvedValue({ idToken: "id", accessToken: "access-1", refreshToken: "refresh" }),
        refreshAccountTokens: vi.fn(async (id: string) => { const tokens = await refreshTokensMock(); await repo.updateTokens(id, tokens); return tokens; }),
      getAccount: vi.fn(async () => await repo.updateTokens.mock.results.at(-1)?.value ?? account),
      updateTokens: vi.fn().mockResolvedValue(account)
      };
      const settingsStore = {
        resolveLanguage: () => "en",
        getDashboardSettings: () => ({ dashboardTheme: "dark", displayLanguage: "en" })
      };

      const failed = await buildDashboardState(repo as never, settingsStore as never, "logo");
      expect(failed.accounts[0]?.healthKind).toBe("refresh_failed");

      await vi.advanceTimersByTimeAsync(60_001);
      const recovered = await buildDashboardState(repo as never, settingsStore as never, "logo");

      expect(refreshTokensMock).toHaveBeenCalledTimes(2);
      expect(recovered.accounts[0]?.healthKind).toBe("healthy");
    } finally {
      vi.useRealTimers();
    }
  });

  it("tries one refresh for an expired access token before rendering reauthorization", async () => {
    needsTokenRefreshMock.mockImplementation((tokens: { accessToken: string }) => tokens.accessToken === "access-1");
    refreshTokensMock.mockResolvedValue({
      idToken: "id-2",
      accessToken: "access-2",
      refreshToken: "refresh-2"
    });

    const account = {
      id: "expired-account",
      email: "expired@example.com",
      isActive: false,
      createdAt: 1,
      updatedAt: 1,
      quotaError: { code: "auth", message: "token expired" }
    };
    const repo = {
      getIndexHealthSummary: vi.fn().mockResolvedValue({ status: "healthy", availableBackups: 0 }),
      listAccounts: vi.fn().mockResolvedValue([account]),
      getTokens: vi.fn().mockResolvedValueOnce({
        idToken: "id-1",
        accessToken: "access-1",
        refreshToken: "refresh-1"
      }).mockResolvedValue({
        idToken: "id-2",
        accessToken: "access-2",
        refreshToken: "refresh-2"
      }),
      refreshAccountTokens: vi.fn(async (id: string) => { const tokens = await refreshTokensMock(); await repo.updateTokens(id, tokens); return tokens; }),
      getAccount: vi.fn(async () => await repo.updateTokens.mock.results.at(-1)?.value ?? account),
      updateTokens: vi.fn().mockResolvedValue({ ...account, quotaError: undefined })
    };
    const settingsStore = {
      resolveLanguage: () => "en",
      getDashboardSettings: () => ({ dashboardTheme: "dark", displayLanguage: "en" })
    };

    const first = await buildDashboardState(repo as never, settingsStore as never, "logo");
    const second = await buildDashboardState(repo as never, settingsStore as never, "logo");

    expect(refreshTokensMock).toHaveBeenCalledTimes(1);
    expect(repo.updateTokens).toHaveBeenCalledTimes(1);
    expect(first.accounts[0]?.healthKind).toBe("healthy");
    expect(second.accounts[0]?.healthKind).toBe("healthy");
  });
});

describe("resolveDashboardQueuedSwitch", () => {
  it("ignores a queue without a known previous window account", () => {
    expect(
      resolveDashboardQueuedSwitch(
        [{ id: "selected" }],
        { toAccountId: "selected", queuedAt: 1 }
      )
    ).toBeUndefined();
  });

  it("keeps a queue only when both the previous and selected accounts exist", () => {
    const queuedSwitch = { fromAccountId: "previous", toAccountId: "selected", queuedAt: 1 };

    expect(resolveDashboardQueuedSwitch([{ id: "previous" }, { id: "selected" }], queuedSwitch)).toBe(
      queuedSwitch
    );
    expect(resolveDashboardQueuedSwitch([{ id: "selected" }], queuedSwitch)).toBeUndefined();
  });
});

describe("resolveTerminalNotice", () => {
  it('keeps standalone automatic switches quiet while retaining explicit failures', () => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    try {
      const notice = { level: 'warning' as const, message: 'Automatically switched.', createdAt: 1 };
      expect(resolveTerminalNotice(notice, undefined, getDashboardCopy('en'))).toBeUndefined();
      expect(resolveTerminalNotice({ ...notice, level: 'error' }, undefined, getDashboardCopy('en'))?.message).toBe(notice.message);
    } finally { Reflect.deleteProperty(vscode.env, 'appHost'); }
  });
  it("explains how to recover a chat after an automatic reload", () => {
    const notice = resolveTerminalNotice(
      {
        level: "info",
        message: "Switched to next@example.com and reloaded.",
        createdAt: 123,
        accountId: "next",
        switchResult: "switched-and-reloaded"
      },
      {
        id: "next",
        email: "next@example.com",
        isActive: true,
        createdAt: 1,
        updatedAt: 1
      } as never,
      getDashboardCopy("en")
    );

    expect(notice?.message).toMatch(/resume it from Sessions/i);
  });
});

describe("formatPlanType", () => {
  it("normalizes raw ChatGPT plan identifiers", () => {
    expect(formatPlanType("chatgptteamplan", "zh")).toBe("Team");
    expect(formatPlanType("chatgptplusplan", "zh")).toBe("Plus");
  });
});

describe("buildMetrics", () => {
  it.each([
    { weeklyPercentage: 0, weeklyWindowPresent: true, weeklyWindowMinutes: 10080, weeklyResetTime: 200, expected: 200 },
    { weeklyPercentage: 0, weeklyWindowPresent: true, weeklyWindowMinutes: 43200, weeklyResetTime: 200, expected: 200 },
    { weeklyPercentage: 0, weeklyWindowPresent: true, weeklyWindowMinutes: 10080, weeklyResetTime: undefined, expected: undefined },
    { weeklyPercentage: 1, weeklyWindowPresent: true, weeklyWindowMinutes: 10080, weeklyResetTime: 200, expected: 100 },
    { weeklyPercentage: 0, weeklyWindowPresent: false, weeklyWindowMinutes: 10080, weeklyResetTime: 200, expected: 100 }
  ])("uses the main quota reset for 5h only when that window is exhausted: %j", ({ expected, ...longWindow }) => {
    const account = {
      id: "plus-account",
      email: "plus@example.com",
      isActive: true,
      planType: "plus",
      createdAt: 1,
      updatedAt: 1,
      quotaSummary: {
        hourlyPercentage: 0,
        hourlyWindowPresent: true,
        hourlyWindowMinutes: 300,
        hourlyResetTime: 100,
        ...longWindow
      }
    };

    const metrics = buildMetrics(account, getDashboardCopy("en"), "en");

    expect(metrics.find(metric => metric.key === "hourly")?.resetAt).toBe(expected);
    expect(metrics.find(metric => metric.key === "weekly")?.resetAt).toBe(longWindow.weeklyResetTime);
    expect(account.quotaSummary.hourlyResetTime).toBe(100);
  });

  it("labels a Free 30-day quota as monthly", () => {
    const metrics = buildMetrics(
      {
        id: "free-account",
        email: "free@example.com",
        isActive: true,
        planType: "chatgptfreeplan",
        createdAt: 1,
        updatedAt: 1,
        quotaSummary: {
          hourlyPercentage: 0,
          weeklyPercentage: 1,
          weeklyWindowMinutes: 43_200,
          weeklyWindowPresent: true
        }
      },
      getDashboardCopy("zh"),
      "zh"
    );

    expect(metrics).toHaveLength(1);
    expect(metrics[0]?.label).toBe("每月");
  });

  it("does not pass provider reserve quota into the dashboard UI", () => {
    const metrics = buildMetrics(
      {
        id: "plus-account",
        email: "plus@example.com",
        isActive: true,
        planType: "plus",
        createdAt: 1,
        updatedAt: 1,
        quotaSummary: {
          weeklyPercentage: 80,
          weeklyWindowPresent: true,
          additionalRateLimits: [
            {
              limitName: "gpt-reserve",
              weeklyPercentage: 100,
              weeklyWindowPresent: true
            },
            {
              limitName: "Spark",
              weeklyPercentage: 60,
              weeklyWindowPresent: true
            }
          ]
        }
      },
      getDashboardCopy("en"),
      "en"
    );

    expect(metrics.map((metric) => metric.label)).toEqual(["5h", "Weekly", "Spark Weekly"]);
  });
});
