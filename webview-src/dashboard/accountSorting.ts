import { isModelCapacityTag } from '../../src/domain/codexSessionState';
import type { AccountFilter } from "./preferences";
import { isAccountAttention, isAccountClaimedByAnotherDevice } from "./helpers";
import type { DashboardAccountViewModel } from "../../src/domain/dashboard/types";
import {
  compareAutoQueueCandidates,
  createAutoQueuePolicy,
  hasAutoQueueCapability,
  isAutoQueueCandidateEligible,
  type AutoQueueCandidate,
  type AutoQueuePolicy,
  type AutoQueueCapabilityThresholds
} from "../../src/domain/autoQueuePolicy";

export type DashboardAutoQueueCapabilityThresholds = AutoQueueCapabilityThresholds;

type DashboardMetric = DashboardAccountViewModel["metrics"][number];

/** Older saved sessions may predate the persisted selection timestamp. */
export function dashboardLastUsedAt(account: Pick<DashboardAccountViewModel, "lastSelectedAt" | "sessionStartedAt">): number | undefined {
  return [account.lastSelectedAt, account.sessionStartedAt].find(value =>
    typeof value === "number" && value > 0 && Number.isFinite(new Date(value).getTime()));
}

export function compareDashboardLastUsed(left: DashboardAccountViewModel, right: DashboardAccountViewModel): number {
  return (dashboardLastUsedAt(right) ?? 0) - (dashboardLastUsedAt(left) ?? 0) || left.email.localeCompare(right.email);
}

export function compareDashboardDateAdded(left: DashboardAccountViewModel, right: DashboardAccountViewModel): number {
  const date = (account: DashboardAccountViewModel) => typeof account.addedAt === 'number' && Number.isFinite(account.addedAt) && account.addedAt > 0 ? account.addedAt : 0;
  return date(right) - date(left) || left.email.localeCompare(right.email);
}

function mainQuotaMetric(account: DashboardAccountViewModel): DashboardMetric | undefined {
  return (account.metrics ?? []).find(
    (metric) =>
      metric.key === "weekly" &&
      metric.visible &&
      typeof metric.percentage === "number" &&
      Number.isFinite(metric.percentage)
  );
}

export function isDashboardMainQuotaExhausted(account: DashboardAccountViewModel): boolean {
  return (mainQuotaMetric(account)?.percentage ?? 1) <= 0;
}

export function isDashboardMainQuotaMissing(account: DashboardAccountViewModel): boolean {
  return mainQuotaMetric(account) === undefined;
}

function sortingPercentage(account: DashboardAccountViewModel, metric: DashboardMetric): number | undefined {
  return metric.key === "hourly" && (mainQuotaMetric(account)?.percentage ?? 1) <= 0 ? 0 : metric.percentage;
}

export function compareDashboardQuotaBalance(
  left: DashboardAccountViewModel,
  right: DashboardAccountViewModel,
  metricPriority: string
): number {
  const valuesFor = (account: DashboardAccountViewModel): Array<number | undefined> => {
    const metrics = account.metrics.filter(
      (metric) => metric.visible && typeof metric.percentage === "number" && Number.isFinite(metric.percentage)
    );
    if (!metrics.length) return [undefined];
    const percentages = metrics.map((metric) => sortingPercentage(account, metric) as number);
    const preferred = metrics.find((metric) => metric.key.includes(metricPriority)) ?? metrics[0];
    if (!preferred) return [undefined];
    return [Math.min(...percentages), sortingPercentage(account, preferred), ...percentages];
  };
  const leftValues = valuesFor(left);
  const rightValues = valuesFor(right);
  for (let index = 0; index < leftValues.length; index += 1) {
    const leftValue = leftValues[index];
    const rightValue = rightValues[index];
    if (leftValue === undefined && rightValue === undefined) continue;
    if (leftValue === undefined) return 1;
    if (rightValue === undefined) return -1;
    if (leftValue !== rightValue) return rightValue - leftValue;
  }
  return left.email.localeCompare(right.email);
}

