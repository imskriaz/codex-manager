import type { DashboardCliSessionSummary, DashboardCodexSessionLiveState } from "../../src/domain/dashboard/types";
import { isNewerCodexSessionLiveState } from "../../src/domain/codexSessionLive";
import { cliSessionTargetKey, sameCliSessionTarget } from "./cliSessionRoute";

import { isCliTurnActive } from "../../src/domain/codexSessionState";
export { isCliTurnActive } from "../../src/domain/codexSessionState";

/** An inconclusive ownership check blocks writes but does not reopen completed work. */
export function isCliTranscriptRunning(session: DashboardCliSessionSummary | undefined, live?: DashboardCodexSessionLiveState, sending = false): boolean {
  if (sending) return true;
  if (isCliLiveStateCurrent(session, live)) return isCliTurnActive(live);
  return session?.status === 'running';
}

export function hasCurrentCliLiveHistory(session: DashboardCliSessionSummary, live: DashboardCodexSessionLiveState | undefined, hasHistory: boolean, authoritative: boolean): boolean {
  return hasHistory && authoritative && isCliLiveStateCurrent(session, live) && isCliTurnActive(live) && !live?.truncated;
}

export function isCliLiveStateCurrent(session: DashboardCliSessionSummary | undefined, live: DashboardCodexSessionLiveState | undefined): boolean {
  if (session && live && (session.statusCheckedAt ?? 0) > live.updatedAt &&
      (session.status === 'unknown' || live.status === 'disconnected' || (session.status === 'running') !== isCliTurnActive(live))) return false;
  return Boolean(session && live && sameCliSessionTarget(session, { id: live.sessionId, deviceId: live.deviceId }) &&
    (session.status === "running" || !isCliTurnActive(live) || Date.now() - live.updatedAt < 30_000) &&
    (!session.steerTurnId || session.steerTurnId === live.turnId) &&
    (session.status === "running" && !!session.steerTurnId && session.steerTurnId === live.turnId || !(Date.parse(session.updatedAt ?? "") > live.updatedAt)));
}

/** Keep a delayed session-index refresh from reviving a completed live turn. */
export function reconcileCliSessionStatuses(
  sessions: DashboardCliSessionSummary[],
  liveStates: Record<string, DashboardCodexSessionLiveState>
): DashboardCliSessionSummary[] {
  const reconciled = sessions.map((session) => reconcileCliSessionStatus(session, liveStates));
  return reconciled.some((session, index) => session !== sessions[index]) ? reconciled : sessions;
}

export function reconcileCliSessionStatus(
  session: DashboardCliSessionSummary,
  liveStates: Record<string, DashboardCodexSessionLiveState>
): DashboardCliSessionSummary {
  const live = liveStates[cliSessionTargetKey(session)];
  // A later index update can describe a new turn started outside this host.
  if (!live || !isCliLiveStateCurrent(session, live)) return session;
  const newerCheck = (session.statusCheckedAt ?? 0) > live.updatedAt;
  const patch: Partial<DashboardCliSessionSummary> = isCliTurnActive(live) ? { status: "running", statusError: undefined, interrupted: false, stopped: false }
    : ["completed", "cancelled", "failed"].includes(live.status) ? {
      status: "idle", locked: false, canStop: false, steerTurnId: undefined, runningBy: undefined, runningSince: undefined, responseRetry: undefined,
      statusError: undefined, interrupted: newerCheck ? session.interrupted ?? (live.status === "failed") : live.status === "failed",
      stopped: newerCheck ? session.stopped ?? (live.status === "cancelled") : live.status === "cancelled"
    }
    : live.status === 'disconnected' ? { status: 'unknown', canStop: false, steerTurnId: undefined, responseRetry: undefined, interrupted: true } : {};
  if (patch.status && patch.status !== session.status) patch.statusCheckedAt = live.updatedAt;
  return Object.keys(patch).some(key => session[key as keyof DashboardCliSessionSummary] !== patch[key as keyof DashboardCliSessionSummary]) ? { ...session, ...patch } : session;
}

/** Full snapshots replace earlier snapshots; a terminal stream cannot become running again. */
export function acceptCliLiveState(previous: DashboardCodexSessionLiveState | undefined, incoming: DashboardCodexSessionLiveState): boolean {
  if (!incoming.streamId || !incoming.sessionId || !Number.isSafeInteger(incoming.sequence) || incoming.sequence < 0 || !Number.isFinite(incoming.updatedAt)) return false;
  if (previous && (previous.sessionId !== incoming.sessionId || previous.deviceId !== incoming.deviceId)) return false;
  return isNewerCodexSessionLiveState(incoming, previous);
}

export { combineCliLiveMessages } from "../../src/domain/codexSessionLive";
