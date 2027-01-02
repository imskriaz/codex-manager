import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { getSqliteStateStore } from "../storage/sqliteState";
import type { DashboardCliSessionSummary } from "../domain/dashboard/types";

export type OfficeActor = { mcp?: boolean; id: string; name: string; email?: string };
export type OfficeAuditEntry = { id: string; at: number; actor: OfficeActor; action: string; status: string; sessionId?: string };
const context = new AsyncLocalStorage<OfficeActor>();
export const localMasterActor: OfficeActor = { id: "master", name: "Master" };
export function officeActor(user: { id: string; username: string; displayName: string }): OfficeActor {
  return user.id === "master" ? localMasterActor : { id: user.id, name: user.displayName || user.username, ...(user.username.includes("@") ? { email: user.username } : {}) };
}
export function currentOfficeActor(): OfficeActor | undefined { return context.getStore(); }
export function withOfficeActor<T>(actor: OfficeActor, work: () => T): T { return context.run(actor, work); }

function appendOfficeAudit(store: NonNullable<ReturnType<typeof getSqliteStateStore>>, action: string, status: string, actor: OfficeActor, sessionId?: string): void {
  const namespace = actor.id === 'master' ? 'master-office-audit' : 'office-audit';
  const entries = store.get<OfficeAuditEntry[]>(namespace, "entries") ?? [];
  store.set(namespace, "entries", [{ id: randomUUID(), at: Date.now(), actor, action, status, ...(sessionId ? { sessionId } : {}) }, ...entries].slice(0, 500));
}

export function recordOfficeAudit(action: string, status: string, actor = currentOfficeActor(), sessionId?: string): boolean {
  if (!actor) return true;
  const store = getSqliteStateStore();
  if (!store) return true;
  try {
    store.transaction(() => appendOfficeAudit(store, action, status, actor, sessionId));
    return true;
  } catch (error) { console.warn("[codexManager] user audit could not be saved", error); return false; }
}

export async function recordDashboardOfficeAudit(action: string, status: string, actor: OfficeActor, sessionId?: string): Promise<boolean> {
  const store = getSqliteStateStore();
  if (!store) return true;
  try {
    await store.writeTransaction(() => appendOfficeAudit(store, action, status, actor, sessionId), 50);
    return true;
  } catch (error) { console.warn("[codexManager] user audit could not be saved", error); return false; }
}
export function readOfficeAudit(): OfficeAuditEntry[] {
  const store = getSqliteStateStore();
  if (!store) throw new Error("Audit storage is unavailable. Retry when the host is ready.");
  return [...(store.get<OfficeAuditEntry[]>('master-office-audit', 'entries') ?? []), ...(store.get<OfficeAuditEntry[]>("office-audit", "entries") ?? [])].sort((a,b) => b.at-a.at).slice(0,500);
}
export function clearOfficeAudit(): OfficeAuditEntry[] {
  const store = getSqliteStateStore();
  if (!store) throw new Error("Audit storage is unavailable. Retry when the host is ready.");
  store.transaction(() => {
    store.set('master-office-audit', 'entries', []);
    store.set('office-audit', 'entries', []);
  });
  return readOfficeAudit();
}
export function recordSessionInitiator(sessionId: string, actor = currentOfficeActor()): void {
  const store = getSqliteStateStore();
  if (!actor || !store) return;
  store.transaction(() => {
    const namespace = actor.id === 'master' ? 'master-session-actors' : 'office-session-actors';
    const previous = store.get<{ startedBy: OfficeActor }>(namespace, sessionId);
    const releasedCreator = !previous && store.get<boolean>('released-mcp-sessions', sessionId)
      ? readSessionInitiator(sessionId)?.startedBy : undefined;
    store.set(namespace, sessionId, { startedBy: previous?.startedBy ?? releasedCreator ?? actor, lastRunBy: actor });
  });
}
export function readSessionInitiator(sessionId: string) {
  const store = getSqliteStateStore();
  let actor: { startedBy: OfficeActor; lastRunBy: OfficeActor } | undefined;
  try { actor = store?.get('master-session-actors', sessionId); } catch { /* Read available attribution from the other namespace. */ }
  try { actor ??= store?.get("office-session-actors", sessionId); } catch { /* Optional attribution must not block master conversations. */ }
  return actor;
}
export function releaseMcpSession(sessionId: string): void {
  const store = getSqliteStateStore();
  if (!store) throw new Error('Session storage is unavailable. Try again when the host is ready.');
  store.transaction(() => {
    const owner = readSessionInitiator(sessionId)?.startedBy;
    if (owner?.id !== 'local-mcp' && owner?.mcp !== true)
      throw new Error('This session is no longer managed by an MCP client.');
    store.set('released-mcp-sessions', sessionId, true);
  });
}

export function withSessionInitiator(session: DashboardCliSessionSummary): DashboardCliSessionSummary {
  if (session.remote || session.deviceId) return session;
  const actor = readSessionInitiator(session.id);
  if (!actor) return session;
  let mcpReleased: boolean | undefined;
  if (actor.startedBy.id === 'local-mcp' || actor.startedBy.mcp === true) {
    try { mcpReleased = getSqliteStateStore()?.get<boolean>('released-mcp-sessions', session.id); }
    catch { /* Leave the composer locked when the release cannot be read. */ }
  }
  return { ...session, startedBy: actor.startedBy, lastRunBy: actor.lastRunBy, mcpReleased };
}
