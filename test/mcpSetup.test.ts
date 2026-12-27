import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { claudeConfigFile, setupMcpClient } from '../tools/mcp-setup.cjs';

let root: string, configFile: string, script: string;
const read = async () => JSON.parse(await readFile(configFile, 'utf8')).mcpServers;
const save = (mcpServers: object) => writeFile(configFile, JSON.stringify({ theme: 'dark', mcpServers }));
/** Behaves like `claude mcp add/remove/add-json` at user scope, including refusing an existing name. */
const writer = () => vi.fn(async (_claude: string, _node: string, args: string[]) => {
  const config = JSON.parse(await readFile(configFile, 'utf8').catch(() => '{}'));
  const servers = config.mcpServers ??= {};
  expect(args.join(' ')).toContain('-s user');
  if (args[1] === 'remove') delete servers[args[2]!];
  else if (servers[args[2]!]) throw new Error('already exists');
  else if (args[1] === 'add-json') servers[args[2]!] = JSON.parse(args[3]!);
  else {
    const split = args.indexOf('--');
    const env = Object.fromEntries(args.slice(0, split).flatMap((value, index) => args[index - 1] === '-e' ? [[value.slice(0, value.indexOf('=')), value.slice(value.indexOf('=') + 1)]] : []));
    servers[args[2]!] = { type: 'stdio', command: args[split + 1], args: args.slice(split + 2), env };
  }
  await writeFile(configFile, JSON.stringify(config));
});
const setup = (run = writer(), node = 'node.exe') => setupMcpClient('claude', { executable: 'claude.exe', node, script, storageRoot: 'D:/store', configFile, run });

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'claude-mcp-'));
  configFile = path.join(root, '.claude.json'); script = path.join(root, 'codex-manager-mcp.mjs');
  await writeFile(script, '');
});
afterEach(() => rm(root, { recursive: true, force: true }));

it('registers once at user scope without a credential and changes nothing when repeated', async () => {
  await save({ other: { command: 'keep' } });
  const run = writer();
  expect(await setup(run)).toMatchObject({ status: 'added' });
  expect(await read()).toEqual({ other: { command: 'keep' }, 'codex-manager': { type: 'stdio', command: 'node.exe', args: [script],
    env: { CODEX_MANAGER_TRANSPORT: 'local', CODEX_MANAGER_STORAGE_ROOT: 'D:/store', CODEX_MANAGER_REGISTERED_BY: 'codex-manager-setup' } } });
  expect(await setup(run)).toMatchObject({ status: 'unchanged' });
  expect(run).toHaveBeenCalledOnce();
});
it('refreshes only the entry it created', async () => {
  await setup();
  expect(await setup(writer(), 'new-node.exe')).toMatchObject({ status: 'updated' });
  expect((await read())['codex-manager'].command).toBe('new-node.exe');
  const mine = { 'codex-manager': { command: 'mine', args: [], env: {} } };
  await save(mine);
  const run = writer();
  expect(await setup(run)).toMatchObject({ status: 'preserved' });
  expect(run).not.toHaveBeenCalled();
  expect(await read()).toEqual(mine);
});
it('restores the previous entry when Claude Code cannot save the new one', async () => {
  await setup();
  const before = await read(), base = writer();
  const run = vi.fn(async (claude: string, node: string, args: string[]) => {
    if (args[1] === 'add') throw new Error('write failed');
    await base(claude, node, args);
  });
  await expect(setup(run as never, 'new-node.exe')).rejects.toThrow('write failed');
  expect(await read()).toEqual(before);
});
it('leaves unreadable Claude settings untouched and does not repeat their contents', async () => {
  await writeFile(configFile, '{ private-value');
  const run = writer();
  const error = await setup(run).catch((reason: Error) => reason) as Error;
  expect(error.message).toContain('not valid JSON');
  expect(error.message).not.toContain('private-value');
  expect(run).not.toHaveBeenCalled();
});
it('follows CLAUDE_CONFIG_DIR', () => {
  expect(claudeConfigFile({ CLAUDE_CONFIG_DIR: root })).toBe(configFile);
  expect(claudeConfigFile({})).toBe(path.join(os.homedir(), '.claude.json'));
});

const oldBuild = 'C:\\Users\\one\\.codex\\standalone-builds\\build-1\\tools\\codex-manager-mcp.mjs';
const legacyEnv = { CODEX_MANAGER_TRANSPORT: 'local', CODEX_MANAGER_STORAGE_ROOT: 'D:/store' };
const antigravity = () => setupMcpClient('antigravity', { executable: 'agy.exe', node: 'node.exe', script, storageRoot: 'D:/store', configFile });

it('moves an Antigravity entry left on an older Manager build to the current one and keeps everything else', async () => {
  await save({ other: { command: 'keep' }, 'codex-manager': { command: 'Code.exe', args: [oldBuild], env: legacyEnv } });
  expect(await antigravity()).toMatchObject({ status: 'updated' });
  expect(JSON.parse(await readFile(configFile, 'utf8'))).toMatchObject({ theme: 'dark', mcpServers: { other: { command: 'keep' }, 'codex-manager': { command: 'node.exe', args: [script] } } });
  expect(await antigravity()).toMatchObject({ status: 'unchanged' });
});
it.each([
  ['a custom script', { command: 'node.exe', args: ['D:/mine/codex-manager-mcp.mjs'], env: legacyEnv }, 'preserved'],
  ['extra settings', { command: 'node.exe', args: [oldBuild], env: { ...legacyEnv, EXTRA: '1' } }, 'preserved'],
  ['a disabled entry', { command: 'node.exe', args: [oldBuild], env: legacyEnv, disabled: true }, 'disabled']
])('leaves an Antigravity entry with %s unchanged', async (_name, entry, status) => {
  await save({ 'codex-manager': entry });
  expect(await antigravity()).toMatchObject({ status });
  expect(await read()).toEqual({ 'codex-manager': entry });
});
it('registers Codex through its own command and respects a disabled entry', async () => {
  let entries: unknown[] = [];
  const run = vi.fn(async (_cli: string, _node: string, args: string[]) => {
    if (args[1] === 'list') return JSON.stringify(entries);
    const split = args.indexOf('--');
    entries = [{ name: 'codex-manager', enabled: true, transport: { command: args[split + 1], args: args.slice(split + 2),
      env: Object.fromEntries(args.slice(0, split).filter(value => /^CODEX_MANAGER_/.test(value)).map(value => value.split('='))) } }];
    return '';
  });
  const codex = () => setupMcpClient('codex', { executable: 'codex.exe', node: 'node.exe', script, storageRoot: 'D:/store', run });
  expect(await codex()).toMatchObject({ status: 'added' });
  expect(await codex()).toMatchObject({ status: 'unchanged' });
  (entries[0] as { enabled: boolean }).enabled = false;
  expect(await codex()).toMatchObject({ status: 'disabled' });
  expect(run.mock.calls.filter(call => call[2][1] === 'add')).toHaveLength(1);
});
