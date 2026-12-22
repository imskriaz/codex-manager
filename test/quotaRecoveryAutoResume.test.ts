import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ExtensionContext } from "vscode";
import type { AccountsRepository } from "../src/storage";
import type { CodexManagerAccountRecord } from "../src/core/types";
import * as vscode from 'vscode';
import { createAutoQueuePolicy } from '../src/domain/autoQueuePolicy';

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  switchEnabled: vi.fn(),
  policy: vi.fn(),
  home: vi.fn(),
  capture: vi.fn(),
  resume: vi.fn(),
  needsReload: vi.fn(),
  notice: vi.fn(),
  subscribe: vi.fn(),
  stopStorage: vi.fn(), liveListener: undefined as undefined | ((message: any) => void)
}));
vi.mock('../src/storage/sqliteState', () => ({ getSqliteStateStore: () => ({ subscribe: mocks.subscribe }) }));
vi.mock('../src/services/sessionRecording', () => ({ readRecordedSessionAccount: vi.fn() }));
vi.mock("../src/infrastructure/config/extensionSettings", async original => ({
  ...await original<typeof import("../src/infrastructure/config/extensionSettings")>(),
  isRuntimeModuleEnabled: () => true, assertRuntimeModuleEnabled: () => undefined, isAutoResumeEnabled: mocks.enabled, getCodexManagerConfiguration: () => ({ get: mocks.switchEnabled })
}));
vi.mock("../src/services/codexSessionResume", () => ({ resolveCodexHome: mocks.home }));
vi.mock("../src/services/codexSessionAutoResume", () => ({
  isAutoResumeAvailable: mocks.enabled,
  persistRunningCodexSessions: mocks.capture,
  resumePersistedCodexSessions: mocks.resume,
  formatAutoResumeResult: () => "Recovered unfinished conversations."
}));
vi.mock("../src/presentation/workbench/windowRuntimeAccount", () => ({
  needsWindowReloadForAccount: mocks.needsReload
}));
vi.mock("../src/services/dashboardRealtime", () => ({ publishDashboardRealtime: mocks.notice, subscribeDashboardRealtime: (listener: typeof mocks.liveListener) => { mocks.liveListener = listener; return () => { mocks.liveListener = undefined; }; } }));
vi.mock("../src/application/accounts/autoQueueOrder", async () => {
  return {
    getAccountAutoQueuePolicy: mocks.policy,
    toAutoQueueOrderValue: (account: CodexManagerAccountRecord) => ({
      lastQuotaAt: account.lastQuotaAt,
      sessionStartedAt: account.sessionStartedAt,
      windows: [
        { percentage: account.quotaSummary?.hourlyPercentage },
        { percentage: account.quotaSummary?.weeklyPercentage }
      ]
    })
  };
});
import { registerQuotaRecoveryAutoResume } from "../src/services/quotaRecoveryAutoResume";
import { recordAccountQuotaCheck } from "../src/services/quotaCheckCoordination";
import { readRecordedSessionAccount } from '../src/services/sessionRecording';
import * as diagnostics from "../src/utils/persistentLog";
import * as standaloneQuota from "../src/services/standaloneQuotaState";
import { recordAutoSwitchReason } from "../src/presentation/workbench/autoSwitchState";
import { fireSqliteConfigurationChanges } from "../src/storage/configurationEvents";

let account: CodexManagerAccountRecord, saved: Map<string, unknown>, context: ExtensionContext;
let read: ReturnType<typeof vi.fn>, write: ReturnType<typeof vi.fn>, allowed: ReturnType<typeof vi.fn>;
const services: Array<{ dispose(): void }> = [];
const start = () => {
  const service = registerQuotaRecoveryAutoResume(
    context,
    { listAccounts: read } as unknown as AccountsRepository,
    allowed
  );
  services.push(service);
  return service;
};
const flush = () => vi.advanceTimersByTimeAsync(0);
const tick = async () => { recordAccountQuotaCheck(account); await vi.advanceTimersByTimeAsync(5_000); };
const recover = () => {
  account = {
    ...account,
    lastQuotaAt: Date.now(),
    quotaSummary: {
      hourlyPercentage: 90,
      weeklyPercentage: 80,
      hourlyWindowPresent: true,
      weeklyWindowPresent: true,
      hourlyWindowMinutes: 300,
      weeklyWindowMinutes: 10080
    }
  };
};

