import { matchesQuotaScope } from '../domain/antigravityQuota';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { ProviderSignIn } from '../domain/dashboard/types';
import { getAutoRefreshCurrentMinutes, getAutoRefreshMinutes, getCodexManagerConfiguration, isRuntimeModuleEnabled } from '../infrastructure/config/extensionSettings';
import { deleteProviderAccount, listProviderAccounts, readProviderAccount, readProviderAccountSecret, saveProviderAccountSecret, updateProviderAccount, type ProviderAccount, type ProviderAccountQuota } from '../storage/sqliteProviderAccounts';
import { getSqliteStateStore } from '../storage/sqliteState';
import { waitWithin } from '../utils/concurrency';
import { CrossWindowOperationBusyError, runCrossWindowExclusive } from '../utils/crossWindowOperations';
import { getCodexManagerStorageRoot } from '../utils/storageRoot';
import { discoverAntigravityAccount, discoverAntigravityModels, discoverAntigravityQuota, resolveAntigravityCli, restartAntigravityServer } from './antigravityCliRuntime';
import { cachedClaudeConnection, discoverClaudeAuthStatus, discoverClaudeModels, readClaudeUsage, resolveClaudeCliExecutable } from './claudeCliRuntime';
import { publishDashboardRealtime } from './dashboardRealtime';
import { claudeLoginFiles, nativeProviderLabels, readAntigravitySecret, readClaudeIdentity, readClaudeLogin, writeAntigravitySecret, writeClaudeLogin, type NativeIdentity, type NativeLogin, type NativeProvider } from './nativeLogins';

/**
 * Accounts for every provider whose CLI keeps a single login. The flow matches ChatGPT accounts: logins are saved in
 * Manager's database, one is active, and switching writes the saved login over the CLI's own.
 */
export type { NativeProvider } from './nativeLogins';
export const nativeProviders = ['claude', 'antigravity'] as const;
type SignInCommand = { executable: string; args: string[]; env: NodeJS.ProcessEnv; hosts: string[] };
type LoginStatus = { identity?: NativeIdentity; signedOut?: boolean };
type Driver = {
  current(refresh?: boolean): Promise<LoginStatus>;
  capture(): Promise<NativeLogin | undefined>;
  apply(secret: string | undefined): Promise<void>;
  /** Drops cached models and identity after the login changed. */
  changed(): Promise<void>;
  /** `saved` is given for a login that is not active. The CLI can renew it even when the check fails, so `keep` always gets the latest. */
  usage(saved?: { secret: string; keep: (secret: string) => void }): Promise<{ quota?: ProviderAccountQuota; subscriptionType?: string }>;
  signIn(profile: string, email?: string): Promise<SignInCommand>;
  /** Set when signing in cannot be isolated, so the active login is saved and restored around it. */
  sharedLogin: boolean;
  /** Reads the login a finished sign-in created. */
  signedIn(profile: string): Promise<NativeLogin | undefined>;
};

