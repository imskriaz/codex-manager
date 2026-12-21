import * as vscode from "vscode";
import type { DashboardCodexSessionLiveState } from '../domain/dashboard/types';
import type { AccountsRepository } from "../storage";
import { getSqliteStateStore, type SqliteStateStore } from "../storage/sqliteState";
import { getCodexHomeStateKey } from "../codex/authFile";
import { getCodexManagerConfiguration, isAutoResumeEnabled, isRuntimeModuleEnabled, normalizeModelCapacityFailures, normalizeStandaloneCapacityRetryDelaySeconds } from "../infrastructure/config/extensionSettings";
import { isCodexCapacityInterruption, isCodexPermissionInterruption, isCodexQuotaInterruption, isCodexStreamRateLimit, isModelCapacityTag } from "../domain/codexSessionState";
import { getCodexSessionLiveState } from "./codexSessionLive";
import { readCodexCliSessionSummary, resolveCodexHome } from "./codexSessionResume";
import { readCodexSessionPreferences } from "./codexSessionPreferences";
import { RECOVERY_SESSION_INSPECTION_MS, resumeCodexSessionWork } from "./codexSessionRecovery";
import { subscribeDashboardRealtime } from "./dashboardRealtime";
import { recordPersistentEvent, toLogRef } from "../utils/persistentLog";
import { runCrossWindowExclusive } from "../utils/crossWindowOperations";
import { waitWithin } from "../utils/concurrency";
import { accountQuotaAvailability } from '../utils/quotaWindows';
import { isConfirmedSessionDeleted } from '../storage/sqliteSessions';
import { isExplicitSessionGoalPause } from './codexSessionGoals';

type RetryKind = 'capacity' | 'execution' | 'rate-limit';
type Retry = { sessionId: string; streamId: string; attempts: number; due: number; kind?: RetryKind; automaticStreamId?: string };
const NAMESPACE = "standalone-capacity-retry";
const DEFAULT_RETRY_LIMIT = 4;
const MAX_RUNNABLE_RETRIES = 128;
const HELD = Number.MAX_SAFE_INTEGER;
const retryLimit = (kind: RetryKind | undefined) => kind === 'capacity'
  ? Math.max(DEFAULT_RETRY_LIMIT, normalizeModelCapacityFailures(getCodexManagerConfiguration().get<number>('modelCapacityFailureCount', 3)))
  : DEFAULT_RETRY_LIMIT;
const retryDelayMs = (attempts: number) => normalizeStandaloneCapacityRetryDelaySeconds(
  getCodexManagerConfiguration().get<number>('standaloneCapacityRetryDelaySeconds', 5)
) * 1000 * 2 ** Math.min(attempts, DEFAULT_RETRY_LIMIT - 1);

function rateLimitDue(detail: string, now: number): number {
  const deadline = /try again at (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC)/i.exec(detail)?.[1];
  const parsed = deadline ? Date.parse(deadline) : NaN;
  if (/try again (?:at|in)\b|retry[-_ ]after/i.test(detail) && !Number.isFinite(parsed)) return HELD;
  return Math.max(now + 5_000, Number.isFinite(parsed) ? parsed : 0);
}

function runnableRetryKeys(store: SqliteStateStore, home: string, due: number): string[] {
  const homeKey = getCodexHomeStateKey(home);
  return store.prepare(`SELECT key FROM state WHERE namespace=? AND key>=? AND key<?
    AND json_type(value, '$.attempts')='integer' AND json_extract(value, '$.attempts')>=0
    AND json_extract(value, '$.attempts') < CASE WHEN json_extract(value, '$.kind')='capacity' THEN ? ELSE ? END
    AND json_type(value, '$.due') IN ('integer', 'real') AND json_extract(value, '$.due')<=?
    ORDER BY json_extract(value, '$.due'), key LIMIT ?`)
    .all(NAMESPACE, `${homeKey}:`, `${homeKey};`, retryLimit('capacity'), DEFAULT_RETRY_LIMIT, due, MAX_RUNNABLE_RETRIES)
    .map(row => String(row['key']));
}

