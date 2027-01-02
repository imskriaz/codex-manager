import { antigravityPool } from '../../domain/antigravityQuota';
import type { DashboardAccountViewModel, DashboardState } from '../../domain/dashboard/types';
import { isRuntimeModuleEnabled } from '../../infrastructure/config/extensionSettings';
import { activeApiAccount } from '../../services/apiAccounts';
import { nativeProviderLabels } from '../../services/nativeLogins';
import { keepCurrentProviderLogin, nativeProviders, providerAccountHasLogin, providerQuotaExhausted, readProviderAccounts, refreshDueProviderQuotas, type NativeProvider, type ProviderAccountState } from '../../services/providerAccounts';
import { listProviderAccounts } from '../../storage/sqliteProviderAccounts';
import { getSqliteStateStore, type SqliteStateStore } from '../../storage/sqliteState';
import { waitWithin } from '../../utils/concurrency';

/** The keys ChatGPT accounts use, so every card sorts, filters and averages the same windows. */
const metricKeys: Record<string, string> = { five_hour: 'hourly', seven_day: 'weekly' };
const metricLabels: Record<string, string> = { five_hour: '5h', seven_day: 'Weekly', usage: 'Usage' };
type ProviderPresence = Pick<ProviderAccountState, 'currentId' | 'signedOut'>;
const presenceByStore = new WeakMap<SqliteStateStore, Map<NativeProvider, ProviderPresence>>();

function viewModel(provider: NativeProvider, state: ProviderAccountState, account: ProviderAccountState['accounts'][number]): DashboardAccountViewModel {
  const label = nativeProviderLabels[provider], now = Date.now(), current = account.id === state.currentId;
  const unverified = provider === 'antigravity' && !state.currentId && !state.signedOut;
  const signedOut = !unverified && !providerAccountHasLogin(account, state.currentId), exhausted = providerQuotaExhausted(account, now);
  const active = current && !(provider === 'claude' && activeApiAccount('anthropic'));
  const plan = account.subscriptionType ? account.subscriptionType.charAt(0).toUpperCase() + account.subscriptionType.slice(1) : label;
  return {
    id: account.id, provider, authMode: 'oauth', displayName: account.email, email: account.email, accountName: account.organization, tags: account.tags ?? [],
    updatedAt: account.updatedAt, authProviderLabel: provider === 'claude' ? 'Claude' : 'Google', accountStructureLabel: `${label} login`, workspaceLabel: account.organization ?? '', isTeamWorkspace: false,
    subscriptionText: plan, subscriptionTitle: plan, planTypeLabel: plan, addMethodLabel: label, addedAt: account.createdAt, addedAtLabel: new Date(account.createdAt).toLocaleDateString(),
    lastSelectedAt: account.lastSelectedAt, isActive: active, switchQueued: false, isCurrentWindowAccount: active, enabled: account.enabled, queuePriority: account.queuePriority,
    tokenRefreshEnabled: false, canRefreshToken: false, showInStatusBar: false, canToggleStatusBar: false, statusToggleTitle: `${label} account`, hasQuota402: false,
    hasQuotaError: unverified || !!account.error,
    healthKind: signedOut ? 'reauthorize' : unverified || account.error ? 'refresh_failed' : exhausted ? 'quota' : 'healthy',
    healthLabel: unverified ? 'Login unverified' : signedOut ? 'Sign in again' : account.error ? 'Check failed' : exhausted ? 'Quota exhausted' : current ? 'Signed in on this PC' : 'Login saved',
    healthMessage: unverified ? 'Waiting for Antigravity to confirm the active login.' : signedOut ? `Sign in to ${account.email} again to use it.` : account.error, dismissedHealth: false, lastQuotaAt: account.quota?.checkedAt,
    metrics: (account.quota?.limits ?? []).filter(limit => limit.usedPercent !== undefined || limit.status === 'rejected' || metricLabels[limit.kind] && limit.kind !== 'usage').map(limit => ({
      key: metricKeys[limit.kind] ?? limit.kind, scope: limit.scope,
      label: (antigravityPool(limit.scope) === 'gemini' ? 'Gemini ' : antigravityPool(limit.scope) === '3p' ? 'Claude/GPT ' : '') +
        (metricLabels[limit.kind] ?? limit.kind.replace(/^seven_day_/, 'Weekly ').replace(/_/g, ' ')),
      percentage: limit.resetsAt && limit.resetsAt * 1000 <= now ? undefined :
        limit.status === 'rejected' ? 0 : limit.usedPercent === undefined ? undefined : Math.max(0, 100 - limit.usedPercent), resetAt: limit.resetsAt, visible: true }))
  };
}

/** Saved Claude and Antigravity accounts, plus enabled providers that still need a first sign-in. */
export async function providerDashboardAccounts(): Promise<{ accounts: DashboardAccountViewModel[]; needsSignIn: NonNullable<DashboardState['providersNeedingSignIn']> }> {
  const accounts: DashboardAccountViewModel[] = [], needsSignIn: NativeProvider[] = [];
  const store = getSqliteStateStore();
  if (!store) return { accounts, needsSignIn };
  const presence = presenceByStore.get(store) ?? new Map<NativeProvider, ProviderPresence>();
  presenceByStore.set(store, presence);
  await Promise.all(nativeProviders.filter(isRuntimeModuleEnabled).map(async provider => {
    const state = await waitWithin(readProviderAccounts(provider), 2_000, `${nativeProviderLabels[provider]} accounts are still loading.`).catch(() => undefined);
    if (state?.currentId || state?.signedOut === true) {
      presence.set(provider, { currentId: state.currentId, signedOut: state.signedOut });
    }
    // Keep saved cards visible while the CLI checks sign-in. Re-read storage so a removed account stays removed.
    let saved = state?.accounts;
    if (!saved) {
      try { saved = listProviderAccounts(store, provider); }
      catch { return; }
    }
    const displayed = { accounts: saved, ...presence.get(provider) };
    accounts.push(...displayed.accounts.map(account => viewModel(provider, displayed, account)));
    if (!displayed.accounts.length && displayed.signedOut) needsSignIn.push(provider);
    if (state) {
      void keepCurrentProviderLogin(provider, state.currentId).catch(error => console.warn(`[codexManager] ${nativeProviderLabels[provider]} login import deferred`, error));
      refreshDueProviderQuotas(provider);
    }
  }));
  const order = (account: DashboardAccountViewModel) => nativeProviders.indexOf(account.provider as NativeProvider);
  return { accounts: accounts.sort((a, b) => order(a) - order(b)), needsSignIn: needsSignIn.sort() };
}
