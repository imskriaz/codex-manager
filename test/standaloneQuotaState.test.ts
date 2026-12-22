import * as vscode from 'vscode';
import { mkdtemp, realpath, writeFile } from 'node:fs/promises';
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
import { fireSqliteConfigurationChanges } from '../src/storage/configurationEvents';
import * as diagnostics from '../src/utils/persistentLog';

const runtime = vi.hoisted(() => ({ home: '', delayMinutes: 0, delaySeconds: 0, summary: vi.fn(), evidence: vi.fn(), dispatch: vi.fn(), busy: vi.fn() }));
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
  getAutoSwitchDelayMs: () => runtime.delayMinutes * 60_000,
  getCodexManagerConfiguration: () => ({
    get: (key: string, fallback: unknown) => key === 'autoResumeDelaySeconds' ? runtime.delaySeconds :
      ['cliIntegrationEnabled', 'standaloneQuotaFastResume'].includes(key) ? true : fallback
  })
}));

let home: string;
let store: SqliteStateStore;
const tokens = { accessToken: 'fixture-access', idToken: 'fixture-id', refreshToken: 'fixture-refresh' };
const privateRpc = { ownsPrivateProcess: true } as CodexAppServerRpc;

beforeEach(async () => {
  home = await realpath(await mkdtemp(path.join(tmpdir(), 'standalone-quota-')));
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

it.each(['missing credentials', 'expired credentials', 'stale quota proof', 'unreadable credentials', 'configured delay', 'shortened delay', 'post-switch delay'])(
  'resumes with a later verified backup when the first account has %s', async reason => {
    const revision = Date.now();
    const source = { id: 'active', isActive: true, lastQuotaAt: revision } as CodexManagerAccountRecord;
    const quotaSummary = { hourlyPercentage: 90, hourlyWindowPresent: true, hourlyWindowMinutes: 300, weeklyPercentage: 90, weeklyWindowPresent: true, weeklyWindowMinutes: 10080 };
    const first = { id: 'preferred', queuePriority: true, lastQuotaAt: revision, quotaSummary } as CodexManagerAccountRecord;
    const ready = { id: 'verified', lastQuotaAt: revision, quotaSummary } as CodexManagerAccountRecord;
    const readyTokens = { ...tokens, accessToken: 'another-access' };
    const oldTokens = { ...tokens, accessToken: `x.${Buffer.from(JSON.stringify({ exp: 1 })).toString('base64url')}.x` };
    const binding = standaloneQuotaTokenBinding(tokens)!;
    rememberStandaloneQuotaOrigin(home, 'private-session', binding);
    recordStandaloneQuotaFailure(home, 'private-session', 'stream', binding, new CodexAccountQuotaRejectedError('Quota exhausted', 'old-turn'));
    await rememberStandaloneQuotaVerification(ready, readyTokens);
    runtime.summary.mockResolvedValue({ status: 'idle', interrupted: true });
    runtime.evidence.mockResolvedValue({ status: 'quota-paused', turnId: 'old-turn' });
    runtime.busy.mockResolvedValue(false);
    runtime.dispatch.mockImplementation(async (_home, _session, _turn, callbacks) => {
      await callbacks.beforeDispatch(standaloneQuotaTokenBinding(readyTokens));
      callbacks.onAccepted('new-turn');
      return 'new-turn';
    });
    const accounts = [source, first, ready];
    const repo = {
      listAccounts: vi.fn(async () => accounts),
      getAccount: vi.fn(async id => accounts.find(account => account.id === id)),
      readManualAccountSelectionGeneration: vi.fn(async () => 0),
      getTokens: vi.fn(async id => {
        if (id === source.id) return tokens;
        if (id === ready.id) return readyTokens;
        if (reason === 'unreadable credentials') throw new Error('Storage read failed');
        return reason === 'missing credentials' ? undefined : reason === 'expired credentials' ? oldTokens : tokens;
      }),
      switchAccount: vi.fn(async (id, options) => {
        expect(id).toBe(ready.id);
        await options.verifyBeforeCommit();
        await writeFile(path.join(home, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens: {
          access_token: readyTokens.accessToken, id_token: readyTokens.idToken, refresh_token: readyTokens.refreshToken
        } }));
        source.isActive = false;
        ready.isActive = true;
        return ready;
      })
    };
    const refresh = vi.fn(async () => undefined);
    const delayed = reason === 'configured delay' || reason === 'shortened delay';
    runtime.delayMinutes = delayed ? 1 : 0;
    runtime.delaySeconds = reason === 'post-switch delay' ? 20 : 0;
    const now = vi.spyOn(Date, 'now');
    const log = vi.spyOn(diagnostics, 'recordPersistentEvent');
    const disposable = registerStandaloneQuotaRecovery(repo as never, () => true, refresh, vi.fn());
    try {
      if (delayed) {
        const createdAt = standaloneQuotaJobs(home)[0]!.createdAt;
        for (const offset of [0, 5_000, 10_000, 15_000]) {
          now.mockReturnValue(createdAt + offset);
          fireSqliteConfigurationChanges(['autoSwitchDelayMinutes']);
          await vi.waitFor(() => expect(log).toHaveBeenCalledWith('debug', 'standalone-recovery', 'Quota recovery deferred',
            expect.objectContaining({ reason: 'configured-auto-switch-delay', remainingMs: 60_000 - offset, attemptsUsed: 0 })));
          expect(standaloneQuotaJobs(home)[0]).toMatchObject({ phase: 'waiting' });
          expect(standaloneQuotaJobs(home)[0]?.tries ?? 0).toBe(0);
          expect(repo.switchAccount).not.toHaveBeenCalled();
          expect(runtime.dispatch).not.toHaveBeenCalled();
        }
        if (reason === 'shortened delay') runtime.delayMinutes = 0;
        else now.mockReturnValue(createdAt + 60_000);
        fireSqliteConfigurationChanges(['autoSwitchDelayMinutes']);
      }
      if (reason === 'post-switch delay') {
        await vi.waitFor(() => expect(log).toHaveBeenCalledWith('debug', 'standalone-recovery', 'Quota recovery deferred',
          expect.objectContaining({ reason: 'configured-post-switch-delay', delayMs: 20_000, attemptsUsed: 0 })));
        const job = standaloneQuotaJobs(home)[0]!;
        expect(repo.switchAccount).toHaveBeenCalledOnce();
        expect(job.phase).toBe('waiting');
        expect(job.tries ?? 0).toBe(0);
        expect(runtime.dispatch).not.toHaveBeenCalled();
        now.mockReturnValue(job.replacementSwitchedAt! + 20_000);
        fireSqliteConfigurationChanges(['autoResumeDelaySeconds']);
      }
      await vi.waitFor(() => expect(standaloneQuotaJobs(home)[0]).toMatchObject({ phase: 'accepted', acceptedTurnId: 'new-turn' }));
      expect(repo.getTokens.mock.calls.findIndex(([id]) => id === first.id)).toBeLessThan(repo.getTokens.mock.calls.findIndex(([id]) => id === ready.id));
      expect(repo.switchAccount).toHaveBeenCalledOnce();
      expect(refresh).not.toHaveBeenCalled();
      expect(runtime.dispatch).toHaveBeenCalledOnce();
    } finally {
      disposable.dispose();
      runtime.delayMinutes = 0;
      runtime.delaySeconds = 0;
      now.mockRestore();
      log.mockRestore();
      runtime.dispatch.mockReset();
    }
  }
);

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
