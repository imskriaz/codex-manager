import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { configureSqliteStateStore, SqliteStateStore } from '../src/storage/sqliteState';
import { readAntigravityHistory, readAntigravitySession, startAntigravitySession, stopAntigravitySession } from '../src/services/antigravitySessions';

const mock = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('node:child_process', async original => ({ ...await original<typeof import('node:child_process')>(), spawn: mock.spawn }));
vi.mock('../src/services/antigravityCliRuntime', () => ({ resolveAntigravityCli: async () => 'agy.exe', nativeAntigravityModel: () => 'gemini-helium-high', discoverAntigravityQuota: async () => undefined }));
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
