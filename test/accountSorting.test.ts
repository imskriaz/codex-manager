import { describe, expect, it } from "vitest";
import {
  compareDashboardAutoQueueAccounts,
  compareDashboardQuotaBalance,
  compareDashboardDateAdded,
  compareDashboardLastUsed,
  dashboardLastUsedAt,
  filterAccounts,
  hasDashboardQuotaRemaining,
  hasDashboardAutoQueueCapability,
  isDashboardAccountOutOfQuota,
  sortWithQueuedAccount
} from "../webview-src/dashboard/accountSorting";
import { sortDashboardAutoQueueAccounts } from "../webview-src/dashboard/accountSorting";
import { createAutoQueuePolicy } from "../src/domain/autoQueuePolicy";

describe("Auto queue reset forecast", () => {
  const now = 2_000_000_000_000;
  const policy = createAutoQueuePolicy({ autoSwitchEnabled: true }, now);
  const account = (id: string, minutes: number, weekly = 50, overrides = {}) => ({
    id, email: `${id}@example.com`, enabled: true, lastQuotaAt: now - 1_000,
    metrics: [{ key: "hourly", visible: true, percentage: 0, resetAt: now / 1_000 + minutes * 60 },
      { key: "weekly", visible: true, percentage: weekly, resetAt: now / 1_000 + 3 * 86400 }], ...overrides
  }) as any;

  it("orders the screenshot's exhausted accounts by recovery", () => {
    const accounts = [account("68m", 68), account("84m", 84), account("106m", 106), account("24m", 24), account("3d", 30, 0)];
    expect(sortDashboardAutoQueueAccounts(accounts, policy).map(row => row.id)).toEqual(["24m", "68m", "84m", "106m", "3d"]);
    expect(accounts.every(row => !hasDashboardAutoQueueCapability(row, policy))).toBe(true);
  });

  it("orders verified usable accounts first and keeps current accounts pinned", () => {
    const ready = account("ready", 60, 50, { metrics: [{ key: "hourly", visible: true, percentage: 70, resetAt: now / 1_000 + 3600 }] });
    const current = account("current", 20, 0, { isActive: true });
    const accounts = [account("blocked", 1), ready, current];
    expect(sortDashboardAutoQueueAccounts(accounts, policy).map(row => row.id)).toEqual(["current", "ready", "blocked"]);
  });
});

