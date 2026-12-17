import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as vscode from 'vscode';
import { getCodexHomeStateKey } from '../src/codex/authFile';
const m = vi.hoisted(() => ({
  data: new Map<string, unknown>(),
  config: true,
  delay: 5,
  threshold: 3,
  switchEnabled: true,
  autoSwitch: true,
  holdCapacity: false,
  locks: [] as string[],
  autoResume: true,
  live: undefined as any,
  summary: vi.fn(),
  resume: vi.fn(),
  preferences: new Map(),
  home: "/retry-home",
  deleted: false,
  paused: false,
  lease: undefined as AbortController | undefined
}));
vi.mock("../src/storage/sqliteState", () => ({
  getSqliteStateStore: () => ({
    get: (n: string, k: string) => m.data.get(n + k),
    set: (n: string, k: string, v: unknown) => {
      if (v === undefined) m.data.delete(n + k);
      else m.data.set(n + k, structuredClone(v));
    },
    transaction: (work: () => unknown) => work(),
    prepare: () => ({ all: (namespace: string, lower: string, upper: string, capacityLimit: number, defaultLimit: number, due: number, limit: number) =>
      [...m.data].flatMap(([id, value]) => {
        const key = id.slice(namespace.length), retry = value as { attempts: number; kind?: string; due: number };
        return id.startsWith(namespace) && key >= lower && key < upper && Number.isInteger(retry.attempts) && retry.attempts >= 0 &&
          retry.attempts < (retry.kind === 'capacity' ? capacityLimit : defaultLimit) && retry.due <= due ? [{ key, due: retry.due }] : [];
      }).sort((a, b) => a.due - b.due || a.key.localeCompare(b.key)).slice(0, limit) })
  })
}));
vi.mock("../src/infrastructure/config/extensionSettings", async original => ({
  ...await original<typeof import("../src/infrastructure/config/extensionSettings")>(),
  getCodexManagerConfiguration: () => ({ get: (key: string) => key === 'standaloneCapacityRetryDelaySeconds' ? m.delay :
    key === 'modelCapacityFailureCount' ? m.threshold : key === 'modelCapacityAutoSwitchEnabled' ? m.switchEnabled : key === 'autoSwitchEnabled' ? m.autoSwitch : m.config }),
  isAutoResumeEnabled: () => m.autoResume,
  isRuntimeModuleEnabled: () => m.config
}));
vi.mock("../src/services/codexSessionResume", () => ({
  resolveCodexHome: () => m.home,
  readCodexCliSessionSummary: m.summary
}));
vi.mock("../src/services/codexSessionLive", () => ({ getCodexSessionLiveState: () => m.live }));
vi.mock("../src/services/codexSessionPreferences", () => ({ readCodexSessionPreferences: () => m.preferences }));
vi.mock("../src/services/codexSessionRecovery", () => ({
  RECOVERY_SESSION_INSPECTION_MS: 20_000,
  resumeCodexSessionWork: m.resume
}));
vi.mock('../src/storage/sqliteSessions', () => ({ isConfirmedSessionDeleted: () => m.deleted }));
vi.mock('../src/services/codexSessionGoals', () => ({ isExplicitSessionGoalPause: () => m.paused }));
vi.mock("../src/utils/crossWindowOperations", () => ({
  runCrossWindowExclusive: async (key: string, _label: string, work: (signal: AbortSignal) => Promise<void>) => {
    m.locks.push(key);
    if (m.holdCapacity && key === `model-capacity:${m.home}`) throw new Error('Model capacity selection is still in progress');
    m.lease = new AbortController();
    return work(m.lease.signal);
  }
}));
import { registerStandaloneCapacityRetry } from "../src/services/standaloneCapacityRetry";
import { publishDashboardRealtime } from "../src/services/dashboardRealtime";
import { subscribeDashboardRealtime } from "../src/services/dashboardRealtime";
import { isCodexPermissionInterruption, isCodexStreamRateLimit } from "../src/domain/codexSessionState";
const subscriptions: Array<{ dispose(): void }> = [];
const emit = (streamId: string, status = "failed", error = "Selected model is at capacity") => {
  m.live = { sessionId: "session", streamId, status, error, updatedAt: Date.now() };
  publishDashboardRealtime({ type: "dashboard:codex-session-live", state: m.live });
};
const repo = { listAccounts: vi.fn(async () => [{ id: "active", isActive: true, enabled: true }]) };
let allowed = true;
const start = () => registerStandaloneCapacityRetry({ subscriptions } as never, repo as never, () => allowed);
const stream429 = 'exceeded retry limit, last status: 429 Too Many Requests';
const emitRateLimit = (streamId: string, status = 'failed', turnId: string | undefined = 'turn', error = stream429) => {
  m.live = { sessionId: 'session', streamId, turnId, status, error, updatedAt: Date.now(), messages: [] };
  publishDashboardRealtime({ type: 'dashboard:codex-session-live', state: m.live });
};
it('recognizes only explicit stream rate limits and preserves capacity and quota classifications', () => {
  const structured = { responseStreamDisconnected: { httpStatusCode: 429 } };
  for (const value of [stream429, JSON.stringify(structured), JSON.stringify({ debug: JSON.stringify(structured) })]) expect(isCodexStreamRateLimit(value)).toBe(true);
  for (const value of ['429 Too Many Requests', 'Reconnecting... 1/5', stream429 + ' usage_limit_reached', stream429 + ' serverOverloaded']) expect(isCodexStreamRateLimit(value)).toBe(false);
});
it('waits five seconds for each confirmed terminal stream rate limit without changing the model or account', async () => {
  m.delay = 1; start(); emitRateLimit('first'); emitRateLimit('first');
  await vi.advanceTimersByTimeAsync(4999); expect(m.resume).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1); expect(m.resume).toHaveBeenCalledOnce();
  emitRateLimit('second');
  await vi.advanceTimersByTimeAsync(4999); expect(m.resume).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1); expect(m.resume).toHaveBeenCalledTimes(2);
});
it.each(['running', 'starting', 'disconnected'])('never resends an unconfirmed or active stream rate limit (%s)', async status => {
  start(); emitRateLimit('unsafe', status); await vi.advanceTimersByTimeAsync(12000);
  expect(m.resume).not.toHaveBeenCalled();
});
it('holds recovery without terminal turn proof or after an ambiguous dispatch failure', async () => {
  start(); emitRateLimit('missing-turn', 'failed', ''); await vi.advanceTimersByTimeAsync(6000);
  expect(m.resume).not.toHaveBeenCalled();
  m.resume.mockRejectedValueOnce(new Error(stream429)); emitRateLimit('confirmed');
  await vi.advanceTimersByTimeAsync(30000); expect(m.resume).toHaveBeenCalledOnce();
});
it.each(['Try again at 2026-12-12 17:00:20 UTC', 'Retry-After: unknown'])('honors or holds a provider retry deadline (%s)', async hint => {
  vi.setSystemTime(new Date('2026-12-12T17:00:00Z')); start(); emitRateLimit('delayed', 'failed', 'turn', stream429 + '. ' + hint);
  await vi.advanceTimersByTimeAsync(19000); expect(m.resume).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000); expect(m.resume).toHaveBeenCalledTimes(hint.startsWith('Try') ? 1 : 0);
});
it('holds a persisted rate-limit retry if the failed turn is unavailable after reboot', async () => {
  start(); emitRateLimit('reboot'); subscriptions.pop()!.dispose(); m.live = undefined; start();
  await vi.advanceTimersByTimeAsync(20000); expect(m.resume).not.toHaveBeenCalled();
  expect([...m.data.values()][0]).toMatchObject({ due: Number.MAX_SAFE_INTEGER, attempts: 0 });
});
it.each(['manual-stop', 'auto-resume-off', 'completed', 'cancelled'])('suppresses stream rate-limit recovery after %s', async guard => {
  start(); emitRateLimit('guarded');
  if (guard === 'manual-stop') m.preferences.set('session', { manualStop: true });
  else if (guard === 'auto-resume-off') m.autoResume = false;
  else emitRateLimit('guarded', guard);
  await vi.advanceTimersByTimeAsync(12000); expect(m.resume).not.toHaveBeenCalled();
});
it('retries a structured capacity error even when the top-level message is generic', async () => {
  start();
  m.live = { sessionId: 'session', streamId: 'structured', status: 'failed', error: 'Service unavailable', updatedAt: Date.now(), messages: [{ id: 'error', kind: 'error', text: 'Service unavailable', debug: '{"codexErrorInfo":"serverOverloaded"}' }] };
  publishDashboardRealtime({ type: 'dashboard:codex-session-live', state: m.live });
  await vi.advanceTimersByTimeAsync(6000);
  expect(m.resume).toHaveBeenCalledOnce();
});
beforeEach(() => {
  vi.mocked(vscode.extensions.getExtension).mockReturnValue({ isActive: true } as never);
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, writable: true, value: 'node' });
  m.deleted = false;
  m.paused = false; m.lease = undefined;
  vi.useFakeTimers();
  repo.listAccounts.mockReset().mockResolvedValue([{ id: "active", isActive: true, enabled: true }]);
  m.data.clear();
  m.preferences.clear();
  m.live = undefined;
  m.config = true;
  m.delay = 5;
  m.threshold = 3; m.switchEnabled = true; m.autoSwitch = true;
  m.holdCapacity = false; m.locks = [];
  m.autoResume = true;
  allowed = true;
  m.resume.mockReset().mockResolvedValue("continued");
  m.summary
    .mockReset()
    .mockResolvedValue({ id: "session", title: "Task", status: "idle", goal: null, interrupted: true });
});
afterEach(() => {
  for (const item of subscriptions.splice(0)) item.dispose();
  vi.useRealTimers();
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, writable: true, value: undefined });
});
it("retries capacity after a bounded wait, deduplicates terminal replay, and uses standalone recovery", async () => {
  start();
  emit("first");
  emit("first");
  await vi.advanceTimersByTimeAsync(4999);
  expect(m.resume).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1001);
  expect(m.resume).toHaveBeenCalledExactlyOnceWith("session", expect.any(AbortSignal), "automatic", "private");
});
it.each([['node', true, 'private'], ['desktop', false, 'private'], ['desktop', true, 'native']])('chooses the owning recovery mode on %s with official extension %s', async (host, official, connection) => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, writable: true, value: host });
  vi.mocked(vscode.extensions.getExtension).mockReturnValue(official ? {} as never : undefined);
  start(); emit('mode-check'); await vi.advanceTimersByTimeAsync(6000);
  expect(m.resume).toHaveBeenCalledExactlyOnceWith('session', expect.any(AbortSignal), 'automatic', connection);
});
it.each(['node', 'sidebar', 'official'])('honors every capacity, Auto Switch and Auto Resume flag combination in %s mode', async mode => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, writable: true, value: mode === 'node' ? 'node' : 'desktop' });
  vi.mocked(vscode.extensions.getExtension).mockReturnValue(mode === 'official' ? {} as never : undefined);
  for (const autoResume of [false, true]) for (const autoSwitch of [false, true]) for (const capacity of [false, true]) {
    m.resume.mockClear(); m.data.clear(); m.live = undefined;
    m.autoResume = autoResume; m.autoSwitch = autoSwitch; m.switchEnabled = capacity;
    start(); emit(`${mode}-${autoResume}-${autoSwitch}-${capacity}`);
    await vi.advanceTimersByTimeAsync(6000);
    expect(m.resume).toHaveBeenCalledTimes(autoResume && autoSwitch && capacity ? 1 : 0);
    subscriptions.pop()!.dispose();
  }
});
it('uses the configured standalone capacity delay', async () => {
  m.delay = 12; start(); emit('configured');
  await vi.advanceTimersByTimeAsync(11_999);
  expect(m.resume).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_001);
  expect(m.resume).toHaveBeenCalledOnce();
});
it('waits for capacity account selection before retrying instead of racing the switch', async () => {
  start(); m.holdCapacity = true; emit('switching');
  await vi.advanceTimersByTimeAsync(6000);
  expect(m.resume).not.toHaveBeenCalled(); expect(m.locks).toContain(`model-capacity:${m.home}`);
  m.holdCapacity = false; await vi.advanceTimersByTimeAsync(1000);
  expect(m.resume).toHaveBeenCalledOnce();
});
it("honors global Auto Resume and the existing per-session opt-in", async () => {
  start();
  m.autoResume = false;
  emit("disabled");
  await vi.advanceTimersByTimeAsync(6000);
  expect(m.resume).not.toHaveBeenCalled();
  m.preferences.set("session", { autoResume: true });
  emit("opt-in");
  await vi.advanceTimersByTimeAsync(6000);
  expect(m.resume).toHaveBeenCalledOnce();
});
it("persists a four-attempt budget across failures and service restart", async () => {
  start();
  emit("first");
  await vi.advanceTimersByTimeAsync(6000);
  subscriptions.pop()!.dispose();
  start();
  for (let i = 1; i < 5; i++) {
    emit("failure-" + i);
    await vi.advanceTimersByTimeAsync(45000);
  }
  expect(m.resume).toHaveBeenCalledTimes(4);
});
it('keeps a retry available after reaching a higher configured switch threshold', async () => {
  m.threshold = 6; m.delay = 1; start();
  for (let index = 0; index < 7; index++) {
    emit('attempt-' + index);
    await vi.advanceTimersByTimeAsync(10_000);
  }
  expect(m.resume).toHaveBeenCalledTimes(6);
});
it('honors a disabled capacity setting after a restart loses the live event', async () => {
  start(); emit('saved-capacity'); subscriptions.pop()!.dispose();
  m.live = undefined; m.switchEnabled = false; start();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(m.resume).not.toHaveBeenCalled();
});
it.each(["stop", "disabled", "foreign", "running", "archived", "complete", "paused"])(
  "does not replay %s sessions",
  async (scenario) => {
    start();
    emit("failed");
    if (scenario === "stop") m.preferences.set("session", { manualStop: true });
    if (scenario === "disabled") m.config = false;
    if (scenario === "foreign") allowed = false;
    if (scenario === "running") m.summary.mockResolvedValue({ status: "running" });
    if (scenario === "archived") m.summary.mockResolvedValue({ archived: true });
    if (scenario === "complete") m.summary.mockResolvedValue({ goal: { status: "complete" } });
    if (scenario === "paused") m.summary.mockResolvedValue({ goal: { status: "paused" }, interrupted: false });
    await vi.advanceTimersByTimeAsync(6000);
    expect(m.resume).not.toHaveBeenCalled();
  }
);
it("never retries an uncertain recovery failure and cancels after a newer manual turn", async () => {
  start();
  emit("failure");
  m.resume.mockRejectedValueOnce(new Error("Connection closed after send"));
  await vi.advanceTimersByTimeAsync(45000);
  expect(m.resume).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(60000);
  expect(m.resume).toHaveBeenCalledOnce();
  emit("next");
  emit("manual", "running", "");
  await vi.advanceTimersByTimeAsync(45000);
  expect(m.resume).toHaveBeenCalledOnce();
});
it("preserves the attempt budget through repeated live updates on its own retry", async () => {
  start();
  m.resume.mockImplementationOnce(async () => {
    emit("retry", "running", "");
    return "continued";
  });
  emit("initial");
  await vi.advanceTimersByTimeAsync(6000);
  emit("retry", "running", "");
  emit("retry");
  await vi.advanceTimersByTimeAsync(11000);
  expect(m.resume).toHaveBeenCalledTimes(2);
});

