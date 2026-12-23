import { routedSessionId, presentProviderLive, providerRoutingSuppressed } from './sessionProviders';
import { randomUUID } from "node:crypto";
import type { DashboardCliSessionMessage, DashboardCodexSessionLiveState, WorkspaceSessionProvider } from "../domain/dashboard/types";
import { CodexSessionLiveReducer, isNewerCodexSessionLiveState } from "../domain/codexSessionLive";
import type { CodexAppServerRpc } from "./codexAppServerRpc";
import { publishDashboardRealtime } from "./dashboardRealtime";
import { captureSessionAccount, recordSessionLive } from "./sessionRecording";
import { getSqliteStateStore } from "../storage/sqliteState";
import { listStoredSessionLive, readStoredSessionLive, isConfirmedSessionDeleted } from "../storage/sqliteSessions";
import { getCodexHome } from "../codex/authFile";
import { referenceSessionImages } from './codexSessionImages';
import { activeApiAccount } from './apiAccounts';
import { readNativeCapacityRetry } from './codexNativeCapacityLog';
import { recordPersistentEvent, toLogRef } from '../utils/persistentLog';

const MAX_STREAMS = 30;
const TERMINAL_TTL_MS = 5 * 60_000;
const activeSlots = new Set<string>();
const slotReleased = new Set<() => void>();
const streams = new Map<string, { reducer: CodexSessionLiveReducer; timer?: NodeJS.Timeout; finishedAt?: number }>();

function getCodexSessionLiveStateNative(sessionId: string): DashboardCodexSessionLiveState | undefined {
  prune();
  const deletionStore = getSqliteStateStore();
  if (deletionStore && isConfirmedSessionDeleted(deletionStore,getCodexHome(),sessionId)) return undefined;
  const current = streams.get(sessionId.toLowerCase())?.reducer.snapshot();
  if (current?.status === "running" || current?.status === "starting") return current;
  const store = getSqliteStateStore();
  const stored = store ? readStoredSessionLive(store,getCodexHome(),sessionId.toLowerCase()) : undefined;
  return stored && isNewerCodexSessionLiveState(stored,current) ? stored : current ?? stored;
}

export function listCodexSessionLiveStates(): DashboardCodexSessionLiveState[] {
  prune();
  const store = getSqliteStateStore();
  const states = new Map((store ? listStoredSessionLive(store,getCodexHome()) : []).map(state=>[state.sessionId,state]));
  for (const [id,stream] of streams) {
    const current = stream.reducer.snapshot();
    if (isNewerCodexSessionLiveState(current,states.get(id))) states.set(id,current);
  }
  return [...states.values()].filter(state => state.deviceId || !store || !isConfirmedSessionDeleted(store,getCodexHome(),state.sessionId)).flatMap(state => presentProviderLive(state) ?? []);
}

export function onDidReleaseCodexSessionLiveSlot(listener: () => void): () => void {
  slotReleased.add(listener);
  return () => { slotReleased.delete(listener); };
}

export function availableCodexSessionLiveSlots(): number {
  return MAX_STREAMS - activeSlots.size;
}

