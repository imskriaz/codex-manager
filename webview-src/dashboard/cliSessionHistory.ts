import type { DashboardActionResultPayload, DashboardCliSessionMessage } from '../../src/domain/dashboard/types';

export type CliHistoryPage = NonNullable<DashboardActionResultPayload['cliSessionHistory']>;

export type CliHistorySnapshot = {
  recent: DashboardCliSessionMessage[];
  recentCursor?: string;
  older: DashboardCliSessionMessage[];
  olderThan?: string;
  warnings: string[];
};

export function refreshCliHistory(
  previous: CliHistorySnapshot | undefined,
  recent: DashboardCliSessionMessage[],
  page: CliHistoryPage
): CliHistorySnapshot {
  const fresh = { recent, recentCursor: page.olderThan, older: [], olderThan: page.olderThan, warnings: page.warnings };
  if (!previous || !page.olderThan) return fresh;

  const displayed = [...previous.older, ...previous.recent];
  const overlap = recent.length ? displayed.findIndex(message => message.id === recent[0]!.id) : -1;
  if (overlap < 0 && previous.recentCursor !== page.olderThan) return fresh;

  const incomingIds = new Set(recent.map(message => message.id));
  const older = (overlap < 0 ? previous.older : displayed.slice(0, overlap)).filter(message => !incomingIds.has(message.id));
  return { ...fresh, older, olderThan: previous.olderThan, warnings: [...new Set([...previous.warnings, ...page.warnings])] };
}

export function prependCliHistory(
  current: CliHistorySnapshot,
  before: string,
  incoming: DashboardCliSessionMessage[],
  page: CliHistoryPage
): CliHistorySnapshot {
  if (current.olderThan !== before) return current;
  const displayed = new Set([...current.older, ...current.recent].map(message => message.id));
  const older = incoming.filter(message => !displayed.has(message.id));
  return {
    ...current,
    older: [...older, ...current.older],
    olderThan: page.olderThan === before ? undefined : page.olderThan,
    warnings: [...new Set([...current.warnings, ...page.warnings])]
  };
}
