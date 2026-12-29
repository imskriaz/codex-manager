import type { DashboardActionResultPayload, DashboardCliSessionMessage } from '../../src/domain/dashboard/types';

export type CliHistoryPage = NonNullable<DashboardActionResultPayload['cliSessionHistory']>;

export type CliHistorySnapshot = {
  recent: DashboardCliSessionMessage[];
  recentCursor?: string;
  older: DashboardCliSessionMessage[];
  olderThan?: string;
  warnings: string[];
};

function sameUserMessage(left: DashboardCliSessionMessage, right: DashboardCliSessionMessage): boolean {
  if (left.role !== 'user' || right.role !== 'user' || left.kind && left.kind !== 'message' || right.kind && right.kind !== 'message') return false;
  if (left.text.trim() !== right.text.trim() || JSON.stringify(left.textAttachments ?? []) !== JSON.stringify(right.textAttachments ?? [])) return false;
  if (left.images?.length || right.images?.length) {
    if (JSON.stringify(left.images ?? []) !== JSON.stringify(right.images ?? [])) return false;
  }
  const leftTime = left.timestamp ? Date.parse(left.timestamp) : NaN;
  const rightTime = right.timestamp ? Date.parse(right.timestamp) : NaN;
  return left.turnId === right.turnId || Number.isFinite(leftTime) && Number.isFinite(rightTime) && Math.abs(leftTime - rightTime) <= 15_000;
}

/** Remove a duplicated adjacent user echo while preserving distinct turns separated by activity. */
export function dedupeAdjacentCliMessages(messages: DashboardCliSessionMessage[]): DashboardCliSessionMessage[] {
  const result: DashboardCliSessionMessage[] = [];
  for (const message of messages) {
    const previous = result.at(-1);
    if (previous && sameUserMessage(previous, message)) {
      result[result.length - 1] = {
        ...previous,
        ...message,
        id: previous.id,
        turnId: previous.turnId ?? message.turnId,
        timestamp: previous.timestamp ?? message.timestamp,
        images: message.images?.length ? message.images : previous.images,
        textAttachments: message.textAttachments?.length ? message.textAttachments : previous.textAttachments
      };
      continue;
    }
    result.push(message);
  }
  return result.length === messages.length ? messages : result;
}

export function refreshCliHistory(
  previous: CliHistorySnapshot | undefined,
  recent: DashboardCliSessionMessage[],
  page: CliHistoryPage
): CliHistorySnapshot {
  recent = dedupeAdjacentCliMessages(recent);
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
  const recent = dedupeAdjacentCliMessages(current.recent);
  const combined = dedupeAdjacentCliMessages([
    ...incoming.filter(message => !displayed.has(message.id)),
    ...current.older,
    ...recent
  ]);
  const older = combined.slice(0, Math.max(0, combined.length - recent.length));
  return {
    ...current,
    recent,
    older,
    olderThan: page.olderThan === before ? undefined : page.olderThan,
    warnings: [...new Set([...current.warnings, ...page.warnings])]
  };
}
