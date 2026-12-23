import { createHash } from 'crypto';
import type { DashboardAccountViewModel } from '../../domain/dashboard/types';
import { discoverAntigravityAccount, discoverAntigravityQuota } from '../../services/antigravityCliRuntime';
import { isRuntimeModuleEnabled } from '../../infrastructure/config/extensionSettings';
import { waitWithin } from '../../utils/concurrency';

const accountId = () => 'antigravity:' + createHash('sha256').update('native-antigravity-cli').digest('hex');
export function isAntigravityAccount(id: string): boolean { return id === accountId(); }
export async function antigravityDashboardAccount(): Promise<DashboardAccountViewModel | undefined> {
  if (!isRuntimeModuleEnabled('antigravity')) return undefined;
  const connection = await waitWithin(discoverAntigravityAccount(), 2_000, 'Antigravity login is still loading.').catch(() => undefined);
  if (!connection?.email) return undefined;
  const id = accountId();
  const quota = await waitWithin(discoverAntigravityQuota(), 15_000, 'Antigravity quota is still loading.').catch(() => undefined);
  const metrics = (quota?.limits ?? []).map(limit => ({ key: limit.kind, label: limit.kind === 'five_hour' ? '5h' : limit.kind === 'seven_day' ? 'Weekly' : limit.kind, percentage: limit.usedPercent === undefined ? undefined : Math.max(0, 100 - limit.usedPercent), resetAt: limit.resetsAt, visible: true }));
  return {
    id, provider: 'antigravity', displayName: 'Antigravity', email: connection.email,
    authProviderLabel: 'Google', accountStructureLabel: 'Native Antigravity CLI login', workspaceLabel: '', isTeamWorkspace: false,
    subscriptionText: 'Antigravity', subscriptionTitle: 'Antigravity', addMethodLabel: 'Antigravity', addedAtLabel: '',
    planTypeLabel: 'Antigravity', isActive: false, switchQueued: false, isCurrentWindowAccount: false, enabled: true, queuePriority: false,
    tokenRefreshEnabled: false, canRefreshToken: false, showInStatusBar: false, canToggleStatusBar: false,
    statusToggleTitle: 'Choose an Antigravity model to use this native login', hasQuota402: false, healthKind: quota?.limits.some(limit => limit.status === 'rejected') ? 'quota' : 'healthy',
    healthLabel: quota?.limits.some(limit => limit.status === 'rejected') ? 'Quota exhausted' : 'Native login', dismissedHealth: false, lastQuotaAt: quota?.checkedAt, metrics
  };
}

export async function refreshAntigravityDashboardAccount() {
  const connection = await discoverAntigravityAccount(true);
  if (connection.warning) throw new Error(connection.warning);
  const quota = await discoverAntigravityQuota(true);
  return quota ? { level: 'info' as const, message: 'Antigravity account and quota refreshed.' } :
    { level: 'warning' as const, message: 'Antigravity login verified. Quota is unavailable from the CLI.' };
}
