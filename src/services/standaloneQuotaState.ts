import * as vscode from 'vscode';
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { getCodexHome, getCodexHomeStateKey } from '../codex/authFile';
import type { CodexManagerAccountRecord, CodexTokens } from '../core/types';
import { getSqliteStateStore } from '../storage/sqliteState';
import { readSafeFileSnapshot } from '../utils/safeFileReads';
import { recordPersistentEvent } from '../utils/persistentLog';
import { getCodexManagerConfiguration } from '../infrastructure/config/extensionSettings';
import { CodexAccountQuotaRejectedError, type CodexAppServerRpc } from './codexAppServerRpc';
import { activeApiAccount } from './apiAccounts';
import { publishDashboardRealtime } from './dashboardRealtime';
import { isConfirmedSessionDeleted } from '../storage/sqliteSessions';

export type StandaloneQuotaJob = {
  sessionId: string;
  dispatchId: string;
  failedTurnId?: string;
  auth: string;
  createdAt: number;
  phase: 'waiting' | 'switching' | 'starting' | 'accepted' | 'held' | 'done';
  replacement?: string;
  replacementSwitchedAt?: number;
  replacementAuth?: string;
  replacementQuotaAt?: number;
  replacementQuota?: string;
  acceptedTurnId?: string;
  tries?: number;
  reason?: string;
};

const origins = 'standalone-quota-session-origin';
const jobs = 'standalone-quota-recovery';
const quotaProof = 'standalone-quota-verification';
const prefix = (home: string) => getCodexHomeStateKey(home) + ':';
const key = (home: string, id: string) => prefix(home) + id.toLowerCase();
const maxJobs = 128;

export function standaloneQuotaFastPathEnabled(): boolean {
  return getCodexManagerConfiguration().get<boolean>('standaloneQuotaFastResume', false);
}

/** Opt-in names an exclusive home. Never infer isolation from a browser connection. */
export async function isDedicatedStandaloneQuotaHome(home: string): Promise<boolean> {
  const declared = process.env['CODEX_MANAGER_STANDALONE_QUOTA_HOME'];
  const configured = process.env['CODEX_HOME']?.trim().replace(/^['"]|['"]$/g, '');
  if (vscode.env.appHost !== 'node' || !declared || !configured || !path.isAbsolute(declared) || !path.isAbsolute(configured)) return false;
  const defaultHome = path.join(homedir(), '.codex');
  const [actual, configuredPath, dedicated, normal] = await Promise.all([
    realpath(home), realpath(configured), realpath(declared), realpath(defaultHome).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return defaultHome;
      throw error;
    })
  ]).catch(() => []);
  return Boolean(actual && actual === configuredPath && actual === dedicated &&
    getCodexHomeStateKey(actual) !== getCodexHomeStateKey(normal));
}

export function standaloneQuotaTokenBinding(tokens: CodexTokens | undefined): string | undefined {
  return tokens?.accessToken && tokens.idToken
    ? createHash('sha256').update(JSON.stringify([tokens.accessToken, tokens.idToken, tokens.refreshToken ?? ''])).digest('hex')
    : undefined;
}

export async function rememberStandaloneQuotaVerification(account: CodexManagerAccountRecord, tokens: CodexTokens): Promise<void> {
  const home = getCodexHome();
  if (!account.lastQuotaAt || !account.quotaSummary || account.quotaError || !await isDedicatedStandaloneQuotaHome(home)) return;
  try {
    getSqliteStateStore()?.set(quotaProof, key(home, account.id), {
      auth: standaloneQuotaTokenBinding(tokens), checkedAt: account.lastQuotaAt
    });
  } catch (error) { recordPersistentEvent('debug', 'auto-resume', 'Standalone account verification could not be saved', undefined, error); }
}

export function hasStandaloneQuotaVerification(home: string, account: CodexManagerAccountRecord, auth: string): boolean {
  const proof = getSqliteStateStore()?.get<{ auth: string; checkedAt: number }>(quotaProof, key(home, account.id));
  return proof?.auth === auth && proof.checkedAt === account.lastQuotaAt;
}

export async function readStandaloneQuotaAuth(home: string): Promise<string | undefined> {
  const auth = path.join(home, 'auth.json');
  const canonical = await realpath(auth).catch(() => undefined);
  if (!canonical || getCodexHomeStateKey(canonical) !== getCodexHomeStateKey(auth)) return;
  const snapshot = await readSafeFileSnapshot(auth, { maxBytes: 128 * 1024, rejectIfLarger: true, timeoutMs: 1_000 });
  const saved = JSON.parse(snapshot.buffer.toString('utf8')) as { auth_mode?: string; OPENAI_API_KEY?: unknown; tokens?: { access_token?: string; id_token?: string; refresh_token?: string } };
  const { tokens } = saved;
  if (saved.auth_mode !== 'chatgpt' || saved.OPENAI_API_KEY || !tokens || typeof tokens.access_token !== 'string' || typeof tokens.id_token !== 'string') return;
  return standaloneQuotaTokenBinding({ accessToken: tokens.access_token, idToken: tokens.id_token, refreshToken: tokens.refresh_token });
}

