import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { latestManagerRelease, downloadManagerRelease, newerRelease } from '../src/services/managerRelease';
import { manageManagerUpdate, registerManagerUpdates } from '../src/services/managerUpdate';

const f = vi.hoisted(() => ({ env: { appHost: 'desktop' }, install: vi.fn(), busy: vi.fn(), state: new Map() }));
vi.mock('vscode', () => ({ env: f.env, commands: { executeCommand: f.install }, Uri: { file: (file: string) => file } }));
vi.mock('../src/storage/sqliteState', () => ({ getSqliteStateStore: () => ({
  get: (_: string, key: string) => f.state.get(key), set: (_: string, key: string, value: unknown) => f.state.set(key, value)
}) }));
vi.mock('../src/utils/persistentLog', () => ({ recordPersistentEvent: vi.fn() }));
vi.mock('../src/utils/crossWindowOperations', () => ({ runCrossWindowExclusive: (_: string, __: string, run: (signal: AbortSignal) => unknown) => run(new AbortController().signal) }));
vi.mock('../src/services/codexSessionLive', () => ({ listCodexSessionLiveStates: () => [] }));
vi.mock('../src/services/providerActivity', () => ({ isProviderBusy: f.busy }));
const ctx = { extension: { packageJSON: { version: '5.1.2' } }, subscriptions: [] } as never;
const release = { tag_name: 'v5.1.10', body: 'Changes from GitHub', assets: [
  { name: 'codex-manager-5.1.10.vsix', state: 'uploaded', digest: 'sha256:' + '1'.repeat(64) },
  { name: 'codex-manager-5.1.10.tgz', state: 'uploaded', digest: 'sha256:' + '2'.repeat(64) }
] };
beforeEach(() => {
  f.env.appHost = 'desktop'; f.state.clear(); f.busy.mockReturnValue(false); f.install.mockReset();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(release)));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('compares numerical releases and never downgrades', () => {
  expect(newerRelease('5.1.10', '5.1.2')).toBe(true);
  expect(newerRelease('5.1.2', '5.1.10')).toBe(false);
  expect(newerRelease('5.1.2', '5.1.2')).toBe(false);
  expect(newerRelease('5.1.2', '5.1.2-pre.1')).toBe(true);
});
it('keeps automatic updates isolated by installation and returns GitHub notes', async () => {
  expect(await manageManagerUpdate(ctx, { operation: 'configure', enabled: true })).toMatchObject({ enabled: true, host: 'vsix' });
  f.env.appHost = 'node';
  expect(await manageManagerUpdate(ctx, { operation: 'check' })).toMatchObject({ enabled: false, host: 'standalone', notes: release.body, available: true });
  expect((await latestManagerRelease('standalone')).name).toMatch(/\.tgz$/);
  f.env.appHost = 'desktop';
  expect(await manageManagerUpdate(ctx, { operation: 'status' })).toMatchObject({ enabled: true });
});
it('rejects changed releases and active turns before downloading', async () => {
  await expect(manageManagerUpdate(ctx, { operation: 'install', version: '5.1.5' })).rejects.toThrow('different release');
  f.busy.mockReturnValue(true);
  await expect(manageManagerUpdate(ctx, { operation: 'install', version: '5.1.10' })).rejects.toThrow('busy');
  expect(fetch).toHaveBeenCalledTimes(2);
});
it('rejects a mismatched package digest', async () => {
  await expect(downloadManagerRelease(await latestManagerRelease('vsix'))).rejects.toThrow('verification failed');
  expect(f.install).not.toHaveBeenCalled();
});
it('installs only the verified VSIX through the editor and waits for reload', async () => {
  const bytes = await new JSZip().file('extension/package.json', JSON.stringify({ name: 'codex-manager', publisher: 'imskriaz', version: '5.1.10' })).generateAsync({ type: 'nodebuffer' });
  const asset = { ...release.assets[0], digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex') };
  vi.mocked(fetch).mockImplementation(async url => String(url).endsWith('.vsix') ? new Response(bytes) : Response.json({ ...release, assets: [asset] }));
  f.install.mockImplementation(async (cmd, file) => {
    expect(cmd).toBe('workbench.extensions.installExtension');
    expect(await readFile(file)).toEqual(bytes);
  });
  const action = { operation: 'install', version: '5.1.10' } as const;
  expect((await manageManagerUpdate(ctx, action)).message).toMatch(/Reload/);
  await manageManagerUpdate(ctx, action);
  expect(f.install).toHaveBeenCalledOnce();
});
it('checks on a timer only while opted in and idle', async () => {
  vi.useFakeTimers();
  registerManagerUpdates(ctx);
  await vi.advanceTimersByTimeAsync(60000);
  expect(fetch).not.toHaveBeenCalled();
  await manageManagerUpdate(ctx, { operation: 'configure', enabled: true });
  f.busy.mockReturnValue(true);
  await vi.advanceTimersByTimeAsync(60000);
  expect(fetch).not.toHaveBeenCalled();
  f.busy.mockReturnValue(false);
  vi.mocked(fetch).mockImplementation(async () => Response.json({ ...release, tag_name: 'v5.1.2' }));
  await vi.advanceTimersByTimeAsync(180000);
  expect(fetch).toHaveBeenCalledOnce();
});