/** Reserve capacity before thread/start or turn/start can mutate the provider. */
export function reserveCodexSessionLive(provider: WorkspaceSessionProvider = 'codex') {
  prune();
  if (activeSlots.size >= MAX_STREAMS) throw new Error("Codex Manager is already managing 30 turns. Stop a turn or wait for it to finish before starting another.");
  const streamId = randomUUID();
  const reservedAt = performance.now();
  const accountId = provider === 'claude' ? activeApiAccount('anthropic')?.id : captureSessionAccount();
  activeSlots.add(streamId);
  let sessionId: string | undefined;
  let entry: ReturnType<typeof streams.get>;
  let off: (() => void) | undefined;
  let offDisconnect: (() => void) | undefined;
  let disposed = false;
  let capacityTimer: NodeJS.Timeout | undefined;
  let capacityCursor = 0;
  let capacityChecking = false;
  let capacityFound = false;
  let transport: string | undefined;
  let loggedStatus: DashboardCodexSessionLiveState['status'] | undefined;
  let turnStartedAt: number | undefined;
  const flush = () => {
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = undefined;
    const state = entry.reducer.snapshot();
    if (state.status !== loggedStatus) {
      const now = performance.now();
      if (state.status === "running") turnStartedAt = now;
      recordPersistentEvent("debug", "session-turn", `Managed turn ${state.status}`, {
        provider, transport, sessionRef: toLogRef(state.sessionId), turnRef: toLogRef(state.turnId), streamRef: toLogRef(streamId),
        accountRef: toLogRef(accountId), status: state.status, previousStatus: loggedStatus,
        durationMs: Math.round(now - reservedAt), runningMs: turnStartedAt === undefined ? undefined : Math.round(now - turnStartedAt)
      });
      loggedStatus = state.status;
    }
    recordSessionLive(state,accountId);
    publishDashboardRealtime({ type: "dashboard:codex-session-live", state });
  };
  const stopCapacityCheck = () => { if (capacityTimer) clearInterval(capacityTimer); capacityTimer = undefined; };
  const checkCapacity = async () => {
    const turnId = entry?.reducer.snapshot().turnId;
    if (!sessionId || !turnId || capacityFound || capacityChecking || disposed) return;
    capacityChecking = true;
    try {
      const result = await readNativeCapacityRetry(getCodexHome(), sessionId, turnId, capacityCursor);
      capacityCursor = result.cursor;
      if (result.retrying && entry && !disposed) {
        capacityFound = true;
        stopCapacityCheck();
        entry.reducer.noteCapacityRetry();
        flush();
      }
    } catch { /* Retry diagnostics are optional; the live turn remains available. */ }
    finally { capacityChecking = false; }
  };
  return {
    streamId,
    attach(id: string, rpc: Pick<CodexAppServerRpc, 'onNotification' | 'onDisconnect'> & Partial<Pick<CodexAppServerRpc, 'transport'>>, parseItems: (value: unknown) => DashboardCliSessionMessage[], isCancelled = () => false) {
      if (entry) throw new Error("The live Codex stream is already attached.");
      if (disposed) throw new Error("The live Codex stream reservation has expired.");
      sessionId = id.toLowerCase();
      transport = provider === 'claude' ? 'claude-cli' : rpc.transport;
      while (streams.size >= MAX_STREAMS && !streams.has(sessionId)) {
        const oldestTerminal = [...streams.entries()].find(([, value]) => value.finishedAt !== undefined);
        if (!oldestTerminal) throw new Error("No live Codex session slot is available.");
        streams.delete(oldestTerminal[0]);
      }
      const previousAt = streams.get(sessionId)?.reducer.snapshot().updatedAt ?? 0;
      entry = { reducer: new CodexSessionLiveReducer(sessionId, streamId, value => referenceSessionImages(parseItems(value)), previousAt, provider) };
      streams.set(sessionId, entry);
      off = rpc.onNotification((method, params) => {
        if (!entry?.reducer.accept(method, params)) return;
        if (method === "turn/completed") { stopCapacityCheck(); entry.finishedAt = Date.now(); flush(); }
        else if (!entry.timer) entry.timer = setTimeout(flush, 100);
        if (method === 'error' && (params as { willRetry?: unknown } | undefined)?.willRetry === true && !capacityTimer && !capacityFound) {
          void checkCapacity();
          capacityTimer = setInterval(() => { void checkCapacity(); }, 2_000);
        }
      });
      offDisconnect = rpc.onDisconnect?.((error) => {
        if (!entry) return;
        stopCapacityCheck();
        entry.reducer.finish(isCancelled() ? "cancelled" : "disconnected", error.message);
        entry.finishedAt = Date.now();
        flush();
      });
      flush();
    },
    started(turnId: string) { entry?.reducer.started(turnId); flush(); },
    finish(status: "completed" | "cancelled" | "failed" | "disconnected", error?: string) {
      if (entry) { entry.reducer.finish(status, error); entry.finishedAt = Date.now(); flush(); }
    },
    dispose(discard = false) {
      if (disposed) return;
      disposed = true;
      stopCapacityCheck();
      off?.();
      offDisconnect?.();
      if (discard) {
        if (entry?.timer) clearTimeout(entry.timer);
        if (sessionId && streams.get(sessionId) === entry) streams.delete(sessionId);
        entry = undefined;
      } else flush();
      activeSlots.delete(streamId);
      for (const listener of slotReleased) {
        try { listener(); } catch (error) { console.warn('[codexManager] session capacity listener failed', error); }
      }
    }
  };
}

function prune(): void {
  const now = Date.now();
  for (const [id, stream] of streams) if (stream.finishedAt !== undefined && now - stream.finishedAt >= TERMINAL_TTL_MS) {
    if (stream.timer) clearTimeout(stream.timer);
    streams.delete(id);
  }
}

export function getCodexSessionLiveState(id: string): DashboardCodexSessionLiveState | undefined {
  const state = getCodexSessionLiveStateNative(routedSessionId(id));
  return state && !providerRoutingSuppressed() ? presentProviderLive(state) : state;
}
