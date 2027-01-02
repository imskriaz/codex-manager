import type { SqliteStateStore } from './sqliteState';

export type ProviderAccountQuota = { checkedAt: number; limits: Array<{ kind: string; status: string; usedPercent?: number; resetsAt?: number; scope?: string }> };
/** One saved login of a provider other than OpenAI. Its credentials live in the `secrets` namespace, as ChatGPT tokens do. */
export type ProviderAccount = {
  id: string; provider: string; email: string; organization?: string; subscriptionType?: string;
  enabled: boolean; queuePriority: boolean; tags?: string[];
  createdAt: number; updatedAt: number; lastSelectedAt?: number;
  quota?: ProviderAccountQuota; error?: string;
};

const initialized = new WeakSet<SqliteStateStore>();
/**
 * Mirrors the ChatGPT `accounts` table and adds `provider`. It is a separate table because earlier builds, which can
 * share this database, treat every row of `accounts` as a ChatGPT login and delete the rows they do not know.
 */
function schema(store: SqliteStateStore): void {
  if (initialized.has(store)) return;
  store.database.exec(`CREATE TABLE IF NOT EXISTS provider_accounts (
    id TEXT PRIMARY KEY, provider TEXT NOT NULL, position INTEGER NOT NULL, email TEXT NOT NULL, enabled INTEGER NOT NULL,
    queue_priority REAL, updated_at REAL NOT NULL, hourly_remaining REAL, long_remaining REAL, data TEXT NOT NULL
  ); CREATE INDEX IF NOT EXISTS provider_accounts_queue ON provider_accounts(provider, enabled, queue_priority);`);
  store.watchTable('provider_accounts', 'accounts');
  initialized.add(store);
}

const secretKey = (account: Pick<ProviderAccount, 'provider' | 'id'>) => `${account.provider}.account.${account.id}`;
const parse = (row: Record<string, unknown>): ProviderAccount => JSON.parse(String(row['data'])) as ProviderAccount;
const remaining = (account: ProviderAccount, kind: string): number | null => {
  const used = account.quota?.limits.find(limit => limit.kind === kind)?.usedPercent;
  return used === undefined ? null : Math.max(0, 100 - used);
};

export function listProviderAccounts(store: SqliteStateStore, provider: string): ProviderAccount[] {
  schema(store);
  return store.prepare('SELECT data FROM provider_accounts WHERE provider = ? ORDER BY position, id').all(provider).map(parse);
}

export function readProviderAccount(store: SqliteStateStore, provider: string, id: string): ProviderAccount | undefined {
  schema(store);
  const row = store.prepare('SELECT data FROM provider_accounts WHERE provider = ? AND id = ?').get(provider, id);
  return row ? parse(row) : undefined;
}

/** Applies one change to the latest saved row, so two windows never overwrite each other's edit. */
export function updateProviderAccount(store: SqliteStateStore, provider: string, id: string, change: (previous: ProviderAccount | undefined) => ProviderAccount): ProviderAccount {
  schema(store);
  return store.transaction(() => {
    const previous = readProviderAccount(store, provider, id);
    const account = { ...change(previous), id, provider };
    if (previous && JSON.stringify(previous) === JSON.stringify(account)) return previous;
    const position = store.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM provider_accounts').get()?.['next'];
    store.prepare(`INSERT INTO provider_accounts(id,provider,position,email,enabled,queue_priority,updated_at,hourly_remaining,long_remaining,data)
      VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET email=excluded.email,enabled=excluded.enabled,queue_priority=excluded.queue_priority,
      updated_at=excluded.updated_at,hourly_remaining=excluded.hourly_remaining,long_remaining=excluded.long_remaining,data=excluded.data`)
      .run(id, provider, Number(position ?? 0), account.email, account.enabled ? 1 : 0, account.queuePriority ? 1 : null, account.updatedAt,
        remaining(account, 'five_hour'), remaining(account, 'seven_day'), JSON.stringify(account));
    return account;
  });
}

export function readProviderAccountSecret(store: SqliteStateStore, account: Pick<ProviderAccount, 'provider' | 'id'>): string | undefined {
  return store.get<string | null>('secrets', secretKey(account)) ?? undefined;
}
export function saveProviderAccountSecret(store: SqliteStateStore, account: Pick<ProviderAccount, 'provider' | 'id'>, secret: string): void {
  store.set('secrets', secretKey(account), secret);
}
export function deleteProviderAccount(store: SqliteStateStore, account: Pick<ProviderAccount, 'provider' | 'id'>): void {
  schema(store);
  store.transaction(() => {
    store.set('secrets', secretKey(account), undefined);
    store.prepare('DELETE FROM provider_accounts WHERE provider = ? AND id = ?').run(account.provider, account.id);
  });
}
