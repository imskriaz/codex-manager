import * as path from 'path';
import { isCodexCapacityInterruption } from '../domain/codexSessionState';

type LogDatabase = {
  prepare(sql: string): { get(...values: unknown[]): Record<string, unknown> | undefined; all(...values: unknown[]): Record<string, unknown>[] };
  close(): void;
};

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
