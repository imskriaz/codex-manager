import { afterEach, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { readNativeCapacityRetry, readNativeResponseRetry } from '../src/services/codexNativeCapacityLog';

let home: string | undefined;
afterEach(async () => { if (home) await rm(home, { recursive: true, force: true }); home = undefined; });

it('finds capacity retries only for the observed native turn and advances its cursor', async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'codex-capacity-log-'));
  const database = new DatabaseSync(path.join(home, 'logs_2.sqlite'));
  database.exec('CREATE TABLE logs (id INTEGER PRIMARY KEY, target TEXT, feedback_log_body TEXT)');
  const insert = database.prepare('INSERT INTO logs (target, feedback_log_body) VALUES (?, ?)');
  insert.run('codex_core::responses_retry', 'thread_id=other turn_id=turn-1 sampling_error=Selected model is at capacity.');
  insert.run('codex_core::responses_retry', 'thread_id=session-1 turn_id=turn-1 sampling_error=Selected model is at capacity.');
  database.close();
  const first = await readNativeCapacityRetry(home, 'session-1', 'turn-1', 0);
  expect(first.retrying).toBe(true);
  const second = await readNativeCapacityRetry(home, 'session-1', 'turn-1', first.cursor);
  expect(second.retrying).toBe(false);
});

it('shows the scheduled native retry until the same turn reports new activity', async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'codex-response-retry-'));
  const database = new DatabaseSync(path.join(home, 'logs_2.sqlite'));
  database.exec('CREATE TABLE logs (ts INTEGER, ts_nanos INTEGER, target TEXT, thread_id TEXT, feedback_log_body TEXT)');
  const insert = database.prepare('INSERT INTO logs VALUES (?, ?, ?, ?, ?)');
  insert.run(100, 500_000_000, 'codex_core::responses_retry', 'session-1',
    'stream disconnected - retrying sampling request (1/5 in 337.9829826s)... turn_id=turn-1 sampling_error=Selected model is at capacity.');
  database.close();

  await expect(readNativeResponseRetry(home, 'session-1', 'turn-1', 90_000, 100_700))
    .resolves.toEqual({ attempt: 1, maxAttempts: 5, retryAt: 438_483, capacity: true });
  await expect(readNativeResponseRetry(home, 'session-1', 'turn-1', 90_000, 102_000)).resolves.toBeUndefined();
  await expect(readNativeResponseRetry(home, 'session-1', 'turn-2', 90_000, 100_700)).resolves.toBeUndefined();
  await expect(readNativeResponseRetry(home, 'session-2', 'turn-1', 90_000, 100_700)).resolves.toBeUndefined();
});
