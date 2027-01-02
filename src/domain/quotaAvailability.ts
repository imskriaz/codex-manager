import { matchesQuotaScope } from './antigravityQuota';
import type { DashboardAccountViewModel, WorkspaceSessionProvider } from './dashboard/types';
import { formatResetRelativeTime } from '../utils/resetTime';

export interface QuotaAvailability {
  status: 'available' | 'offline' | 'checking';
  /** Epoch seconds, matching dashboard quota reset times. */
  availableAt?: number;
}

export function quotaAvailability(accounts: DashboardAccountViewModel[], now = Date.now(), blockingKeys = ['hourly', 'weekly']): QuotaAvailability {
  const eligible = accounts.filter(account => account.enabled && (!account.runningDeviceName || account.runningOnThisDevice));
  const candidates = eligible.map<QuotaAvailability>(account => {
    if (account.hasQuotaError || account.hasPendingResetCreditAttempt) return { status: 'checking' };
    // Monthly limits occupy the weekly slot; review/model-specific limits do not block ordinary chat.
    const windows = account.metrics.filter(metric => metric.visible && blockingKeys.includes(metric.key));
    if (!windows.length) return { status: account.creditsUnlimited || (account.creditsBalance ?? 0) > 0 ? 'available' : 'checking' };
    const blocked = windows.filter(metric => metric.percentage === 0);
    if (!blocked.length) return { status: windows.every(metric => typeof metric.percentage === 'number' && Number.isFinite(metric.percentage) && metric.percentage > 0 && metric.percentage <= 100) ? 'available' : 'checking' };
    const resets = blocked.map(metric => metric.resetAt);
    const known = windows.every(metric => typeof metric.percentage === 'number' && Number.isFinite(metric.percentage) && metric.percentage >= 0 && metric.percentage <= 100) && resets.every((reset): reset is number => typeof reset === 'number' && Number.isFinite(reset) && reset > now / 1000);
    return { status: 'offline', availableAt: known ? Math.max(...resets as number[]) : undefined };
  });
  if (candidates.some(candidate => candidate.status === 'available')) return { status: 'available' };
  if (!candidates.length || candidates.some(candidate => candidate.status === 'checking')) return { status: 'checking' };
  return { status: 'offline', availableAt: candidates.every(candidate => candidate.availableAt !== undefined) ? Math.min(...candidates.map(candidate => candidate.availableAt!)) : undefined };
}

/** Estimate return time for the account lane of a session that has hit a limit. */
export function sessionQuotaAvailability(accounts: DashboardAccountViewModel[], provider: WorkspaceSessionProvider, model?: string, now = Date.now(), rejectedLoginId?: string): QuotaAvailability {
  const lane = accounts.filter(account => (account.provider ?? 'codex') === provider && account.enabled)
    .map(account => provider !== 'antigravity' ? account : { ...account, metrics: account.metrics.filter(metric => matchesQuotaScope(metric, model)) });
  if (lane.some(account => account.authMode === 'apiKey' && account.isActive)) return { status: 'checking' };
  const keys = ['hourly', 'weekly'];
  if (provider !== 'codex') keys.push('usage');
  const claudeFamily = provider === 'claude' ? model?.match(/(?:^|[/-])(sonnet|opus)(?:$|[-.:])/)?.[1] : undefined;
  if (claudeFamily) keys.push(`seven_day_${claudeFamily}`);
  // Another session can switch the shared login before the client polls again.
  // A replacement can confirm availability, but never publish the active login's reset.
  if (provider === 'antigravity' && !rejectedLoginId) return { status: 'checking' };
  const eligible = lane.filter(account => (!rejectedLoginId || account.id !== rejectedLoginId) && account.authMode !== 'apiKey' && account.healthKind !== 'reauthorize' && account.healthKind !== 'disabled' && account.healthKind !== 'refresh_failed');
  if (rejectedLoginId && eligible.some(account => account.isActive && quotaAvailability([account], now, keys).status === 'available')) return { status: 'available' };
  const candidates = eligible.filter(account => !account.isActive);
  const availability = quotaAvailability(candidates, now, keys);
  if (availability.status === 'available' || availability.availableAt !== undefined) return availability;
  // An unverified account might reset sooner, but a verified account still gives an expected return time.
  const known = candidates.flatMap(account => quotaAvailability([account], now, keys).availableAt ?? []);
  return known.length ? { status: 'offline', availableAt: Math.min(...known) } : availability;
}

export function quotaOfflineMessage(availability: QuotaAvailability, now = Date.now()): string {
  const reset = availability.availableAt;
  if (!reset || reset * 1000 <= now) return "Temporarily unavailable. Checking when you can chat again.";
  const date = new Date(reset * 1000);
  const sameDay = date.toDateString() === new Date(now).toDateString();
  const time = date.toLocaleString(undefined, { ...(sameDay ? {} : { month: 'short', day: 'numeric' } as const), hour: 'numeric', minute: '2-digit' });
  return `Temporarily unavailable. Expected back at ${time} (${formatResetRelativeTime(reset, now, 'en')}).`;
}
