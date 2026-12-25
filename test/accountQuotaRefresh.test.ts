import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import * as vscode from "vscode";
import * as runningSessions from "../src/services/codexSessionResume";
import { isAutoSwitchWaitingForSessions } from "../src/application/accounts/quota";
import { AccountsCommandService } from '../src/application/accounts/commandService';
import type { CodexManagerAccountRecord, CodexTokens } from "../src/core/types";
import type { AccountsRepository } from "../src/storage";
import { clearQuotaCheckCoordination, recordPeerQuotaChecks } from "../src/services/quotaCheckCoordination";
import { fireSqliteConfigurationChanges } from "../src/storage/configurationEvents";
import * as diagnostics from "../src/utils/persistentLog";

const { refreshQuotaMock, fetchResetCreditsMock, consumeResetCreditMock, clearTokenAutomationErrorMock, getTokenAutomationSnapshotMock } = vi.hoisted(
  () => ({
    refreshQuotaMock: vi.fn(),
    fetchResetCreditsMock: vi.fn(),
    consumeResetCreditMock: vi.fn(),
    clearTokenAutomationErrorMock: vi.fn(),
    getTokenAutomationSnapshotMock: vi.fn(() => ({ accounts: {} as Record<string, { lastError?: string }> }))
  })
);

const {
  handleCodexAppRestartPreferenceMock,
  autoReloadWindowForAccountMock,
  promptWindowReloadForAccountMock,
  reloadWindowNowMock
} = vi.hoisted(() => ({
  handleCodexAppRestartPreferenceMock: vi.fn(),
  autoReloadWindowForAccountMock: vi.fn(),
  promptWindowReloadForAccountMock: vi.fn(),
  reloadWindowNowMock: vi.fn()
}));

vi.mock("../src/services", () => ({
  refreshQuota: refreshQuotaMock,
  fetchResetCredits: fetchResetCreditsMock,
  consumeResetCredit: consumeResetCreditMock
}));

vi.mock("../src/services/quota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/services/quota")>()),
  fetchResetCredits: fetchResetCreditsMock,
  consumeResetCredit: consumeResetCreditMock
}));

vi.mock("../src/presentation/workbench/tokenAutomationState", () => ({
  getTokenAutomationSnapshot: getTokenAutomationSnapshotMock,
  clearTokenAutomationError: clearTokenAutomationErrorMock
}));

vi.mock("../src/application/accounts/switchEffects", () => ({
  handleCodexAppRestartPreference: handleCodexAppRestartPreferenceMock,
  autoReloadWindowForAccount: autoReloadWindowForAccountMock,
  promptWindowReloadForAccount: promptWindowReloadForAccountMock,
  reloadWindowNow: reloadWindowNowMock
}));

import {
  maybeAutoSwitchForActiveQuota,
  prepareAccountForAutoResume,
  maybeWarnForAccount,
  refreshImportedAccountQuota,
  refreshSingleQuota,
  refreshSingleQuotaSafely
} from "../src/application/accounts/quota";
import { setCurrentWindowRuntimeAccountId } from "../src/presentation/workbench/windowRuntimeAccount";
import { clearAutoSwitchLock, consumeAutoSwitchNotice, getAutoSwitchRuntimeSnapshot, setAutoSwitchLock } from "../src/presentation/workbench/autoSwitchState";

describe("configured Auto Switch delay", () => {
  it.each(["switch", "recover", "manual", "manual generation", "disable", "shorten"] as const)(
    "handles %s while a minute-long switch is pending", async outcome => {
      vi.useFakeTimers();
      Object.defineProperty(vscode.env, "appHost", { configurable: true, value: "node" });
      clearQuotaCheckCoordination();
      const settings: Record<string, unknown> = { autoSwitchEnabled: true, autoSwitchDelayMinutes: 1, autoSwitchRefreshAllBeforeSwitchEnabled: false };
      const config = vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
        get: (key: string, fallback: unknown) => settings[key] ?? fallback
      } as never);
      const active = createAccount("delay-source", true, 0, 0);
      const next = createAccount("delay-target", false, 90, 90);
      const repo = {
        listAccounts: vi.fn(async () => [active, next]),
        readManualAccountSelectionGeneration: vi.fn(async () => 1),
        switchAccount: vi.fn(async () => { active.isActive = false; next.isActive = true; })
      } as unknown as AccountsRepository;
      const view = { refresh: vi.fn() };
      const scheduled = vi.fn<(completion: Promise<boolean>) => void>();
      const log = vi.spyOn(diagnostics, "recordPersistentEvent");
      try {
        expect(await maybeAutoSwitchForActiveQuota(repo, view, { onSwitchScheduled: scheduled })).toBe(false);
        const delayRecord = log.mock.calls.find(([, , message]) => message === "Switch delay scheduled")?.[3] as { scheduledAt: number };
        expect(delayRecord?.scheduledAt).toEqual(expect.any(Number));
        const { scheduledAt } = delayRecord;
        expect(log).toHaveBeenCalledWith("debug", "auto-switch", "Switch delay scheduled", expect.objectContaining({
          reason: "configured-delay", scheduledAt, delayMs: 60_000, dueAt: scheduledAt + 60_000
        }));
        await vi.advanceTimersByTimeAsync(30_000);
        expect(await maybeAutoSwitchForActiveQuota(repo, view, { onSwitchScheduled: scheduled })).toBe(false);
        expect(repo.switchAccount).not.toHaveBeenCalled();
        const completion = scheduled.mock.calls[0]![0];
        expect(scheduled.mock.calls[1]![0]).toBe(completion);
        expect(log).toHaveBeenCalledWith("debug", "auto-switch", "Existing switch delay retained", expect.objectContaining({
          reason: "same-trigger-and-account", scheduledAt, dueAt: scheduledAt + 60_000
        }));
        expect(log.mock.calls.filter(([, , message]) => message === "Switch delay scheduled")).toHaveLength(1);
        if (outcome === "recover") active.quotaSummary = createQuotaSummary({ hourly: 60, weekly: 70 });
        if (outcome === "manual") expect(await maybeAutoSwitchForActiveQuota(repo, view, { userInitiated: true })).toBe(true);
        if (outcome === "manual generation") vi.mocked(repo.readManualAccountSelectionGeneration).mockResolvedValue(2);
        if (outcome === "disable") {
          settings.autoSwitchEnabled = false;
          fireSqliteConfigurationChanges(["autoSwitchEnabled"]);
        }
        if (outcome === "shorten") {
          settings.autoSwitchDelayMinutes = 0;
          fireSqliteConfigurationChanges(["autoSwitchDelayMinutes"]);
          await vi.advanceTimersByTimeAsync(1);
          expect(repo.switchAccount).toHaveBeenCalledOnce();
        }
        await vi.advanceTimersByTimeAsync(29_998);
        if (outcome === "switch") expect(repo.switchAccount).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(2);
        const automatic = outcome === "switch" || outcome === "shorten";
        expect(await completion).toBe(automatic);
        if (outcome === "switch") expect(log).toHaveBeenCalledWith("debug", "auto-switch", "Switch delay elapsed", expect.objectContaining({
          scheduledAt, durationMs: expect.closeTo(60_000, -3)
        }));
        if (outcome === "disable") expect(log).toHaveBeenCalledWith("debug", "auto-switch", "Switch delay cancelled", expect.objectContaining({
          reason: "auto-switch-disabled", scheduledAt, durationMs: expect.closeTo(30_000, -3)
        }));
        expect(repo.switchAccount).toHaveBeenCalledTimes(automatic || outcome === "manual" ? 1 : 0);
        if (automatic) expect(repo.switchAccount).toHaveBeenCalledWith(next.id, {
          expectedActiveAccountId: active.id, manualSelectionGeneration: 1
        });
      } finally {
        settings.autoSwitchEnabled = false;
        fireSqliteConfigurationChanges(["autoSwitchEnabled"]);
        log.mockRestore();
        config.mockRestore();
        Reflect.deleteProperty(vscode.env, "appHost");
        vi.useRealTimers();
      }
    }
  );
});

describe("Auto Resume account preparation", () => {
  beforeEach(() => {
    clearQuotaCheckCoordination();
    refreshQuotaMock.mockReset();
    fetchResetCreditsMock.mockReset();
    consumeResetCreditMock.mockReset();
    getTokenAutomationSnapshotMock.mockReturnValue({ accounts: {} });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clearAutoSwitchLock();
    setCurrentWindowRuntimeAccountId(undefined);
    Reflect.deleteProperty(vscode.env, "appHost");
  });

  it.each(["node", "desktop"])("switches before resuming saved work in %s mode", async host => {
    Object.defineProperty(vscode.env, "appHost", { configurable: true, value: host });
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: (key: string, fallback?: unknown) => ({
        autoSwitchEnabled: true,
        autoSwitchHourlyThreshold: 20,
        autoSwitchWeeklyThreshold: 20,
        autoSwitchReloadWindowEnabled: false
      } as Record<string, unknown>)[key] ?? fallback
    } as never);
    const active = createAccount("resume-active", true, 90, 5);
    const next = createAccount("resume-next", false, 90, 90);
    if (host === "desktop") setCurrentWindowRuntimeAccountId(next.id);
    const accounts = [active, next];
    const repo = {
      listAccounts: vi.fn(async () => accounts),
      getAccount: vi.fn(async (id: string) => accounts.find(account => account.id === id)),
      switchAccount: vi.fn(async (id: string) => {
        active.isActive = false;
        next.isActive = id === next.id;
      })
    };

    await expect(prepareAccountForAutoResume(repo as never, { refresh: vi.fn() })).resolves.toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(next.id, { expectedActiveAccountId: active.id });
    expect(next.isActive).toBe(true);
  });

  it.each(['node', 'desktop'])('keeps using positive quota below thresholds without cycling accounts in %s', async host => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: host });
    vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({ get: (key: string, fallback: unknown) => ({
      autoSwitchEnabled: true, autoSwitchHourlyThreshold: 15, autoSwitchWeeklyThreshold: 13
    } as Record<string, unknown>)[key] ?? fallback } as never);
    const active = createAccount('usable-active', true, 81, 2);
    const next = createAccount('usable-next', false, 100, 13);
    setCurrentWindowRuntimeAccountId(active.id);
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn() };
    expect(await prepareAccountForAutoResume(repo as never, { refresh: vi.fn() })).toBe(true);
    expect(await prepareAccountForAutoResume(repo as never, { refresh: vi.fn() })).toBe(true);
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it.each(['node', 'desktop'])('uses updated switch settings before recovery in %s mode', async host => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: host });
    const settings = { autoSwitchEnabled: true, autoSwitchHourlyThreshold: 15, autoSwitchWeeklyThreshold: 13 };
    vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({ get: (key: string, fallback: unknown) =>
      (settings as Record<string, unknown>)[key] ?? fallback } as never);
    const active = createAccount('settings-active', true, 81, 2);
    const next = createAccount('settings-next', false, 100, 13);
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn(async () => {
      active.isActive = false;
      next.isActive = true;
    }) };
    setCurrentWindowRuntimeAccountId(active.id);
    expect(await prepareAccountForAutoResume(repo as never, { refresh: vi.fn() })).toBe(true);
    expect(repo.switchAccount).not.toHaveBeenCalled();
    settings.autoSwitchWeeklyThreshold = 12;
    settings.autoSwitchEnabled = false;
    expect(await prepareAccountForAutoResume(repo as never, { refresh: vi.fn() })).toBe(true);
    expect(repo.switchAccount).not.toHaveBeenCalled();
    settings.autoSwitchEnabled = true;
    setCurrentWindowRuntimeAccountId(next.id);
    expect(await prepareAccountForAutoResume(repo as never, { refresh: vi.fn() })).toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(next.id, { expectedActiveAccountId: active.id });
  });

  it.each(['exhausted', 'rejected', 'disabled', 'foreign', 'zero', 'recovered'])('keeps configured switch thresholds during recovery: %s', async scenario => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({ get: (key: string, fallback: unknown) => ({
      autoSwitchEnabled: true, autoSwitchHourlyThreshold: 15, autoSwitchWeeklyThreshold: 13
    } as Record<string, unknown>)[key] ?? fallback } as never);
    const active = createAccount('fallback-active', true, scenario === 'rejected' ? 90 : 0, 90);
    const next = createAccount('fallback-next', false, 100, scenario === 'zero' ? 0 : 13);
    next.enabled = scenario !== 'disabled';
    let reads = 0;
    const repo = { listAccounts: vi.fn(async () => {
      if (++reads > 1 && scenario === 'recovered') active.quotaSummary!.hourlyPercentage = 90;
      return [active, next];
    }), switchAccount: vi.fn() };
    const switched = await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() }, {
      ...(scenario === 'rejected' ? { quotaRejectedAccountId: active.id } : {}),
      canUseAccount: id => scenario !== 'foreign' || id !== next.id
    });
    expect(switched).toBe(false);
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("resets the active account before resuming saved work when reset is enabled", async () => {
    Object.defineProperty(vscode.env, "appHost", { configurable: true, value: "node" });
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: (key: string, fallback?: unknown) => ({
        autoSwitchEnabled: true,
        autoSwitchHourlyThreshold: 20,
        autoSwitchWeeklyThreshold: 20,
        autoResetEnabled: true,
        autoResetWeeklyThreshold: 10
      } as Record<string, unknown>)[key] ?? fallback
    } as never);
    const active = createAccount("resume-reset", true, 0, 0);
    active.autoResetAllowed = true;
    active.quotaSummary!.resetCreditsAvailable = 1;
    const repo = createResetRepository([active], { idToken: "id", accessToken: "access" });
    prepareResetCreditSnapshot();
    refreshQuotaMock.mockResolvedValue({ quota: createQuotaSummary({ hourly: 90, weekly: 90 }), error: undefined });

    await expect(prepareAccountForAutoResume(repo as never, { refresh: vi.fn() })).resolves.toBe(true);
    expect(consumeResetCreditMock).toHaveBeenCalled();
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });
});

