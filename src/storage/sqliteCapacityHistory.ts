import type { CapacitySeries, DashboardCapacityAccountHistory } from '../domain/dashboard/types';
import { CAPACITY_INTERVAL_MS } from '../domain/dashboard/capacityTimeline';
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
  store.transaction(() => {
    if (at <= (store.get<number>('capacity-history', 'cleared-at') ?? 0)) return;
    store.prepare('INSERT INTO capacity_history(account_id,event_id,at,message) VALUES(?,?,?,?) ON CONFLICT(event_id) DO NOTHING')
      .run(accountId, eventId, at, message);
  });
}

export async function clearCapacityHistory(store: SqliteStateStore): Promise<void> {
  initialize(store);
  await store.writeTransaction(() => {
    const cutoff = Math.max(Date.now(), store.get<number>('capacity-history', 'cleared-at') ?? 0);
    store.set('capacity-history', 'cleared-at', cutoff);
    store.prepare('DELETE FROM capacity_history').run();
  });
}

export function pruneCapacityHistory(store: SqliteStateStore, days: number, now = Date.now()): void {
  initialize(store);
  store.prepare('DELETE FROM capacity_history WHERE at<?').run(now - days * day);
}

export function readCapacityHistory(store: SqliteStateStore, accountIds: readonly string[], days: number, now = Date.now(), currentAccountId?: string): DashboardCapacityAccountHistory[] {
  if (!accountIds.length) return [];
  initialize(store);
  const rows = store.prepare(`
    WITH events AS (
      SELECT account_id,event_id,at,message,CAST(at / 86400000 AS INTEGER) AS utc_day
      FROM capacity_history
      WHERE at>=? AND at<=? AND account_id IN (SELECT value FROM json_each(?))
    ), ranked AS (
      SELECT account_id,at,message,COUNT(*) OVER (PARTITION BY account_id) AS total,
        SUM(message='Server overloaded') OVER (PARTITION BY account_id) AS overloaded,
        ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY at DESC,event_id DESC) AS position
      FROM events
    )
    SELECT account_id,at,message,total,overloaded,position,NULL AS utc_day FROM ranked WHERE position<=?
    UNION ALL
    SELECT account_id,NULL,NULL,COUNT(*),SUM(message='Server overloaded'),NULL,utc_day FROM events GROUP BY account_id,utc_day
    ORDER BY account_id,utc_day,position
  `).all(now - days * day, now, JSON.stringify(accountIds), stackSize);
  const accounts = new Map<string, DashboardCapacityAccountHistory>();
  const fromDay = Math.floor((now - days * day) / day);
  const toDay = Math.floor(now / day);
  for (const row of rows) {
    const accountId = String(row['account_id']);
    if (row['utc_day'] !== null) {
      accounts.get(accountId)?.timeline?.days.push({ day: Number(row['utc_day']), count: Number(row['total']), overloaded: Number(row['overloaded']) });
      continue;
    }
    const history = accounts.get(accountId) ?? {
      accountId, count: Number(row['total']), overloaded: Number(row['overloaded']),
      errors: [], timeline: { fromDay, toDay, days: [] }
    };
    history.errors.push({ at: Number(row['at']), message: String(row['message']) });
    accounts.set(accountId, history);
  }
  const current = currentAccountId ? accounts.get(currentAccountId) : undefined;
  if (current) {
    const readSeries = (size: number, slots: number): CapacitySeries => {
      const to = Math.floor(now / size);
      const from = to - slots + 1;
      const rows = store.prepare(`
        SELECT CAST(at / ? AS INTEGER) AS slot, COUNT(*) AS total, SUM(message='Server overloaded') AS overloaded
        FROM capacity_history WHERE account_id=? AND at>=? AND at<=?
        GROUP BY slot ORDER BY slot
      `).all(size, current.accountId, Math.max(from * size, now - days * day), now);
      return { from, to, buckets: rows.map(row => ({ slot: Number(row['slot']), count: Number(row['total']), overloaded: Number(row['overloaded']) })) };
    };
    current.recent = { minute: readSeries(CAPACITY_INTERVAL_MS.minute, 60), hour: readSeries(CAPACITY_INTERVAL_MS.hour, 48) };
  }
  return [...accounts.values()];
}