it('supplies the current-runtime fallback only with fresh quota and matching account credentials', async () => {
  const original = Object.getOwnPropertyDescriptor(vscode.env, 'appHost');
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  const tokens = { accessToken: 'access', idToken: 'identity' };
  const auth = vi.spyOn(standaloneQuota, 'readStandaloneQuotaAuth').mockResolvedValue(standaloneQuota.standaloneQuotaTokenBinding(tokens));
  try {
    saved.set('codexManager.quotaRecovery:test-home', true);
    recover();
    const getTokens = vi.fn(async () => tokens);
    mocks.resume.mockImplementationOnce(async (_context, _open, _close, ready, verifyQuotaFallback) => {
      expect(await ready()).toBe(true);
      expect(await verifyQuotaFallback()).toBe(true);
      auth.mockResolvedValue('another-auth');
      expect(await verifyQuotaFallback()).toBe(false);
      return { attempted: 1, opened: 1, failed: [] };
    });
    services.push(registerQuotaRecoveryAutoResume(context, { listAccounts: read, getTokens } as unknown as AccountsRepository,
      allowed, undefined, { observeRejectedTurns: false }));
    await flush();
    expect(getTokens).toHaveBeenCalledWith('active', { bypassCache: true });
    expect(saved.get('codexManager.quotaRecovery:test-home')).toBeUndefined();
  } finally {
    auth.mockRestore();
    if (original) Object.defineProperty(vscode.env, 'appHost', original);
    else Reflect.deleteProperty(vscode.env, 'appHost');
  }
});

it('captures a confirmed standalone quota rejection even when no running-session snapshot was saved', async () => {
  const original = Object.getOwnPropertyDescriptor(vscode.env, 'appHost');
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  const dedicated = vi.spyOn(standaloneQuota, 'hasPendingStandaloneQuotaRecovery').mockReturnValueOnce(true).mockReturnValue(false);
  try {
    recover();
    services.push(registerQuotaRecoveryAutoResume(context, { listAccounts: read } as unknown as AccountsRepository,
      allowed, undefined, { observeRejectedTurns: false }));
    await flush();
    const reject = (sessionId: string, error: string) => mocks.liveListener?.({
      type: 'dashboard:codex-session-live',
      state: { sessionId, streamId: sessionId, status: 'failed', error }
    });
    reject('capacity', 'Selected model is at capacity');
    reject('dedicated', 'You have hit your usage limit');
    await flush();
    expect(mocks.capture).not.toHaveBeenCalled();
    reject('interrupted', 'You have hit your usage limit');
    await flush();
    expect(mocks.capture.mock.calls.some(([, readSaved]) => typeof readSaved === 'function')).toBe(true);
    const [, readSaved] = mocks.capture.mock.calls.find(([, readSaved]) => typeof readSaved === 'function')!;
    await expect(readSaved()).resolves.toEqual(['interrupted']);
  } finally {
    dedicated.mockRestore();
    if (original) Object.defineProperty(vscode.env, 'appHost', original);
    else Reflect.deleteProperty(vscode.env, 'appHost');
  }
});

it('rechecks a held writer without requiring a new turn event', async () => {
  saved.set('codexManager.quotaRecovery:test-home', true);
  recover();
  mocks.resume.mockResolvedValueOnce({ attempted: 1, opened: 0, failed: [{ sessionId: 'held', message: 'Writer is busy', held: 'writer-release-pending' }] });
  start();
  await flush();
  await vi.advanceTimersByTimeAsync(4_999);
  expect(mocks.resume).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  expect(mocks.resume).toHaveBeenCalledTimes(2);
});

it.each([true, false])('checks a committed switch before an account poll and respects Auto Resume enabled=%s', async enabled => {
  recover();
  account = { ...account, id: 'replacement' };
  mocks.enabled.mockReturnValue(enabled);
  const log = vi.spyOn(diagnostics, 'recordPersistentEvent');
  try {
    start();
    recordAutoSwitchReason({
      fromAccountId: 'previous', toAccountId: 'replacement', fromEmail: 'previous@example.com', toEmail: 'replacement@example.com',
      trigger: 'hourly', matchedRules: ['quota'], hourlyThreshold: 10, weeklyThreshold: 10, createdAt: Date.now()
    });
    await flush();
    expect(mocks.resume).toHaveBeenCalledTimes(enabled ? 1 : 0);
    if (!enabled) expect(log).toHaveBeenCalledWith('debug', 'auto-resume', 'Quota recovery blocked', expect.objectContaining({ reason: 'auto-resume-disabled' }));
  } finally { log.mockRestore(); }
});