export function isDashboardAccountOutOfQuota(account: DashboardAccountViewModel): boolean {
  if (account.healthKind === "quota") return true;
  return (account.metrics ?? []).some(
    (metric) =>
      metric.visible &&
      (metric.key === "hourly" || metric.key === "weekly") &&
      typeof metric.percentage === "number" &&
      Number.isFinite(metric.percentage) &&
      metric.percentage === 0
  );
}

/** Quota filters describe the recorded balance, independent of auto-switch eligibility. */
export function hasDashboardQuotaRemaining(account: DashboardAccountViewModel): boolean {
  return !isDashboardAccountOutOfQuota(account) && hasDashboardAutoQueueCapability(account);
}

export function filterAccounts(accounts: DashboardAccountViewModel[], query: string, filter: AccountFilter, threshold: number, tag = ""): DashboardAccountViewModel[] {
  const normalized = query.trim().toLocaleLowerCase();
  return accounts.filter((account) => {
    const matchesQuery = !normalized || [account.email, account.displayName, account.accountName, account.workspaceLabel, ...(account.tags ?? [])]
      .some((value) => value?.toLocaleLowerCase().includes(normalized));
    const attention = isAccountAttention(account);
    const matchesFilter = filter === "all"
      || (filter === "healthy" && !attention)
      || (filter === "attention" && attention)
      || (filter === "low" && account.metrics.some((metric) => metric.visible && typeof metric.percentage === "number" && Number.isFinite(metric.percentage) && metric.percentage >= 0 && metric.percentage <= threshold))
      || (filter === "active" && account.isActive)
      || (filter === "enabled" && account.enabled)
      || (filter === "disabled" && !account.enabled)
      || (filter === "claimed" && isAccountClaimedByAnotherDevice(account))
      || (filter === "capable" && hasDashboardQuotaRemaining(account))
      || (filter === "incapable" && isDashboardAccountOutOfQuota(account));
    return matchesQuery && matchesFilter && (!tag || (account.tags ?? []).some(value => value.toLowerCase() === tag.toLowerCase()));
  });
}

export function toDashboardAutoQueueOrderValue(account: DashboardAccountViewModel): AutoQueueCandidate {
  const mainQuota = mainQuotaMetric(account);
  const hourly = (account.metrics ?? []).find((metric) => metric.key === "hourly" && metric.visible && typeof metric.percentage === "number" && Number.isFinite(metric.percentage));
  return {
    id: account.id,
    autoResetAllowed: account.autoResetAllowed,
    queuePriority: account.queuePriority,
    disabled: account.enabled === false,
    quotaError: account.hasQuotaError,
    resetCreditAttempt: account.hasPendingResetCreditAttempt,
    invalidQuota: (account.metrics ?? []).some((metric) => metric.visible && (metric.key === "hourly" || metric.key === "weekly") && (typeof metric.percentage !== "number" || !Number.isFinite(metric.percentage) || metric.percentage < 0 || metric.percentage > 100)),
    windows: (["hourly", "weekly", "monthly"] as const).map((period) => {
      const metric = period === "hourly" ? hourly : mainQuota && (mainQuota.period ?? "weekly") === period ? mainQuota : undefined;
      return { percentage: metric?.percentage, resetAt: metric?.resetAt };
    }),
    credits: account.creditsUnlimited ? Number.POSITIVE_INFINITY : account.creditsBalance,
    subscriptionExpiresAt: account.subscriptionExpiresAt,
    addedAt: account.addedAt,
    capacityTag: account.tags?.some(isModelCapacityTag),
    lastQuotaAt: account.lastQuotaAt,
    sessionStartedAt: account.sessionStartedAt,
    lastSelectedAt: account.lastSelectedAt,
    resetCreditsAvailable: account.resetCreditsAvailable,
    resetCreditsNextExpiresAt: account.resetCreditsNextExpiresAt
  };
}

