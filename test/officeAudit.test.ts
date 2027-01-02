import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureSqliteStateStore, SqliteStateStore } from "../src/storage/sqliteState";
import { clearOfficeAudit, currentOfficeActor, officeActor, readOfficeAudit, recordOfficeAudit, recordSessionInitiator, releaseMcpSession, withOfficeActor, withSessionInitiator } from "../src/services/officeAudit";
import { removeTestDirectory } from "./testFilesystem";

let root: string, store: SqliteStateStore;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "manager-office-audit-"));
  store = await SqliteStateStore.open(path.join(root, "manager.sqlite")); configureSqliteStateStore(store);
});
afterEach(async () => { configureSqliteStateStore(undefined); store.close(); await removeTestDirectory(root); });
it("keeps the master sign-in identity out of audit and session display metadata", () => {
  const actor = officeActor({ id: "master", username: "manager-private-identifier", displayName: "Administrator" });
  withOfficeActor(actor, () => recordOfficeAudit("rotateMasterUsername", "completed"));
  expect(readOfficeAudit()[0]?.actor).toEqual({ id: "master", name: "Master" });
  expect(JSON.stringify(readOfficeAudit())).not.toContain("private-identifier");
});
it("keeps actors isolated across concurrent asynchronous actions", async () => {
  await Promise.all(["alex", "sam"].map(id => withOfficeActor({ id, name: id, email: `${id}@example.test` }, async () => {
    await Promise.resolve();
    expect(currentOfficeActor()?.id).toBe(id);
    recordOfficeAudit("startCodexCliSession", "completed", undefined, id);
    recordSessionInitiator(id);
  })));
  for (const entry of readOfficeAudit()) expect(entry.actor.id).toBe(entry.sessionId);
  expect(currentOfficeActor()).toBeUndefined();
});
it("preserves the creator while updating who last ran a session across database reopen", async () => {
  recordSessionInitiator("session", { id: "alex", name: "Alex" });
  recordSessionInitiator("session", { id: "sam", name: "Sam" });
  configureSqliteStateStore(undefined); store.close();
  store = await SqliteStateStore.open(path.join(root, "manager.sqlite")); configureSqliteStateStore(store);
  expect(withSessionInitiator({ id: "session", title: "Task", status: "running" })).toMatchObject({ startedBy: { id: "alex" }, lastRunBy: { id: "sam" } });
  expect(withSessionInitiator({ id: "session", title: "Remote task", status: "running", remote: true }).startedBy).toBeUndefined();
});
it("bounds retained audit entries and records explicit storage failures", () => {
  for (let index = 0; index < 505; index++) recordOfficeAudit("action", "completed", { id: "alex", name: "Alex" });
  expect(readOfficeAudit()).toHaveLength(500);
});

it('persists release separately from MCP attribution across a host restart', async () => {
  const session = { id: 'mcp-session', title: 'MCP task', status: 'idle' } as const;
  expect(() => releaseMcpSession(session.id)).toThrow('no longer managed');
  recordSessionInitiator(session.id, { id: 'local-mcp', name: 'Test MCP client' });
  expect(withSessionInitiator(session).mcpReleased).toBeUndefined();
  releaseMcpSession(session.id);
  configureSqliteStateStore(undefined);
  store.close();
  store = await SqliteStateStore.open(path.join(root, 'manager.sqlite'));
  configureSqliteStateStore(store);
  expect(withSessionInitiator(session)).toMatchObject({ mcpReleased: true, startedBy: { id: 'local-mcp' } });
  recordSessionInitiator(session.id, { id: 'master', name: 'Master' });
  expect(withSessionInitiator(session)).toMatchObject({ mcpReleased: true, startedBy: { id: 'local-mcp' }, lastRunBy: { id: 'master' } });
});

it('clears master and team audit entries durably and retains subsequent activity', async () => {
  recordOfficeAudit('master-action', 'completed', { id: 'master', name: 'Master' });
  recordOfficeAudit('team-action', 'completed', { id: 'alex', name: 'Alex' });
  recordSessionInitiator('session', { id: 'alex', name: 'Alex' });
  expect(clearOfficeAudit()).toEqual([]);
  configureSqliteStateStore(undefined); store.close();
  store = await SqliteStateStore.open(path.join(root, 'manager.sqlite')); configureSqliteStateStore(store);
  expect(readOfficeAudit()).toEqual([]);
  expect(withSessionInitiator({ id: 'session', title: 'Task', status: 'completed' }).startedBy?.id).toBe('alex');
  recordOfficeAudit('next-action', 'started', { id: 'alex', name: 'Alex' });
  expect(readOfficeAudit().map(entry => entry.action)).toEqual(['next-action']);
});

it('rolls back log clearing on a storage failure and reports unavailable storage', () => {
  recordOfficeAudit('master-action', 'completed', { id: 'master', name: 'Master' });
  recordOfficeAudit('team-action', 'completed', { id: 'alex', name: 'Alex' });
  const set = store.set.bind(store);
  const failure = vi.spyOn(store, 'set').mockImplementation((namespace, key, value) => {
    if (namespace === 'office-audit') throw new Error('Storage write failed');
    return set(namespace, key, value);
  });
  try { expect(() => clearOfficeAudit()).toThrow('Storage write failed'); }
  finally { failure.mockRestore(); }
  expect(readOfficeAudit()).toHaveLength(2);
  configureSqliteStateStore(undefined);
  expect(() => clearOfficeAudit()).toThrow('Audit storage is unavailable');
});
