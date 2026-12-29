import { describe, expect, it } from 'vitest';
import type { DashboardCliSessionMessage } from '../src/domain/dashboard/types';
import { dedupeAdjacentCliMessages, prependCliHistory, refreshCliHistory } from '../webview-src/dashboard/cliSessionHistory';

const user = (id: string, text: string, turnId?: string, timestamp = '2026-12-29T08:00:00.000Z'): DashboardCliSessionMessage => ({ id, role: 'user', kind: 'message', text, turnId, timestamp });
const assistant = (id: string, text: string, turnId?: string): DashboardCliSessionMessage => ({ id, role: 'assistant', kind: 'message', text, turnId });

describe('CLI session history duplicate handling', () => {
  it('collapses an adjacent duplicate user echo and keeps the first stable ID', () => {
    const messages = [user('first', 'Will you retry?', 'turn-a'), user('replayed', 'Will you retry?', 'turn-b')];
    expect(dedupeAdjacentCliMessages(messages)).toEqual([expect.objectContaining({ id: 'first', text: 'Will you retry?' })]);
  });

  it('keeps repeated prompts when another activity separates them', () => {
    const messages = [user('first', 'Again', 'turn-a'), assistant('middle', 'Working', 'turn-a'), user('second', 'Again', 'turn-b')];
    expect(dedupeAdjacentCliMessages(messages)).toHaveLength(3);
  });

  it('deduplicates the boundary when older history is prepended', () => {
    const current = { recent: [user('new', 'Will you retry?', 'turn-b')], older: [], olderThan: '100', warnings: [] };
    const next = prependCliHistory(current, '100', [user('old', 'Will you retry?', 'turn-a')], { olderThan: undefined, warnings: [] });
    expect([...next.older, ...next.recent]).toHaveLength(1);
  });

  it('deduplicates a refreshed recent page without dropping distinct messages', () => {
    const next = refreshCliHistory(undefined, [user('one', 'Same'), user('two', 'Same'), assistant('answer', 'Done')], { olderThan: undefined, warnings: [] });
    expect(next.recent.map(message => message.id)).toEqual(['one', 'answer']);
  });
});
