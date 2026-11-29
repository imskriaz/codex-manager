import { afterEach, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiKeyUsage } from '../src/domain/dashboard/apiProxy';
import { clearApiProxyHistory, readApiProxyHistory, recordApiProxyKeyUsage, saveOfficeProxyLog, startApiProxyLog } from '../src/services/aiProxyHistory';
import { configureSqliteStateStore, SqliteStateStore } from '../src/storage/sqliteState';
import { removeTestDirectory } from './testFilesystem';

it('bounds host metadata, normalizes untrusted paths, and returns isolated snapshots', () => {
  for (let index = 0; index < 105; index++) startApiProxyLog('GET', '/v1/models', String(index));
  const snapshot = readApiProxyHistory();
  expect(snapshot.requests).toHaveLength(100);
  expect(snapshot.requests[0].id).toBe('104');
  snapshot.requests[0].status = 'failed';
  expect(readApiProxyHistory().requests[0].status).toBe('running');
  startApiProxyLog('untrusted method', '/v1/private-secret?key=secret', 'safe');
  expect(readApiProxyHistory().requests[0]).toMatchObject({ method: 'OTHER', path: '/v1/unknown' });
  startApiProxyLog('GET', '/v1/models/private-secret', 'model');
  expect(readApiProxyHistory().requests[0].path).toBe('/v1/models/:id');
  startApiProxyLog('POST', '/v1/messages/count_tokens', 'count');
  expect(readApiProxyHistory().requests[0].path).toBe('/v1/messages/count_tokens');
  expect(JSON.stringify(readApiProxyHistory())).not.toContain('private-secret');
});


it('summarizes each key separately and keeps missing usage distinct from zero', async () => {
  const { apiKeyUsage } = await import('../src/domain/dashboard/apiProxy');
  const base = { startedAt: 10, method: 'POST', path: '/v1/responses' };
  const snapshot = { capturedAt: 20, requests: [
    { ...base, id: 'a', apiKeyId: 'key', status: 'completed' as const, inputTokens: 100, outputTokens: 20, cachedInputTokens: 80 },
    { ...base, id: 'b', apiKeyId: 'key', status: 'failed' as const, startedAt: 15 },
    { ...base, id: 'c', apiKeyId: 'other', status: 'completed' as const, inputTokens: 999 },
    { ...base, id: 'd', apiKeyId: 'missing', status: 'cancelled' as const }
  ] };
  expect(apiKeyUsage(snapshot, 'key')).toEqual({ requests: 2, input: 100, output: 20, cached: 80, errors: 1, lastUsed: 15 });
  expect(apiKeyUsage(snapshot, 'unused')).toMatchObject({ requests: 0, input: 0, output: 0, cached: 0 });
  expect(apiKeyUsage(snapshot, 'missing')).toMatchObject({ requests: 1, input: undefined, output: undefined, cached: undefined });
  expect(apiKeyUsage(undefined, 'key')).toBeUndefined();
  expect(apiKeyUsage({ capturedAt: 20, requests: [{ ...base, id: 'count', apiKeyId: 'key', path: '/v1/messages/count_tokens', status: 'completed', estimatedInputTokens: 999 }] }, 'key')).toMatchObject({ requests: 1, input: undefined, output: undefined });
});

afterEach(() => clearApiProxyHistory());

it('deletes recorded entries and does not restore them when an in-flight request finishes', () => {
  const running = startApiProxyLog('POST', '/v1/messages', 'in-flight');
  startApiProxyLog('GET', '/v1/models', 'discovery').status = 'completed';
  expect(clearApiProxyHistory().requests).toEqual([]);
  expect(running.status).toBe('running');
  running.status = 'completed';
  expect(readApiProxyHistory().requests).toEqual([]);
  startApiProxyLog('POST', '/v1/messages', 'new-request');
  expect(readApiProxyHistory().requests.map(row => row.id)).toEqual(['new-request']);
  expect(clearApiProxyHistory().requests).toEqual([]);
  expect(clearApiProxyHistory().requests).toEqual([]);
});

it('seeds retained usage before the first clear, counts in-flight completions, and reads the same totals after reopening SQLite', async () => {
  const root = await mkdtemp(join(tmpdir(), 'proxy-key-usage-'));
  const file = join(root, 'manager.sqlite');
  let store = await SqliteStateStore.open(file);
  configureSqliteStateStore(store);
  try {
    const previous = startApiProxyLog('POST', '/v1/responses', 'legacy');
    Object.assign(previous, { apiKeyId: 'key-a', status: 'completed', inputTokens: 100, outputTokens: 20, cachedInputTokens: 10 });
    saveOfficeProxyLog(previous);
    const running = startApiProxyLog('POST', '/v1/responses', 'running');
    running.apiKeyId = 'key-a';
    saveOfficeProxyLog(running);
    const other = startApiProxyLog('POST', '/v1/responses', 'other');
    Object.assign(other, { apiKeyId: 'key-b', status: 'completed', inputTokens: 20 });
    saveOfficeProxyLog(other);
    expect(clearApiProxyHistory().requests).toEqual([]);
    expect(readApiProxyHistory(['key-a']).usageByKey).toEqual({
      'key-a': { requests: 1, input: 100, output: 20, cached: 10, errors: 0, lastUsed: previous.startedAt }
    });
    running.status = 'incomplete';
    running.inputTokens = 6;
    await recordApiProxyKeyUsage(running);
    saveOfficeProxyLog(running);
    expect(readApiProxyHistory().requests).toEqual([]);
    store.close();
    store = await SqliteStateStore.open(file);
    configureSqliteStateStore(store);
    expect(apiKeyUsage(readApiProxyHistory(['key-a']), 'key-a')).toEqual({
      requests: 2, input: 106, output: 20, cached: 10, errors: 1, lastUsed: running.startedAt
    });
    const otherUsage = apiKeyUsage(readApiProxyHistory(['key-b']), 'key-b');
    expect(otherUsage).toMatchObject({ requests: 1, input: 20 });
    expect(otherUsage?.output).toBeUndefined();
  } finally {
    configureSqliteStateStore(undefined);
    store.close();
    await removeTestDirectory(root);
  }
});
