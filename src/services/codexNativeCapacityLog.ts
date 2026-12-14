import * as path from 'path';
import { isCodexCapacityInterruption } from '../domain/codexSessionState';
import type { DashboardCliSessionSummary } from '../domain/dashboard/types';

type LogDatabase = {
  prepare(sql: string): { get(...values: unknown[]): Record<string, unknown> | undefined; all(...values: unknown[]): Record<string, unknown>[] };
  close(): void;
};

export async function readNativeResponseRetry(home: string, sessionId: string, turnId: string, startedAt: number, activityAt: number): Promise<DashboardCliSessionSummary['responseRetry']> {
  const moduleName = 'node:sqlite';
  const sqlite = await import(moduleName) as { DatabaseSync: new (file: string, options: { readOnly: boolean }) => LogDatabase };
  const database = new sqlite.DatabaseSync(path.join(home, 'logs_2.sqlite'), { readOnly: true });
  try {
    const rows = database.prepare(`SELECT ts, ts_nanos, feedback_log_body AS body FROM logs
      WHERE thread_id = ? AND ts >= ? AND target = 'codex_core::responses_retry'
      ORDER BY ts DESC, ts_nanos DESC LIMIT 8`).all(sessionId, Math.floor(startedAt / 1000));
    for (const row of rows) {
      const body = typeof row['body'] === 'string' ? row['body'] : '';
      if (!body.includes(`turn_id=${turnId}`)) continue;
      const match = /retrying sampling request \((\d+)\/(\d+) in ([\d.]+)(ms|s)\)/.exec(body);
      if (!match) return undefined;
      const at = Number(row['ts']) * 1000 + Number(row['ts_nanos']) / 1e6;
      const delay = Number(match[3]) * (match[4] === 's' ? 1000 : 1);
      const attempt = Number(match[1]), maxAttempts = Number(match[2]);
      if (!Number.isFinite(at) || at < startedAt || activityAt > at + 1000 ||
        !Number.isFinite(delay) || !Number.isSafeInteger(attempt) || !Number.isSafeInteger(maxAttempts) ||
        attempt < 1 || attempt > maxAttempts) return undefined;
      return { attempt, maxAttempts, retryAt: Math.ceil(at + delay), capacity: isCodexCapacityInterruption(body) };
    }
    return undefined;
  } finally {
    database.close();
  }
}

/** Read only recent native retry diagnostics. Codex does not write these retries to its session transcript. */
export async function readNativeCapacityRetry(home: string, sessionId: string, turnId: string, afterId: number): Promise<{ cursor: number; retrying: boolean }> {
  const moduleName = 'node:sqlite';
  const sqlite = await import(moduleName) as { DatabaseSync: new (file: string, options: { readOnly: boolean }) => LogDatabase };
  let database: LogDatabase | undefined;
  try {
    database = new sqlite.DatabaseSync(path.join(home, 'logs_2.sqlite'), { readOnly: true });
    const latest = Number(database.prepare('SELECT MAX(id) AS id FROM logs').get()?.['id'] ?? 0);
    const cursor = afterId || Math.max(0, latest - 25_000);
    const rows = database.prepare("SELECT id, feedback_log_body AS body FROM logs WHERE id > ? AND id <= ? AND target = 'codex_core::responses_retry' ORDER BY id LIMIT 200").all(cursor, latest);
    const retrying = rows.some(row => {
      const body = typeof row['body'] === 'string' ? row['body'] : '';
      return body.includes(`thread_id=${sessionId}`) && body.includes(`turn_id=${turnId}`) && isCodexCapacityInterruption(body);
    });
    return { cursor: rows.length === 200 ? Number(rows[rows.length - 1]?.['id'] ?? cursor) : latest, retrying };
  } finally {
    database?.close();
  }
}
