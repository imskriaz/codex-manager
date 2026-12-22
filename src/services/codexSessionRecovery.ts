import * as fs from "node:fs/promises";
import * as vscode from "vscode";
import { CodexNativeOwnerUnavailableError, CodexQuotaContinuationAlreadyRequestedError, CodexSessionWriterConflictError, observeRunningCodexSession, readCodexCliSessionSummary, readManuallyStoppedCodexSessionIds, readQuotaInterruptedCodexSessionIds, resolveCodexHome, resumeCodexSessionGoal, resumeQuotaInterruptedSessionInCurrentRuntime, sendCodexCliSessionMessage, toSessionLogRef } from "./codexSessionResume";
import { waitWithin } from "../utils/concurrency";
import { recordPersistentEvent, runWithDebugOperation } from "../utils/persistentLog";
import { isExplicitSessionGoalPause } from "./codexSessionGoals";
import { clearCodexSessionManualStop, readCodexSessionPreferences } from "./codexSessionPreferences";
import { assertRuntimeModuleEnabled } from '../infrastructure/config/extensionSettings';
import { readNativeCodexSessionRunning } from './codexNativeSessionStatus';
import { reconcileDesktopRecoveryDispatch, resumeDesktopConversation } from './codexDesktopRecovery';
import { CODEX_GOAL_CONTINUE_PROMPT } from '../domain/codexSessionState';
import { pendingCodexAppRestart } from '../utils/codexApp';
import { setTimeout as delay } from 'node:timers/promises';
import type { DashboardCliSessionSummary } from '../domain/dashboard/types';
import { hasPendingStandaloneQuotaRecovery } from './standaloneQuotaState';

const recovering = new Map<string, Promise<"running" | "continued" | "goal" | "idle">>();
const manualRecovery = new WeakMap<Promise<"running" | "continued" | "goal" | "idle">, (connection: 'native' | 'private') => boolean>();
export const ORIGINAL_RUNTIME_GRACE_MS = 5_000;
// A recovery read can need native IPC and a Windows writer check with fallback.
export const RECOVERY_SESSION_INSPECTION_MS = 20_000;

export class CodexRecoveryHeldError extends Error {
  constructor(readonly reason: "original-runtime-required" | "dedicated-quota-recovery-pending" | "writer-release-pending" | "continuation-already-requested") {
    super({
      "original-runtime-required": "Resume this quota-interrupted conversation in its original runtime. Saved work was retained.",
      "dedicated-quota-recovery-pending": "Standalone quota recovery is still pending for this conversation.",
      "writer-release-pending": "The original runtime still owns this conversation. Auto Resume will recheck after the writer releases it.",
      "continuation-already-requested": "A continuation was already requested for this failed turn. Open the conversation to confirm its latest turn."
    }[reason]);
    this.name = "CodexRecoveryHeldError";
  }
}

/** Recheck after the native editor loads; never replace an active writer or resend after acceptance. */
export function resumeCodexSessionWork(sessionId: string, signal?: AbortSignal, origin: "user" | "automatic" | "queue" = "automatic", connection: "native" | "private" = vscode.env.appHost === "node" ? "private" : "native", preferredSurface?: DashboardCliSessionSummary['sessionSurface'], verifyQuotaFallback?: () => Promise<boolean>): Promise<"running" | "continued" | "goal" | "idle"> {
  return runWithDebugOperation("session-resume", "Resume conversation",
    () => resumeCodexSessionWorkInternal(sessionId, signal, origin, connection, preferredSurface, verifyQuotaFallback),
    { sessionRef: toSessionLogRef(sessionId), origin, requestedConnection: connection, originalRuntime: preferredSurface ?? "unknown" },
    outcome => ({ outcome }));
}

