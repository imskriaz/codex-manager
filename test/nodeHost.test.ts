import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeTestDirectory } from './testFilesystem';
import * as vscode from 'vscode';

const host = vi.hoisted(() => ({
  start: vi.fn(), listening: vi.fn(), stop: vi.fn(), dispose: vi.fn(), repoInit: vi.fn(), repoDispose: vi.fn(), repoFlush: vi.fn(), desktopObserve: vi.fn(),
  readPid: vi.fn(), writePid: vi.fn(), deletePid: vi.fn(), close: vi.fn(), coordinate: vi.fn(), registerLogs: vi.fn(), closeLogs: vi.fn(), log: vi.fn(), background: vi.fn(), cancelRecovery: vi.fn(), captureRecovery: vi.fn(), flushSessions: vi.fn(), syncStart: vi.fn()
}));
vi.mock("../src/storage/sqliteContext", () => ({ initializeSqliteContextWithRetry: async (context: unknown) => context, sqliteConfiguration: (configuration: unknown) => configuration }));
vi.mock("../src/storage", () => ({ AccountsRepository: class { init = host.repoInit; dispose = host.repoDispose; flush = host.repoFlush; setAccountSwitchCoordinator() {} } }));
vi.mock('../src/services/codexDesktopRecovery', () => ({ observeSavedDesktopRecovery: host.desktopObserve }));
vi.mock("../src/services/encryptedSync", () => ({ EncryptedSyncManager: class { start = host.syncStart; canAutomateAccount() { return true; } dispose() {} } }));
vi.mock("../src/infrastructure/config/proxyEnvironment", () => ({ initializeCodexProxyEnvironment: async () => undefined, disposeCodexProxyEnvironment: vi.fn() }));
vi.mock("../src/services/webDashboardServer", () => ({ WebDashboardServer: class { start = host.start; isListening = host.listening; stop = host.stop; dispose = host.dispose; prepareForShutdown() {} publishLocalStateChange() {} getUrl() { return "http://127.0.0.1:39875"; } } }));
vi.mock("../src/storage/sqliteState", () => ({
  getSqliteStateStore: () => ({ close: host.close, transaction: (work: () => unknown) => work() }), readSqliteStateFile: host.readPid,
  writeSqliteStateFile: host.writePid, deleteSqliteStateFile: host.deletePid,
  isSqliteBusy: (error: { errcode?: number }) => error.errcode === 5
}));
vi.mock("../src/utils/crossWindowOperations", () => ({ configureCrossWindowOperationCoordinator: host.coordinate }));
vi.mock("../src/utils/persistentLog", () => ({ registerPersistentLogging: host.registerLogs, disposePersistentLogging: host.closeLogs, recordPersistentEvent: host.log }));
vi.mock("../src/services/nodeBackgroundServices", () => ({ registerNodeBackgroundServices: host.background }));
vi.mock("../src/services/codexSessionAutoResume", () => ({ cancelCodexSessionAutoResume: host.cancelRecovery, prepareCodexSessionsForExtensionHostRestart: host.captureRecovery }));
vi.mock("../src/services/sessionRecording", () => ({ disposeSessionRecording: host.flushSessions }));
import { startNodeHost } from "../src/node";

let signals: Set<(...args: any[]) => void>;
let storageRoot: string;
beforeEach(async () => {
  vi.resetAllMocks();
  host.listening.mockReturnValue(true);
  host.syncStart.mockResolvedValue(undefined);
  host.repoFlush.mockResolvedValue(undefined);
  storageRoot = await mkdtemp(join(tmpdir(), 'manager-node-host-'));
  vi.stubEnv('CODEX_MANAGER_STORAGE_ROOT', storageRoot);
  vi.stubEnv('CODEX_MANAGER_HANDOFF', undefined);
  vi.stubEnv('CODEX_MANAGER_BUILD_PREFLIGHT', undefined);
  signals = new Set([...process.listeners("SIGINT"), ...process.listeners("SIGTERM")]);
  vi.stubEnv("CODEX_MANAGER_PID_FILE", "always-online-relay.pid");
  host.readPid.mockReturnValue(String(process.pid));
  vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
});

it('becomes ready while optional claim discovery waits and prevents automation until it completes', async () => {
  let finish!: () => void;
  host.syncStart.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) => key === 'encryptedSyncEnabled' ? true : fallback } as never);
  await startNodeHost();
  expect(host.writePid).toHaveBeenCalled();
  const canUseAccount = host.background.mock.calls[0]![3] as (id: string) => boolean;
  expect(canUseAccount('account')).toBe(false);
  finish();
  await Promise.resolve();
  expect(canUseAccount('account')).toBe(true);
});
afterEach(async () => {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    for (const listener of process.listeners(signal)) if (!signals.has(listener)) process.removeListener(signal, listener);
  }
  vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks();
  await removeTestDirectory(storageRoot);
});

