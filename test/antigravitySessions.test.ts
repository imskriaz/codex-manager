import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { configureSqliteStateStore, SqliteStateStore } from '../src/storage/sqliteState';
import { readAntigravityHistory, readAntigravitySession, startAntigravitySession, stopAntigravitySession } from '../src/services/antigravitySessions';
import { listPendingCodexAppServerPrompts, respondCodexAppServerPrompt } from '../src/services/codexAppServerPrompts';

const mock = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('node:child_process', async original => ({ ...await original<typeof import('node:child_process')>(), spawn: mock.spawn }));
vi.mock('../src/services/antigravityCliRuntime', () => ({ resolveAntigravityCli: async () => 'agy.exe', nativeAntigravityModel: () => 'gemini-helium-high', resolveAntigravityTurnModel: async () => 'gemini-helium-high', discoverAntigravityQuota: async () => undefined }));
vi.mock('../src/services/providerAccounts', () => ({ prepareProviderTurn: async () => undefined, recordProviderQuota: vi.fn(), markProviderQuotaRejected: vi.fn() }));
vi.mock('../src/utils/relayStartup', () => ({ resolveNodeExecutable: async () => process.execPath }));
vi.mock('../tools/mcp-setup.cjs', () => ({ setupMcpClient: async () => undefined }));