function resumeCodexSessionWorkInternal(sessionId: string, signal: AbortSignal | undefined, origin: "user" | "automatic" | "queue", connection: "native" | "private", preferredSurface?: DashboardCliSessionSummary['sessionSurface'], verifyQuotaFallback?: () => Promise<boolean>): Promise<"running" | "continued" | "goal" | "idle"> {
  try { assertRuntimeModuleEnabled('codex'); } catch (error) { return Promise.reject(error instanceof Error ? error : new Error(String(error))); }
  const home = resolveCodexHome();
  if (origin !== 'user' && hasPendingStandaloneQuotaRecovery(home, sessionId))
    return Promise.reject(new CodexRecoveryHeldError("dedicated-quota-recovery-pending"));
  const key = `${home}:${sessionId}`;
  const identity = { sessionRef: toSessionLogRef(sessionId) };
  const pending = recovering.get(key);
  if (pending) {
    if (origin === 'user' && manualRecovery.get(pending)?.(connection)) {
      // Restart only cancelled read-only verification; an uncertain launch is never replayed.
      return pending.then(() => resumeCodexSessionWork(sessionId, signal, 'user', connection), () => resumeCodexSessionWork(sessionId, signal, 'user', connection));
    }
    recordPersistentEvent("debug", "session-resume", "Joining pending recovery", identity);
    return verifyQuotaFallback ? pending.catch(error => {
      if (!(error instanceof CodexRecoveryHeldError) || error.reason !== 'original-runtime-required') throw error;
      return resumeCodexSessionWorkInternal(sessionId, signal, origin, connection, preferredSurface, verifyQuotaFallback);
    }) : pending;
  }
  recordPersistentEvent("info", "session-resume", "Post-load recovery check started", { ...identity, origin });
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const startedAt = Date.now();
  let phase = "state-verification";
  let goalStatus: string | undefined;
  const route = (runtime: string, reason: string) => recordPersistentEvent("debug", "session-resume", "Continuation runtime selected", {
    sessionRef: identity.sessionRef, origin, runtime, reason, originalRuntime: preferredSurface ?? "unknown", phase
  });
  const work = (async () => {
    const restart = origin === 'user' ? undefined : pendingCodexAppRestart();
    if (restart) {
      recordPersistentEvent("debug", "session-resume", "Waiting for runtime restart", { sessionRef: identity.sessionRef, reason: "desktop-restart-in-progress", timeoutMs: 15_000 });
      await waitWithin(restart, 15_000, 'ChatGPT desktop is still restarting. Saved recovery was retained.', controller.signal);
    }
    const nativeDeadline = Date.now() + ORIGINAL_RUNTIME_GRACE_MS;
    const originalNative = preferredSurface === 'desktop' || preferredSurface === 'vscode';
    let privateFallback = connection === "private";
    let desktopQueue = false;
    const requireNativeRuntime = !privateFallback && !originalNative;
    let session = await waitWithin(readCodexCliSessionSummary(sessionId, home, requireNativeRuntime), requireNativeRuntime ? 6_000 : RECOVERY_SESSION_INSPECTION_MS, "Session state could not be verified after opening.", controller.signal);
    if (origin !== 'user' && session && !session.archived && !session.subAgent && !session.parentSessionId && resolveCodexHome() === home) {
      const earlier = await reconcileDesktopRecoveryDispatch(home, sessionId, controller.signal);
      if (earlier === 'superseded') {
        session = await waitWithin(readCodexCliSessionSummary(sessionId, home, false), RECOVERY_SESSION_INSPECTION_MS, 'The newer turn could not be verified.', controller.signal);
      } else if (earlier) return earlier;
    }
    // Read-only waiting holds no writer or operation lease; manual actions can cancel it.
    if (originalNative && origin !== 'user' && session?.status !== 'running') {
      recordPersistentEvent("debug", "session-resume", "Checking original runtime before fallback", {
        sessionRef: identity.sessionRef, reason: "original-runtime-first", runtime: preferredSurface, timeoutMs: ORIGINAL_RUNTIME_GRACE_MS,
        remainingMs: Math.max(0, nativeDeadline - Date.now())
      });
      let nativeRunning: boolean | undefined;
      do {
        const remaining = nativeDeadline - Date.now();
        if (remaining <= 0) break;
        const probe = AbortSignal.any([controller.signal, AbortSignal.timeout(Math.min(3500, remaining))]);
        nativeRunning = await waitWithin(readNativeCodexSessionRunning(home, sessionId, probe, true), Math.min(3500, remaining), 'The original runtime is not ready.', probe).catch(() => undefined);
        controller.signal.throwIfAborted();
        if (nativeRunning !== undefined || Date.now() >= nativeDeadline) break;
        await delay(Math.max(0, Math.min(250, nativeDeadline - Date.now())), undefined, { signal: controller.signal });
      } while (Date.now() < nativeDeadline);
      recordPersistentEvent("debug", "session-resume", "Original runtime check finished", {
        sessionRef: identity.sessionRef, runtime: preferredSurface, observed: nativeRunning === undefined ? "unavailable" : nativeRunning ? "running" : "idle"
      });
      if (nativeRunning === true && session) session = { ...session, status: 'running' };
      else if (nativeRunning === false) privateFallback = false;
      else if (nativeRunning !== true) {
        session = await waitWithin(readCodexCliSessionSummary(sessionId, home, false), RECOVERY_SESSION_INSPECTION_MS, 'Fallback ownership could not be verified.', controller.signal).catch(error => {
          if (origin !== 'automatic' || !verifyQuotaFallback || controller.signal.aborted) throw error;
          recordPersistentEvent('debug', 'session-resume', 'Fallback writer verification deferred', identity, error);
          throw new CodexRecoveryHeldError('writer-release-pending');
        });
        if (preferredSurface === 'desktop' && session?.status === 'idle' && (session.locked || session.writerLocked)) desktopQueue = true;
        else if (origin === 'automatic' && verifyQuotaFallback && session &&
          (session.status === 'unknown' || session.status === 'idle' && (session.locked || session.writerLocked)))
          throw new CodexRecoveryHeldError('writer-release-pending');
        else if (session?.status !== 'running' && (!session || session.status !== 'idle' || session.locked || session.writerLocked))
          throw new Error('The original runtime did not resume within 5 seconds and ownership is not released. Recovery was kept; manual actions remain available.');
        privateFallback = !desktopQueue;
      }
    }
    controller.signal.throwIfAborted();
    if (!originalNative && session?.status === 'unknown' && !privateFallback) {
      const verified = await waitWithin(readCodexCliSessionSummary(sessionId, home, false), RECOVERY_SESSION_INSPECTION_MS, 'Private recovery state could not be verified.', controller.signal);
      if (verified && ((verified.status === 'idle' && verified.sessionSurface !== 'vscode') ||
          verified.writerLocked || verified.sessionSurface === 'desktop')) {
        session = verified;
        privateFallback = true;
      }
    }
    if (!originalNative && session && session.status !== 'running' && (session.writerLocked || session.sessionSurface === 'desktop' ||
        session.locked && session.status === 'idle')) {
      const running = await waitWithin(readNativeCodexSessionRunning(home, sessionId, controller.signal), 6_000, 'The desktop conversation owner did not respond.', controller.signal).catch(error => {
        controller.signal.throwIfAborted();
        recordPersistentEvent('warning', 'session-resume', 'Desktop owner discovery failed; checking the desktop queue fallback', identity, error);
        return undefined;
      });
      if (running === true) session = { ...session, status: 'running' };
      else if (running === false && session.sessionSurface !== 'desktop') { privateFallback = false; session = { ...session, status: 'idle' }; }
      else if (running === false || session.status === 'idle') {
        desktopQueue = true;
        session = { ...session, status: 'idle' };
      }
    }
    if (resolveCodexHome() !== home) throw new Error('The active account home changed. Recovery was kept; refresh before resuming.');
    if (!session || session.archived || session.subAgent || session.parentSessionId) throw new Error("This session is missing, archived, or belongs to a parent. Refresh before resuming.");
    goalStatus = session.goal?.status ?? (session.goal === null ? "none" : "unavailable");
    recordPersistentEvent("debug", "session-resume", "Post-load recovery state", {
      ...identity, status: session.status, locked: session.locked, interrupted: session.interrupted, originalRuntime: session.sessionSurface ?? preferredSurface ?? "unknown", goalStatus
    });
    if (session.status === "running") {
      const observedRuntime = session.sessionSurface ?? preferredSurface ?? "official-native";
      route(observedRuntime, "turn-already-running");
      observeRunningCodexSession(session);
      if (observedRuntime === 'app-server')
        recordPersistentEvent("info", "session-resume", "App Server session already running; no prompt sent", { ...identity, activitySource: observedRuntime });
      else recordPersistentEvent("info", "session-resume", "Native session already running; no prompt sent", { ...identity, activitySource: "official-native", nativeRunning: true });
      return "running" as const;
    }
    if (session.status === "unknown") {
      // An automatic quota recovery must keep progressing when the original
      // owner cannot be inspected yet. The recovery coordinator will retry on
      // the short writer-release timer and use the current runtime once the
      // ownership check is confirmed.
      if (origin === "automatic" && verifyQuotaFallback)
        throw new CodexRecoveryHeldError("writer-release-pending");
      throw new Error("Running state could not be verified. Recovery was kept; refresh before retrying.");
    }
    const stopped = origin !== 'user' ? await readManuallyStoppedCodexSessionIds(home, [sessionId], controller.signal) : [];
    if (origin === "user") clearCodexSessionManualStop(home, sessionId);
    else if (readCodexSessionPreferences(home, [sessionId]).get(sessionId)?.manualStop ||
      stopped.length) {
      recordPersistentEvent("info", "session-resume", "Recovery skipped", { ...identity, origin, reason: "manual-stop", goalStatus });
      return "idle" as const;
    }
    if (origin !== "user" && vscode.env.appHost === "node" && session.interrupted &&
        (await readQuotaInterruptedCodexSessionIds(home, [sessionId], controller.signal)).includes(sessionId)) {
      if (origin !== 'automatic' || !verifyQuotaFallback)
        throw new CodexRecoveryHeldError("original-runtime-required");
      if (desktopQueue || session.locked || session.writerLocked)
        throw new CodexRecoveryHeldError("writer-release-pending");
      phase = 'quota-runtime-fallback';
      route('private-app-server', 'quota-interruption-check-current-runtime');
      const result = await waitWithin(resumeQuotaInterruptedSessionInCurrentRuntime(home, session, verifyQuotaFallback, controller.signal),
        75_000, 'The quota continuation was not confirmed. Check the conversation before retrying.', controller.signal).catch(error => {
        if (error instanceof CodexSessionWriterConflictError) throw new CodexRecoveryHeldError('writer-release-pending');
        if (error instanceof CodexQuotaContinuationAlreadyRequestedError) throw new CodexRecoveryHeldError('continuation-already-requested');
        throw error;
      });
      recordPersistentEvent('info', 'session-resume', 'Current runtime quota recovery checked', { ...identity, outcome: result, goalStatus });
      return result;
    }
    const explicitPause = session.goal?.status === "paused" && origin !== "user" ? isExplicitSessionGoalPause(home, session.id) : undefined;
    const recoverablePausedGoal = session.goal?.status === "paused" && (origin === "user" || (session.interrupted === true && !explicitPause));
    const eligibleGoal = Boolean(session.goal && (["active", "usage_limited"].includes(session.goal.status) || recoverablePausedGoal));
    const useDesktopQueue = desktopQueue;
    route(useDesktopQueue ? "desktop-queue" : privateFallback ? "private-app-server" : session.sessionSurface ?? preferredSurface ?? "official-native",
      useDesktopQueue ? "desktop-writer-retained" : privateFallback ? (connection === "private" ? "private-requested" : "native-runtime-unavailable") : "native-owner-path");
    const verifyFallback = async (allowDesktopWriter = false): Promise<DashboardCliSessionSummary> => {
      phase = 'fallback-verification';
      const remainingMs = nativeDeadline - Date.now();
      if (originalNative && remainingMs > 0) {
        recordPersistentEvent("debug", "session-resume", "Waiting before checking runtime fallback", {
          sessionRef: identity.sessionRef, reason: "original-runtime-grace-period", delayMs: remainingMs, dueAt: nativeDeadline
        });
        await delay(remainingMs, undefined, { signal: controller.signal });
      }
      controller.signal.throwIfAborted();
      const verified = await waitWithin(readCodexCliSessionSummary(sessionId, home, false), RECOVERY_SESSION_INSPECTION_MS, 'Fallback ownership could not be verified.', controller.signal);
      if (resolveCodexHome() !== home || !verified || verified.archived || verified.subAgent || verified.parentSessionId ||
        verified.status !== 'running' &&
        (verified.status !== 'idle' || (!allowDesktopWriter && (verified.locked || verified.writerLocked))))
        throw new Error('The session resumed elsewhere or still has an owner. No standalone fallback was started.');
      return verified;
    };
    if (eligibleGoal) {
      if (useDesktopQueue) {
        await resumeDesktopConversation(home, sessionId, CODEX_GOAL_CONTINUE_PROMPT, controller.signal);
        return 'continued' as const;
      }
      phase = "goal-continuation";
      recordPersistentEvent("info", "session-resume", "Goal recovery requested", { ...identity, origin, goalStatus, explicitPause, interrupted: session.interrupted === true, reason: recoverablePausedGoal && goalStatus === "paused" ? "interrupted-paused-goal" : "unfinished-goal", promptKind: "none", transport: privateFallback ? "private-app-server" : "official-native" });
      let outcome: Awaited<ReturnType<typeof resumeCodexSessionGoal>>;
      try {
        outcome = await waitWithin(resumeCodexSessionGoal(session, controller.signal, origin === "user" ? "user" : "automatic", ...(privateFallback ? [true] as const : [])), 25_000, "Goal resume was not confirmed. Check Codex before retrying.", controller.signal);
      } catch (error) {
        if (privateFallback || controller.signal.aborted || !(error instanceof CodexNativeOwnerUnavailableError)) throw error;
        const verified = await verifyFallback();
        if (verified.status === 'running') { observeRunningCodexSession(verified); return 'running' as const; }
        phase = 'goal-continuation';
        route("private-app-server", "goal-native-owner-unavailable");
        outcome = await waitWithin(resumeCodexSessionGoal(verified, controller.signal, origin === 'user' ? 'user' : 'automatic', true), 25_000, 'Private goal resume was not confirmed. Check Codex before retrying.', controller.signal);
      }
      if (outcome !== "started") return outcome;
      recordPersistentEvent("info", "session-resume", "Goal continuation accepted", identity);
      return "goal" as const;
    }
    if (session.goal) {
      recordPersistentEvent("info", "session-resume", "Goal left unchanged", { ...identity, origin, goalStatus, reason: session.goal.status === "paused" ? (explicitPause ? "explicit-pause" : "goal-paused") : "goal-not-eligible" });
      return "idle" as const;
    }
    const verifyNoGoal = async (current: DashboardCliSessionSummary) => {
      if (current.goal !== undefined) return;
      const files = await waitWithin(fs.readdir(resolveCodexHome()), 2_000, "Goal storage did not respond. Recovery was kept.", controller.signal);
      controller.signal.throwIfAborted();
      if (resolveCodexHome() !== home) throw new Error('The active account home changed. Recovery was kept; refresh before resuming.');
      if (files.some(name => /^goals_\d+\.sqlite$/.test(name))) throw new Error("Goal status is unavailable. Recovery was kept to avoid sending a duplicate prompt.");
    };
    await verifyNoGoal(session);
    if (session.interrupted === undefined) throw new Error("Interrupted work could not be verified. Saved recovery was retained; refresh before retrying.");
    if (session.interrupted !== true) {
      recordPersistentEvent("info", "session-resume", "Session has no interrupted work", identity);
      return "idle" as const;
    }
    phase = "non-goal-continuation";
    if (useDesktopQueue) {
      await resumeDesktopConversation(home, sessionId, 'Continue if not completed', controller.signal);
      return 'continued' as const;
    }
    recordPersistentEvent("info", "session-resume", "Requesting non-goal continuation", { ...identity, origin, promptKind: "continue-if-not-completed", transport: privateFallback ? "private-app-server" : "official-native" });
    let accepted!: () => void;
    let didStart = false;
    const started = new Promise<void>(resolve => { accepted = () => { didStart = true; resolve(); }; });
    const queueAfterDesktopRecheck = async () => {
      phase = 'fallback-verification';
      route("desktop-queue", "desktop-writer-recheck");
      const outcome = await resumeDesktopConversation(home, sessionId, 'Continue if not completed', controller.signal, async dispatchSignal => {
        const latest = await waitWithin(readCodexCliSessionSummary(sessionId, home, false), RECOVERY_SESSION_INSPECTION_MS,
          'The Desktop conversation could not be rechecked.', dispatchSignal);
        dispatchSignal.throwIfAborted();
        if (resolveCodexHome() !== home || !latest || latest.archived || latest.subAgent || latest.parentSessionId ||
          (latest.sessionSurface && latest.sessionSurface !== 'desktop') || latest.status === 'unknown')
          throw new Error('Desktop ownership could not be verified before continuation.');
        if (latest.status === 'running') {
          observeRunningCodexSession(latest);
          return 'running';
        }
        if (latest.goal || latest.interrupted === false || (origin !== 'user' && latest.stopped)) return 'idle';
        if (latest.status !== 'idle' || latest.interrupted !== true)
          throw new Error('Interrupted Desktop work could not be verified before continuation.');
        await verifyNoGoal(latest);
        const preference = readCodexSessionPreferences(home, [sessionId]).get(sessionId);
        if (preference?.manualStop || (origin === 'automatic' && (preference?.autoResume === false || preference?.queue))) return 'idle';
        phase = 'non-goal-continuation';
        return undefined;
      });
      return outcome ?? 'continued' as const;
    };
    const startContinuation = async (current: DashboardCliSessionSummary, preferPrivate: boolean) => {
      const turn = sendCodexCliSessionMessage({
        sessionId, text: "Continue if not completed", projectPath: current.projectPath,
        signal: controller.signal, onStarted: accepted, clearManualStop: origin === "user", interruptedOnly: true,
        ...(preferPrivate ? { preferPrivate: true } : originalNative ? { nativeOnly: true } : {})
      });
      void turn.catch(error => {
        if (didStart) recordPersistentEvent("warning", "session-resume", "Continuation turn failed", identity, error);
      });
      try {
        await waitWithin(Promise.race([started, turn]), 15_000, "Continue was not confirmed. Check this session before retrying.", controller.signal);
      } catch (error) {
        if (didStart || controller.signal.aborted || !(error instanceof CodexSessionWriterConflictError) ||
          (preferredSurface !== 'desktop' && (preferPrivate || current.sessionSurface !== 'desktop'))) throw error;
        // Desktop can reopen the chat while the private writer is starting after an account switch.
        return queueAfterDesktopRecheck();
      }
      if (didStart) {
        recordPersistentEvent("info", "session-resume", "Continue accepted", identity);
        return "continued" as const;
      }
      recordPersistentEvent("info", "session-resume", "Session completed before continuation; no prompt sent", identity);
      return "idle" as const;
    };
    try {
      return await startContinuation(session, privateFallback);
    } catch (error) {
      if (didStart || controller.signal.aborted || privateFallback || error instanceof CodexSessionWriterConflictError ||
        !(error instanceof CodexNativeOwnerUnavailableError)) throw error;
      if (originalNative) {
        const verified = await verifyFallback(preferredSurface === 'desktop');
        if (verified.status === 'running') { observeRunningCodexSession(verified); return 'running' as const; }
        if (verified.locked || verified.writerLocked) return queueAfterDesktopRecheck();
        phase = 'non-goal-continuation';
        route("private-app-server", "native-owner-unavailable-and-writer-released");
        return startContinuation(verified, true);
      }
      route("desktop-queue", "native-owner-unavailable");
      await resumeDesktopConversation(home, sessionId, 'Continue if not completed', controller.signal);
      return 'continued' as const;
    }
  })().catch(error => {
    const held = error instanceof CodexRecoveryHeldError;
    recordPersistentEvent(held ? "debug" : "warning", "session-resume", held ? "Post-load recovery held" : "Post-load recovery could not be confirmed", {
      ...identity, origin, phase, goalStatus, reason: held ? error.reason : undefined, recoveryRetained: true, durationMs: Date.now() - startedAt, cancelled: controller.signal.aborted
    }, error);
    throw error;
  }).finally(() => {
    controller.abort();
    signal?.removeEventListener("abort", abort);
    if (recovering.get(key) === work) recovering.delete(key);
  });
  recovering.set(key, work);
  manualRecovery.set(work, desired => {
    const verifying = phase === 'state-verification' || phase === 'fallback-verification';
    if (verifying && desired !== connection) controller.abort(new Error('Background verification yielded to the user’s runtime choice.'));
    origin = 'user';
    return controller.signal.aborted && verifying;
  });
  return work;
}