it.each(['Windows sandbox setup failed', 'CreateProcessAsUserW failed: 5', 'approval request timed out'])("recovers confirmed policy failures quietly: %s", async error => {
  const notices: unknown[] = [];
  const stop = subscribeDashboardRealtime(message => { if (message.type === 'dashboard:notice') notices.push(message); });
  try {
    start(); emit('sandbox', 'failed', error);
    await vi.advanceTimersByTimeAsync(6000);
    expect(m.resume).toHaveBeenCalledExactlyOnceWith('session', expect.any(AbortSignal), 'automatic', 'private');
    await vi.advanceTimersByTimeAsync(120000);
    expect(m.resume).toHaveBeenCalledOnce();
    expect(notices).toEqual([]);
  } finally { stop(); }
});
it.each(['User cancelled', 'Approval denied by user', 'Permission denied opening report.txt', 'Connection lost after send', 'Sandbox settings changed', 'The user rejected approval'])("does not classify cancellation or uncertain/general errors as a policy failure: %s", message => {
  expect(isCodexPermissionInterruption(message)).toBe(false);
});
it('does not replay a completed session after restart when the old failure is no longer live', async () => {
  start(); emit('failed', 'failed', 'Windows sandbox setup failed');
  subscriptions.pop()!.dispose(); m.live = undefined;
  m.summary.mockResolvedValue({ id: 'session', status: 'idle', interrupted: false, goal: null });
  start(); await vi.advanceTimersByTimeAsync(6000);
  expect(m.resume).not.toHaveBeenCalled();
});
it('keeps the retry budget after a failed retry without blocking Stop', async () => {
  start(); emit('failed', 'failed', 'Sandbox setup failed');
  m.resume.mockRejectedValueOnce(new Error('Sandbox setup failed'));
  await vi.advanceTimersByTimeAsync(6000);
  m.preferences.set('session', { manualStop: true });
  await vi.advanceTimersByTimeAsync(60000);
  expect(m.resume).toHaveBeenCalledOnce();
});
it('leaves work untouched when the durable queue is full or cannot save', async () => {
  start();
  for (let i = 0; i < 128; i++) m.data.set(`standalone-capacity-retry${getCodexHomeStateKey(m.home)}:pending-${i}`, { attempts: 0, due: Date.now() + 60000 });
  emit('full', 'failed', 'Sandbox setup failed');
  await vi.advanceTimersByTimeAsync(6000);
  expect(m.resume).not.toHaveBeenCalled();
  repo.listAccounts.mockReset().mockResolvedValue([{ id: "active", isActive: true, enabled: true }]);
  m.data.clear();
  const write = vi.spyOn(m.data, 'set').mockImplementation(() => { throw new Error('storage full'); });
  try {
    expect(() => emit('storage', 'failed', 'Sandbox setup failed')).not.toThrow();
    await vi.advanceTimersByTimeAsync(6000);
    expect(m.resume).not.toHaveBeenCalled();
  } finally { write.mockRestore(); }
});

