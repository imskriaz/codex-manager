import { isAntigravityModel, isCodexSessionProvider, normalizeWorkspaceModel } from './dashboard/workspaceSessionProviders';
import type { DashboardCliSessionSummary, DashboardCodexSessionLiveState, DashboardCodexSessionGoal, DashboardPeerView } from "./dashboard/types";
import { readSubAgentMetadata } from "./sessionSource";

export function isCodexSessionInspectionNotice(message: string): boolean {
  const pending = message.replace(/^Session history is available, but running state could not be verified\. Refresh before sending\. /, '');
  return pending === 'Running state is being checked. Conversation history remains available.' ||
    pending === 'Checking saved running activity. Refresh before sending.' ||
    pending === 'Conversation details are still being checked.' ||
    pending === 'This window does not own an active Codex turn to steer. Refresh the session.' ||
    pending === 'Codex did not confirm a controllable turn to stop. Refresh this session before retrying.' ||
    pending === 'Reconnecting. Your message stays queued; try Steer after reconnecting.';
}

export function isCodexQuotaInterruption(message: string): boolean {
  return /usage[_ -]?limit(?:[_ -]?(?:reached|exceeded)|ed)|usageLimitReached|(?:hit|reached) (?:your |the )?usage limit|(?:quota|usage limit) (?:has been )?(?:exceeded|exhausted|reached)|insufficient_quota|quota_exceeded|out of quota/i.test(message);
}

export function isCodexStreamRateLimit(message: string): boolean {
  return /(?:responseStreamDisconnected|response_stream_disconnected)[\s\\"':{]+(?:httpStatusCode|http_status_code)[\s\\"':]+429\b|exceeded retry limit,\s*last status:\s*429\b/i.test(message) &&
    !isCodexQuotaInterruption(message) && !isCodexCapacityInterruption(message);
}

export function isCodexCapacityInterruption(message: string): boolean {
  // Codex exposes the same rejection as human text (for example, the
  // revised "Selected model is at capacity" message) and as a structured
  // `codex_error_info` value such as `server_overloaded` or
  // `model_at_capacity`. Normalize camelCase first so both forms feed the
  // existing Capacity tag and recovery pipeline.
  const normalized = message.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
  return /\b(?:model|server|provider)[_ -]+(?:is[_ -]+(?:currently[_ -]+)?)?at[_ -]+capacity\b|\b(?:model|server|provider)[_ -]+(?:is[_ -]+)?(?:server[_ -]+)?overloaded\b|\b(?:provider|model)[_ -]+capacity\b|\b(?:capacity_exceeded|insufficient_capacity|over_capacity|at_capacity|engine_overloaded|high_demand)\b|\b(?:http|status|status_code|http_status|http_status_code|code)[^0-9]{0,12}503\b/.test(normalized);
}

/** Only explicit execution-policy failures qualify; cancellation and ordinary file errors do not. */
export function isCodexPermissionInterruption(message: string): boolean {
  return !/user (?:cancelled|canceled|denied|rejected)|approval (?:denied|rejected) by (?:the )?user/i.test(message) &&
    /sandbox (?:setup|initialization|initialisation|execution|approval) (?:failed|failure)|failed to (?:initialize|initialise|set up|create|start) (?:the )?(?:windows )?sandbox|sandbox[_ -](?:setup[_ -])?(?:failed|failure)|CreateProcessAsUserW(?:\([^)]*\))?\s*(?:failed|failure|\(?5\)?)|approval (?:request |step |review )?(?:failed|unavailable|timed out)|approvals? (?:are |is )?required.*(?:disabled|never)|escalation.*(?:unavailable|disabled)/i.test(message);
}

export function isCliTurnActive(state: DashboardCodexSessionLiveState | undefined): boolean {
  return state?.status === "starting" || state?.status === "running";
}

export const CODEX_GOAL_CONTINUE_PROMPT = "Continue working on the existing goal if it is unfinished. Keep the same goal and finish the remaining work.";

export function normalizeCodexGoalStatus(value: unknown): string | undefined {
  if (value === "usageLimited" || value === "usage_limit") return "usage_limited";
  if (value === "budgetLimited" || value === "budget_limit") return "budget_limited";
  return typeof value === "string" && /^[a-z_]{1,40}$/.test(value) ? value : undefined;
}

export function normalizeCodexSessionGoal(value: unknown): DashboardCodexSessionGoal | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== "object") return undefined;
  const goal = value as Partial<DashboardCodexSessionGoal>;
  const status = normalizeCodexGoalStatus(goal.status);
  if (typeof goal.objective !== "string" || !goal.objective.trim() || goal.objective.length > 4096 ||
      !status ||
      (goal.elapsedMs !== undefined && (!Number.isFinite(goal.elapsedMs) || goal.elapsedMs < 0 || goal.elapsedMs > Number.MAX_SAFE_INTEGER))) return undefined;
  return { objective: goal.objective.trim(), status, elapsedMs: goal.elapsedMs };
}

export function codexGoalActivityLabel(status: string, running: boolean, session?: Pick<DashboardCliSessionSummary, "status" | "stopped">): string {
  if (status === "complete") return "Goal completed";
  if (status !== "active") return "Goal " + status.replaceAll("_", " ");
  if (running) return "Goal active · Turn running";
  if (session?.status !== "idle") return "Goal active · Activity unverified";
  return session.stopped ? "Goal active · Turn stopped" : "Goal active · Idle";
}

export function isCodexSessionRunning(
  session: Pick<DashboardCliSessionSummary, "status" | "locked" | "archived"> | undefined
): boolean {
  return Boolean(session && !session.archived && (session.status === "running" || session.status === "unknown" || session.locked));
}

