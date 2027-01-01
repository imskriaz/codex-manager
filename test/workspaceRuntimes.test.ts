import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ resolveCodex: vi.fn(), resolveClaude: vi.fn(), installCodex: vi.fn(), installClaude: vi.fn(), exec: vi.fn(), values: new Map<string, unknown>(), intents: new Map<string, unknown>(), update: vi.fn() }));
vi.mock('../src/services/codexSessionResume', () => ({ resolveCodexCliExecutable: fixture.resolveCodex }));
vi.mock('../src/services/claudeCliRuntime', () => ({ resolveClaudeCliExecutable: fixture.resolveClaude }));
const antigravity = vi.hoisted(() => ({ resolve: vi.fn(), install: vi.fn(), release: vi.fn(), update: vi.fn() }));
vi.mock('../src/services/antigravityCliRuntime', () => ({
  resolveAntigravityCli: antigravity.resolve, installManagedAntigravityCli: antigravity.install,
  readAntigravityRelease: antigravity.release, updateAntigravityCli: antigravity.update
}));
vi.mock('../src/services/codexCliRuntime', () => ({ installManagedCodexCli: fixture.installCodex, installManagedClaudeCli: fixture.installClaude, resolveCodexNpmBinary: async (file: string) => file }));
vi.mock('node:child_process', () => ({ execFile: fixture.exec }));
vi.mock('../src/storage/sqliteState', () => ({ getSqliteStateStore: () => ({ get: (_namespace: string, key: string) => fixture.intents.get(key) }) }));
vi.mock('../src/storage/sqliteContext', () => ({ updateConfigurationBatch: async (config: { update: (key: string, value: unknown) => Promise<void> }, updates: Array<[string, unknown]>) => { for (const [key, value] of updates) await config.update(key, value); } }));
vi.mock('../src/infrastructure/config/extensionSettings', () => ({ getCodexManagerConfiguration: () => ({ get: (key: string, fallback?: unknown) => fixture.values.get(key) ?? fallback, update: fixture.update }), isRuntimeModuleEnabled: vi.fn(() => false), assertRuntimeModuleEnabled: vi.fn() }));
import { manageWorkspaceRuntime, migrateWorkspaceRuntimeModules } from '../src/services/workspaceRuntimes';

beforeEach(() => {
  vi.clearAllMocks(); fixture.values.clear(); fixture.intents.clear();
  fixture.resolveCodex.mockResolvedValue({ command: '/installed/codex', prefixArgs: [] }); fixture.resolveClaude.mockResolvedValue('/installed/claude');
  fixture.installCodex.mockResolvedValue('/managed/codex.js'); fixture.installClaude.mockResolvedValue('/managed/claude.exe');
  fixture.exec.mockImplementation((_command, _args, _options, callback) => queueMicrotask(() => callback(null, '2.1.330 (Claude Code)')));
  fixture.update.mockImplementation(async (key, value) => { fixture.values.set(key, value); });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, text: async () => JSON.stringify({ version: '2.1.331' }) })));
});
afterEach(() => vi.unstubAllGlobals());

it('installs and verifies Antigravity only when explicitly enabled', async () => {
  antigravity.resolve.mockResolvedValue(undefined);
  antigravity.install.mockResolvedValue('/managed/agy.exe');
  expect(await manageWorkspaceRuntime('antigravity', 'check')).toMatchObject({ available: false });
  expect(antigravity.install).not.toHaveBeenCalled();
  expect(await manageWorkspaceRuntime('antigravity', 'enable')).toMatchObject({ available: true, enabled: true, executable: '/managed/agy.exe' });
  expect(antigravity.install).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
  expect(fixture.exec).toHaveBeenCalledWith('/managed/agy.exe', ['--version'], expect.any(Object), expect.any(Function));
  expect(fixture.exec.mock.calls[0][2].env.ELECTRON_RUN_AS_NODE).toBeUndefined();
});

it('checks the vendor Antigravity release and preserves an up-to-date CLI', async () => {
  antigravity.resolve.mockResolvedValue('/installed/agy.exe');
  antigravity.release.mockResolvedValue({ version: '1.6.3' });
  fixture.exec.mockImplementation((_command, _args, _options, callback) => queueMicrotask(() => callback(null, '1.6.3')));
  expect(await manageWorkspaceRuntime('antigravity', 'checkUpdate')).toMatchObject({ latestVersion: '1.6.3', updateAvailable: false });
  expect(await manageWorkspaceRuntime('antigravity', 'update')).toMatchObject({ version: '1.6.3', updateAvailable: false });
  expect(antigravity.update).not.toHaveBeenCalled();
});