it('updates a pending post-switch delay when the user changes the setting', async () => {
  let delaySeconds = 30;
  mocks.switchEnabled.mockImplementation((key, fallback) => key === 'autoResumeDelaySeconds' ? delaySeconds : fallback);
  recover();
  start();
  await flush();
  account = { ...account, id: 'replacement' };
  recordAutoSwitchReason({
    fromAccountId: 'active', toAccountId: 'replacement', fromEmail: '', toEmail: '',
    trigger: 'hourly', matchedRules: ['quota'], hourlyThreshold: 10, weeklyThreshold: 10, createdAt: Date.now()
  });
  await vi.advanceTimersByTimeAsync(2_000);
  expect(mocks.resume).not.toHaveBeenCalled();
  delaySeconds = 3;
  fireSqliteConfigurationChanges(['autoResumeDelaySeconds']);
  await vi.advanceTimersByTimeAsync(999);
  expect(mocks.resume).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(mocks.resume).toHaveBeenCalledOnce();
});

it('honors the resumption delay when storage sees the new account before the switch event', async () => {
  mocks.switchEnabled.mockImplementation((key, fallback) => key === 'autoResumeDelaySeconds' ? 3 : fallback);
  recover();
  start();
  await flush();
  account = { ...account, id: 'replacement', sessionStartedAt: Date.now(), lastQuotaAt: Date.now() };
  recordAccountQuotaCheck(account);
  await vi.advanceTimersByTimeAsync(2_999);
  expect(mocks.resume).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(mocks.resume).toHaveBeenCalledOnce();
});

it('rechecks retained recovery when account claims become ready', async () => {
  let finish!: (ready: boolean) => void;
  const accountClaimsReady = new Promise<boolean>(resolve => { finish = resolve; });
  allowed.mockReturnValue(false);
  recover();
  saved.set('codexManager.quotaRecovery:test-home', true);
  services.push(registerQuotaRecoveryAutoResume(context, { listAccounts: read } as unknown as AccountsRepository,
    allowed, undefined, { accountClaimsReady }));
  await flush();
  expect(mocks.resume).not.toHaveBeenCalled();
  allowed.mockReturnValue(true);
  finish(true);
  await flush();
  expect(mocks.resume).toHaveBeenCalledOnce();
});

it("holds an original-runtime recovery once despite repeated storage changes and rechecks after new turn evidence", async () => {
  const key = "codexManager.quotaRecovery:test-home";
  saved.set(key, true);
  recover();
  mocks.resume.mockResolvedValueOnce({ attempted: 1, opened: 0, failed: [
    { sessionId: "held", message: "Original runtime required", held: "original-runtime-required" }
  ] });
  const log = vi.spyOn(diagnostics, "recordPersistentEvent");
  try {
    start();
    await flush();
    const changed = mocks.subscribe.mock.calls[0]![1] as (topics: Set<string>) => void;
    for (let i = 0; i < 8; i++) { changed(new Set(["accounts"])); await flush(); }
    await vi.advanceTimersByTimeAsync(300_000);
    expect(mocks.resume).toHaveBeenCalledOnce();
    expect(saved.get(key)).toBe(true);
    expect(log.mock.calls.filter(call => call[2] === "Quota recovery blocked")).toEqual([
      ["debug", "auto-resume", "Quota recovery blocked", expect.objectContaining({ reason: "waiting-for-original-runtime-or-dedicated-recovery" })]
    ]);
    mocks.liveListener?.({ type: "dashboard:codex-session-live", state: { sessionId: "held", status: "running" } });
    await flush();
    expect(mocks.resume).toHaveBeenCalledTimes(2);
    expect(saved.get(key)).toBeUndefined();
  } finally { log.mockRestore(); }
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-31T00:00:00Z"));
  saved = new Map();
  for (const mock of Object.values(mocks)) if (vi.isMockFunction(mock)) mock.mockReset();
  mocks.enabled.mockReturnValue(true);
  mocks.switchEnabled.mockReturnValue(true);
  mocks.policy.mockImplementation(() => createAutoQueuePolicy());
  mocks.home.mockReturnValue("test-home");
  mocks.needsReload.mockReturnValue(false);
  mocks.capture.mockResolvedValue([]);
  mocks.resume.mockResolvedValue({ attempted: 1, opened: 1, failed: [] });
  mocks.subscribe.mockReturnValue(mocks.stopStorage);
  allowed = vi.fn(() => true);
  account = {
    id: "active",
    email: "example@example.com",
    isActive: true,
    createdAt: 1,
    updatedAt: 1,
    lastQuotaAt: Date.now(),
    quotaSummary: {
      hourlyPercentage: 0,
      weeklyPercentage: 0,
      hourlyWindowPresent: true,
      weeklyWindowPresent: true,
      hourlyWindowMinutes: 300,
      weeklyWindowMinutes: 10080
    }
  };
  read = vi.fn(async () => [account]);
  write = vi.fn(async (key: string, value: unknown) => {
    saved.set(key, value);
  });
  context = { workspaceState: { get: (key: string) => saved.get(key), update: write } } as unknown as ExtensionContext;
});
afterEach(() => {
  vi.mocked(readRecordedSessionAccount).mockReset();
  for (const service of services.splice(0)) service.dispose();
  Reflect.deleteProperty(vscode.env, 'appHost');
  vi.useRealTimers();
});