export async function captureStandaloneQuotaLaunch(home: string, rpc: CodexAppServerRpc): Promise<string | undefined> {
  if (!rpc.ownsPrivateProcess || activeApiAccount('openai') || !await isDedicatedStandaloneQuotaHome(home)) return;
  return readStandaloneQuotaAuth(home).catch(() => undefined);
}

export function rememberStandaloneQuotaOrigin(home: string, id: string, launchAuth: string | undefined): void {
  if (!launchAuth) return;
  try { getSqliteStateStore()?.set(origins, key(home, id), true); }
  catch (error) { recordPersistentEvent('warning', 'auto-resume', 'Standalone session origin could not be saved', undefined, error); }
}

export async function bindStandaloneQuotaDispatch(home: string, id: string, launchAuth: string | undefined): Promise<string | undefined> {
  if (!launchAuth) return;
  try {
    if (getSqliteStateStore()?.get(origins, key(home, id)) === true && await readStandaloneQuotaAuth(home) === launchAuth) return launchAuth;
  } catch (error) { recordPersistentEvent('warning', 'auto-resume', 'Standalone turn credentials could not be verified', undefined, error); }
  return undefined;
}

/** Called only by the private RPC writer, before it releases the turn. */
export function recordStandaloneQuotaFailure(home: string, sessionId: string, dispatchId: string, auth: string | undefined, failure: unknown): void {
  if (vscode.env.appHost !== 'node' || !auth || !dispatchId || !(failure instanceof CodexAccountQuotaRejectedError)) return;
  try {
    const store = getSqliteStateStore();
    if (!store) throw new Error('Recovery storage is unavailable.');
    const saved = store.transaction(() => {
      const jobKey = key(home, sessionId);
      if (store.get(origins, jobKey) !== true) return false;
      const previous = store.get<StandaloneQuotaJob>(jobs, jobKey);
      if (previous && (previous.phase !== 'done' || previous.dispatchId === dispatchId ||
        failure.turnId && previous.failedTurnId === failure.turnId)) return false;
      // Held receipts retain their replay protection without occupying runnable slots.
      if (standaloneQuotaJobs(home).filter(job => job.phase === 'waiting' || job.phase === 'switching' || job.phase === 'starting').length >= maxJobs)
        throw new Error('The standalone recovery queue is full.');
      store.set(jobs, jobKey, {
        sessionId, dispatchId, failedTurnId: failure.turnId, auth, createdAt: Date.now(), phase: 'waiting'
      } satisfies StandaloneQuotaJob);
      return true;
    });
    if (saved) publishDashboardRealtime({ type: 'dashboard:notice', level: 'info', message: 'Quota limit reached. Standalone is checking a replacement account for this conversation.' });
  } catch (error) {
    recordPersistentEvent('warning', 'auto-resume', 'Standalone quota recovery could not be saved', undefined, error);
    publishDashboardRealtime({ type: 'dashboard:notice', level: 'warning', message: 'Quota recovery could not be saved. Open the conversation to review its saved work.' });
  }
}

export function standaloneQuotaJobs(home: string): StandaloneQuotaJob[] {
  const store = getSqliteStateStore();
  const homePrefix = prefix(home);
  if (!store) return [];
  return store.keys(jobs).filter(value => value.startsWith(homePrefix)).flatMap(value => {
    const job = store.get<StandaloneQuotaJob>(jobs, value);
    return job ? [job] : [];
  });
}

export function updateStandaloneQuotaJob(home: string, job: StandaloneQuotaJob, phase: StandaloneQuotaJob['phase'], values: Partial<StandaloneQuotaJob> = {}): StandaloneQuotaJob {
  const store = getSqliteStateStore();
  if (!store) throw new Error('Standalone recovery storage is unavailable.');
  return store.transaction(() => {
    const jobKey = key(home, job.sessionId);
    const current = store.get<StandaloneQuotaJob>(jobs, jobKey);
    if (current?.dispatchId !== job.dispatchId || current.phase !== job.phase) throw new Error('Standalone recovery changed. Refresh before retrying.');
    const next = { ...current, ...values, phase };
    store.set(jobs, jobKey, next);
    return next;
  });
}

export function hasPendingStandaloneQuotaRecovery(home: string, sessionId: string): boolean {
  const job = getSqliteStateStore()?.get<StandaloneQuotaJob>(jobs, key(home, sessionId));
  return Boolean(job && job.phase !== 'done');
}

export function readStandaloneQuotaRecoveryState(home: string, sessionId: string): { status: StandaloneQuotaJob['phase'] } | undefined {
  try {
    const job = getSqliteStateStore()?.get<StandaloneQuotaJob>(jobs, key(home, sessionId));
    return job && job.phase !== 'done' ? { status: job.phase } : undefined;
  } catch { return undefined; }
}

export function pruneStandaloneQuotaRecovery(home: string): void {
  const store = getSqliteStateStore();
  if (!store) return;
  for (const job of standaloneQuotaJobs(home)) {
    if (isConfirmedSessionDeleted(store, home, job.sessionId) ||
      job.phase === 'done' && Date.now() - job.createdAt > 24 * 60 * 60_000)
      store.set(jobs, key(home, job.sessionId), undefined);
  }
}