/** Dashboard counts should include only a running state that was actually verified. */
export function isCodexSessionRunningForDisplay(
  session: Pick<DashboardCliSessionSummary, "status" | "statusError" | "archived"> | undefined
): boolean {
  return Boolean(session && !session.archived && session.status === "running" && !session.statusError);
}

export function canResumeCodexSession(session: DashboardCliSessionSummary | undefined): boolean {
  return Boolean(session && session.status === 'idle' && !session.statusError && !session.locked && !session.archived && (session.interrupted || session.goal && ['active','usage_limited'].includes(session.goal.status)) &&
    !session.subAgent && !session.parentSessionId && (!session.goal || ['active','paused','usage_limited'].includes(session.goal.status)));
}

/** Identifies sessions started through the local Codex Manager MCP transport. */
export function isMcpSession(session: Pick<DashboardCliSessionSummary, "startedBy">): boolean {
  const actor = session.startedBy;
  return actor?.id === 'local-mcp' || actor?.mcp === true;
}

/** Older MCP requests could save a native Gemini slug on a rejected Codex thread. */
export function interruptedMcpAntigravityModel(session: DashboardCliSessionSummary): string | undefined {
  return session.interrupted && isCodexSessionProvider(session.provider) && isMcpSession(session) && isAntigravityModel(session.model)
    ? normalizeWorkspaceModel(session.model) : undefined;
}

export function canConfigureCodexSessionAutoResume(session: Pick<DashboardCliSessionSummary, "provider" | "archived" | "subAgent" | "parentSessionId">): boolean {
  return session.provider !== 'claude' && !session.archived && !session.subAgent && !session.parentSessionId;
}

export function showsCodexSessionAutoResume(session: Pick<DashboardCliSessionSummary, "provider" | "status" | "archived" | "interrupted" | "queueEnabled" | "queueError" | "goal" | "subAgent" | "parentSessionId">): boolean {
  return canConfigureCodexSessionAutoResume(session) && session.goal?.status !== 'complete' && session.goal?.status !== 'paused' && (session.status === "running" ||
    (session.status === "idle" && (session.interrupted === true || session.goal?.status === 'active') && !session.queueEnabled && !session.queueError));
}

export function filterCliSessionsBySection(
  sessions: DashboardCliSessionSummary[],
  section: "active" | "archived"
): DashboardCliSessionSummary[] {
  return filterCliSessionsByView(sessions, section);
}

export type CliSessionListView = "all" | "active" | "system" | "archived";

export function filterCliSessionsByView(
  sessions: DashboardCliSessionSummary[],
  view: CliSessionListView
): DashboardCliSessionSummary[] {
  const seen = new Set<string>();
  return sessions.filter((session) => {
    const key = `${session.deviceId ?? "local"}:${session.id}`;
    if (readSubAgentMetadata(session).subAgent || seen.has(key)) return false;
    // Decide membership once per session, before splitting All into Active and MCP.
    seen.add(key);
    if (view === "active" && isMcpSession(session)) return false;
    if ((view === "archived") !== (session.archived === true)) return false;
    if (view === "system" && !isMcpSession(session)) return false;
    return true;
  });
}

export function countPeerSessions(
  sessions: DashboardCliSessionSummary[],
  peers: Array<{ id: string; local?: boolean }>
) {
  const active = filterCliSessionsBySection(sessions, "active");
  return peers.map((peer) => {
    const rows = active.filter((session) =>
      peer.local ? !session.remote : session.remote && session.deviceId === peer.id
    );
    return { id: peer.id, total: rows.length, running: rows.filter(isCodexSessionRunningForDisplay).length };
  });
}

/** Keep cached PCs selectable without treating saved sessions as proof they are online. */
export function mergeDashboardPeers(
  peers: readonly DashboardPeerView[],
  sessions: readonly DashboardCliSessionSummary[]
): DashboardPeerView[] {
  const merged = peers.map((peer) => ({ ...peer }));
  const known = new Set(merged.map((peer) => peer.id));
  for (const session of sessions) {
    if (!session.remote || !session.deviceId || known.has(session.deviceId)) continue;
    known.add(session.deviceId);
    merged.push({ id: session.deviceId, name: session.deviceName?.trim() || "Remote PC", sessionCount: 0, connected: false, local: false });
  }
  return merged;
}

export function stabilizeCliSessionOrder(sessions: DashboardCliSessionSummary[], order: Map<string, number>, running?: Map<string, boolean>): DashboardCliSessionSummary[] {
  const key = (session: DashboardCliSessionSummary) => `${session.deviceId ?? "local"}:${session.id}`;
  const incoming = new Set(sessions.map(key));
  const added = [...incoming].filter(id => !order.has(id));
  const start = order.size ? Math.min(0, ...order.values()) - added.length : 0;
  added.forEach((id, index) => order.set(id, start + index));
  for (const id of order.keys()) {
    if (order.size <= 6000) break;
    if (!incoming.has(id)) { order.delete(id); running?.delete(id); }
  }
  if (running) for (const session of sessions) {
    if (session.status !== 'unknown') running.set(key(session), session.status === 'running' && !session.archived);
  }
  const statusRank = (session: DashboardCliSessionSummary): number => {
    if (running?.get(key(session)) === true) return 0;
    if (session.archived) return 3;
    if (session.stopped) return 2;
    if (session.interrupted) return 1;
    if (session.status === 'unknown' || session.queueEnabled || session.queueError || session.goal && session.goal.status !== 'complete') return 2;
    return 3;
  };
  return [...sessions].sort((a, b) => (running ? statusRank(a) - statusRank(b) : 0) || order.get(key(a))! - order.get(key(b))!);
}

export function isModelCapacityTag(tag: string): boolean {
  return tag.toLowerCase() === "capacity" || /^c[1-9][0-9]*$/i.test(tag);
}
