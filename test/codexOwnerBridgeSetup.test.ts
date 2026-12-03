import { afterEach, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';
import { spawn } from 'node:child_process';
import * as vscode from 'vscode';
import { setupCodexOwnerBridge } from '../src/services/codexOwnerBridgeSetup';
vi.mock('../src/utils/relayStartup', () => ({ resolveNodeExecutable: async () => process.execPath }));
vi.mock('../src/utils/crossWindowOperations', () => ({ runCrossWindowExclusive: (_key: string, _label: string, work: () => unknown) => work() }));
let root: string | undefined;
afterEach(async () => { vi.unstubAllEnvs(); vi.restoreAllMocks(); if (root) await fs.rm(root, { recursive: true, force: true }); });

it('installs an executable adapter, preserves a custom CLI, and forwards the actual Windows stdio and argument boundaries', async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'owner setup with spaces '));
  vi.stubEnv('CODEX_MANAGER_STORAGE_ROOT', root); vi.stubEnv('CODEX_HOME', root);
  let selected: string = process.execPath;
  const update = vi.fn(async (_key: string, value: string) => { selected = value; });
  vi.mocked(vscode.extensions.getExtension).mockReturnValue({ extensionPath: root } as vscode.Extension<unknown>);
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === 'cliExecutable' ? selected : fallback, update } as unknown as vscode.WorkspaceConfiguration);
  const context = { extensionPath: process.cwd() } as vscode.ExtensionContext;
  expect(await setupCodexOwnerBridge(context)).toBe(true);
  expect(update).toHaveBeenCalledWith('cliExecutable', selected, vscode.ConfigurationTarget.Global);
  const directory = path.dirname(selected);
  expect(JSON.parse(await fs.readFile(path.join(directory, 'owner.json'), 'utf8'))).toEqual({ cli: process.execPath, customCli: process.execPath });
  expect(await setupCodexOwnerBridge(context)).toBe(false);
  // Use the compiled executable, rather than a mocked compiler, to verify Windows pipe inheritance.
  const capture = path.join(root, 'capture args.cjs');
  await fs.writeFile(capture, `process.stdin.on('data',data=>process.stdout.write(JSON.stringify({args:process.argv.slice(2),input:data.toString()})+'\\n'));`);
  await fs.writeFile(path.join(directory, 'launcher.txt'), [process.execPath, capture].join('\n'));
  if (process.platform !== 'win32') return;
  const args = ['hello world', 'quote"here', 'D:\\with space\\', '\u09ac\u09be\u0982\u09b2\u09be'];
  const result = await new Promise<{ args: string[]; input: string }>((resolve, reject) => {
    const child = spawn(selected, args, { windowsHide: true }); let output = '', error = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('Windows launcher did not forward stdio.')); }, 5000);
    child.on('error', reject); child.stdout.on('data', data => { output += data.toString(); }); child.stderr.on('data', data => { error += data.toString(); });
    child.on('exit', code => { clearTimeout(timer); if (code) reject(new Error(error)); else { try { resolve(JSON.parse(output)); } catch (cause) { reject(cause); } } });
    child.stdin.end('bridge stdin');
  });
  expect(result.args.slice(1)).toEqual(args); expect(result.input).toBe('bridge stdin');
  // Keep stdin open across several exchanges: --version and EOF-only tests miss buffering.
  await fs.writeFile(capture, `process.stdout.write('ready');process.stderr.write('diagnostic');process.stdin.on('data',chunk=>{if(chunk.toString()==='quit')process.exit(23);process.stdout.write(chunk);});`);
  const interactive = spawn(selected, [], { windowsHide: true });
  let bytes = Buffer.alloc(0), diagnostic = '';
  const exited = new Promise<number | null>((resolve, reject) => { interactive.on('exit', resolve); interactive.on('error', reject); });
  interactive.stdout.on('data', data => { bytes = Buffer.concat([bytes, data]); });
  interactive.stderr.on('data', data => { diagnostic += data.toString(); });
  try {
    await vi.waitFor(() => { expect(bytes.toString()).toBe('ready'); expect(diagnostic).toBe('diagnostic'); }, { timeout: 5000 });
    for (const chunk of [Buffer.from('{"id":1}\n'), Buffer.from([0, 255, 13, 10, 42])]) {
      const expected = Buffer.concat([bytes, chunk]); interactive.stdin.write(chunk);
      await vi.waitFor(() => expect(bytes).toEqual(expected), { timeout: 5000 });
    }
    interactive.stdin.write('quit');
    expect(await exited).toBe(23);
  } finally { interactive.stdin.end(); interactive.kill(); }
}, 20_000);

it('rebuilds a changed launcher and migrates an old managed override without wrapping itself', async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'owner revision '));
  vi.stubEnv('CODEX_MANAGER_STORAGE_ROOT', root); vi.stubEnv('CODEX_HOME', root);
  const extensionPath = path.join(root, 'extension'), tools = path.join(extensionPath, 'tools');
  await fs.mkdir(tools, { recursive: true });
  for (const file of ['codex-owner-launcher.cs', 'codex-owner-bridge.cjs']) await fs.copyFile(path.join(process.cwd(), 'tools', file), path.join(tools, file));
  let selected = process.execPath;
  const update = vi.fn(async (_key, value) => { selected = value; });
  vi.mocked(vscode.extensions.getExtension).mockReturnValue({ extensionPath: root } as never);
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key, fallback) => key === 'cliExecutable' ? selected : fallback, update } as never);
  const context = { extensionPath } as vscode.ExtensionContext;
  expect(await setupCodexOwnerBridge(context)).toBe(true);
  const original = selected;
  if (process.platform !== 'win32') return;
  await fs.appendFile(path.join(tools, 'codex-owner-launcher.cs'), '\n// Updated source revision\n');
  expect(await setupCodexOwnerBridge(context)).toBe(true);
  expect(selected).not.toBe(original);
  expect(JSON.parse(await fs.readFile(path.join(path.dirname(selected), 'owner.json'), 'utf8')).cli).toBe(process.execPath);
  expect(await setupCodexOwnerBridge(context)).toBe(false);
  selected = path.join(path.dirname(selected), 'codex-owner.exe');
  expect(await setupCodexOwnerBridge(context)).toBe(true);
  expect(JSON.parse(await fs.readFile(path.join(path.dirname(selected), 'owner.json'), 'utf8')).customCli).toBe(process.execPath);
}, 30_000);
