import { afterEach, expect, it, vi } from "vitest";
const fixture = vi.hoisted(() => ({ registrations: [] as string[], recovery: undefined as undefined | (() => Promise<boolean>), resume: vi.fn(), publish: vi.fn(), canUse: undefined as undefined | ((id: string) => boolean), encrypted: false,
  handlers: new Map<string, (...args: any[]) => unknown>(), refreshQuota: vi.fn().mockResolvedValue(undefined), refreshAll: vi.fn().mockResolvedValue(undefined) }));
function disposable(name: string) { fixture.registrations.push(name); return { dispose: vi.fn() }; }
vi.mock("vscode", () => ({ commands: { registerCommand: vi.fn((name, handler) => { fixture.handlers.set(name, handler); return { dispose: vi.fn() }; }) } }));
vi.mock("../src/infrastructure/config/extensionSettings", () => ({ isRuntimeModuleEnabled: () => true, assertRuntimeModuleEnabled: () => undefined, getCodexManagerConfiguration: () => ({ get: (key: string, fallback: unknown) => key === "encryptedSyncEnabled" ? fixture.encrypted : fallback }), normalizeAutoRefreshMinutes: (value: number) => value, getAutoRefreshMinutes: () => 10, getAutoRefreshCurrentMinutes: () => 1 }));
vi.mock("../src/presentation/workbench/autoSwitchState", () => ({ initAutoSwitchRuntimeState: () => disposable("locks") }));
vi.mock("../src/presentation/workbench/schedulerRegistration", () => ({
  registerAutoRefreshScheduler: (options: { canRefreshAccount: () => boolean }) => { fixture.canUse = options.canRefreshAccount; return disposable("quota"); },
  registerTokenRefreshScheduler: () => disposable("tokens")
}));
vi.mock("../src/services/sessionRecording", () => ({ registerSessionRecording: () => disposable("recording") }));
vi.mock("../src/services/codexSessionQueue", () => ({ registerCodexSessionQueue: () => disposable("queue") }));
vi.mock("../src/services/codexGoalContinuation", () => ({ registerCodexGoalContinuation: () => disposable("goals") }));
vi.mock('../src/services/completedGoalCleanup', () => ({ registerCompletedGoalCleanup: () => disposable('completed-goals') }));
vi.mock('../src/services/storageMaintenance', () => ({ registerStorageMaintenance: () => disposable('storage-maintenance') }));
vi.mock('../src/services/standaloneCapacityRetry', () => ({ registerStandaloneCapacityRetry: () => disposable('capacity-retry') }));
vi.mock("../src/services/workspaceTools", () => ({ registerWorkspaceTerminalMonitoring: () => disposable("terminals") }));
vi.mock("../src/services/modelCapacitySwitch", () => ({ registerModelCapacitySwitch: () => disposable("capacity") }));
vi.mock("../src/services/standaloneQuotaRecovery", () => ({ registerStandaloneQuotaRecovery: () => disposable("quota-recovery") }));
vi.mock("../src/services/quotaRecoveryAutoResume", () => ({ registerQuotaRecoveryAutoResume: () => disposable("switch-recovery") }));
vi.mock('../src/application/accounts/quota', () => ({
  maybeAutoSwitchForActiveQuota: vi.fn().mockResolvedValue(true),
  prepareAccountForAutoResume: vi.fn(async (repo: { listAccounts: () => Promise<any[]> }, _view: unknown, canUse?: (id: string) => boolean) => {
    const account = (await repo.listAccounts()).find(item => item.isActive);
    return Boolean(account && account.enabled !== false &&
      (canUse?.(account.id) ?? true) && !account.resetCreditAttempt && !account.quotaError &&
      account.quotaSummary && (account.quotaSummary.hourlyPercentage ?? 0) > 0 &&
      (account.lastQuotaAt ?? 0) > Date.now() - 30 * 60_000);
  })
}));
vi.mock("../src/services/codexSessionAutoResume", () => ({
  registerCodexSessionAutoResumeTracking: () => disposable("tracking"), resumePersistedCodexSessions: fixture.resume,
  scheduleCodexSessionAutoResume: (start: (signal: AbortSignal) => Promise<boolean>) => { fixture.recovery = () => start(new AbortController().signal); return disposable("recovery"); },
  formatAutoResumeResult: () => "Recovery checked."
}));
vi.mock("../src/services/dashboardRealtime", () => ({ publishDashboardRealtime: fixture.publish }));
vi.mock("../src/utils/persistentLog", () => ({ recordPersistentEvent: vi.fn(), toLogRef: (value: string | undefined) => value ? `ref:${value}` : undefined }));
vi.mock("../src/application/accounts/commandService", () => ({ AccountsCommandService: class { refreshQuota = fixture.refreshQuota; refreshAllQuotas = fixture.refreshAll; } }));
vi.mock("../src/services/codexSessionResume", () => ({ resolveCodexHome: () => "/node-home" }));
import { registerNodeBackgroundServices } from "../src/services/nodeBackgroundServices";
afterEach(() => { fixture.registrations = []; fixture.encrypted = false; fixture.handlers.clear(); vi.clearAllMocks(); });
it("registers the existing queue, recording, recovery, quota and token services", async () => {
  const context = { subscriptions: [], workspaceState: { update: vi.fn().mockResolvedValue(undefined) } };
  const listAccounts = vi.fn(async () => [{ id: "active", isActive: true, lastQuotaAt: Date.now(), quotaSummary: { hourlyPercentage: 50, hourlyWindowPresent: true, hourlyWindowMinutes: 300 } }]);
  registerNodeBackgroundServices(context as never, { listAccounts } as never, { publishLocalStateChange: vi.fn() } as never);
  expect(fixture.registrations).toEqual(["locks", "terminals", "recording", "queue", "goals", 'completed-goals', 'storage-maintenance', 'capacity-retry', "tracking", "capacity", "quota-recovery", "switch-recovery", "quota", "tokens", "recovery"]);
  expect(context.subscriptions).toHaveLength(9);
  fixture.resume.mockResolvedValue({ failed: [] });
  await expect(fixture.recovery!()).resolves.toBe(false);
  fixture.resume.mockResolvedValue({ failed: ["unconfirmed"] });
  await expect(fixture.recovery!()).resolves.toBe("saved-session-recovery-incomplete");
  fixture.resume.mockResolvedValue({ failed: [{ held: "original-runtime-required" }] });
  await expect(fixture.recovery!()).resolves.toBe(false);
  expect(context.workspaceState.update).toHaveBeenCalledWith('codexManager.quotaRecovery:/node-home', true);
  expect(fixture.publish).not.toHaveBeenCalled();
  expect(fixture.refreshAll).toHaveBeenCalledWith({ silent: true, forceRefresh: true, respectQuotaCheckGap: false });
  await fixture.handlers.get('codexManager.refreshQuota')!({ id: 'manual' });
  expect(fixture.refreshQuota).toHaveBeenCalledWith({ id: 'manual' });
  await fixture.handlers.get('codexManager.refreshAllQuotas')!({ silent: false });
  expect(fixture.refreshAll).toHaveBeenLastCalledWith({ silent: false });
  expect(fixture.canUse!('local')).toBe(true);
  fixture.encrypted = true;
  expect(fixture.canUse!('local')).toBe(false);
});