/** Continue verified interrupted work without requiring a reload. */
export function registerStandaloneCapacityRetry(
  context: vscode.ExtensionContext,
  repo: AccountsRepository,
  canUseAccount: (id: string) => boolean
): void {
  let disposed = false,
    busy = false;
  const active = new Set<string>();
  const ownedStreams = new Set<string>();
  let lastPostponedLog = -Infinity;
  const controller = new AbortController();
  const enabled = () => {
    const config = getCodexManagerConfiguration();
    return config.get<boolean>("cliIntegrationEnabled", false) && isRuntimeModuleEnabled('codex');
  };
  const capacityEnabled = () => getCodexManagerConfiguration().get<boolean>('modelCapacityAutoSwitchEnabled', true) &&
    getCodexManagerConfiguration().get<boolean>('autoSwitchEnabled', true);
  const classifyFailure = (message: string): RetryKind | undefined => {
    if (isCodexQuotaInterruption(message)) return undefined;
    if (isCodexCapacityInterruption(message)) return capacityEnabled() ? 'capacity' : undefined;
    if (isCodexStreamRateLimit(message)) return 'rate-limit';
    return isCodexPermissionInterruption(message) ? 'execution' : undefined;
  };
  const failureDetail = (state: DashboardCodexSessionLiveState) =>
    JSON.stringify([state.error, state.messages?.filter(item => item.kind === 'error' && item.status !== 'inProgress' && item.status !== 'interrupted')]);
  const retryKind = (state: DashboardCodexSessionLiveState): RetryKind | undefined => {
    if (state.status !== 'failed' && state.status !== 'disconnected') return;
    const detail = failureDetail(state);
    if (isCodexQuotaInterruption(detail) || isCodexCapacityInterruption(detail)) return classifyFailure(detail);
    if (isCodexStreamRateLimit(detail)) return state.status === 'failed' && state.turnId ? 'rate-limit' : undefined;
    return state.status === 'disconnected' ? 'execution' : classifyFailure(detail);
  };
  const notice = (level: "info" | "warning", message: string) =>
    recordPersistentEvent(level, 'standalone-recovery', message);
  const key = (home: string, id: string) => `${getCodexHomeStateKey(home)}:${id}`;
  const stop = subscribeDashboardRealtime((message) => {
    if (disposed || message.type !== "dashboard:codex-session-live" || message.state.deviceId || message.state.provider === 'claude') return;
    const state = message.state,
      store = getSqliteStateStore();
    if (!store) return;
    const home = resolveCodexHome(), recordKey = key(home, state.sessionId);
    try {
      let previous = store.get<Retry>(NAMESPACE, recordKey);
      if (state.status === "running" && active.has(state.sessionId)) {
        ownedStreams.add(state.streamId);
        if (ownedStreams.size > 512) ownedStreams.delete(ownedStreams.values().next().value!);
        if (previous) {
          previous = { ...previous, automaticStreamId: state.streamId };
          store.set(NAMESPACE, recordKey, previous);
        }
      }
      if (
        state.status === "completed" ||
        state.status === "cancelled" ||
        (state.status === "running" && !active.has(state.sessionId) && !ownedStreams.has(state.streamId) &&
          previous?.automaticStreamId !== state.streamId && !(previous?.due === HELD && !previous.automaticStreamId))
      ) {
        if (previous) recordPersistentEvent("debug", "standalone-recovery", "Turn recovery retry cancelled", {
          sessionRef: toLogRef(state.sessionId), reason: state.status === "running" ? "new-turn-started" : state.status,
          previousDueAt: previous.due === HELD ? undefined : previous.due, attempts: previous.attempts
        });
        store.set(NAMESPACE, recordKey, undefined);
        return;
      }
      const kind = retryKind(state);
      if (!enabled() || !kind) return;
      if (previous?.streamId === state.streamId) return;
      const attempts = previous?.attempts ?? 0;
      const limit = retryLimit(kind);
      if (attempts >= limit) {
        notice("warning", "Standalone recovery retry limit reached. Review the session before resuming manually.");
        return;
      }
      const now = Date.now();
      const due = kind === 'rate-limit' ? rateLimitDue(failureDetail(state), now) : now + retryDelayMs(attempts);
      const saved = store.transaction(() => {
        const runnable = runnableRetryKeys(store, home, HELD - 1);
        if (runnable.length >= MAX_RUNNABLE_RETRIES && !runnable.includes(recordKey)) return false;
        store.set(NAMESPACE, recordKey, {
          sessionId: state.sessionId,
          streamId: state.streamId,
          attempts,
          kind,
          due
        });
        return true;
      });
      if (!saved) {
        notice("warning", "Standalone recovery queue is full. Resume this session manually.");
        return;
      }
      recordPersistentEvent("debug", "standalone-recovery", due === HELD ? "Turn recovery held" : "Turn recovery retry scheduled", {
        sessionRef: toLogRef(state.sessionId), turnRef: toLogRef(state.turnId), streamRef: toLogRef(state.streamId),
        trigger: kind, attempt: attempts + 1, limit,
        reason: due === HELD ? "provider-retry-delay-unverified" : kind !== 'rate-limit' ? "configured-exponential-backoff" :
          due > now + 5_000 ? "provider-retry-deadline" : "minimum-rate-limit-delay",
        delayMs: due === HELD ? undefined : due - now, dueAt: due === HELD ? undefined : due
      });
      notice(
        "info",
        due === HELD ? 'The provider reported a retry delay that could not be verified. Automatic recovery is on hold.' :
          `The turn was interrupted. Recovery can retry in ${Math.ceil((due - Date.now()) / 1000)}s (${attempts + 1}/${limit}).`
      );
    } catch (error) {
      notice(
        "warning",
        `Capacity retry could not be saved. ${error instanceof Error ? error.message : "Storage unavailable."}`
      );
    }
  });
  const run = async () => {
    if (disposed || busy || !enabled()) return;
    busy = true;
    try {
      const store = getSqliteStateStore();
      if (!store) return;
      const home = resolveCodexHome();
      for (const recordKey of runnableRetryKeys(store, home, Date.now())) {
        const retry = store.get<Retry>(NAMESPACE, recordKey);
        if (
          !retry ||
          !Number.isSafeInteger(retry.attempts) ||
          retry.attempts < 0 ||
          retry.attempts >= retryLimit(retry.kind) ||
          retry.due > Date.now()
        )
          continue;
        await runCrossWindowExclusive(
          `model-capacity:${home}`,
          "Standalone execution recovery",
          async leaseSignal => {
            const runSignal = AbortSignal.any([controller.signal, leaseSignal]);
            if (disposed || !enabled() || resolveCodexHome() !== home) return;
            const current = store.get<Retry>(NAMESPACE, recordKey);
            if (!current || current.streamId !== retry.streamId || current.attempts !== retry.attempts) return;
            const preference = readCodexSessionPreferences(home, [retry.sessionId]).get(retry.sessionId);
            const live = getCodexSessionLiveState(retry.sessionId);
            if (retry.kind === 'rate-limit' && !live) {
              store.set(NAMESPACE, recordKey, { ...retry, due: HELD });
              notice('warning', 'Rate-limit recovery is on hold because the previous turn could not be verified after restart.');
              return;
            }
            if (
              (current.kind === 'capacity' || !current.kind && !live) && !capacityEnabled() ||
              preference?.manualStop ||
              preference?.autoResume === false ||
              (!isAutoResumeEnabled() && preference?.autoResume !== true) ||
              (live &&
                (!retryKind(live) || current.kind === 'rate-limit' && retryKind(live) !== 'rate-limit' ||
                  live.streamId !== retry.streamId))
            ) {
              store.set(NAMESPACE, recordKey, undefined);
              return;
            }
            const account = (
              await waitWithin(repo.listAccounts(), 5000, "Retry account inspection timed out.", runSignal)
            ).find((item) => item.isActive);
            if (!account || account.enabled === false || !canUseAccount(account.id) || account.resetCreditAttempt || account.tags?.some(isModelCapacityTag) || accountQuotaAvailability({ ...account, quotaError: undefined }) === 'exhausted') return;
            const session = await waitWithin(
              readCodexCliSessionSummary(retry.sessionId, home, false),
              RECOVERY_SESSION_INSPECTION_MS,
              "Retry session inspection timed out.",
              runSignal
            );
            if (disposed || !enabled() || resolveCodexHome() !== home || !canUseAccount(account.id)) return;
            const latestPreference = readCodexSessionPreferences(home, [retry.sessionId]).get(retry.sessionId);
            if (
              latestPreference?.manualStop || isExplicitSessionGoalPause(home, retry.sessionId) ||
              latestPreference?.autoResume === false ||
              (!isAutoResumeEnabled() && latestPreference?.autoResume !== true)
            ) {
              store.set(NAMESPACE, recordKey, undefined);
              return;
            }
            if (isConfirmedSessionDeleted(store, home, retry.sessionId)) {
              store.set(NAMESPACE, recordKey, undefined);
              return;
            }
            if (!session) return;
            if (
              session.archived ||
              session.subAgent ||
              session.parentSessionId ||
              session.goal?.status === "complete" ||
              (session.goal?.status === "paused" && !session.interrupted)
            ) {
              store.set(NAMESPACE, recordKey, undefined);
              return;
            }
            if (session.status === 'unknown' || session.goal === undefined || !session.goal && session.interrupted === undefined) return;
            if (!session.goal && !session.interrupted) {
              store.set(NAMESPACE, recordKey, undefined);
              return;
            }
            const originalFirst = getCodexManagerConfiguration().get<string>('autoResumeRuntime', 'original-first') !== 'standalone';
            const nativeSurface = originalFirst && (session.sessionSurface === 'desktop' || session.sessionSurface === 'vscode') ? session.sessionSurface : undefined;
            if (session.status !== "idle" || session.locked && !nativeSurface) return;
            const pending = store.get<Retry>(NAMESPACE, recordKey);
            const latestLive = getCodexSessionLiveState(retry.sessionId);
            if (!pending || pending.streamId !== retry.streamId || pending.attempts !== retry.attempts ||
                current.kind === 'capacity' && !capacityEnabled() ||
                latestLive && (latestLive.streamId !== retry.streamId || !retryKind(latestLive) ||
                  current.kind === 'rate-limit' && retryKind(latestLive) !== 'rate-limit')) return;
            runSignal.throwIfAborted();
            store.set(NAMESPACE, recordKey, {
              ...retry,
              attempts: retry.attempts + 1,
              // Dispatch may succeed before a crash or timeout; only new failure evidence can re-arm it.
              due: HELD
            });
            active.add(retry.sessionId);
            const connection = nativeSurface || originalFirst && vscode.env.appHost !== 'node' && vscode.extensions.getExtension('openai.chatgpt') ? 'native' : 'private';
            const details = {
              sessionRef: toLogRef(retry.sessionId), failedStreamRef: toLogRef(retry.streamId), trigger: retry.kind,
              attempt: retry.attempts + 1, dueAt: retry.due, originalRuntime: session.sessionSurface ?? "unknown",
              mode: originalFirst ? "original-first" : "standalone", connection
            };
            recordPersistentEvent("debug", "standalone-recovery", "Turn recovery retry dispatching", details);
            try {
              const outcome = await waitWithin(
                nativeSurface ? resumeCodexSessionWork(retry.sessionId, runSignal, 'automatic', 'native', nativeSurface)
                  : resumeCodexSessionWork(retry.sessionId, runSignal, 'automatic', connection),
                RECOVERY_SESSION_INSPECTION_MS + 30_000,
                "Capacity retry was not confirmed. Review the session before retrying.",
                runSignal
              );
              recordPersistentEvent("debug", "standalone-recovery", "Turn recovery retry settled", { ...details, outcome });
              if (outcome === "idle") {
                if (store.get<Retry>(NAMESPACE, recordKey)?.streamId === retry.streamId) store.set(NAMESPACE, recordKey, undefined);
              }
              else {
                const latest = store.get<Retry>(NAMESPACE, recordKey);
                if (latest?.streamId === retry.streamId) store.set(NAMESPACE, recordKey, { ...latest, due: HELD });
                notice("info", "Standalone recovery started.");
              }
            } catch (error) {
              const latest = store.get<Retry>(NAMESPACE, recordKey);
              if (latest?.streamId !== retry.streamId) return;
              const kind = classifyFailure(String(error));
              if (kind && kind !== 'rate-limit') {
                const delayMs = retryDelayMs(latest.attempts);
                const dueAt = Date.now() + delayMs;
                store.set(NAMESPACE, recordKey, { ...latest, kind, due: dueAt });
                recordPersistentEvent("debug", "standalone-recovery", "Turn recovery retry rescheduled", {
                  ...details, trigger: kind, reason: "retryable-continuation-failure", delayMs, dueAt
                }, error);
              } else {
                notice(
                  "warning",
                  `Capacity recovery was not confirmed; it was not replayed. ${error instanceof Error ? error.message : "Check the session."}`
                );
              }
            } finally {
              active.delete(retry.sessionId);
            }
          },
          { background: true }
        ).catch(error => {
          // A busy lease or an unreadable session must not block other retries.
          if (Date.now() - lastPostponedLog < 30_000) return;
          lastPostponedLog = Date.now();
          console.warn("[codexManager] capacity retry postponed", error);
        });
      }
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(() => {
    void run().catch((error) => console.warn("[codexManager] capacity retry postponed", error));
  }, 1000);
  timer.unref?.();
  context.subscriptions.push({
    dispose: () => {
      disposed = true;
      controller.abort();
      clearInterval(timer);
      stop();
    }
  });
}
