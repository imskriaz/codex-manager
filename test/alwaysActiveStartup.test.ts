import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import { AlwaysOnlineServer } from '../src/services/alwaysOnlineServer';
import { installRelayStartup } from '../src/utils/relayStartup';
import { removeTestDirectory } from './testFilesystem';

vi.mock('../src/utils/relayStartup', () => ({
  installRelayStartup: vi.fn(async () => undefined),
  removeRelayStartup: vi.fn(async () => undefined),
  resolveNodeExecutable: vi.fn(async () => process.execPath)
}));
vi.mock('../src/utils/persistentLog', () => ({ recordPersistentEvent: vi.fn() }));

let root: string;
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
beforeEach(async () => {
  vi.clearAllMocks();
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
  root = await mkdtemp(join(tmpdir(), 'manager-startup-'));
  vi.stubEnv('CODEX_MANAGER_STORAGE_ROOT', root);
});
afterEach(async () => {
  Object.defineProperty(process, 'platform', platform);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await removeTestDirectory(root);
});

function server(alwaysActive: boolean, startWithSystem: boolean) {
  const settings = { alwaysActive, alwaysActiveStartWithSystem: startWithSystem, webDashboardEnabled: true, webSocketServerEnabled: false };
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
    get: (key: string, fallback: unknown) => settings[key as keyof typeof settings] ?? fallback,
    update: vi.fn(async (key: string, value: boolean) => { settings[key as keyof typeof settings] = value; })
  } as never);
  const secrets = new Map<string, string>();
  const host = new AlwaysOnlineServer({
    extensionUri: { fsPath: root },
    secrets: { get: async (key: string) => secrets.get(key), store: async (key: string, value: string) => { secrets.set(key, value); } }
  } as never, undefined, async () => true) as any;
  host.sessionActive = true;
  const spawn = vi.spyOn(host, 'spawnPreparedRelay').mockImplementation(() => undefined);
  return { host, spawn, settings };
}

it('keeps shutdown handoff usable when enabled boot-task setup fails', async () => {
  const error = new Error('Access is denied');
  vi.mocked(installRelayStartup).mockRejectedValueOnce(error);
  const { host, spawn } = server(true, true);
  await expect(host.applyConfiguration()).resolves.toBe('paused');
  expect(installRelayStartup).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('start-node.cjs'), process.execPath);
  expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining(error.message));
  await host.prepareForShutdown();
  host.dispose();
  expect(spawn).toHaveBeenCalledOnce();
});

it('prepares Always Active without touching Task Scheduler or warning when startup is off', async () => {
  const { host, spawn } = server(true, false);
  await expect(host.applyConfiguration()).resolves.toBe('paused');
  expect(installRelayStartup).not.toHaveBeenCalled();
  expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
  host.dispose();
  expect(spawn).toHaveBeenCalledOnce();
});

it('prepares Windows boot with Always Active off without launching a shutdown host', async () => {
  const { host, spawn } = server(false, true);
  await expect(host.applyConfiguration()).resolves.toBe('paused');
  expect(installRelayStartup).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('start-node.cjs'), process.execPath);
  host.dispose();
  expect(spawn).not.toHaveBeenCalled();
});

it('can hand off while optional boot registration is still pending', async () => {
  let finish!: () => void;
  vi.mocked(installRelayStartup).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const { host, spawn } = server(true, true);
  const stop = vi.spyOn(host, 'stop').mockResolvedValue(undefined);
  const preparation = host.applyConfiguration();
  await vi.waitFor(() => expect(installRelayStartup).toHaveBeenCalledOnce());
  await host.prepareForShutdown();
  host.dispose();
  expect(spawn).toHaveBeenCalledOnce();
  finish();
  await expect(preparation).resolves.toBe('stopped');
  expect(stop).not.toHaveBeenCalled();
});

it('applies the latest boot toggle without disarming an existing Always Active handoff', async () => {
  let finish!: () => void;
  vi.mocked(installRelayStartup).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const { host, spawn, settings } = server(true, true);
  const stop = vi.spyOn(host, 'stop').mockResolvedValue(undefined);
  const preparation = host.applyConfiguration();
  await vi.waitFor(() => expect(installRelayStartup).toHaveBeenCalledOnce());
  settings.alwaysActiveStartWithSystem = false;
  const changed = host.applyConfiguration();
  await host.prepareForShutdown();
  finish();
  await expect(preparation).resolves.toBe('paused');
  await expect(changed).resolves.toBe('paused');
  expect(installRelayStartup).toHaveBeenCalledOnce();
  expect(stop).not.toHaveBeenCalled();
  host.dispose();
  expect(spawn).toHaveBeenCalledOnce();
});

it.each(['win32', 'darwin'])('enables startup only after registration and verification finish on %s', async platformName => {
  Object.defineProperty(process, 'platform', { ...platform, value: platformName });
  let finish!: () => void;
  vi.mocked(installRelayStartup).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const { host, spawn, settings } = server(false, false);
  const enabling = host.enableSystemStartup();
  await vi.waitFor(() => expect(installRelayStartup).toHaveBeenCalledOnce());
  expect(settings.alwaysActiveStartWithSystem).toBe(false);
  finish();
  await enabling;
  expect(settings.alwaysActiveStartWithSystem).toBe(true);
  expect(settings.alwaysActive).toBe(false);
  expect(spawn).not.toHaveBeenCalled();
});

it.each(['win32', 'darwin'])('preserves the registration error and leaves startup disabled after failed verification on %s', async platformName => {
  Object.defineProperty(process, 'platform', { ...platform, value: platformName });
  const error = new Error('Access is denied');
  vi.mocked(installRelayStartup).mockRejectedValueOnce(error);
  const { host, settings } = server(true, false);
  await expect(host.enableSystemStartup()).rejects.toBe(error);
  expect(settings.alwaysActiveStartWithSystem).toBe(false);
  expect(settings.alwaysActive).toBe(true);
});

it('keeps the boot preference for retry when verification fails, preserving Always Active', async () => {
  vi.mocked(installRelayStartup).mockRejectedValueOnce(new Error('Access is denied'));
  const { host, settings, spawn } = server(true, true);
  await host.applyConfiguration();
  expect(settings.alwaysActiveStartWithSystem).toBe(true);
  host.dispose();
  expect(spawn).toHaveBeenCalledOnce();
});

it('replaces the Task Scheduler PowerShell stack with an elevated restart command', async () => {
  const originalHost = Object.getOwnPropertyDescriptor(vscode.env, 'appHost');
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  try {
    vi.mocked(installRelayStartup).mockRejectedValueOnce(new Error('Windows Task Scheduler register failed. Run the Manager host as administrator. At line:47 char:21'));
    const { host } = server(true, true);
    await expect(host.applyConfiguration()).resolves.toBe('paused');
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('codex-manager --restart'));
  } finally {
    if (originalHost) Object.defineProperty(vscode.env, 'appHost', originalHost);
    else Reflect.deleteProperty(vscode.env, 'appHost');
  }
});

it('rejects unsupported systems and a disabled dashboard before registration', async () => {
  const { host, settings } = server(false, false);
  settings.webDashboardEnabled = false;
  await expect(host.enableSystemStartup()).rejects.toThrow('Enable Web Dashboard');
  Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
  await expect(host.enableSystemStartup()).rejects.toThrow('requires Windows');
  expect(installRelayStartup).not.toHaveBeenCalled();
});
