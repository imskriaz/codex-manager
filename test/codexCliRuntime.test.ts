import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";

const fixture = vi.hoisted(() => ({ values: new Map<string, unknown>(), exec: vi.fn(), controller: new AbortController() }));
vi.mock("child_process", () => ({ execFile: fixture.exec }));
vi.mock("../src/utils/relayStartup", () => ({ resolveNodeExecutable: async () => process.execPath }));
vi.mock("../src/utils/crossWindowOperations", () => ({ runCrossWindowExclusive: (_key: string, _label: string, task: (signal: AbortSignal) => unknown) => task(fixture.controller.signal) }));
vi.mock("../src/storage/sqliteState", () => ({ getSqliteStateStore: () => ({ get: (_namespace: string, key: string) => fixture.values.get(key), set: (_namespace: string, key: string, value: unknown) => fixture.values.set(key, value), transaction: (work: () => unknown) => work() }) }));
vi.mock("../src/utils/persistentLog", () => ({ recordPersistentEvent: vi.fn() }));
import { bundledCodexCli, discoverBundledCodexCli, installManagedCodexCli, managedCodexCli, resolveCodexNpmBinary, installManagedClaudeCli, managedClaudeCli } from "../src/services/codexCliRuntime";

const roots: string[] = [];

it('launches the native Windows npm binary directly instead of its visible child-spawning wrapper', async () => {
  if (process.platform !== 'win32') return;
  const root = await mkdtemp(path.join(os.tmpdir(), 'manager-native-cli-')); roots.push(root);
  const script = path.join(root, 'bin', 'codex.js');
  await mkdir(path.dirname(script), {recursive:true}); await writeFile(script, '');
  await writeFile(path.join(root, 'package.json'), JSON.stringify({name:'@openai/codex'}));
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  const pkg = path.join(root, 'node_modules', '@openai', `codex-win32-${arch}`);
  const binary = path.join(pkg, 'vendor', `${arch === 'arm64' ? 'aarch64' : 'x86_64'}-pc-windows-msvc`, 'bin', 'codex.exe');
  await mkdir(path.dirname(binary), {recursive:true}); await writeFile(binary, '');
  await writeFile(path.join(pkg, 'package.json'), JSON.stringify({name:`@openai/codex-win32-${arch}`}));
  expect(await resolveCodexNpmBinary(script)).toBe(binary);
  await rm(binary);
  await expect(resolveCodexNpmBinary(script)).rejects.toThrow('no native Windows executable');
  const custom = path.join(root, 'custom.cjs');
  expect(await resolveCodexNpmBinary(custom)).toBe(custom);
});
afterEach(async () => {
  vi.unstubAllEnvs(); fixture.values.clear(); fixture.exec.mockReset(); fixture.controller = new AbortController();
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

it("finds bundled CLI versions without a VS Code registry and tolerates missing extension roots", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "manager-cli-discovery-")); roots.push(root);
  for (const name of ["openai.chatgpt-26.9.1", "openai.chatgpt-26.10.1", "other.extension-1.0.0"]) await mkdir(path.join(root, name));
  await writeFile(path.join(root, "openai.chatgpt-99.0.0"), "not a directory");
  expect(await discoverBundledCodexCli([path.join(root, "missing"), root, root])).toEqual([
    bundledCodexCli(path.join(root, "openai.chatgpt-26.10.1")), bundledCodexCli(path.join(root, "openai.chatgpt-26.9.1"))
  ]);
  expect(bundledCodexCli(root, "win32", "arm64")).toBe(path.join(root, "bin", "windows-arm64", "codex.exe"));
  expect(bundledCodexCli(root, "darwin", "arm64")).toBe(path.join(root, "bin", "macos-aarch64", "codex"));
});

async function installFixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "manager-cli-install-")); roots.push(root);
  const npm = path.join(root, "npm-cli.js"); await writeFile(npm, "");
  vi.stubEnv("CODEX_MANAGER_STORAGE_ROOT", root); vi.stubEnv("npm_execpath", npm);
  return { root, npm };
}

it("shares an explicit install, verifies it before publishing readiness, and reuses it", async () => {
  const { root, npm } = await installFixture();
  fixture.exec.mockImplementation((_node, _args, _options, callback) => { queueMicrotask(() => callback(null, '1.2.3')); });
  const [one, two] = await Promise.all([installManagedCodexCli(), installManagedCodexCli()]);
  expect(one).toBe(two); expect(managedCodexCli()).toBe(one);
  expect(fixture.exec).toHaveBeenCalledTimes(2);
  expect(fixture.exec.mock.calls[0][1]).toEqual(expect.arrayContaining([npm, "install", "--include=optional", "--ignore-scripts", "@openai/codex"]));
  expect(fixture.exec.mock.calls[0][2]).toMatchObject({ timeout: 60_000, windowsHide: true, cwd: path.join(root, "runtime", "codex-cli") });
  expect(fixture.exec.mock.calls[1][1]).toEqual([one, "--version"]);
  await installManagedCodexCli();
  expect(fixture.exec).toHaveBeenCalledTimes(3);
});

it.each(["ENOSPC", "ETIMEDOUT", "offline"])("keeps a failed %s install unready and permits retry", async reason => {
  await installFixture();
  fixture.exec.mockImplementationOnce((_node, _args, _options, callback) => { queueMicrotask(() => callback(new Error(reason))); });
  await expect(installManagedCodexCli()).rejects.toThrow("network access and free disk space");
  expect(managedCodexCli()).toBeUndefined();
  fixture.exec.mockImplementation((_node, _args, _options, callback) => { queueMicrotask(() => callback(null, '1.2.3')); });
  await expect(installManagedCodexCli()).resolves.toEqual(expect.any(String));
});