type QuotaRefreshRepo = Pick<
  AccountsRepository,
  "getAccount" | "getTokens" | "updateQuota" | "refreshSubscriptionState" | "updateResetCreditsSnapshot"
>;

describe("refreshSingleQuota token automation state", () => {
  const account: CodexManagerAccountRecord = {
    id: "account-1",
    email: "dev@example.com",
    isActive: true,
    createdAt: 1,
    updatedAt: 1
  };

  const tokens: CodexTokens = {
    idToken: "id-token",
    accessToken: "access-token",
    refreshToken: "refresh-token"
  };

  beforeEach(() => {
    clearQuotaCheckCoordination();
    refreshQuotaMock.mockReset();
    fetchResetCreditsMock.mockReset();
    consumeResetCreditMock.mockReset();
    clearTokenAutomationErrorMock.mockReset();
    getTokenAutomationSnapshotMock.mockReset().mockReturnValue({ accounts: {} });
    handleCodexAppRestartPreferenceMock.mockReset();
    vi.mocked(vscode.extensions.getExtension).mockReturnValue({ isActive: true } as never);
    autoReloadWindowForAccountMock.mockReset();
    promptWindowReloadForAccountMock.mockReset().mockResolvedValue(false);
    reloadWindowNowMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setCurrentWindowRuntimeAccountId(undefined);
    consumeAutoSwitchNotice();
  });

  it("clears automation auth error after a successful manual refresh", async () => {
    const repo: QuotaRefreshRepo = {
      getAccount: vi.fn(async () => account),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => account),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined)
    };

    refreshQuotaMock.mockResolvedValue({
      quota: undefined,
      error: undefined,
      updatedTokens: tokens
    });

    await refreshSingleQuota(repo as AccountsRepository, { refresh: vi.fn() }, account.id, {
      announce: false,
      refreshView: false,
      warnQuota: false,
      forceRefresh: true
    });

    expect(repo.getTokens).toHaveBeenCalledWith(account.id, { bypassCache: true });
    expect(clearTokenAutomationErrorMock).toHaveBeenCalledWith(account.id);
  });

  it("finishes quota refresh while optional subscription work is pending and persists it on completion", async () => {
    let finish!: () => void;
    const subscription = new Promise<void>(resolve => { finish = resolve; });
    const repo = {
      getAccount: vi.fn(async () => account), getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => account), refreshSubscriptionState: vi.fn(() => subscription),
      flush: vi.fn(async () => undefined)
    };
    const view = { refresh: vi.fn() };
    refreshQuotaMock.mockResolvedValue({});
    await expect(refreshSingleQuota(repo as unknown as AccountsRepository, view, account.id, { warnQuota: false })).resolves.toEqual({});
    expect(repo.refreshSubscriptionState).toHaveBeenCalled();
    const previousFlushes = repo.flush.mock.calls.length;
    finish();
    await subscription;
    await Promise.resolve();
    expect(repo.flush.mock.calls.length).toBeGreaterThan(previousFlushes);
  });

  it("preserves subscription failure when account-info sync explicitly requires it", async () => {
    const repo = {
      getAccount: vi.fn(async () => account), getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => account), refreshSubscriptionState: vi.fn(async () => { throw new Error("subscription offline"); })
    };
    refreshQuotaMock.mockResolvedValue({});
    await expect(refreshSingleQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() }, account.id,
      { awaitSubscriptionRefresh: true, warnQuota: false })).rejects.toThrow("subscription offline");
  });

  it("returns a pending warning for initial quota enrichment and persists its later result", async () => {
    let finish!: (result: object) => void;
    refreshQuotaMock.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const repo = {
      getAccount: vi.fn(async () => account), getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => account), refreshSubscriptionState: vi.fn(async () => undefined),
      flush: vi.fn(async () => undefined)
    };
    const result = await refreshImportedAccountQuota(repo as unknown as AccountsRepository, account.id);
    expect(result.error?.message).toContain("account is saved");
    expect(repo.updateQuota).not.toHaveBeenCalled();
    finish({});
    await vi.waitFor(() => expect(repo.updateQuota).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(repo.flush).toHaveBeenCalled());
  });

  it("shows a terminal success notification after a manual quota refresh", async () => {
    const repo: QuotaRefreshRepo = {
      getAccount: vi.fn(async () => account),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => account),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined)
    };
    refreshQuotaMock.mockResolvedValue({ quota: undefined, error: undefined });
    vi.mocked(vscode.window.showInformationMessage).mockClear();

    await refreshSingleQuota(repo as AccountsRepository, { refresh: vi.fn() }, account.id, {
      refreshView: false,
      warnQuota: false,
      forceRefresh: true
    });

    expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(expect.stringMatching(/refreshed/i));
  });

  it("allows an explicit manual refresh for a disabled account", async () => {
    const disabledAccount = { ...account, enabled: false };
    const repo = {
      getAccount: vi.fn(async () => disabledAccount),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => disabledAccount),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined)
    };
    refreshQuotaMock.mockResolvedValue({ quota: undefined, error: undefined });

    await expect(
      refreshSingleQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() }, account.id, {
        announce: false
      })
    ).resolves.toEqual({ quota: undefined, error: undefined });

    expect(repo.getTokens).toHaveBeenCalled();
    expect(refreshQuotaMock).toHaveBeenCalled();
  });

  it("skips disabled accounts for an automatic refresh before reading tokens", async () => {
    const disabledAccount = { ...account, enabled: false };
    const repo = {
      getAccount: vi.fn(async () => disabledAccount),
      getTokens: vi.fn()
    };

    await expect(
      refreshSingleQuotaSafely(repo as unknown as AccountsRepository, { refresh: vi.fn() }, account.id, {
        skipDisabled: true
      })
    ).resolves.toBe(false);

    expect(repo.getTokens).not.toHaveBeenCalled();
    expect(refreshQuotaMock).not.toHaveBeenCalled();
  });

  it("rechecks cross-PC ownership before an automatic quota request", async () => {
    const repo = {
      getAccount: vi.fn(),
      getTokens: vi.fn()
    };
    const canUseAccount = vi.fn(() => false);

    await expect(
      refreshSingleQuotaSafely(repo as unknown as AccountsRepository, { refresh: vi.fn() }, account.id, {
        canUseAccount
      })
    ).resolves.toBe(false);

    expect(canUseAccount).toHaveBeenCalledWith(account.id);
    expect(repo.getAccount).not.toHaveBeenCalled();
    expect(repo.getTokens).not.toHaveBeenCalled();
    expect(refreshQuotaMock).not.toHaveBeenCalled();
  });

  it("shows a visible warning when the timed current-account refresh fails", async () => {
    const repo = {
      getAccount: vi.fn(async () => account),
      getTokens: vi.fn(async () => tokens)
    };
    refreshQuotaMock.mockRejectedValue(new Error("network unavailable"));
    vi.mocked(vscode.window.showWarningMessage).mockClear();

    await expect(
      refreshSingleQuotaSafely(repo as unknown as AccountsRepository, { refresh: vi.fn() }, account.id, {
        forceRefresh: true,
        announceFailure: true
      })
    ).resolves.toBe(false);

    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining("network unavailable"));
  });

  it("persists refreshed subscription metadata from quota refresh results", async () => {
    const repo: QuotaRefreshRepo = {
      getAccount: vi.fn(async () => account),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => account),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined)
    };

    refreshQuotaMock.mockResolvedValue({
      quota: undefined,
      error: undefined,
      updatedTokens: tokens,
      updatedPlanType: "pro",
      updatedSubscriptionActiveUntil: "1800000000"
    });

    await refreshSingleQuota(repo as AccountsRepository, { refresh: vi.fn() }, account.id, {
      announce: false,
      refreshView: false,
      warnQuota: false,
      forceRefresh: true
    });

    expect(repo.updateQuota).toHaveBeenCalledWith(account.id, undefined, undefined, tokens, "pro", "1800000000", tokens);
  });

  it("can wait for the subscription refresh before completing account info sync", async () => {
    let finishSubscriptionRefresh: (() => void) | undefined;
    const subscriptionRefresh = new Promise<void>((resolve) => {
      finishSubscriptionRefresh = resolve;
    });
    const repo: QuotaRefreshRepo = {
      getAccount: vi.fn(async () => account),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => account),
      refreshSubscriptionState: vi.fn(() => subscriptionRefresh),
      updateResetCreditsSnapshot: vi.fn(async () => undefined)
    };
    refreshQuotaMock.mockResolvedValue({ quota: undefined, error: undefined, updatedTokens: tokens });

    let completed = false;
    const refresh = refreshSingleQuota(repo as AccountsRepository, { refresh: vi.fn() }, account.id, {
      announce: false,
      awaitSubscriptionRefresh: true,
      forceRefresh: true,
      refreshView: false,
      warnQuota: false
    }).then(() => {
      completed = true;
    });

    await vi.waitFor(() => expect(repo.refreshSubscriptionState).toHaveBeenCalledWith(account.id, true));
    expect(completed).toBe(false);
    finishSubscriptionRefresh?.();
    await refresh;
    expect(completed).toBe(true);
  });

  it("keeps automation error when refresh still fails", async () => {
    const repo: QuotaRefreshRepo = {
      getAccount: vi.fn(async () => account),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => account),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined)
    };

    refreshQuotaMock.mockResolvedValue({
      error: {
        message: "Token refresh failed",
        timestamp: Math.floor(Date.now() / 1000)
      }
    });

    await refreshSingleQuota(repo as AccountsRepository, { refresh: vi.fn() }, account.id, {
      announce: false,
      refreshView: false,
      warnQuota: false,
      forceRefresh: true
    });

    expect(clearTokenAutomationErrorMock).not.toHaveBeenCalled();
  });

  it("counts a returned quota error as a failed automatic refresh", async () => {
    const repo: QuotaRefreshRepo = {
      getAccount: vi.fn(async () => ({ ...account, isActive: false })),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => ({ ...account, isActive: false })),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined)
    };
    refreshQuotaMock.mockResolvedValue({
      error: { message: "API returned 503", timestamp: Math.floor(Date.now() / 1000) }
    });

    await expect(
      refreshSingleQuotaSafely(repo as AccountsRepository, { refresh: vi.fn() }, account.id, {
        forceRefresh: true
      })
    ).resolves.toBe(false);
  });

  it("retries an active-account auth failure from Codex-managed auth.json without rotating tokens", async () => {
    const refreshedTokens: CodexTokens = {
      ...tokens,
      idToken: "new-id-token",
      accessToken: "new-access-token",
      refreshToken: "new-refresh-token"
    };
    const syncActiveAccountFromAuthFile = vi.fn(async () => undefined);
    const repo = {
      getAccount: vi.fn(async () => account),
      getTokens: vi.fn().mockResolvedValueOnce(tokens).mockResolvedValueOnce(refreshedTokens),
      syncActiveAccountFromAuthFile,
      updateQuota: vi.fn(async () => account),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined)
    };
    refreshQuotaMock
      .mockResolvedValueOnce({
        error: { message: "API returned 401 - unauthorized", timestamp: Math.floor(Date.now() / 1000) }
      })
      .mockResolvedValueOnce({ quota: undefined, error: undefined });

    await refreshSingleQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() }, account.id, {
      allowTokenRefresh: false,
      announce: false,
      forceRefresh: true,
      refreshView: false,
      warnQuota: false
    });

    expect(syncActiveAccountFromAuthFile).toHaveBeenCalledTimes(1);
    expect(refreshQuotaMock).toHaveBeenCalledTimes(2);
    expect(refreshQuotaMock).toHaveBeenLastCalledWith(account, refreshedTokens, true, { allowTokenRefresh: false });
  });

  it("fetches reset credits expiry from the updated quota snapshot", async () => {
    const updatedAccount: CodexManagerAccountRecord = {
      ...account,
      accountId: "acct-1",
      quotaSummary: {
        hourlyPercentage: 82,
        hourlyWindowPresent: true,
        weeklyPercentage: 97,
        weeklyWindowPresent: true,
        resetCreditsAvailable: 1,
        resetCreditsAvailableIds: ["stale-credit"]
      }
    };
    const repo: QuotaRefreshRepo = {
      getAccount: vi.fn(async () => account),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => updatedAccount),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined)
    };
    const view = { refresh: vi.fn() };

    refreshQuotaMock.mockResolvedValue({
      quota: updatedAccount.quotaSummary,
      error: undefined,
      updatedTokens: tokens
    });
    fetchResetCreditsMock.mockResolvedValue({
      availableCount: 1,
      credits: [],
      nextExpiresAt: 1_800_000_000
    });

    await refreshSingleQuota(repo as AccountsRepository, view, account.id, {
      announce: false,
      refreshView: false,
      warnQuota: false,
      forceRefresh: true
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(fetchResetCreditsMock).toHaveBeenCalledWith(tokens.accessToken, "acct-1");
    expect(repo.updateResetCreditsSnapshot).toHaveBeenCalledWith(account.id, 1, 1_800_000_000, [], undefined, undefined);
    expect(view.refresh).toHaveBeenCalled();
  });

  it("still refreshes reset credits when the updated quota count is zero", async () => {
    const updatedAccount: CodexManagerAccountRecord = {
      ...account,
      accountId: "acct-2",
      quotaSummary: {
        hourlyPercentage: 70,
        hourlyWindowPresent: true,
        weeklyPercentage: 95,
        weeklyWindowPresent: true,
        resetCreditsAvailable: 0,
        resetCreditsNextExpiresAt: 1_700_000_000
      }
    };
    const repo: QuotaRefreshRepo = {
      getAccount: vi.fn(async () => account),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => updatedAccount),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined)
    };

    refreshQuotaMock.mockResolvedValue({
      quota: updatedAccount.quotaSummary,
      error: undefined,
      updatedTokens: tokens
    });
    fetchResetCreditsMock.mockResolvedValue({
      availableCount: 0,
      credits: [],
      nextExpiresAt: undefined
    });

    await refreshSingleQuota(repo as AccountsRepository, { refresh: vi.fn() }, account.id, {
      announce: false,
      refreshView: false,
      warnQuota: false,
      forceRefresh: true
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(fetchResetCreditsMock).toHaveBeenCalledWith(tokens.accessToken, "acct-2");
    expect(repo.updateResetCreditsSnapshot).toHaveBeenCalledWith(account.id, 0, undefined, [], undefined, undefined);
  });


  it.each([true, false])("switches without session discovery even with Quota Warning=%s", async quotaWarningEnabled => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: (key: string, fallback: unknown) => key === "autoSwitchEnabled" ? true : key === "quotaWarningEnabled" ? quotaWarningEnabled : key === "autoSwitchWaitForSessionsEnabled" ? false : fallback } as never);
    const active = createAccount("wait-off-active", true, 0, 0);
    const next = createAccount("wait-off-next", false, 90, 90);
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn(async () => undefined) };
    const read = vi.spyOn(runningSessions, "readRunningCodexSessionIds").mockResolvedValue(["running"]);
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).toBe(true);
    expect(read).not.toHaveBeenCalled();
    expect(isAutoSwitchWaitingForSessions()).toBe(false);
    if (!quotaWarningEnabled) {
      const warnings = vi.mocked(vscode.window.showWarningMessage).mock.calls.length;
      await maybeWarnForAccount(repo as never, active.id);
      expect(vscode.window.showWarningMessage).toHaveBeenCalledTimes(warnings);
    }
  });

  it("interrupts pending discovery immediately when Wait for running sessions is disabled", async () => {
    let enabled = true;
    let changed!: (event: vscode.ConfigurationChangeEvent) => unknown;
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: (key: string, fallback: unknown) => key === "autoSwitchEnabled" ? true : key === "autoSwitchWaitForSessionsEnabled" ? enabled : fallback } as never);
    vi.mocked(vscode.workspace.onDidChangeConfiguration).mockImplementation(listener => { changed = listener; return { dispose() {} }; });
    const active = createAccount("wait-toggle-active", true, 0, 0);
    const next = createAccount("wait-toggle-next", false, 90, 90);
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn(async () => undefined) };
    const read = vi.spyOn(runningSessions, "readRunningCodexSessionIds").mockImplementation(() => new Promise(() => undefined));
    const work = maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() });
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    enabled = false;
    changed({ affectsConfiguration: () => true } as never);
    expect(await work).toBe(true);
    expect((read.mock.calls[0]?.[1] as AbortSignal).aborted).toBe(true);
    expect(isAutoSwitchWaitingForSessions()).toBe(false);
  });

  it.each(['switch', 'token-error', 'no-candidate', 'foreign', 'recovered', 'identity-changed', 'locked'])("handles reauthorization during running sessions: %s", async scenario => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: (key: string, fallback: unknown) => ["autoSwitchEnabled", "autoSwitchWaitForSessionsEnabled"].includes(key) ? true : fallback } as never);
    const active = { ...createAccount('reauth-active', true, 90, 90), quotaError: { code: 'unauthorized', message: 'Refresh token expired; please sign in again' } };
    if (scenario === 'token-error') { active.quotaError = undefined as never; getTokenAutomationSnapshotMock.mockReturnValue({ accounts: { [active.id]: { lastError: 'Please sign in again' } } }); }
    const candidate = createAccount('reauth-next', false, 90, 90);
    setCurrentWindowRuntimeAccountId(candidate.id);
    const read = vi.spyOn(runningSessions, 'readRunningCodexSessionIds').mockResolvedValue(['busy-turn']);
    let calls = 0;
    const repo = { listAccounts: vi.fn(async () => {
      calls++;
      if (calls > 1 && scenario === 'recovered') return [{ ...active, quotaError: undefined }, candidate];
      if (calls > 1 && scenario === 'identity-changed') return [{ ...active, isActive: false }, { ...candidate, isActive: true }];
      return scenario === 'no-candidate' ? [active] : [active, candidate];
    }), switchAccount: vi.fn(async () => undefined) };
    if (scenario === 'locked') setAutoSwitchLock(active.id, 60000);
    try {
      expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() }, { canUseAccount: id => scenario !== 'foreign' || id !== candidate.id })).toBe(['switch','token-error'].includes(scenario));
      expect(repo.switchAccount).toHaveBeenCalledTimes(['switch','token-error'].includes(scenario) ? 1 : 0);
      expect(read).not.toHaveBeenCalled();
      if (['switch','token-error'].includes(scenario)) {
        expect(repo.switchAccount).toHaveBeenCalledWith(candidate.id, { expectedActiveAccountId: active.id });
        expect(getAutoSwitchRuntimeSnapshot().lastReason?.trigger).toBe('reauthorize');
      }
    } finally { clearAutoSwitchLock(active.id); }
  });

  it.each(['switch', 'running', 'running-with-wait-off', 'inspection-failure', 'disabled', 'no-candidate', 'stale-trigger', 'tagged-candidate', 'newly-tagged-candidate'])('gates model-capacity switching with healthy active quota (%s)', async scenario => {
    vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({ get: (key: string, fallback: unknown) => key === 'autoSwitchWaitForSessionsEnabled' ? scenario !== 'running-with-wait-off' : key === 'modelCapacityAutoSwitchEnabled' ? scenario !== 'disabled' : fallback } as never);
    const active = createAccount('capacity-active', true, 90, 90), next = createAccount('capacity-next', false, 90, 90);
    const repo = { listAccounts: vi.fn(async () => scenario === 'no-candidate' ? [active] : [active, next]), switchAccount: vi.fn(async () => undefined) };
    if (scenario === 'tagged-candidate') next.tags = ['C1'];
    if (scenario === 'newly-tagged-candidate') repo.listAccounts.mockResolvedValueOnce([active, { ...next, tags: [] }]).mockResolvedValue([active, { ...next, tags: ['C3'] }]);
    const inspect = vi.spyOn(runningSessions, 'readRunningCodexSessionIds').mockResolvedValue(scenario.startsWith('running') ? ['another-session'] : []);
    if (scenario === 'inspection-failure') inspect.mockRejectedValue(new Error('Session state unavailable'));
    const switched = await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() }, { modelCapacityAccountId: active.id, capacityStillNeeded: () => scenario !== 'stale-trigger' });
    expect(switched).toBe(['switch', 'running-with-wait-off'].includes(scenario)); expect(repo.switchAccount).toHaveBeenCalledTimes(['switch', 'running-with-wait-off'].includes(scenario) ? 1 : 0);
    if (switched) expect(getAutoSwitchRuntimeSnapshot().lastReason?.trigger).toBe('model_capacity');
  });

  it('rechecks running sessions inside the capacity switch commit guard', async () => {
    vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({ get: (key: string, fallback: unknown) => key === 'autoSwitchWaitForSessionsEnabled' ? true : fallback } as never);
    const active = createAccount('capacity-active', true, 90, 90), next = createAccount('capacity-next', false, 90, 90);
    const inspect = vi.spyOn(runningSessions, 'readRunningCodexSessionIds').mockResolvedValue([]);
    const write = vi.fn();
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn(async (_id, options) => {
      inspect.mockResolvedValue(['started-during-selection']);
      await options.verifyBeforeCommit();
      write();
    }) };
    await expect(maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() }, {
      modelCapacityAccountId: active.id, capacityStillNeeded: () => true
    })).resolves.toBe(false);
    expect(repo.switchAccount).toHaveBeenCalledOnce();
    expect(inspect).toHaveBeenCalledTimes(3);
    expect(write).not.toHaveBeenCalled();
  });

  it.each(['switch','running','disabled','locked','foreign','no-candidate','identity-changed','missing-quota'])("uses confirmed backend quota rejection while retaining switch guards: %s", async scenario => {
    vi.spyOn(vscode.workspace,'getConfiguration').mockReturnValue({get:(key:string,fallback:unknown)=>key==='autoSwitchWaitForSessionsEnabled' ? true : key==='autoSwitchEnabled' ? scenario!=='disabled' : fallback} as never);
    const active=createAccount('rejected-active',true,90,90),next=createAccount('rejected-next',false,90,90);
    if(scenario==='missing-quota') active.quotaSummary=undefined;
    let reads=0;
    const repo={listAccounts:vi.fn(async()=>{
      reads++;
      return scenario==='identity-changed'&&reads>1 ? [{...active,isActive:false},{...next,isActive:true}] : scenario==='no-candidate' ? [active] : [active,next];
    }),switchAccount:vi.fn(async()=>undefined)};
    vi.spyOn(runningSessions,'readRunningCodexSessionIds').mockResolvedValue(scenario==='running'?['another-session']:[]);
    if(scenario==='locked')setAutoSwitchLock(active.id,60000);
    try{
      const expected=['switch','missing-quota'].includes(scenario);
      expect(await maybeAutoSwitchForActiveQuota(repo as never,{refresh:vi.fn(),deferHostReload:true},{quotaRejectedAccountId:active.id,canUseAccount:id=>scenario!=='foreign'||id!==next.id})).toBe(expected);
      expect(repo.switchAccount).toHaveBeenCalledTimes(expected?1:0);
      if(expected)expect(getAutoSwitchRuntimeSnapshot().lastReason?.trigger).toBe('quota_rejected');
    }finally{clearAutoSwitchLock(active.id);}
  });

  it("waits for all running sessions, retries after completion, and rechecks before switching", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: (key: string, fallback: unknown) => ["autoSwitchEnabled", "autoSwitchWaitForSessionsEnabled"].includes(key) ? true : fallback } as never);
    const active = createAccount("wait-active", true, 0, 0);
    const next = createAccount("wait-next", false, 90, 90);
    setCurrentWindowRuntimeAccountId(next.id);
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn(async () => undefined) };
    const read = vi.spyOn(runningSessions, "readRunningCodexSessionIds").mockResolvedValue(["one", "two", "three"]);
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).toBe(false);
    expect(isAutoSwitchWaitingForSessions()).toBe(true); expect(repo.switchAccount).not.toHaveBeenCalled();
    read.mockResolvedValueOnce([]).mockResolvedValueOnce(["new turn"]);
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).toBe(false);
    expect(repo.switchAccount).not.toHaveBeenCalled();
    read.mockResolvedValue([]);
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(next.id, { expectedActiveAccountId: expect.any(String) });
    expect(isAutoSwitchWaitingForSessions()).toBe(false);
  });

  it("applies manual Auto Select immediately while sessions are running", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: (key: string, fallback: unknown) => ["autoSwitchEnabled", "autoSwitchWaitForSessionsEnabled"].includes(key) ? true : fallback } as never);
    const active = createAccount("manual-wait-active", true, 0, 0);
    const next = createAccount("manual-wait-next", false, 90, 90);
    setCurrentWindowRuntimeAccountId(next.id);
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn(async () => undefined) };
    const read = vi.spyOn(runningSessions, "readRunningCodexSessionIds").mockResolvedValue(["running"]);
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() }, { userInitiated: true })).toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(next.id, { expectedActiveAccountId: expect.any(String) });
    expect(read).not.toHaveBeenCalled();
  });

  it("promotes a background session wait when manual Auto Select joins it", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: (key: string, fallback: unknown) => ["autoSwitchEnabled", "autoSwitchWaitForSessionsEnabled"].includes(key) ? true : fallback } as never);
    const active = createAccount("joined-wait-active", true, 0, 0);
    const next = createAccount("joined-wait-next", false, 90, 90);
    setCurrentWindowRuntimeAccountId(next.id);
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn(async () => undefined) };
    let release!: (ids: string[]) => void;
    const read = vi.spyOn(runningSessions, "readRunningCodexSessionIds").mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const background = maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    const manual = maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() }, { userInitiated: true });
    try {
      await vi.waitFor(() => expect(repo.switchAccount).toHaveBeenCalledWith(next.id, { expectedActiveAccountId: expect.any(String) }), { timeout: 250 });
      await expect(Promise.all([background, manual])).resolves.toEqual([true, true]);
      expect(repo.switchAccount).toHaveBeenCalledTimes(1);
      release(["running"]);
      await Promise.resolve();
      expect(isAutoSwitchWaitingForSessions()).toBe(false);
    } finally {
      release(["running"]);
      await Promise.all([background, manual]);
    }
  });

  it.each(["background", "manual"])("retains the %s ownership guard when manual selection joins a session wait", async (deniedBy) => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: (key: string, fallback: unknown) => ["autoSwitchEnabled", "autoSwitchWaitForSessionsEnabled"].includes(key) ? true : fallback } as never);
    const active = createAccount(`joined-guard-active-${deniedBy}`, true, 0, 0);
    const next = createAccount(`joined-guard-next-${deniedBy}`, false, 90, 90);
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn(async () => undefined) };
    let release!: (ids: string[]) => void;
    const read = vi.spyOn(runningSessions, "readRunningCodexSessionIds").mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const originalOptions = { canUseAccount: (id: string) => deniedBy !== "background" || id !== next.id };
    const background = maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() }, originalOptions);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    const manual = maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() }, {
      userInitiated: true, canUseAccount: id => deniedBy !== "manual" || id !== next.id
    });
    try {
      await expect(Promise.all([background, manual])).resolves.toEqual([false, false]);
      expect(repo.switchAccount).not.toHaveBeenCalled();
      expect(originalOptions).not.toHaveProperty("userInitiated");
      expect(read).toHaveBeenCalledTimes(1);
    } finally { release(["running"]); }
  });

  it("pauses automatic switching quietly on inconclusive session inspection", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: (key: string, fallback: unknown) => ["autoSwitchEnabled", "autoSwitchWaitForSessionsEnabled"].includes(key) ? true : fallback } as never);
    const active = createAccount("inspection-active", true, 0, 0);
    const next = createAccount("inspection-next", false, 90, 90);
    setCurrentWindowRuntimeAccountId(next.id);
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn(async () => undefined) };
    vi.spyOn(runningSessions, "readRunningCodexSessionIds").mockRejectedValue(new Error("Storage unavailable"));
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).toBe(false);
    expect(repo.switchAccount).not.toHaveBeenCalled();
    expect(isAutoSwitchWaitingForSessions()).toBe(true);
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalledWith(expect.stringContaining("Manual switching is still available"));
  });

  it("does not hold automatic selection on an unanswered reload prompt", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: (key: string, fallback: unknown) => key === "autoSwitchEnabled" ? true : fallback } as never);
    const active = createAccount("prompt-active", true, 0, 0);
    const next = createAccount("prompt-next", false, 90, 90);
    setCurrentWindowRuntimeAccountId(active.id);
    promptWindowReloadForAccountMock.mockReturnValue(new Promise(() => undefined));
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn(async () => undefined) };
    await expect(maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).resolves.toBe(true);
    await expect(maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).resolves.toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledTimes(2);
    expect(getAutoSwitchRuntimeSnapshot().dashboardNotice?.switchResult).toBe("switched");
  });

  it("reports a cancelled automatic reload as a pending account change", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: (key: string, fallback: unknown) => ["autoSwitchEnabled", "autoSwitchReloadWindowEnabled"].includes(key) ? true : fallback } as never);
    const active = createAccount("cancel-reload-active", true, 0, 0);
    const next = createAccount("cancel-reload-next", false, 90, 90);
    setCurrentWindowRuntimeAccountId(active.id);
    autoReloadWindowForAccountMock.mockResolvedValue(false);
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn(async () => undefined) };
    await expect(maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).resolves.toBe(true);
    expect(getAutoSwitchRuntimeSnapshot().dashboardNotice?.message).toContain("Reload VS Code to apply this account");
    expect(consumeAutoSwitchNotice()).toBeUndefined();
  });

  it.each([
    "manual switch", "automation disabled", "threshold changed", "active locked",
    "candidate disabled", "candidate quota changed", "candidate ownership changed"
  ])("revalidates %s after the final session inspection", async (change) => {
    const settings: Record<string, unknown> = {
      autoSwitchEnabled: true, autoSwitchWaitForSessionsEnabled: true,
      autoSwitchHourlyThreshold: 5, autoSwitchWeeklyThreshold: 0
    };
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: (key: string, fallback: unknown) => settings[key] ?? fallback
    } as never);
    const active = createAccount(`race-active-${change}`, true, 5, 80);
    const next = createAccount(`race-next-${change}`, false, 90, 90);
    let owned = true;
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn(async () => undefined) };
    vi.spyOn(runningSessions, "readRunningCodexSessionIds")
      .mockResolvedValueOnce([])
      .mockImplementationOnce(async () => {
        if (change === "manual switch") { active.isActive = false; next.isActive = true; }
        if (change === "automation disabled") settings.autoSwitchEnabled = false;
        if (change === "threshold changed") settings.autoSwitchHourlyThreshold = 0;
        if (change === "active locked") setAutoSwitchLock(active.id, 5);
        if (change === "candidate disabled") next.enabled = false;
        if (change === "candidate quota changed") next.quotaSummary!.hourlyPercentage = 0;
        if (change === "candidate ownership changed") owned = false;
        return [];
      });
    try {
      expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() }, {
        canUseAccount: () => owned
      })).toBe(false);
      expect(repo.switchAccount).not.toHaveBeenCalled();
    } finally { clearAutoSwitchLock(); }
  });

  it("auto-switches to the candidate with the best usable quota balance", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);

    const active: CodexManagerAccountRecord = {
      id: "active",
      email: "dev@example.com",
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
      lastQuotaAt: Date.now(),
      quotaSummary: createQuotaSummary({ hourly: 90, weekly: 5 })
    };
    const sameEmailButLowerQuota: CodexManagerAccountRecord = {
      id: "same-email-lower-quota",
      email: "dev@example.com",
      accountStructure: "organization",
      isActive: false,
      createdAt: 1,
      updatedAt: 1,
      lastQuotaAt: Date.now(),
      quotaSummary: createQuotaSummary({ hourly: 100, weekly: 30 })
    };
    const bestQuota: CodexManagerAccountRecord = {
      id: "best-quota",
      email: "other@example.com",
      accountStructure: "personal",
      isActive: false,
      createdAt: 1,
      updatedAt: 1,
      lastQuotaAt: Date.now(),
      quotaSummary: createQuotaSummary({ hourly: 80, weekly: 85 })
    };
    const repo = {
      listAccounts: vi.fn(async () => [active, sameEmailButLowerQuota, bestQuota]),
      switchAccount: vi.fn(async () => undefined)
    };
    const view = {
      refresh: vi.fn(),
      markObservedAuthIdentity: vi.fn()
    };

    setCurrentWindowRuntimeAccountId(bestQuota.id);

    const switched = await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, view);

    expect(switched).toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(bestQuota.id, { expectedActiveAccountId: expect.any(String) });
    expect(repo.switchAccount).not.toHaveBeenCalledWith(sameEmailButLowerQuota.id);
  });

  it("uses the 5% hourly and 0% weekly defaults when thresholds are unset", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => (key === "autoSwitchEnabled" ? true : defaultValue)),
      update: vi.fn()
    } as never);

    // Both values are above the real defaults, but below the legacy 20%
    // fallback. This must not trigger an early switch.
    const active = createAccount("default-threshold-active", true, 10, 10);
    const candidate = createAccount("default-threshold-candidate", false, 90, 90);
    const repo = {
      listAccounts: vi.fn(async () => [active, candidate]),
      switchAccount: vi.fn(async () => undefined)
    };

    await expect(
      maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })
    ).resolves.toBe(false);
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("allows a user-triggered Auto Select to use automation-disabled accounts", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: false,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);

    const active = { ...createAccount("active-disabled", true, 90, 5), enabled: false };
    const candidate = { ...createAccount("candidate-disabled", false, 90, 80), enabled: false };
    const repo = {
      listAccounts: vi.fn(async () => [active, candidate]),
      switchAccount: vi.fn(async () => undefined)
    };

    await expect(
      maybeAutoSwitchForActiveQuota(
        repo as unknown as AccountsRepository,
        { refresh: vi.fn() },
        {
          ignoreEnabled: true,
          userInitiated: true
        }
      )
    ).resolves.toBe(true);

    expect(repo.switchAccount).toHaveBeenCalledWith(candidate.id, { expectedActiveAccountId: expect.any(String) });
  });

  it("excludes foreign-owned accounts from background auto switching", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);

    const active = createAccount("active", true, 5, 5);
    const foreignCandidate = createAccount("foreign-candidate", false, 90, 90);
    const repo = {
      listAccounts: vi.fn(async () => [active, foreignCandidate]),
      switchAccount: vi.fn(async () => undefined)
    };
    const canUseAccount = vi.fn((accountId: string) => accountId !== foreignCandidate.id);

    await expect(
      maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() }, { canUseAccount })
    ).resolves.toBe(false);

    expect(canUseAccount).toHaveBeenCalledWith(foreignCandidate.id);
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("does not exclude a capable account just because another local window uses it", async () => {
    vi.mocked(vscode.window.showWarningMessage).mockClear();
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);
    const active = createAccount("parallel-active", true, 5, 5);
    const sharedCandidate = createAccount("parallel-shared", false, 90, 90);
    const repo = {
      listAccounts: vi.fn(async () => [active, sharedCandidate]),
      switchAccount: vi.fn(async () => undefined)
    };
    setCurrentWindowRuntimeAccountId(sharedCandidate.id);

    await expect(
      maybeAutoSwitchForActiveQuota(
        repo as unknown as AccountsRepository,
        { refresh: vi.fn() },
        { canUseAccount: () => true }
      )
    ).resolves.toBe(true);

    expect(repo.switchAccount).toHaveBeenCalledWith(sharedCandidate.id, { expectedActiveAccountId: expect.any(String) });
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalledWith(
      "No account to switch — no capable account has enough quota remaining."
    );
  });

  it("uses weekly quota to break a tie in 5-hour quota", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);

    const active = createAccount("active", true, 90, 5);
    const lowerWeekly = createAccount("lower-weekly", false, 90, 55);
    const higherWeekly = createAccount("higher-weekly", false, 90, 85);
    const repo = {
      listAccounts: vi.fn(async () => [active, lowerWeekly, higherWeekly]),
      switchAccount: vi.fn(async () => undefined)
    };

    setCurrentWindowRuntimeAccountId(higherWeekly.id);
    const switched = await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });

    expect(switched).toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(higherWeekly.id, { expectedActiveAccountId: expect.any(String) });
  });

  it("uses weekly quota before expiry when 5-hour quota is tied", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);

    const active = createAccount("active", true, 90, 5);
    const laterHighWeekly = createAccount("later-high-weekly", false, 90, 95);
    laterHighWeekly.subscriptionActiveUntil = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const soonerLowWeekly = createAccount("sooner-low-weekly", false, 90, 30);
    soonerLowWeekly.subscriptionActiveUntil = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const repo = {
      listAccounts: vi.fn(async () => [active, laterHighWeekly, soonerLowWeekly]),
      switchAccount: vi.fn(async () => undefined)
    };

    setCurrentWindowRuntimeAccountId(soonerLowWeekly.id);
    const switched = await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });

    expect(switched).toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(laterHighWeekly.id, { expectedActiveAccountId: expect.any(String) });
  });

  it("uses monthly quota before expiry for plans without 5-hour or weekly windows", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);

    const active = createAccount("active", true, 90, 5);
    const lowerMonthly = createAccount("lower-monthly", false, 0, 40);
    lowerMonthly.planType = "free";
    lowerMonthly.quotaSummary!.hourlyWindowPresent = false;
    lowerMonthly.quotaSummary!.weeklyWindowMinutes = 43_200;
    lowerMonthly.subscriptionActiveUntil = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const higherMonthly = createAccount("higher-monthly", false, 0, 80);
    higherMonthly.planType = "free";
    higherMonthly.quotaSummary!.hourlyWindowPresent = false;
    higherMonthly.quotaSummary!.weeklyWindowMinutes = 43_200;
    higherMonthly.subscriptionActiveUntil = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const repo = {
      listAccounts: vi.fn(async () => [active, lowerMonthly, higherMonthly]),
      switchAccount: vi.fn(async () => undefined)
    };

    setCurrentWindowRuntimeAccountId(higherMonthly.id);
    const switched = await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });

    expect(switched).toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(higherMonthly.id, { expectedActiveAccountId: expect.any(String) });
  });

  it("ignores the removed hourly quota toggle and auto-switches for a low hourly window", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          hourlyQuotaControlEnabled: false,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);

    const active = createAccount("active", true, 0, 80);
    const candidate = createAccount("candidate", false, 100, 100);
    const repo = {
      listAccounts: vi.fn(async () => [active, candidate]),
      switchAccount: vi.fn(async () => undefined)
    };

    const switched = await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });

    expect(switched).toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith("candidate", { expectedActiveAccountId: expect.any(String) });
  });

  it("auto-switches for a valid hourly threshold when hourly quota control is enabled", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          hourlyQuotaControlEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);

    const active = createAccount("active", true, 0, 80);
    const candidate = createAccount("candidate", false, 100, 100);
    const repo = {
      listAccounts: vi.fn(async () => [active, candidate]),
      switchAccount: vi.fn(async () => undefined)
    };

    const switched = await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });

    expect(switched).toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(candidate.id, { expectedActiveAccountId: expect.any(String) });
  });

  it("prefers a starred candidate before comparing quota balances", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          hourlyQuotaControlEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);

    const active = createAccount("active", true, 0, 80);
    const normal = createAccount("normal", false, 100, 100);
    const starred = createAccount("starred", false, 80, 85);
    starred.queuePriority = true;
    const repo = {
      listAccounts: vi.fn(async () => [active, normal, starred]),
      switchAccount: vi.fn(async () => undefined)
    };

    const switched = await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });

    expect(switched).toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(starred.id, { expectedActiveAccountId: expect.any(String) });
  });

  it("excludes claim-disabled accounts from automatic switching", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          hourlyQuotaControlEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);

    const active = createAccount("active", true, 0, 80);
    const disabledCandidate = createAccount("disabled-candidate", false, 100, 100);
    disabledCandidate.enabled = false;
    const repo = {
      listAccounts: vi.fn(async () => [active, disabledCandidate]),
      switchAccount: vi.fn(async () => disabledCandidate)
    };

    const switched = await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });

    expect(switched).toBe(false);
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("auto reloads the window after auto switch when the setting is enabled", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchReloadWindowEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);

    const active: CodexManagerAccountRecord = {
      id: "active",
      email: "dev@example.com",
      isActive: true,
      createdAt: 1,
      updatedAt: 1,
      lastQuotaAt: Date.now(),
      quotaSummary: createQuotaSummary({ hourly: 90, weekly: 5 })
    };
    const next: CodexManagerAccountRecord = {
      id: "next-account",
      email: "next@example.com",
      isActive: false,
      createdAt: 1,
      updatedAt: 1,
      lastQuotaAt: Date.now(),
      quotaSummary: createQuotaSummary({ hourly: 80, weekly: 85 })
    };
    const repo = {
      listAccounts: vi.fn(async () => [active, next]),
      switchAccount: vi.fn(async () => undefined)
    };
    const view = {
      refresh: vi.fn(),
      markObservedAuthIdentity: vi.fn()
    };

    setCurrentWindowRuntimeAccountId("other-window-account");
    autoReloadWindowForAccountMock.mockResolvedValue(true);

    const switched = await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, view);

    expect(switched).toBe(true);
    expect(handleCodexAppRestartPreferenceMock).toHaveBeenCalledWith({ allowManualPrompt: false });
    expect(autoReloadWindowForAccountMock).toHaveBeenCalledWith(next.id, true);
    expect(consumeAutoSwitchNotice()).toEqual(expect.stringContaining("Codex reloaded"));
    expect(getAutoSwitchRuntimeSnapshot().dashboardNotice?.message).toContain("Codex reloaded");
  });

  it("shows a notification when auto switch succeeds without requiring a reload", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);
    const active = createAccount("active", true, 90, 5);
    const next = createAccount("next", false, 90, 90);
    const repo = {
      listAccounts: vi.fn(async () => [active, next]),
      switchAccount: vi.fn(async () => undefined)
    };
    setCurrentWindowRuntimeAccountId(next.id);

    await expect(
      maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })
    ).resolves.toBe(true);

    expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(
      "Switched to next@example.com. Selected for the best usable quota balance."
    );
    expect(getAutoSwitchRuntimeSnapshot().dashboardNotice).toMatchObject({
      level: "info",
      message: "Switched to next@example.com. Selected for the best usable quota balance."
    });
  });

  it("logs a changed unavailable-candidate decision once without repeated threshold noise", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.mocked(vscode.window.showWarningMessage).mockClear();
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);
    const active = createAccount("active-no-candidate", true, 90, 5);
    const repo = {
      listAccounts: vi.fn(async () => [active]),
      switchAccount: vi.fn(async () => undefined)
    };

    await expect(
      maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })
    ).resolves.toBe(false);

    expect(vscode.window.showWarningMessage).not.toHaveBeenCalledWith(
      "No account to switch — no capable account has enough quota remaining."
    );
    expect(getAutoSwitchRuntimeSnapshot().dashboardNotice?.message).not.toBe(
      "No account to switch — no capable account has enough quota remaining."
    );
    await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });
    expect(info.mock.calls.filter(call => String(call[0]).includes("auto switch threshold reached"))).toHaveLength(0);
    expect(info.mock.calls.filter(call => String(call[0]).includes("automatic account switch deferred"))).toHaveLength(1);

  });

  it.each([false,true])("refreshes a stale candidate before switching, including capacity recovery (%s)", async capacity => {
    vi.spyOn(runningSessions, 'readRunningCodexSessionIds').mockResolvedValue([]);
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          hourlyQuotaControlEnabled: false,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    const active = createAccount("stale-candidate-active", true, 80, 5);
    const candidate = createAccount("stale-candidate", false, 90, 90);
    candidate.lastQuotaAt = Date.now() - 60_000;
    candidate.sessionStartedAt = Date.now();
    const accounts = [active, candidate];
    const tokens: CodexTokens = { idToken: "id", accessToken: "access" };
    const repo = {
      listAccounts: vi.fn(async () => accounts),
      getAccount: vi.fn(async (id: string) => accounts.find((account) => account.id === id)),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async () => {
        candidate.lastQuotaAt = Date.now();
        return candidate;
      }),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined),
      switchAccount: vi.fn(async () => undefined)
    };
    refreshQuotaMock.mockResolvedValue({ quota: candidate.quotaSummary, error: undefined });
    fetchResetCreditsMock.mockResolvedValue({ availableCount: 0, credits: [] });
    setCurrentWindowRuntimeAccountId(candidate.id);

    await expect(
      maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn(), deferHostReload: true }, capacity ? {modelCapacityAccountId:active.id,capacityStillNeeded:()=>true} : {})
    ).resolves.toBe(true);

    expect(repo.getTokens).toHaveBeenCalledWith(candidate.id, { bypassCache: true });
    expect(repo.switchAccount).toHaveBeenCalledWith(candidate.id, expect.objectContaining({ expectedActiveAccountId: expect.any(String) }));
    expect(getAutoSwitchRuntimeSnapshot().dashboardNotice).toMatchObject({ level: "info" });
  });

  it.each([true, false])('selects a verified pending account before checking later accounts with quota warnings=%s', async quotaWarningEnabled => {
    vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({ get: (key: string, fallback: unknown) => ({
      autoSwitchEnabled: true, quotaWarningEnabled, autoSwitchWaitForSessionsEnabled: false,
      autoSwitchWeeklyThreshold: 20
    } as Record<string, unknown>)[key] ?? fallback } as never);
    const active = createAccount('pending-active', true, 80, 0);
    const candidate = createAccount('pending-ready', false, 90, 90);
    const pending = createAccount('pending-later', false, 90, 90);
    for (const account of [candidate, pending]) {
      account.lastQuotaAt = Date.now() - 60_000;
      account.sessionStartedAt = Date.now();
    }
    const accounts = [active, candidate, pending];
    const repo = {
      listAccounts: vi.fn(async () => accounts),
      getAccount: vi.fn(async (id: string) => accounts.find(account => account.id === id)),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async (id: string) => {
        const account = accounts.find(account => account.id === id)!;
        account.lastQuotaAt = Date.now();
        return account;
      }),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined),
      switchAccount: vi.fn(async () => undefined)
    };
    refreshQuotaMock.mockImplementation(async (account: CodexManagerAccountRecord) => ({ quota: account.quotaSummary }));
    fetchResetCreditsMock.mockResolvedValue({ availableCount: 0, credits: [] });
    await expect(maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn(), deferHostReload: true })).resolves.toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(candidate.id, { expectedActiveAccountId: active.id });
    expect(repo.getTokens).not.toHaveBeenCalledWith(pending.id, expect.anything());
  });

  it.each([true, false])('leaves pending quota checks to the sweep during verified-only selection (active fresh=%s)', async fresh => {
    const active = createAccount('verified-active', true, 90, 0);
    const candidate = createAccount('verified-pending', false, 90, 90);
    candidate.lastQuotaAt = 1;
    if (!fresh) active.lastQuotaAt = 1;
    const repo = {
      listAccounts: vi.fn(async () => [active, candidate]),
      getTokens: vi.fn(), switchAccount: vi.fn()
    };
    await expect(maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() }, { verifiedOnly: true })).resolves.toBe(false);
    expect(repo.getTokens).not.toHaveBeenCalled();
    expect(repo.switchAccount).not.toHaveBeenCalled();
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
  });

  it.each([
    { quotaWarningEnabled: true, batch: false, silent: false }, { quotaWarningEnabled: false, batch: false, silent: false },
    { quotaWarningEnabled: true, batch: true, silent: true }, { quotaWarningEnabled: false, batch: true, silent: true },
    { quotaWarningEnabled: true, batch: true, silent: false }, { quotaWarningEnabled: false, batch: true, silent: false }
  ])('switches before later standalone quota checks with warnings=$quotaWarningEnabled batch=$batch silent=$silent', async ({ quotaWarningEnabled, batch, silent }) => {
    const appHost = Object.getOwnPropertyDescriptor(vscode.env, 'appHost');
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({ get: (key: string, fallback: unknown) => ({
      autoSwitchEnabled: true, quotaWarningEnabled, autoSwitchWaitForSessionsEnabled: false,
      autoSwitchRefreshAllBeforeSwitchEnabled: true, autoSwitchWeeklyThreshold: 20
    } as Record<string, unknown>)[key] ?? fallback } as never);
    const active = createAccount('sweep-active', true, 90, 0);
    const candidate = createAccount('sweep-ready', false, 90, 90);
    const pending = createAccount('sweep-later', false, 90, 90);
    candidate.lastQuotaAt = 1;
    pending.lastQuotaAt = 1;
    const accounts = [active, candidate, pending];
    const events: string[] = [];
    const repo = {
      listAccounts: vi.fn(async () => accounts),
      getAccount: vi.fn(async (id: string) => accounts.find(account => account.id === id)),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async (id: string) => {
        const account = accounts.find(account => account.id === id)!;
        account.lastQuotaAt = Date.now();
        return account;
      }),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined),
      switchAccount: vi.fn(async () => {
        events.push('switched');
        active.isActive = false;
        candidate.isActive = true;
      })
    };
    refreshQuotaMock.mockImplementation(async (account: CodexManagerAccountRecord) => {
      events.push(account.id);
      return { quota: account.quotaSummary };
    });
    fetchResetCreditsMock.mockResolvedValue({ availableCount: 0, credits: [] });
    try {
      if (batch) {
        const service = new AccountsCommandService({} as never, repo as never, { refresh: vi.fn() });
        await service.refreshAllQuotas({ silent, forceRefresh: true, respectQuotaCheckGap: false });
      } else {
        await refreshSingleQuota(repo as never, { refresh: vi.fn() }, active.id, { announce: true });
      }
      expect(repo.switchAccount).toHaveBeenCalledTimes(1);
      expect(events).toEqual([active.id, candidate.id, 'switched', pending.id]);
      if (!quotaWarningEnabled) expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
    } finally {
      if (appHost) Object.defineProperty(vscode.env, 'appHost', appHost);
      else Reflect.deleteProperty(vscode.env, 'appHost');
    }
  });

  it("reports an unverified candidate when its stale quota refresh fails", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          hourlyQuotaControlEnabled: false,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    const active = createAccount("unverified-active", true, 80, 5);
    const candidate = createAccount("unverified-candidate", false, 90, 90);
    candidate.lastQuotaAt = Date.now() - 60_000;
    candidate.sessionStartedAt = Date.now();
    const accounts = [active, candidate];
    const repo = {
      listAccounts: vi.fn(async () => accounts),
      getAccount: vi.fn(async (id: string) => accounts.find((account) => account.id === id)),
      getTokens: vi.fn(async () => ({ idToken: "id", accessToken: "access" })),
      switchAccount: vi.fn()
    };
    refreshQuotaMock.mockRejectedValue(new Error("network unavailable"));
    vi.mocked(vscode.window.showWarningMessage).mockClear();

    await expect(
      maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })
    ).resolves.toBe(false);

    expect(repo.switchAccount).not.toHaveBeenCalled();
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalledWith(
      "Auto Select could not verify quota for an available account. Refresh its quota and retry."
    );
    expect(getAutoSwitchRuntimeSnapshot().dashboardNotice?.message).not.toBe(
      "Auto Select could not verify quota for an available account. Refresh its quota and retry."
    );
  });

  it.each([true, false])("refreshes all candidates before auto switching with Quota Warning=%s", async quotaWarningEnabled => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 3 * 60 * 60_000);
    vi.spyOn(vscode.window, 'showWarningMessage').mockResolvedValue(undefined);
    vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({ get: (key: string, fallback: unknown) => ({
      autoSwitchEnabled: true, quotaWarningEnabled, autoSwitchWaitForSessionsEnabled: false,
      autoSwitchRefreshAllBeforeSwitchEnabled: true, autoSwitchWeeklyThreshold: 20,
      autoRefreshMinutes: 60
    } as Record<string, unknown>)[key] ?? fallback } as never);
    const active = createAccount('warning-independent-active', true, 90, 5);
    const candidate = createAccount('warning-independent-next', false, 90, 90);
    const accounts = [active, candidate];
    const repo = {
      listAccounts: vi.fn(async () => accounts), getAccount: vi.fn(async (id: string) => accounts.find(item => item.id === id)),
      getTokens: vi.fn(async () => tokens), updateQuota: vi.fn(async (id: string) => {
        const account = accounts.find(item => item.id === id)!;
        account.lastQuotaAt = Date.now();
        return account;
      }), refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined), switchAccount: vi.fn(async () => {
        active.isActive = false;
        candidate.isActive = true;
      })
    };
    refreshQuotaMock.mockImplementation(async (account: CodexManagerAccountRecord) => ({ quota: account.quotaSummary }));
    fetchResetCreditsMock.mockResolvedValue({ availableCount: 0, credits: [] });
    await refreshSingleQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() }, active.id, { announce: true });
    expect(repo.getTokens).toHaveBeenCalledWith(candidate.id, { bypassCache: true });
    expect(repo.switchAccount).toHaveBeenCalledWith(candidate.id, { expectedActiveAccountId: active.id });
  });

  it("refreshes non-current quotas before a warning selects a switch target", async () => {
    vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue(undefined);
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          quotaWarningEnabled: true,
          quotaWarningThreshold: 20,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20,
          autoSwitchRefreshAllBeforeSwitchEnabled: true,
          autoRefreshMinutes: 60
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);
    const active = createAccount("safety-active", true, 90, 5);
    const candidate = createAccount("safety-candidate", false, 80, 85);
    candidate.lastQuotaAt = Date.now() - 3 * 60 * 60_000;
    const tokens: CodexTokens = { idToken: "id", accessToken: "access" };
    const accounts = [active, candidate];
    const repo = {
      listAccounts: vi.fn(async () => accounts),
      getAccount: vi.fn(async (id: string) => accounts.find((account) => account.id === id)),
      getTokens: vi.fn(async () => tokens),
      updateQuota: vi.fn(async (id: string) => {
        const refreshed = accounts.find((account) => account.id === id)!;
        refreshed.lastQuotaAt = Date.now();
        return refreshed;
      }),
      refreshSubscriptionState: vi.fn(async () => undefined),
      updateResetCreditsSnapshot: vi.fn(async () => undefined),
      switchAccount: vi.fn(async () => undefined)
    };
    refreshQuotaMock.mockImplementation(async (account: CodexManagerAccountRecord) => ({
      quota: account.quotaSummary,
      error: undefined
    }));
    fetchResetCreditsMock.mockResolvedValue({ availableCount: 0, credits: [], nextExpiresAt: undefined });

    await expect(maybeWarnForAccount(repo as unknown as AccountsRepository, active.id)).resolves.toBeUndefined();

    expect(repo.getTokens).toHaveBeenCalledTimes(1);
    expect(repo.getTokens).not.toHaveBeenCalledWith(active.id, { bypassCache: true });
    expect(repo.getTokens).toHaveBeenCalledWith(candidate.id, { bypassCache: true });
    expect(candidate.lastQuotaAt).toBeGreaterThan(Date.now() - 60_000);
    expect(
      vi
        .mocked(vscode.window.showWarningMessage)
        .mock.calls.some((call) => String(call[0]).includes("safety-active@example.com"))
    ).toBe(true);
  });

  it("runs the reset plan when every enabled account is out of quota", async () => {
    vi.mocked(vscode.window.showInformationMessage).mockClear();
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20,
          autoResetEnabled: true,
          autoResetWeeklyThreshold: 10
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);
    const active = createAccount("reset-active", true, 0, 0);
    const resetTarget = createAccount("reset-target", false, 0, 0);
    resetTarget.quotaSummary!.resetCreditsAvailable = 1;
    setCurrentWindowRuntimeAccountId(resetTarget.id);
    const tokens: CodexTokens = { idToken: "id", accessToken: "access" };
    const repo = createResetRepository([active, resetTarget], tokens);
    prepareResetCreditSnapshot();
    refreshQuotaMock.mockResolvedValue({ quota: createQuotaSummary({ hourly: 90, weekly: 90 }), error: undefined });

    await expect(
      maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })
    ).resolves.toBe(true);

    expect(consumeResetCreditMock).toHaveBeenCalledWith("access", undefined, expect.stringMatching(/^cr-/));
    expect(repo.switchAccount).toHaveBeenCalledWith(resetTarget.id, { expectedActiveAccountId: expect.any(String) });
    expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(
      expect.stringContaining("Reset quota for reset-target@example.com")
    );
  });

  it.each([true, false])("resets the active account without switching or reloading (reload setting %s)", async reloadEnabled => {
    vi.mocked(vscode.window.showInformationMessage).mockClear();
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20,
          autoResetEnabled: true,
          autoResetWeeklyThreshold: 10,
          autoSwitchReloadWindowEnabled: reloadEnabled
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);
    const active = createAccount("active-reset", true, 0, 0);
    active.quotaSummary!.resetCreditsAvailable = 1;
    const tokens: CodexTokens = { idToken: "id", accessToken: "active-access" };
    const repo = createResetRepository([active], tokens);
    prepareResetCreditSnapshot();
    refreshQuotaMock.mockResolvedValue({ quota: createQuotaSummary({ hourly: 90, weekly: 90 }), error: undefined });

    await expect(
      maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })
    ).resolves.toBe(true);

    expect(consumeResetCreditMock).toHaveBeenCalledWith("active-access", undefined, expect.stringMatching(/^cr-/));
    expect(repo.switchAccount).not.toHaveBeenCalled();
    expect(reloadWindowNowMock).not.toHaveBeenCalled();
    expect(getAutoSwitchRuntimeSnapshot().dashboardNotice?.message).toContain("staying on the current account");
  });

  it("does not switch to a below-threshold fallback when an active-account reset fails", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20,
          autoResetEnabled: true,
          autoResetWeeklyThreshold: 10
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);
    const active = createAccount("failed-active-reset", true, 0, 0);
    active.quotaSummary!.resetCreditsAvailable = 1;
    const fallback = createAccount("reset-fallback", false, 15, 15);
    const tokens: CodexTokens = { idToken: "id", accessToken: "active-access" };
    const repo = createResetRepository([active, fallback], tokens);
    prepareResetCreditSnapshot();
    consumeResetCreditMock.mockRejectedValueOnce(new Error("reset endpoint unavailable"));

    await expect(
      maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })
    ).resolves.toBe(false);

    expect(repo.switchAccount).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalledWith(expect.stringContaining("Auto switch failed"));
  });

  it("does not switch past a reset candidate to a below-threshold account", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20,
          autoResetEnabled: true,
          autoResetWeeklyThreshold: 10
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);
    const active = createAccount("failed-target-active", true, 0, 0);
    const resetTarget = createAccount("failed-reset-target", false, 0, 0);
    resetTarget.quotaSummary!.resetCreditsAvailable = 1;
    const fallback = createAccount("post-reset-fallback", false, 15, 15);
    const tokens: CodexTokens = { idToken: "id", accessToken: "access" };
    const repo = createResetRepository([active, resetTarget, fallback], tokens);
    prepareResetCreditSnapshot();
    consumeResetCreditMock.mockRejectedValueOnce(new Error("credit already consumed"));

    await expect(
      maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })
    ).resolves.toBe(false);

    expect(repo.switchAccount).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalledWith(expect.stringContaining("Auto switch failed"));
  });

  it("logs automatic switch failures instead of surfacing them", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);
    const active = createAccount("active-failure", true, 90, 5);
    const next = createAccount("next-failure", false, 90, 90);
    const repo = {
      listAccounts: vi.fn(async () => [active, next]),
      switchAccount: vi.fn(async () => {
        throw new Error("lease conflict");
      })
    };

    await expect(
      maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })
    ).resolves.toBe(false);

    expect(vscode.window.showErrorMessage).not.toHaveBeenCalledWith(
      "Auto switch failed: lease conflict. Check the account and retry."
    );
    expect(getAutoSwitchRuntimeSnapshot().dashboardNotice?.message).not.toBe(
      "Auto switch failed: lease conflict. Check the account and retry."
    );
  });

  it.each([true, false])('reports every manual switch failure after a background failure with quota warnings=%s', async quotaWarningEnabled => {
    vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({
      get: (key: string, fallback: unknown) => ({
        autoSwitchEnabled: true, quotaWarningEnabled, autoSwitchWaitForSessionsEnabled: false,
        autoSwitchHourlyThreshold: 20, autoSwitchWeeklyThreshold: 20
      } as Record<string, unknown>)[key] ?? fallback
    } as never);
    const active = createAccount('manual-error-active', true, 0, 0);
    const candidate = createAccount('manual-error-next', false, 90, 90);
    const repo = {
      listAccounts: vi.fn(async () => [active, candidate]),
      switchAccount: vi.fn(async () => { throw new Error(`manual claim conflict ${quotaWarningEnabled}`); })
    };
    const showError = vi.spyOn(vscode.window, 'showErrorMessage').mockResolvedValue(undefined);
    showError.mockClear();
    await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() });
    expect(showError).not.toHaveBeenCalled();
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() }, { userInitiated: true })).resolves.toBe(false);
      expect(showError).toHaveBeenCalledTimes(attempt + 1);
      expect(getAutoSwitchRuntimeSnapshot().dashboardNotice).toMatchObject({ level: 'error', message: expect.stringContaining('manual claim conflict') });
    }
  });

  it("coalesces concurrent auto-switch checks to prevent duplicate switches and reloads", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          autoSwitchReloadWindowEnabled: true,
          autoSwitchHourlyThreshold: 20,
          autoSwitchWeeklyThreshold: 20
        };
        return values[key] ?? defaultValue;
      }),
      update: vi.fn()
    } as never);
    const active = createAccount("active", true, 90, 5);
    const next = createAccount("next", false, 90, 90);
    let releaseSwitch!: () => void;
    const switchGate = new Promise<void>((resolve) => {
      releaseSwitch = resolve;
    });
    const repo = {
      listAccounts: vi.fn(async () => [active, next]),
      switchAccount: vi.fn(async () => switchGate)
    };
    setCurrentWindowRuntimeAccountId("different-runtime-account");
    autoReloadWindowForAccountMock.mockResolvedValue(true);

    const first = maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });
    const second = maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });
    await vi.waitFor(() => expect(repo.switchAccount).toHaveBeenCalledTimes(1));
    releaseSwitch();

    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(repo.switchAccount).toHaveBeenCalledTimes(1);
    expect(autoReloadWindowForAccountMock).toHaveBeenCalledTimes(1);
  });
});

