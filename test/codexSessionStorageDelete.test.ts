import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, realpath, mkdir, writeFile, stat, unlink, symlink } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { SqliteStateStore, configureSqliteStateStore } from '../src/storage/sqliteState';
import { deleteCodexSessionFromStorage, retryDeletedSessionFileCleanup } from '../src/services/codexSessionStorageDelete';
import { removeTestDirectory } from './testFilesystem';
let folder: string, home: string, db: DatabaseSync, store: SqliteStateStore, file: string;
const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
beforeEach(async () => {
  folder = await realpath(await mkdtemp(path.join(tmpdir(), 'codex-direct-delete-')));
  home = path.join(folder, 'current');
  await mkdir(path.join(home, 'archived_sessions'), { recursive: true });
  file = path.join(home, 'archived_sessions', `rollout-${id}.jsonl`);
  await writeFile(file, 'saved transcript');
  db = new DatabaseSync(path.join(home, 'state_1.sqlite'));
  db.exec('PRAGMA foreign_keys=ON; CREATE TABLE threads(id TEXT PRIMARY KEY, rollout_path TEXT, archived INTEGER); CREATE TABLE thread_attachments(thread_id TEXT REFERENCES threads(id) ON DELETE CASCADE); CREATE TABLE thread_spawn_edges(parent_thread_id TEXT,child_thread_id TEXT,status TEXT); CREATE TABLE thread_read_receipts(thread_id TEXT); CREATE TABLE session_model_ids(session_id TEXT);');
  db.prepare('INSERT INTO threads VALUES(?,?,1)').run(id, file);
  db.prepare('INSERT INTO thread_attachments VALUES(?)').run(id);
  db.prepare('INSERT INTO thread_read_receipts VALUES(?)').run(id);
  db.prepare('INSERT INTO session_model_ids VALUES(?)').run(id);
  const goals = new DatabaseSync(path.join(home, 'goals_1.sqlite')); goals.exec('CREATE TABLE thread_goals(thread_id TEXT PRIMARY KEY, objective TEXT)'); goals.prepare('INSERT INTO thread_goals VALUES(?,?)').run(id, 'Finish task'); goals.close();
  store = await SqliteStateStore.open(path.join(home, 'manager.sqlite')); configureSqliteStateStore(store);
});
afterEach(async () => { vi.restoreAllMocks(); configureSqliteStateStore(undefined); store?.close(); db?.close(); await removeTestDirectory(folder); });
it('deletes the native row and dependent data, removes its transcript, and tolerates retry', async () => {
  expect(await deleteCodexSessionFromStorage(home, id, true)).toBe(true);
  for (const name of ['threads', 'thread_attachments', 'thread_read_receipts', 'session_model_ids']) expect(db.prepare(`SELECT * FROM ${name}`).all()).toEqual([]);
  await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await deleteCodexSessionFromStorage(home, id, true)).toBe(false);
  expect(store.keys('session-file-cleanup')).toEqual([]);
  const goals = new DatabaseSync(path.join(home, 'goals_1.sqlite')); expect(goals.prepare('SELECT * FROM thread_goals').all()).toEqual([]); goals.close();
});
it.each(['moved', 'missing'])('deletes a stale database entry from a previous home with a %s transcript', async scenario => {
  db.prepare('UPDATE threads SET rollout_path=?').run(path.join(folder, 'old-profile', 'archived_sessions', path.basename(file)));
  if (scenario === 'missing') await unlink(file);
  expect(await deleteCodexSessionFromStorage(home, id, true)).toBe(true);
  expect(db.prepare('SELECT id FROM threads WHERE id=?').get(id)).toBeUndefined();
  await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(store.keys('session-file-cleanup')).toEqual([]);
});
it('accepts a home-relative transcript path', async () => {
  db.prepare('UPDATE threads SET rollout_path=?').run(path.relative(home, file));
  expect(await deleteCodexSessionFromStorage(home, id, true)).toBe(true);
  await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
});
it('deletes an idle unarchived conversation when archive-only cleanup was not requested', async () => {
  db.prepare('UPDATE threads SET archived=0').run();
  expect(await deleteCodexSessionFromStorage(home, id, false)).toBe(true);
  expect(db.prepare('SELECT id FROM threads WHERE id=?').get(id)).toBeUndefined();
  await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
});
it.skipIf(process.platform !== 'win32')('normalizes Windows namespace paths before checking transcript containment', async () => {
  db.prepare('UPDATE threads SET rollout_path=?').run(path.toNamespacedPath(file));
  expect(await deleteCodexSessionFromStorage(home, id, true)).toBe(true);
  await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
});
it('keeps both database and files when a transcript still exists in another home', async () => {
  const previous = path.join(folder, 'old-profile', 'archived_sessions');
  await mkdir(previous, { recursive: true });
  const outside = path.join(previous, path.basename(file)); await writeFile(outside, 'other home transcript');
  db.prepare('UPDATE threads SET rollout_path=?').run(outside);
  await expect(deleteCodexSessionFromStorage(home, id, true)).rejects.toThrow('outside current session storage');
  expect(db.prepare('SELECT id FROM threads WHERE id=?').get(id)).toBeDefined();
  expect((await stat(file)).size).toBeGreaterThan(0);
  expect((await stat(outside)).size).toBeGreaterThan(0);
});
it('keeps a migrated transcript when its destination directory is linked', async () => {
  const linked = path.join(home, 'archived_sessions', 'linked');
  await symlink(path.dirname(file), linked, process.platform === 'win32' ? 'junction' : 'dir');
  db.prepare('UPDATE threads SET rollout_path=?').run(path.join(folder, 'old-profile', 'archived_sessions', 'linked', path.basename(file)));
  await expect(deleteCodexSessionFromStorage(home, id, true)).rejects.toThrow('directory changed');
  expect(db.prepare('SELECT id FROM threads WHERE id=?').get(id)).toBeDefined();
  expect((await stat(file)).size).toBeGreaterThan(0);
});
it.each(['active', 'child', 'outside', 'storage-full', 'busy'])('keeps conversation data on %s', async scenario => {
  if (scenario === 'active') db.prepare('UPDATE threads SET archived=0').run();
  if (scenario === 'child') { const child = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'; db.prepare('INSERT INTO threads VALUES(?,?,1)').run(child, file); db.prepare('INSERT INTO thread_spawn_edges VALUES(?,?,?)').run(id, child, 'completed'); }
  if (scenario === 'outside') db.prepare('UPDATE threads SET rollout_path=?').run(path.join(home, `rollout-${id}.jsonl`));
  if (scenario === 'storage-full') vi.spyOn(store, 'set').mockImplementation(() => { throw new Error('Storage full'); });
  if (scenario === 'busy') db.exec('BEGIN IMMEDIATE');
  try { await expect(deleteCodexSessionFromStorage(home, id, true)).rejects.toThrow(); }
  finally { if (scenario === 'busy') db.exec('ROLLBACK'); }
  expect(db.prepare('SELECT id FROM threads WHERE id=?').get(id)).toBeDefined();
  expect((await stat(file)).size).toBeGreaterThan(0);
});
it('retains a durable cleanup record when bookkeeping fails after deletion, then finishes after restart', async () => {
  const original = store.set.bind(store);
  vi.spyOn(store, 'set').mockImplementation((namespace, key, value) => { if (namespace === 'deleted-codex-sessions') throw new Error('Storage full'); original(namespace, key, value); });
  await expect(deleteCodexSessionFromStorage(home, id, true)).rejects.toThrow('Storage full');
  expect(db.prepare('SELECT id FROM threads WHERE id=?').get(id)).toBeUndefined();
  expect(store.keys('session-file-cleanup')).toHaveLength(1);
  vi.restoreAllMocks(); store.close(); store = await SqliteStateStore.open(path.join(home, 'manager.sqlite')); configureSqliteStateStore(store);
  expect(await deleteCodexSessionFromStorage(home, id, true)).toBe(true);
  await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
  expect(store.keys('session-file-cleanup')).toEqual([]);
});
it('does not delete a replaced transcript during a cleanup retry', async () => {
  const original = store.set.bind(store);
  vi.spyOn(store, 'set').mockImplementation((namespace, key, value) => { if (namespace === 'deleted-codex-sessions') throw new Error('Storage full'); original(namespace, key, value); });
  await expect(deleteCodexSessionFromStorage(home, id, true)).rejects.toThrow();
  vi.restoreAllMocks(); await writeFile(file, 'new writer data must be kept');
  await expect(deleteCodexSessionFromStorage(home, id, true)).rejects.toThrow('transcript changed');
  expect((await stat(file)).size).toBe(28);
});

it('automatically finishes committed file cleanup but never replays a rolled-back deletion', async () => {
  db.exec('BEGIN IMMEDIATE');
  await expect(deleteCodexSessionFromStorage(home, id, true)).rejects.toThrow();
  db.exec('ROLLBACK');
  expect(store.keys('session-file-cleanup')).toHaveLength(1);
  await retryDeletedSessionFileCleanup(home, new AbortController().signal);
  expect(db.prepare('SELECT id FROM threads WHERE id=?').get(id)).toBeDefined();
  expect((await stat(file)).size).toBeGreaterThan(0);
  const original = store.set.bind(store);
  vi.spyOn(store, 'set').mockImplementation((namespace, key, value) => { if (namespace === 'deleted-codex-sessions') throw new Error('Storage full'); original(namespace, key, value); });
  await expect(deleteCodexSessionFromStorage(home, id, true)).rejects.toThrow('Storage full');
  vi.restoreAllMocks();
  await retryDeletedSessionFileCleanup(home, new AbortController().signal);
  expect(store.keys('session-file-cleanup')).toEqual([]);
  await expect(stat(file)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('removes shell snapshots only for confirmed deleted sessions', async () => {
  const folder = path.join(home, 'shell_snapshots'); await mkdir(folder);
  const deleted = path.join(folder, `${id}.ps1`), active = path.join(folder, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb.sh');
  await writeFile(deleted, 'deleted session'); await writeFile(active, 'active session');
  await retryDeletedSessionFileCleanup(home, new AbortController().signal);
  expect((await stat(deleted)).size).toBeGreaterThan(0);
  await deleteCodexSessionFromStorage(home, id, true);
  await retryDeletedSessionFileCleanup(home, new AbortController().signal);
  await expect(stat(deleted)).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await stat(active)).size).toBeGreaterThan(0);
});
