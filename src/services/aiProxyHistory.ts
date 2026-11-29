import { addApiKeyUsage, type ApiKeyUsage, type ApiProxyRequestLog, type ApiProxySnapshot } from '../domain/dashboard/apiProxy';
import { getSqliteStateStore, type SqliteStateStore } from '../storage/sqliteState';

// Keep metadata only, bounded to this host process. Never store credentials or request/response bodies.
const requests: ApiProxyRequestLog[] = [];
const usageNamespace = 'dashboard-proxy-key-usage';
const historyNamespace = 'office-proxy-logs';
let generation = 0;
const generations = new WeakMap<ApiProxyRequestLog,number>();

function addUsage(store: SqliteStateStore, entry: ApiProxyRequestLog): void {
  if (!entry.apiKeyId || entry.status === 'running') return;
  store.set(usageNamespace, entry.apiKeyId, addApiKeyUsage(store.get<ApiKeyUsage>(usageNamespace, entry.apiKeyId), entry));
}

function migrateUsage(store: SqliteStateStore): void {
  if (store.get<boolean>('migrations', usageNamespace)) return;
  store.transaction(() => {
    if (store.get<boolean>('migrations', usageNamespace)) return;
    // Seed the same retained history the old Keys table could display.
    for (const entry of store.recent<ApiProxyRequestLog>(historyNamespace, 100)) addUsage(store, entry);
    store.set('migrations', usageNamespace, true);
  });
}

export async function recordApiProxyKeyUsage(entry: ApiProxyRequestLog): Promise<void> {
  const store = getSqliteStateStore();
  if (!store || !entry.apiKeyId || entry.status === 'running') return;
  await store.writeTransaction(() => {
    migrateUsage(store);
    addUsage(store, entry);
  });
}

export function startApiProxyLog(method: string, path: string, id: string): ApiProxyRequestLog {
  const entry: ApiProxyRequestLog = { id, startedAt: Date.now(), method: method === 'GET' || method === 'POST' ? method : 'OTHER', path: ['/v1/models', '/v1/chat/completions', '/v1/responses', '/v1/messages', '/v1/messages/count_tokens'].includes(path) ? path : path.startsWith('/v1/models/') ? '/v1/models/:id' : '/v1/unknown', status: 'running' };
  requests.unshift(entry);
  generations.set(entry,generation);
  requests.length = Math.min(requests.length, 100);
  return entry;
}

export function readApiProxyHistory(keyIds?: readonly string[]): ApiProxySnapshot {
  const store = getSqliteStateStore();
  const stored = store?.recent<ApiProxyRequestLog>(historyNamespace, 100) ?? [];
  const current = new Set(requests.map(entry=>entry.id));
  const snapshot: ApiProxySnapshot = { capturedAt: Date.now(), requests: [...requests,...stored.reverse().filter(entry=>!current.has(entry.id))].slice(0,100).map(entry=>({...entry})) };
  if (store && keyIds) {
    migrateUsage(store);
    snapshot.usageByKey = Object.fromEntries(keyIds.flatMap(id => {
      const usage = store.get<ApiKeyUsage>(usageNamespace, id);
      return usage ? [[id, usage] as const] : [];
    }));
  }
  return snapshot;
}

export function saveOfficeProxyLog(entry: ApiProxyRequestLog): void {
  const store = getSqliteStateStore();
  if (!store || generations.has(entry) && generations.get(entry)!==generation) return;
  store.set(historyNamespace, `${String(entry.startedAt).padStart(16,'0')}:${entry.id}`, entry);
  store.deleteBefore(historyNamespace, String(Date.now()-30*86_400_000).padStart(16,'0'));
}

export function clearApiProxyHistory(): ApiProxySnapshot {
  const store = getSqliteStateStore();
  if (store) {
    migrateUsage(store);
    store.transaction(() => {
      for (const key of store.keys(historyNamespace)) store.set(historyNamespace, key, undefined);
    });
  }
  generation++;
  requests.length = 0;
  return readApiProxyHistory();
}
