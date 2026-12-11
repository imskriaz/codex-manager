import * as vscode from 'vscode';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { removeTestDirectory } from './testFilesystem';
import { configureSqliteStateStore, SqliteStateStore } from '../src/storage/sqliteState';
import { CodexAccountQuotaRejectedError, type CodexAppServerRpc } from '../src/services/codexAppServerRpc';
import {
  bindStandaloneQuotaDispatch, captureStandaloneQuotaLaunch, hasPendingStandaloneQuotaRecovery, hasStandaloneQuotaVerification,
  recordStandaloneQuotaFailure, rememberStandaloneQuotaOrigin, rememberStandaloneQuotaVerification,
  standaloneQuotaJobs, standaloneQuotaTokenBinding, updateStandaloneQuotaJob
} from '../src/services/standaloneQuotaState';
import type { CodexManagerAccountRecord } from '../src/core/types';
import { recordAccountQuotaCheck } from '../src/services/quotaCheckCoordination';
import { registerStandaloneQuotaRecovery } from '../src/services/standaloneQuotaRecovery';

const runtime = vi.hoisted(() => ({ home: '', summary: vi.fn(), evidence: vi.fn(), dispatch: vi.fn(), busy: vi.fn() }));
vi.mock('../src/services/codexSessionResume', () => ({
  resolveCodexHome: () => runtime.home,
  readCodexCliSessionSummary: runtime.summary,
  readStandaloneQuotaTurnEvidence: runtime.evidence,
  dispatchStandaloneQuotaContinuation: runtime.dispatch,
  hasStandaloneQuotaWriters: runtime.busy,
  readRunningCodexSessionIds: async () => []
}));
vi.mock('../src/infrastructure/config/extensionSettings', async original => ({
  ...await original<typeof import('../src/infrastructure/config/extensionSettings')>(),
  isAutoResumeEnabled: () => true,
  isRuntimeModuleEnabled: (provider: string) => provider === 'codex',
  getCodexManagerConfiguration: () => ({
    get: (key: string, fallback: unknown) => ['cliIntegrationEnabled', 'standaloneQuotaFastResume'].includes(key) ? true : fallback
  })
}));

let home: string;
let store: SqliteStateStore;
const tokens = { accessToken: 'fixture-access', idToken: 'fixture-id', refreshToken: 'fixture-refresh' };
const privateRpc = { ownsPrivateProcess: true } as CodexAppServerRpc;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'standalone-quota-'));
  runtime.home = home;
  store = await SqliteStateStore.open(path.join(home, 'manager.sqlite'));
  configureSqliteStateStore(store);
  vi.stubEnv('CODEX_HOME', home);
  vi.stubEnv('CODEX_MANAGER_STANDALONE_QUOTA_HOME', home);
  Object.defineProperty(vscode.env, 'appHost', { value: 'node', writable: true, configurable: true });
  await writeFile(path.join(home, 'auth.json'), JSON.stringify({
    auth_mode: 'chatgpt', tokens: { access_token: tokens.accessToken, id_token: tokens.idToken, refresh_token: tokens.refreshToken }
  }));
});

it('warms a backup at the warning threshold without switching or replaying work', async () => {
  const active = { id: 'active', isActive: true, quotaSummary: { hourlyPercentage: 10, hourlyWindowPresent: true, hourlyWindowMinutes: 300 }, lastQuotaAt: Date.now() } as CodexManagerAccountRecord;
  const backup = { id: 'backup', isActive: false } as CodexManagerAccountRecord;
  const repo = { listAccounts: vi.fn(async () => [active, backup]), getTokens: vi.fn(async () => tokens), switchAccount: vi.fn() };
  const refresh = vi.fn(async () => undefined);
  const disposable = registerStandaloneQuotaRecovery(repo as never, () => true, refresh, vi.fn());
  try {
    recordAccountQuotaCheck(active);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledExactlyOnceWith(backup));
    expect(repo.switchAccount).not.toHaveBeenCalled();
    expect(runtime.dispatch).not.toHaveBeenCalled();
    expect(standaloneQuotaJobs(home)).toEqual([]);
  } finally { disposable.dispose(); }
});

afterEach(async () => {
  configureSqliteStateStore(undefined);
  store.close();
  Reflect.deleteProperty(vscode.env, 'appHost');
  vi.unstubAllEnvs();
  await removeTestDirectory(home);
});

it('requires dedicated private runtime and original conversation provenance', async () => {
  expect(await captureStandaloneQuotaLaunch(home, { ownsPrivateProcess: false } as CodexAppServerRpc)).toBeUndefined();
  Object.assign(vscode.env, { appHost: 'desktop' });
  expect(await captureStandaloneQuotaLaunch(home, privateRpc)).toBeUndefined();
  Object.assign(vscode.env, { appHost: 'node' });
  const binding = await captureStandaloneQuotaLaunch(home, privateRpc);
  expect(binding).toBe(standaloneQuotaTokenBinding(tokens));
  expect(await bindStandaloneQuotaDispatch(home, 'imported-session', binding)).toBeUndefined();
  rememberStandaloneQuotaOrigin(home, 'private-session', binding);
  expect(await bindStandaloneQuotaDispatch(home, 'private-session', binding)).toBe(binding);
  await writeFile(path.join(home, 'auth.json'), '{}');
  expect(await bindStandaloneQuotaDispatch(home, 'private-session', binding)).toBeUndefined();
});

it('keeps uncertain dispatches durable and rejects duplicate transition attempts', async () => {
  const binding = await captureStandaloneQuotaLaunch(home, privateRpc);
  rememberStandaloneQuotaOrigin(home, 'private-session', binding);
  recordStandaloneQuotaFailure(home, 'private-session', 'stream', binding, new Error('quota exceeded'));
  expect(standaloneQuotaJobs(home)).toEqual([]);
  const error = new CodexAccountQuotaRejectedError('Quota exhausted', 'old-turn');
  recordStandaloneQuotaFailure(home, 'imported-session', 'stream', binding, error);
  expect(standaloneQuotaJobs(home)).toEqual([]);
  recordStandaloneQuotaFailure(home, 'private-session', 'stream', binding, error);
  const queued = standaloneQuotaJobs(home)[0]!;
  const started = updateStandaloneQuotaJob(home, queued, 'starting');
  expect(() => updateStandaloneQuotaJob(home, queued, 'starting')).toThrow('recovery changed');
  recordStandaloneQuotaFailure(home, 'private-session', 'stream', binding, error);
  const held = updateStandaloneQuotaJob(home, started, 'held');
  store.close();
  store = await SqliteStateStore.open(path.join(home, 'manager.sqlite'));
  configureSqliteStateStore(store);
  expect(standaloneQuotaJobs(home)).toEqual([held]);
  expect(hasPendingStandaloneQuotaRecovery(home, 'private-session')).toBe(true);
});

it('binds a local quota check to the exact credentials and timestamp', async () => {
  const account = { id: 'backup', lastQuotaAt: 100, quotaSummary: {} } as CodexManagerAccountRecord;
  const binding = standaloneQuotaTokenBinding(tokens)!;
  expect(hasStandaloneQuotaVerification(home, account, binding)).toBe(false);
  await rememberStandaloneQuotaVerification(account, tokens);
  expect(hasStandaloneQuotaVerification(home, account, binding)).toBe(true);
  expect(hasStandaloneQuotaVerification(home, { ...account, lastQuotaAt: 101 }, binding)).toBe(false);
  expect(hasStandaloneQuotaVerification(home, account, standaloneQuotaTokenBinding({ ...tokens, refreshToken: 'new' })!)).toBe(false);
});