it.each(['codex', 'claude'] as const)('verifies and reuses installed %s without downloading or querying a model', async provider => {
  const result = await manageWorkspaceRuntime(provider, 'enable');
  expect(result).toMatchObject({ provider, available: true, enabled: true, executable: `/installed/${provider}`, version: '2.1.330 (Claude Code)' });
  expect(fixture.exec.mock.calls[0][1]).toEqual(['--version']);
  expect(fixture.installClaude).not.toHaveBeenCalled(); expect(fixture.installCodex).not.toHaveBeenCalled();
  expect(fixture.values.get(`${provider}ModuleEnabled`)).toBe(true); expect(fixture.values.get('cliIntegrationEnabled')).toBe(true);
  expect(fixture.values.has(`${provider === 'codex' ? 'claude' : 'codex'}ModuleEnabled`)).toBe(false);
  expect(result.loginCommand).toContain(provider === 'claude' ? 'auth login' : 'login');
});

it.each(['codex', 'claude'] as const)('installs missing %s only on enable and verifies before enabling', async provider => {
  if (provider === 'codex') fixture.resolveCodex.mockRejectedValue(new Error('Codex CLI was not found on this PC. Open Settings.'));
  else fixture.resolveClaude.mockResolvedValue(undefined);
  expect(await manageWorkspaceRuntime(provider, 'check')).toMatchObject({ available: false });
  expect(fixture.installClaude).not.toHaveBeenCalled(); expect(fixture.installCodex).not.toHaveBeenCalled();
  const [one, two] = await Promise.all([manageWorkspaceRuntime(provider, 'enable'), manageWorkspaceRuntime(provider, 'enable')]);
  expect(one).toEqual(two); expect(one.enabled).toBe(true);
  expect(provider === 'codex' ? fixture.installCodex : fixture.installClaude).toHaveBeenCalledOnce();
});

it('does not replace a broken installation or enable a failed version probe', async () => {
  fixture.exec.mockImplementation((_command, _args, _options, callback) => queueMicrotask(() => callback(new Error('Unsupported executable'))));
  await expect(manageWorkspaceRuntime('claude', 'enable')).rejects.toThrow('Unsupported executable');
  expect(fixture.installClaude).not.toHaveBeenCalled(); expect(fixture.update).not.toHaveBeenCalled();
});

it('keeps a missing runtime off on download failure and permits a retry', async () => {
  fixture.resolveClaude.mockResolvedValue(undefined); fixture.installClaude.mockRejectedValueOnce(new Error('No disk space'));
  await expect(manageWorkspaceRuntime('claude', 'enable')).rejects.toThrow('No disk space'); expect(fixture.update).not.toHaveBeenCalled();
  expect(await manageWorkspaceRuntime('claude', 'enable')).toMatchObject({ enabled: true });
});

it('does not overwrite a disable requested during setup', async () => {
  fixture.exec.mockImplementation((_command, _args, _options, callback) => { fixture.intents.set('claude-module-intent', 'disabled'); queueMicrotask(() => callback(null, '2.1.330')); });
  await expect(manageWorkspaceRuntime('claude', 'enable')).rejects.toThrow('settings changed'); expect(fixture.update).not.toHaveBeenCalled();
});

it('does not claim enabling succeeded when the setting was not saved', async () => {
  fixture.update.mockResolvedValue(undefined);
  await expect(manageWorkspaceRuntime('claude', 'enable')).rejects.toThrow('enabling the module was not confirmed');
});

it('migrates only verified existing providers and never downloads during migration', async () => {
  fixture.resolveClaude.mockResolvedValue(undefined);
  await migrateWorkspaceRuntimeModules(['codex', 'claude']);
  expect(fixture.values.get('codexModuleEnabled')).toBe(true); expect(fixture.values.has('claudeModuleEnabled')).toBe(false);
  expect(fixture.installCodex).not.toHaveBeenCalled(); expect(fixture.installClaude).not.toHaveBeenCalled();
});

it('updates Codex independently and selects the verified CLI without enabling a disabled module', async () => {
  const result = await manageWorkspaceRuntime('codex', 'update');
  expect(fixture.installCodex).toHaveBeenCalledExactlyOnceWith(true, expect.any(Function));
  expect(result).toMatchObject({ provider: 'codex', available: true, enabled: false, executable: '/managed/codex.js' });
  expect(fixture.values.get('codexCliPath')).toBe('/managed/codex.js');
  expect(fixture.values.has('codexModuleEnabled')).toBe(false);
  expect(fixture.values.has('cliIntegrationEnabled')).toBe(false);
});