it('admits a local retry after restart while older uncertain, exhausted and other-home records are retained', async () => {
  const homeKey = getCodexHomeStateKey(m.home), otherKey = getCodexHomeStateKey('/older-home');
  for (let i = 0; i < 128; i++) {
    m.data.set(`standalone-capacity-retry${homeKey}:held-${i}`, { sessionId: `held-${i}`, attempts: 1, due: Number.MAX_SAFE_INTEGER });
    m.data.set(`standalone-capacity-retry${homeKey}:stopped-${i}`, { sessionId: `stopped-${i}`, attempts: 4, due: Date.now() });
    m.data.set(`standalone-capacity-retry${otherKey}:pending-${i}`, { sessionId: `pending-${i}`, attempts: 0, due: Date.now() });
  }
  start(); emit('local', 'failed', 'Sandbox setup failed');
  await vi.advanceTimersByTimeAsync(6000);
  expect(m.resume).toHaveBeenCalledExactlyOnceWith('session', expect.any(AbortSignal), 'automatic', 'private');
  expect(m.data.size).toBe(385);
});

it('defers capacity retries without consuming the budget while quota is exhausted, then recovers', async () => {
  repo.listAccounts.mockResolvedValue([{ id: 'active', isActive: true, enabled: true, quotaSummary: { hourlyPercentage: 0, hourlyWindowPresent: true, hourlyWindowMinutes: 300 } }] as never);
  start(); emit('quota-empty'); await vi.advanceTimersByTimeAsync(12000);
  expect(m.resume).not.toHaveBeenCalled();
  repo.listAccounts.mockResolvedValue([{ id: 'active', isActive: true, enabled: true }]);
  await vi.advanceTimersByTimeAsync(1000); expect(m.resume).toHaveBeenCalledOnce();
});