describe("sortWithQueuedAccount", () => {
  it('sorts last used newest first with legacy sessions, missing dates, and stable ties', () => {
    const account = (email: string, lastSelectedAt?: number, sessionStartedAt?: number) => ({
      email, lastSelectedAt, sessionStartedAt, isActive: false, switchQueued: false,
      metrics: [{ key: 'weekly', visible: true, percentage: 50 }]
    }) as any;
    const accounts = [account('unknown'), account('old', 10), account('b', 20), account('a', 20), account('legacy', undefined, 15), account('invalid', NaN)];
    expect(sortWithQueuedAccount(accounts, compareDashboardLastUsed).map(item => item.email)).toEqual(['a', 'b', 'legacy', 'old', 'invalid', 'unknown']);
    expect(accounts[0].email).toBe('unknown');
    expect(dashboardLastUsedAt(account('selected', 10, 20))).toBe(10);
    for (const timestamp of [undefined, NaN, Infinity, -1, 0, 9e15]) {
      expect(dashboardLastUsedAt(account('invalid', timestamp))).toBeUndefined();
      expect(dashboardLastUsedAt(account('fallback', timestamp, 15))).toBe(15);
    }
    accounts[1].isActive = true;
    accounts[2].switchQueued = true;
    expect(sortWithQueuedAccount(accounts, compareDashboardLastUsed).slice(0, 2).map(item => item.email)).toEqual(['old', 'b']);
  });
  it('sorts by numeric date added newest first, keeps missing dates last, and breaks ties consistently', () => {
    const account = (email: string, addedAt?: number) => ({ email, addedAt }) as any;
    const accounts = [account('unknown'), account('old', 10), account('b', 20), account('a', 20), account('invalid', NaN)];
    expect([...accounts].sort(compareDashboardDateAdded).map(item => item.email)).toEqual(['a', 'b', 'old', 'invalid', 'unknown']);
    expect(accounts[0].email).toBe('unknown');
  });
  it.each([true, false])("keeps current accounts first and remote claims before exhausted quota with grouping %s", (groupQuota) => {
    const account = (id: string, overrides: Record<string, unknown> = {}) => ({
      id, email: `${id}@example.com`, isActive: false, switchQueued: false,
      metrics: [{ key: "weekly", visible: true, percentage: 50 }], ...overrides
    }) as any;
    const remote = { runningDeviceName: "Other PC", runningOnThisDevice: false };
    const accounts = [
      account("remote-z", { ...remote, runningDeviceOnline: true, queuePriority: true }),
      account("remote-active", { ...remote, isActive: true }),
      account("remote-queued", { ...remote, switchQueued: true }),
      account("remote-a", remote),
      account("missing", { metrics: [] }),
      account("exhausted", { metrics: [{ key: "weekly", visible: true, percentage: 0 }] }),
      account("stale", { lastQuotaAt: 1 }),
      account("local", { ...remote, runningOnThisDevice: true }),
      account("offline", { ...remote, runningDeviceOnline: false }),
      account("unnamed", { runningOnThisDevice: false, runningDeviceOnline: true }),
      account("queued", { switchQueued: true }),
      account("active", { isActive: true })
    ];
    const originalIds = accounts.map((item) => item.id);
    for (const direction of [1, -1]) {
      const sorted = sortWithQueuedAccount(accounts, (left, right) => direction * left.id.localeCompare(right.id), groupQuota);
      expect(sorted[0]?.id).toBe("active");
      const position = (id: string) => sorted.findIndex(item => item.id === id);
      for (const claim of ['remote-z', 'remote-queued', 'remote-a']) {
        for (const available of ['stale', 'local', 'offline', 'unnamed', 'queued']) expect(position(available)).toBeLessThan(position(claim));
        expect(position(claim)).toBeLessThan(position('exhausted'));
      }
      expect(sorted).toHaveLength(accounts.length);
      expect(new Set(sorted.map((item) => item.id)).size).toBe(accounts.length);
    }
    expect(accounts.map((item) => item.id)).toEqual(originalIds);
    accounts[0].runningDeviceOnline = false;
    const offlineOrder = sortWithQueuedAccount(accounts, () => 0, groupQuota).map(item => item.id);
    expect(offlineOrder.indexOf('remote-z')).toBeLessThan(offlineOrder.indexOf('remote-a'));
    accounts[0].runningDeviceOnline = true;
    const onlineOrder = sortWithQueuedAccount(accounts, () => 0, groupQuota).map(item => item.id);
    expect(onlineOrder.indexOf('remote-z')).toBeGreaterThan(onlineOrder.indexOf('stale'));
  });

  it("always keeps the current account first when its quota is exhausted", () => {
    const account = (id: string, percentage: number, isActive = false) =>
      ({
        id,
        email: `${id}@example.com`,
        healthKind: "healthy",
        isActive,
        switchQueued: false,
        metrics: [{ key: "weekly", visible: true, percentage }]
      }) as any;
    const accounts = [account("available", 80), account("current", 0, true), account("other", 40)];

    const sorted = sortWithQueuedAccount(accounts, (left, right) => left.id.localeCompare(right.id));

    expect(sorted.map((item) => item.id)).toEqual(["current", "available", "other"]);
    expect(accounts.map((item) => item.id)).toEqual(["available", "current", "other"]);
  });

  it("keeps the current account first, then available accounts, claims, and no-quota accounts", () => {
    const account = (id: string, percentage: number, overrides: Record<string, unknown> = {}) => ({
      id, email: `${id}@example.com`, isActive: false, switchQueued: false,
      metrics: [{ key: "weekly", visible: true, percentage }], ...overrides
    }) as any;
    const claimed = { runningDeviceName: "Other PC", runningOnThisDevice: false, runningDeviceOnline: true };
    const accounts = [
      account("no-quota", 0), account("claimed", 80, claimed), account("available", 80),
      account("current", 0, { ...claimed, isActive: true })
    ];

    expect(sortWithQueuedAccount(accounts, (left, right) => right.id.localeCompare(left.id), false).map(item => item.id))
      .toEqual(["current", "available", "claimed", "no-quota"]);
  });

  it("keeps a queued switch immediately after the active account", () => {
    const accounts = [
      { id: "healthy", isActive: false, switchQueued: false },
      { id: "queued", isActive: false, switchQueued: true },
      { id: "active", isActive: true, switchQueued: false }
    ] as any;

    const sorted = sortWithQueuedAccount(accounts, (left, right) => left.id.localeCompare(right.id));

    expect(sorted.map((account) => account.id)).toEqual(["active", "queued", "healthy"]);
  });

  it("keeps exhausted accounts in a trailing group while preserving each group's sort order", () => {
    const account = (id: string, percentage: number, overrides: Record<string, unknown> = {}) =>
      ({
        id,
        email: `${id}@example.com`,
        healthKind: "healthy",
        isActive: false,
        switchQueued: false,
        metrics: [{ key: "weekly", visible: true, percentage }],
        ...overrides
      }) as any;
    const accounts = [
      account("out-z", 0),
      account("in-z", 20),
      account("out-a", 0, { isActive: true }),
      account("in-a", 80)
    ];

    const sorted = sortWithQueuedAccount(accounts, (left, right) => left.id.localeCompare(right.id));
    const descending = sortWithQueuedAccount(accounts, (left, right) => right.id.localeCompare(left.id));

    expect(sorted.map((item) => item.id)).toEqual(["out-a", "in-a", "in-z", "out-z"]);
    expect(descending.map((item) => item.id)).toEqual(["out-a", "in-z", "in-a", "out-z"]);
    expect(accounts.map((item) => item.id)).toEqual(["out-z", "in-z", "out-a", "in-a"]);
  });

  it("places a missing main quota after accounts with a known zero weekly quota", () => {
    const account = (id: string, metrics: Array<Record<string, unknown>>) =>
      ({ id, email: `${id}@example.com`, healthKind: "healthy", isActive: false, switchQueued: false, metrics }) as any;
    const missing = account("missing", [{ key: "hourly", period: "hourly", visible: true, percentage: 100 }]);
    const exhausted = account("exhausted", [{ key: "weekly", period: "weekly", visible: true, percentage: 0 }]);
    const available = account("available", [{ key: "weekly", period: "weekly", visible: true, percentage: 50 }]);

    expect(sortWithQueuedAccount([missing, exhausted, available], () => 0).map((item) => item.id)).toEqual([
      "available", "exhausted", "missing"
    ]);
  });
});

