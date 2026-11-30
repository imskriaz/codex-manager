import * as path from "path";
import type * as vscode from "vscode";
import type { DashboardCliProject, DashboardCliSessionSummary } from "../domain/dashboard/types";
import { getSqliteStateStore, isSqliteBusy, type SqliteStateStore } from "../storage/sqliteState";
import { recordPersistentEvent } from "../utils/persistentLog";

const SESSION_PROJECT_BINDINGS_KEY = "codexManager.cliSessionProjectBindings.v1";
const MAX_BINDINGS = 500;
const writeCooldown = new WeakMap<SqliteStateStore, number>();

type SessionProjectBinding = { projectPath: string; updatedAt: number };

export async function stabilizeSessionProjectPaths(
  context: vscode.ExtensionContext,
  sessions: DashboardCliSessionSummary[],
  projects: DashboardCliProject[] = []
): Promise<DashboardCliSessionSummary[]> {
  const store = getSqliteStateStore();
  if (store) {
    const read = () => stabilizeSessionProjectPathsInternal(store.get("global", SESSION_PROJECT_BINDINGS_KEY), sessions, projects);
    const result = read();
    if (!result.bindings || Date.now() < (writeCooldown.get(store) ?? 0)) return result.sessions;
    try {
      return await store.writeTransaction(() => {
        const latest = read();
        if (latest.bindings) store.set("global", SESSION_PROJECT_BINDINGS_KEY, latest.bindings);
        return latest.sessions;
      }, 400);
    } catch (error) {
      if (!isSqliteBusy(error)) throw error;
      writeCooldown.set(store, Date.now() + 5_000);
      recordPersistentEvent('debug', 'session-list', 'Project path cache write deferred while storage is busy');
      return read().sessions;
    }
  }
  const result = stabilizeSessionProjectPathsInternal(context.globalState.get(SESSION_PROJECT_BINDINGS_KEY), sessions, projects);
  if (result.bindings) await context.globalState.update(SESSION_PROJECT_BINDINGS_KEY, result.bindings);
  return result.sessions;
}

function stabilizeSessionProjectPathsInternal(stored: unknown, sessions: DashboardCliSessionSummary[], projects: DashboardCliProject[]): { sessions: DashboardCliSessionSummary[]; bindings?: Record<string, SessionProjectBinding> } {
  const bindings: Record<string, SessionProjectBinding> = Object.create(null) as Record<string, SessionProjectBinding>;
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    for (const [id, value] of Object.entries(stored)) {
      if (!value || typeof value !== "object") continue;
      const binding = value as Partial<SessionProjectBinding>;
      if (typeof binding.projectPath === "string" && binding.projectPath.trim() && binding.projectPath.length <= 4096 &&
        typeof binding.updatedAt === "number" && Number.isFinite(binding.updatedAt))
        bindings[id] = { projectPath: binding.projectPath, updatedAt: binding.updatedAt };
    }
  }
  const projectByPath = new Map(projects.map((project) => [canonicalProjectPath(project.path), project.path]));
  let changed = false;
  const stabilized = sessions.map((session) => {
    const current = session.projectPath?.trim();
    const previous = bindings[session.id]?.projectPath;
    const currentCanonical = current ? canonicalProjectPath(current) : "";
    const previousCanonical = previous ? canonicalProjectPath(previous) : "";
    const projectPath = (currentCanonical && projectByPath.get(currentCanonical))
      || (!current && previousCanonical && projectByPath.get(previousCanonical))
      || current
      || previous;
    if (projectPath && bindings[session.id]?.projectPath !== projectPath) {
      bindings[session.id] = { projectPath, updatedAt: Date.now() };
      changed = true;
    }
    return projectPath && projectPath !== session.projectPath ? { ...session, projectPath } : session;
  });
  const entries = Object.entries(bindings).sort((left, right) => right[1].updatedAt - left[1].updatedAt);
  if (entries.length > MAX_BINDINGS) {
    for (const [sessionId] of entries.slice(MAX_BINDINGS)) delete bindings[sessionId];
    changed = true;
  }
  return { sessions: stabilized, bindings: changed ? bindings : undefined };
}

export function canonicalProjectPath(value: string): string {
  const withoutDevicePrefix = value.trim().replace(/^\\\\\?\\/, "");
  const resolved = path.resolve(withoutDevicePrefix);
  const normalized = (resolved === path.parse(resolved).root ? resolved : resolved.replace(/[\\/]+$/, "")).replace(/\\/g, "/");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}