it('retains shared claim checks instead of disabling all accounts in standalone', () => {
  const canUse = vi.fn(id => id === 'owned-here');
  registerNodeBackgroundServices({ subscriptions: [] } as never, {} as never, { publishLocalStateChange: vi.fn() } as never, canUse);
  expect(fixture.canUse!('owned-here')).toBe(true);
  expect(fixture.canUse!('foreign')).toBe(false);
});

it.each(['none', 'empty', 'exhausted', 'failed-refresh', 'stale', 'disabled', 'foreign', 'resetting'])('retains startup recovery while the account is unavailable: %s', async scenario => {
  const account = { id: 'active', isActive: true, enabled: scenario !== 'disabled', lastQuotaAt: scenario === 'stale' ? 1 : Date.now(), quotaError: scenario === 'failed-refresh' ? { message: 'Offline' } : undefined, resetCreditAttempt: scenario === 'resetting' ? {} : undefined, quotaSummary: scenario === 'empty' ? undefined : { hourlyPercentage: scenario === 'exhausted' ? 0 : 50, hourlyWindowPresent: true, hourlyWindowMinutes: 300 } };
  const update = vi.fn().mockResolvedValue(undefined);
  registerNodeBackgroundServices({ subscriptions: [], workspaceState: { update } } as never, { listAccounts: async () => scenario === 'none' ? [] : [account] } as never, { publishLocalStateChange: vi.fn() } as never, () => scenario !== 'foreign');
  expect(await fixture.recovery!()).toBe("account-not-ready");
  expect(update).toHaveBeenCalledWith('codexManager.quotaRecovery:/node-home', true);
  expect(fixture.resume).not.toHaveBeenCalled(); expect(fixture.publish).not.toHaveBeenCalled();
});

it('rechecks startup recovery as soon as account claims are initialized', async () => {
  fixture.encrypted = true;
  const account = { id: 'active', isActive: true, enabled: true, lastQuotaAt: Date.now(), quotaSummary: { hourlyPercentage: 50, hourlyWindowPresent: true, hourlyWindowMinutes: 300 } };
  const update = vi.fn().mockResolvedValue(undefined);
  let ready = false;
  let finish!: (ready: boolean) => void;
  const claims = new Promise<boolean>(resolve => { finish = resolve; });
  registerNodeBackgroundServices({ subscriptions: [], workspaceState: { update } } as never, { listAccounts: async () => [account] } as never, { publishLocalStateChange: vi.fn() } as never, () => ready, claims);
  fixture.resume.mockResolvedValue({ failed: [] });
  const recovery = fixture.recovery!();
  await Promise.resolve();
  expect(fixture.resume).not.toHaveBeenCalled();
  ready = true;
  finish(true);
  await expect(recovery).resolves.toBe(false);
  expect(fixture.resume).toHaveBeenCalledOnce();
  expect(update).not.toHaveBeenCalledWith('codexManager.quotaRecovery:/node-home', true);
});