describe("quota warning window validation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("warns for both low hourly and weekly quota because the removed toggle cannot disable hourly warnings", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          quotaWarningEnabled: true,
          hourlyQuotaControlEnabled: false,
          quotaWarningThreshold: 10
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    const showWarning = vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue(undefined);
    showWarning.mockClear();
    const account = createAccount("active", true, 0, 5);
    const target = createAccount("recommended", false, 90, 85);
    const repo = {
      getAccount: vi.fn(async () => account),
      listAccounts: vi.fn(async () => [account, target])
    };

    await maybeWarnForAccount(repo as unknown as AccountsRepository, account.id);

    expect(showWarning).toHaveBeenCalledTimes(2);
    expect(showWarning.mock.calls[0]?.[0]).toContain("active@example.com 5h quota is low: 0%");
    expect(showWarning.mock.calls[0]?.[0]).toContain("Weekly 5% Balance");
    expect(showWarning.mock.calls[0]?.[0]).not.toContain("Switch recommended@example.com");
    expect(showWarning.mock.calls[0]?.slice(1)).toEqual(["Switch recommended@example.com", "Select Account", "Later"]);
  });

  it("shows the same low-quota warning only once until recovery", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          quotaWarningEnabled: true,
          hourlyQuotaControlEnabled: false,
          quotaWarningThreshold: 10
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    const showWarning = vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue(undefined);
    showWarning.mockClear();
    const account = createAccount("single-warning", true, 80, 5);
    const repo = {
      getAccount: vi.fn(async () => account),
      listAccounts: vi.fn(async () => [account])
    };

    await maybeWarnForAccount(repo as unknown as AccountsRepository, account.id);
    await maybeWarnForAccount(repo as unknown as AccountsRepository, account.id);

    expect(showWarning).toHaveBeenCalledTimes(1);
  });

  it("opens the account picker when Select Account is chosen", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          quotaWarningEnabled: true,
          hourlyQuotaControlEnabled: false,
          quotaWarningThreshold: 10
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue("Select Account" as never);
    const executeCommand = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined);
    const account = createAccount("select-account-action", true, 80, 5);
    const repo = {
      getAccount: vi.fn(async () => account),
      listAccounts: vi.fn(async () => [account])
    };

    await maybeWarnForAccount(repo as unknown as AccountsRepository, account.id);
    await vi.waitFor(() => expect(executeCommand).toHaveBeenCalledWith("codexManager.switchAccount"));
  });

  it("switches directly to the recommended account named by the Switch action", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          quotaWarningEnabled: true,
          hourlyQuotaControlEnabled: false,
          quotaWarningThreshold: 10
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue("Switch recommended-action@example.com" as never);
    const executeCommand = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined);
    const account = createAccount("auto-select-action", true, 80, 5);
    const target = createAccount("recommended-action", false, 95, 85);
    target.accountName = "Personal";
    const repo = {
      getAccount: vi.fn(async () => account),
      listAccounts: vi.fn(async () => [account, target])
    };

    await maybeWarnForAccount(repo as unknown as AccountsRepository, account.id);
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
      expect.any(String),
      "Switch recommended-action@example.com",
      "Select Account",
      "Later"
    );
    await vi.waitFor(() => expect(executeCommand).toHaveBeenCalledWith("codexManager.switchAccount", target));
  });

  it("appends the weekly balance to a 5h warning without requiring reset credits", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          quotaWarningEnabled: true,
          hourlyQuotaControlEnabled: true,
          quotaWarningThreshold: 10
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    const showWarning = vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue(undefined);
    const account = createAccount("balance-warning", true, 7, 64);
    const repo = {
      getAccount: vi.fn(async () => account),
      listAccounts: vi.fn(async () => [account])
    };

    await maybeWarnForAccount(repo as unknown as AccountsRepository, account.id);

    expect(showWarning).toHaveBeenCalledWith(
      "balance-warning@example.com 5h quota is low: 7%. Weekly 64% Balance.",
      "Select Account",
      "Later"
    );
  });

  it("shows weekly quota in a 5h warning with Reset and the recommended switch target", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          quotaWarningEnabled: true,
          hourlyQuotaControlEnabled: true,
          quotaWarningThreshold: 10
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    const showWarning = vi
      .spyOn(vscode.window, "showWarningMessage")
      .mockResolvedValue("Reset reset-action@example.com" as never);
    showWarning.mockClear();
    const executeCommand = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined);
    const account = createAccount("reset-action", true, 6, 95);
    account.quotaSummary!.resetCreditsAvailable = 1;
    const target = createAccount("reset-target", false, 80, 90);
    const repo = {
      getAccount: vi.fn(async () => account),
      listAccounts: vi.fn(async () => [account, target])
    };

    await maybeWarnForAccount(repo as unknown as AccountsRepository, account.id);

    expect(showWarning.mock.calls[0]?.[0]).toBe(
      "reset-action@example.com 5h quota is low: 6%. Weekly 95% Balance."
    );
    expect(showWarning.mock.calls[0]?.slice(1)).toEqual([
      "Switch reset-target@example.com",
      "Reset reset-action@example.com",
      "Select Account",
      "Later"
    ]);
    await vi.waitFor(() => expect(executeCommand).toHaveBeenCalledWith("codexManager.consumeResetCredit", account));
  });

  it("does not warn for missing hourly and weekly windows", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          quotaWarningEnabled: true,
          hourlyQuotaControlEnabled: true,
          quotaWarningThreshold: 10
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    const showWarning = vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue(undefined);
    showWarning.mockClear();
    const account = createAccount("missing-windows", true, 0, 0);
    if (account.quotaSummary) {
      account.quotaSummary.hourlyWindowPresent = false;
      account.quotaSummary.weeklyWindowPresent = false;
    }
    const repo = {
      getAccount: vi.fn(async () => account),
      listAccounts: vi.fn(async () => [account])
    };

    await maybeWarnForAccount(repo as unknown as AccountsRepository, account.id);

    expect(showWarning).not.toHaveBeenCalled();
  });

  it("uses a separate weekly warning threshold", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          quotaWarningEnabled: true,
          hourlyQuotaControlEnabled: true,
          quotaWarningThreshold: 10
        };
        return values[key] ?? defaultValue;
      }),
      inspect: vi.fn((key: string) =>
        key === "quotaWarningWeeklyThreshold"
          ? { key: "codexManager.quotaWarningWeeklyThreshold", globalValue: 30, defaultValue: 20 }
          : undefined
      )
    } as never);
    const showWarning = vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue(undefined);
    showWarning.mockClear();
    const account = createAccount("separate-weekly-warning", true, 15, 25);
    const target = createAccount("separate-weekly-target", false, 90, 85);
    const repo = {
      getAccount: vi.fn(async () => account),
      listAccounts: vi.fn(async () => [account, target])
    };

    await maybeWarnForAccount(repo as unknown as AccountsRepository, account.id);

    expect(showWarning).toHaveBeenCalledTimes(1);
    expect(showWarning.mock.calls[0]?.[0]).toContain(
      "separate-weekly-warning@example.com Weekly quota is low: 25%."
    );
    expect(showWarning.mock.calls[0]?.[0]).not.toContain("5h quota");
  });

  it("does not warn from a quota snapshot captured before the account was switched in", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          quotaWarningEnabled: true,
          hourlyQuotaControlEnabled: false,
          quotaWarningThreshold: 10
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    const showWarning = vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue(undefined);
    showWarning.mockClear();
    const account = createAccount("stale-after-switch", true, 80, 5);
    account.lastQuotaAt = 100;
    account.sessionStartedAt = 200;
    const repo = {
      getAccount: vi.fn(async () => account),
      listAccounts: vi.fn(async () => [account])
    };

    await maybeWarnForAccount(repo as unknown as AccountsRepository, account.id);

    expect(showWarning).not.toHaveBeenCalled();
    expect(repo.listAccounts).not.toHaveBeenCalled();
  });

  it("does not auto-switch from a quota snapshot captured before the account was switched in", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          hourlyQuotaControlEnabled: false,
          autoSwitchWeeklyThreshold: 10
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    const account = createAccount("stale-auto-switch", true, 80, 5);
    account.lastQuotaAt = 100;
    account.sessionStartedAt = 200;
    const target = createAccount("stale-auto-target", false, 90, 90);
    const repo = {
      listAccounts: vi.fn(async () => [account, target]),
      switchAccount: vi.fn()
    };

    const switched = await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });

    expect(switched).toBe(false);
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("cancels auto-switch when another switch changes the active account during evaluation", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          hourlyQuotaControlEnabled: false,
          autoSwitchWeeklyThreshold: 10
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    const active = createAccount("auto-race-active", true, 80, 5);
    const target = createAccount("auto-race-target", false, 90, 90);
    const manual = createAccount("manual-race-winner", true, 90, 90);
    const repo = {
      listAccounts: vi
        .fn()
        .mockResolvedValueOnce([active, target])
        .mockResolvedValueOnce([{ ...active, isActive: false }, target, manual]),
      switchAccount: vi.fn()
    };

    const switched = await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });

    expect(switched).toBe(false);
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("cancels auto-switch when the selected account loses quota during evaluation", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          autoSwitchEnabled: true,
          hourlyQuotaControlEnabled: false,
          autoSwitchWeeklyThreshold: 10
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    const active = createAccount("quota-race-active", true, 80, 5);
    const target = createAccount("quota-race-target", false, 90, 90);
    const exhaustedTarget = { ...target, quotaSummary: createQuotaSummary({ hourly: 90, weekly: 0 }) };
    const repo = {
      listAccounts: vi.fn().mockResolvedValueOnce([active, target]).mockResolvedValueOnce([active, exhaustedTarget]),
      switchAccount: vi.fn()
    };

    const switched = await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() });

    expect(switched).toBe(false);
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("cancels a warning when the account becomes inactive before notification display", async () => {
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: vi.fn((key: string, defaultValue?: unknown) => {
        const values: Record<string, unknown> = {
          quotaWarningEnabled: true,
          hourlyQuotaControlEnabled: false,
          quotaWarningThreshold: 10
        };
        return values[key] ?? defaultValue;
      })
    } as never);
    const active = createAccount("warning-race", true, 80, 5);
    const inactive = { ...active, isActive: false };
    const showWarning = vi.spyOn(vscode.window, "showWarningMessage").mockResolvedValue(undefined);
    showWarning.mockClear();
    const repo = {
      getAccount: vi.fn().mockResolvedValueOnce(active).mockResolvedValueOnce(active).mockResolvedValueOnce(inactive),
      listAccounts: vi.fn(async () => [active])
    };

    await maybeWarnForAccount(repo as unknown as AccountsRepository, active.id);

    expect(showWarning).not.toHaveBeenCalled();
  });
});