it.each(['no-progress', 'empty-result', 'rejected-start'] as const)('records an Antigravity failure for %s', async scenario => {
  const root = await mkdtemp(path.join(tmpdir(), 'antigravity-turn-test-'));
  const store = await SqliteStateStore.open(path.join(root, 'manager.sqlite'));
  configureSqliteStateStore(store);
  vi.stubEnv('CODEX_HOME', root);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), exitCode: null as number | null, signalCode: null });
  const exit = (code: number) => {
    if (child.exitCode !== null) return;
    child.exitCode = code;
    child.stdout.end(); child.stderr.end();
    child.emit('close', code);
  };
  mock.spawn.mockImplementation((_file, _args, options: { signal: AbortSignal }) => {
    options.signal.addEventListener('abort', () => exit(1), { once: true });
    return Object.assign(child, { kill: () => exit(1) });
  });
  let sessionId: string | undefined;
  try {
    sessionId = await startAntigravitySession({ projectPath: root, text: 'Reply with OK', model: 'antigravity/gemini-helium' });
    await vi.waitFor(() => expect(mock.spawn).toHaveBeenCalled());
    const nativeId = '75023b60-af78-4283-bb94-cc10a0790aaf';
    if (scenario === 'rejected-start') {
      child.stdout.write(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: 'Provider rejected the request' } }) + '\n');
      exit(1);
    } else {
      child.stdout.write(JSON.stringify({ event: 'step_update', conversation_id: nativeId, step_update: { step_type: 'user_input', state: 'DONE' } }) + '\n');
      await vi.waitFor(() => expect(readAntigravityHistory(sessionId!).messages[0]?.turnId).toBeDefined());
      if (scenario === 'empty-result') {
        child.stdout.write(JSON.stringify({ event: 'result', conversation_id: nativeId, result: { status: 'SUCCESS' } }) + '\n');
        exit(0);
      } else await vi.advanceTimersByTimeAsync(5 * 60_000);
    }
    const error = { 'no-progress': 'no turn progress', 'empty-result': 'without an assistant response', 'rejected-start': 'Provider rejected the request' }[scenario];
    await vi.waitFor(() => {
      expect(readAntigravitySession(sessionId!)).toMatchObject({ status: 'idle', interrupted: true });
      expect(readAntigravityHistory(sessionId!).messages).toEqual([
        expect.objectContaining({ role: 'user', text: 'Reply with OK' }),
        expect.objectContaining({ kind: 'error', text: expect.stringContaining(error) })
      ]);
    });
  } finally {
    if (sessionId && child.exitCode === null && mock.spawn.mock.calls.length) await stopAntigravitySession(sessionId).catch(() => undefined);
    vi.useRealTimers();
    vi.unstubAllEnvs();
    mock.spawn.mockReset();
    configureSqliteStateStore(undefined);
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

it.each(['stream', 'acp'] as const)('renders and saves Antigravity %s activity, including interactive ACP requests', async transport => {
  const root = await mkdtemp(path.join(tmpdir(), 'antigravity-event-test-'));
  const store = await SqliteStateStore.open(path.join(root, 'manager.sqlite'));
  configureSqliteStateStore(store);
  vi.stubEnv('CODEX_HOME', root);
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), exitCode: null as number | null, signalCode: null });
  const input: string[] = [];
  child.stdin.on('data', chunk => input.push(String(chunk)));
  const exit = (code: number) => { if (child.exitCode !== null) return; child.exitCode = code; child.stdout.end(); child.stderr.end(); child.emit('close', code); };
  mock.spawn.mockImplementation((_file, _args, options: { signal: AbortSignal }) => {
    options.signal.addEventListener('abort', () => exit(1), { once: true });
    return Object.assign(child, { kill: () => exit(1) });
  });
  let sessionId: string | undefined;
  try {
    const nativeId = '75023b60-af78-4283-bb94-cc10a0790aaf';
    const frame = (message: object) => child.stdout.write(JSON.stringify(message) + '\n');
    const currentInput = () => input.join('').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    const rpc = async (method: string, result: object) => {
      await vi.waitFor(() => expect(currentInput().some(message => message.method === method)).toBe(true));
      frame({ jsonrpc: '2.0', id: currentInput().find(message => message.method === method).id, result });
    };
    sessionId = await startAntigravitySession({ projectPath: root, text: 'Use a tool and ask me first', model: 'antigravity/gemini-helium', autoApprove: transport === 'stream' });
    await vi.waitFor(() => expect(mock.spawn).toHaveBeenCalled());
    if (transport === 'acp') {
      expect(mock.spawn.mock.calls[0]?.[1]).toEqual(['acp']);
      await rpc('initialize', { protocolVersion: 1 });
      await rpc('session/new', { sessionId: nativeId, configOptions: [{ id: 'model' }] });
      await rpc('session/set_mode', {});
      await rpc('session/set_config_option', {});
      await vi.waitFor(() => expect(currentInput().some(message => message.method === 'session/prompt')).toBe(true));
      const notify = (update: object) => frame({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: nativeId, update } });
      const tool = { toolCallId: 'tool-1', kind: 'execute', title: 'Run command', rawInput: { command: 'echo hi' } };
      frame({ jsonrpc: '2.0', id: 100, method: 'session/request_permission', params: { sessionId: nativeId, toolCall: tool,
        options: [{ kind: 'allow_always', optionId: 'always' }, { kind: 'allow_once', optionId: 'once' }] } });
      await vi.waitFor(() => expect(listPendingCodexAppServerPrompts()).toEqual([expect.objectContaining({ provider: 'antigravity', kind: 'command', threadId: sessionId })]));
      await respondCodexAppServerPrompt(listPendingCodexAppServerPrompts()[0]!.id, 'approve');
      expect(currentInput()).toContainEqual({ jsonrpc: '2.0', id: 100, result: { outcome: { outcome: 'selected', optionId: 'once' } } });
      frame({ jsonrpc: '2.0', id: 101, method: 'elicitation/create', params: { sessionId: nativeId, mode: 'form', message: 'Pick a format',
        requestedSchema: { type: 'object', properties: { format: { type: 'string', enum: ['json', 'csv'] } }, required: ['format'] } } });
      await vi.waitFor(() => expect(listPendingCodexAppServerPrompts()).toEqual([expect.objectContaining({ provider: 'antigravity', kind: 'mcp', threadId: sessionId })]));
      await respondCodexAppServerPrompt(listPendingCodexAppServerPrompts()[0]!.id, 'approve', { format: 'csv' });
      expect(currentInput()).toContainEqual({ jsonrpc: '2.0', id: 101, result: { action: 'accept', content: { format: 'csv' } } });
      notify({ ...tool, sessionUpdate: 'tool_call', status: 'in_progress' });
      notify({ toolCallId: 'tool-1', sessionUpdate: 'tool_call_update', status: 'completed', rawOutput: 'hi' });
      notify({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done' } });
      await rpc('session/prompt', { stopReason: 'end_turn' });
    } else {
      frame({ event: 'init', conversation_id: nativeId, init: { permission_mode: 'always-proceed' } });
      frame({ event: 'step_update', conversation_id: nativeId, step_update: { step_type: 'user_input', state: 'DONE' } });
      frame({ event: 'step_update', step_update: { step_type: 'tool', state: 'ACTIVE', step_index: 1, tool_name: 'run_command', tool_info: { parameters: { CommandLine: 'echo hi' } } } });
      frame({ event: 'step_update', step_update: { step_type: 'tool', state: 'DONE', step_index: 1, tool_name: 'run_command', tool_info: { output: 'hi' } } });
      frame({ event: 'step_update', step_update: { step_type: 'checkpoint', state: 'DONE', step_index: 2 } });
      frame({ event: 'step_update', step_update: { step_type: 'subagent', state: 'DONE', step_index: 3, subagent_info: { subagents: [{ role: 'researcher' }] } } });
      frame({ event: 'future_progress', message: 'Still working' });
      frame({ event: 'result', conversation_id: nativeId, result: { status: 'SUCCESS', response: 'Done' } });
      exit(0);
    }
    await vi.waitFor(() => expect(readAntigravityHistory(sessionId!).messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'assistant', text: 'Done' }),
      expect.objectContaining({ kind: 'command', command: 'echo hi', status: 'completed', output: 'hi' })
    ])));
    if (transport === 'stream') expect(readAntigravityHistory(sessionId).messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: 'Checkpoint' }), expect.objectContaining({ kind: 'collaboration' }), expect.objectContaining({ text: 'Still working' })
    ]));
    expect(listPendingCodexAppServerPrompts()).toHaveLength(0);
  } finally {
    if (sessionId && child.exitCode === null && mock.spawn.mock.calls.length) await stopAntigravitySession(sessionId).catch(() => undefined);
    vi.unstubAllEnvs();
    mock.spawn.mockReset();
    configureSqliteStateStore(undefined);
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