it('preserves the selected CLI and module settings when updating fails', async () => {
  fixture.values.set('codexCliPath', '/working/codex'); fixture.values.set('codexModuleEnabled', true);
  fixture.installCodex.mockRejectedValueOnce(new Error('download failed'));
  await expect(manageWorkspaceRuntime('codex', 'update')).rejects.toThrow('download failed');
  expect(fixture.values.get('codexCliPath')).toBe('/working/codex');
  expect(fixture.values.get('codexModuleEnabled')).toBe(true);
});

it('rejects a conflicting setup action while an update is running', async () => {
  let finish!: (value: string) => void;
  fixture.installCodex.mockImplementationOnce(() => new Promise<string>(resolve => { finish = resolve; }));
  const update = manageWorkspaceRuntime('codex', 'update');
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  await expect(manageWorkspaceRuntime('codex', 'enable')).rejects.toThrow('Another runtime setup action');
  finish('/managed/codex'); await update;
});

it.each(['codex', 'claude'] as const)('checks %s against its official package without installing anything', async provider => {
  expect(await manageWorkspaceRuntime(provider, 'checkUpdate')).toMatchObject({ version: '2.1.330 (Claude Code)', latestVersion: '2.1.331', updateAvailable: true });
  expect(fetch).toHaveBeenCalledWith(`https://registry.npmjs.org/${provider === 'codex' ? '@openai/codex' : '@anthropic-ai/claude-code'}/latest`, expect.objectContaining({ signal: expect.any(AbortSignal), redirect: 'error' }));
  expect(fixture.installCodex).not.toHaveBeenCalled(); expect(fixture.installClaude).not.toHaveBeenCalled();
  expect(fixture.update).not.toHaveBeenCalled();
});

it.each(['2.1.330', '2.0.999', '1.99.999'])('does not offer a downgrade or reinstall for registry version %s', async latest => {
  vi.mocked(fetch).mockResolvedValue({ ok: true, text: async () => JSON.stringify({ version: latest }) } as never);
  expect(await manageWorkspaceRuntime('codex', 'checkUpdate')).toMatchObject({ updateAvailable: false });
});

it.each(['network', 'invalid', 'partial', 'oversized', 'http'])('preserves update-check failures without changing installation state: %s', async kind => {
  vi.mocked(fetch).mockImplementationOnce(async () => {
    if (kind === 'network') throw new Error('Network unavailable');
    return { ok: kind !== 'http', status: 503, text: async () => kind === 'oversized' ? 'x'.repeat(16001) : kind === 'partial' ? '{' : JSON.stringify({ version: 'unverified' }) } as never;
  });
  await expect(manageWorkspaceRuntime('codex', 'checkUpdate')).rejects.toThrow();
  expect(fixture.installCodex).not.toHaveBeenCalled(); expect(fixture.update).not.toHaveBeenCalled();
});

it('updates Claude independently and preserves its module switch', async () => {
  fixture.resolveClaude.mockResolvedValueOnce('/managed/claude.exe');
  expect(await manageWorkspaceRuntime('claude', 'update')).toMatchObject({ executable: '/managed/claude.exe', enabled: false });
  expect(fixture.installClaude).toHaveBeenCalledExactlyOnceWith(true, expect.any(Function));
  expect(fixture.update).not.toHaveBeenCalled();
});

it('reports a pinned Claude executable after downloading instead of claiming it was selected', async () => {
  await expect(manageWorkspaceRuntime('claude', 'update')).rejects.toThrow('CLAUDE_CLI_PATH');
});

it.each(['path', 'disable'])('preserves a user change made while updating: %s', async change => {
  fixture.values.set('codexCliPath', '/working/codex');
  fixture.installCodex.mockImplementationOnce(async (_update, beforeSelect) => {
    if (change === 'path') fixture.values.set('codexCliPath', '/chosen/codex');
    else fixture.intents.set('codex-module-intent', 'disabled');
    beforeSelect();
    return '/managed/codex';
  });
  await expect(manageWorkspaceRuntime('codex', 'update')).rejects.toThrow('changed during the update');
  expect(fixture.update).not.toHaveBeenCalled();
  expect(fixture.values.get('codexCliPath')).toBe(change === 'path' ? '/chosen/codex' : '/working/codex');
});

it('does not claim the registry was checked by an installation', async () => {
  expect((await manageWorkspaceRuntime('codex', 'update')).updateAvailable).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
});