it.each(['node', 'desktop'])('retries %s account selection after the rejected writer releases its turn', async host => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: host });
  recover();
  const select = vi.fn().mockResolvedValue(false);
  services.push(registerQuotaRecoveryAutoResume(context, { listAccounts: read } as never, allowed, select));
  await flush();
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { sessionId: 'first', streamId: 'late-release', status: 'failed', error: 'You have hit your usage limit' } });
  await flush();
  const calls = select.mock.calls.length;
  expect(calls).toBe(2);
  expect(mocks.resume).not.toHaveBeenCalled();
  select.mockImplementation(async () => { account = { ...account, id: 'replacement', lastQuotaAt: Date.now() }; return true; });
  await vi.advanceTimersByTimeAsync(host === 'node' ? 5_000 : 60_000);
  expect(select).toHaveBeenCalledTimes(calls + 1);
  expect(mocks.resume).toHaveBeenCalledOnce();
});

it('bounds deferred quota selection without replaying the rejected turn', async () => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  recover();
  const select = vi.fn().mockResolvedValue(false);
  services.push(registerQuotaRecoveryAutoResume(context, { listAccounts: read } as never, allowed, select));
  await flush();
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { sessionId: 'first', streamId: 'blocked-selection', status: 'failed', error: 'usage limit reached' } });
  await vi.advanceTimersByTimeAsync(120_000);
  expect(select).toHaveBeenCalledTimes(4);
  expect(mocks.resume).not.toHaveBeenCalled();
  expect(saved.get('codexManager.quotaRecovery:test-home')).toBe(true);
  expect(mocks.notice).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('switching paused after 3 attempts') }));
});

it('retries deferred account selection with Auto Resume off without continuing the session', async () => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  recover(); mocks.enabled.mockReturnValue(false);
  vi.mocked(readRecordedSessionAccount).mockReturnValue('active');
  const select = vi.fn().mockResolvedValue(false);
  services.push(registerQuotaRecoveryAutoResume(context, { listAccounts: read } as never, allowed, select));
  await flush();
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { sessionId: 'first', streamId: 'resume-off', status: 'failed', error: 'usage limit reached' } });
  await flush();
  select.mockImplementation(async () => { account = { ...account, id: 'replacement' }; return true; });
  await vi.advanceTimersByTimeAsync(5_000);
  expect(select).toHaveBeenCalledTimes(3);
  expect(mocks.resume).not.toHaveBeenCalled();
  expect(mocks.capture).not.toHaveBeenCalled();
});

it('refreshes replacement quota after switching invalidates its earlier snapshot', async () => {
  recover();
  const select = vi.fn(async () => {
    account = { ...account, id: 'replacement', sessionStartedAt: Date.now() + 1 };
    return true;
  });
  const refresh = vi.mocked(vscode.commands.executeCommand);
  refresh.mockClear();
  refresh.mockImplementationOnce(async () => {
    await vi.advanceTimersByTimeAsync(1);
    account.lastQuotaAt = Date.now();
  });
  services.push(registerQuotaRecoveryAutoResume(context, { listAccounts: read } as never, allowed, select));
  await flush();
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { sessionId: 'first', streamId: 'switch-stale', status: 'failed', error: 'usage limit reached' } });
  await vi.advanceTimersByTimeAsync(60_001);
  expect(refresh).toHaveBeenCalledExactlyOnceWith('codexManager.refreshQuota', expect.objectContaining({ id: 'replacement' }));
  expect(mocks.resume).toHaveBeenCalledOnce();
});

it('keeps recovery pending without selecting a replacement when Auto Switch is off', async () => {
  recover(); mocks.switchEnabled.mockReturnValue(false);
  account.quotaSummary!.hourlyPercentage = 0;
  const select = vi.fn().mockResolvedValue(false);
  services.push(registerQuotaRecoveryAutoResume(context, { listAccounts: read } as never, allowed, select));
  await flush();
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { sessionId: 'first', streamId: 'switch-off', status: 'failed', error: 'usage limit reached' } });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(select).not.toHaveBeenCalled();
  expect(saved.get('codexManager.quotaRecovery:test-home')).toBe(true);
});