describe('manual selection lock during automatic quota work', () => {
  afterEach(() => { clearAutoSwitchLock(); vi.restoreAllMocks(); });
  it.each([false, true])('does not switch or redeem reset credits when held (manual Auto Select: %s)', async userInitiated => {
    vi.spyOn(vscode.workspace, 'getConfiguration').mockReturnValue({
      get: (key: string, fallback: unknown) => ['autoSwitchEnabled', 'autoResetEnabled'].includes(key) ? true : fallback
    } as never);
    const active = createAccount('manual-held', true, 0, 0);
    const next = createAccount('manual-ready', false, 90, 90);
    setAutoSwitchLock(active.id, 15);
    const repo = { listAccounts: vi.fn(async () => [active, next]), switchAccount: vi.fn() };
    const resetCalls = consumeResetCreditMock.mock.calls.length;
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() }, { userInitiated })).toBe(false);
    expect(repo.switchAccount).not.toHaveBeenCalled();
    expect(consumeResetCreditMock.mock.calls.length).toBe(resetCalls);
    if (userInitiated) expect(vscode.window.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('active account is locked'));
  });
});

function createAccount(id: string, isActive: boolean, hourly: number, weekly: number): CodexManagerAccountRecord {
  return {
    id,
    email: `${id}@example.com`,
    isActive,
    createdAt: 1,
    updatedAt: 1,
    lastQuotaAt: Date.now(),
    quotaSummary: createQuotaSummary({ hourly, weekly })
  };
}