it("does not publish a partially installed CLI when its version check fails", async () => {
  await installFixture();
  fixture.exec.mockImplementation((_node, args, _options, callback) => { queueMicrotask(() => callback(args.includes("--version") ? new Error("missing platform package") : null)); });
  await expect(installManagedCodexCli()).rejects.toThrow("could not be installed or verified");
  expect(managedCodexCli()).toBeUndefined();
});

it("downloads a fresh latest runtime for an update and selects it only after verification", async () => {
  const { root } = await installFixture();
  fixture.exec.mockImplementation((_node, _args, _options, callback) => queueMicrotask(() => callback(null, '1.2.3')));
  const original = await installManagedCodexCli();
  let finishVersion!: () => void;
  fixture.exec.mockImplementation((_node, args, _options, callback) => {
    if (args.includes('--version')) finishVersion = () => callback(null, '1.2.3');
    else queueMicrotask(() => callback(null, '1.2.3'));
  });
  const first = installManagedCodexCli(true), second = installManagedCodexCli(true);
  await vi.waitFor(() => expect(finishVersion).toBeTypeOf('function'));
  expect(managedCodexCli()).toBe(original);
  finishVersion();
  const next = await first;
  expect(await second).toBe(next);
  expect(next).not.toBe(original);
  expect(next.startsWith(path.join(root, 'runtime', 'codex-cli-update-'))).toBe(true);
  expect(managedCodexCli()).toBe(next);
  expect(fixture.exec.mock.calls.some(call => call[1].includes('@openai/codex@latest'))).toBe(true);
});

it.each(['offline', 'storage full', 'verification failed', 'ownership lost'])("keeps the previous runtime after an update failure: %s", async reason => {
  await installFixture();
  fixture.exec.mockImplementation((_node, _args, _options, callback) => queueMicrotask(() => callback(null, '1.2.3')));
  const original = await installManagedCodexCli();
  fixture.exec.mockImplementation((_node, args, _options, callback) => {
    if (reason === 'ownership lost') fixture.controller.abort(new Error(reason));
    queueMicrotask(() => callback(reason === 'verification failed' && !args.includes('--version') ? null : new Error(reason)));
  });
  await expect(installManagedCodexCli(true)).rejects.toThrow(reason);
  expect(managedCodexCli()).toBe(original);
});

it("keeps the installation unready after losing ownership", async () => {
  await installFixture();
  fixture.exec.mockImplementation((_node, _args, _options, callback) => {
    fixture.controller.abort(new Error("ownership lost")); queueMicrotask(() => callback(null, '1.2.3'));
  });
  await expect(installManagedCodexCli()).rejects.toThrow("could not be installed or verified");
  expect(managedCodexCli()).toBeUndefined();
});

it('downloads Claude separately, links its native executable and verifies before reuse', async () => {
  const { root, npm } = await installFixture();
  fixture.exec.mockImplementation((_node, _args, _options, callback) => queueMicrotask(() => callback(null, '1.2.3')));
  const [one, two] = await Promise.all([installManagedClaudeCli(), installManagedClaudeCli()]);
  expect(one).toBe(two); expect(managedClaudeCli()).toBe(one); expect(managedCodexCli()).toBeUndefined();
  expect(fixture.exec).toHaveBeenCalledTimes(3);
  expect(fixture.exec.mock.calls[0][1]).toEqual(expect.arrayContaining([npm, 'install', '--ignore-scripts', '--include=optional', '@anthropic-ai/claude-code']));
  expect(fixture.exec.mock.calls[0][2]).toMatchObject({ cwd: path.join(root, 'runtime', 'claude-cli'), timeout: 60_000 });
  expect(fixture.exec.mock.calls[1][1][0]).toBe(path.join(path.dirname(path.dirname(one)), 'install.cjs'));
  expect(fixture.exec.mock.calls[2].slice(0, 2)).toEqual([one, ['--version']]);
  await installManagedClaudeCli(); expect(fixture.exec).toHaveBeenCalledTimes(4);
});

it.each(['invalid version', 'selection changed'])('does not select an update after %s', async reason => {
  await installFixture();
  fixture.exec.mockImplementation((_node, _args, _options, callback) => queueMicrotask(() => callback(null, '1.2.3')));
  const previous = await installManagedCodexCli();
  if (reason === 'invalid version') fixture.exec.mockImplementation((_node, _args, _options, callback) => queueMicrotask(() => callback(null, 'not a runtime')));
  await expect(installManagedCodexCli(true, () => { if (reason === 'selection changed') throw new Error(reason); })).rejects.toThrow(reason === 'invalid version' ? 'no recognizable version' : reason);
  expect(managedCodexCli()).toBe(previous);
});

it.each(['install.cjs', '--version'])('keeps Claude unavailable when %s fails and preserves the failure', async failed => {
  await installFixture();
  fixture.exec.mockImplementation((_node, args, _options, callback) => queueMicrotask(() => callback(args.some((arg: string) => arg.endsWith(failed)) ? new Error('native runtime missing') : null)));
  await expect(installManagedClaudeCli()).rejects.toThrow('native runtime missing');
  expect(managedClaudeCli()).toBeUndefined();
});