it('does not reject a replacement account when a delayed failure belongs to an older account', async () => {
  recover();
  const select = vi.fn().mockResolvedValue(true);
  services.push(registerQuotaRecoveryAutoResume(context, { listAccounts: read } as never, allowed, select));
  await flush();
  vi.mocked(readRecordedSessionAccount).mockReturnValue('older-account');
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { sessionId: 'old-turn', streamId: 'old-stream', status: 'failed', error: 'usage limit reached' } });
  await flush();
  expect(select).not.toHaveBeenCalled();
});
it.each(['Token has expired', 'You have hit your usage limit'])('selects a replacement from structured failure details: %s', async detail => {
  recover();
  const select = vi.fn().mockResolvedValue(true);
  services.push(registerQuotaRecoveryAutoResume(context, { listAccounts: read } as never, allowed, select));
  await flush();
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { sessionId: 'failed', streamId: 'structured', status: 'failed', error: 'Request failed', messages: [{ kind: 'error', text: detail }] } });
  await flush();
  expect(select).toHaveBeenCalledExactlyOnceWith('active');
});

it.each(['node', 'desktop'])('selects a verified replacement immediately after %s rejection despite cached healthy quota', async host => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: host });
  recover();
  const select = vi.fn(async (id: string) => {
    expect(id).toBe('active');
    account = { ...account, id: 'replacement' };
    return true;
  });
  services.push(registerQuotaRecoveryAutoResume(context, { listAccounts: read } as never, allowed, select));
  await flush();
  const refresh = vi.mocked(vscode.commands.executeCommand); refresh.mockClear();
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { sessionId: 'first', streamId: 'reject-once', status: 'failed', error: 'You have hit your usage limit' } });
  await flush();
  expect(select).toHaveBeenCalledOnce();
  expect(refresh).not.toHaveBeenCalled();
  expect(mocks.resume).toHaveBeenCalledOnce();
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { sessionId: 'first', streamId: 'reject-once', status: 'failed', error: 'You have hit your usage limit' } });
  await flush(); expect(select).toHaveBeenCalledOnce();
});

it('recovers immediately after a standalone account change above the exhaustion threshold', async () => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  recover(); account.quotaSummary!.hourlyPercentage = 4;
  start(); await tick(); expect(mocks.resume).not.toHaveBeenCalled();
  account.id = 'replacement'; account.quotaSummary!.hourlyPercentage = 80;
  await tick(); expect(mocks.resume).toHaveBeenCalledOnce();
  expect(saved.get('codexManager.quotaRecovery:test-home')).toBeUndefined();
  expect(mocks.notice).not.toHaveBeenCalled();
});

it.each(['node', 'desktop'])('resumes verified positive quota below switch thresholds in %s mode', async host => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: host });
  mocks.policy.mockImplementation(() => createAutoQueuePolicy({
    autoSwitchEnabled: true,
    autoSwitchHourlyThreshold: 20,
    autoSwitchWeeklyThreshold: 20
  }));
  start();
  await tick();
  recover();
  account.quotaSummary!.weeklyPercentage = 10;
  await tick();
  expect(mocks.resume).toHaveBeenCalledOnce();
  expect(saved.get('codexManager.quotaRecovery:test-home')).toBeUndefined();
});

it('captures a quota-failed private turn once and refreshes quota without waiting for a manual prompt', async () => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  recover(); start(); await tick();
  account.lastQuotaAt = Date.now();
  const message = { type: 'dashboard:codex-session-live', state: { sessionId: 'failed-session', streamId: 'failed-stream', status: 'failed', error: 'usage limit reached' } };
  mocks.liveListener!(message); mocks.liveListener!(message);
  await tick();
  expect(mocks.capture).toHaveBeenCalledWith(context, expect.any(Function), undefined, "quota-rejection");
  const capture = mocks.capture.mock.calls.find(call => call[1])?.[1];
  expect(await capture()).toEqual(['failed-session']);
  expect(vscode.commands.executeCommand).toHaveBeenCalledWith('codexManager.refreshQuota', account);
  expect(mocks.resume).toHaveBeenCalledOnce();
});

it("recovers the current account after exhaustion, retains the marker across reboot and does not repeat success", async () => {
  const service = start();
  await tick();
  expect(saved.get("codexManager.quotaRecovery:test-home")).toBe(true);
  service.dispose();
  recover();
  start();
  await tick();
  expect(mocks.resume).toHaveBeenCalledOnce();
  expect(saved.get("codexManager.quotaRecovery:test-home")).toBeUndefined();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(mocks.resume).toHaveBeenCalledOnce();
});

it("observes exhaustion even when quota is reset between periodic checks", async () => {
  recover();
  start();
  await tick();
  recordAccountQuotaCheck({ ...account, quotaSummary: { ...account.quotaSummary!, hourlyPercentage: 0 } });
  await tick();
  expect(mocks.resume).toHaveBeenCalledOnce();
});

