import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ root: '', profile: '', script: '', google: undefined as string | undefined, nativeClaude: undefined as string | undefined, applied: [] as Array<string | undefined>, rejectApply: false, autoSwitch: true, signedOut: false, usage: undefined as unknown, onUsage: undefined as ((env?: NodeJS.ProcessEnv) => void) | undefined }));
vi.mock('../src/utils/storageRoot', async original => ({ ...await original<object>(), getCodexManagerStorageRoot: () => fake.root }));
vi.mock('../src/infrastructure/config/extensionSettings', async original => ({ ...await original<object>(), getAutoRefreshMinutes: () => 0, isRuntimeModuleEnabled: () => true,
  getCodexManagerConfiguration: () => ({ get: (key: string, fallback: unknown) => key === 'autoSwitchEnabled' ? fake.autoSwitch : fallback }) }));
vi.mock('../src/services/claudeCliRuntime', () => ({ cachedClaudeConnection: () => ({ signedOut: fake.signedOut }), discoverClaudeAuthStatus: async () => ({ email: fake.nativeClaude, signedOut: fake.signedOut }), discoverClaudeModels: vi.fn(async () => ({ models: [] })), readClaudeUsage: vi.fn(async (env?: NodeJS.ProcessEnv) => { fake.onUsage?.(env); return fake.usage; }), resolveClaudeCliExecutable: async () => fake.script }));
vi.mock('../src/services/antigravityCliRuntime', () => ({ discoverAntigravityAccount: vi.fn(async () => ({ email: fake.google, signedOut: fake.signedOut })), discoverAntigravityModels: vi.fn(async () => ({ models: [] })), discoverAntigravityQuota: vi.fn(async () => undefined), resolveAntigravityCli: async () => process.execPath, restartAntigravityServer: vi.fn(async () => undefined) }));
vi.mock('../src/services/nativeLogins', async original => {
  const real = await original<typeof import('../src/services/nativeLogins')>();
  const files = () => real.claudeLoginFiles(fake.profile);
  return { ...real, readClaudeLogin: (target = files()) => real.readClaudeLogin(target), readClaudeIdentity: (email: string) => real.readClaudeIdentity(email, files()),
    writeClaudeLogin: (secret: string | undefined, target = files()) => real.writeClaudeLogin(secret, target),
    readAntigravitySecret: async () => fake.google && `secret:${fake.google}`,
    writeAntigravitySecret: async (secret: string | undefined) => { fake.applied.push(secret); fake.signedOut = secret === undefined; fake.google = fake.rejectApply && secret ? 'someone@else.test' : secret?.replace('secret:', ''); } };
});

import { importProviderLogin, keepCurrentProviderLogin, unloadProviderAccount, cancelProviderSignIn, markProviderQuotaRejected, nativeAccountProvider, nextProviderAccount, prepareProviderTurn, providerCanContinue, providerModelsAvailable, providerQuotaExhausted, providerSignIn, readProviderAccounts, recordProviderQuota, refreshProviderAccount, removeProviderAccount, setProviderAccountEnabled, setProviderAccountPriority, startProviderSignIn, submitProviderSignInCode, switchProviderAccount } from '../src/services/providerAccounts';
import { claudeLoginFiles } from '../src/services/nativeLogins';
import { readProviderAccountSecret, saveProviderAccountSecret } from '../src/storage/sqliteProviderAccounts';
import { configureSqliteStateStore, SqliteStateStore } from '../src/storage/sqliteState';

let store: SqliteStateStore;
const idle = () => false;
const credentials = (email: string, extra = {}) => ({ claudeAiOauth: { accessToken: `access-${email}`, refreshToken: `refresh-${email}`, expiresAt: 1, scopes: [], subscriptionType: 'max' }, ...extra });
const useClaude = (email: string) => {
  const files = claudeLoginFiles(fake.profile);
  writeFileSync(files.credentials, JSON.stringify(credentials(email, { mcpOAuth: { keep: 'mcp-login' } })));
  writeFileSync(files.config, JSON.stringify({ projects: { keep: true }, oauthAccount: { accountUuid: email, emailAddress: email } }));
};
const activeClaude = () => JSON.parse(readFileSync(claudeLoginFiles(fake.profile).config, 'utf8')).oauthAccount?.emailAddress;
/** Signs in to `first`, stores it, then makes `second` the active login. */
const twoClaudeAccounts = async () => {
  useClaude('first@example.test');
  const first = (await readProviderAccounts('claude')).currentId!;
  const { readClaudeLogin } = await import('../src/services/nativeLogins');
  saveProviderAccountSecret(store, { provider: 'claude', id: first }, (await readClaudeLogin())!.secret);
  useClaude('second@example.test');
  const second = (await readProviderAccounts('claude')).currentId!;
  return { first, second };
};
const rejected = (minutes = 60) => ({ checkedAt: Date.now(), limits: [{ kind: 'five_hour', status: 'rejected', usedPercent: 100, resetsAt: Math.floor(Date.now() / 1000) + minutes * 60 }] });