describe("compareDashboardQuotaBalance", () => {
  it("treats 5-hour quota as zero when the main weekly quota is zero", () => {
    const account = (id: string, hourly: number) =>
      ({
        id,
        email: `${id}@example.com`,
        metrics: [
          { key: "hourly", period: "hourly", visible: true, percentage: hourly },
          { key: "weekly", period: "weekly", visible: true, percentage: 0 }
        ]
      }) as any;

    expect(compareDashboardQuotaBalance(account("a", 10), account("b", 100), "hourly")).toBeLessThan(0);
    expect(compareDashboardQuotaBalance(account("b", 100), account("a", 10), "hourly")).toBeGreaterThan(0);
  });
});

describe("isDashboardAccountOutOfQuota", () => {
  it("recognizes an exhausted visible metric or explicit quota health state", () => {
    const withPercentage = (percentage: number) =>
      ({ healthKind: "healthy", metrics: [{ key: "weekly", visible: true, percentage }] }) as any;

    expect(isDashboardAccountOutOfQuota(withPercentage(1))).toBe(false);
    expect(isDashboardAccountOutOfQuota(withPercentage(0))).toBe(true);
    expect(isDashboardAccountOutOfQuota({ healthKind: "quota", metrics: [] } as any)).toBe(true);
    expect(
      isDashboardAccountOutOfQuota({ healthKind: "healthy", metrics: [{ visible: false, percentage: 0 }] } as any)
    ).toBe(false);
  });
});