const profileRoot = () => path.join(getCodexManagerStorageRoot(), 'runtime', 'provider-logins');
async function withProfile<T>(work: (profile: string) => Promise<T>): Promise<T> {
  const profile = path.join(profileRoot(), randomUUID());
  await mkdir(profile, { recursive: true, mode: 0o700 });
  try { return await work(profile); }
  finally { await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(error => console.warn('[codexManager] temporary provider login folder could not be removed', (error as NodeJS.ErrnoException).code)); }
}
/** The CLI opens a browser on this PC by itself; the dashboard may be on another device, so its link is shown there instead. */
const noBrowser = () => process.platform === 'win32' ? path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'where.exe') : 'true';
function claudeProfileEnvironment(profile: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1', CLAUDE_CONFIG_DIR: profile };
  for (const key of ['CLAUDECODE', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[key];
  return env;
}

const drivers: Record<NativeProvider, Driver> = {
  claude: {
    sharedLogin: false,
    current: async refresh => {
      const saved = await readClaudeLogin().catch(() => undefined);
      if (saved) return { identity: saved.identity };
      const { email, organization, subscriptionType, signedOut } = await discoverClaudeAuthStatus(refresh);
      if (!email) return { signedOut };
      const identity = await readClaudeIdentity(email);
      return { identity: { ...identity, organization: organization ?? identity.organization, subscriptionType } };
    },
    capture: () => readClaudeLogin(),
    apply: secret => writeClaudeLogin(secret),
    changed: async () => { await Promise.all([discoverClaudeAuthStatus(true), discoverClaudeModels(true)]); },
    usage: async saved => {
      if (!saved) return readClaudeUsage();
      return withProfile(async profile => {
        const files = claudeLoginFiles(profile);
        await writeFile(files.config, JSON.stringify({ hasCompletedOnboarding: true }), { mode: 0o600 });
        await writeClaudeLogin(saved.secret, files);
        try { return await readClaudeUsage(claudeProfileEnvironment(profile)); }
        finally {
          const renewed = await readClaudeLogin(files).catch(() => undefined);
          if (renewed) saved.keep(renewed.secret);
        }
      });
    },
    signIn: async (profile, email) => {
      const executable = await resolveClaudeCliExecutable();
      if (!executable) throw new Error('Claude Code was not found on this host. Enable the Claude module in Settings > Workspace to install it.');
      const script = /\.(?:c|m)?js$/i.test(executable);
      return { executable: script ? process.execPath : executable, args: [...(script ? [executable] : []), 'auth', 'login', '--claudeai', ...(email ? ['--email', email] : [])],
        env: { ...claudeProfileEnvironment(profile), BROWSER: noBrowser() }, hosts: ['claude.com', 'claude.ai', 'platform.claude.com'] };
    },
    signedIn: profile => readClaudeLogin(claudeLoginFiles(profile))
  },
  antigravity: {
    sharedLogin: true,
    current: async refresh => {
      const { email, signedOut } = await discoverAntigravityAccount(refresh);
      return email ? { identity: { key: email.toLowerCase(), email } } : { signedOut };
    },
    capture: async () => {
      const { identity } = await drivers.antigravity.current(true);
      const secret = identity && await readAntigravitySecret();
      return identity && secret ? { identity, secret } : undefined;
    },
    apply: async secret => { await writeAntigravitySecret(secret); await restartAntigravityServer(); },
    changed: async () => { await discoverAntigravityAccount(true); await discoverAntigravityModels(true); },
    usage: async saved => {
      if (saved) throw new Error('Antigravity reports usage only for the active login. Switch to this account to refresh its quota.');
      const quota = await discoverAntigravityQuota(true);
      return { quota: quota && { checkedAt: quota.checkedAt, limits: quota.limits } };
    },
    signIn: async () => {
      const executable = await resolveAntigravityCli();
      if (!executable) throw new Error('The Antigravity CLI was not found on this host. Enable the Antigravity module in Settings > Workspace to install it.');
      return { executable, args: ['login', '--no-browser'], env: { ...process.env }, hosts: ['accounts.google.com'] };
    },
    signedIn: () => drivers.antigravity.capture()
  }
};

const identityId = (provider: NativeProvider, identity: Pick<NativeIdentity, 'key'>) => `${provider}:` + createHash('sha256').update(identity.key).digest('hex');
/** The provider an account ID belongs to, or undefined for ChatGPT and API accounts. */
export function nativeAccountProvider(id: string | undefined): NativeProvider | undefined {
  const match = /^(claude|antigravity):[a-f0-9]{64}$/.exec(id ?? '');
  return match ? match[1] as NativeProvider : undefined;
}
function storage() {
  const store = getSqliteStateStore();
  if (!store) throw new Error('Account storage is unavailable. Retry after the host starts.');
  return store;
}
function requireAccount(provider: NativeProvider, id: string): ProviderAccount {
  const account = readProviderAccount(storage(), provider, id);
  if (!account) throw new Error('That account no longer exists. Refresh the dashboard and try again.');
  return account;
}
function edit(provider: NativeProvider, id: string, change: Partial<ProviderAccount>): ProviderAccount {
  return updateProviderAccount(storage(), provider, id, previous => {
    if (!previous) throw new Error('That account no longer exists. Refresh the dashboard and try again.');
    return { ...previous, ...change, updatedAt: Math.max(Date.now(), previous.updatedAt + 1) };
  });
}
function remember(provider: NativeProvider, identity: NativeIdentity): ProviderAccount {
  const now = Date.now();
  return updateProviderAccount(storage(), provider, identityId(provider, identity), previous => {
    const details = { email: identity.email, organization: identity.organization ?? previous?.organization, subscriptionType: identity.subscriptionType ?? previous?.subscriptionType };
    if (previous && (Object.keys(details) as Array<keyof typeof details>).every(key => previous[key] === details[key])) return previous;
    return { enabled: true, queuePriority: false, createdAt: now, ...previous, ...details, id: '', provider, updatedAt: now };
  });
}
const lock = <T>(provider: NativeProvider, label: string, work: () => Promise<T>, waitMs = 2_000) =>
  runCrossWindowExclusive(`provider-login:${provider}`, `${nativeProviderLabels[provider]} ${label}`, work, { waitMs });

export type ProviderAccountState = { accounts: ProviderAccount[]; currentId?: string; signedOut?: boolean };
// A successful unload invalidates cached presence even when a CLI status probe is inconclusive.
const unloadedProviders = new Set<NativeProvider>();
export async function readProviderAccounts(provider: NativeProvider, refresh = false): Promise<ProviderAccountState> {
  await restoreInterruptedSignIn(provider);
  const { identity, signedOut } = await drivers[provider].current(refresh);
  const currentId = identity && remember(provider, identity).id;
  if (currentId) unloadedProviders.delete(provider);
  return { accounts: listProviderAccounts(storage(), provider), currentId, signedOut: unloadedProviders.has(provider) || signedOut };
}
export const providerAccountHasLogin = (account: ProviderAccount, currentId?: string) => account.id === currentId || readProviderAccountSecret(storage(), account) !== undefined;

const UNKNOWN_RESET_MS = 30 * 60_000;
export function providerQuotaExhausted(account: Pick<ProviderAccount, 'quota'>, now = Date.now(), model?: string): boolean {
  return (account.quota?.limits ?? []).some(limit => ['five_hour', 'seven_day', 'usage'].includes(limit.kind) && matchesQuotaScope(limit, model) &&
    (limit.status === 'rejected' || (limit.usedPercent ?? 0) >= 100) &&
    (limit.resetsAt ? limit.resetsAt * 1000 > now : now - account.quota!.checkedAt < UNKNOWN_RESET_MS));
}
/** Starred accounts first, then the most quota left, as in the ChatGPT auto queue. */
export function nextProviderAccount({ accounts, currentId }: ProviderAccountState, model?: string): ProviderAccount | undefined {
  const now = Date.now();
  const windows = (account: ProviderAccount) => (account.quota?.limits ?? []).filter(limit =>
    ['five_hour', 'seven_day', 'usage'].includes(limit.kind) && matchesQuotaScope(limit, model));
  const left = (account: ProviderAccount) => Math.min(100, ...windows(account).map(limit => 100 - (limit.usedPercent ?? 100)));
  const quotaKnown = (account: ProviderAccount) => {
    if (account.provider !== 'antigravity') return true;
    const limits = windows(account);
    return limits.length > 0 && limits.every(limit => Number.isFinite(limit.usedPercent) &&
      ['allowed', 'near_limit'].includes(limit.status) && (!limit.resetsAt || limit.resetsAt * 1000 > now));
  };
  return accounts.filter(account => account.id !== currentId && account.enabled && quotaKnown(account) && !account.error && !providerQuotaExhausted(account, Date.now(), model) && providerAccountHasLogin(account, currentId))
    .sort((a, b) => Number(b.queuePriority) - Number(a.queuePriority) || left(b) - left(a))[0];
}
export function recordProviderQuota(provider: NativeProvider, id: string | undefined, quota: ProviderAccountQuota | undefined): void {
  if (!id || !quota || !getSqliteStateStore() || !readProviderAccount(storage(), provider, id)) return;
  edit(provider, id, { quota: { checkedAt: quota.checkedAt, limits: quota.limits }, error: undefined });
}
/** A turn was refused for quota without a usable report; keep the account out of rotation until it is checked again. */
export function markProviderQuotaRejected(provider: NativeProvider, id: string | undefined, model?: string): void {
  const account = id ? readProviderAccount(storage(), provider, id) : undefined;
  if (!account || providerQuotaExhausted(account, Date.now(), model)) return;
  const rejection = { kind: 'usage', status: 'rejected', ...(provider === 'antigravity' && model ? { scope: model } : {}) };
  recordProviderQuota(provider, id, { checkedAt: Date.now(), limits: [...(account.quota?.limits ?? []).filter(limit => limit.kind !== 'usage' || !matchesQuotaScope(limit, model)), rejection] });
}

function keepLogin(provider: NativeProvider, login: NativeLogin | undefined): ProviderAccount | undefined {
  if (!login) return undefined;
  const account = remember(provider, login.identity);
  saveProviderAccountSecret(storage(), account, login.secret);
  return account;
}
/** Writes a saved login over the active one and proves the CLI now reports it. Any failure puts the previous login back. */
async function overrideLogin(provider: NativeProvider, target: ProviderAccount): Promise<void> {
  const driver = drivers[provider], label = nativeProviderLabels[provider];
  const previous = await driver.capture();
  if (!previous && (await driver.current(true)).identity) throw new Error(`The active ${label} login could not be saved, so nothing was switched. Retry in a moment.`);
  keepLogin(provider, previous);
  const secret = readProviderAccountSecret(storage(), target);
  if (secret === undefined) throw new Error(`${target.email} has no saved login. Sign in to this account again.`);
  try {
    await driver.apply(secret);
    const { identity } = await driver.current(true);
    if (!identity || identityId(provider, identity) !== target.id) throw new Error(`${label} did not accept the saved login for ${target.email}. Sign in to this account again.`);
  } catch (error) {
    try { await driver.apply(previous?.secret); }
    catch { throw new Error(`${label} could not switch, and the previous login could not be put back. It is saved in Manager: switch to it again.`); }
    throw error;
  }
}

/** `manual` is a choice made on the dashboard: it may pick a disabled account, which is enabled once the switch succeeded. */
export async function switchProviderAccount(provider: NativeProvider, id: string, busy: () => boolean, manual = false): Promise<ProviderAccount> {
  const label = nativeProviderLabels[provider];
  return lock(provider, 'account switch', async () => {
    const account = requireAccount(provider, id);
    if (!account.enabled && !manual) throw new Error(`${account.email} is disabled. Enable it before switching to it.`);
    const { currentId } = await readProviderAccounts(provider, true);
    if (currentId !== id) {
      // A running CLI can renew its own login and write it over the new one.
      if (busy()) throw new Error(`A ${label} turn is running. Wait for it to finish or stop it, then switch accounts.`);
      await overrideLogin(provider, account);
      await drivers[provider].changed().catch(error => console.warn(`[codexManager] ${label} models will refresh later`, error));
    }
    return edit(provider, id, { lastSelectedAt: Date.now(), error: undefined, ...(manual ? { enabled: true } : {}) });
  });
}

/** Signs the provider's CLI out on this PC. The login stays saved, and the account is disabled until it is chosen again, as when unloading ChatGPT. */
export async function unloadProviderAccount(provider: NativeProvider, id: string, busy: () => boolean): Promise<ProviderAccount> {
  const driver = drivers[provider], label = nativeProviderLabels[provider];
  return lock(provider, 'unload', async () => {
    const account = requireAccount(provider, id);
    if ((await readProviderAccounts(provider, true)).currentId !== id) throw new Error(`${account.email} is no longer the active ${label} login. Refresh the dashboard.`);
    if (busy()) throw new Error(`A ${label} turn is running. Wait for it to finish or stop it, then unload.`);
    const login = await driver.capture();
    if (!login || identityId(provider, login.identity) !== id) throw new Error(`The active ${label} login could not be saved, so nothing was unloaded. Retry in a moment.`);
    keepLogin(provider, login);
    await driver.apply(undefined);
    unloadedProviders.add(provider);
    const unloaded = edit(provider, id, { enabled: false });
    await driver.changed().catch(error => console.warn(`[codexManager] ${label} models will refresh later`, error));
    return unloaded;
  });
}

/** Chooses the login for a new turn. With Auto Switch on, a disabled or exhausted account is replaced first. */
export async function prepareProviderTurn(provider: NativeProvider, busy: () => boolean, model?: string): Promise<string | undefined> {
  if (!getSqliteStateStore()) return undefined;
  const label = nativeProviderLabels[provider], state = await readProviderAccounts(provider);
  if (storage().get<string>(PENDING, provider)) throw new Error(`${label} is signing in to another account. Finish or cancel it, then retry.`);
  const current = state.accounts.find(account => account.id === state.currentId);
  if (current?.enabled && !providerQuotaExhausted(current, Date.now(), model)) return current.id;
  const next = getCodexManagerConfiguration().get<boolean>('autoSwitchEnabled', true) ? nextProviderAccount(state, model) : undefined;
  if (next && !busy()) {
    const account = await switchProviderAccount(provider, next.id, busy);
    publishDashboardRealtime({ type: 'dashboard:notice', level: 'info', message: `${label} switched to ${account.email}${current?.enabled ? ' because the previous account reached its limit' : ''}.` });
    return account.id;
  }
  if (current && !current.enabled) throw new Error(`The ${label} account ${current.email} is disabled. Enable it or switch to another account on the dashboard.`);
  if (current && provider === 'antigravity' && providerQuotaExhausted(current, Date.now(), model)) {
    if (next) throw new Error(`The ${label} usage limit reached while another ${label} turn is running. Wait for that turn to finish, then retry.`);
    throw new Error(`The ${label} usage limit reached. Check the combined availability of other enabled accounts.`);
  }
  return current?.id;
}
export async function providerCanContinue(provider: NativeProvider): Promise<boolean> {
  const state = await readProviderAccounts(provider), current = state.accounts.find(account => account.id === state.currentId);
  return !!current?.enabled && !providerQuotaExhausted(current) || !!nextProviderAccount(state);
}
/** False when every account of the provider is disabled or signed out, so its models are not offered. */
export async function providerModelsAvailable(provider: NativeProvider): Promise<boolean> {
  if (!getSqliteStateStore()) return true;
  const state = await readProviderAccounts(provider);
  if (!state.accounts.length) return !state.signedOut && (provider !== 'claude' || cachedClaudeConnection()?.signedOut !== true);
  return state.accounts.some(account => account.enabled && providerAccountHasLogin(account, state.currentId));
}

export function setProviderAccountEnabled(provider: NativeProvider, id: string, enabled: boolean): ProviderAccount { return edit(provider, id, { enabled }); }
export function setProviderAccountPriority(provider: NativeProvider, id: string, queuePriority: boolean): ProviderAccount { return edit(provider, id, { queuePriority }); }
export function setProviderAccountTags(provider: NativeProvider, id: string, tags: string[]): ProviderAccount { return edit(provider, id, { tags }); }

export async function removeProviderAccount(provider: NativeProvider, id: string, busy: () => boolean = () => false): Promise<ProviderAccount> {
  const label = nativeProviderLabels[provider];
  if (drivers[provider].sharedLogin && signIns.get(provider)?.state.status === 'waiting') {
    throw new Error(`Finish or cancel the ${label} sign-in before removing an account.`);
  }
  // Background usage and credential reads can hold the same lease for over a minute.
  // Keep deletion serialized with switches and check the live identity after waiting.
  return lock(provider, 'account removal', async () => {
    const account = requireAccount(provider, id), state = await readProviderAccounts(provider, true);
    if (id === state.currentId) {
      if (busy()) throw new Error(`A ${label} turn is running. Wait for it to finish before removing the active account.`);
      if (provider !== 'antigravity') throw new Error(`The active ${label} login cannot be removed. Switch to another account first.`);
      const replacement = state.accounts.filter(item => item.id !== id && item.enabled && providerAccountHasLogin(item))
        .sort((a, b) => Number(b.queuePriority) - Number(a.queuePriority) || (b.lastSelectedAt ?? 0) - (a.lastSelectedAt ?? 0))[0];
      if (!replacement) {
        // A confirmed removal of the last login must also sign out, or the next refresh imports it again.
        const previous = await drivers[provider].capture();
        if (!previous || identityId(provider, previous.identity) !== id) throw new Error('Could not verify the active Antigravity login.');
        try {
          await drivers[provider].apply(undefined);
          if (!(await drivers[provider].current(true)).signedOut) throw new Error('Antigravity did not confirm sign-out.');
        } catch (error) {
          await drivers[provider].apply(previous.secret);
          throw error;
        }
        deleteProviderAccount(storage(), account);
        return account;
      }
      await overrideLogin(provider, replacement);
      edit(provider, replacement.id, { enabled: true, lastSelectedAt: Date.now(), error: undefined });
      const confirmed = await readProviderAccounts(provider, true);
      if (confirmed.currentId !== replacement.id) throw new Error(`The ${label} login changed while removing ${account.email}. Refresh and retry.`);
    }
    const { currentId, signedOut } = await readProviderAccounts(provider, true);
    if (currentId === id) throw new Error('The active login changed during removal. Refresh and retry.');
    if (provider === 'antigravity' && !currentId && !signedOut) {
      throw new Error('Could not verify the active Antigravity login. Check the CLI sign-in status and retry removal.');
    }
    deleteProviderAccount(storage(), account);
    return account;
  }, 90_000);
}

export async function refreshProviderAccount(provider: NativeProvider, id: string): Promise<ProviderAccount> {
  return lock(provider, 'account refresh', async () => {
    const { currentId } = await readProviderAccounts(provider, true), account = requireAccount(provider, id), active = id === currentId;
    const secret = active ? undefined : readProviderAccountSecret(storage(), account);
    if (!active && secret === undefined) throw new Error(`${account.email} is signed out. Sign in to this account again.`);
    try {
      const usage = await drivers[provider].usage(secret === undefined ? undefined : { secret, keep: renewed => saveProviderAccountSecret(storage(), account, renewed) });
      // A login saved earlier goes stale when the CLI renews it, so keep the saved copy current.
      if (active && canSaveLogin(provider)) {
        const login = await drivers[provider].capture();
        if (login && identityId(provider, login.identity) === id) saveProviderAccountSecret(storage(), account, login.secret);
      }
      return edit(provider, id, { ...(usage.quota ? { quota: usage.quota } : {}), ...(usage.subscriptionType ? { subscriptionType: usage.subscriptionType } : {}), error: undefined });
    } catch (error) {
      if (active || provider === 'claude') edit(provider, id, { error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }, 10_000);
}

/** Antigravity logins are kept in Windows Credential Manager; on other systems only its active login can be used. */
const canSaveLogin = (provider: NativeProvider) => provider === 'claude' || process.platform === 'win32';

/** Imports the login the provider's CLI already uses on this system, like Codex's current sign-in. Undefined when it has none. */
export async function importProviderLogin(provider: NativeProvider): Promise<ProviderAccount | undefined> {
  return lock(provider, 'login import', async () => {
    const { currentId } = await readProviderAccounts(provider, true);
    if (!currentId) return undefined;
    if (canSaveLogin(provider)) {
      const login = await drivers[provider].capture();
      const identity = login?.identity ?? (await drivers[provider].current(true)).identity;
      if (!identity || identityId(provider, identity) !== currentId) throw new Error(`The ${nativeProviderLabels[provider]} login changed during import. Retry in a moment.`);
      keepLogin(provider, login);
    }
    return edit(provider, currentId, { enabled: true, error: undefined });
  }, 10_000);
}

const KEEP_LOGIN_MS = 60_000;
const lastKept = new Map<string, number>();
/**
 * Saves the login found on this system in the background, so signing in to another account outside Manager does not lose it.
 * Both providers can renew the same login, so check for updated credentials at a limited rate.
 */
export async function keepCurrentProviderLogin(provider: NativeProvider, currentId: string | undefined, now = Date.now()): Promise<void> {
  if (!currentId || !canSaveLogin(provider) || now - (lastKept.get(currentId) ?? 0) < KEEP_LOGIN_MS) return;
  if (signIns.get(provider)?.state.status === 'waiting' || storage().get<string>(PENDING, provider)) return;
  const account = { provider, id: currentId };
  lastKept.set(currentId, now);
  await lock(provider, 'login import', async () => {
    const login = await drivers[provider].capture();
    if (login && identityId(provider, login.identity) !== currentId) lastKept.delete(currentId);
    else if (login && readProviderAccountSecret(storage(), account) !== login.secret) keepLogin(provider, login);
  }, 0).catch(error => {
    if (error instanceof CrossWindowOperationBusyError) lastKept.delete(currentId);
    else console.warn(`[codexManager] ${nativeProviderLabels[provider]} login import deferred`, error);
  });
}

const refreshing = new Set<NativeProvider>();
const lastAttempt = new Map<string, number>();
const refreshFailures = new Map<string, number>();
/** Refreshes one due account at a time in the background: a check briefly starts the provider's CLI. */
export function refreshDueProviderQuotas(provider: NativeProvider): void {
  const allInterval = getAutoRefreshMinutes() * 60_000;
  const currentInterval = getAutoRefreshCurrentMinutes() * 60_000;
  if (allInterval <= 0 && currentInterval <= 0 || refreshing.has(provider)) return;
  refreshing.add(provider);
  void (async () => {
    const { accounts, currentId } = await readProviderAccounts(provider);
    for (const account of accounts) {
      const active = account.id === currentId;
      const failureCount = refreshFailures.get(`${provider}:${account.id}`) ?? 0;
      const every = active
        ? currentInterval * 2 ** Math.min(failureCount, 4)
        : Math.max(allInterval, UNKNOWN_RESET_MS);
      if (!account.enabled || !active && (provider !== 'claude' || !providerAccountHasLogin(account)) ||
        every <= 0 ||
        Date.now() - Math.max(account.quota?.checkedAt ?? 0, lastAttempt.get(account.id) ?? 0) < every) continue;
      lastAttempt.set(account.id, Date.now());
      await refreshProviderAccount(provider, account.id).then(() => {
        refreshFailures.delete(`${provider}:${account.id}`);
      }).catch(error => {
        if (error instanceof CrossWindowOperationBusyError) return;
        const key = `${provider}:${account.id}`;
        refreshFailures.set(key, (refreshFailures.get(key) ?? 0) + 1);
        console.warn(`[codexManager] ${nativeProviderLabels[provider]} quota refresh deferred`, error);
      });
    }
  })().catch(error => console.warn('[codexManager] provider accounts could not be read', error)).finally(() => refreshing.delete(provider));
}

const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
const PENDING = 'provider-sign-in-pending';
type SignIn = { state: ProviderSignIn; child?: ChildProcess; cancelled?: boolean };
const signIns = new Map<NativeProvider, SignIn>();
export const providerSignIn = (provider: NativeProvider): ProviderSignIn | undefined => signIns.get(provider)?.state;

/** Signing in replaces a shared login. If the host stopped halfway, put the saved one back. */
async function restoreInterruptedSignIn(provider: NativeProvider): Promise<void> {
  const store = getSqliteStateStore();
  if (!store?.get<string>(PENDING, provider) || signIns.get(provider)?.state.status === 'waiting') return;
  await lock(provider, 'login recovery', async () => {
    const id = store.get<string>(PENDING, provider);
    const account = id ? readProviderAccount(store, provider, id) : undefined;
    const secret = account && readProviderAccountSecret(store, account);
    if (secret && !(await drivers[provider].current(true)).identity) await drivers[provider].apply(secret);
    store.set(PENDING, provider, undefined);
    await drivers[provider].current(true);
  }, 0).catch(error => { if (!(error instanceof CrossWindowOperationBusyError)) console.warn(`[codexManager] ${nativeProviderLabels[provider]} login recovery deferred`, error); });
}

/** Resolves once the sign-in link is ready. The rest runs in the background and is read with `providerSignIn`. */
export async function startProviderSignIn(provider: NativeProvider, busy: () => boolean, email?: unknown): Promise<ProviderSignIn> {
  const wanted = typeof email === 'string' && email.trim() ? email.trim() : undefined;
  if (wanted && !/^[^\s@-][^\s@]{0,127}@[^\s@]{1,190}$/.test(wanted)) throw new Error('Enter a full email address, or leave it empty.');
  const running = signIns.get(provider);
  if (running?.state.status === 'waiting') return running.state;
  const driver = drivers[provider], label = nativeProviderLabels[provider];
  if (!isRuntimeModuleEnabled(provider)) throw new Error(`Enable the ${label} module in Settings > Workspace first.`);
  const entry: SignIn = { state: { provider, id: randomUUID(), status: 'waiting' } };
  signIns.set(provider, entry);
  let ready!: () => void;
  const started = new Promise<void>(resolve => { ready = resolve; });
  const work = () => withProfile(async profile => {
    const store = storage(), command = await driver.signIn(profile, wanted);
    let previous: ProviderAccount | undefined;
    if (driver.sharedLogin) {
      if (busy()) throw new Error(`A ${label} turn is running. Wait for it to finish or stop it, then sign in.`);
      previous = keepLogin(provider, await driver.capture());
      if (!previous && (await driver.current(true)).identity) throw new Error(`The active ${label} login could not be saved, so sign-in was not started. Retry in a moment.`);
    }
    try {
      if (previous) { store.set(PENDING, provider, previous.id); await driver.apply(undefined); }
      await runSignIn(entry, command, ready);
      const login = await driver.signedIn(profile);
      if (!login) throw new Error(`${label} finished without a confirmed login. Try signing in again.`);
      const known = readProviderAccount(store, provider, identityId(provider, login.identity));
      const account = keepLogin(provider, login)!;
      edit(provider, account.id, { enabled: true, error: undefined });
      const { identity: current } = await driver.current(true);
      const restore = previous && previous.id !== account.id;
      if (restore) await driver.apply(readProviderAccountSecret(store, previous!));
      else if (!current) await driver.apply(login.secret);
      entry.state = { ...entry.state, status: 'completed', accountId: account.id, url: undefined,
        message: [
          wanted && wanted.toLowerCase() !== account.email.toLowerCase() ? `You signed in as ${account.email}, not ${wanted}.` : '',
          known ? `${account.email} was already saved, so its login was renewed. To add another account, switch account on the sign-in page or use a private window.`
            : restore || current && identityId(provider, current) !== account.id ? `${account.email} was added. Switch to it whenever you want to use it.` : `${account.email} is signed in and active.`
        ].filter(Boolean).join(' ') };
    } catch (error) {
      if (previous) await driver.apply(readProviderAccountSecret(store, previous));
      if (previous) store.set(PENDING, provider, undefined);
      throw error;
    }
    // Reached only once a login is in place again; otherwise recovery restores the saved one later.
    if (previous) store.set(PENDING, provider, undefined);
    await driver.changed().catch(error => console.warn(`[codexManager] ${label} models will refresh later`, error));
  });
  void (driver.sharedLogin ? lock(provider, 'sign-in', work) : work()).catch(error => {
    entry.state = { ...entry.state, url: undefined, status: entry.cancelled ? 'cancelled' : 'failed', message: entry.cancelled ? 'Sign-in was cancelled. Your accounts were not changed.' : error instanceof Error ? error.message : String(error) };
  }).finally(ready);
  await waitWithin(started, 30_000, `${label} did not provide a sign-in link. Cancel and try again.`);
  if (entry.state.status === 'failed') throw new Error(entry.state.message);
  return entry.state;
}

async function runSignIn(entry: SignIn, command: SignInCommand, ready: () => void): Promise<void> {
  const label = nativeProviderLabels[entry.state.provider];
  if (entry.cancelled) throw new Error('Sign-in was cancelled.');
  const child = spawn(command.executable, command.args, { env: command.env, cwd: getCodexManagerStorageRoot(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  entry.child = child;
  let output = '';
  const read = (chunk: string) => {
    // The output can echo an authorization code, so only a link to a known sign-in host is ever taken from it.
    output = (output + chunk).slice(-16_000);
    for (const [link] of entry.state.url ? [] : output.matchAll(/https:\/\/[^\s"'<>]+(?=\s)/g)) {
      const url = new URL(link);
      if (!url.username && !url.password && command.hosts.includes(url.hostname)) { entry.state = { ...entry.state, url: link }; ready(); break; }
    }
  };
  child.stdout.setEncoding('utf8').on('data', read);
  child.stderr.setEncoding('utf8').on('data', read);
  child.stdin.on('error', () => undefined);
  const timer = setTimeout(() => child.kill(), SIGN_IN_TIMEOUT_MS);
  try {
    const code = await new Promise<number | null>((resolve, reject) => { child.once('error', () => reject(new Error(`${label} sign-in could not start on this host.`))); child.once('close', resolve); });
    if (code !== 0) throw new Error(entry.cancelled ? 'Sign-in was cancelled.' : `${label} sign-in did not finish. Check the code or link and try again.`);
  } finally { clearTimeout(timer); entry.child = undefined; }
}

export function submitProviderSignInCode(provider: NativeProvider, code: unknown): ProviderSignIn {
  const entry = signIns.get(provider), value = typeof code === 'string' ? code.trim() : '';
  if (!entry?.child || entry.state.status !== 'waiting') throw new Error('This sign-in is no longer waiting. Start it again.');
  if (!value || value.length > 4_096 || /[\r\n\0]/.test(value)) throw new Error('Paste the code or the full callback address from the sign-in page.');
  entry.child.stdin?.write(value + '\n');
  return entry.state;
}
export function cancelProviderSignIn(provider: NativeProvider): ProviderSignIn | undefined {
  const entry = signIns.get(provider);
  if (entry?.state.status === 'waiting') { entry.cancelled = true; entry.child?.kill(); }
  return entry?.state;
}