it('retains known exhaustion through an offline restart and waits for verified usable quota', async () => {
  account.quotaError={message:'Offline',timestamp:1};
  start();await tick();expect(saved.get('codexManager.quotaRecovery:test-home')).toBe(true);
  recover();await tick();expect(mocks.resume).not.toHaveBeenCalled();
  account.quotaError=undefined;await tick();expect(mocks.resume).toHaveBeenCalledOnce();
});
it.each(["disabled", "stale", "unknown", "exhausted", "ownership", "credentials", "missing", "reset", "changed-home"])(
  "does not resume on %s quota or authorization",
  async (reason) => {
    start();
    await tick();
    recover();
    if (reason === "disabled") mocks.enabled.mockReturnValue(false);
    if (reason === "stale") account.lastQuotaAt = Date.now() - 3_600_000;
    if (reason === "unknown") account.quotaError = { message: "Offline", timestamp: 1 };
    if (reason === "exhausted") account.quotaSummary!.weeklyPercentage = 0;
    if (reason === "ownership") allowed.mockReturnValue(false);
    if (reason === "credentials") mocks.needsReload.mockReturnValue(true);
    if (reason === "missing") read.mockResolvedValue([]);
    if (reason === "reset") account.resetCreditAttempt = { attemptedAt: 1 } as never;
    if (reason === "changed-home") mocks.home.mockReturnValue("another-home");
    await tick();
    expect(mocks.resume).not.toHaveBeenCalled();
  }
);
it("leaves ordinary healthy accounts alone and stops on disposal", async () => {
  recover();
  const service = start();
  await tick();
  expect(mocks.resume).not.toHaveBeenCalled();
  const before = read.mock.calls.length;
  service.dispose();
  await tick();
  expect(read).toHaveBeenCalledTimes(before);
});

it('stays idle between quota changes, reacts immediately to other-window writes, and releases its subscription', async () => {
  recover(); const service = start(); await flush(); read.mockClear();
  await vi.advanceTimersByTimeAsync(59_000);
  expect(read).not.toHaveBeenCalled();
  account.quotaSummary!.hourlyPercentage = 0;
  const changed = mocks.subscribe.mock.calls[0]![1] as () => void;
  changed(); await flush();
  expect(saved.get('codexManager.quotaRecovery:test-home')).toBe(true);
  recover(); changed(); await flush();
  expect(mocks.resume).toHaveBeenCalledOnce();
  service.dispose(); expect(mocks.stopStorage).toHaveBeenCalledOnce(); read.mockClear(); changed(); await flush();
  expect(read).not.toHaveBeenCalled();
});

it('rechecks a quota change arriving during an unfinished account read without concurrent recovery', async () => {
  let finish!: (rows: CodexManagerAccountRecord[]) => void;
  const exhausted = account;
  read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  start(); await flush(); recover();
  const changed = mocks.subscribe.mock.calls[0]![1] as () => void;
  changed(); changed(); finish([exhausted]); await flush();
  expect(mocks.resume).toHaveBeenCalledOnce();
  expect(mocks.capture).toHaveBeenCalledOnce();
});
it("retains partial recovery and retries through the existing duplicate-safe recovery path", async () => {
  start();
  await tick();
  recover();
  mocks.resume.mockResolvedValueOnce({ attempted: 2, opened: 1, failed: [{ sessionId: "pending" }] });
  await tick();
  expect(saved.get("codexManager.quotaRecovery:test-home")).toBe(true);
  expect(mocks.notice).toHaveBeenCalledWith(expect.objectContaining({ level: "warning" }));
  await tick();
  expect(mocks.resume).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.resume).toHaveBeenCalledTimes(2);
});
it.each(["storage", "offline", "capture", "resume"])(
  "retains recovery after %s failures without a rapid retry loop",
  async (reason) => {
    start();
    await tick();
    recover();
    if (reason === "storage") write.mockRejectedValue(new Error("Storage full"));
    if (reason === "offline") read.mockRejectedValue(new Error("Offline"));
    if (reason === "capture") mocks.capture.mockRejectedValue(new Error("Discovery unavailable"));
    if (reason === "resume") mocks.resume.mockRejectedValue(new Error("Timeout"));
    await tick();
    expect(saved.get("codexManager.quotaRecovery:test-home")).toBe(true);
    const attempts = mocks.resume.mock.calls.length;
    await tick();
    expect(mocks.resume).toHaveBeenCalledTimes(attempts);
  }
);
it("joins duplicate checks while recovery is pending and rejects an exhausted replacement after discovery", async () => {
  start();
  await tick();
  recover();
  let finish!: () => void;
  mocks.capture.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  await tick();
  await tick();
  expect(mocks.capture).toHaveBeenCalledOnce();
  account = { ...account, id: "other", quotaSummary: { ...account.quotaSummary!, hourlyPercentage: 0 } };
  finish();
  await tick();
  expect(mocks.resume).not.toHaveBeenCalled();
});
it("bounds stalled storage and account reads, retaining the durable marker for retry", async () => {
  saved.set("codexManager.quotaRecovery:test-home", true);
  recover();
  read.mockImplementationOnce(() => new Promise(() => undefined));
  start();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(mocks.resume).not.toHaveBeenCalled();
  expect(saved.get("codexManager.quotaRecovery:test-home")).toBe(true);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.resume).toHaveBeenCalledOnce();
});
it("does not resume when Auto Resume is disabled or the service is disposed during discovery", async () => {
  start();
  await tick();
  recover();
  let finish!: () => void;
  mocks.capture.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  await tick();
  mocks.enabled.mockReturnValue(false);
  finish();
  await tick();
  expect(mocks.resume).not.toHaveBeenCalled();
});