function createQuotaSummary(values: { hourly: number; weekly: number }) {
  return {
    hourlyPercentage: values.hourly,
    hourlyWindowMinutes: 300,
    hourlyWindowPresent: true,
    weeklyPercentage: values.weekly,
    weeklyWindowMinutes: 10_080,
    weeklyWindowPresent: true,
    codeReviewPercentage: 0
  };
}

function prepareResetCreditSnapshot() {
  fetchResetCreditsMock.mockResolvedValue({ availableCount: 0, credits: [], nextExpiresAt: undefined });
  fetchResetCreditsMock.mockResolvedValueOnce({
    availableCount: 1,
    credits: [{ id: "verified-credit", status: "available" }],
    nextExpiresAt: Math.floor(Date.now() / 1000) + 3600
  });
}

function createResetRepository(accounts: CodexManagerAccountRecord[], tokens: CodexTokens) {
  for (const account of accounts) account.autoResetAllowed ??= true;
  const find = (id: string) => {
    const account = accounts.find((item) => item.id === id);
    if (!account) throw new Error("Account missing in quota fixture");
    return account;
  };
  return {
    listAccounts: vi.fn(async () => accounts),
    getAccount: vi.fn(async (id: string) => find(id)),
    getTokens: vi.fn(async () => tokens),
    updateQuota: vi.fn(
      async (
        id: string,
        quota: CodexManagerAccountRecord["quotaSummary"],
        error?: CodexManagerAccountRecord["quotaError"]
      ) => {
        const account = find(id);
        account.quotaSummary = quota;
        account.quotaError = error;
        account.lastQuotaAt = Date.now();
        return account;
      }
    ),
    refreshSubscriptionState: vi.fn(async () => undefined),
    updateResetCreditsSnapshot: vi.fn(async (id: string, count: number, expiry?: number, ids?: string[]) => {
      const quota = find(id).quotaSummary!;
      quota.resetCreditsAvailable = count;
      quota.resetCreditsNextExpiresAt = expiry;
      quota.resetCreditsAvailableIds = ids ?? [];
    }),
    beginResetCreditAttempt: vi.fn(async (id: string, requestId: string, availableBefore: number) => {
      const account = find(id);
      if (account.resetCreditAttempt) throw new Error("Reset outcome pending");
      account.resetCreditAttempt = { requestId, attemptedAt: Date.now(), availableBefore };
    }),
    completeResetCreditAttempt: vi.fn(async (id: string, requestId: string) => {
      const account = find(id);
      if (account.resetCreditAttempt?.requestId === requestId) delete account.resetCreditAttempt;
    }),
    excludeResetCredit: vi.fn(async () => undefined),
    flush: vi.fn(async () => undefined),
    switchAccount: vi.fn(async () => undefined)
  };
}