export function compareDashboardAutoQueueAccounts(left: DashboardAccountViewModel, right: DashboardAccountViewModel, thresholds?: DashboardAutoQueueCapabilityThresholds | AutoQueuePolicy): number {
  const policy = thresholds && "nowMs" in thresholds ? thresholds : { ...createAutoQueuePolicy(), ...thresholds };
  return compareAutoQueueCandidates(toDashboardAutoQueueOrderValue(left), toDashboardAutoQueueOrderValue(right), policy);
}

export function hasDashboardAutoQueueCapability(account: DashboardAccountViewModel, thresholds?: DashboardAutoQueueCapabilityThresholds | AutoQueuePolicy): boolean {
  const value = toDashboardAutoQueueOrderValue(account);
  return thresholds && "nowMs" in thresholds ? isAutoQueueCandidateEligible(value, thresholds) : hasAutoQueueCapability(value, thresholds);
}

export function sortDashboardAutoQueueAccounts(accounts: readonly DashboardAccountViewModel[], policy: AutoQueuePolicy, registryOverrideEnabled = false): DashboardAccountViewModel[] {
  const owned = (account: DashboardAccountViewModel) => registryOverrideEnabled || !isAccountClaimedByAnotherDevice(account);
  return [...accounts].sort((left, right) => {
    const current = Number(right.isActive === true) - Number(left.isActive === true);
    if (current) return current;
    const eligible = (account: DashboardAccountViewModel) => owned(account) && account.healthKind !== "reauthorize" && hasDashboardAutoQueueCapability(account, policy);
    const readiness = Number(eligible(right)) - Number(eligible(left));
    if (readiness) return readiness;
    const ownership = Number(owned(right)) - Number(owned(left));
    if (ownership) return ownership;
    return compareDashboardAutoQueueAccounts(left, right, policy);
  });
}

/** Keep the current account first, then usable accounts, claims, and exhausted accounts. */
export function sortWithQueuedAccount(
  accounts: readonly DashboardAccountViewModel[],
  compare: (left: DashboardAccountViewModel, right: DashboardAccountViewModel) => number,
  groupQuota = true
): DashboardAccountViewModel[] {
  return [...accounts].sort((left, right) => {
    const activeDifference = Number(right.isActive) - Number(left.isActive);
    if (activeDifference !== 0) return activeDifference;
    if (left.isActive && right.isActive) {
      const activeClaimDifference = Number(isAccountClaimedByAnotherDevice(left)) - Number(isAccountClaimedByAnotherDevice(right));
      if (activeClaimDifference !== 0) return activeClaimDifference;
    }
    const leftOut = isDashboardAccountOutOfQuota(left);
    const rightOut = isDashboardAccountOutOfQuota(right);
    const leftClaimed = isAccountClaimedByAnotherDevice(left);
    const rightClaimed = isAccountClaimedByAnotherDevice(right);
    const leftMissing = isDashboardMainQuotaMissing(left);
    const rightMissing = isDashboardMainQuotaMissing(right);
    const leftBand = left.isActive ? 0 : leftOut || leftMissing ? 2 : leftClaimed ? 1 : 0;
    const rightBand = right.isActive ? 0 : rightOut || rightMissing ? 2 : rightClaimed ? 1 : 0;
    if (leftBand !== rightBand) return leftBand - rightBand;

    if (leftBand === 2 && leftOut !== rightOut) return Number(rightOut) - Number(leftOut);
    const pendingDifference = Number(right.switchQueued) - Number(left.switchQueued);
    if (pendingDifference !== 0) return pendingDifference;

    // Keep the caller's selected sort within each display band.
    if (!groupQuota) return compare(left, right);
    const missingMainQuotaDifference = Number(isDashboardMainQuotaMissing(left)) - Number(isDashboardMainQuotaMissing(right));
    if (missingMainQuotaDifference !== 0 && leftBand === 0 && rightBand === 0) return missingMainQuotaDifference;

    return compare(left, right);
  });
}