it('does not make a replacement account wait for the previous account recovery cooldown', async () => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  start(); await flush(); recover();
  mocks.resume.mockResolvedValueOnce({ attempted: 1, opened: 0, failed: [{ sessionId: 'pending' }] });
  const changed = mocks.subscribe.mock.calls[0]![1] as () => void;
  changed(); await flush();
  expect(mocks.resume).toHaveBeenCalledOnce();
  changed(); await flush(); expect(mocks.resume).toHaveBeenCalledOnce();
  account = { ...account, id: 'replacement' };
  changed(); changed(); await flush();
  expect(mocks.resume).toHaveBeenCalledTimes(2);
  expect(saved.get('codexManager.quotaRecovery:test-home')).toBeUndefined();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.resume).toHaveBeenCalledTimes(2);
});

it('verifies replacement quota and resumes saved standalone work after an in-place switch', async () => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  recover();
  services.push(registerQuotaRecoveryAutoResume(context, { listAccounts: read } as never, allowed, undefined, { observeRejectedTurns: false }));
  await flush();
  expect(mocks.resume).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_000);
  const refresh = vi.mocked(vscode.commands.executeCommand).mockImplementationOnce(async () => { recover(); });
  account = { ...account, id: 'replacement', sessionStartedAt: Date.now() };
  mocks.capture.mockRejectedValueOnce(new Error('Writer inspection timed out'));
  mocks.resume.mockImplementationOnce(async (_context, _open, _close, canResume: () => Promise<boolean>) => {
    expect(await canResume()).toBe(true);
    return { attempted: 1, opened: 1, failed: [] };
  });
  const changed = mocks.subscribe.mock.calls[0]![1] as () => void;
  changed(); await flush();
  expect(refresh).toHaveBeenCalledWith('codexManager.refreshQuota', expect.objectContaining({ id: 'replacement' }));
  expect(mocks.resume).toHaveBeenCalledOnce();
  expect(saved.get('codexManager.quotaRecovery:test-home')).toBeUndefined();
  changed(); await flush();
  expect(mocks.resume).toHaveBeenCalledOnce();
});

it.each(['node', 'desktop'])('does not let an old account quota refresh or failure timestamp block a freshly verified replacement in %s', async host => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: host });
  recover(); start(); await flush();
  const verifiedAt = account.lastQuotaAt;
  await vi.advanceTimersByTimeAsync(1_000);
  let finish!: () => void;
  vi.mocked(vscode.commands.executeCommand).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { sessionId: 'failed-session', streamId: 'old-account-failure', status: 'failed', error: 'usage limit reached' } });
  await flush(); expect(mocks.resume).not.toHaveBeenCalled();
  account = { ...account, id: 'replacement', lastQuotaAt: verifiedAt };
  const changed = mocks.subscribe.mock.calls[0]![1] as () => void;
  changed(); await flush();
  expect(mocks.resume).toHaveBeenCalledOnce();
  finish(); await flush();
  expect(mocks.resume).toHaveBeenCalledOnce();
});

it.each(['node', 'desktop'])('captures first-turn quota rejection in %s and waits for a fresh verified quota before recovering', async host => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: host });
  recover(); start(); await flush();
  await vi.advanceTimersByTimeAsync(1000);
  vi.mocked(vscode.commands.executeCommand).mockResolvedValueOnce(undefined);
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { sessionId: 'first-turn', streamId: 'rejected-stream', status: 'failed', error: 'You’ve hit your usage limit.' } });
  await flush();
  expect(mocks.capture).toHaveBeenCalledWith(context, expect.any(Function), undefined, "quota-rejection");
  expect(mocks.resume).not.toHaveBeenCalled();
  account.lastQuotaAt = Date.now();
  recordAccountQuotaCheck(account); await flush();
  expect(mocks.resume).toHaveBeenCalledOnce();
});

