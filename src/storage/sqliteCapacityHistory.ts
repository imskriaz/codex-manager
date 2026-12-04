import type { DashboardCapacityAccountHistory } from '../domain/dashboard/types';
import type { SqliteStateStore } from './sqliteState';

const initialized = new WeakSet<SqliteStateStore>();
const stackSize = 12;
const day = 86_400_000;

function initialize(store: SqliteStateStore): void {
  if (initialized.has(store)) return;
  store.database.exec(`
    CREATE TABLE IF NOT EXISTS capacity_history (
      account_id TEXT NOT NULL, event_id TEXT PRIMARY KEY NOT NULL, at INTEGER NOT NULL,
      message TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS capacity_history_by_account ON capacity_history(account_id,at DESC);
    CREATE INDEX IF NOT EXISTS capacity_history_by_time ON capacity_history(at);
  `);
  store.watchTable('capacity_history', 'state');
  initialized.add(store);
}

export function recordCapacityFailure(store: SqliteStateStore, accountId: string, eventId: string, at: number, message: string): void {
  initialize(store);
  store.prepare('INSERT INTO capacity_history(account_id,event_id,at,message) VALUES(?,?,?,?) ON CONFLICT(event_id) DO NOTHING')
    .run(accountId, eventId, at, message);
}

export function pruneCapacityHistory(store: SqliteStateStore, days: number, now = Date.now()): void {
  initialize(store);
  store.prepare('DELETE FROM capacity_history WHERE at<?').run(now - days * day);
}

export function readCapacityHistory(store: SqliteStateStore, accountIds: readonly string[], days: number, now = Date.now()): DashboardCapacityAccountHistory[] {
  if (!accountIds.length) return [];
  initialize(store);
  const rows = store.prepare(`
    WITH ranked AS (
      SELECT account_id,event_id,at,message,COUNT(*) OVER (PARTITION BY account_id) AS total,
        SUM(message='Server overloaded') OVER (PARTITION BY account_id) AS overloaded,
        ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY at DESC,event_id DESC) AS position
      FROM capacity_history
      WHERE at>=? AND at<=? AND account_id IN (SELECT value FROM json_each(?))
    )
    SELECT account_id,at,message,total,overloaded FROM ranked WHERE position<=? ORDER BY account_id,position
  `).all(now - days * day, now, JSON.stringify(accountIds), stackSize);
  const accounts = new Map<string, DashboardCapacityAccountHistory>();
  for (const row of rows) {
    const accountId = String(row['account_id']);
    const history = accounts.get(accountId) ?? { accountId, count: Number(row['total']), overloaded: Number(row['overloaded']), errors: [] };
    history.errors.push({ at: Number(row['at']), message: String(row['message']) });
    accounts.set(accountId, history);
  }
  return [...accounts.values()];
}
