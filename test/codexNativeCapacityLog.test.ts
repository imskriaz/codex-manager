import { afterEach, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { readNativeCapacityRetry } from '../src/services/codexNativeCapacityLog';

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