it("waits for VS Code's port release, writes the SQLite PID only after bind, and shuts down once", async () => {
  vi.useFakeTimers(); vi.stubEnv("CODEX_MANAGER_HANDOFF", "1");
  host.start.mockRejectedValueOnce(new Error("port already owned by another host")).mockResolvedValue(undefined);
  const launch = startNodeHost();
  await vi.advanceTimersByTimeAsync(0);
  expect(host.writePid).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(150); await launch;
  expect(host.start).toHaveBeenCalledTimes(2);
  expect(host.coordinate).toHaveBeenCalledOnce();
  expect(host.background).toHaveBeenCalledOnce();
  expect(host.registerLogs).toHaveBeenCalledOnce();
  expect(host.log).toHaveBeenCalledWith("info", "node-host", "Standalone ready", expect.any(Object));
  expect(host.writePid).toHaveBeenCalledWith("always-online-relay.pid", String(process.pid));
  const stop = process.listeners("SIGTERM").find(listener => !signals.has(listener))!;
  stop(); stop();
  await vi.advanceTimersByTimeAsync(0);
  expect(host.stop).toHaveBeenCalledOnce();
  expect(host.deletePid).toHaveBeenCalledWith("always-online-relay.pid");
  expect(host.close).toHaveBeenCalledOnce();
  expect(host.closeLogs).toHaveBeenCalledWith(true);
  expect(host.cancelRecovery).toHaveBeenCalledOnce();
  expect(host.captureRecovery).toHaveBeenCalledOnce();
  expect(host.captureRecovery.mock.invocationCallOrder[0]).toBeLessThan(host.stop.mock.invocationCallOrder[0]!);
  expect(host.captureRecovery.mock.invocationCallOrder[0]).toBeLessThan(host.close.mock.invocationCallOrder[0]!);
  expect(host.flushSessions).toHaveBeenCalledOnce();
  expect(host.repoFlush).toHaveBeenCalledOnce();
  expect(host.repoFlush.mock.invocationCallOrder[0]).toBeLessThan(host.repoDispose.mock.invocationCallOrder[0]!);
  expect(host.desktopObserve).toHaveBeenCalledOnce();
});

it.each(['storage-full', 'stalled'] as const)('reports an unconfirmed account flush after %s and still closes the host', async failure => {
  vi.useFakeTimers();
  if (failure === 'storage-full') host.repoFlush.mockRejectedValue(new Error('Storage full'));
  else host.repoFlush.mockReturnValue(new Promise(() => undefined));
  await startNodeHost();
  process.listeners('SIGTERM').find(listener => !signals.has(listener))!();
  await vi.advanceTimersByTimeAsync(failure === 'stalled' ? 1_501 : 0);
  expect(host.log).toHaveBeenCalledWith('warning', 'node-host', 'Standalone shutdown could not confirm the final account save', undefined, expect.any(Error));
  expect(host.close).toHaveBeenCalledOnce();
});

it("refuses a competing direct launch and leaves the active owner's PID intact", async () => {
  vi.stubEnv("CODEX_MANAGER_HANDOFF", "");
  host.start.mockRejectedValue(new Error("port already owned by another host"));
  host.readPid.mockReturnValue("999999");
  await expect(startNodeHost()).rejects.toThrow("already owned");
  expect(host.background).not.toHaveBeenCalled();
  expect(host.captureRecovery).not.toHaveBeenCalled();
  expect(host.start).toHaveBeenCalledOnce();
  expect(host.log).toHaveBeenCalledWith("error", "node-host", "Standalone startup failed", expect.any(Object), expect.any(Error));
  expect(host.writePid).not.toHaveBeenCalled();
  expect(host.deletePid).not.toHaveBeenCalled();
  expect(host.repoDispose).toHaveBeenCalledOnce();
  expect(host.close).toHaveBeenCalledOnce();
});

it("replaces a stale PID only after the new host owns the port", async () => {
  vi.stubEnv("CODEX_MANAGER_HANDOFF", "");
  host.readPid.mockReturnValue("999999999");
  await startNodeHost();
  expect(host.deletePid).not.toHaveBeenCalled();
  expect(host.listening.mock.invocationCallOrder[0]).toBeLessThan(host.writePid.mock.invocationCallOrder[0]!);
  expect(host.writePid).toHaveBeenCalledWith("always-online-relay.pid", String(process.pid));
});