it.each(['node', 'desktop'])('recovers a disconnected turn through the %s host after verifying idle state', async host => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, writable: true, value: host });
  start(); emit('lost-stream', 'disconnected', 'The Codex turn outcome is unconfirmed.');
  await vi.advanceTimersByTimeAsync(6000);
  expect(m.resume).toHaveBeenCalledExactlyOnceWith('session', expect.any(AbortSignal), 'automatic', host === 'node' ? 'private' : 'native');
});

it.each(['completed', 'cancelled', 'running', 'replacement', 'deleted', 'stop', 'pause', 'ownership'])('does not revive stale recovery after %s during inspection', async outcome => {
  start(); emit('disconnected', 'disconnected', 'Connection closed');
  m.summary.mockImplementationOnce(async () => {
    if (outcome === 'replacement') emit('new-failure', 'disconnected', 'New connection closed');
    else if (outcome === 'deleted') m.deleted = true;
    else if (outcome === 'stop') m.preferences.set('session', { manualStop: true });
    else if (outcome === 'pause') m.paused = true;
    else if (outcome === 'ownership') allowed = false;
    else emit('new-turn', outcome, '');
    return { id: 'session', status: 'idle', goal: { status: 'active' }, interrupted: true };
  });
  await vi.advanceTimersByTimeAsync(6000);
  expect(m.resume).not.toHaveBeenCalled();
});