beforeEach(async () => {
  fake.root = mkdtempSync(path.join(tmpdir(), 'provider-accounts-'));
  fake.profile = mkdtempSync(path.join(tmpdir(), 'provider-profile-'));
  Object.assign(fake, { google: undefined, nativeClaude: undefined, applied: [], rejectApply: false, autoSwitch: true, signedOut: false, onUsage: undefined, usage: { quota: undefined } });
  store = await SqliteStateStore.open(path.join(fake.root, 'manager.sqlite'));
  configureSqliteStateStore(store);
});
afterEach(() => {
  configureSqliteStateStore(undefined); store.close();
  for (const folder of [fake.root, fake.profile]) rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

it('switches the Claude login both ways and keeps everything else in the CLI files', async () => {
  const { first, second } = await twoClaudeAccounts();
  expect(nativeAccountProvider(first)).toBe('claude');
  await switchProviderAccount('claude', first, idle);
  expect(activeClaude()).toBe('first@example.test');
  const files = claudeLoginFiles(fake.profile);
  expect(JSON.parse(readFileSync(files.credentials, 'utf8')).mcpOAuth).toEqual({ keep: 'mcp-login' });
  expect(JSON.parse(readFileSync(files.config, 'utf8')).projects).toEqual({ keep: true });
  await switchProviderAccount('claude', second, idle);
  expect(activeClaude()).toBe('second@example.test');
  expect((await readProviderAccounts('claude')).accounts).toHaveLength(2);
});

it('refuses to switch while a turn runs, to a disabled account, or to one without a saved login', async () => {
  const { first, second } = await twoClaudeAccounts();
  await expect(switchProviderAccount('claude', first, () => true)).rejects.toThrow(/turn is running/);
  setProviderAccountEnabled('claude', first, false);
  await expect(switchProviderAccount('claude', first, idle)).rejects.toThrow(/disabled/);
  setProviderAccountEnabled('claude', first, true);
  store.set('secrets', `claude.account.${first}`, undefined);
  await expect(switchProviderAccount('claude', first, idle)).rejects.toThrow(/no saved login/);
  expect((await readProviderAccounts('claude')).currentId).toBe(second);
});

it('puts the previous login back when the provider does not accept the saved one', async () => {
  fake.google = 'one@example.test';
  const one = (await readProviderAccounts('antigravity')).currentId!;
  fake.google = 'two@example.test';
  const two = (await readProviderAccounts('antigravity')).currentId!;
  saveProviderAccountSecret(store, { provider: 'antigravity', id: one }, 'secret:one@example.test');
  fake.rejectApply = true;
  await expect(switchProviderAccount('antigravity', one, idle)).rejects.toThrow(/did not accept/);
  expect(fake.applied).toEqual(['secret:one@example.test', 'secret:two@example.test']);
  expect(readProviderAccountSecret(store, { provider: 'antigravity', id: two })).toBe('secret:two@example.test');
});

it('moves a new turn to the starred account when the active one is exhausted or disabled', async () => {
  const { first, second } = await twoClaudeAccounts();
  expect(await prepareProviderTurn('claude', idle)).toBe(second);
  recordProviderQuota('claude', second, rejected());
  expect(await providerCanContinue('claude')).toBe(true);
  expect(await prepareProviderTurn('claude', idle)).toBe(first);
  recordProviderQuota('claude', first, rejected());
  expect(await providerCanContinue('claude')).toBe(false);
  recordProviderQuota('claude', second, { checkedAt: Date.now(), limits: [{ kind: 'five_hour', status: 'allowed', usedPercent: 5 }] });
  setProviderAccountEnabled('claude', first, false);
  expect(await prepareProviderTurn('claude', idle)).toBe(second);
  setProviderAccountEnabled('claude', second, false);
  await expect(prepareProviderTurn('claude', idle)).rejects.toThrow(/second@example.test is disabled/);
});

it('honours Auto Switch off and a turn that is already running', async () => {
  const { second } = await twoClaudeAccounts();
  recordProviderQuota('claude', second, rejected());
  expect(await prepareProviderTurn('claude', () => true)).toBe(second);
  fake.autoSwitch = false;
  expect(await prepareProviderTurn('claude', idle)).toBe(second);
  expect(activeClaude()).toBe('second@example.test');
});

it('treats a limit as over once it resets and orders accounts by star, then quota left', async () => {
  expect(providerQuotaExhausted({ quota: rejected(-1) })).toBe(false);
  expect(providerQuotaExhausted({ quota: { checkedAt: 1, limits: [{ kind: 'seven_day_opus', status: 'rejected', usedPercent: 100 }] } })).toBe(false);
  const { first, second } = await twoClaudeAccounts();
  markProviderQuotaRejected('claude', second);
  expect(providerQuotaExhausted((await readProviderAccounts('claude')).accounts.find(account => account.id === second)!)).toBe(true);
  setProviderAccountPriority('claude', first, true);
  expect(nextProviderAccount(await readProviderAccounts('claude'))?.id).toBe(first);
});

it('hides models only when every account is disabled or the provider is signed out', async () => {
  expect(await providerModelsAvailable('claude')).toBe(true);
  fake.signedOut = true;
  expect(await providerModelsAvailable('claude')).toBe(false);
  const { first, second } = await twoClaudeAccounts();
  setProviderAccountEnabled('claude', second, false);
  expect(await providerModelsAvailable('claude')).toBe(true);
  setProviderAccountEnabled('claude', first, false);
  expect(await providerModelsAvailable('claude')).toBe(false);
});

it('removes only the confirmed Antigravity login after a slow quota refresh releases the login lock', async () => {
  const { executeDashboardActionMessage } = await import('../src/presentation/dashboard/actionHandlers');
  const { discoverAntigravityQuota } = await import('../src/services/antigravityCliRuntime');
  fake.google = 'old@example.test';
  const old = (await readProviderAccounts('antigravity')).currentId!;
  saveProviderAccountSecret(store, { provider: 'antigravity', id: old }, 'secret:old@example.test');
  fake.google = 'current@example.test';
  const current = (await readProviderAccounts('antigravity')).currentId!;
  let started!: () => void;
  const reading = new Promise<void>(resolve => { started = resolve; });
  vi.mocked(discoverAntigravityQuota).mockImplementationOnce(async () => {
    started();
    await new Promise(resolve => setTimeout(resolve, 2400));
    return undefined;
  });
  const refresh = refreshProviderAccount('antigravity', current);
  await reading;
  const schedulePublishState = vi.fn();
  const removal = executeDashboardActionMessage(
    { hostKind: 'browser', schedulePublishState } as unknown as Parameters<typeof executeDashboardActionMessage>[0],
    { type: 'dashboard:action', action: 'remove', accountId: old, requestId: 'remove-old', payload: { confirmed: true } }
  );
  const [, result] = await Promise.all([refresh, removal]);
  expect(result.status).toBe('completed');
  expect(schedulePublishState).toHaveBeenCalled();
  expect((await readProviderAccounts('antigravity', true)).accounts.map(account => account.id)).toEqual([current]);
  expect(readProviderAccountSecret(store, { provider: 'antigravity', id: old })).toBeUndefined();
  expect(fake.applied).toEqual([]);
  await expect(removeProviderAccount('antigravity', current, () => true)).rejects.toThrow(/running/);
  await removeProviderAccount('antigravity', current);
  expect((await readProviderAccounts('antigravity', true)).accounts).toHaveLength(0);
  expect(fake.google).toBeUndefined();
}, 30_000);

it('keeps an Antigravity login on a failed identity check and permits removal after sign-out', async () => {
  fake.google = 'old@example.test';
  const id = (await readProviderAccounts('antigravity')).currentId!;
  fake.google = undefined;
  await expect(removeProviderAccount('antigravity', id)).rejects.toThrow(/verify the active/);
  fake.signedOut = true;
  await removeProviderAccount('antigravity', id);
  expect((await readProviderAccounts('antigravity')).accounts).toHaveLength(0);
});

it('removes a saved account with its login but never the active one', async () => {
  const { first, second } = await twoClaudeAccounts();
  await expect(removeProviderAccount('claude', second)).rejects.toThrow(/active Claude login/);
  await removeProviderAccount('claude', first);
  expect((await readProviderAccounts('claude')).accounts.map(account => account.id)).toEqual([second]);
  expect(store.keys('secrets')).not.toContain(`claude.account.${first}`);
});

it('refreshes a saved account without touching the active login and keeps its renewed token', async () => {
  const { first } = await twoClaudeAccounts();
  fake.usage = { quota: { checkedAt: 5, limits: [{ kind: 'five_hour', status: 'allowed', usedPercent: 40 }] }, subscriptionType: 'pro' };
  const refreshed = await refreshProviderAccount('claude', first);
  expect(refreshed.quota?.limits[0]?.usedPercent).toBe(40);
  expect(refreshed.subscriptionType).toBe('pro');
  expect(activeClaude()).toBe('second@example.test');
  expect(readProviderAccountSecret(store, { provider: 'claude', id: first })).toContain('refresh-first@example.test');
});

it('keeps a login the CLI renewed even when the quota check then fails', async () => {
  const { first } = await twoClaudeAccounts();
  fake.onUsage = env => {
    const file = path.join(env!['CLAUDE_CONFIG_DIR']!, '.credentials.json');
    writeFileSync(file, readFileSync(file, 'utf8').replace('refresh-first', 'renewed-first'));
    throw new Error('Claude usage could not be read in time.');
  };
  await expect(refreshProviderAccount('claude', first)).rejects.toThrow(/in time/);
  expect(readProviderAccountSecret(store, { provider: 'claude', id: first })).toContain('renewed-first@example.test');
  expect((await readProviderAccounts('claude')).accounts.find(account => account.id === first)?.error).toMatch(/in time/);
});

const signInScript = (email: string) => `
const fs = require('fs'), path = require('path');
console.log('visit: https://evil.example/steal ');
console.log("If the browser didn't open, visit: https://claude.com/cai/oauth/authorize?state=1 ");
fs.writeFileSync(path.join(__dirname, 'args.json'), JSON.stringify(process.argv.slice(2)));
process.stdin.once('data', data => {
  if (!String(data).includes('good-code')) process.exit(1);
  const home = process.env.CLAUDE_CONFIG_DIR;
  fs.writeFileSync(path.join(home, '.credentials.json'), JSON.stringify(${JSON.stringify(credentials(email))}));
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { accountUuid: '${email}', emailAddress: '${email}' } }));
  process.exit(0);
});`;
const finish = () => vi.waitFor(() => expect(providerSignIn('claude')?.status).not.toBe('waiting'), { timeout: 8_000 });

it('adds a Claude account by link and code without replacing the active login', async () => {
  useClaude('active@example.test');
  fake.script = path.join(fake.root, 'claude.js'); writeFileSync(fake.script, signInScript('added@example.test'));
  const started = await startProviderSignIn('claude', idle);
  expect(started.url).toBe('https://claude.com/cai/oauth/authorize?state=1');
  expect(() => submitProviderSignInCode('claude', 'two\nlines')).toThrow(/Paste the code/);
  submitProviderSignInCode('claude', 'good-code'); await finish();
  expect(providerSignIn('claude')).toMatchObject({ status: 'completed', message: expect.stringContaining('added@example.test was added') });
  expect(activeClaude()).toBe('active@example.test');
  const added = (await readProviderAccounts('claude')).accounts.find(account => account.email === 'added@example.test')!;
  await switchProviderAccount('claude', added.id, idle);
  expect(activeClaude()).toBe('added@example.test');
}, 20_000);

it('reports a wrong code and a cancelled sign-in, and uses the first account at once', async () => {
  fake.script = path.join(fake.root, 'claude.js'); writeFileSync(fake.script, signInScript('only@example.test'));
  await startProviderSignIn('claude', idle); submitProviderSignInCode('claude', 'bad'); await finish();
  expect(providerSignIn('claude')).toMatchObject({ status: 'failed' });
  await startProviderSignIn('claude', idle); cancelProviderSignIn('claude'); await finish();
  expect(providerSignIn('claude')).toMatchObject({ status: 'cancelled' });
  await startProviderSignIn('claude', idle); submitProviderSignInCode('claude', 'good-code'); await finish();
  expect(activeClaude()).toBe('only@example.test');
}, 30_000);

it('asks for the chosen account and says when the browser returned another or a saved one', async () => {
  useClaude('active@example.test'); await readProviderAccounts('claude');
  fake.script = path.join(fake.root, 'claude.js'); writeFileSync(fake.script, signInScript('active@example.test'));
  await expect(startProviderSignIn('claude', idle, '--console@example.test')).rejects.toThrow(/full email/);
  await startProviderSignIn('claude', idle, 'wanted@example.test'); submitProviderSignInCode('claude', 'good-code'); await finish();
  expect(JSON.parse(readFileSync(path.join(fake.root, 'args.json'), 'utf8')).slice(-2)).toEqual(['--email', 'wanted@example.test']);
  expect(providerSignIn('claude')?.message).toMatch(/signed in as active@example\.test, not wanted@example\.test\. active@example\.test was already saved/);
  expect((await readProviderAccounts('claude')).accounts).toHaveLength(1);
}, 20_000);

it('unloads the active login, keeps it saved, and a manual switch brings it back enabled', async () => {
  const { first, second } = await twoClaudeAccounts();
  await expect(unloadProviderAccount('claude', second, () => true)).rejects.toThrow(/turn is running/);
  await expect(unloadProviderAccount('claude', first, idle)).rejects.toThrow(/no longer the active/);
  expect(activeClaude()).toBe('second@example.test');
  expect(await unloadProviderAccount('claude', second, idle)).toMatchObject({ enabled: false });
  expect(activeClaude()).toBeUndefined();
  expect((await readProviderAccounts('claude')).accounts).toHaveLength(2);
  expect(await switchProviderAccount('claude', second, idle, true)).toMatchObject({ enabled: true });
  expect(activeClaude()).toBe('second@example.test');
});

it.each(['claude', 'antigravity'] as const)('retains the current %s login for switching when the platform supports it', async provider => {
  const use = (email: string) => { if (provider === 'claude') useClaude(email); else fake.google = email; };
  use('existing@example.test');
  const existing = (await readProviderAccounts(provider)).currentId!;
  expect(readProviderAccountSecret(store, { provider, id: existing })).toBeUndefined();
  await keepCurrentProviderLogin(provider, existing);
  use('outside@example.test');
  const state = await readProviderAccounts(provider);
  expect(state.currentId).not.toBe(existing);
  const savedLogin = readProviderAccountSecret(store, { provider, id: existing });
  if (provider === 'antigravity' && process.platform !== 'win32') {
    expect(savedLogin).toBeUndefined();
    expect(nextProviderAccount(state)).toBeUndefined();
    return;
  }
  expect(savedLogin).toContain('existing@example.test');
  expect(await switchProviderAccount(provider, existing, idle)).toMatchObject({ email: 'existing@example.test' });
  expect((await readProviderAccounts(provider)).currentId).toBe(existing);
});

it('imports a login on request, enables it, and reports when there is none', async () => {
  expect(await importProviderLogin('claude')).toBeUndefined();
  expect(await importProviderLogin('antigravity')).toBeUndefined();
  useClaude('existing@example.test');
  const id = (await readProviderAccounts('claude')).currentId!;
  setProviderAccountEnabled('claude', id, false);
  expect(await importProviderLogin('claude')).toMatchObject({ id, enabled: true });
  expect(readProviderAccountSecret(store, { provider: 'claude', id })).toContain('existing@example.test');
});

it('keeps saved Antigravity accounts visible without advertising quota when login status times out', async () => {
  const { providerDashboardAccounts } = await import('../src/application/dashboard/providerAccounts');
  const { discoverAntigravityAccount } = await import('../src/services/antigravityCliRuntime');
  const { sessionQuotaAvailability } = await import('../src/domain/quotaAvailability');
  fake.google = 'slow@example.test';
  const id = (await readProviderAccounts('antigravity')).currentId!;
  saveProviderAccountSecret(store, { provider: 'antigravity', id }, 'secret:slow@example.test');
  recordProviderQuota('antigravity', id, { checkedAt: Date.now(), limits: [{ kind: 'five_hour', status: 'allowed', usedPercent: 10 }] });
  vi.mocked(discoverAntigravityAccount).mockImplementationOnce(() => new Promise(() => {}));
  const pending = await providerDashboardAccounts();
  expect(pending.accounts.find(a => a.id === id)).toMatchObject({ isActive: false, healthLabel: 'Login unverified', hasQuotaError: true });
  expect(sessionQuotaAvailability(pending.accounts, 'antigravity')).toEqual({ status: 'checking' });
  expect(pending.needsSignIn).not.toContain('antigravity');
  fake.google = 'other@example.test';
  await removeProviderAccount('antigravity', id);
  vi.mocked(discoverAntigravityAccount).mockRejectedValueOnce(new Error('status unavailable'));
  expect((await providerDashboardAccounts()).accounts.map(a => a.id)).not.toContain(id);
}, 15_000);

it('imports the Claude account confirmed by the CLI when the shared token file has no login', async () => {
  const { providerDashboardAccounts } = await import('../src/application/dashboard/providerAccounts');
  fake.nativeClaude = 'native@example.test';
  const snapshot = await providerDashboardAccounts();
  expect(snapshot.needsSignIn).not.toContain('claude');
  const account = snapshot.accounts.find(value => value.provider === 'claude')!;
  expect(account).toMatchObject({ email: 'native@example.test', isActive: true, healthKind: 'healthy' });
  expect(await importProviderLogin('claude')).toMatchObject({ id: account.id });
  expect(readProviderAccountSecret(store, { id: account.id, provider: 'claude' })).toBeUndefined();
  fake.nativeClaude = undefined;
  fake.signedOut = true;
  expect((await providerDashboardAccounts()).accounts.find(value => value.id === account.id)).toMatchObject({ isActive: false, healthKind: 'reauthorize' });
});

it('keeps a renewed Claude login and never copies one while signing in', async () => {
  useClaude('existing@example.test');
  const id = (await readProviderAccounts('claude')).currentId!, saved = () => readProviderAccountSecret(store, { provider: 'claude', id });
  store.set('provider-sign-in-pending', 'claude', id);
  await keepCurrentProviderLogin('claude', id); expect(saved()).toBeUndefined();
  store.set('provider-sign-in-pending', 'claude', undefined);
  await keepCurrentProviderLogin('claude', id, Date.now() + 100_000); expect(saved()).toContain('access-existing');
  const files = claudeLoginFiles(fake.profile);
  writeFileSync(files.credentials, readFileSync(files.credentials, 'utf8').replace('access-existing', 'access-renewed'));
  await keepCurrentProviderLogin('claude', id, Date.now() + 300_000); expect(saved()).toContain('access-renewed');
});

it('restores an Antigravity login that an interrupted sign-in left out', async () => {
  fake.google = 'one@example.test';
  const id = (await readProviderAccounts('antigravity')).currentId!;
  saveProviderAccountSecret(store, { provider: 'antigravity', id }, 'secret:one@example.test');
  store.set('provider-sign-in-pending', 'antigravity', id); fake.google = undefined;
  expect((await readProviderAccounts('antigravity')).currentId).toBe(id);
  expect(store.get('provider-sign-in-pending', 'antigravity')).toBeUndefined();
});

it('isolates Gemini from third party quotas and blocks a busy switch or unverified standby', async () => {
  fake.google = 'standby@example.test';
  const backup = (await readProviderAccounts('antigravity')).currentId!;
  saveProviderAccountSecret(store, { provider: 'antigravity', id: backup }, 'secret:standby@example.test');
  fake.google = 'active@example.test';
  const current = (await readProviderAccounts('antigravity')).currentId!;
  const gemini = 'antigravity/gemini-4-neon', other = 'antigravity/claude-sonnet';
  markProviderQuotaRejected('antigravity', current, gemini);
  expect(await prepareProviderTurn('antigravity', idle, other)).toBe(current);
  await expect(prepareProviderTurn('antigravity', idle, gemini)).rejects.toThrow(/usage limit/);
  const available = { kind: 'five_hour', status: 'allowed', usedPercent: 32 };
  recordProviderQuota('antigravity', backup, { checkedAt: Date.now(), limits: [{ ...available, scope: 'Claude and GPT models 3p' }] });
  await expect(prepareProviderTurn('antigravity', idle, gemini)).rejects.toThrow(/usage limit/);
  recordProviderQuota('antigravity', backup, { checkedAt: Date.now(), limits: [{ ...available, scope: 'Gemini Models' }, { ...available, scope: '3p-weekly', status: 'rejected', usedPercent: 100 }] });
  await expect(prepareProviderTurn('antigravity', () => true, gemini)).rejects.toThrow(/another Antigravity turn/);
  expect(fake.applied).toEqual([]);
  expect(await prepareProviderTurn('antigravity', idle, gemini)).toBe(backup);
  expect(fake.google).toBe('standby@example.test');
});