describe("compareDashboardAutoQueueAccounts", () => {
  it("ignores 5-hour quota and reset priority when the main weekly quota is zero", () => {
    const now = Date.now() / 1_000;
    const account = (hourly: number, resetAt: number) =>
      ({
        creditsBalance: 0,
        creditsUnlimited: false,
        metrics: [
          { key: "hourly", period: "hourly", visible: true, percentage: hourly, resetAt },
          { key: "weekly", period: "weekly", visible: true, percentage: 0 }
        ]
      }) as any;

    expect(compareDashboardAutoQueueAccounts(account(100, now + 10 * 60), account(10, now + 60 * 60))).toBe(0);
  });

  it("uses the main quota rather than a weekly code-review metric for monthly plans", () => {
    const account = (hourly: number) =>
      ({
        creditsBalance: 0,
        creditsUnlimited: false,
        metrics: [
          { key: "hourly", period: "hourly", visible: true, percentage: hourly },
          { key: "review", period: "weekly", visible: true, percentage: 100 },
          { key: "weekly", period: "monthly", visible: true, percentage: 0 }
        ]
      }) as any;

    expect(compareDashboardAutoQueueAccounts(account(100), account(10))).toBe(0);
  });

  it("does not substitute an additional hourly limit for a missing main 5-hour metric", () => {
    const account = (additionalHourly: number) =>
      ({
        creditsBalance: 0,
        creditsUnlimited: false,
        metrics: [
          { key: "additional-0-hourly", period: "hourly", visible: true, percentage: additionalHourly },
          { key: "weekly", period: "weekly", visible: true, percentage: 0 }
        ]
      }) as any;

    expect(compareDashboardAutoQueueAccounts(account(100), account(10))).toBe(0);
  });
  it("ignores exhausted quota until a refresh reports quota after reset", () => {
    const now = Date.now() / 1_000;
    const base = {
      isActive: false,
      switchQueued: false,
      creditsUnlimited: false,
      creditsBalance: 0,
      subscriptionExpiresAt: Date.now() + 7 * 86_400_000,
      lastQuotaAt: Date.now()
    };
    const exhausted = {
      ...base,
      id: "exhausted",
      metrics: [
        { key: "hourly", period: "hourly", percentage: 0, resetAt: now + 6 * 60, visible: true },
        { key: "weekly", period: "weekly", percentage: 53, resetAt: now + 6 * 86_400, visible: true }
      ]
    } as any;
    const full = {
      ...base,
      id: "full",
      metrics: [
        { key: "hourly", period: "hourly", percentage: 100, resetAt: now + 5 * 60 * 60, visible: true },
        { key: "weekly", period: "weekly", percentage: 68, resetAt: now + 6 * 86_400, visible: true }
      ]
    } as any;

    expect([exhausted, full].sort(compareDashboardAutoQueueAccounts).map((item) => item.id)).toEqual([
      "full",
      "exhausted"
    ]);
    exhausted.metrics[0].percentage = 100;
    expect(hasDashboardAutoQueueCapability(exhausted)).toBe(true);
  });

  it("puts a capable starred account ahead of quota balance ordering", () => {
    const base = {
      isActive: false,
      switchQueued: false,
      creditsUnlimited: false,
      subscriptionExpiresAt: 1_000,
      lastQuotaAt: Date.now()
    };
    const unstarred = {
      ...base,
      id: "unstarred",
      queuePriority: false,
      creditsBalance: 20,
      metrics: [{ key: "hourly", period: "hourly", percentage: 100, visible: true }]
    } as any;
    const starred = {
      ...base,
      id: "starred",
      queuePriority: true,
      creditsBalance: 1,
      metrics: [{ key: "hourly", period: "hourly", percentage: 10, visible: true }]
    } as any;

    expect([unstarred, starred].sort(compareDashboardAutoQueueAccounts).map((item) => item.id)).toEqual([
      "starred",
      "unstarred"
    ]);
  });

  it("honors a usable user star before an urgent 5-hour reset without changing either star", () => {
    const now = Date.now() / 1_000;
    const base = {
      isActive: false,
      switchQueued: false,
      creditsUnlimited: false,
      creditsBalance: 0,
      subscriptionExpiresAt: Date.now() + 7 * 86_400_000,
      lastQuotaAt: Date.now()
    };
    const urgent = {
      ...base,
      id: "urgent",
      queuePriority: false,
      metrics: [{ key: "hourly", period: "hourly", percentage: 30, resetAt: now + 20 * 60, visible: true }]
    } as any;
    const starred = {
      ...base,
      id: "starred",
      queuePriority: true,
      metrics: [{ key: "hourly", period: "hourly", percentage: 100, resetAt: now + 60 * 60, visible: true }]
    } as any;

    expect([starred, urgent].sort(compareDashboardAutoQueueAccounts).map((item) => item.id)).toEqual([
      "starred",
      "urgent"
    ]);
    expect(urgent.queuePriority).toBe(false);
  });

  it("keeps dashboard ordering aligned with quota reset and credit ordering", () => {
    const base = {
      isActive: false,
      switchQueued: false,
      creditsUnlimited: false,
      subscriptionExpiresAt: 1_000,
      lastQuotaAt: Date.now()
    };
    const lowerCredits = {
      ...base,
      id: "lower-credits",
      creditsBalance: 5,
      metrics: [
        { key: "hourly", period: "hourly", percentage: 80, resetAt: 100, visible: true },
        { key: "weekly", period: "weekly", percentage: 90, resetAt: 200, visible: true }
      ]
    } as any;
    const higherCredits = {
      ...base,
      id: "higher-credits",
      creditsBalance: 20,
      metrics: lowerCredits.metrics
    } as any;

    expect([lowerCredits, higherCredits].sort(compareDashboardAutoQueueAccounts).map((item) => item.id)).toEqual([
      "higher-credits",
      "lower-credits"
    ]);
  });

  it("does not treat a zero-quota, zero-credit account as capable", () => {
    const account = {
      creditsBalance: 0,
      creditsUnlimited: false,
      metrics: [{ key: "hourly", period: "hourly", percentage: 0, visible: true }]
    } as any;

    expect(hasDashboardAutoQueueCapability(account)).toBe(false);
  });

  it("requires every enabled main quota window to remain available", () => {
    const account = {
      creditsBalance: 25,
      creditsUnlimited: false,
      metrics: [
        { key: "hourly", period: "hourly", percentage: 100, visible: true },
        { key: "weekly", period: "weekly", percentage: 0, visible: true }
      ]
    } as any;

    expect(hasDashboardAutoQueueCapability(account)).toBe(false);
  });

  it("keeps an account incapable when its primary 5-hour quota is exhausted", () => {
    const account = {
      creditsBalance: 25,
      creditsUnlimited: false,
      metrics: [
        { key: "hourly", period: "hourly", percentage: 0, visible: true },
        { key: "weekly", period: "weekly", percentage: 100, visible: true }
      ]
    } as any;

    expect(hasDashboardAutoQueueCapability(account)).toBe(false);
  });

  it("matches capability to the automatic-switch thresholds", () => {
    const account = {
      creditsBalance: 25,
      creditsUnlimited: false,
      metrics: [
        { key: "hourly", period: "hourly", percentage: 5, visible: true },
        { key: "weekly", period: "weekly", percentage: 15, visible: true }
      ]
    } as any;

    expect(
      hasDashboardAutoQueueCapability(account, {
        hourlyEnabled: false,
        hourlyThreshold: 20,
        weeklyThreshold: 20
      })
    ).toBe(false);
    account.metrics[1].percentage = 25;
    expect(
      hasDashboardAutoQueueCapability(account, {
        hourlyEnabled: false,
        hourlyThreshold: 20,
        weeklyThreshold: 20
      })
    ).toBe(true);
  });
});