describe("shared queue policy revalidation and reset dependencies", () => {
  const tokens: CodexTokens = { idToken: "id", accessToken: "reset-edge-access" };
  let settings: Record<string, unknown>;
  beforeEach(() => {
    clearQuotaCheckCoordination();
    refreshQuotaMock.mockReset();
    fetchResetCreditsMock.mockReset();
    consumeResetCreditMock.mockReset();
    reloadWindowNowMock.mockReset();
    autoReloadWindowForAccountMock.mockReset();
    settings = {
      autoSwitchEnabled: true,
      autoSwitchHourlyThreshold: 5,
      autoSwitchWeeklyThreshold: 0,
      autoResetEnabled: true,
      autoResetWeeklyThreshold: 0
    };
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({
      get: (key: string, fallback?: unknown) => settings[key] ?? fallback
    } as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clearQuotaCheckCoordination();
    consumeAutoSwitchNotice();
    clearAutoSwitchLock();
  });

  it.each(["active", "candidate"])("cancels %s reset when a manual switch occurs during session inspection", async (resetKind) => {
    settings.autoSwitchWaitForSessionsEnabled = true;
    const active = createAccount(`wait-reset-active-${resetKind}`, true, 0, 0);
    const target = createAccount(`wait-reset-target-${resetKind}`, false, 0, 0);
    (resetKind === "active" ? active : target).quotaSummary!.resetCreditsAvailable = 1;
    const repo = createResetRepository([active, target], tokens);
    prepareResetCreditSnapshot();
    vi.spyOn(runningSessions, "readRunningCodexSessionIds").mockResolvedValueOnce([]).mockImplementationOnce(async () => {
      active.isActive = false;
      target.isActive = true;
      return [];
    });
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).toBe(false);
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("cancels an active reset when it is locked during session inspection", async () => {
    settings.autoSwitchWaitForSessionsEnabled = true;
    const active = createAccount("wait-locked-reset", true, 0, 0);
    active.quotaSummary!.resetCreditsAvailable = 1;
    const repo = createResetRepository([active], tokens);
    prepareResetCreditSnapshot();
    vi.spyOn(runningSessions, "readRunningCodexSessionIds").mockResolvedValueOnce([]).mockImplementationOnce(async () => {
      setAutoSwitchLock(active.id, 5);
      return [];
    });
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).toBe(false);
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
  });

  it("cancels a redeemed candidate switch when automation is disabled during final inspection", async () => {
    settings.autoSwitchWaitForSessionsEnabled = true;
    const active = createAccount("wait-redeemed-active", true, 0, 0);
    const target = createAccount("wait-redeemed-target", false, 0, 0);
    target.quotaSummary!.resetCreditsAvailable = 1;
    const repo = createResetRepository([active, target], tokens);
    prepareResetCreditSnapshot();
    refreshQuotaMock.mockResolvedValue({ quota: createQuotaSummary({ hourly: 90, weekly: 90 }), error: undefined });
    vi.spyOn(runningSessions, "readRunningCodexSessionIds").mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockImplementationOnce(async () => {
      settings.autoSwitchEnabled = false;
      return [];
    });
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).toBe(false);
    expect(consumeResetCreditMock).toHaveBeenCalledOnce();
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("keeps a usable current account even when a preferred account has more capacity", async () => {
    const active = createAccount("keep-current", true, 10, 10);
    const preferred = createAccount("preferred-next", false, 90, 90);
    preferred.queuePriority = true;
    const repo = createResetRepository([active, preferred], tokens);
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(repo.switchAccount).not.toHaveBeenCalled();
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
  });

  it("uses a per-account reset opt-in with global reset off after all weekly quota is exhausted", async () => {
    settings.autoResetEnabled = false;
    const active = createAccount('opted-in-active', true, 0, 0);
    active.autoResetAllowed = true; active.quotaSummary!.resetCreditsAvailable = 2;
    const repo = createResetRepository([active], tokens); prepareResetCreditSnapshot();
    refreshQuotaMock.mockResolvedValue({ quota: createQuotaSummary({ hourly: 90, weekly: 90 }), error: undefined });
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).toBe(true);
    expect(consumeResetCreditMock).toHaveBeenCalledOnce(); expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("rechecks the account opt-in after fetching reset credits and consumes nothing if it was revoked", async () => {
    settings.autoResetEnabled = false;
    const active = createAccount('opted-in-revoked', true, 0, 0);
    active.autoResetAllowed = true; active.quotaSummary!.resetCreditsAvailable = 2;
    const repo = createResetRepository([active], tokens);
    fetchResetCreditsMock.mockImplementationOnce(async () => { active.autoResetAllowed = false; return { availableCount: 1, credits: [{ id: 'credit', status: 'available' }], nextExpiresAt: Math.floor(Date.now()/1000) + 3600 }; });
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).toBe(false);
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
  });

  it.each([false, undefined])('global Auto Reset skips accounts without Allow auto reset (%s)', async allowed => {
    const active = createAccount('not-opted-in', true, 0, 0);
    active.quotaSummary!.resetCreditsAvailable = 2;
    const repo = createResetRepository([active], tokens);
    active.autoResetAllowed = allowed;
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).toBe(false);
    expect(fetchResetCreditsMock).not.toHaveBeenCalled();
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
  });

  it('rechecks account reset permission before POST even with global Auto Reset on', async () => {
    const active = createAccount('global-opt-in-revoked', true, 0, 0);
    active.quotaSummary!.resetCreditsAvailable = 2;
    const repo = createResetRepository([active], tokens);
    prepareResetCreditSnapshot();
    repo.beginResetCreditAttempt.mockImplementationOnce(async (_id, requestId, availableBefore) => {
      active.resetCreditAttempt = { requestId, attemptedAt: Date.now(), availableBefore };
      active.autoResetAllowed = false;
    });
    expect(await maybeAutoSwitchForActiveQuota(repo as never, { refresh: vi.fn() })).toBe(false);
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
    expect(repo.completeResetCreditAttempt).toHaveBeenCalledOnce();
  });

  it.each(["autoResetEnabled", "autoSwitchEnabled"])("does not consume resets when %s is off", async (key) => {
    settings[key] = false;
    const active = createAccount(`off-${key}`, true, 0, 0);
    active.quotaSummary!.resetCreditsAvailable = 2;
    const repo = createResetRepository([active], tokens);
    active.autoResetAllowed = false;
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(fetchResetCreditsMock).not.toHaveBeenCalled();
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
  });

  it("does not consume an expired aggregate reset reserve", async () => {
    const active = createAccount("expired-reset", true, 0, 0);
    active.quotaSummary!.resetCreditsAvailable = 2;
    active.quotaSummary!.resetCreditsNextExpiresAt = Math.floor(Date.now() / 1000) - 1;
    const repo = createResetRepository([active], tokens);
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
  });

  it("cancels a planned switch when the current account recovers during evaluation", async () => {
    const active = createAccount("recovered-current", true, 4, 90);
    const target = createAccount("recovered-target", false, 90, 90);
    const repo = createResetRepository([active, target], tokens);
    repo.listAccounts
      .mockImplementationOnce(async () => [active, target])
      .mockImplementationOnce(async () => {
        active.quotaSummary!.hourlyPercentage = 90;
        return [active, target];
      });
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("cancels selection when automatic switching is disabled while the list is being revalidated", async () => {
    const active = createAccount("disable-race-active", true, 4, 90);
    const target = createAccount("disable-race-target", false, 90, 90);
    const repo = createResetRepository([active, target], tokens);
    repo.listAccounts
      .mockImplementationOnce(async () => [active, target])
      .mockImplementationOnce(async () => {
        settings.autoSwitchEnabled = false;
        return [active, target];
      });
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("checks the latest thresholds before switching to a previously eligible target", async () => {
    const active = createAccount("threshold-race-active", true, 4, 90);
    const target = createAccount("threshold-race-target", false, 10, 90);
    const repo = createResetRepository([active, target], tokens);
    repo.listAccounts
      .mockImplementationOnce(async () => [active, target])
      .mockImplementationOnce(async () => {
        settings.autoSwitchHourlyThreshold = 20;
        return [active, target];
      });
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("rechecks account ownership after candidate evaluation", async () => {
    const active = createAccount("ownership-race-active", true, 4, 90);
    const target = createAccount("ownership-race-target", false, 90, 90);
    const repo = createResetRepository([active, target], tokens);
    const canUseAccount = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    expect(
      await maybeAutoSwitchForActiveQuota(
        repo as unknown as AccountsRepository,
        { refresh: vi.fn() },
        { canUseAccount }
      )
    ).toBe(false);
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("cancels reset before POST when Auto Reset is disabled during the durable fence write", async () => {
    const active = createAccount("reset-setting-race", true, 0, 0);
    active.quotaSummary!.resetCreditsAvailable = 1;
    const repo = createResetRepository([active], tokens);
    prepareResetCreditSnapshot();
    repo.beginResetCreditAttempt.mockImplementationOnce(async (_id, requestId, availableBefore) => {
      active.resetCreditAttempt = { requestId, attemptedAt: Date.now(), availableBefore };
      settings.autoResetEnabled = false;
    });
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
    expect(repo.completeResetCreditAttempt).toHaveBeenCalledOnce();
    expect(active.resetCreditAttempt).toBeUndefined();
  });

  it("does not POST a reset when the durable attempt cannot be stored", async () => {
    const active = createAccount("reset-storage-full", true, 0, 0);
    active.quotaSummary!.resetCreditsAvailable = 1;
    const repo = createResetRepository([active], tokens);
    prepareResetCreditSnapshot();
    repo.beginResetCreditAttempt.mockRejectedValueOnce(new Error("reset fence storage full"));
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("retains the durable attempt when post-reset quota verification is offline", async () => {
    const active = createAccount("reset-refresh-offline", true, 0, 0);
    active.quotaSummary!.resetCreditsAvailable = 1;
    const repo = createResetRepository([active], tokens);
    prepareResetCreditSnapshot();
    refreshQuotaMock.mockRejectedValueOnce(new Error("quota verification offline"));
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(consumeResetCreditMock).toHaveBeenCalledOnce();
    expect(active.resetCreditAttempt?.requestId).toMatch(/^cr-/);
    expect(repo.completeResetCreditAttempt).not.toHaveBeenCalled();
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("does not select an account whose reset outcome is still uncertain", async () => {
    const active = createAccount("pending-current", true, 4, 90);
    const target = createAccount("pending-target", false, 90, 90);
    target.resetCreditAttempt = { requestId: "cr-pending", attemptedAt: Date.now(), availableBefore: 1 };
    const repo = createResetRepository([active, target], tokens);
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("keeps reset uncertainty fenced through repeated automatic checks", async () => {
    const active = createAccount("uncertain-reset-active", true, 0, 0);
    active.quotaSummary!.resetCreditsAvailable = 2;
    const repo = createResetRepository([active], tokens);
    prepareResetCreditSnapshot();
    consumeResetCreditMock.mockRejectedValueOnce(new Error("connection closed after POST"));
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(active.resetCreditAttempt?.requestId).toMatch(/^cr-/);
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(consumeResetCreditMock).toHaveBeenCalledOnce();
    expect(repo.completeResetCreditAttempt).not.toHaveBeenCalled();
  });

  it("does not switch to a reset target when a successful POST restores insufficient quota", async () => {
    const active = createAccount("unusable-post-active", true, 0, 0);
    const target = createAccount("unusable-post-target", false, 0, 0);
    target.quotaSummary!.resetCreditsAvailable = 1;
    const repo = createResetRepository([active, target], tokens);
    prepareResetCreditSnapshot();
    refreshQuotaMock.mockResolvedValue({ quota: createQuotaSummary({ hourly: 4, weekly: 90 }), error: undefined });
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(consumeResetCreditMock).toHaveBeenCalledOnce();
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("does not revive a stale weekly value from a partial hourly-only peer snapshot", async () => {
    const active = createAccount("partial-peer-active", true, 4, 90);
    const target = createAccount("partial-peer-target", false, 90, 90);
    target.lastQuotaAt = Date.now() - 2 * 60 * 60_000;
    recordPeerQuotaChecks([
      { id: target.id, email: target.email, lastQuotaAt: Date.now(), metrics: [{ key: "hourly", percentage: 90 }] }
    ]);
    const repo = createResetRepository([active, target], tokens);
    refreshQuotaMock.mockRejectedValue(new Error("offline refresh"));
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(repo.switchAccount).not.toHaveBeenCalled();
    expect(target.lastQuotaAt).toBeLessThan(Date.now() - 60 * 60_000);
  });

  it("keeps an in-flight pre-reset response from overwriting account quota", async () => {
    const account = createAccount("scheduled-reset", false, 0, 85);
    const repo = createResetRepository([account], tokens);
    const quotaResetAt = Date.now() - 1_000;
    const quota = createQuotaSummary({ hourly: 100, weekly: 85 });
    refreshQuotaMock.mockResolvedValueOnce({ quota, requestStartedAt: quotaResetAt - 1 });
    await expect(refreshSingleQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() }, account.id,
      { announce: false, forceRefresh: true, warnQuota: false, quotaResetAt })).rejects.toThrow("before the scheduled reset");
    expect(repo.updateQuota).not.toHaveBeenCalled();
    refreshQuotaMock.mockResolvedValueOnce({ quota, requestStartedAt: quotaResetAt });
    fetchResetCreditsMock.mockResolvedValueOnce({ availableCount: 0, credits: [] });
    await refreshSingleQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() }, account.id,
      { announce: false, forceRefresh: true, warnQuota: false, quotaResetAt });
    expect(account.quotaSummary?.hourlyPercentage).toBe(100);
  });

  it("invalidates reset reserves and preserves an uncertain attempt when reserve GET fails after fresh quota", async () => {
    const active = createAccount("pending-reserve-get-failed", true, 0, 0);
    active.resetCreditAttempt = { requestId: "cr-reserve-uncertain", attemptedAt: Date.now() - 1000, availableBefore: 1 };
    const repo = createResetRepository([active], tokens);
    const quota = { ...createQuotaSummary({ hourly: 90, weekly: 90 }), resetCreditsAvailable: 1,
      resetCreditsAvailableIds: ["old-reserve"], resetCreditsExcludedIds: ["rejected-credit"] };
    refreshQuotaMock.mockImplementationOnce(async () => ({ quota, requestStartedAt: Date.now() }));
    fetchResetCreditsMock.mockRejectedValueOnce(new Error("reserve GET offline"));
    await refreshSingleQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() }, active.id,
      { announce: false, forceRefresh: true, warnQuota: false });
    expect(active.quotaSummary!.hourlyPercentage).toBe(90);
    expect(active.quotaSummary!.resetCreditsAvailable).toBe(0);
    expect(active.quotaSummary!.resetCreditsAvailableIds).toEqual([]);
    expect(active.quotaSummary!.resetCreditsExcludedIds).toEqual(["rejected-credit"]);
    expect(active.resetCreditAttempt?.requestId).toBe("cr-reserve-uncertain");
    expect(repo.completeResetCreditAttempt).not.toHaveBeenCalled();
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
  });

  it("reconciles an uncertain attempt only after fresh quota and a verified reduced reserve count", async () => {
    const active = createAccount("pending-reserve-reconciled", true, 0, 0);
    active.resetCreditAttempt = { requestId: "cr-reserve-verified", attemptedAt: Date.now() - 1000, availableBefore: 1 };
    const repo = createResetRepository([active], tokens);
    refreshQuotaMock.mockImplementationOnce(async () => ({
      quota: createQuotaSummary({ hourly: 90, weekly: 90 }), requestStartedAt: Date.now()
    }));
    fetchResetCreditsMock.mockResolvedValueOnce({ availableCount: 0, credits: [] });
    await refreshSingleQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() }, active.id,
      { announce: false, forceRefresh: true, warnQuota: false });
    expect(repo.completeResetCreditAttempt).toHaveBeenCalledWith(active.id, "cr-reserve-verified");
    expect(active.resetCreditAttempt).toBeUndefined();
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
  });

  it("uses a complete fresh peer snapshot without fetching the same quota again", async () => {
    const active = createAccount("complete-peer-active", true, 4, 90);
    const target = createAccount("complete-peer-target", false, 90, 90);
    target.lastQuotaAt = Date.now() - 2 * 60 * 60_000;
    recordPeerQuotaChecks([
      {
        id: target.id,
        email: target.email,
        lastQuotaAt: Date.now(),
        metrics: [
          { key: "hourly", percentage: 90 },
          { key: "weekly", percentage: 90 }
        ]
      }
    ]);
    const repo = createResetRepository([active, target], tokens);
    setCurrentWindowRuntimeAccountId(target.id);
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(target.id, { expectedActiveAccountId: expect.any(String) });
    expect(refreshQuotaMock).not.toHaveBeenCalled();
    setCurrentWindowRuntimeAccountId(undefined);
  });

  it("does not promote quota from another workspace belonging to the same email", async () => {
    const active = createAccount("other-workspace-active", true, 4, 90);
    const target = createAccount("other-workspace-target", false, 90, 90);
    target.accountId = "local-workspace";
    target.lastQuotaAt = Date.now() - 2 * 60 * 60_000;
    recordPeerQuotaChecks([
      {
        id: "remote-other-workspace",
        email: target.email,
        accountId: "foreign-workspace",
        lastQuotaAt: Date.now(),
        metrics: [
          { key: "hourly", percentage: 90 },
          { key: "weekly", percentage: 90 }
        ]
      }
    ]);
    const repo = createResetRepository([active, target], tokens);
    refreshQuotaMock.mockRejectedValueOnce(new Error("local workspace offline"));
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(
      false
    );
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("invalidates reset reserves when a quota refresh cannot verify their snapshot", async () => {
    const active = createAccount("reset-snapshot-offline", true, 90, 90);
    active.quotaSummary!.resetCreditsAvailable = 2;
    active.resetCreditAttempt = { requestId: "uncertain", attemptedAt: Date.now() - 1000, availableBefore: 2 };
    const repo = createResetRepository([active], tokens);
    refreshQuotaMock.mockResolvedValueOnce({ quota: active.quotaSummary, requestStartedAt: Date.now() });
    fetchResetCreditsMock.mockRejectedValueOnce(new Error("reset snapshot offline"));
    await refreshSingleQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() }, active.id, {
      announce: false,
      forceRefresh: true,
      warnQuota: false
    });
    expect(active.quotaSummary!.resetCreditsAvailable).toBe(0);
    expect(active.resetCreditAttempt).toBeDefined();
    expect(repo.completeResetCreditAttempt).not.toHaveBeenCalled();
  });

  it("accepts a verified hourly-only replacement for an exhausted long-window account", async () => {
    const active = createAccount("long-exhausted", true, 90, 0);
    const target = createAccount("hourly-only-alternative", false, 90, 0);
    target.quotaSummary!.weeklyWindowPresent = false;
    target.quotaSummary!.weeklyWindowMinutes = undefined;
    const repo = createResetRepository([active, target], tokens);
    setCurrentWindowRuntimeAccountId(target.id);
    expect(await maybeAutoSwitchForActiveQuota(repo as unknown as AccountsRepository, { refresh: vi.fn() })).toBe(true);
    expect(repo.switchAccount).toHaveBeenCalledWith(target.id, { expectedActiveAccountId: expect.any(String) });
    setCurrentWindowRuntimeAccountId(undefined);
  });
});