it('does not send under an aborted lease and can recover after reacquiring one', async () => {
  start(); emit('disconnected', 'disconnected', 'Connection closed');
  m.summary.mockImplementationOnce(async () => {
    m.lease?.abort(new Error('Lease lost'));
    return { id: 'session', status: 'idle', goal: null, interrupted: true };
  });
  await vi.advanceTimersByTimeAsync(5000);
  expect(m.resume).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1000);
  expect(m.resume).toHaveBeenCalledOnce();
});

it.each([undefined, { status: 'unknown' }, { status: 'idle', goal: undefined, interrupted: undefined }])('retains recovery when session inspection is incomplete: %j', async session => {
  start(); emit('disconnected', 'disconnected', 'Connection closed');
  m.summary.mockResolvedValue(session);
  await vi.advanceTimersByTimeAsync(12000);
  expect(m.resume).not.toHaveBeenCalled();
  expect(m.data.size).toBe(1);
  m.summary.mockResolvedValue({ id: 'session', status: 'idle', goal: null, interrupted: true });
  await vi.advanceTimersByTimeAsync(1000);
  expect(m.resume).toHaveBeenCalledOnce();
});

it('persists an unconfirmed dispatch before sending and never replays it after restart', async () => {
  start(); emit('disconnected', 'disconnected', 'Connection closed');
  m.resume.mockImplementationOnce(async () => {
    expect([...m.data.values()][0]).toMatchObject({ due: Number.MAX_SAFE_INTEGER, attempts: 1 });
    throw new Error('Connection closed after send');
  });
  await vi.advanceTimersByTimeAsync(6000);
  subscriptions.pop()!.dispose(); start();
  await vi.advanceTimersByTimeAsync(120000);
  expect(m.resume).toHaveBeenCalledOnce();
});

it('does not dispatch if the durable claim cannot be written', async () => {
  start(); emit('disconnected', 'disconnected', 'Connection closed');
  const write = vi.spyOn(m.data, 'set').mockImplementation(() => { throw new Error('storage full'); });
  try { await vi.advanceTimersByTimeAsync(6000); expect(m.resume).not.toHaveBeenCalled(); }
  finally { write.mockRestore(); }
});

it('keeps the shared attempt budget when another host observes an automatic stream', async () => {
  start(); start();
  m.resume.mockImplementation(async () => { emit('automatic', 'running', ''); return 'continued'; });
  emit('first'); await vi.advanceTimersByTimeAsync(6000);
  expect(m.resume).toHaveBeenCalledOnce();
  expect([...m.data.values()][0]).toMatchObject({ attempts: 1, automaticStreamId: 'automatic' });
  emit('automatic'); await vi.advanceTimersByTimeAsync(11000);
  expect([...m.data.values()][0]).toMatchObject({ attempts: 2 });
});