it('retries a locked startup database before exposing readiness or running recovery', async () => {
  vi.useFakeTimers();
  host.start.mockRejectedValueOnce(Object.assign(new Error('database is locked'), { errcode: 5 })).mockResolvedValue(undefined);
  const launch = startNodeHost();
  await vi.advanceTimersByTimeAsync(0);
  expect(host.writePid).not.toHaveBeenCalled();
  expect(host.background).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(150);
  await launch;
  expect(host.start).toHaveBeenCalledTimes(2);
  expect(host.writePid).toHaveBeenCalledOnce();
  expect(host.background).toHaveBeenCalledOnce();
});

it("enables Web Dashboard automatically for direct standalone launches when disabled", async () => {
  const update = vi.fn().mockResolvedValue(undefined);
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
    get: (key: string, fallback: unknown) => key === "webDashboardEnabled" ? false : fallback,
    update
  } as never);
  await startNodeHost();
  expect(update).toHaveBeenCalledWith("webDashboardEnabled", true, vscode.ConfigurationTarget.Global);
  expect(host.start).toHaveBeenCalledOnce();
});

it("preserves a disabled Web Dashboard setting during VS Code handoff launches", async () => {
  vi.stubEnv("CODEX_MANAGER_HANDOFF", "1");
  const update = vi.fn().mockResolvedValue(undefined);
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
    get: (key: string, fallback: unknown) => key === "webDashboardEnabled" ? false : fallback,
    update
  } as never);
  host.listening.mockReturnValue(false);
  await expect(startNodeHost()).rejects.toThrow("Enable Web Dashboard");
  expect(update).not.toHaveBeenCalled();
});

it("reports an inactive dashboard as a startup failure before saving its PID or starting recovery", async () => {
  host.listening.mockReturnValue(false);
  await expect(startNodeHost()).rejects.toThrow("Enable Web Dashboard");
  expect(host.writePid).not.toHaveBeenCalled();
  expect(host.background).not.toHaveBeenCalled();
  expect(host.captureRecovery).not.toHaveBeenCalled();
  expect(host.log).not.toHaveBeenCalledWith("info", "node-host", "Standalone ready", expect.anything());
  expect(host.stop).toHaveBeenCalledOnce();
});

it("bounds handoff retries and immediately preserves non-port startup errors", async () => {
  vi.useFakeTimers(); vi.stubEnv("CODEX_MANAGER_HANDOFF", "1");
  host.start.mockRejectedValue(new Error("port already owned by another host"));
  const launch = expect(startNodeHost()).rejects.toThrow("already owned");
  await vi.advanceTimersByTimeAsync(8_200); await launch;
  expect(host.writePid).not.toHaveBeenCalled();
  host.start.mockClear().mockRejectedValue(new Error("authentication storage unavailable"));
  await expect(startNodeHost()).rejects.toThrow("authentication storage unavailable");
  expect(host.start).toHaveBeenCalledOnce();
});

it("closes storage and the repository when repository initialization fails", async () => {
  host.repoInit.mockRejectedValueOnce(new Error("SQLITE_FULL"));
  await expect(startNodeHost()).rejects.toThrow("SQLITE_FULL");
  expect(host.start).not.toHaveBeenCalled();
  expect(host.close).toHaveBeenCalledOnce();
  expect(host.captureRecovery).not.toHaveBeenCalled();
});

it.each(['failed', 'timeout'] as const)('retains earlier recovery and completes shutdown when final capture %s', async mode => {
  vi.useFakeTimers();
  if (mode === 'failed') host.captureRecovery.mockRejectedValue(new Error('SQLITE_FULL'));
  else host.captureRecovery.mockImplementation((_context, _enabled, _running, _open, signal: AbortSignal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
  await startNodeHost();
  const stop = process.listeners('SIGTERM').find(listener => !signals.has(listener))!;
  stop();
  await vi.advanceTimersByTimeAsync(mode === 'timeout' ? 5_001 : 0);
  expect(host.log).toHaveBeenCalledWith('warning', 'node-host', expect.stringContaining('previous snapshot retained'), undefined, expect.any(Error));
  expect(host.captureRecovery).toHaveBeenCalledOnce();
  expect(host.close).toHaveBeenCalledOnce();
});

it('records a shutdown failure with the original error and exits unsuccessfully', async () => {
  vi.useFakeTimers();
  const error = new Error('Dashboard close failed');
  host.stop.mockRejectedValueOnce(error);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await startNodeHost();
  process.listeners('SIGTERM').find(listener => !signals.has(listener))!();
  await vi.advanceTimersByTimeAsync(0);
  expect(host.log).toHaveBeenCalledWith('error', 'host-lifecycle', 'Standalone shutdown failed', expect.objectContaining({phase:'failed'}), error);
  expect(host.log).not.toHaveBeenCalledWith('info', 'host-lifecycle', 'Standalone shutdown completed', expect.anything(), undefined);
  expect(process.exit).toHaveBeenCalledWith(1);
});