describe("quota filters", () => {
  it("uses quota balance rather than eligibility and excludes unknown quota from over-quota counts", () => {
    const account = (id: string, percentage?: number, extra = {}) => ({
      id, email: id + "@example.com", enabled: true, healthKind: "healthy",
      metrics: percentage === undefined ? [] : [{ key: "weekly", visible: true, percentage }], ...extra
    }) as any;
    const accounts = [
      account("low", 1), account("disabled", 60, { enabled: false }), account("stale", 50, { lastQuotaAt: 1 }),
      account("out", 0), account("unknown"), account("invalid", Number.NaN), account("negative", -1), account("too-high", 101),
      account("error", 80, { healthKind: "quota" }), account("review-only", undefined, { metrics: [{ key: "review", visible: true, percentage: 0 }] })
    ];
    expect(filterAccounts(accounts, "", "capable", 20).map((account) => account.id)).toEqual(["low", "disabled", "stale"]);
    expect(filterAccounts(accounts, "", "incapable", 20).map((account) => account.id)).toEqual(["out", "error"]);
    expect(accounts.filter(hasDashboardQuotaRemaining)).toHaveLength(3);
    expect(accounts.filter(isDashboardAccountOutOfQuota)).toHaveLength(2);
    expect(filterAccounts(accounts, "STALE", "capable", 20).map((account) => account.id)).toEqual(["stale"]);
    expect(filterAccounts(accounts, "unknown", "incapable", 20)).toEqual([]);
    expect(filterAccounts(accounts, "", "low", 20).map((account) => account.id)).toEqual(["low", "out", "review-only"]);
  });
});