it.each(['exhausted', 'stale', 'disabled', 'ownership'])('keeps replacement %s safety checks while bypassing old retry cooldown', async reason => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  start(); await flush(); recover();
  mocks.resume.mockResolvedValueOnce({ attempted: 1, opened: 0, failed: [{ sessionId: 'pending' }] });
  const changed = mocks.subscribe.mock.calls[0]![1] as () => void;
  changed(); await flush(); expect(mocks.resume).toHaveBeenCalledOnce();
  account = { ...account, id: 'replacement', quotaSummary: { ...account.quotaSummary! } };
  if (reason === 'exhausted') account.quotaSummary!.hourlyPercentage = 0;
  if (reason === 'stale') account.lastQuotaAt = Date.now() - 3_600_000;
  if (reason === 'disabled') account.enabled = false;
  if (reason === 'ownership') allowed.mockReturnValue(false);
  changed(); await flush();
  expect(mocks.resume).toHaveBeenCalledOnce();
  expect(saved.get('codexManager.quotaRecovery:test-home')).toBe(true);
});


it.each(['missing', 'disabled', 'ownership'])('durably captures interruption before deferring for a %s active account', async reason => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  recover(); start(); await flush();
  if (reason === 'missing') read.mockResolvedValue([]);
  if (reason === 'disabled') account.enabled = false;
  if (reason === 'ownership') allowed.mockReturnValue(false);
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { sessionId: 'retained-session', streamId: 'retained-stream', status: 'failed', error: 'usage limit reached' } });
  await flush();
  expect(mocks.capture).toHaveBeenCalledWith(context, expect.any(Function), undefined, "quota-rejection");
  const capture = mocks.capture.mock.calls.find(call => call[1])?.[1];
  expect(await capture()).toEqual(['retained-session']);
  expect(saved.get('codexManager.quotaRecovery:test-home')).toBe(true);
  expect(mocks.resume).not.toHaveBeenCalled();
});

it('backs off repeated rejection, stops after three attempts, and retries with a replacement account', async () => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  start();
  await flush();
  recover();
  mocks.resume.mockResolvedValue({ attempted: 1, opened: 0, failed: [{ sessionId: 'goal', message: 'Provider rejected the start.' }] });
  const changed = mocks.subscribe.mock.calls[0]![1] as () => void;
  changed();
  await flush();
  expect(mocks.resume).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(mocks.resume).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(mocks.resume).toHaveBeenCalledTimes(3);
  expect(mocks.notice).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('paused after 3 attempts') }));
  expect(saved.get('codexManager.quotaRecovery:test-home')).toBe(true);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(mocks.resume).toHaveBeenCalledTimes(3);
  recover();
  account.id = 'replacement';
  mocks.resume.mockResolvedValueOnce({ attempted: 1, opened: 1, failed: [] });
  changed();
  await flush();
  expect(mocks.resume).toHaveBeenCalledTimes(4);
  expect(saved.get('codexManager.quotaRecovery:test-home')).toBeUndefined();
});

it('bounds quota failures arriving after accepted recovery and resets after confirmed progress', async () => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  start(); await flush(); recover();
  recordAccountQuotaCheck(account); await flush();
  expect(mocks.resume).toHaveBeenCalledTimes(1);
  vi.mocked(readRecordedSessionAccount).mockReturnValue(account.id);
  for (let attempt = 1; attempt <= 3; attempt++) {
    await vi.advanceTimersByTimeAsync(1000);
    mocks.liveListener!({ type: 'dashboard:codex-session-live', state: {
      sessionId: 'goal', streamId: `accepted-${attempt}`, status: 'failed', error: 'usage limit reached'
    } });
    await flush();
    account.lastQuotaAt = Date.now();
    recordAccountQuotaCheck(account); await flush();
    expect(mocks.resume).toHaveBeenCalledTimes(attempt);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(mocks.resume).toHaveBeenCalledTimes(Math.min(attempt + 1, 3));
  }
  expect(saved.get('codexManager.quotaRecovery:test-home')).toBe(true);
  expect(mocks.notice).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('paused after 3 attempts') }));
  await vi.advanceTimersByTimeAsync(120_000);
  expect(mocks.resume).toHaveBeenCalledTimes(3);
  vi.mocked(readRecordedSessionAccount).mockReturnValue('older-account');
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { streamId: 'other', status: 'completed' } });
  await tick(); expect(mocks.resume).toHaveBeenCalledTimes(3);
  vi.mocked(readRecordedSessionAccount).mockReturnValue(account.id);
  mocks.liveListener!({ type: 'dashboard:codex-session-live', state: { streamId: 'progress', status: 'completed' } });
  await tick(); expect(mocks.resume).toHaveBeenCalledTimes(4);
});
