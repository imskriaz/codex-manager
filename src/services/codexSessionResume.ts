import { providerConversation, saveProviderConversation, nativeSessionId, routedSessionId, presentProviderSessions, presentProviderSummary, providerHistoryPage, withNativeSession, providerRoutingSuppressed } from './sessionProviders';
import { hydrateSessionImages, referenceSessionImages } from './codexSessionImages';
import { providerCanContinue } from './providerAccounts';
import { hasAccountRows, readAccountIndex } from '../storage/sqliteAccounts';
import { activeApiAccount, apiAccountIdentity, hasApiAccountRuntime, withApiAccountRuntime } from './apiAccounts';
import { DEFAULT_CODEX_FALLBACK_MODEL_IDS, codexFallbackModels, parseCodexFallbackModelIds } from '../domain/codexModelFallback';
import { readCodexFallbackCatalog, rememberDiscoveredCodexModels } from './codexFallbackCatalog';
import { readSessionPlan, sessionPlanMessage } from '../domain/sessionPlan';
import { matchesCodexSessionAccess } from '../domain/codexSessionAccess';
import { readWorkspaceProjects, workspaceProjectLabels, hiddenWorkspaceProjectPaths } from './workspaceProjects';
import { syncCodexSessionAccess } from './codexSessionAccessSync';
import { deleteCodexSessionFromStorage } from './codexSessionStorageDelete';
import { readSavedCodexSessionAccess, saveCodexSessionAccess } from './codexSessionAccessState';
import { reviewCodexHookTrust } from './codexHookTrust';
import { bindStandaloneQuotaDispatch, captureStandaloneQuotaLaunch, hasPendingStandaloneQuotaRecovery, isDedicatedStandaloneQuotaHome, readStandaloneQuotaAuth, readStandaloneQuotaRecoveryState, recordStandaloneQuotaFailure, rememberStandaloneQuotaOrigin } from './standaloneQuotaState';
import { parseCodexSessionAccess, recordedCodexSandboxPolicy, codexSessionAccessPolicy, type CodexSessionAccess } from '../domain/codexSessionAccess';
import { coalesceSessionQuestionMessages, readSessionQuestions } from '../domain/sessionQuestions';
import { cliChatMessageKey, parseCodexTokenUsage } from '../domain/codexSessionLive';
import { readNativeCapacityRetry, readNativeResponseRetry } from './codexNativeCapacityLog';
import { sqliteConfiguration } from "../storage/sqliteContext";
import { clearExplicitSessionGoalPause, isExplicitSessionGoalPause, markExplicitSessionGoalPause, readCodexSessionGoals } from "./codexSessionGoals";
import { getCodexHomeStateKey } from "../codex/authFile";
import { CODEX_GOAL_CONTINUE_PROMPT, isCodexCapacityInterruption, isCodexPermissionInterruption, isCodexQuotaInterruption, isCodexSessionInspectionNotice, isCodexStreamRateLimit } from "../domain/codexSessionState";
import { getNativeCodexSessionAccess, updateNativeCodexSessionAccess, getNativeCodexSessionTurnId, getNativeCodexSessionRunning, readNativeCodexSessionRunning, startNativeCodexSessionTurn, cancelNativeCodexSessionTurn, steerNativeCodexSessionTurn, waitForNativeCodexSessionReady } from "./codexNativeSessionStatus";
import { getOwnerBridgeState, readOwnerBridgeState, shareManagerTurn } from './codexOwnerBridge';
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { execFile, spawn } from "child_process";
import { createHash, randomUUID } from "crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { readSubAgentMetadata, type SubAgentMetadata } from "../domain/sessionSource";
import { MAX_CHAT_ATTACHMENTS, MAX_CHAT_ATTACHMENT_BYTES, MAX_CHAT_WIRE_BYTES, needsChatAttachmentFiles, prepareChatInput, readChatTextAttachments, withoutChatTextAttachments, type ChatAttachment } from "../domain/chatAttachments";
import { appServerChatInput, materializeChatAttachments } from "./codexChatAttachments";
import { saveCodexAttachmentFiles, adoptCodexAttachmentFiles } from './projectTaskAttachments';
import { CodexAppServerRpc, CodexAppServerTurnInterruptedError, CodexAppServerDisconnectedError, type AppServerTransport } from "./codexAppServerRpc";
import { attachCodexAppServerPrompts, autoApprovePendingCodexPrompts, cancelCodexAppServerPrompts, listPendingCodexAppServerPrompts } from "./codexAppServerPrompts";
import { getCodexSessionLiveState, reserveCodexSessionLive } from "./codexSessionLive";
import { readCachedSessionDisplayStatuses, recordNativeSessionStatus, recordSessionLive } from "./sessionRecording";
import { publishDashboardRealtime } from "./dashboardRealtime";
import { readRunningTurnRows, saveRunningTurnRows, readSessionDiscovery, saveSessionDiscovery, readSessionStatuses, readSessionCatalogue, saveSessionCatalogue, invalidateSessionCatalogue, isSessionCatalogueGenerationCurrent, removeDeletedSessionCache, isConfirmedSessionDeleted } from "../storage/sqliteSessions";
import type {
  DashboardCliComposerConfig,
  DashboardCliSessionMessage,
  DashboardCliSessionSummary,
  DashboardCliSandboxMode, DashboardCodexSessionLiveState
} from "../domain/dashboard/types";
import { runCrossWindowExclusive, runCrossWindowSharedRead, sharedResourceKey } from "../utils/crossWindowOperations";
import { recordPersistentEvent, runWithDebugOperation, toLogRef } from "../utils/persistentLog";
import { recordSessionInitiator, withSessionInitiator } from "./officeAudit";
import { readSafeFileSnapshot, SafeFileReadTimeoutError } from "../utils/safeFileReads";
import { getCodexManagerStorageRoot } from "../utils/storageRoot";
import { createSharedInspection, runWithConcurrencyLimit, waitWithin } from "../utils/concurrency";
import { getSqliteStateStore, hasSqliteStateFile, readSqliteStateFile, sqliteStoreForFile } from "../storage/sqliteState";
import { normalizeNativePath } from "../utils/nativePaths";
import { readQueuedCodexSessionPreferences, readCodexSessionPreferences, readCodexSessionTitleOverrides, writeCodexSessionPreference, writeCodexSessionTitleOverride, reconcileCodexSessionTitles, markCodexSessionManualStop, clearCodexSessionManualStop, retireCodexSessionQueue } from "./codexSessionPreferences";
import { getCodexManagerConfiguration, isAutoResumeEnabled } from "../infrastructure/config/extensionSettings";
import { isSessionQueuePriority } from '../domain/sessionQueuePriority';
import { sendCodexQuestionReply } from './codexQuestionReply';
import { bundledCodexCli, discoverBundledCodexCli, managedCodexCli, resolveCodexNpmBinary } from './codexCliRuntime';
import { discoverClaudeModels } from './claudeCliRuntime';
import { CodexGoalStartUnconfirmedError } from '../domain/codexGoalStart';
import { isRuntimeModuleEnabled, assertRuntimeModuleEnabled } from '../infrastructure/config/extensionSettings';
import { discoverAntigravityModels } from './antigravityCliRuntime';
import * as antigravity from './antigravitySessions';
import { normalizeWorkspaceModel, providerForWorkspaceModel } from '../domain/dashboard/workspaceSessionProviders';
import * as claude from './claudeSessions';

const CODEX_EXTENSION_ID = "openai.chatgpt";
const CODEX_CONVERSATION_VIEW_TYPE = "chatgpt.conversationEditor";
const CODEX_CONVERSATION_SCHEME = "openai-codex";
const CODEX_CONVERSATION_AUTHORITY = "route";
const SESSION_INDEX_FILE = "session_index.jsonl";
const RUNNING_TURNS_FILE = "codex-manager-running-turns.json";
const SESSION_DIRECTORY = "sessions";
const SESSION_LOCK_DIRECTORY = "thread-writer-locks";
const MAX_SESSION_INDEX_BYTES = 5 * 1024 * 1024;
const MAX_SESSION_TRANSCRIPT_READ_BYTES = MAX_CHAT_WIRE_BYTES;
const MAX_VISIBLE_CLI_SESSIONS = 10_000;
const SESSION_TRANSCRIPT_DETAIL_LIMIT = 200;
const MAX_VISIBLE_SESSION_MESSAGES = 250;
const MAX_TRANSCRIPT_CACHE_BYTES = 8 * 1024 * 1024;
const MAX_SESSION_MESSAGE_CHARS = 12_000;
const MAX_SESSION_IMAGE_BYTES = MAX_CHAT_ATTACHMENT_BYTES;

const MAX_SESSION_SCAN_ENTRIES = 10_000;
const MAX_MODELS_CACHE_BYTES = 5 * 1024 * 1024;
const MAX_CONFIG_BYTES = 1024 * 1024;
const MAX_CLI_PROMPT_CHARS = 64_000;
const CLI_TURN_TIMEOUT_MS = 15 * 60 * 1000;
const QUIET_NATIVE_TURN_CHECK_MS = 60_000;
export const SESSION_DISCOVERY_RETRY_GAP_MS = 30_000;
const MAX_TRACKED_CLI_TURNS = 30;
const MAX_RUNNING_TURNS_BYTES = 256 * 1024;
const APP_SERVER_REQUEST_TIMEOUT_MS = 30_000;
const APP_SERVER_MODEL_LIST_TIMEOUT_MS = 5_000;
const CLI_AVAILABILITY_TIMEOUT_MS = 10_000;
const CLI_AVAILABILITY_CACHE_TTL_MS = 60_000;
const CLI_UNAVAILABLE_CACHE_TTL_MS = 5_000;
const CLI_MODEL_LIST_CACHE_TTL_MS = 60_000;
const CLI_MODEL_LIST_FAILURE_TTL_MS = 5_000;
export const SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const editorOpens = new Map<string, Promise<void>>();
const catalogueRefreshes = new Map<string, Promise<DashboardCliSessionSummary[]>>();
// Codex model IDs may be provider-qualified (for example 9router's
// `cx/gpt-5.2-codex`). They are passed as argv values, never shell text.
const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._:/-]{0,127}$/i;
const REASONING_EFFORT_PATTERN = /^(minimal|low|medium|high|xhigh|max|ultra)$/;
const recentNewSessions = new Map<string, { home: string; summary: DashboardCliSessionSummary; text: string }>();
function getRecentNewSession(id: string, home = resolveCodexHome()) {
  const recent = recentNewSessions.get(id);
  return recent?.home === path.resolve(home) ? recent : undefined;
}
const newSessionFailures = new Map<string, Error>();
const activeAppServerTurns = new Map<string, { home: string; rpc: CodexAppServerRpc; turnId?: string; unshare?: () => void; cancelRequested?: boolean; cancelConfirmed?: boolean; stop?: Promise<boolean> }>();
function isAppServerTurnCancelled(sessionId: string): boolean {
  const active = activeAppServerTurns.get(sessionId);
  return active?.cancelConfirmed === true || (active?.cancelRequested === true && !active.turnId);
}
export function isAppServerTurnSettling(home: string, sessionId: string): boolean {
  const active = activeAppServerTurns.get(sessionId);
  const live = active?.turnId && active.home === path.resolve(home) ? getCodexSessionLiveState(sessionId) : undefined;
  return Boolean(live && live.turnId === active?.turnId && !["starting", "running"].includes(live.status));
}
const activeNativeTurns = new Map<string, { home: string; turnId: string; streamId: string; stop?: Promise<boolean>; cancelled?: boolean }>();
const nativeTurnObservers = new Map<string, { turnId?: string; cancelled?: boolean }>();
const observedNativeStops = new Map<string, Promise<boolean>>();
const maintenanceConnection = new AsyncLocalStorage<{ home: string; ids: Set<string>; rpc?: Promise<CodexAppServerRpc> }>();
const appServerTransport = new AsyncLocalStorage<AppServerTransport>();

export function withCodexAppServerTransport<T>(transport: AppServerTransport, task: () => Promise<T>): Promise<T> {
  return appServerTransport.run(transport, task);
}

export function browserCodexAppServerTransport(): AppServerTransport {
  return process.platform === "win32" ? "websocket" : "proxy";
}

export function shouldFallbackToLocalCodexCli(error: unknown, preferred: AppServerTransport): boolean {
  if (preferred === "stdio") return false;
  if (error instanceof Error && error.name === "CodexAppServerShutdownUnconfirmedError") return false;
  const message = error instanceof Error ? error.message : String(error);
  return /app-server|daemon|proxy|websocket|connect|exited|unavailable|did not start|closed/i.test(message);
}

async function openCodexAppServer(executable: Parameters<typeof CodexAppServerRpc.open>[0], cwd: string, signal?: AbortSignal): Promise<CodexAppServerRpc> {
  const preferred = appServerTransport.getStore() ?? (vscode.env.appHost === 'node' ? browserCodexAppServerTransport() : "stdio");
  try {
    return await CodexAppServerRpc.open(executable, cwd, signal, preferred);
  } catch (error) {
    signal?.throwIfAborted();
    if (!shouldFallbackToLocalCodexCli(error, preferred)) throw error;
    recordPersistentEvent("warning", "codex-runtime", "Official Codex app-server unavailable; retrying through the local CLI", {
      preferredTransport: preferred,
      fallbackTransport: "stdio"
    }, error);
    return CodexAppServerRpc.open(executable, cwd, signal, "stdio");
  }
}

async function openSessionWriter(executable: Parameters<typeof CodexAppServerRpc.open>[0], cwd: string, home: string, signal?: AbortSignal) {
  if (activeApiAccount('openai') || !await isDedicatedStandaloneQuotaHome(home))
    return { rpc: await openCodexAppServer(executable, cwd, signal), auth: undefined };
  const auth = await readStandaloneQuotaAuth(home).catch(() => undefined);
  const rpc = await CodexAppServerRpc.open({
    ...executable, prefixArgs: [...executable.prefixArgs, '-c', 'cli_auth_credentials_store=file']
  }, cwd, signal, 'stdio');
  return { rpc, auth: auth && await captureStandaloneQuotaLaunch(home, rpc) === auth ? auth : undefined };
}

/** Reuse one native process for a bounded cleanup job, never for session turns. */
export async function withCodexSessionMaintenance<T>(ids: string[], task: () => Promise<T>): Promise<T> {
  ids.forEach(validateSessionId);
  const context = { home: resolveCodexHome(), ids: new Set(ids), rpc: undefined as Promise<CodexAppServerRpc> | undefined };
  return maintenanceConnection.run(context, async () => {
    const store = getSqliteStateStore();
    writerLockProbes.delete(path.join(context.home, SESSION_LOCK_DIRECTORY));
    if (store) invalidateSessionCatalogue(store, context.home);
    try { return await task(); }
    finally {
      if (context.rpc) await context.rpc.then(rpc => rpc.close(), () => undefined);
      if (store) invalidateSessionCatalogue(store, context.home);
    }
  });
}

function ownedNativeTurn(home: string, id: string) {
  const turn = activeNativeTurns.get(id);
  return turn?.home === path.resolve(home) ? turn : undefined;
}

function releaseManagerTurn(id: string): void {
  const owner = activeAppServerTurns.get(id);
  owner?.unshare?.();
  activeAppServerTurns.delete(id);
  if (owner) writerLockProbes.delete(path.join(owner.home, SESSION_LOCK_DIRECTORY));
}

function publishManagerTurn(id: string, turnId: string): void {
  const owner = activeAppServerTurns.get(id);
  if (!owner) return;
  owner.unshare?.();
  owner.turnId = turnId;
  const current = () => activeAppServerTurns.get(id) === owner && owner.turnId === turnId &&
    !owner.cancelRequested && !isAppServerTurnSettling(owner.home, id) && path.resolve(resolveCodexHome()) === owner.home;
  void shareManagerTurn(owner.home, id, turnId, current, async input => {
    if (!current() || readCodexSessionPreferences(owner.home, [id]).get(id)?.manualStop)
      throw new Error('The active Codex turn changed or is stopping.');
    return owner.rpc.request('turn/steer', { threadId: id, expectedTurnId: turnId, input });
  }).then(close => {
    if (current()) owner.unshare = close;
    else close();
  }).catch(error => recordPersistentEvent('warning', 'session-send', 'Other Manager windows cannot steer this turn', { sessionRef: toSessionLogRef(id) }, error));
}

function ownsSessionTurn(home: string, id: string): boolean {
  return activeAppServerTurns.get(id)?.home === path.resolve(home) || Boolean(ownedNativeTurn(home, id));
}

function steerableSessionTurn(home: string, id: string): string | undefined {
  const privateTurn = activeAppServerTurns.get(id);
  if (privateTurn) return privateTurn.home !== path.resolve(home) || privateTurn.cancelRequested ? undefined : privateTurn.turnId;
  const native = ownedNativeTurn(home, id);
  if (native?.stop) return undefined;
  return getNativeCodexSessionTurnId(home, id);
}

function canStopSessionTurn(home: string, id: string): boolean {
  return ownsSessionTurn(home, id) || (!getOwnerBridgeState(home, id)?.owner.manager && getNativeCodexSessionRunning(home, id) === true);
}

function nativeTurnStarted(home: string, id: string, turnId: string, surface: 'vscode' | 'desktop' = 'desktop'): void {
  rememberSessionRuntime(home, id, surface);
  activeNativeTurns.set(id, { home: path.resolve(home), turnId, streamId: randomUUID() });
  recordPersistentEvent("info", "session-turn", "Official native turn accepted", {
    sessionRef: toSessionLogRef(id), turnRef: toSessionLogRef(turnId), runtime: surface, transport: "official-native"
  });
  publishNativeTurnState(home, id, "running", turnId);
}

function publishNativeTurnState(home: string, sessionId: string, status: "running" | "completed" | "cancelled" | "failed" | "disconnected", turnId?: string, streamId?: string, error?: string, capacityRetry: boolean | number = false): void {
  if (home !== resolveCodexHome()) return;
  let updatedAt = Date.now();
  let previous: DashboardCodexSessionLiveState | undefined;
  try { previous = getCodexSessionLiveState(sessionId); updatedAt = Math.max(updatedAt, (previous?.updatedAt ?? 0) + 1); }
  catch (error) { recordPersistentEvent("debug", "session-resume", "Earlier live state unavailable for native update", { sessionRef: toSessionLogRef(sessionId) }, error); }
  const currentStreamId = streamId ?? ownedNativeTurn(home, sessionId)?.streamId ?? randomUUID();
  const messages: DashboardCliSessionMessage[] = capacityRetry ? [{ id: `${turnId ?? currentStreamId}-capacity-retry-${capacityRetry}`, kind: 'error', title: 'Retry attempt', text: 'Selected model is at capacity. Codex is retrying. You can stop this turn and choose another model.', status: 'inProgress' }] : [];
  const state = { sessionId, streamId: currentStreamId, sequence: previous?.streamId === currentStreamId ? previous.sequence + 1 : 1, status, turnId, updatedAt, messages, ...(error ? { error } : {}) };
  try { recordSessionLive(state); }
  catch (error) { recordPersistentEvent("warning", "session-resume", "Native update could not be saved", { sessionRef: toSessionLogRef(sessionId) }, error); }
  publishDashboardRealtime({ type: "dashboard:codex-session-live", state });
}
let cliAvailabilityCache: { key: string; available: boolean; checkedAt: number } | undefined;
let cliAvailabilityProbe: Promise<boolean> | undefined;
let cliAvailabilityProbeKey: string | undefined;
let cliModelListCache:
  { codexHome: string; models: DashboardCliComposerConfig["models"]; fetchedAt: number } | undefined;
let cliModelListProbe: Promise<DashboardCliComposerConfig["models"]> | undefined;
let cliModelListProbeHome: string | undefined;
type CliTranscriptContext = { turnId?: string; model?: string; sessionMetadataSeen?: boolean; inheritedRecordsRemaining?: number; awaitingChildStart?: boolean };
type CliTranscriptMessageCache = {
  size: number;
  mtimeMs: number;
  offset: number;
  remainder: Buffer;
  nextSequence: number;
  messages: DashboardCliSessionMessage[];
  windowed: boolean;
  turnContext: CliTranscriptContext;
};
type CliTranscriptReadResult = {
  messages: DashboardCliSessionMessage[];
  transcriptBytes: number;
  bytesRead: number;
  cacheHit: boolean;
  partialLine: boolean;
  windowed: boolean;
};
const cliTranscriptMessageCache = new Map<string, CliTranscriptMessageCache & { retainedBytes: number }>();
const cliTranscriptMetadataCache = new Map<
  string,
  {
    projectPath?: string;
    sessionSurface?: DashboardCliSessionSummary["sessionSurface"];
    subAgent?: boolean;
    parentSessionId?: string;
    agentName?: string;
    expiresAt: number;
  }
>();
const CLI_TRANSCRIPT_METADATA_CACHE_TTL_MS = 60_000;
// Summary and message reads commonly arrive together. Reusing the bounded
// directory index avoids rescanning a large session tree for each read while
// keeping new transcripts visible after a short refresh window.
const CLI_TRANSCRIPT_PATH_CACHE_TTL_MS = 3_000;
const cliTranscriptPathCache = new Map<string, { checkedAt: number; signature: string; complete: boolean; covered: Set<string>; paths: Map<string, string> }>();
let cliExecutableCache: { signature: string; executable: CodexCliExecutable; resolvedAt: number } | undefined;

export class CodexCliTurnCancelledError extends Error {
  constructor() {
    super("Codex stopped this turn before it completed.");
    this.name = "CodexCliTurnCancelledError";
  }
}

export type TrackedCliTurn = {
  id: string;
  projectPath: string;
  startedAt: number;
  ownerPid?: number;
  childPid?: number;
  observedRunning?: boolean;
};

type CliSessionIndexEntry = { id: string; thread_name?: string; updated_at?: string };

/** Read local Codex session metadata without resuming or subscribing to a thread. */
export async function readCodexCliSessions(codexHome = resolveCodexHome(), limit = MAX_VISIBLE_CLI_SESSIONS, force = false): Promise<DashboardCliSessionSummary[]> {
  const native = path.resolve(codexHome) === path.resolve(resolveCodexHome()) ? [...claude.listClaudeSessions(), ...antigravity.listAntigravitySessions()] : [];
  const sessions = [...await readCodexOnlySessions(codexHome, limit, force), ...native];
  return providerRoutingSuppressed() ? sessions : presentProviderSessions(sessions);
}

async function readCodexOnlySessions(
  codexHome = resolveCodexHome(),
  limit = MAX_VISIBLE_CLI_SESSIONS,
  force = false
): Promise<DashboardCliSessionSummary[]> {
  // Keep discovery local so dashboard load never starts a second app-server
  // that can compete with Codex while it is opening and replaying history.
  const store = getSqliteStateStore();
  if (!store || limit !== MAX_VISIBLE_CLI_SESSIONS) return readLocalSessionList(codexHome, limit);
  try {
    const cached = force ? undefined : readSessionCatalogue(store, codexHome);
    const generation = cached?.generation ?? invalidateSessionCatalogue(store, codexHome, force);
    const key = `${getCodexHomeStateKey(codexHome)}:${generation}`;
    const refresh = () => {
      const pending = catalogueRefreshes.get(key);
      if (pending) return pending;
      if (catalogueRefreshes.size >= 8) return Promise.reject(new Error("Session history refresh is busy. Saved history was kept; retry shortly."));
      const startedAt = Date.now();
      const work = fs.access(codexHome).then(() => readLocalSessionList(codexHome, limit, generation)).then(rows => {
        try { saveSessionCatalogue(store, codexHome, generation, rows, startedAt); }
        catch (error) { recordPersistentEvent("warning", "session-list", "Session cache could not be saved; live history remains available", undefined, error); }
        if (!isSessionCatalogueGenerationCurrent(store, codexHome, generation)) throw new Error('Sessions changed during discovery. Reading current history instead.');
        return withCurrentSessionStatuses(codexHome,rows);
      }).finally(() => { if (catalogueRefreshes.get(key) === work) catalogueRefreshes.delete(key); });
      catalogueRefreshes.set(key, work);
      void work.catch(error => {
        const superseded = error instanceof Error && error.message.startsWith("Sessions changed during discovery.");
        recordPersistentEvent(superseded ? "debug" : "warning", "session-list", "Saved history retained while discovery retries", {
          reason: superseded ? "catalogue-superseded" : "catalogue-read-failed"
        }, error);
      });
      return work;
    };
    if (!force && cached && !cached.invalidated) {
      const stale = Date.now() - cached.checkedAt >= 5_000 || cached.bootAt < Date.now() - os.uptime() * 1000 - 60_000;
      if (stale) void refresh().catch(() => undefined);
      return withCurrentSessionStatuses(codexHome,cached.rows,stale);
    }
    return await refresh();
  } catch (error) {
    recordPersistentEvent("warning", "session-list", "Session cache unavailable; reading local history", undefined, error);
    if (error instanceof Error && error.message.startsWith("Codex history storage is unavailable.")) throw error;
    return readLocalSessionList(codexHome, limit);
  }
}

function withCurrentSessionStatuses(home:string,rows:DashboardCliSessionSummary[],stale = false): DashboardCliSessionSummary[] {
  const statuses = readCachedSessionDisplayStatuses(home);
  const preferences = readCodexSessionPreferences(home, rows.map(row => row.id));
  const titles = readCodexSessionTitleOverrides(home, rows.map(row => row.id));
  const autoResume = isAutoResumeEnabled();
  return rows.map(row => {
    const preference = preferences.get(row.id);
    const decorated: DashboardCliSessionSummary = { ...row, title: titles.get(row.id) ?? row.title,
      ...(row.stopped === true || preference?.manualStop === true ? { stopped: true } : {}) };
    delete decorated.steerTurnId;
    delete decorated.autoResumeEnabled; delete decorated.queueEnabled; delete decorated.queuePriority; delete decorated.queueError;
    if (autoResume || preference?.autoResume !== undefined) decorated.autoResumeEnabled = (autoResume || preference?.autoResume === true) && preference?.autoResume !== false;
    if (preference?.queue === true) {
      decorated.queueEnabled = true;
      decorated.queuePriority = preference.priority ?? 3;
      decorated.queueError = preference.queueError ?? (preference.queueClaimedAt ? 'A queued start was not confirmed. Review the session before requeuing.' : undefined);
    }
    if (row.archived) return decorated;
    const nativeRunning = getNativeCodexSessionRunning(home, row.id);
    const current = ownsSessionTurn(home, row.id) ? "running" : nativeRunning === undefined ? statuses.get(row.id) : nativeRunning ? "running" : "idle";
    if (current === undefined && (!stale || row.status !== "running")) return decorated;
    const status = current === "starting" ? "running" : current ?? "unknown";
    if (status !== "running" && status !== "idle" && status !== "unknown") return decorated;
    const canStop = status === "running" && canStopSessionTurn(home,row.id);
    return { ...decorated,status,statusCheckedAt:Date.now(),canStop,locked:status !== "idle",
      steerTurnId: status === "running" ? steerableSessionTurn(home, row.id) : undefined,
      statusError:status === "unknown" ? row.statusError ?? "Checking saved running activity. Refresh before sending." : undefined,
      runningBy:status === "running" ? ownsSessionTurn(home, row.id) ? "Codex Manager" : "another Codex process" : undefined,
      runningSince:status === "running" ? row.runningSince : undefined,
      interrupted:status === "running" ? false : row.interrupted, stopped: status === 'running' ? false : decorated.stopped };
  });
}

async function readLocalSessionList(codexHome: string, limit: number, generation = ""): Promise<DashboardCliSessionSummary[]> {
  return runCrossWindowSharedRead(sharedResourceKey("local-session-list", [getCodexHomeStateKey(codexHome), limit, generation]), "Local session discovery", () => readLocalSessionListInternal(codexHome, limit, generation));
}

async function readLocalSessionListInternal(codexHome: string, limit: number, generation: string): Promise<DashboardCliSessionSummary[]> {
  const startedAt = Date.now();
  let statusError: string | undefined;
  const state = await readStateSessionRecords(codexHome, undefined, undefined, MAX_VISIBLE_CLI_SESSIONS, true);
  const index = await readCodexCliSessionIndex(codexHome).catch((error: unknown) => {
    if (!state.length || generation) throw error;
    statusError = `The session index is unavailable; some history may be missing. ${error instanceof Error ? error.message : String(error)}`;
    recordPersistentEvent("warning", "session-list", "Session index unavailable; reading state metadata", { reason: error instanceof Error ? error.message : String(error) });
    return [] as CliSessionIndexEntry[];
  });
  const records = new Map(state.map((record) => [record.id, record]));
  const entries = new Map(index.map((entry) => [entry.id, entry]));
  for (const record of state) entries.set(record.id, mergeSessionIndexEntry(record, entries.get(record.id)));
  const storeForCleanup = getSqliteStateStore();
  if (generation && storeForCleanup && !statusError) {
    const known = new Map((readSessionCatalogue(storeForCleanup, codexHome)?.rows ?? []).map(row => [row.id, row.title]));
    const nativeFiles = await fs.readdir(codexHome);
    const nativeStorageAvailable = nativeFiles.some(file => file === 'session_index.jsonl' || /^state_\d+\.sqlite$/.test(file));
    if (!nativeStorageAvailable && known.size) throw new Error('Codex history storage is unavailable. Saved sessions were kept; reconnect the original storage before refreshing.');
    if (nativeStorageAvailable && storeForCleanup.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_tasks'").get()) {
      const prefix = `${getCodexHomeStateKey(codexHome)}:`;
      for (const row of storeForCleanup.prepare("SELECT source,data FROM project_tasks WHERE substr(source,1,?)=? LIMIT 30000").all(prefix.length, prefix)) {
        const task = JSON.parse(String(row['data'])) as { sessionId?: string; title?: string };
        if (task.sessionId && SESSION_ID_PATTERN.test(task.sessionId)) known.set(task.sessionId, task.title ?? task.sessionId);
      }
    }
    await runWithConcurrencyLimit([...known].filter(([id]) => !entries.has(id)).slice(0,512), 8, async ([id, title]) => {
      const record = (await readStateSessionRecords(codexHome, id, undefined, 1, true))[0];
      if (record) { records.set(id, record); state.push(record); }
      entries.set(id, record ? mergeSessionIndexEntry(record, { id, thread_name: title }) : { id, thread_name: title });
    });
  }
  const runningIds = new Set(await readRunningCodexSessionIds(codexHome).catch((error: unknown) => {
    statusError = (error instanceof Error ? error.message : String(error)) || "Session inspection failed.";
    recordPersistentEvent("warning", "session-list", "Running state unavailable; showing local history", { reason: statusError });
    return [];
  }));
  for (const id of runningIds) if (!entries.has(id)) entries.set(id, { id });
  if (storeForCleanup) for (const id of entries.keys()) if (isConfirmedSessionDeleted(storeForCleanup,codexHome,id)) { entries.delete(id); runningIds.delete(id); }
  if (!entries.size) return [];
  const archivedIds = await readArchivedSessionIds(codexHome);
  for (const record of state) { if (record.archived) archivedIds.add(record.id); else if (record.archived === false) archivedIds.delete(record.id); }
  const cappedLimit = Math.max(1, Math.min(MAX_VISIBLE_CLI_SESSIONS, Math.round(limit) || MAX_VISIBLE_CLI_SESSIONS));
  const ordered = [...entries.values()].sort((a, b) => Number(runningIds.has(b.id)) - Number(runningIds.has(a.id)) || String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")));
  const child = (entry: CliSessionIndexEntry): boolean => Boolean(readSubAgentMetadata(records.get(entry.id)?.source).subAgent);
  const visibleEntries = [...ordered.filter((entry) => !child(entry) && !archivedIds.has(entry.id)).filter((entry, index) => runningIds.has(entry.id) || index < cappedLimit), ...ordered.filter((entry) => !child(entry) && archivedIds.has(entry.id)).slice(0, cappedLimit), ...ordered.filter(child).filter((entry, index) => runningIds.has(entry.id) || index < cappedLimit)];
  const detailedIds = new Set(visibleEntries.filter((entry, index) => index < SESSION_TRANSCRIPT_DETAIL_LIMIT || runningIds.has(entry.id) || !records.has(entry.id)).map(entry => entry.id));
  const transcriptPaths = await findCliSessionTranscripts(codexHome, detailedIds);
  const deleted = statusError ? [] : visibleEntries.filter(entry => !records.has(entry.id) && !transcriptPaths.has(entry.id) && !runningIds.has(entry.id)).map(entry => entry.id);
  const deletedIds = new Set(deleted);
  const goals = await readCodexSessionGoals(codexHome, visibleEntries.map(entry => entry.id));
  const summaries: DashboardCliSessionSummary[] = [];
  await runWithConcurrencyLimit(visibleEntries, 32, async (entry, index) => {
    if (deletedIds.has(entry.id)) return;
    const record = records.get(entry.id);
    if (record && !detailedIds.has(entry.id)) {
      summaries[index] = { id: entry.id, title: normalizeSessionTitle(entry.thread_name, entry.id), projectPath: record.cwd,
        model: record.model, reasoningEffort: record.reasoningEffort, access: record.access, sandboxMode: record.access?.mode, updatedAt: record.updatedAt, archived: archivedIds.has(entry.id),
        status: statusError ? "unknown" : "idle", statusError, locked: Boolean(statusError), canStop: false,
        sessionSurface: resolveCliSessionSurface(record.originator, record.source),
        ...(goals ? { goal: goals.get(entry.id) ?? null } : {}), ...readSubAgentMetadata(record.source) };
      return;
    }
    const summary = await toCliSessionSummary(codexHome, entry, archivedIds.has(entry.id), transcriptPaths.get(entry.id),
      statusError ? { status: "unknown", statusError } : transcriptPaths.has(entry.id) || runningIds.has(entry.id) ? { status: runningIds.has(entry.id) ? "running" : "idle" } : undefined);
    const turnState = cliTranscriptTurnStateCache.get(transcriptPaths.get(entry.id) ?? "")?.state;
    summaries[index] = { ...withStoredSessionAccess(codexHome, summary, record?.access), model: summary.model ?? record?.model, reasoningEffort: summary.reasoningEffort ?? record?.reasoningEffort,
      sessionSurface: resolveCliSessionSurface(record?.originator, record?.source) ?? summary.sessionSurface,
      interrupted: turnState && turnState !== "unknown" ? summary.status !== "running" && (["active", "failed", "quota-paused"].includes(turnState) || cliTranscriptTurnStateCache.get(transcriptPaths.get(entry.id) ?? "")?.cancelled === true) : undefined,
      ...(goals ? { goal: goals.get(entry.id) ?? null } : {}), ...readSubAgentMetadata(record?.source), ...(record?.cwd ? { projectPath: record.cwd } : {}) };
  });
  const store = getSqliteStateStore();
  if (!statusError && store && generation && deleted.length) {
    try { removeDeletedSessionCache(store, codexHome, deleted, generation, startedAt, true); }
    catch (error) { recordPersistentEvent("warning", "session-list", "Deleted session cache cleanup deferred", undefined, error); }
  }
  const preferences = readCodexSessionPreferences(codexHome, summaries.filter(Boolean).map((summary) => summary.id));
  const titleOverrides = reconcileCodexSessionTitles(codexHome, summaries.filter(Boolean));
  const autoResume = isAutoResumeEnabled();
  return summaries.filter(Boolean).map((summary) => {
    const preference = preferences.get(summary.id);
    return { ...summary, title: titleOverrides.get(summary.id) ?? summary.title,
      stopped: summary.status !== 'running' && (summary.stopped === true || preference?.manualStop === true),
      ...(autoResume || preference?.autoResume !== undefined ? { autoResumeEnabled: (autoResume || preference?.autoResume === true) && preference?.autoResume !== false } : {}),
      ...(preference?.queue === true ? { queueEnabled: true, queuePriority: preference.priority ?? 3, queueError: preference.queueError ?? (preference.queueClaimedAt ? 'A queued start was not confirmed. Review the session before requeuing.' : undefined) } : {}),
    };
  });
}

type StateSessionRecord = { id: string; name?: string; title?: string; model?: string; reasoningEffort?: string; updatedAt?: string; archived?: boolean; source?: unknown; originator?: unknown; cwd?: string; rolloutPath?: string; sandboxPolicy?: Record<string, unknown>; approvalPolicy?: string; access?: CodexSessionAccess };
async function readStateSessionRecords(home: string, id?: string | string[], projectRoots?: string[], limit = MAX_VISIBLE_CLI_SESSIONS, strict = false): Promise<StateSessionRecord[]> {
  let db: { prepare(sql: string): { all(...args: string[]): Record<string, unknown>[] }; close(): void } | undefined;
  try {
    const names = (await fs.readdir(home).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return []; throw error; })).filter((name) => /^state_[0-9]+\.sqlite$/.test(name));
    names.sort((a, b) => Number(b.match(/[0-9]+/)?.[0]) - Number(a.match(/[0-9]+/)?.[0]));
    if (!names[0]) return [];
    const moduleName = "node:sqlite";
    const sqlite = await import(moduleName) as { DatabaseSync: new (file: string, options: { readOnly: boolean }) => NonNullable<typeof db> };
    db = new sqlite.DatabaseSync(path.join(home, names[0]), { readOnly: true });
    if (projectRoots) {
      try {
        for (const row of db.prepare("SELECT path FROM project_roots ORDER BY project_id, position LIMIT 2000").all())
          if (typeof row["path"] === "string") projectRoots.push(normalizeNativePath(row["path"]));
      } catch { /* Older Codex stores projects only in thread metadata. */ }
    }
    const available = new Set(db.prepare("PRAGMA table_info(threads)").all().map(row => row["name"]));
    const columns = ["id", "name", "title", "model", "reasoning_effort", "updated_at", "updated_at_ms", "archived", "source", "originator", "cwd", "rollout_path", "sandbox_policy", "approval_mode"].filter(column => available.has(column));
    if (!available.has("id")) { if (strict) throw new Error("Codex session metadata is unavailable. Saved history was retained."); return []; }
    const query = `SELECT ${columns.join(", ")} FROM threads`;
    const rows = Array.isArray(id) ? (id.length ? db.prepare(`${query} WHERE id IN (${id.map(() => "?").join(",")})`).all(...id) : [])
      : id ? db.prepare(`${query} WHERE id = ?`).all(id)
      : db.prepare(`${query}${available.has("updated_at") ? " ORDER BY updated_at DESC" : ""} LIMIT ${Math.max(1, Math.min(10001, Math.floor(limit)))}`).all();
    return rows.flatMap((row) => {
      if (typeof row["id"] !== "string" || !SESSION_ID_PATTERN.test(row["id"])) return [];
      const name = typeof row["name"] === "string" ? row["name"].trim().slice(0, 256) : undefined;
      const updatedAt = typeof row["updated_at_ms"] === "number" ? row["updated_at_ms"] : typeof row["updated_at"] === "number" ? row["updated_at"] * 1000 : undefined;
      const sandboxPolicy = recordedCodexSandboxPolicy(row['sandbox_policy']);
      const access = parseCodexSessionAccess({ sandbox_policy: row['sandbox_policy'], approval_mode: row['approval_mode'] }, updatedAt && Number.isFinite(updatedAt) ? updatedAt : 1);
      return [{ sandboxPolicy, access, approvalPolicy: typeof row['approval_mode'] === 'string' ? row['approval_mode'] : undefined, id: row["id"], name: name || undefined, title: name || (typeof row["title"] === "string" ? row["title"] : undefined),
        model: typeof row["model"] === "string" ? row["model"].slice(0, 256) : undefined,
        reasoningEffort: typeof row["reasoning_effort"] === "string" ? row["reasoning_effort"].slice(0, 64) : undefined,
        updatedAt: updatedAt !== undefined && Number.isFinite(updatedAt) ? new Date(updatedAt).toISOString() : undefined,
        archived: row["archived"] === 1 ? true : row["archived"] === 0 ? false : undefined, source: row["source"], originator: row["originator"], cwd: typeof row["cwd"] === "string" ? normalizeNativePath(row["cwd"]) : undefined,
        rolloutPath: typeof row["rollout_path"] === "string" && row["rollout_path"].length <= 4096 ? normalizeNativePath(row["rollout_path"]) : undefined }];
    });
  } catch (error) { if (strict) throw error; return []; } // Optional metadata; old hosts and unavailable databases use JSONL.
  finally { db?.close(); }
}

/** Explicit maintenance reads all native rows before offering a destructive preview. */
export async function readCodexSessionMaintenanceCandidates(home = resolveCodexHome()): Promise<Array<{ id: string; title: string; archived: boolean; projectPath?: string; transcriptPath?: string; parentSessionId?: string; model?: string; updatedAt?: string }>> {
  const records = await readStateSessionRecords(home, undefined, undefined, 10001, true);
  if (records.length > 10000) throw new Error("More than 10,000 chats need cleanup. Reduce the history in Codex before retrying.");
  const index = await readCodexCliSessionIndex(home);
  if (index.length > 10000) throw new Error("The session history is too large for one cleanup. Reduce it in Codex before retrying.");
  const result = new Map(records.map(row => [row.id, { id: row.id, title: normalizeSessionTitle(row.title, row.id), archived: row.archived === true, projectPath: row.cwd, transcriptPath: row.rolloutPath, parentSessionId: readSubAgentMetadata(row.source).parentSessionId, model: row.model, updatedAt: row.updatedAt }]));
  const missing = index.filter(row => !result.has(row.id) && !(getSqliteStateStore() && isConfirmedSessionDeleted(getSqliteStateStore()!, home, row.id)));
  if (result.size + missing.length > 10000) throw new Error("The session history is too large for one cleanup. Reduce it in Codex before retrying.");
  const archived = missing.length || records.some(row => row.archived === undefined) ? await readArchivedSessionIds(home) : new Set<string>();
  for (const row of records) if (row.archived === undefined) result.get(row.id)!.archived = archived.has(row.id);
  const paths = missing.length ? await findCliSessionTranscripts(home, new Set(missing.map(row => row.id))) : new Map<string, string>();
  for (const row of missing) {
    const transcriptPath = paths.get(row.id), metadata = await readCliSessionMetadata(home, row.id, transcriptPath);
    result.set(row.id, { id: row.id, title: normalizeSessionTitle(row.thread_name, row.id), archived: archived.has(row.id), projectPath: metadata.projectPath, transcriptPath, parentSessionId: metadata.parentSessionId, model: undefined, updatedAt: normalizeTimestamp(row.updated_at) });
  }
  const store = getSqliteStateStore(), prefix = `${getCodexHomeStateKey(home)}:`;
  for (const key of store?.keys('session-file-cleanup') ?? []) {
    if (!key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length), pending = store?.get<{ path?: string }>('session-file-cleanup', key);
    if (SESSION_ID_PATTERN.test(id) && pending?.path && !records.some(record => record.id === id)) result.set(id, { id, title: 'Finish deleted conversation cleanup', archived: true, projectPath: undefined, transcriptPath: pending.path, parentSessionId: undefined, model: undefined, updatedAt: undefined });
  }
  return [...result.values()];
}

export async function clearCodexSessionGoal(sessionId: string, completedObjective?: string): Promise<void> {
  sessionId = routedSessionId(sessionId);
  validateSessionId(sessionId);
  claude.rejectClaudeAutomation(sessionId, 'clearCodexSessionGoal');
  const details = { sessionRef: toSessionLogRef(sessionId), actor: "manager", origin: completedObjective === undefined ? "user" : "completed-goal-cleanup", method: "thread/goal/clear" };
  const home = resolveCodexHome();
  recordPersistentEvent("info", "session-goal", "Goal clear requested", details);
  try {
    const cleared = await runCliSessionMutation(sessionId, "Clear Codex goal", async () => {
      if (await isCliSessionRunning(home, sessionId)) throw new Error("This conversation is running. Stop it before clearing its goal.");
      if (completedObjective !== undefined) {
        const goal = (await readCodexSessionGoals(home, [sessionId]))?.get(sessionId);
        if (goal?.status !== 'complete' || goal.objective !== completedObjective) return false;
      }
      if (resolveCodexHome() !== home) throw new Error("The Codex home changed. The goal was kept.");
      await runCodexAppServerRequest("thread/goal/clear", { threadId: sessionId });
      clearExplicitSessionGoalPause(home, sessionId);
      getSqliteStateStore()?.set("goal-resume-unconfirmed", goalResumeKey(home, sessionId), undefined);
      return true;
    });
    if (cleared) recordPersistentEvent("info", "session-goal", "Goal clear confirmed", details);
  } catch (error) {
    recordPersistentEvent("warning", "session-goal", "Goal clear failed", details, error);
    throw error;
  }
}

/** Explicit goal controls can pause a running owner without waiting for its turn lease. */
export async function setCodexSessionGoalStatus(sessionId: string, status: "active" | "paused"): Promise<void> {
  sessionId = routedSessionId(sessionId);
  validateSessionId(sessionId);
  claude.rejectClaudeAutomation(sessionId, 'setCodexSessionGoalStatus');
  if (status !== "active" && status !== "paused") throw new Error("Choose Pause or Resume for this goal.");
  const details = { sessionRef: toSessionLogRef(sessionId), requestedStatus: status, actor: "manager", origin: "user", method: "thread/goal/set" };
  const home = resolveCodexHome();
  recordPersistentEvent("info", "session-goal", "Goal status change requested", details);
  let confirmed = false;
  try {
    await runCrossWindowExclusive(`codex:goal:${sessionId.toLowerCase()}`, "Update Codex goal", async () => {
      if (resolveCodexHome() !== home) throw new Error("The Codex home changed. The goal was kept.");
      const params = { threadId: sessionId, status, origin: "user" };
      const active = activeAppServerTurns.get(sessionId);
      const rpc = active?.home === path.resolve(home) ? active.rpc : undefined;
      const result = rpc ? await rpc.request<{ goal?: { status?: string } }>("thread/goal/set", params) :
        await runCodexAppServerRequest<{ goal?: { status?: string } }>("thread/goal/set", params);
      if (result.goal?.status !== status) throw new Error("Codex did not confirm the goal change. Refresh before retrying.");
      confirmed = true;
      recordPersistentEvent("info", "session-goal", "Goal status change confirmed", details);
      if (status === "paused") markExplicitSessionGoalPause(home, sessionId);
      else clearExplicitSessionGoalPause(home, sessionId);
    });
  } catch (error) {
    recordPersistentEvent("warning", "session-goal", "Goal status change failed", { ...details, confirmed, phase: confirmed ? "local-preference" : "official-api" }, error);
    throw error;
  }
}

export type CodexSessionRecoveryMetadata = { title?: string; projectPath?: string; updatedAt: number; sessionSurface?: DashboardCliSessionSummary["sessionSurface"] };

function rememberSessionRuntime(home: string, id: string, surface: DashboardCliSessionSummary['sessionSurface']): void {
  try { getSqliteStateStore()?.set('session-runtime', JSON.stringify([path.resolve(home), id]), surface); }
  catch (error) { recordPersistentEvent('warning', 'session-resume', 'Session runtime could not be saved for recovery', { sessionRef: toSessionLogRef(id) }, error); }
}

function readLastSessionRuntime(home: string, id: string): DashboardCliSessionSummary['sessionSurface'] {
  if (activeAppServerTurns.get(id)?.home === path.resolve(home)) return 'app-server';
  try { return getSqliteStateStore()?.get<DashboardCliSessionSummary['sessionSurface']>('session-runtime', JSON.stringify([path.resolve(home), id])); }
  catch (error) { recordPersistentEvent('debug', 'session-resume', 'Saved session runtime unavailable', { sessionRef: toSessionLogRef(id) }, error); return undefined; }
}

/** Recovery capture reads local metadata without runtime inspection or an app server. */
export async function readCodexCliSessionRecoveryMetadata(ids: string[], home = resolveCodexHome()): Promise<Record<string, CodexSessionRecoveryMetadata>> {
  ids.forEach(validateSessionId);
  if (!ids.length) return {};
  const state = await readStateSessionRecords(home, ids);
  const titled = new Set(state.filter(record => normalizeSessionTitle(record.title,record.id) !== "Untitled conversation").map(record => record.id));
  const index = ids.every(id => titled.has(id)) ? [] : await readCodexCliSessionIndex(home);
  const wanted = new Set(ids);
  const titles: Record<string, CodexSessionRecoveryMetadata> = {};
  for (const entry of index) {
    if (wanted.has(entry.id) && entry.thread_name?.trim()) titles[entry.id] = { ...titles[entry.id], title: entry.thread_name.trim().slice(0, 256), updatedAt: Date.now() };
  }
  for (const record of state) titles[record.id] = { ...titles[record.id], title: record.title?.trim() && normalizeSessionTitle(record.title, record.id) !== "Untitled conversation" ? record.title.trim().slice(0, 256) : titles[record.id]?.title, projectPath: record.cwd, updatedAt: Date.now() };
  const records = new Map(state.map(record => [record.id, record]));
  const openTabs = new Set(readOpenCodexSessionIds(false));
  for (const id of ids) {
    const recent = getRecentNewSession(id)?.summary.title;
    if (recent?.trim() && !titles[id]?.title) titles[id] = { title: recent.trim().slice(0, 256), projectPath: getRecentNewSession(id)?.summary.projectPath, updatedAt: Date.now() };
    const record = records.get(id);
    const sessionSurface = readLastSessionRuntime(home, id) ?? (openTabs.has(id) ? 'vscode' : resolveCliSessionSurface(record?.originator, record?.source));
    if (sessionSurface) titles[id] = { updatedAt: Date.now(), ...titles[id], sessionSurface };
    if (titles[id]?.title) titles[id]!.title = normalizeSessionTitle(titles[id]!.title, id);
  }
  return titles;
}

async function readCodexCliSessionSummaryNative(
  sessionId: string,
  codexHome = resolveCodexHome(),
  requireNativeRuntime: boolean | "display" = false,
  checkDesktopOwner = true
): Promise<DashboardCliSessionSummary | undefined> {
  validateSessionId(sessionId);
  if (claude.isClaudeSession(sessionId)) return claude.readClaudeSession(sessionId);
  if (antigravity.isAntigravitySession(sessionId)) return antigravity.readAntigravitySession(sessionId);
  if (requireNativeRuntime === false && isAppServerTurnSettling(codexHome, sessionId)) {
    await waitForCancelledTurnRelease(codexHome, sessionId);
    if (isAppServerTurnSettling(codexHome, sessionId))
      throw new CodexSessionWriterConflictError("The previous Codex turn is still releasing its writer. Saved recovery was retained.");
  }
  const deletionStore = getSqliteStateStore();
  if (deletionStore && isConfirmedSessionDeleted(deletionStore,codexHome,sessionId)) return undefined;
  const recent = getRecentNewSession(sessionId, codexHome)?.summary;
  if (requireNativeRuntime !== true && recent && ownsSessionTurn(codexHome, sessionId)) {
    const access = getNativeCodexSessionAccess(codexHome, sessionId) ?? readSavedCodexSessionAccess(codexHome,sessionId)?.access ?? recent.access;
    return { ...recent, access, sandboxMode: access ? access.mode : recent.sandboxMode, steerTurnId: steerableSessionTurn(codexHome, sessionId) };
  }
  const state = (await readStateSessionRecords(codexHome, sessionId))[0];
  const indexed = (await readCodexCliSessionIndex(codexHome).catch(error => { if (!state) throw error; return [] as CliSessionIndexEntry[]; })).find(candidate => candidate.id === sessionId);
  let entry = state ? mergeSessionIndexEntry(state, indexed) : indexed;
  if (!entry && requireNativeRuntime === "display" && await findCliSessionTranscript(codexHome, sessionId)) entry = { id: sessionId };
  if (!entry) {
    if (requireNativeRuntime === true) throw new Error("Session metadata is unavailable. Saved recovery was retained.");
    const recent = getRecentNewSession(sessionId, codexHome)?.summary;
    return recent ? { ...recent, status: ownsSessionTurn(codexHome, sessionId) ? "running" : "idle", canStop: ownsSessionTurn(codexHome, sessionId) } : requireNativeRuntime === "display" ? undefined : (await readCodexCliSessions(codexHome)).find(session => session.id === sessionId);
  }
  const transcriptPath = (await findCliSessionTranscripts(codexHome, new Set([sessionId]))).get(sessionId);
  const archiveRelative = transcriptPath ? path.relative(path.join(codexHome, "archived_sessions"), transcriptPath) : undefined;
  const archived = state?.archived ?? Boolean(archiveRelative && !path.isAbsolute(archiveRelative) && archiveRelative !== ".." && !archiveRelative.startsWith(`..${path.sep}`));
  const surface = readLastSessionRuntime(codexHome, sessionId) ?? resolveCliSessionSurface(state?.originator, state?.source);
  let desktopStatusError: string | undefined;
  // The browser needs current owner proof in its first history response.
  if (checkDesktopOwner && requireNativeRuntime === 'display' && surface === 'desktop' && !archived && !ownsSessionTurn(codexHome, sessionId)) {
    const controller = new AbortController();
    try {
      await waitWithin(readOwnerBridgeState(codexHome, sessionId, controller.signal), 2_000, 'ChatGPT desktop did not answer the running-state check.');
    } catch (error) { desktopStatusError = error instanceof Error ? error.message : String(error); }
    finally { controller.abort(); }
  }
  const nativeRunning = requireNativeRuntime === true && !archived ? await readNativeCodexSessionRunning(codexHome, sessionId, undefined, true) : getNativeCodexSessionRunning(codexHome, sessionId);
  let recordedStatus: string | undefined;
  try { recordedStatus = requireNativeRuntime === "display" ? readCachedSessionDisplayStatuses(codexHome).get(sessionId) : undefined; }
  catch (error) { recordPersistentEvent("debug", "session-viewer", "Cached running state unavailable; history remains readable", undefined, error); }
  const displayStatus = ownsSessionTurn(codexHome, sessionId) ? "running" : nativeRunning !== undefined ? nativeRunning ? "running" : "idle" : recordedStatus === "starting" ? "running" : recordedStatus;
  const runtimeStatus: Pick<DashboardCliSessionSummary, "status" | "statusError"> | undefined = requireNativeRuntime === "display" ? {
    status: displayStatus === "running" || displayStatus === "idle" ? displayStatus : "unknown" as const,
    statusError: desktopStatusError ?? (displayStatus !== "running" && displayStatus !== "idle" ? "Running state is being checked. Conversation history remains available." : undefined)
  } : requireNativeRuntime === true ? {
    status: nativeRunning === true ? "running" as const : nativeRunning === false ? "idle" as const : "unknown" as const,
    statusError: nativeRunning === undefined ? "The official Codex runtime is unavailable. Saved recovery was retained." : undefined
  } : undefined;
  if (requireNativeRuntime === "display" && !archived && transcriptPath) {
    const turnState = runtimeStatus?.status === "running" ? await readRecentTranscriptTurnState(transcriptPath, true) :
      await readRecentTranscriptTurnState(transcriptPath).catch(() => undefined);
    if (runtimeStatus?.status === "running" && nativeRunning === undefined && !ownsSessionTurn(codexHome, sessionId) &&
      (turnState === "terminal" || turnState === "stopped" || turnState === "failed" || turnState === "quota-paused")) {
      runtimeStatus.status = "idle";
    }
  }
  const summary = await toCliSessionSummary(codexHome, entry, archived, transcriptPath, runtimeStatus, requireNativeRuntime !== "display");
  if (requireNativeRuntime === "display" && summary.status === "running" && transcriptPath) {
    const turn = cliTranscriptTurnStateCache.get(transcriptPath);
    if (turn?.state === "active" && turn.turnId && turn.startedAt !== undefined) {
      summary.responseRetry = await readNativeResponseRetry(codexHome, sessionId, turn.turnId, turn.startedAt, turn.activityAt ?? turn.startedAt).catch(() => undefined);
    }
  }
  summary.sessionSurface = surface ?? summary.sessionSurface;
  const goals = await readCodexSessionGoals(codexHome, [sessionId]);
  const title = reconcileCodexSessionTitles(codexHome, [summary]).get(sessionId) ?? summary.title;
  const stopped = summary.status !== "running" && (summary.stopped || readCodexSessionPreferences(codexHome, [sessionId]).get(sessionId)?.manualStop);
  const quotaRecovery = vscode.env.appHost === 'node' ? readStandaloneQuotaRecoveryState(codexHome, sessionId) : undefined;
  return { ...withStoredSessionAccess(codexHome, summary, state?.access), stopped: Boolean(stopped), title, model: summary.model ?? state?.model, reasoningEffort: summary.reasoningEffort ?? state?.reasoningEffort, ...(goals ? { goal: goals.get(sessionId) ?? null } : {}), ...readSubAgentMetadata(state?.source), ...(state?.cwd ? { projectPath: state.cwd } : {}), quotaRecovery };
}

/** Archived cleanup must work even when the native renderer cannot answer IPC. */
export async function readCodexArchiveMaintenanceState(sessionId: string, home = resolveCodexHome(), includeActive = false): Promise<{ archived: boolean; status: "idle" | "running" | "unknown" } | undefined> {
  validateSessionId(sessionId);
  // User cleanup needs current ownership, including a writer that just released or acquired its lock.
  writerLockProbes.delete(path.join(home, SESSION_LOCK_DIRECTORY));
  const nativeRecord = (await readStateSessionRecords(home, sessionId, undefined, 1, true))[0];
  const record = nativeRecord ?? (getSqliteStateStore()?.get('session-file-cleanup', `${getCodexHomeStateKey(home)}:${sessionId.toLowerCase()}`) ? { archived: true } : undefined);
  if (!record || record.archived === undefined) {
    const legacy = await readCodexCliSessionSummary(sessionId, home);
    if (!legacy) return undefined;
    const lock = path.join(home, SESSION_LOCK_DIRECTORY, `${sessionId}.lock`);
    const stat = await fs.lstat(lock).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return undefined; throw error; });
    if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw new Error("The session writer lock is invalid. This conversation was kept.");
    return { archived: legacy.archived === true, status: stat && await isWriterLockHeld(lock) ? 'running' : legacy.status };
  }
  if (!record.archived && !includeActive) return { archived: false, status: "running" };
  if (ownsSessionTurn(home, sessionId) || getNativeCodexSessionRunning(home, sessionId) === true)
    return { archived: record.archived, status: "running" };
  const lock = path.join(home, SESSION_LOCK_DIRECTORY, `${sessionId}.lock`);
  const stat = await fs.lstat(lock).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return undefined; throw error; });
  if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw new Error("The session writer lock is invalid. This conversation was kept.");
  const running = Boolean(stat && await isWriterLockHeld(lock));
  const current = (await readStateSessionRecords(home, sessionId, undefined, 1, true))[0];
  return current ? { archived: current.archived === true, status: running || (!includeActive && !current.archived) ? "running" : "idle" } : record && !nativeRecord ? { archived: true, status: running ? "running" : "idle" } : undefined;
}

/** Read every currently running, unarchived local session without the dashboard's display limit. */
const recentRunningSessions = new Map<string, { ids: string[]; checkedAt: number; revision?: number }>();
const runningSessionListeners = new Set<(home: string) => void>();

export function readRunningCodexSessionIds(codexHome = resolveCodexHome(), signal?: AbortSignal, sessionIds?: string[]): Promise<string[]> {
  sessionIds?.forEach(validateSessionId);
  const key = path.resolve(codexHome);
  const snapshotKey = runningSessionSnapshotKey(codexHome, sessionIds);
  return createSharedInspection(`codex-running:${snapshotKey}`, async inspectionSignal => {
    const startedAt = Date.now();
    const ids = await inspectRunningCodexSessionIds(codexHome, inspectionSignal, sessionIds);
    inspectionSignal.throwIfAborted();
    const store = getSqliteStateStore();
    if (store && !sessionIds) {
      try { saveSessionDiscovery(store,codexHome,ids,startedAt); }
      catch (error) { console.warn("[codexManager] shared session discovery cache could not be saved",error); }
    }
    recentRunningSessions.set(snapshotKey, { ids: [...ids], checkedAt: Date.now(), revision: store?.revision("session-status") });
    if (recentRunningSessions.size > 8) recentRunningSessions.delete(recentRunningSessions.keys().next().value!);
    for (const listener of runningSessionListeners) {
      try { listener(key); } catch (error) { console.warn("[codexManager] session recovery could not be scheduled", error); }
    }
    return ids;
  }, signal);
}

function runningSessionSnapshotKey(home: string, ids?: string[]): string {
  return JSON.stringify([path.resolve(home), ids ? [...new Set(ids)].sort() : null]);
}

/** Reload recovery can reuse checks completed before quota exhaustion; safety checks stay fresh. */
export function readRecentRunningCodexSessionIds(codexHome = resolveCodexHome(), sessionIds?: string[]): string[] | undefined {
  let full = recentRunningSessions.get(runningSessionSnapshotKey(codexHome));
  const store = getSqliteStateStore();
  let revision: number | undefined;
  if (store) {
    try {
      revision = store.revision("session-status");
      if (sessionIds) {
        const statuses = readSessionStatuses(store,codexHome);
        if (sessionIds.every(id => statuses.has(id) && statuses.get(id) !== "unknown"))
          return sessionIds.filter(id => statuses.get(id) === "running" || statuses.get(id) === "starting");
      }
      const shared = readSessionDiscovery(store,codexHome);
      full = shared;
    } catch (error) { console.warn("[codexManager] shared session discovery cache could not be read",error); full = undefined; }
  }
  let scoped = sessionIds ? recentRunningSessions.get(runningSessionSnapshotKey(codexHome, sessionIds)) : undefined;
  if (store && (revision === undefined || scoped?.revision !== revision)) scoped = undefined;
  const snapshot = scoped && (!full || scoped.checkedAt >= full.checkedAt) ? scoped : full;
  const age = snapshot ? Date.now() - snapshot.checkedAt : Infinity;
  return snapshot && age >= 0 && age < 30_000 ? snapshot.ids.filter(id => !sessionIds || sessionIds.includes(id)) : undefined;
}

export function onDidInspectRunningCodexSessions(listener: (home: string) => void): vscode.Disposable {
  runningSessionListeners.add(listener);
  return { dispose: () => { runningSessionListeners.delete(listener); } };
}

async function inspectRunningCodexSessionIds(codexHome: string, signal?: AbortSignal, requestedIds?: string[]): Promise<string[]> {
  signal?.throwIfAborted();
  const lockDirectory = path.join(codexHome, SESSION_LOCK_DIRECTORY);
  const lockEntries = await fs.readdir(lockDirectory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const lockedSessionIds = lockEntries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".lock"))
    .map((entry) => entry.name.slice(0, -".lock".length))
    .filter((sessionId) => SESSION_ID_PATTERN.test(sessionId))
    .slice(0, MAX_SESSION_SCAN_ENTRIES);
  const activeIds = path.resolve(codexHome) === path.resolve(resolveCodexHome())
    ? [...activeAppServerTurns.keys(), ...[...activeNativeTurns].filter(([, turn]) => turn.home === path.resolve(codexHome)).map(([id]) => id)] : [];
  const transcriptPaths = await findCliSessionTranscripts(codexHome, requestedIds ? new Set(requestedIds) : undefined, signal);
  const stateRecords = await readStateSessionRecords(codexHome);
  const sessionIds = requestedIds ? [...new Set(requestedIds)] : [...new Set([...lockedSessionIds, ...activeIds, ...transcriptPaths.keys()])];
  if (!sessionIds.length) {
    return [];
  }

  const archivedIds = await readArchivedSessionIds(codexHome, signal);
  const archiveRoot = path.join(codexHome, "archived_sessions") + path.sep;
  for (const [id, transcript] of transcriptPaths) if (transcript.startsWith(archiveRoot)) archivedIds.add(id);
  for (const record of stateRecords) { if (record.archived) archivedIds.add(record.id); else if (record.archived === false) archivedIds.delete(record.id); }
  const running = new Set<string>();
  // Native IPC may wait three seconds for an unloaded thread. Overlap bounded
  // reads so historical sessions cannot each consume the scan's deadline.
  await runWithConcurrencyLimit(sessionIds, 32, async (sessionId) => {
    signal?.throwIfAborted();
    if (archivedIds.has(sessionId)) {
      return;
    }
    const active = await isCliSessionRunning(codexHome, sessionId, transcriptPaths.get(sessionId), false, signal);
    if (active) {
      running.add(sessionId);
    }
  });
  return sessionIds.filter(id => running.has(id));
}

const sessionIndexCache = new Map<string, { signature: string; entries: CliSessionIndexEntry[] }>();
async function readCodexCliSessionIndex(codexHome: string): Promise<CliSessionIndexEntry[]> {
  const indexPath = path.join(codexHome, SESSION_INDEX_FILE);
  let signature: string;
  try { const stat = await waitWithin(fs.stat(indexPath), 1000, 'Session index metadata is still loading.'); signature = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`; }
  catch (error) { if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') { sessionIndexCache.delete(indexPath); return []; } throw error; }
  const cached = sessionIndexCache.get(indexPath);
  if (cached?.signature === signature) return cached.entries;
  let snapshot;
  try {
    snapshot = await readSafeFileSnapshot(indexPath, {
      maxBytes: MAX_SESSION_INDEX_BYTES,
      rejectIfLarger: true
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return [];
    if ((error as Error)?.name === "SafeFileReadLimitError") {
      throw new Error("The session index is too large to read safely.");
    }
    throw error;
  }
  const raw = snapshot.buffer.toString("utf8");
  const entries = raw
    .split(/\r?\n/)
    .map(parseCliSessionEntry)
    .filter((entry): entry is CliSessionIndexEntry => Boolean(entry))
    .sort((left, right) => String(right.updated_at ?? "").localeCompare(String(left.updated_at ?? "")));
  const unique = new Map<string, CliSessionIndexEntry>();
  for (const entry of entries) {
    if (!unique.has(entry.id)) unique.set(entry.id, entry);
  }

  const rows = [...unique.values()];
  if (sessionIndexCache.size >= 4) sessionIndexCache.delete(sessionIndexCache.keys().next().value!);
  sessionIndexCache.set(indexPath, { signature, entries: rows });
  return rows;
}

function mergeSessionIndexEntry(state: StateSessionRecord, indexed?: CliSessionIndexEntry): CliSessionIndexEntry {
  if (state.name) return { id: state.id, thread_name: state.name, updated_at: state.updatedAt ?? indexed?.updated_at };
  const indexTime = Date.parse(indexed?.updated_at ?? ''), stateTime = Date.parse(state.updatedAt ?? '');
  const newerIndex = Number.isFinite(indexTime) && (!Number.isFinite(stateTime) || indexTime > stateTime);
  return { id: state.id, thread_name: newerIndex ? normalizeSessionTitle(indexed?.thread_name, state.id, state.title) : normalizeSessionTitle(state.title, state.id, indexed?.thread_name), updated_at: newerIndex ? indexed?.updated_at : state.updatedAt ?? indexed?.updated_at };
}

function withStoredSessionAccess(home: string, session: DashboardCliSessionSummary, stored: CodexSessionAccess | undefined): DashboardCliSessionSummary {
  session = withSessionInitiator(session);
  if (!stored || getNativeCodexSessionAccess(home, session.id) || (session.access?.updatedAt ?? 0) >= stored.updatedAt) return session;
  return { ...session, access: stored, sandboxMode: stored.mode };
}

export function getCodexSessionReadNotice(sessions: DashboardCliSessionSummary[] = []): { level: "warning"; message: string } | undefined {
  const unknown = sessions.find(session => session.status === "unknown" && !isCodexSessionInspectionNotice(session.statusError ?? ""));
  if (unknown) return { level: "warning", message: `Session history is available, but running state could not be verified. Refresh before sending. ${unknown.statusError ?? "Session inspection is unavailable."}` };
  return undefined;
}

async function toCliSessionSummary(
  codexHome: string,
  entry: CliSessionIndexEntry,
  archived: boolean,
  transcriptPath?: string,
  knownStatus?: Pick<DashboardCliSessionSummary, "status" | "statusError">,
  inspectTurn = true
): Promise<DashboardCliSessionSummary> {
  const metadata = await readCliSessionMetadata(codexHome, entry.id, transcriptPath);
  const state = archived ? { status: "idle" as const } : ownsSessionTurn(codexHome, entry.id) ? { status: "running" as const } : knownStatus ?? await readCliSessionStatus(codexHome, entry.id, transcriptPath);
  const running = state.status === "running";
  const statusCheckedAt = Date.now();
  const retainedWriter = !archived && !running && inspectTurn &&
    await hasWindowsSessionWriter(codexHome, entry.id)
    .catch(() => false); // Optional lock detail must not hide saved history.
  const canStop = running && canStopSessionTurn(codexHome, entry.id);
  const startedAt = archived ? undefined : inspectTurn ? await readCliRunningSince(transcriptPath) : transcriptPath ? cliTranscriptTurnStateCache.get(transcriptPath)?.startedAt : undefined;
  const turnState = transcriptPath ? cliTranscriptTurnStateCache.get(transcriptPath)?.state : undefined;
  const runningSince = running ? startedAt : undefined;
  const turnMetadata = transcriptPath ? cliTranscriptTurnStateCache.get(transcriptPath) : undefined;
  const rememberedAccess = readSavedCodexSessionAccess(codexHome,entry.id)?.access;
  const recordedAccess = turnMetadata?.access;
  const access = getNativeCodexSessionAccess(codexHome, entry.id) ?? (rememberedAccess && rememberedAccess.updatedAt >= (recordedAccess?.updatedAt ?? 0) ? rememberedAccess : recordedAccess);
  const transcriptUpdatedAt = transcriptPath ? cliTranscriptTurnStateCache.get(transcriptPath)?.mtimeMs : undefined;
  const updatedAt = transcriptUpdatedAt && transcriptUpdatedAt > (Date.parse(entry.updated_at ?? "") || 0)
    ? new Date(transcriptUpdatedAt).toISOString() : normalizeTimestamp(entry.updated_at);
  return {
    id: entry.id,
    title: normalizeSessionTitle(entry.thread_name, entry.id),
    model: turnMetadata?.model,
    reasoningEffort: turnMetadata?.reasoningEffort,
    sandboxMode: access ? access.mode : turnMetadata?.sandboxMode,
    access,
    tokenUsage: turnMetadata?.tokenUsage,
    runningSince,
    steerTurnId: running ? steerableSessionTurn(codexHome, entry.id) : undefined,
    interrupted: turnState && turnState !== "unknown" ? !running && (["active", "failed", "quota-paused"].includes(turnState) || turnMetadata?.cancelled === true) : undefined,
    quotaLimited: !running && turnState === "quota-paused" ? true : undefined,
    stopped: !running && (turnState === 'stopped' || turnMetadata?.cancelled === true),
    updatedAt,
    ...state,
    statusCheckedAt,
    ...(metadata.subAgent ? { subAgent: true, parentSessionId: metadata.parentSessionId, agentName: metadata.agentName } : {}),
    ...(metadata.projectPath ? { projectPath: metadata.projectPath } : {}),
    ...(metadata.sessionSurface ? { sessionSurface: metadata.sessionSurface } : {}),
    locked: running || state.status === "unknown",
    writerLocked: retainedWriter || undefined,
    runningBy: running ? (ownsSessionTurn(codexHome, entry.id) ? "Codex Manager" : "another Codex process") : undefined,
    canStop,
    archived
  };
}

async function readCliSessionMetadata(
  codexHome: string,
  sessionId: string,
  knownTranscriptPath?: string
): Promise<{ projectPath?: string; sessionSurface?: DashboardCliSessionSummary["sessionSurface"] } & SubAgentMetadata> {
  const transcriptPath = knownTranscriptPath ?? (await findCliSessionTranscript(codexHome, sessionId));
  if (!transcriptPath) return {};
  const metadataKey = path.resolve(transcriptPath);
  const cached = cliTranscriptMetadataCache.get(metadataKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }
  const raw = await readSafeFileSnapshot(transcriptPath, { maxBytes: 64 * 1024 })
    .then((snapshot) => snapshot.buffer.toString("utf8"))
    .catch(() => "");
  // The first record is normally `session_meta`, but Codex versions and
  // imported transcripts have used both nested and top-level project keys.
  // Read a small bounded prefix so a persisted project is still recoverable
  // after the dashboard is reopened without scanning the whole transcript.
  let projectPath: string | undefined;
  let sessionSurface: DashboardCliSessionSummary["sessionSurface"];
  let agentMetadata: SubAgentMetadata = {};
  for (const line of raw.split(/\r?\n/).slice(0, 12)) {
    try {
      const value = JSON.parse(line) as {
        cwd?: unknown;
        projectPath?: unknown;
        project_path?: unknown;
        workdir?: unknown;
        workspacePath?: unknown;
        originator?: unknown;
        source?: unknown;
        payload?: Record<string, unknown>;
      };
      const candidates: Array<Record<string, unknown>> = [value.payload ?? {}, value as Record<string, unknown>];
      for (const candidate of candidates) {
        agentMetadata = { ...agentMetadata, ...readSubAgentMetadata(candidate) };
        if (!sessionSurface) sessionSurface = resolveCliSessionSurface(candidate["originator"], candidate["source"]);
        for (const key of ["cwd", "projectPath", "project_path", "workdir", "workspacePath"]) {
          const candidatePath = candidate[key];
          if (!projectPath && typeof candidatePath === "string" && candidatePath.trim()) {
            projectPath = normalizeNativePath(candidatePath.trim().slice(0, 1024));
          }
        }
      }
    } catch {
      // Ignore non-JSON diagnostic lines.
    }
  }
  // Session metadata can be one very large JSONL line when it embeds agent
  // instructions. Recover the early cwd field even if our bounded read ends
  // midway through that line.
  if (!projectPath) {
    const match = raw.match(/"(?:cwd|projectPath|project_path|workdir|workspacePath)"\s*:\s*("(?:\\.|[^"\\])*")/);
    if (match) {
      try { projectPath = normalizeNativePath((JSON.parse(match[1]!) as string).trim().slice(0, 1024)); } catch { /* malformed prefix */ }
    }
  }
  if (!agentMetadata.subAgent && /"source"\s*:\s*(?:\{\s*"sub[_-]?agent"|"sub[_-]?agent)/i.test(raw)) {
    const parent = raw.match(/"parent_thread_id"\s*:\s*"([0-9a-f-]{36})"/i)?.[1];
    const name = raw.match(/"agent_nickname"\s*:\s*"([^"\\]{1,160})"/)?.[1];
    agentMetadata = { subAgent: true, ...(parent ? { parentSessionId: parent } : {}), ...(name ? { agentName: name } : {}) };
  }
  const metadata = { projectPath, sessionSurface, ...agentMetadata, expiresAt: Date.now() + CLI_TRANSCRIPT_METADATA_CACHE_TTL_MS };
  cliTranscriptMetadataCache.set(metadataKey, metadata);
  while (cliTranscriptMetadataCache.size > 64) {
    const oldest = cliTranscriptMetadataCache.keys().next().value as string | undefined;
    if (!oldest) break;
    cliTranscriptMetadataCache.delete(oldest);
  }
  return metadata;
}

function resolveCliSessionSurface(originator: unknown, source: unknown): DashboardCliSessionSummary["sessionSurface"] {
  const sourceLabel = typeof source === "string" ? source.toLowerCase() : "";
  const originatorLabel = typeof originator === "string" ? originator.toLowerCase() : "";
  if (originatorLabel === 'codex desktop' || originatorLabel === 'chatgpt') return 'desktop';
  if (sourceLabel === "vscode" || originatorLabel.includes("vscode")) return "vscode";
  if (originatorLabel === 'codex-manager' || /app[_ -]?server/.test(originatorLabel) || /app[_ -]?server/.test(sourceLabel)) return 'app-server';
  if (
    sourceLabel === "exec" ||
    sourceLabel === "cli" ||
    originatorLabel.includes("cli") ||
    originatorLabel.includes("sdk")
  )
    return "cli";
  return originatorLabel || sourceLabel ? "other" : undefined;
}

const knownProjectRoots = new Map<string, { roots: string[]; checkedAt: number }>();
const projectFolderReads = new Map<string, Promise<{ isDirectory(): boolean } | undefined>>();
async function readKnownProjectRoots(home: string, force = false): Promise<string[]> {
  const key = path.resolve(home), cached = knownProjectRoots.get(key);
  if (!force && cached && Date.now() - cached.checkedAt < 5000) return cached.roots;
  return createSharedInspection(`project-roots:${key}`, async () => {
    const deadline = Date.now() + 1500, roots: string[] = [];
    const records = await waitWithin(readStateSessionRecords(home, undefined, roots), 1500, 'Project discovery timed out. Reconnect storage and retry.');
    for (const record of records) if (record.cwd) roots.push(record.cwd);
    const unique = [...new Set(roots.filter(root => root.length <= 4096 && path.isAbsolute(root)).map(root => path.resolve(root)))];
    const available = new Set<string>();
    await runWithConcurrencyLimit(unique, 8, async root => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return;
      let read = projectFolderReads.get(root);
      if (!read) {
        if (projectFolderReads.size >= 64) return;
        read = fs.stat(root).catch(() => undefined).finally(() => { if (projectFolderReads.get(root) === read) projectFolderReads.delete(root); });
        projectFolderReads.set(root, read);
      }
      const folder = await waitWithin(read, Math.min(400, remaining), 'Project folder is unavailable.').catch(() => undefined);
      if (folder?.isDirectory()) available.add(root);
    });
    const result = unique.filter(root => available.has(root));
    knownProjectRoots.set(key, { roots: result, checkedAt: Date.now() });
    if (knownProjectRoots.size > 8) knownProjectRoots.delete(knownProjectRoots.keys().next().value!);
    return result;
  });
}

/** False only when every saved ChatGPT account is disabled and no OpenAI API account is selected. */
function codexAccountsAvailable(): boolean {
  const store = getSqliteStateStore();
  if (!store || activeApiAccount('openai') || !hasAccountRows(store)) return true;
  const { accounts } = readAccountIndex(store);
  return !accounts.length || accounts.some(account => account.enabled !== false);
}

export function readCodexCliComposerConfig(codexHome = resolveCodexHome(), includeClaude = true, refreshModels = false): Promise<DashboardCliComposerConfig> {
  const workspaces = (vscode.workspace.workspaceFolders ?? []).map(folder => [folder.uri.fsPath, folder.name]);
  // API account/proxy catalogues do not launch the optional session harness.
  const codexEnabled = !includeClaude || isRuntimeModuleEnabled('codex') && codexAccountsAvailable();
  return createSharedInspection(`composer-config:${JSON.stringify([path.resolve(codexHome), workspaces, codexEnabled, refreshModels])}`, () => readCliComposerConfig(codexHome, codexEnabled, refreshModels))
    .then(async config => {
      const useLocalProviders = includeClaude && path.resolve(codexHome) === path.resolve(resolveCodexHome());
      const empty = { models: [], warning: undefined };
      // Keep discovered provider models visible in every catalogue endpoint. Account
      // enablement, sign-in and quota are enforced when a turn starts, so a stale
      // account snapshot must not hide otherwise valid Claude or Antigravity IDs.
      const [native, gravity] = await Promise.all([
        useLocalProviders ? discoverClaudeModels(refreshModels) : empty,
        useLocalProviders ? discoverAntigravityModels(refreshModels) : empty
      ]);
      const models = [...config.models, ...native.models, ...gravity.models];
      return { ...config, models, ...(config.models.length ? {} : { defaultModel: models[0]?.id, defaultReasoningEffort: models[0]?.defaultReasoningEffort ?? config.defaultReasoningEffort }), ...((config.modelDiscoveryWarning || native.warning || gravity.warning) ? { modelDiscoveryWarning: [config.modelDiscoveryWarning, native.warning, gravity.warning].filter(Boolean).join(' ') } : {}), projects: workspaceProjectLabels(config.projects ?? []), hiddenProjectPaths: hiddenWorkspaceProjectPaths(), terminalSupported: true, standalone: vscode.env.appHost === 'node' }; });
}

async function readCliComposerConfig(codexHome: string, codexEnabled: boolean, refreshModels = false): Promise<DashboardCliComposerConfig> {
  const [modelsRaw, configRaw] = await Promise.all([
    readSmallOptionalFile(path.join(codexHome, "models_cache.json"), MAX_MODELS_CACHE_BYTES),
    readSmallOptionalFile(path.join(codexHome, "config.toml"), MAX_CONFIG_BYTES)
  ]);
  let models = codexEnabled ? parseCliModels(modelsRaw) : [];
  let modelDiscoveryWarning: string | undefined;
  if (codexEnabled && path.resolve(codexHome) === path.resolve(resolveCodexHome())) {
    const auth = await readSmallOptionalFile(path.join(codexHome, 'auth.json'), MAX_CONFIG_BYTES);
    const identity = createHash('sha256').update(JSON.stringify([auth, configRaw, apiAccountIdentity('openai'), getCodexManagerConfiguration().get('codexCliPath', ''), managedCodexCli()])).digest('hex');
    const live = await readLiveCliModels(codexHome, identity, refreshModels).catch(() => []);
    const provider=readTomlString(configRaw,'model_provider');
    const openai = !provider || provider === 'openai';
    if (live.length) {
      models = live;

    } else modelDiscoveryWarning = models.length ? 'Live Codex model discovery is unavailable. Showing the saved catalog; refresh to retry.' : 'Codex models could not be discovered. Check provider sign-in and refresh to retry.';
    if(openai && !live.length) {
        let hidden:string[]=[];
        try{const cached=JSON.parse(modelsRaw??'{}') as {models?:Array<{slug?:string;id?:string;visibility?:string;hidden?:boolean}>};hidden=(cached.models??[]).filter(model=>model.hidden===true||model.visibility==='hide'||model.visibility==='hidden').map(model=>model.slug??model.id??'');}catch{/* An unreadable cache still permits the bundled fallback. */}
        const originalCount = models.length;
        try { models=codexFallbackModels(models,hidden,parseCodexFallbackModelIds(DEFAULT_CODEX_FALLBACK_MODEL_IDS + "\n" + readCodexFallbackCatalog())); }
        catch (error) { modelDiscoveryWarning = [modelDiscoveryWarning, `The fallback list is invalid. Edit it in Settings > Workspace. ${error instanceof Error ? error.message : String(error)}`].filter(Boolean).join(" "); }
        if (models.length > originalCount) modelDiscoveryWarning = [modelDiscoveryWarning, live.length ? 'Some models are from your fallback list; account access is unverified. Test them in Settings > Workspace.' : 'Showing the saved catalog and fallback models; account access is unverified. Refresh to retry.'].filter(Boolean).join(' ');
    }
  }
  const configuredModel = readTomlString(configRaw, "model");
  const configuredEffort = readTomlString(configRaw, "model_reasoning_effort");
  const projects = (vscode.workspace.workspaceFolders ?? []).map(folder => ({ id: folder.uri.fsPath, label: folder.name, path: folder.uri.fsPath }));
  for (const project of readWorkspaceProjects()) {
    if (!projects.some(item => (process.platform === 'win32' ? item.path.toLowerCase() === project.path.toLowerCase() : item.path === project.path))) projects.push(project);
  }
  for (const root of await readKnownProjectRoots(codexHome)) {
    const same = (value: string) => process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
    if (!projects.some(project => same(project.path) === same(root))) projects.push({ id: root, label: path.basename(root), path: root });
  }
  return {
    models,
    ...(modelDiscoveryWarning ? { modelDiscoveryWarning } : {}),
    ...(projects.length ? { projects } : {}),
    defaultModel: models.some((model) => model.id === configuredModel) ? configuredModel : models[0]?.id,
    defaultReasoningEffort: REASONING_EFFORT_PATTERN.test(configuredEffort ?? "")
      ? configuredEffort
      : (models.find(model => model.id === configuredModel) ?? models[0])?.defaultReasoningEffort,
    defaultSandboxMode: "danger-full-access"
  };
}

export async function loadCodexModels(): Promise<{ ids: string; message: string }> {
  assertRuntimeModuleEnabled('codex');
  const home = resolveCodexHome();
  const [auth, config] = await Promise.all([
    readSmallOptionalFile(path.join(home, 'auth.json'), MAX_CONFIG_BYTES),
    readSmallOptionalFile(path.join(home, 'config.toml'), MAX_CONFIG_BYTES)
  ]);
  const provider = readTomlString(config, 'model_provider');
  if (provider && provider !== 'openai') throw new Error('Codex fallback models are for the OpenAI provider. Switch providers before loading this list.');
  const account = apiAccountIdentity('openai');
  const identity = createHash('sha256').update(JSON.stringify([auth, config, account, getCodexManagerConfiguration().get('codexCliPath', ''), managedCodexCli()])).digest('hex');
  const models = await readLiveCliModels(home, identity, true);
  if (!models.length) throw new Error('Codex returned no visible models. The saved fallback list was kept. Check sign-in and retry.');
  if (home !== resolveCodexHome() || account !== apiAccountIdentity('openai') || auth !== await readSmallOptionalFile(path.join(home, 'auth.json'), MAX_CONFIG_BYTES) || config !== await readSmallOptionalFile(path.join(home, 'config.toml'), MAX_CONFIG_BYTES)) throw new Error('The account or provider changed while loading models. The saved list was kept; retry.');
  await rememberDiscoveredCodexModels(models.map(model => model.id));
  return { ids: readCodexFallbackCatalog(), message: `Loaded ${models.length} models. The saved fallback list is updated.` };
}

export async function testCodexModel(model: string): Promise<string> {
  assertRuntimeModuleEnabled('codex');
  if (!hasApiAccountRuntime()) return withApiAccountRuntime(() => testCodexModel(model));
  if (parseCodexFallbackModelIds(model).length !== 1 || !MODEL_ID_PATTERN.test(model)) throw new Error('Enter one valid Codex model ID to test.');
  const home = resolveCodexHome(), account = apiAccountIdentity('openai');
  const auth = await readSmallOptionalFile(path.join(home, 'auth.json'), MAX_CONFIG_BYTES);
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-manager-model-test-'));
  const controller = new AbortController();
  let rpc: CodexAppServerRpc | undefined;
  let threadId: string | undefined, turnId: string | undefined, completed = false;
  let shutdown: Promise<void> | undefined;
  const close = () => shutdown ??= (async () => {
    try {
      if (rpc && threadId && turnId && !completed) await rpc.request('turn/interrupt', { threadId, turnId }, 1000);
    } catch { /* The timeout remains unconfirmed if the remote host cannot acknowledge interruption. */ }
    finally { await rpc?.close(); }
  })();
  const abort = () => { void close(); };
  controller.signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('Model test timed out. Access is unconfirmed; retry when connected.')), 20_000);
  try {
    await waitWithin((async () => {
      const executable = await resolveCodexCliExecutable();
      controller.signal.throwIfAborted();
      rpc = await openCodexAppServer(executable, directory, controller.signal);
      controller.signal.throwIfAborted();
      const result = await rpc.request<{ thread?: { id?: string; ephemeral?: boolean }; model?: string }>('thread/start', {
        model, cwd: directory, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never',
        ...(activeApiAccount('openai') ? { modelProvider: 'manager_api' } : {}),
        baseInstructions: 'This is a model availability test. Reply only OK. Do not use tools.'
      }, 10_000);
      controller.signal.throwIfAborted();
      if (!result.thread?.id || result.thread.ephemeral !== true || result.model !== model) throw new Error('Codex did not confirm the requested model in a temporary test session. Access is unconfirmed. Update Codex and retry.');
      threadId = result.thread.id;
      await rpc.startAndWaitForTurn(threadId, { threadId, model, input: [{ type: 'text', text: 'Reply only OK. Do not use tools.' }] }, 15_000, id => { turnId = id; });
      completed = true;
      controller.signal.throwIfAborted();
    })(), 20_000, 'Model test timed out. Access is unconfirmed; retry when connected.', controller.signal);
    if (home !== resolveCodexHome() || account !== apiAccountIdentity('openai') || auth !== await readSmallOptionalFile(path.join(home, 'auth.json'), MAX_CONFIG_BYTES)) throw new Error('The account changed during the test. Access is unconfirmed; test again.');
    return `${model} completed a test request successfully.`;
  } finally {
    clearTimeout(timer); controller.abort(); controller.signal.removeEventListener('abort', abort);
    await close();
    if (path.dirname(directory) === path.resolve(os.tmpdir()) && path.basename(directory).startsWith('codex-manager-model-test-')) await fs.rm(directory, { recursive: true, force: true });
  }
}

export async function readCodexSkills(project: string): Promise<{ skills: Array<{ name: string; description: string }>; warning?: string }> {
  const home = resolveCodexHome(), controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Skill discovery timed out. Retry when connected.')), 12_000);
  let rpc: CodexAppServerRpc | undefined;
  const abort = () => { void rpc?.close(); };
  controller.signal.addEventListener('abort', abort, { once: true });
  try {
    const executable = await resolveCodexCliExecutable();
    controller.signal.throwIfAborted();
    rpc = await openCodexAppServer(executable, project, controller.signal);
    if (home !== resolveCodexHome()) throw new Error('Codex home changed. Retry skill discovery.');
    const response = await rpc.request<{ data?: Array<{ cwd?: string; errors?: unknown[]; skills?: Array<{ name?: unknown; description?: unknown; enabled?: unknown }> }> }>('skills/list', { cwds: [project], forceReload: true }, 10_000);
    controller.signal.throwIfAborted();
    if (home !== resolveCodexHome()) throw new Error('Codex home changed. Retry skill discovery.');
    if (!Array.isArray(response?.data)) throw new Error('Codex returned an unreadable skill list. Update Codex and retry.');
    const skills = new Map<string, { name: string; description: string }>();
    let partial = false;
    for (const group of response.data.slice(0, 100)) {
      if (!group || typeof group !== 'object') continue;
      if (typeof group.cwd === 'string' && (process.platform === 'win32' ? path.resolve(group.cwd).toLowerCase() !== path.resolve(project).toLowerCase() : path.resolve(group.cwd) !== path.resolve(project))) continue;
      if (!Array.isArray(group.skills)) throw new Error('Codex returned an unreadable project skill list. Update Codex and retry.');
      if (Array.isArray(group.errors) && group.errors.length) partial = true;
      for (const skill of group.skills.slice(0, 1000)) if (skill && skill.enabled !== false && typeof skill.name === 'string' && /^[a-z0-9][a-z0-9_.:-]{0,159}$/i.test(skill.name)) {
        if (!skills.has(skill.name)) skills.set(skill.name, { name: skill.name, description: typeof skill.description === 'string' ? skill.description.slice(0, 1000) : '' });
      }
    }
    return { skills: [...skills.values()].slice(0, 1000), ...(partial ? { warning: 'Some skills could not be loaded. Available skills are shown; retry after checking their files.' } : {}) };
  } finally { clearTimeout(timer); controller.signal.removeEventListener('abort', abort); await rpc?.close(); }
}

export async function sendCodexCliSessionMessage(options: {
  sessionId: string;
  text: string;
  attachments?: ChatAttachment[];
  model?: string;
  reasoningEffort?: string;
  sandboxMode?: DashboardCliSandboxMode;
  projectPath?: string;
  onStarted?: () => void;
  signal?: AbortSignal;
  clearManualStop?: boolean;
  interruptedOnly?: boolean;
  preferPrivate?: boolean;
  nativeOnly?: boolean;
}): Promise<'steered' | void> {
  options = { ...options, model: normalizeWorkspaceModel(options.model) };
  if (!hasApiAccountRuntime()) return withApiAccountRuntime(() => sendCodexCliSessionMessage(options));
  options.signal?.throwIfAborted();
  validateSessionId(options.sessionId);
  if (!providerRoutingSuppressed()) {
    if (providerConversation(options.sessionId)?.starting) throw new Error('The provider switch is still awaiting confirmation. Refresh before sending another message.');
    const nativeId = nativeSessionId(options.sessionId);
    const currentProvider = antigravity.isAntigravitySession(nativeId) ? 'antigravity' : claude.isClaudeSession(nativeId) ? 'claude' : 'codex';
    if (options.model && providerForWorkspaceModel(options.model) !== currentProvider) return switchSessionProvider(options);
    if (antigravity.isAntigravitySession(nativeId)) return antigravity.sendAntigravityMessage(nativeId, options);
    return withNativeSession(() => sendCodexCliSessionMessage({ ...options, sessionId: nativeId }));
  }
  if (claude.isClaudeSession(options.sessionId)) return claude.sendClaudeMessage(options.sessionId, options);
  if (antigravity.isAntigravitySession(options.sessionId)) {
    if (options.model && providerForWorkspaceModel(options.model) !== 'antigravity') return switchSessionProvider(options);
    return antigravity.sendAntigravityMessage(options.sessionId, options);
  }
  assertRuntimeModuleEnabled('codex');
  newSessionFailures.delete(options.sessionId);
  const prepared = prepareChatInput(options.text, options.attachments);
  const text = prepared.text;
  options = { ...options, ...prepared };
  if (!text) throw new Error("Write a message before sending it to Codex.");
  if (text.length > MAX_CLI_PROMPT_CHARS) {
    throw new Error(`The message is too long. Keep it under ${MAX_CLI_PROMPT_CHARS.toLocaleString()} characters.`);
  }
  if (options.model && !MODEL_ID_PATTERN.test(options.model)) throw new Error("The selected Codex model is invalid.");
  if (options.reasoningEffort && !REASONING_EFFORT_PATTERN.test(options.reasoningEffort)) {
    throw new Error("The selected reasoning effort is invalid.");
  }
  if (options.sandboxMode && !isCliSandboxMode(options.sandboxMode)) {
    throw new Error("The selected access mode is invalid.");
  }
  const cwd = await resolveRecordedSessionProject(options.sessionId, options.projectPath);
  options.signal?.throwIfAborted();
  const attachmentHome = resolveCodexHome();
  options.text = await materializeChatAttachments(options.text, options.attachments, cwd, options.signal, { home: attachmentHome, sessionId: options.sessionId });
  if (resolveCodexHome() !== attachmentHome) throw new Error("The Codex home changed while storing attachments. Refresh before sending.");
  options.signal?.throwIfAborted();
  if (options.clearManualStop) clearCodexSessionManualStop(resolveCodexHome(), options.sessionId);
  return sendCodexQuestionReply(attachmentHome, options.sessionId, options.text, () => readCodexCliSessionMessages(options.sessionId, attachmentHome), onAttempt => sendAppServerSessionMessage(options, cwd, onAttempt, attachmentHome));
}

/** Continue a quota-rejected conversation through the next enabled harness. */
export async function autoSwitchSessionProviderForQuota(sessionId: string): Promise<boolean> {
  const session = await readCodexCliSessionSummary(sessionId, undefined, false);
  if (!session || session.status !== 'idle' || session.archived || session.locked || session.subAgent || session.parentSessionId) return false;
  const current = session.provider ?? 'codex';
  if (current === 'antigravity') return false;
  if (current !== 'codex' && !(current === 'claude' && activeApiAccount('anthropic')) && await providerCanContinue(current)) {
    // Another account of the same provider has quota. The turn start switches to it.
    await sendCodexCliSessionMessage({ sessionId, text: 'Continue the interrupted request. Preserve completed work and avoid repeating actions already confirmed.' });
    return true;
  }
  const catalogue = await readCodexCliComposerConfig(resolveCodexHome(), true, false);
  const order = ['codex', 'claude', 'antigravity'] as const;
  const start = order.indexOf(current);
  const candidates = [...order.slice(start + 1), ...order.slice(0, Math.max(0, start + 1))];
  const fallback = candidates.flatMap(provider => catalogue.models.filter(model => model.provider === provider))[0];
  if (!fallback) return false;
  await sendCodexCliSessionMessage({ sessionId, text: 'Continue the interrupted request through this provider. Preserve completed work and avoid repeating actions already confirmed.', model: fallback.id });
  return true;
}

export async function resumeNativeProviderSessions(signal?: AbortSignal): Promise<number> {
  const sessions = [...claude.listClaudeSessions(), ...antigravity.listAntigravitySessions()]
    .filter(session => {
      if (session.status !== 'idle' || session.interrupted !== true || session.autoResumeEnabled === false || session.archived || session.locked || session.stopped || session.queueEnabled) return false;
      if (session.provider !== 'antigravity') return true;
      const lastError = [...antigravity.readAntigravityHistory(session.id).messages].reverse().find(message => message.kind === 'error')?.text ?? '';
      return !isCodexQuotaInterruption(lastError) && !antigravity.invalidAntigravityMedia.test(lastError);
    });
  let resumed = 0;
  for (const session of sessions) {
    signal?.throwIfAborted();
    try {
      await sendCodexCliSessionMessage({ sessionId: session.id, text: 'Continue the interrupted request. Preserve completed work and avoid repeating actions already confirmed.' });
      resumed++;
    } catch (error) { recordPersistentEvent('warning', 'auto-resume', 'Native provider session could not resume', { sessionRef: toLogRef(session.id), provider: session.provider }, error); }
  }
  return resumed;
}

async function readLiveCliModels(codexHome: string, identity: string, force = false): Promise<DashboardCliComposerConfig["models"]> {
  const normalizedHome = `${path.resolve(codexHome)}:${identity}`;
  const now = Date.now();
  const cache = cliModelListCache;
  const cacheTtl = cache?.models.length ? CLI_MODEL_LIST_CACHE_TTL_MS : CLI_MODEL_LIST_FAILURE_TTL_MS;
  if (!force && cache?.codexHome === normalizedHome && now - cache.fetchedAt < cacheTtl) return cache.models;
  if (!force && cliModelListProbe && cliModelListProbeHome === normalizedHome) return cliModelListProbe;
  const fetchModels = async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error('Model discovery timed out.')), APP_SERVER_MODEL_LIST_TIMEOUT_MS);
      try {
        const models: DashboardCliComposerConfig['models'] = [];
        let cursor: string | undefined;
        const seen = new Set<string>();
        do {
          const response = await waitWithin(runCodexAppServerRequest<{ data?: unknown; nextCursor?: string | null }>(
            'model/list', { includeHidden: false, limit: 100, ...(cursor ? { cursor } : {}) }, APP_SERVER_MODEL_LIST_TIMEOUT_MS, controller.signal
          ), APP_SERVER_MODEL_LIST_TIMEOUT_MS, 'Model discovery timed out.', controller.signal);
          models.push(...parseCliModels(JSON.stringify(response)));
          cursor = response.nextCursor ?? undefined;
          if (cursor && (seen.has(cursor) || seen.size >= 10)) throw new Error('Model discovery returned incomplete pages.');
          if (cursor) seen.add(cursor);
        } while (cursor);
        return [...new Map(models.map(model => [model.id, model])).values()];
      } finally { clearTimeout(timer); controller.abort(); }
    } catch (error) {
      if (force) throw error;
      // The composer can still open with an empty model list when the live
      // catalog is unavailable (for example while the CLI is signing in).
      return [];
    }
  };
  if (force) {
    const models = await fetchModels();
    cliModelListCache = { codexHome: normalizedHome, models, fetchedAt: Date.now() };
    return models;
  }
  cliModelListProbeHome = normalizedHome;
  cliModelListProbe = fetchModels()
    .then((models) => {
      cliModelListCache = { codexHome: normalizedHome, models, fetchedAt: Date.now() };
      return models;
    })
    .finally(() => {
      if (cliModelListProbeHome === normalizedHome) { cliModelListProbe = undefined; cliModelListProbeHome = undefined; }
    });
  return cliModelListProbe;
}

export function startCodexCliSession(options: Parameters<typeof runNewCodexCliSession>[0]): Promise<string> {
  options = { ...options, model: normalizeWorkspaceModel(options.model) };
  if (!hasApiAccountRuntime()) return withApiAccountRuntime(() => startCodexCliSession(options));
  const provider = providerForWorkspaceModel(options.model);
  return runWithDebugOperation("session-start", "Start conversation", () => startCodexCliSessionInternal(options), {
    provider, runtime: provider === "claude" ? "claude-cli" : provider === "antigravity" ? "antigravity-cli" : "codex-app-server", source: "new-conversation"
  }, id => ({ outcome: "started", sessionRef: toSessionLogRef(id) }));
}

async function startCodexCliSessionInternal(options: Parameters<typeof runNewCodexCliSession>[0]): Promise<string> {
  const home = path.resolve(resolveCodexHome());
  const provider = providerForWorkspaceModel(options.model);
  if (provider === 'antigravity' || provider === 'claude') {
    let projectPath: string;
    try { projectPath = resolveCliProjectPath(options.projectPath); }
    catch {
      await readKnownProjectRoots(home, true);
      projectPath = resolveCliProjectPath(options.projectPath);
    }
    const start = provider === 'antigravity' ? antigravity.startAntigravitySession : claude.startClaudeSession;
    return start({ ...options, projectPath });
  }
  try { assertRuntimeModuleEnabled('codex'); } catch (error) { return Promise.reject(error instanceof Error ? error : new Error(String(error))); }
  return new Promise((resolve, reject) => {
    let createdId: string | undefined;
    void runNewCodexCliSession(options, (id) => {
      createdId = id;
      try { recordSessionInitiator(id); } catch (error) { console.warn("[codexManager] session creator could not be saved", error); }
      newSessionFailures.delete(id);
      recentNewSessions.set(id, { home, summary: { id, title: options.text.trim().slice(0, 80) || "New Codex chat", model: options.model, reasoningEffort: options.reasoningEffort, runningSince: Date.now(), status: "running", canStop: true, runningBy: "Codex Manager", projectPath: resolveCliProjectPath(options.projectPath), updatedAt: new Date().toISOString(), archived: false }, text: options.text });
      if (recentNewSessions.size > 30) recentNewSessions.delete(recentNewSessions.keys().next().value!);
      resolve(id);
    }).then(resolve, (error: unknown) => {
      const failure = error instanceof Error ? error : new Error(String(error));
      if (!createdId) { reject(failure); return; }
      if (!(failure instanceof CodexCliTurnCancelledError)) newSessionFailures.set(createdId, failure);
      if (newSessionFailures.size > 30) newSessionFailures.delete(newSessionFailures.keys().next().value!);
      recordPersistentEvent("error", "session-start", "New session first turn failed", { sessionRef: toSessionLogRef(createdId), reason: failure.message });
    });
  });
}

function readNewCodexCliSessionSummaryNative(sessionId: string): DashboardCliSessionSummary | undefined {

  if (claude.isClaudeSession(sessionId)) return claude.readClaudeSession(sessionId);
  if (antigravity.isAntigravitySession(sessionId)) return antigravity.readAntigravitySession(sessionId);
  const summary = getRecentNewSession(sessionId)?.summary;
  if (!summary) return undefined;
  const home = resolveCodexHome();
  const running = ownsSessionTurn(home, sessionId);
  const access = getNativeCodexSessionAccess(home, sessionId) ?? readSavedCodexSessionAccess(home, sessionId)?.access ?? summary.access;
  return { ...summary, ...(access ? { access, sandboxMode: access.mode } : {}), status: running ? "running" : "idle", canStop: running, steerTurnId: running ? steerableSessionTurn(home, sessionId) : undefined };
}

async function runNewCodexCliSession(options: {
  text: string;
  attachments?: ChatAttachment[];
  model?: string;
  reasoningEffort?: string;
  sandboxMode?: DashboardCliSandboxMode;
  autoApprove?: boolean;
  projectPath?: string;
  onCreated?: (id: string) => void;
}, onStarted: (sessionId: string) => void): Promise<string> {
  options = { ...options, sandboxMode: options.sandboxMode ?? 'danger-full-access', autoApprove: options.autoApprove === undefined ? true : options.autoApprove };
  if (options.autoApprove !== undefined && typeof options.autoApprove !== 'boolean') throw new Error('Auto approval must be on or off.');
  const prepared = prepareChatInput(options.text, options.attachments);
  const text = prepared.text;
  options = { ...options, ...prepared };
  if (!text) throw new Error("Write a message before starting a Codex chat.");
  if (text.length > MAX_CLI_PROMPT_CHARS) {
    throw new Error(`The message is too long. Keep it under ${MAX_CLI_PROMPT_CHARS.toLocaleString()} characters.`);
  }
  if (options.model && !MODEL_ID_PATTERN.test(options.model)) throw new Error("The selected Codex model is invalid.");
  if (options.reasoningEffort && !REASONING_EFFORT_PATTERN.test(options.reasoningEffort)) {
    throw new Error("The selected reasoning effort is invalid.");
  }
  if (options.sandboxMode && !isCliSandboxMode(options.sandboxMode)) {
    throw new Error("The selected access mode is invalid.");
  }
  try { resolveCliProjectPath(options.projectPath); }
  catch { await readKnownProjectRoots(resolveCodexHome(), true); }
  return startAppServerSession(options, onStarted);
}

async function startAppServerSession(options: {
  text: string;
  attachments?: ChatAttachment[];
  model?: string;
  reasoningEffort?: string;
  sandboxMode?: DashboardCliSandboxMode;
  autoApprove?: boolean;
  projectPath?: string;
  onCreated?: (id: string) => void;
}, onStarted: (sessionId: string) => void): Promise<string> {
  const home = path.resolve(resolveCodexHome());
  const cwd = resolveCliProjectPath(options.projectPath);
  await assertUsableCliProjectPath(cwd);
  const pendingUpload = needsChatAttachmentFiles(options.attachments ?? []) ? randomUUID() : undefined;
  options.text = await materializeChatAttachments(options.text, options.attachments, cwd, undefined, pendingUpload ? { home, sessionId: pendingUpload, pending: true } : undefined);
  if (path.resolve(resolveCodexHome()) !== home) throw new Error("The Codex home changed while storing attachments. Refresh before sending.");
  const live = reserveCodexSessionLive();
  let rpc: CodexAppServerRpc | undefined;
  let detachPrompts: () => void = () => undefined;
  let threadId: string | undefined;
  let dispatchAuth: string | undefined;
  try {
    assertRuntimeModuleEnabled('codex');
    const executable = await resolveCodexCliExecutable();
    if (path.resolve(resolveCodexHome()) !== home) throw new Error("The Codex home changed while preparing the CLI. No session was started.");
    const writer = await openSessionWriter(executable, cwd, home);
    rpc = writer.rpc;
    recordPersistentEvent("info", "session-start", "Official app-server thread/start requested", { transport: rpc.transport });
    const result = await rpc.request<{ thread?: { id?: unknown } }>("thread/start", {
      cwd,
      ...(activeApiAccount('openai') ? { modelProvider: 'manager_api' } : {}),
      ...(options.model ? { model: options.model } : {}),
      ...(options.sandboxMode === 'danger-full-access' ? { permissions: ':danger-full-access' } : options.sandboxMode ? { sandbox: options.sandboxMode } : {}),
      approvalPolicy: options.autoApprove ? "never" : "on-request"
    });
    const candidateThreadId = typeof result.thread?.id === "string" ? result.thread.id : undefined;
    if (!candidateThreadId || !SESSION_ID_PATTERN.test(candidateThreadId)) throw new Error("Codex app-server did not return a valid session ID.");
    threadId = candidateThreadId;
    rememberStandaloneQuotaOrigin(home, threadId, writer.auth);
    options.onCreated?.(threadId);
    if (path.resolve(resolveCodexHome()) !== home) throw new Error('The Codex home changed while starting the conversation. No message was sent.');
    if (pendingUpload) adoptCodexAttachmentFiles(home, pendingUpload, threadId);
    live.attach(threadId, rpc, parseCodexAppServerThreadItems, () => isAppServerTurnCancelled(threadId!));
    detachPrompts = attachSessionSettingsAndPrompts(rpc, home, threadId);
    activeAppServerTurns.set(threadId, { home, rpc });
    const applied = await syncCodexSessionAccess(rpc, threadId, { ...sessionAccessSettings(options.sandboxMode!, cwd), ...(options.autoApprove !== undefined ? { approvalPolicy: options.autoApprove ? "never" : "on-request" } : {}) }, result);
    if (!rememberSessionAccess(home, threadId, applied.access, applied.settings)) throw new Error('Codex applied the access choice, but recovery storage could not save it. Refresh before starting this session again.');
    await reviewCodexHookTrust(rpc, threadId, undefined, () => isConfirmedSessionAutoApproval(home, candidateThreadId));
    if (isAppServerTurnCancelled(threadId)) throw new CodexCliTurnCancelledError();
    if (path.resolve(resolveCodexHome()) !== home) throw new Error('The Codex home changed during hook review. No message was sent.');
    dispatchAuth = await bindStandaloneQuotaDispatch(home, threadId, writer.auth);
    await rpc.startAndWaitForTurn(threadId, {
      threadId: candidateThreadId,
      input: appServerChatInput(options.text.trim(), options.attachments),
      cwd,
      ...(options.model ? { model: options.model } : {}),
      ...(options.reasoningEffort ? { effort: options.reasoningEffort } : {}),
      ...(options.sandboxMode ? sessionAccessSettings(options.sandboxMode, cwd) : {})
    }, CLI_TURN_TIMEOUT_MS, (turnId) => {
      publishManagerTurn(candidateThreadId, turnId);
      rememberSessionRuntime(home, candidateThreadId, 'app-server');
      live.started(turnId);
      onStarted(candidateThreadId);
    });
    live.finish("completed");
    return threadId;
  } catch (error) {
    const cancelled = error instanceof CodexAppServerTurnInterruptedError || (threadId !== undefined && isAppServerTurnCancelled(threadId));
    if (!cancelled && threadId) recordStandaloneQuotaFailure(home, threadId, live.streamId, dispatchAuth, error);
    live.finish(cancelled ? "cancelled" : error instanceof CodexAppServerDisconnectedError ? "disconnected" : "failed", error instanceof Error ? error.message : String(error));
    if (cancelled) throw new CodexCliTurnCancelledError();
    throw error;
  } finally {
    detachPrompts();
    try { await rpc?.close(); } finally { if (threadId) releaseManagerTurn(threadId); live.dispose(); }
  }
}

async function waitForCancelledTurnRelease(home: string, sessionId: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const app = activeAppServerTurns.get(sessionId);
    const native = ownedNativeTurn(home, sessionId);
    if ((!app || !app.cancelRequested && !isAppServerTurnSettling(home, sessionId)) && (!native || !native.cancelled)) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

type StandaloneQuotaDispatch = {
  settings: NonNullable<ReturnType<typeof readSavedCodexSessionAccess>>['settings'];
  verify(auth: string): Promise<void>;
  beforeDispatch(auth: string): Promise<void>;
  onAccepted(turnId: string): void;
};

async function sendAppServerSessionMessage(options: {
  sessionId: string;
  text: string;
  attachments?: ChatAttachment[];
  model?: string;
  reasoningEffort?: string;
  sandboxMode?: DashboardCliSandboxMode;
  projectPath?: string;
  onStarted?: () => void;
  signal?: AbortSignal;
  interruptedOnly?: boolean;
  preferPrivate?: boolean;
  nativeOnly?: boolean;
  goalContinuation?: boolean;
  nativeGoalResume?: { status: string; origin: "user" | "automatic" };
  claimGoalContinuation?: (turnId: string) => boolean;
  onGoalAlreadyRunning?: () => void;
  clearManualStop?: boolean;
  quotaRecovery?: StandaloneQuotaDispatch;
}, cwd: string, onAttempt?: (attempted: boolean) => void, home = resolveCodexHome()): Promise<'steered' | void> {
  const standalone = vscode.env.appHost === 'node';
  // Guidance uses the owner's connection; its running turn already holds the mutation lease.
  const owned = activeAppServerTurns.get(options.sessionId);
  const steerTurnId = owned?.home === path.resolve(home) ? owned.turnId : undefined;
  if (steerTurnId && !isAppServerTurnSettling(home, options.sessionId) && !options.interruptedOnly && !options.goalContinuation) {
    await steerCodexCliSessionTurnOnce({ sessionId: options.sessionId, text: options.text, attachments: options.attachments?.filter(file => file.kind === 'image'), expectedTurnId: steerTurnId, projectPath: cwd }, onAttempt ?? (() => undefined), options.signal);
    options.onStarted?.();
    return 'steered';
  }
  return runCliSessionMutation(options.sessionId, "Codex turn", async (leaseSignal): Promise<'steered' | void> => {
  if (options.claimGoalContinuation) options.signal = options.signal ? AbortSignal.any([options.signal, leaseSignal]) : leaseSignal;
  options.signal?.throwIfAborted();
  if (readCodexSessionPreferences(resolveCodexHome(), [options.sessionId]).get(options.sessionId)?.manualStop)
    throw new Error('This session was explicitly stopped. Resume it or send a new message to continue.');
  await waitForCancelledTurnRelease(resolveCodexHome(), options.sessionId);
  if (resolveCodexHome() !== home) throw new Error('The Codex home changed. Your message was not sent.');
  const activeHome = home;
  const wasRunning = getNativeCodexSessionRunning(activeHome, options.sessionId);
  // A manual send must recheck ownership instead of inheriting a stale running/lock probe.
  writerLockProbes.delete(path.join(activeHome, SESSION_LOCK_DIRECTORY));
  const inspection = new AbortController();
  const inspectionSignal = options.signal ? AbortSignal.any([inspection.signal, options.signal]) : inspection.signal;
  let running: boolean;
  try { running = await waitWithin(inspectCliSessionRunning(activeHome, options.sessionId, undefined, false, inspectionSignal, true), 25_000, 'Session ownership could not be verified. Your message was not sent.', inspectionSignal); }
  finally { inspection.abort(); }
  options.signal?.throwIfAborted();
  if (resolveCodexHome() !== activeHome) throw new Error('The Codex home changed. Your message was not sent.');
  recordNativeSessionStatus(activeHome,options.sessionId,running);
  if (running) {
    if (options.quotaRecovery) throw new Error('Another turn is already running in this conversation.');
    const nativeRunning = await readNativeCodexSessionRunning(activeHome, options.sessionId, options.signal, true);
    options.signal?.throwIfAborted();
    if (resolveCodexHome() !== home) throw new Error('The Codex home changed. Your message was not sent.');
    if (readCodexSessionPreferences(home, [options.sessionId]).get(options.sessionId)?.manualStop)
      throw new Error('This session was explicitly stopped. Your message was not sent.');
    const activeTurnId = activeAppServerTurns.get(options.sessionId)?.turnId ?? getNativeCodexSessionTurnId(activeHome, options.sessionId);
    if (options.interruptedOnly && (nativeRunning === true || activeAppServerTurns.get(options.sessionId)?.home === path.resolve(home))) return;
    if (options.goalContinuation) {
      if (nativeRunning === true || activeTurnId && activeAppServerTurns.get(options.sessionId)?.home === path.resolve(home)) {
        options.onGoalAlreadyRunning?.();
        return;
      }
      if (nativeRunning !== false) throw new Error("Another Codex writer may own this goal. Check the conversation before resuming.");
    }
    if (!options.goalContinuation && activeTurnId && (nativeRunning === true || activeAppServerTurns.has(options.sessionId))) {
      // Text and document uploads are already included in the prepared message.
      await steerCodexCliSessionTurnOnce({ sessionId: options.sessionId, text: options.text, attachments: options.attachments?.filter(file => file.kind === 'image'), expectedTurnId: activeTurnId, projectPath: cwd }, onAttempt ?? (() => undefined), options.signal);
      options.onStarted?.();
      return 'steered' as const;
    }
    if (nativeRunning !== false) throw new Error(nativeRunning === true
      ? "Codex is running, but its active turn could not be verified. Your message was kept; refresh the session and retry or queue it until the turn finishes."
      : "The session has a live writer, but its Codex owner could not be reached. Your message was kept; queued messages retry when the owner connects or the turn ends. For immediate guidance use the window running this turn.");
  }
  if (wasRunning === true) recordPersistentEvent('info', 'session-send', 'Stale session state cleared before sending', { sessionRef: toSessionLogRef(options.sessionId) });
  const savedAccess = standalone ? readSavedCodexSessionAccess(resolveCodexHome(), options.sessionId)?.access : undefined;
  // A session started with a restricted sandbox keeps it on every later standalone turn.
  const standaloneMode = savedAccess?.mode && savedAccess.mode !== 'danger-full-access' ? savedAccess.mode : undefined;
  const standaloneApproval = savedAccess?.mode ? savedAccess.approvalPolicy ?? 'never' : 'never';
  const standaloneAccess = { ...sessionAccessSettings(standaloneMode ?? 'danger-full-access', cwd, savedAccess?.networkAccess), approvalPolicy: standaloneApproval };
  const params = {
    threadId: options.sessionId, input: appServerChatInput(options.text.trim(), options.attachments), cwd,
    ...(options.model ? { model: options.model } : {}), ...(options.reasoningEffort ? { effort: options.reasoningEffort } : {}),
    ...(!standalone && options.sandboxMode ? sessionAccessSettings(options.sandboxMode, cwd) : {})
  };
  const transcript = await findCliSessionTranscript(resolveCodexHome(), options.sessionId, options.signal);
  await readRecentTranscriptTurnState(transcript);
  const previous = transcript ? cliTranscriptTurnStateCache.get(transcript)?.turnId : undefined;
  const claimContinuation = async (): Promise<boolean> => {
    if (!options.claimGoalContinuation) return true;
    const turnId = await readCompletedCodexTurnId(transcript);
    options.signal?.throwIfAborted();
    return Boolean(turnId && options.claimGoalContinuation(turnId));
  };
  const needsContinuation = async (): Promise<boolean> => {
    options.signal?.throwIfAborted();
    if (resolveCodexHome() !== home) throw new Error("The active account home changed. No continuation was sent.");
    if (readCodexSessionPreferences(home, [options.sessionId]).get(options.sessionId)?.manualStop)
      throw new Error("This session was explicitly stopped while starting. It was left stopped.");
    if (options.goalContinuation) {
      const goals = await readCodexSessionGoals(home, [options.sessionId]);
      const goal = goals?.get(options.sessionId);
      if (options.claimGoalContinuation && goal?.status !== 'active') return false;
      if (!goals || !goal || (options.nativeGoalResume ? goal.status !== options.nativeGoalResume.status : !['active','usage_limited'].includes(goal.status)))
        throw new Error('The goal changed or was paused. Private recovery was not started.');
    }
    if (!options.interruptedOnly) return true;
    const state = await readRecentTranscriptTurnState(transcript);
    options.signal?.throwIfAborted();
    if (resolveCodexHome() !== home) throw new Error("The active account home changed. No continuation was sent.");
    if (readCodexSessionPreferences(home, [options.sessionId]).get(options.sessionId)?.manualStop)
      throw new Error("This session was explicitly stopped while starting. It was left stopped.");
    if (state === "stopped") return options.clearManualStop === true;
    if (state === "unknown") throw new Error("Interrupted work could not be verified. No continuation was sent.");
    return state !== "terminal" || cliTranscriptTurnStateCache.get(transcript!)?.cancelled === true;
  };
  if (!await needsContinuation()) return;
  const nativeStarted = (turnId: string, surface?: 'vscode' | 'desktop') => nativeTurnStarted(home, options.sessionId, turnId, surface);
  const startNative = async () => {
    onAttempt?.(true);
    try {
      const started = await startNativeCodexSessionTurn(home, options.sessionId, params, options.signal, nativeStarted);
      if (!started) onAttempt?.(false);
      return started;
    } catch (error) {
      if (isCodexCapacityInterruption(error instanceof Error ? error.message : String(error)) && !ownedNativeTurn(home, options.sessionId))
        publishNativeTurnState(home, options.sessionId, 'failed', undefined, randomUUID(), error instanceof Error ? error.message : String(error));
      throw error;
    }
  };
  // A Manager API account needs its own runtime and cannot inherit desktop credentials.
  // An explicit standalone recovery must leave an existing native writer alone.
  if (!options.nativeGoalResume && !options.claimGoalContinuation && !activeApiAccount('openai') &&
      ((!options.interruptedOnly || !options.preferPrivate) && getOwnerBridgeState(home, options.sessionId) ||
        !options.preferPrivate && (getNativeCodexSessionRunning(home, options.sessionId) !== undefined || readOpenCodexSessionIds().includes(options.sessionId.toLowerCase()))) &&
      await startNative()) {
    options.onStarted?.();
    await waitForNativeSessionTurn(options.sessionId, transcript, previous, ownedNativeTurn(home, options.sessionId)?.turnId, home);
    return;
  }
  if (options.nativeOnly) throw new CodexNativeOwnerUnavailableError('The original runtime is not ready. No private turn was started.');
  if ((options.interruptedOnly || options.goalContinuation || options.nativeGoalResume) &&
      await hasWindowsSessionWriter(home, options.sessionId)) {
    throw new CodexSessionWriterConflictError('The original Codex app still holds this chat. No private turn was started.');
  }
  let live = reserveCodexSessionLive();
  if (standalone && !options.quotaRecovery) Object.assign(params, standaloneAccess);
  let rpc: CodexAppServerRpc | undefined;
  let dispatchAuth: string | undefined;
  let detachPrompts: () => void = () => undefined;
  const abort = () => { void rpc?.close(); };
  options.signal?.addEventListener("abort", abort, { once: true });
  try {
    assertRuntimeModuleEnabled('codex');
    const executable = await resolveCodexCliExecutable();
    options.signal?.throwIfAborted();
    if (resolveCodexHome() !== home) throw new Error("The Codex home changed while preparing the CLI. No message was sent.");
    const writer = await openSessionWriter(executable, cwd, home, options.signal);
    rpc = writer.rpc;
    if (options.quotaRecovery && !writer.auth) throw new Error('Standalone could not verify the replacement credentials for this turn.');
    options.signal?.throwIfAborted();
    detachPrompts = attachSessionSettingsAndPrompts(rpc, home, options.sessionId);
    const owner: NonNullable<ReturnType<typeof activeAppServerTurns.get>> = { home: path.resolve(home), rpc };
    activeAppServerTurns.set(options.sessionId, owner);
    const resumeThread = (settings: Record<string, unknown>) => owner.rpc.request('thread/resume', {
      threadId: options.sessionId, cwd, excludeTurns: true,
      ...(activeApiAccount('openai') ? { modelProvider: 'manager_api' } : {}), ...settings
    }).catch((error: unknown) => {
      // Only an ownership rejection during thread/resume proves turn/start was never sent.
      if (error instanceof Error && /already has an active writer/i.test(error.message))
        throw new CodexSessionWriterConflictError(error.message, { cause: error });
      throw error;
    });
    const resumeStandalone = async () => {
      const settings = options.quotaRecovery?.settings ?? standaloneAccess;
      if (options.quotaRecovery) await options.quotaRecovery.verify(writer.auth!);
      const current = await resumeThread(!options.quotaRecovery && standaloneMode ? { sandbox: standaloneMode, approvalPolicy: standaloneApproval } : settings);
      const applied = await syncCodexSessionAccess(owner.rpc, options.sessionId, settings, current);
      if (!rememberSessionAccess(home, options.sessionId, applied.access, applied.settings)) throw new Error('Codex applied the session access, but recovery storage could not save it.');
      if (!options.nativeGoalResume) await reviewCodexHookTrust(owner.rpc, options.sessionId, options.signal, () => isConfirmedSessionAutoApproval(home, options.sessionId));
    };
    if (options.nativeGoalResume) {
      if (!await needsContinuation()) return;
      // Reopening an active goal can dispatch before the thread/resume reply.
      await reviewCodexHookTrust(owner.rpc, options.sessionId, options.signal, () => isConfirmedSessionAutoApproval(home, options.sessionId), cwd);
      if (!await needsContinuation() || !await claimContinuation()) return;
      options.signal?.throwIfAborted();
      if (resolveCodexHome() !== home || readCodexSessionPreferences(home, [options.sessionId]).get(options.sessionId)?.manualStop)
        throw new Error("The session was stopped or its Codex home changed before the goal could resume.");
      const { status, origin } = options.nativeGoalResume;
      dispatchAuth = await bindStandaloneQuotaDispatch(home, options.sessionId, writer.auth);
      if (options.quotaRecovery) {
        Object.assign(params, options.quotaRecovery.settings);
        await options.quotaRecovery.beforeDispatch(writer.auth!);
      }
      onAttempt?.(true);
      let started = false;
      const lastCompleted = await rpc.followGoalTurns(options.sessionId, resumeStandalone,
        status !== "active" || origin === "user" ? async stillWaitingForStart => {
          if (!await needsContinuation() || !stillWaitingForStart()) return;
          await options.quotaRecovery?.verify(writer.auth!);
          const result = await owner.rpc.request<{ goal?: { status?: string } }>("thread/goal/set", { threadId: options.sessionId, status: "active", origin }, 10_000);
          if (result.goal?.status !== "active") throw new Error("Codex did not confirm goal activation. Refresh before retrying.");
        } : undefined, CLI_TURN_TIMEOUT_MS,
        turnId => {
          if (started) {
            live.dispose();
            live = reserveCodexSessionLive();
          }
          live.attach(options.sessionId, owner.rpc, parseCodexAppServerThreadItems, () => isAppServerTurnCancelled(options.sessionId));
          publishManagerTurn(options.sessionId, turnId);
          rememberSessionRuntime(home, options.sessionId, 'app-server');
          live.started(turnId);
          if (!started) options.quotaRecovery?.onAccepted(turnId);
          if (!started) {
            started = true;
            options.signal?.removeEventListener("abort", abort);
            options.onStarted?.();
          }
        },
        () => { live.finish("completed"); });
      if (lastCompleted)
        getSqliteStateStore()?.set(GOAL_CONTINUATION_TURN_NAMESPACE, goalResumeKey(home, options.sessionId), lastCompleted);
      if (!started) {
        if (options.quotaRecovery) throw new Error('The provider did not confirm a goal continuation. Review the conversation before retrying.');
        // Some app-server versions restore an active goal without scheduling a turn.
        options.signal?.throwIfAborted();
        const thread = await rpc.request<{ thread?: { status?: { type?: string } } }>('thread/read', { threadId: options.sessionId, includeTurns: false });
        const goals = await readCodexSessionGoals(home, [options.sessionId]);
        if (resolveCodexHome() !== home || readCodexSessionPreferences(home, [options.sessionId]).get(options.sessionId)?.manualStop)
          throw new Error('The session was stopped or its Codex home changed. No fallback prompt was sent.');
        if (thread.thread?.status?.type !== 'idle' || goals?.get(options.sessionId)?.status !== 'active')
          throw new Error('The goal is not confirmed idle and active. No fallback prompt was sent.');
        options.signal?.throwIfAborted();
        live.attach(options.sessionId, rpc, parseCodexAppServerThreadItems, () => isAppServerTurnCancelled(options.sessionId));
        await rpc.startAndWaitForTurn(options.sessionId, { ...params, input: appServerChatInput(CODEX_GOAL_CONTINUE_PROMPT) }, CLI_TURN_TIMEOUT_MS, turnId => {
          publishManagerTurn(options.sessionId, turnId);
          rememberSessionRuntime(home, options.sessionId, 'app-server');
          live.started(turnId);
          options.signal?.removeEventListener('abort', abort);
          options.onStarted?.();
        });
        live.finish('completed');
      }
      return;
    }
    try {
      if (standalone) {
        await resumeStandalone();
      } else {
      const stored = (await readStateSessionRecords(home, options.sessionId))[0];
      const savedAccess = readSavedCodexSessionAccess(home,options.sessionId);
      const remembered = savedAccess?.access;
      const recorded = transcript ? cliTranscriptTurnStateCache.get(transcript)?.access : undefined;
      const inherited = remembered && remembered.updatedAt >= (recorded?.updatedAt ?? 0) ? remembered : recorded;
      const transcriptPolicy = transcript ? cliTranscriptTurnStateCache.get(transcript)?.sandboxPolicy : undefined;
      const sandboxPolicy = stored?.sandboxPolicy && (stored.access?.updatedAt ?? 0) >= (inherited?.updatedAt ?? 0) ? stored.sandboxPolicy
        : recorded && inherited === recorded && transcriptPolicy ? transcriptPolicy : remembered && inherited === remembered ? savedAccess?.settings.sandboxPolicy : undefined;
      const permissions = inherited?.profile && inherited.updatedAt >= (stored?.access?.updatedAt ?? 0) ? inherited.profile : undefined;
      const preserved = savedAccess && inherited === savedAccess.access ? savedAccess.settings : undefined;
      const opaqueProfile = Boolean(recorded && !transcriptPolicy || stored?.access && !stored.sandboxPolicy);
      const defaultSandbox = !options.sandboxMode && !inherited && !stored?.access;
      const approvalPolicy = inherited?.approvalPolicy ?? stored?.approvalPolicy ?? 'never';
      if (approvalPolicy) Object.assign(params, { approvalPolicy });
      const restore = defaultSandbox || options.sandboxMode === 'danger-full-access' ? { permissions: ':danger-full-access' } : !options.sandboxMode && (!opaqueProfile || preserved) ? permissions ? { permissions } : sandboxPolicy ? { sandbox: (inherited?.mode ?? stored?.access?.mode) } : {} : {};
      const result = await resumeThread(restore);
      if (!options.sandboxMode) Object.assign(params, defaultSandbox ? sessionAccessSettings('danger-full-access', cwd) : preserved ?? (!opaqueProfile ? permissions ? { permissions } : sandboxPolicy ? { sandboxPolicy } : {} : {}));
      if (!preserved && !opaqueProfile) rememberSessionAccess(home, options.sessionId, parseCodexSessionAccess(result), result);
      await reviewCodexHookTrust(rpc, options.sessionId, options.signal, () => approvalPolicy === 'never' && isConfirmedSessionAutoApproval(home, options.sessionId));
      }
    }
    catch (error) {
      if (activeApiAccount('openai') || options.preferPrivate || !(error instanceof Error) || !/already has an active writer/i.test(error.message)) throw error;
      if (!await needsContinuation()) return;
      if (!await startNative()) throw error;
      options.signal?.removeEventListener("abort", abort);
      live.dispose(true);
      releaseManagerTurn(options.sessionId); await rpc.close();
      options.onStarted?.();
      await waitForNativeSessionTurn(options.sessionId, transcript, previous, ownedNativeTurn(home, options.sessionId)?.turnId, home);
      live.finish("completed"); return;
    }
    options.signal?.throwIfAborted();
    if (readCodexSessionPreferences(home, [options.sessionId]).get(options.sessionId)?.manualStop)
      throw new Error('This session was explicitly stopped while starting. It was left stopped.');
    if (!await needsContinuation()) return;
    if (!await claimContinuation()) return;
    options.signal?.throwIfAborted();
    if (resolveCodexHome() !== home || readCodexSessionPreferences(home, [options.sessionId]).get(options.sessionId)?.manualStop)
      throw new Error("The session was stopped or its Codex home changed before the turn could start.");
    live.attach(options.sessionId, rpc, parseCodexAppServerThreadItems, () => isAppServerTurnCancelled(options.sessionId));
    dispatchAuth = await bindStandaloneQuotaDispatch(home, options.sessionId, writer.auth);
    if (options.quotaRecovery) {
      Object.assign(params, options.quotaRecovery.settings);
      await options.quotaRecovery.beforeDispatch(writer.auth!);
    }
    onAttempt?.(true);
    await rpc.startAndWaitForTurn(options.sessionId, params, CLI_TURN_TIMEOUT_MS, (turnId) => {
      publishManagerTurn(options.sessionId, turnId);
      rememberSessionRuntime(home, options.sessionId, 'app-server');
      live.started(turnId);
      options.quotaRecovery?.onAccepted(turnId);
      options.signal?.removeEventListener("abort", abort);
      options.onStarted?.();
    });
    live.finish("completed");
  } catch (error) {
    const cancelled = error instanceof CodexAppServerTurnInterruptedError || error instanceof CodexCliTurnCancelledError || isAppServerTurnCancelled(options.sessionId);
    if (!cancelled && !options.quotaRecovery) recordStandaloneQuotaFailure(home, options.sessionId, live.streamId, dispatchAuth, error);
    live.finish(cancelled ? "cancelled" : error instanceof CodexAppServerDisconnectedError ? "disconnected" : "failed", error instanceof Error ? error.message : String(error));
    if (cancelled) throw new CodexCliTurnCancelledError();
    throw error;
  } finally {
    options.signal?.removeEventListener("abort", abort);
    detachPrompts();
    try { await rpc?.close(); } finally { releaseManagerTurn(options.sessionId); live.dispose(); }
  }
  }, Boolean(options.claimGoalContinuation || options.quotaRecovery));
}

export async function readStandaloneQuotaTurnEvidence(home: string, id: string, signal?: AbortSignal) {
  const transcript = await findCliSessionTranscript(home, id, signal);
  const status = await readRecentTranscriptTurnState(transcript);
  return { status, turnId: transcript ? cliTranscriptTurnStateCache.get(transcript)?.turnId : undefined };
}

/** Check shared writers directly; historical conversations cannot hold this lease. */
export async function hasStandaloneQuotaWriters(home: string, signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted();
  if (activeAppServerTurns.size || activeNativeTurns.size) return true;
  const directory = path.join(home, SESSION_LOCK_DIRECTORY);
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  if (entries.length > MAX_SESSION_SCAN_ENTRIES) throw new Error('Standalone could not verify every writer lock.');
  writerLockProbes.delete(directory);
  for (const entry of entries) {
    signal.throwIfAborted();
    if (entry.name.toLowerCase().endsWith('.lock') && (!entry.isFile() || await isWriterLockHeld(path.join(directory, entry.name)))) return true;
  }
  return activeAppServerTurns.size > 0 || activeNativeTurns.size > 0;
}

/** Start only through the private writer and return on the provider's accepted turn. */
export async function dispatchStandaloneQuotaContinuation(
  home: string, session: DashboardCliSessionSummary, failedTurnId: string | undefined,
  dispatch: Omit<StandaloneQuotaDispatch, 'settings'>, signal: AbortSignal
): Promise<string | undefined> {
  assertRuntimeModuleEnabled('codex');
  const id = session.id;
  const access = readSavedCodexSessionAccess(home, id);
  if (!access || access.access.mode !== 'danger-full-access' || access.settings.permissions !== ':danger-full-access' ||
    !access.settings.approvalPolicy) throw new Error('The saved permissions could not be verified for standalone recovery.');
  const goal = session.goal?.status;
  if (session.goal === undefined) throw new Error('Goal storage could not be verified for standalone recovery.');
  if (goal && !['active', 'usage_limited', 'paused'].includes(goal)) return;
  if (goal === 'paused' && isExplicitSessionGoalPause(home, id)) return;
  const cwd = await resolveRecordedSessionProject(id, session.projectPath);
  const verify = async (auth: string) => {
    signal.throwIfAborted();
    const preference = readCodexSessionPreferences(home, [id]).get(id);
    if (resolveCodexHome() !== home || preference?.manualStop || preference?.autoResume === false ||
      preference?.queue || preference?.queueClaimId || preference?.queueClaimedAt || preference?.queueError ||
      isExplicitSessionGoalPause(home, id) || listPendingCodexAppServerPrompts().some(prompt => prompt.threadId === id))
      throw new Error('This conversation was stopped, queued, paused, or is awaiting an answer.');
    const currentAccess = readSavedCodexSessionAccess(home, id);
    if (!currentAccess || currentAccess.access.mode !== access.access.mode ||
      currentAccess.access.profile !== access.access.profile ||
      currentAccess.access.approvalPolicy !== access.access.approvalPolicy ||
      JSON.stringify(currentAccess.settings) !== JSON.stringify(access.settings))
      throw new Error('Conversation permissions changed during recovery.');
    const latest = await readStandaloneQuotaTurnEvidence(home, id, signal);
    if (!failedTurnId || latest.turnId !== failedTurnId || !['failed', 'quota-paused'].includes(latest.status))
      throw new Error('The original failed turn could not be verified as the latest turn.');
    await dispatch.verify(auth);
  };
  let accept!: (id: string) => void;
  const accepted = new Promise<string>(resolve => { accept = resolve; });
  const work = sendAppServerSessionMessage({
    sessionId: id, text: 'Continue if not completed', signal, preferPrivate: true, interruptedOnly: !goal,
    ...(goal ? { goalContinuation: true, nativeGoalResume: { status: goal, origin: 'automatic' as const } } : {}),
    quotaRecovery: {
      settings: access.settings, verify,
      beforeDispatch: async auth => { await verify(auth); await dispatch.beforeDispatch(auth); },
      onAccepted: turnId => { dispatch.onAccepted(turnId); accept(turnId); }
    }
  }, cwd, undefined, home);
  const finished = work.then(() => undefined);
  return Promise.race([accepted, finished]);
}

export class CodexNativeOwnerUnavailableError extends Error {}
export class CodexSessionWriterConflictError extends CodexNativeOwnerUnavailableError {}

export type CodexGoalResumeOutcome = "started" | "running" | "idle";
export const GOAL_CONTINUATION_TURN_NAMESPACE = "goal-continuation-turn";
const goalResumeKey = (home: string, sessionId: string) => `${getCodexHomeStateKey(home)}:${sessionId.toLowerCase()}`;

/** Resume the existing goal in its saved conversation. */
export async function resumeCodexSessionGoal(session: DashboardCliSessionSummary, signal?: AbortSignal, origin: "user" | "automatic" = "automatic", preferPrivate = false, claimContinuation?: (turnId: string) => boolean, verifyRecoveredQuota?: () => Promise<boolean>): Promise<CodexGoalResumeOutcome> {
  assertRuntimeModuleEnabled('codex');
  validateSessionId(session.id);
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(25_000);
  signal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const home = resolveCodexHome();
  if (origin !== 'user' && hasPendingStandaloneQuotaRecovery(home, session.id))
    throw new Error('Standalone quota recovery is still pending for this conversation.');
  if (origin !== 'user' && vscode.env.appHost === 'node' &&
      (await readQuotaInterruptedCodexSessionIds(home, [session.id], signal)).includes(session.id) &&
      !await verifyRecoveredQuota?.())
    throw new Error('Quota interruption must be handled by the conversation’s original runtime or with verified quota. Saved work was retained.');
  signal.throwIfAborted();
  const store = getSqliteStateStore();
  const key = goalResumeKey(home, session.id);
  const verifyAttempt = async () => {
    if (origin === "user") {
      clearCodexSessionManualStop(home, session.id);
      return;
    }
    const pending = store?.get<{ afterTurn?: string }>("goal-resume-unconfirmed", key);
    if (!pending) return;
    const transcript = await findCliSessionTranscript(home, session.id, signal);
    const completed = await readCompletedCodexTurnId(transcript);
    if (!completed || completed === pending.afterTurn) throw new CodexGoalStartUnconfirmedError();
    store?.set("goal-resume-unconfirmed", key, undefined);
  };
  let accepted = false;
  let attempted = false;
  const markAttempt = (afterTurn?: string) => {
    store?.set("goal-resume-unconfirmed", key, { afterTurn });
    attempted = true;
  };
  const clearAttempt = () => store?.set("goal-resume-unconfirmed", key, undefined);
  const handleFailedAttempt = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
      if (attempted && !accepted && (error instanceof CodexNativeOwnerUnavailableError || /already has an active writer/i.test(message) ||
        isCodexQuotaInterruption(message) || isCodexCapacityInterruption(message) || isCodexPermissionInterruption(message)))
      clearAttempt();
  };
  const cwd = await resolveRecordedSessionProject(session.id, session.projectPath);
  signal?.throwIfAborted();
  if (preferPrivate) {
    return runCrossWindowExclusive(`codex:goal:${session.id.toLowerCase()}`, 'Private goal recovery', async leaseSignal => {
      signal = signal ? AbortSignal.any([signal, leaseSignal]) : leaseSignal;
      signal.throwIfAborted();
      if (resolveCodexHome() !== home) throw new Error('The Codex home changed. Private recovery was not started.');
      if (origin !== 'user' && (await readManuallyStoppedCodexSessionIds(home, [session.id], signal)).length)
        throw new Error('This session was explicitly stopped. Private recovery was not started.');
      await verifyAttempt();
      const goals = await readCodexSessionGoals(home, [session.id]);
      const goal = goals?.get(session.id);
      if (claimContinuation && goal?.status !== 'active') return "idle";
      if (!goals || !goal) throw new Error('Goal storage is unavailable. Private recovery was not started.');
      signal?.throwIfAborted();
      if (resolveCodexHome() !== home) throw new Error('The Codex home changed. Private recovery was not started.');
      const native = vscode.env.appHost === "node";
      if (goal.status === 'paused') {
        if (origin !== 'user' && (!session.interrupted || isExplicitSessionGoalPause(home, session.id))) throw new Error('This goal was paused. It was left paused.');
        if (!native) {
          const result = await runCodexAppServerRequest<{ goal?: { status?: string } }>('thread/goal/set', { threadId: session.id, status: 'active', origin }, 10_000, signal);
          if (result.goal?.status !== 'active') throw new Error('Goal reactivation was not confirmed. Check Codex before retrying.');
        }
      } else if (!['active','usage_limited'].includes(goal.status) && !(native && origin === "user" && goal.status === "blocked"))
        throw new Error('This goal is no longer eligible for private recovery.');
      const transcript = await findCliSessionTranscript(home, session.id, signal);
      await readRecentTranscriptTurnState(transcript);
      const afterTurn = transcript ? cliTranscriptTurnStateCache.get(transcript)?.turnId : undefined;
      let alreadyRunning = false;
      let confirm!: () => void;
      const started = new Promise<void>(resolve => { confirm = resolve; });
      const turn = sendAppServerSessionMessage({
        sessionId: session.id, text: native ? "" : CODEX_GOAL_CONTINUE_PROMPT, projectPath: cwd, signal,
        preferPrivate: true, goalContinuation: true, claimGoalContinuation: claimContinuation,
        ...(native ? { nativeGoalResume: { status: goal.status, origin } } : {}),
        onGoalAlreadyRunning: () => { alreadyRunning = true; },
        onStarted: () => { accepted = true; confirm(); }
      }, cwd, attempt => { if (attempt) markAttempt(afterTurn); else { attempted = false; clearAttempt(); } }, home);
      void turn.catch(error => recordPersistentEvent('warning', 'session-resume', 'Private goal continuation failed', { sessionRef: toSessionLogRef(session.id) }, error));
      try { await waitWithin(Promise.race([started, turn]), 15_000, 'Private goal recovery was not confirmed. Check Codex before retrying.', signal); }
      catch (error) { handleFailedAttempt(error); throw error; }
      if (!accepted) return alreadyRunning ? "running" : "idle";
      clearAttempt();
      if (origin === 'user') clearExplicitSessionGoalPause(home, session.id);
      return "started";
    }, { background: Boolean(claimContinuation) });
  }
  const live = reserveCodexSessionLive();
  let goalStatus: string | undefined;
  let phase = "goal-verification";
  try {
    return await waitWithin(runCrossWindowExclusive(`codex:goal:${session.id.toLowerCase()}`, "Resume Codex goal", goalSignal => runCliSessionMutation(session.id, "Resume Codex goal", async (sessionSignal): Promise<CodexGoalResumeOutcome> => {
      if (claimContinuation) signal = AbortSignal.any([signal!, goalSignal, sessionSignal]);
      signal?.throwIfAborted();
      await verifyAttempt();
      if (readCodexSessionPreferences(home, [session.id]).get(session.id)?.manualStop)
        throw new Error('This session was explicitly stopped. Resume it to continue the goal.');
      const nativeRunning = await readNativeCodexSessionRunning(home, session.id, signal);
      signal?.throwIfAborted();
      if (resolveCodexHome() !== home) throw new Error("The active Codex home changed. Saved recovery was retained.");
      if (nativeRunning === undefined) throw new CodexNativeOwnerUnavailableError("The official Codex goal runtime is unavailable. Saved recovery was retained.");
      if (nativeRunning === true) {
        observeRunningCodexSession({ ...session, status: "running" });
        return "running";
      }
      const goals = await readCodexSessionGoals(home, [session.id]);
      if (!goals) throw new Error("Official Codex goal storage is unavailable. Saved recovery was retained.");
      const goal = goals.get(session.id);
      if (claimContinuation && goal?.status !== 'active') return "idle";
      goalStatus = goal?.status;
      const transcript = await findCliSessionTranscript(home, session.id, signal);
      const state = await readRecentTranscriptTurnState(transcript);
      const previous = transcript ? cliTranscriptTurnStateCache.get(transcript)?.turnId : undefined;
      const interrupted = state === "active" || state === "failed" || state === "quota-paused" || (state === "terminal" && cliTranscriptTurnStateCache.get(transcript!)?.cancelled === true);
      const recoverablePaused = goalStatus === "paused" && (origin === "user" || (interrupted && !isExplicitSessionGoalPause(home, session.id)));
      if (!goal || (!["active", "usage_limited"].includes(goalStatus ?? "") && !recoverablePaused) || (origin !== "user" && state === "stopped"))
        throw new Error("The goal is no longer eligible to resume. Refresh the session before retrying.");
      signal?.throwIfAborted();
      if (resolveCodexHome() !== home) throw new Error("The active Codex home changed. Saved recovery was retained.");
      phase = "turn-start";
      if (getNativeCodexSessionRunning(home, session.id) === true) {
        observeRunningCodexSession({ ...session, status: "running" });
        return "running";
      }
      if (recoverablePaused) {
        const result = await runCodexAppServerRequest<{ goal?: { status?: string } }>("thread/goal/set", { threadId: session.id, status: "active", origin }, 10_000, signal);
        if (result.goal?.status !== "active") throw new Error("Codex did not confirm reactivating the interrupted goal. Saved recovery was retained.");
        signal?.throwIfAborted();
      }
      if (resolveCodexHome() !== home || readCodexSessionPreferences(home, [session.id]).get(session.id)?.manualStop)
        throw new Error("The session was stopped or its Codex home changed before continuation. Saved recovery was retained.");
      const afterTurn = await readCompletedCodexTurnId(transcript);
      signal?.throwIfAborted();
      if (resolveCodexHome() !== home || readCodexSessionPreferences(home, [session.id]).get(session.id)?.manualStop)
        throw new Error("The session was stopped or its Codex home changed before continuation. Saved recovery was retained.");
      if (claimContinuation && (!afterTurn || !claimContinuation(afterTurn))) return "idle";
      markAttempt(afterTurn ?? previous);
      if (!await startNativeCodexSessionTurn(home, session.id, { threadId: session.id, input: appServerChatInput(CODEX_GOAL_CONTINUE_PROMPT), cwd }, signal, (turnId, surface) => {
        accepted = true;
        nativeTurnStarted(home, session.id, turnId, surface);
      })) throw new CodexNativeOwnerUnavailableError("The official Codex goal owner is unavailable. Open the conversation and retry. Saved recovery was retained.");
      if (!accepted) throw new Error("Codex did not confirm starting the goal. Check the conversation before retrying.");
      clearAttempt();
      if (origin === "user") clearExplicitSessionGoalPause(home, session.id);
      void waitForNativeSessionTurn(session.id, transcript, previous, ownedNativeTurn(home, session.id)?.turnId, home).catch(error =>
        recordPersistentEvent("warning", "session-resume", "Native goal continuation ended without completion", { sessionRef: toSessionLogRef(session.id) }, error));
      return "started";
    }, Boolean(claimContinuation)), { background: Boolean(claimContinuation) }), 25_000, "Goal resume was not confirmed. Check Codex before retrying.", signal);
  } catch (error) {
    handleFailedAttempt(error);
    recordPersistentEvent("warning", "session-goal", "Goal recovery failed", { sessionRef: toSessionLogRef(session.id), origin, phase, goalStatus, recoveryRetained: true }, error);
    if (!accepted && isCodexCapacityInterruption(error instanceof Error ? error.message : String(error)))
      publishNativeTurnState(home, session.id, 'failed', undefined, randomUUID(), error instanceof Error ? error.message : String(error));
    if (!accepted) live.finish("failed", error instanceof Error ? error.message : String(error));
    throw error;
  } finally { live.dispose(accepted); }
}

/** Observe work that Codex restored itself without taking ownership or starting another turn. */
export function observeRunningCodexSession(session: DashboardCliSessionSummary): void {
  if (session.provider === 'claude') return;
  session = { ...session, id: routedSessionId(session.id) };
  validateSessionId(session.id);
  const home = resolveCodexHome(), key = `${home}:${session.id}`;
  if (session.status !== "running" || ownsSessionTurn(home, session.id) || nativeTurnObservers.has(key)) return;
  if (nativeTurnObservers.size >= MAX_TRACKED_CLI_TURNS) {
    recordPersistentEvent("warning", "session-resume", "Restored native turn monitoring capacity reached", { sessionRef: toSessionLogRef(session.id) });
    return;
  }
  const observer: { turnId?: string; cancelled?: boolean } = {};
  void (async () => {
    const transcript = await findCliSessionTranscript(home, session.id);
    const startedAt = Date.now(), deadline = startedAt + 5_000;
    for (;;) {
      const state = await readRecentTranscriptTurnState(transcript);
      const current = transcript ? cliTranscriptTurnStateCache.get(transcript) : undefined;
      // A loading owner can report running before its new task reaches the journal.
      if (current?.turnId && (state === "active" || (current.startedAt !== undefined &&
          (current.startedAt === session.runningSince || current.startedAt >= startedAt)))) {
        const turnId = current.turnId, streamId = randomUUID();
        observer.turnId = turnId;
        publishNativeTurnState(home, session.id, "running", turnId, streamId);
        await waitForNativeSessionTurn(session.id, transcript, undefined, turnId, home, streamId);
        return;
      }
      if (!transcript || Date.now() >= deadline) throw new Error("The restored native turn could not be verified for completion monitoring.");
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  })().catch(error => {
    if (!(error instanceof CodexCliTurnCancelledError)) recordPersistentEvent("warning", "session-resume", "Restored native turn ended without confirmed completion", { sessionRef: toSessionLogRef(session.id) }, error);
  })
    .finally(() => { if (nativeTurnObservers.get(key) === observer) nativeTurnObservers.delete(key); });
  nativeTurnObservers.set(key, observer);
}

async function waitForNativeSessionTurn(sessionId: string, transcript: string | undefined, previous: string | undefined, expectedTurnId?: string, home = resolveCodexHome(), streamId?: string): Promise<void> {
  const startedAt = Date.now();
  let nextOwnerCheck = startedAt + QUIET_NATIVE_TURN_CHECK_MS;
  let nextCapacityCheck = startedAt;
  let capacityLogCursor = 0;
  let journalUnavailableSince: number | undefined;
  let ownerIdleSince: number | undefined;
  let status: "completed" | "cancelled" | "failed" | "disconnected" = "disconnected";
  let failure: unknown;
  const owned = ownedNativeTurn(home, sessionId);
  const observer = nativeTurnObservers.get(`${home}:${sessionId}`);
  try {
    while (true) {
      if ((owned && owned.turnId === expectedTurnId && owned.cancelled) || (observer && observer.turnId === expectedTurnId && observer.cancelled)) {
        status = "cancelled";
        throw new CodexCliTurnCancelledError();
      }
      let state: RecentTranscriptTurnState;
      try {
        state = await readRecentTranscriptTurnState(transcript);
        journalUnavailableSince = undefined;
      } catch (error) {
        if (!(error instanceof SafeFileReadTimeoutError)) throw error;
        const now = Date.now();
        if (journalUnavailableSince === undefined) {
          journalUnavailableSince = now;
          recordPersistentEvent("debug", "session-turn", "Waiting for native turn journal", { sessionRef: toSessionLogRef(sessionId), reason: "journal-read-timeout" });
        }
        if (now - journalUnavailableSince >= 15_000) throw error;
        await new Promise(resolve => setTimeout(resolve, 500));
        continue;
      }
      if (expectedTurnId && Date.now() >= nextCapacityCheck) {
        nextCapacityCheck = Date.now() + 2_000;
        try {
          const result = await waitWithin(readNativeCapacityRetry(home, sessionId, expectedTurnId, capacityLogCursor), 1_000, 'Native retry diagnostics are busy.');
          capacityLogCursor = result.cursor;
          if (result.retrying) {
            publishNativeTurnState(home, sessionId, 'running', expectedTurnId, streamId, undefined, result.cursor);
          }
        } catch { /* The live turn remains usable when optional diagnostics are unavailable. */ }
      }
      const turn = transcript ? cliTranscriptTurnStateCache.get(transcript)?.turnId : undefined;
      if (turn && turn !== previous) {
        if (expectedTurnId && turn !== expectedTurnId) throw new Error("The native turn changed before its outcome could be verified. Refresh the conversation.");
        if (state === "failed" || state === "quota-paused") { status = "failed"; throw new Error(transcript && cliTranscriptTurnStateCache.get(transcript)?.capacity ? "Selected model is at capacity. Check the conversation before retrying." : "Codex could not finish this turn. Check the conversation before retrying."); }
        if (transcript && cliTranscriptTurnStateCache.get(transcript)?.cancelled) { status = "cancelled"; throw new CodexCliTurnCancelledError(); }
        if (state === "terminal") { status = "completed"; return; }
      }
      const activity = transcript ? cliTranscriptTurnStateCache.get(transcript) : undefined;
      const now = Date.now();
      if (now >= nextOwnerCheck && now - (activity?.activityAt ?? startedAt) >= QUIET_NATIVE_TURN_CHECK_MS) {
        nextOwnerCheck = now + QUIET_NATIVE_TURN_CHECK_MS;
        try {
          if (!await inspectCliSessionRunning(home, sessionId, transcript, false, undefined, true, false)) {
            const verified = await readRecentTranscriptTurnState(transcript);
            const verifiedTurn = transcript ? cliTranscriptTurnStateCache.get(transcript) : undefined;
            if (verifiedTurn?.turnId && verifiedTurn.turnId !== previous &&
                (verified !== "active" && verified !== "unknown" || verifiedTurn.cancelled)) continue;
            ownerIdleSince ??= now;
            // The owner can report idle before Codex flushes its terminal journal event.
            if (now - ownerIdleSince >= 5_000)
              throw new CodexAppServerDisconnectedError("Codex reported idle before a terminal journal event could be verified. Completion is unconfirmed.");
            nextOwnerCheck = now + 1_000;
          } else {
            ownerIdleSince = undefined;
          }
        } catch (error) {
          if (error instanceof CodexAppServerDisconnectedError) throw error;
          // Ownership is inconclusive. Require a new confirmed idle interval.
          ownerIdleSince = undefined;
        }
      }
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    recordPersistentEvent(status === "completed" || status === "cancelled" ? "info" : "warning", "session-turn", "Official native turn observation ended", {
      sessionRef: toSessionLogRef(sessionId), turnRef: expectedTurnId ? toSessionLogRef(expectedTurnId) : undefined,
      status, completionConfirmed: status === "completed", durationMs: Date.now() - startedAt,
      source: owned?.cancelled || observer?.cancelled ? "official-native-stop" : "official-transcript",
      ...(status === "disconnected" ? { outcome: "completion-unconfirmed" } : {})
    }, failure);
    const newerNativeActivity = (owned?.cancelled || observer?.cancelled) && getNativeCodexSessionRunning(home, sessionId) === true;
    if (!newerNativeActivity && (streamId ? transcript && cliTranscriptTurnStateCache.get(transcript)?.turnId === expectedTurnId : ownedNativeTurn(home, sessionId) === owned))
      publishNativeTurnState(home, sessionId, status, expectedTurnId, streamId, failure instanceof Error ? failure.message : undefined);
    if (!streamId && owned && ownedNativeTurn(home, sessionId) === owned && (!expectedTurnId || owned.turnId === expectedTurnId)) activeNativeTurns.delete(sessionId);
  }
}

async function observedNativeTurn(home: string, sessionId: string): Promise<string | undefined> {
  if (activeAppServerTurns.has(sessionId)) return undefined;
  if (!nativeTurnObservers.has(`${home}:${sessionId}`) && getNativeCodexSessionRunning(home, sessionId) !== true &&
    await readNativeCodexSessionRunning(home, sessionId) !== true) return undefined;
  const nativeTurnId = getNativeCodexSessionTurnId(home, sessionId);
  if (nativeTurnId) return nativeTurnId;
  const transcript = await findCliSessionTranscript(home, sessionId);
  const state = await readRecentTranscriptTurnState(transcript);
  return state === 'active' && transcript ? cliTranscriptTurnStateCache.get(transcript)?.turnId : undefined;
}

/** Steering uses the owned active connection, independently of the turn's mutation lock. */
export async function steerCodexCliSessionTurn(options: { sessionId: string; text: string; attachments?: ChatAttachment[]; expectedTurnId: string; projectPath?: string }): Promise<void> {
  options = { ...options, sessionId: routedSessionId(options.sessionId) };
  if (claude.isClaudeSession(options.sessionId)) return claude.steerClaudeSession(options.sessionId, options, options.expectedTurnId);
  if (antigravity.isAntigravitySession(options.sessionId)) return antigravity.steerAntigravityMessage(options.sessionId, options);
  assertRuntimeModuleEnabled('codex');
  return sendCodexQuestionReply(resolveCodexHome(), options.sessionId, options.text, () => readCodexCliSessionMessages(options.sessionId), onAttempt => steerCodexCliSessionTurnOnce(options, onAttempt));
}

async function steerCodexCliSessionTurnOnce(options: Parameters<typeof steerCodexCliSessionTurn>[0], onAttempt: (attempted: boolean) => void, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  validateSessionId(options.sessionId);
  const sessionId = options.sessionId.toLowerCase(), home = resolveCodexHome();
  const prepared = prepareChatInput(options.text, options.attachments);
  const active = activeAppServerTurns.get(sessionId);
  if (active) {
    if (active.home !== path.resolve(home) || !active.turnId || active.cancelRequested) throw new Error("This window does not own an active Codex turn to steer. Refresh the session.");
    if (!options.expectedTurnId || options.expectedTurnId !== active.turnId) throw new Error("The active Codex turn changed. Refresh the session before sending guidance.");
    const text = needsChatAttachmentFiles(prepared.attachments) ? await materializeChatAttachments(prepared.text, prepared.attachments, await resolveRecordedSessionProject(sessionId, options.projectPath), signal, { home, sessionId }) : prepared.text;
    signal?.throwIfAborted();
    if (resolveCodexHome() !== home || active.cancelRequested || active.turnId !== options.expectedTurnId) throw new Error("The active Codex turn changed. Refresh before sending guidance.");
    if (readCodexSessionPreferences(home, [sessionId]).get(sessionId)?.manualStop) throw new Error('This session was explicitly stopped. Your follow-up was not sent.');
    onAttempt(true);
    const result = await active.rpc.request<{ turnId?: string }>("turn/steer", {
      threadId: sessionId, expectedTurnId: options.expectedTurnId,
      input: appServerChatInput(text, prepared.attachments)
    });
    if (result.turnId !== options.expectedTurnId) throw new Error("Codex did not confirm guidance for the expected turn. Refresh before retrying.");
    return;
  }
  const native = ownedNativeTurn(home, sessionId);
  await readNativeCodexSessionRunning(home, sessionId, signal);
  signal?.throwIfAborted();
  if (resolveCodexHome() !== home) throw new Error('The Codex home changed. Your follow-up was not sent.');
  if (readCodexSessionPreferences(home, [sessionId]).get(sessionId)?.manualStop) throw new Error('This session was explicitly stopped. Your follow-up was not sent.');
  const nativeTurnId = getNativeCodexSessionTurnId(home, sessionId);
  if (nativeTurnId) {
    if (native?.stop || !options.expectedTurnId || options.expectedTurnId !== nativeTurnId) throw new Error('The active Codex turn changed or is stopping. Refresh before sending guidance.');
    const text = needsChatAttachmentFiles(prepared.attachments) ? await materializeChatAttachments(prepared.text, prepared.attachments, await resolveRecordedSessionProject(sessionId, options.projectPath), signal, { home, sessionId }) : prepared.text;
    signal?.throwIfAborted();
    if (resolveCodexHome() !== home) throw new Error("The Codex home changed. Refresh before sending guidance.");
    onAttempt(true);
    if (!await steerNativeCodexSessionTurn(home, sessionId, nativeTurnId, appServerChatInput(text, prepared.attachments), resolveCliProjectPath(options.projectPath), ...(signal ? [signal] as const : []))) {
      onAttempt(false);
      throw new Error('The native Codex owner is unavailable. Your follow-up was not sent; refresh before retrying.');
    }
    return;
  }
  throw new Error("This window does not own an active Codex turn to steer. Refresh the session.");
}

function sessionAccessSettings(mode: DashboardCliSandboxMode, cwd: string, networkAccess = false): Record<string, unknown> {
  // The legacy Full sandbox loses profile provenance when Codex reopens the thread.
  return mode === 'danger-full-access' ? { permissions: ':danger-full-access' } : { sandboxPolicy: codexSessionAccessPolicy(mode, cwd, networkAccess) };
}
function rememberSessionAccess(home: string, id: string, access: CodexSessionAccess | undefined, settings?: unknown): boolean {
  if (!access || path.resolve(resolveCodexHome()) !== path.resolve(home)) return true;
  const previous=readSavedCodexSessionAccess(home,id)?.access;
  if (previous && previous.updatedAt>access.updatedAt) return true;
  access={...access,updatedAt:Math.max(access.updatedAt,(previous?.updatedAt??0)+1)};
  const saved=saveCodexSessionAccess(home,id,access,settings);
  if (saved) autoApprovePendingCodexPrompts(id);
  publishDashboardRealtime({ type: 'dashboard:codex-session-access', sessionId: id, access });
  return saved;
}

function isConfirmedSessionAutoApproval(home: string, id: string): boolean {
  return path.resolve(resolveCodexHome()) === path.resolve(home) && !isAppServerTurnCancelled(id) &&
    readSavedCodexSessionAccess(home, id)?.access.approvalPolicy === 'never';
}

function attachSessionSettingsAndPrompts(rpc: CodexAppServerRpc, home: string, id: string): () => void {
  const prompts = attachCodexAppServerPrompts(rpc, id, () => isConfirmedSessionAutoApproval(home, id));
  const settings = rpc.onNotification((method, raw) => {
    const value = raw as { threadId?: unknown; threadSettings?: unknown } | undefined;
    if (method === 'thread/settings/updated' && value?.threadId === id) rememberSessionAccess(home, id, parseCodexSessionAccess(value.threadSettings),value.threadSettings);
  });
  return () => { settings(); prompts(); };
}
/** Change the owner's thread defaults; an in-flight turn keeps its captured policy. */
export async function setCodexSessionAccess(id: string, mode?: DashboardCliSandboxMode, autoApprove?: boolean): Promise<CodexSessionAccess> {
  id = routedSessionId(id);
  validateSessionId(id);
  if (claude.isClaudeSession(id)) return claude.setClaudeAccess(id, mode, autoApprove);
  if (antigravity.isAntigravitySession(id)) return (await antigravity.setAntigravityAccess(id, mode, autoApprove))!;
  id = id.toLowerCase();
  if (mode !== undefined && !isCliSandboxMode(mode)) throw new Error('Choose Read only, Workspace write, or Full access.');
  if (autoApprove !== undefined && typeof autoApprove !== 'boolean' || mode === undefined && autoApprove === undefined) throw new Error('Choose permissions or an approval policy.');
  const home = resolveCodexHome();
  return runCrossWindowExclusive(`codex:session-settings:${id}`, 'Change Codex access', async () => {
    const session = await readCodexCliSessionSummary(id, home);
    if (!session || session.archived) throw new Error('This session is unavailable or archived. Refresh before changing access.');
    const cwd = await resolveRecordedSessionProject(id, session.projectPath);
    if (resolveCodexHome() !== home) throw new Error('Codex home changed. No access change was sent.');
    const settings = { ...(mode ? sessionAccessSettings(mode, cwd, session.access?.networkAccess ?? false) : {}), ...(autoApprove !== undefined ? { approvalPolicy: autoApprove ? 'never' : 'on-request' } : {}) };
    const expected = parseCodexSessionAccess(settings)!;
    const attemptedAt = Date.now();
    const active = activeAppServerTurns.get(id);
    let applied: Awaited<ReturnType<typeof syncCodexSessionAccess>> | undefined;
    if (active) {
      if (active.home !== path.resolve(home) || active.cancelRequested) throw new Error('The active session changed. Refresh before changing access.');
      const saved = readSavedCodexSessionAccess(home, id);
      applied = await syncCodexSessionAccess(active.rpc, id, settings, saved?.settings);
    } else if (!await updateNativeCodexSessionAccess(home, id, settings)) {
      if (session.status !== 'idle' || session.locked) throw new Error('The Codex owner is unavailable. Access was not changed. Reconnect and refresh.');
      const rpc = await openCodexAppServer(await resolveCodexCliExecutable(), cwd);
      try {
        const current = await rpc.request('thread/resume', { threadId: id, cwd, excludeTurns: true });
        if (resolveCodexHome() !== home) throw new Error('Codex home changed. No access change was sent.');
        applied = await syncCodexSessionAccess(rpc, id, settings, current);
      } finally { await rpc.close(); }
    }
    if (resolveCodexHome() !== home) throw new Error('Codex accepted the access change in the previous home. Refresh before changing it again.');
    const nativeAccess = getNativeCodexSessionAccess(home, id);
    if (nativeAccess && nativeAccess.updatedAt > attemptedAt && !matchesCodexSessionAccess(nativeAccess, expected)) throw new Error('Codex settings changed concurrently. Its current access is shown; review it before retrying.');
    const access = applied?.access ?? nativeAccess;
    if (!access || !matchesCodexSessionAccess(access, expected)) throw new Error('Codex permissions are unconfirmed. Refresh before retrying.');
    if (!rememberSessionAccess(home, id, access, applied?.settings ?? settings)) throw new Error('Codex applied the access change, but recovery storage could not save it. Refresh before changing it again.');
    const confirmed = readSavedCodexSessionAccess(home,id)?.access ?? access;
    if (!matchesCodexSessionAccess(confirmed, expected)) throw new Error('Codex permissions changed concurrently. Review its current access before retrying.');
    return confirmed;
  });
}

export async function cancelCodexCliSessionTurn(sessionId: string, expectedTurnId?: string): Promise<boolean> {
  return runWithDebugOperation("session-stop", "Stop turn", () => cancelCodexCliSessionTurnInternal(sessionId, expectedTurnId), {
    sessionRef: toSessionLogRef(sessionId.toLowerCase()), expectedTurnRef: expectedTurnId ? toSessionLogRef(expectedTurnId) : undefined
  }, stopped => ({ outcome: stopped ? "confirmed" : "no-stop-confirmed" }));
}

async function cancelCodexCliSessionTurnInternal(sessionId: string, expectedTurnId?: string): Promise<boolean> {
  sessionId = routedSessionId(sessionId);
  validateSessionId(sessionId);
  if (claude.isClaudeSession(sessionId)) {
    recordPersistentEvent("debug", "session-stop", "Stopping Claude turn", { sessionRef: toSessionLogRef(sessionId), transport: "claude-cli" });
    return claude.stopClaudeSession(sessionId, expectedTurnId);
  }
  if (antigravity.isAntigravitySession(sessionId)) return antigravity.stopAntigravitySession(sessionId, expectedTurnId).then(() => true);
  sessionId = sessionId.toLowerCase();
  const home = resolveCodexHome();
  const stopped = (turnId: string) => {
    const owned = ownedNativeTurn(home, sessionId);
    const observer = nativeTurnObservers.get(`${home}:${sessionId}`);
    if (owned?.turnId === turnId) owned.cancelled = true;
    else if (observer?.turnId === turnId) observer.cancelled = true;
    else if (!owned && !observer && getNativeCodexSessionRunning(home, sessionId) !== true) publishNativeTurnState(home, sessionId, "cancelled", turnId);
  };
  const suppressRecovery = (turnId?: string) => {
    try { markCodexSessionManualStop(home, sessionId, turnId); }
    catch (error) {
      recordPersistentEvent("warning", "session-stop", "Stop recovery suppression could not be saved", { sessionRef: toSessionLogRef(sessionId) }, error);
      publishDashboardRealtime({ type: "dashboard:notice", level: "warning", message: "Stop was requested, but its recovery preference could not be saved. Keep this window open until storage recovers before reloading." });
    }
  };
  const native = ownedNativeTurn(home, sessionId);
  if (native) {
    if (expectedTurnId && native.turnId !== expectedTurnId) throw new Error('The active turn changed. Refresh before stopping.');
    if (!native.stop) {
      suppressRecovery(native.turnId);
      const details = { sessionRef: toSessionLogRef(sessionId), turnRef: toSessionLogRef(native.turnId), actor: "manager", origin: "user", goalPauseRequested: true, transport: "official-native" };
      recordPersistentEvent("info", "session-stop", "Official Stop requested", details);
      native.stop = cancelNativeCodexSessionTurn(native.home, sessionId, native.turnId, () => stopped(native.turnId)).then(confirmed => {
        recordPersistentEvent(confirmed ? "info" : "warning", "session-stop", confirmed ? "Official Stop confirmed" : "Official Stop not accepted", details);
        return confirmed;
      }).catch(error => {
        recordPersistentEvent("warning", "session-stop", native.cancelled ? "Official Stop confirmed with warning" : "Official Stop unconfirmed", details, error);
        throw error;
      }).finally(() => { native.stop = undefined; });
    }
    return native.stop;
  }
  const observedTurnId = await observedNativeTurn(home, sessionId);
  if (observedTurnId) {
    if (expectedTurnId && observedTurnId !== expectedTurnId) throw new Error('The active turn changed. Refresh before stopping.');
    const key = `${home}:${sessionId}`;
    const existing = observedNativeStops.get(key);
    if (existing) return existing;
    suppressRecovery(observedTurnId);
    const stop = cancelNativeCodexSessionTurn(home, sessionId, observedTurnId, () => stopped(observedTurnId)).then(confirmed => {
      recordPersistentEvent(confirmed ? "info" : "warning", "session-stop", confirmed ? "Observed native Stop confirmed" : "Observed native Stop not accepted", { sessionRef: toSessionLogRef(sessionId), turnRef: toSessionLogRef(observedTurnId), transport: "official-native" });
      return confirmed;
    }).finally(() => { if (observedNativeStops.get(key) === stop) observedNativeStops.delete(key); });
    observedNativeStops.set(key, stop);
    return stop;
  }
  const activeAppServer = activeAppServerTurns.get(sessionId);
  if (activeAppServer) {
    if (expectedTurnId && activeAppServer.turnId !== expectedTurnId) throw new Error('The active turn changed. Refresh before stopping.');
    if (activeAppServer.home !== path.resolve(home)) throw new Error("The active Codex home changed. Refresh before stopping this turn.");
    if (activeAppServer.stop) return activeAppServer.stop;
    suppressRecovery(activeAppServer.turnId);
    activeAppServer.cancelRequested = true;
    if (!activeAppServer.turnId) {
      recordPersistentEvent("debug", "session-stop", "Stopping app-server before turn acceptance", { sessionRef: toSessionLogRef(sessionId), transport: activeAppServer.rpc.transport });
      void activeAppServer.rpc.close();
      return true;
    }
    recordPersistentEvent("info", "session-stop", "Official app-server turn/interrupt requested", {
      sessionRef: toSessionLogRef(sessionId), turnRef: toSessionLogRef(activeAppServer.turnId), transport: activeAppServer.rpc.transport
    });
    activeAppServer.stop = activeAppServer.rpc.request("turn/interrupt", { threadId: sessionId, turnId: activeAppServer.turnId }, 10_000).then(async () => {
      activeAppServer.cancelConfirmed = true;
      cancelCodexAppServerPrompts(sessionId);
      // Interrupt acknowledgement can arrive before Codex releases the
      // writer process running a command. Close this private connection now
      // so its child process tree is torn down before the next turn starts.
      await Promise.resolve(activeAppServer.rpc.close());
      return true;
    }).catch(error => {
      if (!activeAppServer.cancelConfirmed) activeAppServer.cancelRequested = false;
      activeAppServer.stop = undefined;
      throw error;
    });
    return activeAppServer.stop;
  }
  recordPersistentEvent("debug", "session-stop", "No stoppable turn found", { sessionRef: toSessionLogRef(sessionId) });
  return false;
}

/** Open a local Codex session in the official VS Code conversation editor. */
const AUTO_RESUME_EDITOR_SETTLE_MS = 1_000;

export async function openCodexSessionInVsCode(sessionId: string, signal?: AbortSignal, focusWindow = false, readinessTimeoutMs = 40_000, automaticRecovery = false): Promise<void> {
  claude.rejectClaudeAutomation(sessionId, 'Open in Codex');
  sessionId = routedSessionId(sessionId);
  validateSessionId(sessionId);
  signal?.throwIfAborted();
  sessionId = sessionId.toLowerCase();
  const home = resolveCodexHome();
  const verifyReady = async () => {
    const ready = await waitForNativeCodexSessionReady(home, sessionId, signal, readinessTimeoutMs);
    signal?.throwIfAborted();
    if (resolveCodexHome() !== home) throw new Error("The Codex home changed while opening. Saved recovery was kept.");
    recordPersistentEvent(ready === true ? "debug" : "warning", "session-editor", "Codex conversation readiness checked", { sessionRef: toSessionLogRef(sessionId), ready: ready ?? "unavailable" });
    if (ready === false || (automaticRecovery && ready !== true)) throw new Error("The official Codex conversation is not ready. Saved recovery was kept; wait for Codex to load and retry.");
  };
  if (signal && !focusWindow && readOpenCodexSessionIds(false).includes(sessionId)) {
    await verifyReady();
    return;
  }
  const pending = editorOpens.get(sessionId);
  if (pending) {
    await pending.catch(() => undefined);
    signal?.throwIfAborted();
    return openCodexSessionInVsCode(sessionId, signal, focusWindow, readinessTimeoutMs, automaticRecovery);
  }
  const opening = (async () => {
    await activateOfficialCodexExtension();
    signal?.throwIfAborted();
    if (focusWindow) {
      await new Promise<void>((resolve, reject) => {
        const cleanup = () => signal?.removeEventListener("abort", abort);
        const done = () => { cleanup(); resolve(); };
        const abort = () => { clearTimeout(timer); cleanup(); reject(signal?.reason instanceof Error ? signal.reason : new Error("Auto Resume was cancelled.")); };
        const timer = setTimeout(done, AUTO_RESUME_EDITOR_SETTLE_MS);
        if (signal) {
          if (signal.aborted) abort();
          else signal.addEventListener("abort", abort, { once: true });
        }
      });
      signal?.throwIfAborted();
    }
    // Auto Resume runs during extension-host activation. Await the official
    // extension so its custom-editor provider is registered before openWith.
    if (automaticRecovery) {
      const goals = await readCodexSessionGoals(home, [sessionId]);
      if (!goals && (await fs.readdir(home)).some(name => /^goals_\d+\.sqlite$/.test(name))) {
        throw new Error("Goal status is unavailable. Auto Resume kept the Codex tab closed.");
      }
      const status = goals?.get(sessionId)?.status;
      const pausedInterrupted = status === "paused" && !isExplicitSessionGoalPause(home, sessionId) &&
        !(await readManuallyStoppedCodexSessionIds(home, [sessionId], signal)).length &&
        (await readQuotaInterruptedCodexSessionIds(home, [sessionId], signal, [], true)).includes(sessionId);
      signal?.throwIfAborted();
      if (resolveCodexHome() !== home) throw new Error("The Codex home changed. Auto Resume kept the Codex tab closed.");
      if (status && !["active", "usage_limited"].includes(status) && !pausedInterrupted) {
        recordPersistentEvent("info", "session-editor", "Automatic Codex tab skipped", { sessionRef: toSessionLogRef(sessionId), goalStatus: status, reason: status === "paused" ? "goal-paused" : "goal-not-eligible" });
        return;
      }
    }
    await vscode.commands.executeCommand(
      "vscode.openWith",
      createLocalCodexConversationUri(sessionId),
      CODEX_CONVERSATION_VIEW_TYPE,
      {
        viewColumn: vscode.ViewColumn.Active,
        preserveFocus: false,
        preview: false
      }
    );
    signal?.throwIfAborted();
    if (!readOpenCodexSessionIds(false).includes(sessionId)) {
      // VS Code can resolve openWith before the custom editor tab is published.
      let changed: vscode.Disposable | undefined;
      try {
        await waitWithin(new Promise<void>((resolve) => {
          const check = () => { if (readOpenCodexSessionIds(false).includes(sessionId)) resolve(); };
          changed = vscode.window.tabGroups?.onDidChangeTabs?.(check);
          check();
        }), 5_000, "VS Code did not create a Codex conversation tab. Enable the official Codex extension and retry.", signal);
      } finally {
        changed?.dispose();
      }
      signal?.throwIfAborted();
    }
    if (focusWindow) await vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup");
    await verifyReady();
  })();
  editorOpens.set(sessionId, opening);
  try {
    await opening;
  } finally {
    if (editorOpens.get(sessionId) === opening) editorOpens.delete(sessionId);
  }
}

/** Resolve restored custom documents before closing them to avoid provider restore races. */
export async function closeOpenCodexSessionTabs(signal?: AbortSignal, includePanels = false, resolveDocuments = true): Promise<void> {
  signal?.throwIfAborted();
  const readTabs = () => (vscode.window.tabGroups?.all ?? []).flatMap(group => group.tabs)
    .filter(tab => {
      const type = (tab.input as { viewType?: string })?.viewType;
      return type === CODEX_CONVERSATION_VIEW_TYPE || (includePanels && (type === "chatgpt.panelView" || type === "mainThreadWebview-chatgpt.panelView"));
    });
  if (!readTabs().length) return;
  const requireSavedTabs = () => {
    if (readTabs().some(tab => tab.isDirty)) throw new Error("A Codex conversation has unsaved changes. Save or close it, then retry Auto Resume.");
  };
  requireSavedTabs();
  if (resolveDocuments && readTabs().some(tab => (tab.input as { viewType?: string })?.viewType === CODEX_CONVERSATION_VIEW_TYPE)) await activateOfficialCodexExtension();
  signal?.throwIfAborted();
  const tabs = readTabs();
  for (const tab of resolveDocuments ? tabs : []) {
    signal?.throwIfAborted();
    const input = tab.input as { uri?: vscode.Uri; viewType?: string };
    if (input.viewType !== CODEX_CONVERSATION_VIEW_TYPE) continue;
    if (!input.uri) throw new Error("A restored Codex tab has no conversation address. Close it before retrying Auto Resume.");
    // openWith joins VS Code's restored-editor resolution before we dispose its document.
    try {
      await vscode.commands.executeCommand("vscode.openWith", input.uri, CODEX_CONVERSATION_VIEW_TYPE,
        { viewColumn: tab.group?.viewColumn ?? vscode.ViewColumn.Active, preserveFocus: true, preview: tab.isPreview });
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("No custom document found")) throw error;
      recordPersistentEvent("warning", "auto-resume", "Closing a restored tab with a missing custom document", undefined, error);
    }
  }
  signal?.throwIfAborted();
  requireSavedTabs();
  if (readTabs().some(tab => !tabs.includes(tab))) throw new Error("Codex tabs changed during recovery. Saved sessions were retained; retry after opening finishes.");
  const closed = await vscode.window.tabGroups.close(tabs, true);
  signal?.throwIfAborted();
  if (!closed || readTabs().length) throw new Error("VS Code could not close all previous Codex conversation tabs. Saved recovery was retained; close them and retry.");
}

export function readOpenCodexSessionIds(includePreview = true): string[] {
  const ids = (vscode.window.tabGroups?.all ?? [])
    .flatMap((group) => group.tabs)
    .flatMap((tab) => {
      if (!includePreview && tab.isPreview) return [];
      const input = tab.input as { viewType?: string; uri?: vscode.Uri } | undefined;
      const uri = input?.uri;
      if (
        input?.viewType !== CODEX_CONVERSATION_VIEW_TYPE ||
        uri?.scheme !== CODEX_CONVERSATION_SCHEME ||
        uri.authority !== CODEX_CONVERSATION_AUTHORITY ||
        !uri.path.startsWith("/local/")
      )
        return [];
      const id = uri.path.slice("/local/".length);
      return SESSION_ID_PATTERN.test(id) ? [id.toLowerCase()] : [];
    });
  return [...new Set(ids)];
}

/** Open a new chat in the official Codex webview panel. */
export async function openNewCodexWebview(): Promise<void> {
  await activateOfficialCodexExtension();
  await vscode.commands.executeCommand("chatgpt.newCodexPanel");
}

async function activateOfficialCodexExtension(): Promise<vscode.Extension<unknown>> {
  const codexExtension = vscode.extensions.getExtension(CODEX_EXTENSION_ID);
  if (!codexExtension) {
    throw new Error("Install or enable the official Codex extension before opening a Webview session.");
  }
  await codexExtension.activate();
  return codexExtension;
}

async function renameCodexCliSessionNative(sessionId: string, name: string): Promise<void> {
  sessionId = routedSessionId(sessionId);
  validateSessionId(sessionId);
  if (claude.isClaudeSession(sessionId)) { await claude.mutateClaudeSession(sessionId, 'rename', name); return; }
  const normalized = name.trim().replace(/\s+/g, " ");
  if (!normalized) throw new Error("Enter a session name before saving.");
  if (normalized.length > 160) throw new Error("Keep the session name under 160 characters.");
  const home = resolveCodexHome();
  await runCrossWindowExclusive(`codex:session-name:${sessionId.toLowerCase()}`, "Codex session rename", async () => {
    if (resolveCodexHome() !== home) throw new Error('Codex home changed. The rename was not sent.');
    const active = activeAppServerTurns.get(sessionId);
    if (active?.home === path.resolve(home)) await active.rpc.request("thread/name/set", { threadId: sessionId, name: normalized }, 10_000);
    else await runCodexAppServerRequest("thread/name/set", { threadId: sessionId, name: normalized }, 10_000);
    const recent = getRecentNewSession(sessionId);
    if (recent) recent.summary = { ...recent.summary, title: normalized };
    try {
      writeCodexSessionTitleOverride(home, sessionId, normalized);
      const store = getSqliteStateStore();
      if (store) invalidateSessionCatalogue(store, home);
    } catch (error) {
      // The native rename is already committed; its transcript can restore the optional cache.
      recordPersistentEvent("warning", "session-list", "Native title changed but the local title cache is unavailable", { sessionRef: toSessionLogRef(sessionId) }, error);
    }
  });
}

/** Resume with a new cwd without starting a turn; native storage must confirm it. */
export async function moveCodexCliSession(sessionId: string, destination: string, source: string): Promise<DashboardCliSessionSummary> {
  sessionId = routedSessionId(sessionId);
  validateSessionId(sessionId);
  claude.rejectClaudeAutomation(sessionId, 'moveCodexCliSession');
  if (typeof destination !== 'string' || destination.length > 4096 || destination.includes('\0') || !path.isAbsolute(normalizeNativePath(destination))) throw new Error('Choose an absolute destination project folder.');
  const home = resolveCodexHome();
  return runCliSessionMutation(sessionId, 'Move Codex session', async () => {
    const session = await readCodexCliSessionSummary(sessionId, home, true);
    if (!session || session.archived || session.subAgent || session.parentSessionId) throw new Error('Only active top-level sessions can move between projects.');
    if (session.status !== 'idle' || session.locked || ownsSessionTurn(home, sessionId)) throw new Error('Stop the session and verify it is idle before moving it.');
    const preference = readCodexSessionPreferences(home, [sessionId]).get(sessionId);
    if (preference?.queue || preference?.queueClaimId || preference?.queueClaimedAt) throw new Error('Remove this session from the queue before moving it.');
    await resolveRecordedSessionProject(sessionId, source);
    const cwd = await fs.realpath(resolveCliProjectPath(destination));
    await assertUsableCliProjectPath(cwd);
    if (resolveCodexHome() !== home) throw new Error('Codex home changed. The session was not moved.');
    await runCodexAppServerRequest('thread/resume', { threadId: sessionId, cwd, excludeTurns: true }, 15_000);
    const recorded = (await readStateSessionRecords(home, sessionId, undefined, 1, true))[0]?.cwd;
    const projectKey = (value: string) => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);
    if (!recorded || projectKey(recorded) !== projectKey(cwd)) throw new Error('Codex did not confirm the new working folder in storage. Refresh before retrying the move.');
    const recent = getRecentNewSession(sessionId);
    if (recent) recent.summary = { ...recent.summary, projectPath: cwd };
    return { ...session, projectPath: cwd };
  });
}

export function setCodexSessionAutoResume(sessionId: string, enabled: boolean): void {
  sessionId = routedSessionId(sessionId);
  validateSessionId(sessionId);
  claude.rejectClaudeAutomation(sessionId, 'setCodexSessionAutoResume');
  if (typeof enabled !== 'boolean') throw new Error('Choose an Auto Resume state.');
  const store = getSqliteStateStore(), home = resolveCodexHome();
  if (!store) throw new Error('Session preference storage is unavailable. The change was not saved.');
  store.transaction(() => {
    const previous = readCodexSessionPreferences(home, [sessionId]).get(sessionId);
    if (enabled && (previous?.queueClaimId || previous?.queueClaimedAt || previous?.queueError))
      throw new Error('Review the previous queue attempt before enabling Auto Resume. Its start could not be confirmed.');
    if (enabled) clearCodexSessionManualStop(home, sessionId);
    writeCodexSessionPreference(home, sessionId, { autoResume: enabled ? (isAutoResumeEnabled() ? undefined : true) : false,
      queue: false, priority: undefined, queueRevision: randomUUID() });
  });
}

export function setCodexSessionQueue(sessionId: string, enabled: boolean, priority = 3): void {
  sessionId = routedSessionId(sessionId);
  validateSessionId(sessionId);
  claude.rejectClaudeAutomation(sessionId, 'setCodexSessionQueue');
  if (typeof enabled !== 'boolean' || !isSessionQueuePriority(priority)) throw new Error('Choose a positive whole number for queue priority.');
  const store = getSqliteStateStore(), home = resolveCodexHome();
  if (!store) throw new Error('Session preference storage is unavailable. The queue was not changed.');
  store.transaction(() => {
    const queued = readQueuedCodexSessionPreferences(home);
    if (enabled && !queued.has(sessionId) && queued.size >= 256) throw new Error('The session queue is full. Remove an entry before adding another.');
    if (enabled) clearCodexSessionManualStop(home, sessionId);
    writeCodexSessionPreference(home, sessionId, { ...(enabled ? { autoResume: false } : {}), queue: enabled, priority: enabled ? priority : undefined, queueClaimedAt: undefined, queueClaimId: undefined, queueError: undefined, queueRevision: randomUUID() });
  });
}

async function forkCodexCliSessionNative(sessionId: string): Promise<string> {
  validateSessionId(sessionId);
  if (claude.isClaudeSession(sessionId)) return await claude.mutateClaudeSession(sessionId, 'fork') as string;
  const result = await runCliSessionMutation(sessionId, "Codex session fork", () =>
    runCodexAppServerRequest<{ thread?: { id?: unknown } }>("thread/fork", {
      threadId: sessionId,
      excludeTurns: true
    })
  );
  const forkedId = result?.thread?.id;
  if (typeof forkedId !== "string" || !SESSION_ID_PATTERN.test(forkedId)) {
    throw new Error("Codex created the fork but did not return its session ID. Refresh the session list.");
  }
  return forkedId;
}

async function archiveCodexCliSessionNative(sessionId: string): Promise<void> {
  validateSessionId(sessionId);
  if (claude.isClaudeSession(sessionId)) { await claude.mutateClaudeSession(sessionId, 'archive'); return; }
  const home = resolveCodexHome();
  await runCliSessionMutation(sessionId, "Codex session archive", async () => {
    if (resolveCodexHome() !== home) throw new Error('Codex home changed. Refresh before archiving this session.');
    await runCodexAppServerRequest("thread/archive", { threadId: sessionId });
    try { retireCodexSessionQueue(home, sessionId); }
    catch { throw new Error('Codex archived the session, but its queue cleanup could not be saved. Review the queue before restoring it.'); }
  });
  const recent = getRecentNewSession(sessionId);
  if (recent) recent.summary = { ...recent.summary, archived: true };
}

async function unarchiveCodexCliSessionNative(sessionId: string): Promise<void> {
  validateSessionId(sessionId);
  if (claude.isClaudeSession(sessionId)) { await claude.mutateClaudeSession(sessionId, 'restore'); return; }
  await runCliSessionMutation(sessionId, "Codex session restore", () =>
    runCodexAppServerRequest("thread/unarchive", { threadId: sessionId }).then(() => undefined)
  );
  const recent = getRecentNewSession(sessionId);
  if (recent) recent.summary = { ...recent.summary, archived: false };
}

async function deleteCodexCliSessionNative(sessionId: string, options: { archivedOnly?: boolean; directStorage?: boolean } = {}): Promise<void> {
  validateSessionId(sessionId);
  if (claude.isClaudeSession(sessionId)) { await claude.mutateClaudeSession(sessionId, 'delete'); return; }
  const home = resolveCodexHome();
  if (ownsSessionTurn(home, sessionId) && !isAppServerTurnSettling(home, sessionId)) throw new Error("Stop the active Codex turn before deleting this session.");
  await runCliSessionMutation(sessionId, "Codex session deletion", async () => {
    if (resolveCodexHome() !== home) throw new Error('Codex home changed. Refresh before deleting this session.');
    const archived = await readCodexArchiveMaintenanceState(sessionId, home, !options.archivedOnly);
    if (options.archivedOnly && !archived?.archived) throw new Error("This conversation is no longer archived. It was kept.");
    if (archived ? archived.status !== "idle" : await isCliSessionRunning(home, sessionId)) throw new Error("Stop the active Codex turn before deleting this session.");
    if (resolveCodexHome() !== home) throw new Error('Codex home changed. Refresh before deleting this session.');
    const deletionStartedAt = Date.now();
    try {
      if (!options.directStorage || !await deleteCodexSessionFromStorage(home, sessionId, options.archivedOnly === true)) await runCodexAppServerRequest("thread/delete", { threadId: sessionId });
    }
    catch (error) {
      if (!(error instanceof Error) || !/\b(?:thread|conversation|session) (?:not found|does not exist|has (?:already )?been deleted)\b|\bno (?:thread|conversation|session) found\b/i.test(error.message)) throw error;
    }
    if (resolveCodexHome() !== home) throw new Error('Codex deletion completed, but the active home changed. Refresh the original home before retrying cleanup.');
    const store = getSqliteStateStore();
    if (store) removeDeletedSessionCache(store, home, [sessionId], undefined, deletionStartedAt, true);
    recentNewSessions.delete(sessionId);
    newSessionFailures.delete(sessionId);
    try { retireCodexSessionQueue(home, sessionId); }
    catch { throw new Error('Codex deleted the session, but its queue cleanup could not be saved. Review the saved queue; deletion must not be replayed.'); }
  });
}

/** Read a bounded history page without locking the writer or retaining the complete transcript. */
/** The initial prompt is immutable: read a bounded transcript head on demand. */
async function readCodexCliSessionInitialPromptNative(sessionId: string, home = resolveCodexHome()): Promise<string | undefined> {
  validateSessionId(sessionId);
  if (claude.isClaudeSession(sessionId)) return claude.claudeInitialPrompt(sessionId);
  if (antigravity.isAntigravitySession(sessionId)) return antigravity.antigravityInitialPrompt(sessionId);
  const value = await runCrossWindowSharedRead(sharedResourceKey('session-initial-prompt', [getCodexHomeStateKey(home), sessionId.toLowerCase()]), 'Initial session prompt', async signal => {
    const recent = home === resolveCodexHome() ? getRecentNewSession(sessionId)?.text : undefined;
    if (recent) return withoutChatTextAttachments(recent).slice(0,32000);
    const file = await findCliSessionTranscript(home, sessionId, signal);
    signal.throwIfAborted(); if (!file) return null;
    const snapshot = await readSafeFileSnapshot(file, { maxBytes: 512 * 1024, startOffset: 0, timeoutMs: 3000 });
    const raw = snapshot.endOffset < snapshot.size ? splitCompleteJsonlRecords(snapshot.buffer).complete : snapshot.buffer;
    const turnContext: CliTranscriptContext = {};
    for (const [line] of raw.toString('utf8').matchAll(/[^\n]+/g)) {
      signal.throwIfAborted();
      const message = parseTaggedCliSessionMessage(line, 0, turnContext);
      if (message?.role === 'user' && message.text.trim() && !/^(?:# AGENTS\.md instructions|<user_instructions>)/.test(message.text.trimStart())) {
        const value = JSON.parse(line) as { payload?: Record<string, unknown> };
        const payload = value.payload ?? {}, item = payload['item'] && typeof payload['item'] === 'object' ? payload['item'] as Record<string, unknown> : payload;
        const original = typeof payload['message'] === 'string' ? payload['message'] : parseUserInputs(item['content'], 32000).text || message.text;
        return withoutChatTextAttachments(original).slice(0,32000);
      }
    }
    return null;
  }, { maxAgeMs: 60000, timeoutMs: 5000 });
  return value ?? undefined;
}

type CliSessionHistoryPage = { messages: DashboardCliSessionMessage[]; olderThan?: string; warnings: string[] };
type CliSessionHistoryOptions = { imageReferences?: boolean; stableCursor?: boolean };

async function readCodexCliSessionMessagePageNative(sessionId: string, before?: string, home = resolveCodexHome(), options: CliSessionHistoryOptions = {}): Promise<CliSessionHistoryPage> {
  if (claude.isClaudeSession(sessionId)) return claude.readClaudeHistory(sessionId, before);
  if (antigravity.isAntigravitySession(sessionId)) return antigravity.readAntigravityHistory(sessionId, before);
  const stable = before !== undefined && options.stableCursor ? /^(\d{1,16}):(\d{1,16}):(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(before) : undefined;
  if (!SESSION_ID_PATTERN.test(sessionId) || (before !== undefined && (options.stableCursor ? !stable : !/^\d{1,16}$/.test(before)))) throw new Error('The session history cursor is invalid.');
  const transcript = await findCliSessionTranscript(home, sessionId);
  if (!transcript) {
    if (before !== undefined) throw new CodexSessionTranscriptMissingError();
    return { messages: await readCodexCliSessionMessagesNative(sessionId, home, false, options.imageReferences), warnings: [] };
  }
  let end = 0;
  let birthtimeMs = 0;
  let windowBytes = 256 * 1024;
  const readPage = () => readSafeFileSnapshot(transcript, { maxBytes: windowBytes + 1, startOffset: stat => {
    end = before === undefined ? stat.size : Number(stable?.[1] ?? before);
    birthtimeMs = stat.birthtimeMs;
    // Appending records leaves older byte offsets intact. A replacement or
    // truncation must issue a new cursor.
    if (end > stat.size || (stable && (Number(stable[2]) < end || Number(stable[2]) > stat.size ||
      Number(stable[4]) !== birthtimeMs || (Number(stable[2]) === stat.size && Number(stable[3]) !== stat.mtimeMs))))
      throw new Error('The transcript changed. Refresh history before loading older activity.');
    // Read one byte before the nominal window so an oversized JSONL record can
    // be identified instead of being mistaken for a complete suffix.
    return Math.max(0, end - windowBytes - 1);
  } });
  let page = await readPage();
  let raw = page.buffer.subarray(0, Math.max(0, end - page.startOffset));
  let boundary = page.startOffset;
  const warnings: string[] = [];
  if (page.startOffset > 0) {
    const limit = options.stableCursor ? 1024 * 1024 : MAX_SESSION_TRANSCRIPT_READ_BYTES;
    // The first newline may end a record that started before this window.
    // A trailing partial write after that newline is not another complete record.
    while (page.startOffset > 0 && raw.indexOf(0x0a) === raw.lastIndexOf(0x0a) && windowBytes < limit) {
      windowBytes = Math.min(limit, windowBytes * 2);
      page = await readPage(); raw = page.buffer.subarray(0, Math.max(0, end - page.startOffset));
    }
    boundary = page.startOffset;
    if (page.startOffset > 0) {
      const newline = raw.indexOf(0x0a);
      if (newline >= 0 && newline < raw.length - 1) { boundary += newline + 1; raw = raw.subarray(newline + 1); }
      else { raw = Buffer.alloc(0); warnings.push('A history record exceeds this page’s read limit. Open the native conversation to inspect it.'); }
    }
  }
  if (page.endOffset < end) throw new Error('The transcript changed while reading. Saved messages were kept. Refresh to retry.');
  if (options.stableCursor) raw = splitCompleteJsonlRecords(raw).complete;
  const parsed = parseCliTranscriptLines(raw.toString('utf8'), boundary, await readCliTranscriptContextBefore(transcript, boundary), options.stableCursor);
  const messages = options.imageReferences ? coalesceSessionQuestionMessages(referenceSessionImages(parsed.messages)) : await hydrateSessionImages(parsed.messages);
  const olderThan = boundary > 0 ? options.stableCursor ? `${boundary}:${page.size}:${page.mtimeMs}:${birthtimeMs}` : String(boundary) : undefined;
  return { messages, olderThan, warnings };
}

export class CodexSessionTranscriptMissingError extends Error {
  constructor() { super("Conversation history is temporarily unavailable. Saved messages were kept. Retry when the original storage is available."); }
}

async function readCodexCliSessionMessagesNative(
  sessionId: string,
  codexHome = resolveCodexHome(),
  localTranscriptOnly = false,
  imageReferences = false
): Promise<DashboardCliSessionMessage[]> {
  if (claude.isClaudeSession(sessionId)) return (await claude.readClaudeHistory(sessionId)).messages;
  if (!SESSION_ID_PATTERN.test(sessionId)) {
    throw new Error("The session identifier is invalid.");
  }
  const firstTurnFailure = newSessionFailures.get(sessionId);
  if (firstTurnFailure) return [
    { id: `initial-${sessionId}`, kind: "message", role: "user", text: getRecentNewSession(sessionId)?.text ?? "" },
    { id: `initial-error-${sessionId}`, kind: "error", status: "failed", text: `The first response failed: ${firstTurnFailure.message}. Retry your message.` }
  ];
  if (antigravity.isAntigravitySession(sessionId)) return antigravity.readAntigravityHistory(sessionId).messages;
  let transcriptPath = await findCliSessionTranscript(codexHome, sessionId);
  if (Boolean(getRecentNewSession(sessionId)) && !transcriptPath) {
    return [{ id: `initial-${sessionId}`, kind: "message", role: "user", text: getRecentNewSession(sessionId)!.text }];
  }
  if (localTranscriptOnly) {
    if (!transcriptPath) throw new CodexSessionTranscriptMissingError();
    return (await readCachedCliTranscriptMessages(transcriptPath)).messages;
  }
  if (path.resolve(codexHome) === path.resolve(resolveCodexHome()) && !transcriptPath) {
    try {
      const projectPath = await resolveRecordedSessionProject(sessionId);
      const rpc = await openCodexAppServer(await resolveCodexCliExecutable(), projectPath);
      try {
        const result = await rpc.request("thread/read", { threadId: sessionId, includeTurns: true }, APP_SERVER_REQUEST_TIMEOUT_MS);
        const messages = parseCodexAppServerThreadItems(result);
        if (messages.length > 0) return imageReferences ? coalesceSessionQuestionMessages(referenceSessionImages(messages)) : await hydrateSessionImages(messages);
        if (result && typeof result === 'object' && 'thread' in result && result.thread && typeof result.thread === 'object' &&
            'id' in result.thread && result.thread.id === sessionId && 'turns' in result.thread &&
            Array.isArray(result.thread.turns) && result.thread.turns.length === 0) return [];
      } finally {
        await rpc.close();
      }
    } catch (error) {
      recordPersistentEvent("error", "session-viewer", "App-server thread read unavailable", { sessionRef: toSessionLogRef(sessionId), reason: error instanceof Error ? error.message : String(error) });
      // Live transport failures must not prevent opening persisted messages.
    }
  }
  const sessionRef = toSessionLogRef(sessionId);
  const startedAt = Date.now();
  try {
    if (!transcriptPath && path.resolve(codexHome) === path.resolve(resolveCodexHome()))
      transcriptPath = await findCliSessionTranscript(codexHome, sessionId);
    if (!transcriptPath) {
      const recent = getRecentNewSession(sessionId);
      if (recent) return [{ id: `initial-${sessionId}`, kind: "message", role: "user", text: recent.text }];
      throw new CodexSessionTranscriptMissingError();
    }
    const result = await readCachedCliTranscriptMessages(transcriptPath);
    return imageReferences ? coalesceSessionQuestionMessages(referenceSessionImages(result.messages)) : await hydrateSessionImages(result.messages);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    recordPersistentEvent(
      "error",
      "session-viewer",
      "Workspace session read failed",
      {
        sessionRef,
        reader: "direct-jsonl",
        reason,
        durationMs: Date.now() - startedAt
      },
      error
    );
    throw error;
  }
}

type AppServerThreadReadResponse = {
  thread?: {
    turns?: Array<{
      id?: unknown;
      status?: unknown;
      error?: { message?: unknown; codexErrorInfo?: unknown; additionalDetails?: unknown } | null;
      startedAt?: unknown;
      completedAt?: unknown;
      durationMs?: unknown;
      items?: Array<Record<string, unknown>>;
    }>;
  };
};

export function parseCodexAppServerThreadItems(value: unknown): DashboardCliSessionMessage[] {
  const response = value as AppServerThreadReadResponse;
  const output: DashboardCliSessionMessage[] = [];
  for (const [turnIndex, turn] of (response.thread?.turns ?? []).entries()) {
    const status = normalizeCliItemStatus(turn.status);
    const timestamp = unixSecondsToIso(turn.startedAt);
    for (const [itemIndex, item] of (turn.items ?? []).entries()) {
      const parsed = parseAppServerThreadItem(item, `${turnIndex}-${itemIndex}`, status, timestamp);
      if (parsed) output.push({ ...parsed, ...(parsed.kind === 'plan' && parsed.status === 'inProgress' && status !== 'inProgress' ? { status: 'unknown' as const } : {}), ...(typeof turn.id === "string" ? { turnId: turn.id } : {}) });
    }
    if (turn.error && typeof turn.error === "object") {
      const turnId = typeof turn.id === "string" || typeof turn.id === "number" ? String(turn.id) : String(turnIndex);
      const errorText = typeof turn.error.message === "string" ? turn.error.message :
        typeof turn.error.codexErrorInfo === "string" ? turn.error.codexErrorInfo : safeDisplayJson(turn.error) ?? "Turn failed";
      output.push({
        id: `${turnId.slice(0, 250)}-error`,
        kind: "error",
        text: errorText.slice(0, MAX_SESSION_MESSAGE_CHARS),
        title: "Turn failed",
        debug: safeDisplayJson(turn.error),
        status: "failed",
        ...(typeof turn.id === "string" ? { turnId: turn.id } : {}),
        timestamp: unixSecondsToIso(turn.completedAt) ?? timestamp
      });
    }
  }
  return output;
}

function parseAppServerThreadItem(
  item: Record<string, unknown>,
  fallbackId: string,
  turnStatus: DashboardCliSessionMessage["status"],
  timestamp: string | undefined
): DashboardCliSessionMessage | undefined {
  const type = typeof item["type"] === "string" ? item["type"] : "";
  const id = typeof item["id"] === "string" ? item["id"] : fallbackId;
  // App-server marks the turn as failed when the turn-level request failed,
  // but historical child items are still completed unless they explicitly
  // carry their own status. Only an in-progress turn should inherit its
  // status; otherwise completed activities were incorrectly rendered as
  // "Failed" throughout a readable transcript.
  const inheritedStatus = turnStatus === "inProgress" ? "inProgress" : "completed";
  const status = normalizeCliItemStatus(item["status"] ?? inheritedStatus);
  const durationMs = typeof item["durationMs"] === "number" ? item["durationMs"] : undefined;
  if (type === "userMessage") {
    const content = parseUserInputs(item["content"]);
    return content.text || content.images.length || content.textAttachments?.length
      ? { id, kind: "message", role: "user", text: content.text, images: content.images, ...(content.textAttachments?.length ? { textAttachments: content.textAttachments } : {}), timestamp }
      : undefined;
  }
  if (type === "agentMessage") {
    const content = parseUserInputs(item["content"]);
    const text = (
      typeof item["text"] === "string" ? item["text"] : content.text || readHumanText(item["content"]) || ""
    ).trim();
    const questions = readSessionQuestions(item["questions"]);
    return text || content.images.length || questions.length
      ? {
          id,
          kind: "message",
          role: "assistant",
          text: text.slice(0, MAX_SESSION_MESSAGE_CHARS),
          ...(content.images.length ? { images: content.images } : {}),
          ...(questions.length ? { questions } : {}),
          timestamp
        }
      : undefined;
  }
  if (type === "mcpServerElicitation") {
    const params = item["params"] && typeof item["params"] === "object" ? item["params"] as Record<string, unknown> : {};
    const completed = item["completed"] === true;
    const action = item["action"];
    const outcome = action === "accept" ? "Accepted" : action === "decline" ? "Declined" : action === "cancel" ? "Cancelled" : completed ? "Completed" : "Awaiting response";
    return { id, kind: "tool-call", title: completed ? "Completed request" : "MCP request", subtitle: typeof params["serverName"] === "string" ? params["serverName"] : "MCP",
      text: typeof params["message"] === "string" ? params["message"].slice(0, MAX_SESSION_MESSAGE_CHARS) : typeof params["description"] === "string" ? params["description"].slice(0, MAX_SESSION_MESSAGE_CHARS) : "MCP server requested user input.",
      result: outcome, status: completed ? "completed" : "inProgress", timestamp };
  }
  if (type === "reasoning") {
    const summary = readStringArray(item["summary"]);
    const content = readStringArray(item["content"]);
    return {
      id,
      kind: "reasoning",
      title: "Reasoning",
      text: (summary.join("\n\n") || content.join("\n\n") || "Codex reasoned about the next step.").slice(
        0,
        MAX_SESSION_MESSAGE_CHARS
      ),
      status,
      timestamp
    };
  }
  if (type === "plan") {
    const planText = readHumanText(item["text"] ?? item["plan"] ?? item["steps"]);
    return {
      id,
      kind: "plan",
      title: "Plan",
      text: (planText ?? "Codex prepared a plan.").slice(0, MAX_SESSION_MESSAGE_CHARS),
      status,
      timestamp
    };
  }
  if (type === "commandExecution") {
    const command = readCommandText(item["command"] ?? item["cmd"] ?? item["argv"]);
    const output =
      typeof item["aggregatedOutput"] === "string"
        ? item["aggregatedOutput"].slice(0, MAX_SESSION_MESSAGE_CHARS)
        : undefined;
    return {
      id,
      kind: "command",
      title: status === "inProgress" ? "Running command" : status === "failed" ? "Command failed" : "Ran command",
      text: command,
      command,
      cwd: typeof item["cwd"] === "string" ? item["cwd"] : undefined,
      output,
      exitCode: typeof item["exitCode"] === "number" ? item["exitCode"] : undefined,
      durationMs,
      status,
      timestamp
    };
  }
  if (type === "fileChange") {
    const changes = parseCliFileChanges(item["changes"]);
    return {
      id,
      kind: "file-change",
      title:
        status === "inProgress"
          ? "Editing files"
          : `Edited ${changes.length} ${changes.length === 1 ? "file" : "files"}`,
      text: changes.map((change) => change.path).join("\n") || "File changes",
      changes,
      status,
      timestamp
    };
  }
  if (type === "customToolCall" || type === "custom_tool_call") {
    const name = readToolName(item);
    const input = typeof item["input"] === "string" ? item["input"].trim() : safeDisplayJson(item["input"]);
    const images = readImageSources(item);
    const error = readHumanError(item["error"]);
    if (images.length)
      return {
        id,
        kind: "image",
        title: "Generated image",
        text: `${images.length} image${images.length === 1 ? "" : "s"} generated.`,
        images: images.map((src) => ({ src, alt: "Generated image" })),
        status: error ? "failed" : status,
        timestamp
      };
    const result = readToolResult(item["result"] ?? item["output"]) ?? safeDisplayJson(item["result"] ?? item["output"]);
    const failed = Boolean(error) || status === "failed";
    return {
      id,
      kind: "tool-call",
      title: status === "inProgress" ? `Using ${name}` : failed ? `${name} failed` : `Used ${name}`,
      subtitle: name,
      text: status === "inProgress" ? `${name} is running.` : (error ?? result ?? `${name} completed.`),
      arguments: input,
      result: error ?? result,
      debug: safeDisplayJson(item),
      status: failed ? "failed" : status,
      timestamp
    };
  }
  if (type === "mcpToolCall" || type === "dynamicToolCall" || type === "toolCall" || type === "ToolCall" || type === "functionCall" || type === "FunctionCall" || type === "toolSearchCall" || type === "ToolSearchCall") {
    const server =
      typeof item["server"] === "string"
        ? item["server"]
        : typeof item["namespace"] === "string"
          ? item["namespace"]
          : typeof item["source"] === "string"
            ? item["source"]
            : "Tool";
    const tool = readToolName(item) === "tool" ? "call" : readToolName(item);
    const rawArguments = item["arguments"] ?? item["input"];
    if (/(?:^|[./])update_plan$/.test(tool)) {
      const plan = readSessionPlan(rawArguments);
      if (plan) return { ...sessionPlanMessage(id, plan), timestamp, ...(status === 'failed' || status === 'interrupted' ? { status } : {}) };
    }
    const error = readHumanError(item["error"]);
    const debug = safeDisplayJson({
      arguments: rawArguments,
      error: item["error"],
      result: item["result"] ?? item["contentItems"] ?? item["success"]
    });
    const failed = Boolean(error) || status === "failed";
    const toolProgress = status === 'inProgress' && typeof item['progress'] === 'string' ? item['progress'].trim() || undefined : undefined;
    return {
      id,
      kind: "tool-call",
      title: status === "inProgress" ? `Using ${tool}` : failed ? `${tool} failed` : `Used ${tool}`,
      subtitle: server,
      text: error ?? (typeof item["progress"] === "string" ? item["progress"] : `${server} used ${tool}.`),
      toolProgress,
      arguments: safeDisplayJson(rawArguments),
      result: error ?? readToolResult(item["result"] ?? item["contentItems"] ?? item["success"]) ?? safeDisplayJson(item["result"] ?? item["contentItems"] ?? item["success"]),
      debug,
      durationMs,
      status: failed ? "failed" : status,
      timestamp
    };
  }
  if (type === "collabToolCall" || type === "collabAgentToolCall" || type === "subAgentActivity") {
    const tool =
      typeof item["tool"] === "string"
        ? item["tool"]
        : typeof item["kind"] === "string"
          ? item["kind"]
          : "Agent activity";
    const name = [item["agentName"], item["agentNickname"], item["name"]].find((value) => typeof value === "string" && value.trim()) as string | undefined;
    const states = item["agentsStates"];
    const agentStates = states && typeof states === "object" ? Object.values(states) : [];
    const finished = agentStates.length > 0 && agentStates.every((state) => {
      if (state === "completed") return true;
      return state && typeof state === "object" && ("completed" in state || (state as Record<string, unknown>)["status"] === "completed");
    });
    const lifecycle = status === "completed" ? /spawn|start/i.test(tool) ? "started working" : /close/i.test(tool) ? "closed" : finished ? "finished" : undefined : undefined;
    const title = status === "failed" ? (name ? name + " failed" : "Agent action failed")
      : name ? name + (status === "inProgress" ? " working" : lifecycle ? " " + lifecycle : " updated")
      : lifecycle ? "Agent " + lifecycle : status === "inProgress" ? "Working with an agent" : "Agent activity";
    return {
      id,
      kind: "collaboration",
      title,
      text: typeof item["prompt"] === "string" ? item["prompt"].slice(0, MAX_SESSION_MESSAGE_CHARS) : tool,
      subtitle: tool,
      arguments: safeDisplayJson(item["arguments"]),
      result: readHumanText(item["agentsStates"] ?? item["result"] ?? item["output"]) ?? safeDisplayJson(item["agentsStates"] ?? item["result"] ?? item["output"]),
      debug: safeDisplayJson(item),
      status,
      timestamp
    };
  }
  if (type === "webSearch" || type === "web_search" || type === "webSearchCall") {
    const query = typeof item["query"] === "string" ? item["query"] : safeDisplayJson(item["action"]);
    return {
      id,
      kind: "web-search",
      title: "Searched the web",
      text: query || "Web search",
      result: readHumanText(item["result"] ?? item["output"] ?? item["sources"]),
      arguments: safeDisplayJson(item["action"] ?? item["query"]),
      status: status === "unknown" ? "completed" : status,
      timestamp
    };
  }
  if (type === "imageView" || type === "ImageView" || type === "imageGeneration" || type === "ImageGeneration") {
    const viewed = type === "imageView" || type === "ImageView";
    const images = readImageSources(item).map((src) => ({ src, alt: viewed ? "Viewed image" : "Generated image" }));
    return {
      id,
      kind: "image",
      title: viewed ? "Viewed image" : "Generated image",
      text: images.length
        ? mediaDisplayLabel(images[0]!.src)
        : readDisplayText(item["path"], viewed ? "Image" : "Image generation"),
      ...(images.length ? { images } : {}),
      status,
      timestamp
    };
  }
  if (type === "enteredReviewMode" || type === "exitedReviewMode") {
    return {
      id,
      kind: "review",
      title: type === "enteredReviewMode" ? "Started review" : "Completed review",
      text: readDisplayText(item["review"], "Code review"),
      status,
      timestamp
    };
  }
  if (["modelChanged", "modelChange", "modelRerouted", "model_changed", "model_change", "model_rerouted"].includes(type)) {
    const previous = item["fromModel"] ?? item["from_model"] ?? item["previousModel"] ?? item["previous_model"];
    const next = item["toModel"] ?? item["to_model"] ?? item["model"] ?? item["newModel"] ?? item["new_model"];
    const text = typeof previous === 'string' && typeof next === 'string'
      ? `Model changed from ${previous} to ${next}.`
      : readHumanText(item["message"]) ?? (typeof next === 'string' ? `Continuing with ${next}.` : 'The session model changed.');
    return { id, kind: "model-change", title: "Model changed", text, debug: safeDisplayJson(item), status: "completed", timestamp };
  }
  if (type === "contextCompaction") {
    const compacting = status === "inProgress";
    return {
      id,
      kind: "compaction",
      title: compacting ? "Compacting context" : "Context compacted",
      text: compacting ? "Codex is condensing earlier context before continuing." : "Codex condensed earlier context to continue working.",
      status,
      timestamp
    };
  }
  if (type === "error" || type === "Error") {
    const retrying = item["willRetry"] === true || item["will_retry"] === true;
    return {
      id,
      kind: "error",
      title: retrying ? "Retry attempt" : "Tool error",
      text: readHumanError(item["error"] ?? item["message"] ?? item["text"]) ?? "Codex reported an error.",
      debug: safeDisplayJson(item),
      status: retrying ? (status === "inProgress" ? "inProgress" : "interrupted") : "failed",
      timestamp
    };
  }
  if (type === "sleep") {
    return {
      id,
      kind: "tool-call",
      title: "Waited",
      text: `Waited ${formatDuration(typeof item["durationMs"] === "number" ? item["durationMs"] : 0)}.`,
      durationMs,
      status,
      timestamp
    };
  }
  if (type === 'functionCallOutput') {
    return { id, kind: 'tool-call', title: 'Tool result', text: 'Tool response received.', result: readToolResult(item['output']) ?? safeDisplayJson(item['output']), status, timestamp };
  }
  return undefined;
}

function parseCliFileChanges(value: unknown): NonNullable<DashboardCliSessionMessage["changes"]> {
  if (Array.isArray(value)) {
    return value.flatMap((change) => {
      if (!change || typeof change !== "object") return [];
      const detail = change as Record<string, unknown>;
      if (typeof detail["path"] !== "string") return [];
      return [
        {
          path: detail["path"],
          kind: typeof detail["kind"] === "string" ? detail["kind"] : "update",
          diff: typeof detail["diff"] === "string" ? detail["diff"].slice(0, MAX_SESSION_MESSAGE_CHARS) : undefined
        }
      ];
    });
  }
  if (!value || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>).map(([filePath, change]) => {
    const detail = change && typeof change === "object" ? (change as Record<string, unknown>) : {};
    const diff = detail["diff"] ?? detail["unified_diff"];
    return {
      path: filePath,
      kind:
        typeof detail["kind"] === "string"
          ? detail["kind"]
          : typeof detail["type"] === "string"
            ? detail["type"]
            : "update",
      diff: typeof diff === "string" ? diff.slice(0, MAX_SESSION_MESSAGE_CHARS) : undefined
    };
  });
}

function parseUserInputs(value: unknown, maxChars = MAX_SESSION_MESSAGE_CHARS): { text: string; images: Array<{ src: string; alt?: string }>; textAttachments?: DashboardCliSessionMessage['textAttachments'] } {
  const parts: string[] = [];
  const images: Array<{ src: string; alt?: string }> = [];
  if (!Array.isArray(value)) return { text: "", images };
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    if (
      (item["type"] === "text" ||
        item["type"] === "Text" ||
        item["type"] === "input_text" ||
        item["type"] === "output_text") &&
      typeof item["text"] === "string"
    )
      parts.push(item["text"]);
    else if (
      item["type"] === "image" ||
      item["type"] === "Image" ||
      item["type"] === "localImage" ||
      item["type"] === "input_image" ||
      item["type"] === "output_image"
    ) {
      const src = readSafeImageSource(item);
      if (src)
        images.push({ src, alt: typeof item["alt"] === "string" ? item["alt"].slice(0, 200) : "Attached image" });
      else parts.push("[Image unavailable]");
    } else if (item["type"] === "skill" && typeof item["name"] === "string") parts.push(`[Skill: ${item["name"]}]`);
  }
  const text = parts.join("\n\n").trim(), textAttachments = readChatTextAttachments(text);
  return { text: withoutChatTextAttachments(text).slice(0, maxChars), images: images.slice(0, MAX_CHAT_ATTACHMENTS), ...(textAttachments.length ? { textAttachments } : {}) };
}

function readSafeImageSource(item: Record<string, unknown>): string | undefined {
  const nested =
    item["image"] && typeof item["image"] === "object" ? (item["image"] as Record<string, unknown>) : undefined;
  // MCP and Responses image content commonly carries raw base64 in `data`
  // alongside an image MIME type rather than a complete data URL.
  const rawData = item["data"];
  const rawMime = typeof item["mimeType"] === "string" ? item["mimeType"].trim().toLowerCase() : "";
  if (typeof rawData === "string" && rawMime.startsWith("image/") && /^[a-z0-9+/=\r\n]+$/i.test(rawData.trim())) {
    const compact = rawData.replace(/\s+/g, "");
    if (compact.length > 0 && compact.length <= Math.ceil(MAX_SESSION_IMAGE_BYTES / 3) * 4) {
      return `data:${rawMime};base64,${compact}`;
    }
  }
  for (const candidate of [
    item["image_url"],
    item["imageUrl"],
    item["url"],
    item["data"],
    item["path"],
    item["output_path"],
    nested?.["url"],
    nested?.["path"]
  ]) {
    if (typeof candidate !== "string") continue;
    const value = candidate.trim();
    if (
      /^(?:https?:\/\/|file:\/\/|data:image\/(?:png|jpeg|jpg|gif|webp);base64,)/i.test(value) ||
      path.isAbsolute(value)
    )
      return value;
  }
  return undefined;
}

function readImageSources(item: Record<string, unknown>): string[] {
  const sources: string[] = [];
  const visited = new Set<unknown>();
  const add = (value: unknown): void => {
    if (typeof value !== "string") return;
    const source = readSafeImageSource({ url: value });
    if (source && !sources.includes(source)) sources.push(source);
  };
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 4 || sources.length >= MAX_CHAT_ATTACHMENTS || value === null || value === undefined) return;
    if (typeof value === "string") {
      add(value);
      return;
    }
    if (typeof value !== "object" || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1);
      return;
    }
    const record = value as Record<string, unknown>;
    add(readSafeImageSource(record));
    for (const key of ["image", "images", "result", "output", "content", "contentItems", "content_items", "data"])
      visit(record[key], depth + 1);
  };
  visit(item);
  return sources.slice(0, 20);
}

function mediaDisplayLabel(source: string): string {
  try {
    const parsed = source.startsWith("file:")
      ? decodeURIComponent(new URL(source).pathname)
      : source.startsWith("http")
        ? new URL(source).pathname
        : source;
    return path.basename(parsed) || "Image";
  } catch {
    return "Image";
  }
}

function readStringArray(value: unknown): string[] {
  if (typeof value === "string" && value.trim()) return [value.trim()];
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim()))
    : [];
}

function readDisplayText(value: unknown, fallback: string): string {
  return (typeof value === "string" && value.trim() ? value.trim() : fallback).slice(0, MAX_SESSION_MESSAGE_CHARS);
}

function readCommandText(value: unknown): string {
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, MAX_SESSION_MESSAGE_CHARS);
  if (Array.isArray(value)) {
    const parts = value.filter((entry): entry is string => typeof entry === "string" && Boolean(entry.trim()));
    if (parts.length) return parts.join(" ").slice(0, MAX_SESSION_MESSAGE_CHARS);
  }
  if (value && typeof value === "object") {
    const command = value as Record<string, unknown>;
    const executable = readCommandText(
      command["command"] ?? command["cmd"] ?? command["program"] ?? command["executable"]
    );
    const args = readStringArray(command["args"] ?? command["arguments"] ?? command["argv"]);
    const combined = [executable === "Command" ? "" : executable, ...args].filter(Boolean).join(" ").trim();
    if (combined) return combined.slice(0, MAX_SESSION_MESSAGE_CHARS);
  }
  return "Command";
}

function safeDisplayJson(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") return value.slice(0, MAX_SESSION_MESSAGE_CHARS);
  try {
    const serialized = JSON.stringify(value, null, 2);
    return typeof serialized === "string" ? serialized.slice(0, MAX_SESSION_MESSAGE_CHARS) : undefined;
  } catch {
    return "[Unserializable value]";
  }
}

function readToolName(item: Record<string, unknown>): string {
  for (const key of ["name", "toolName", "function", "tool", "operation"]) {
    const value = item[key];
    if (typeof value === "string" && value.trim()) return value.trim().slice(0, 160);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const nested = value as Record<string, unknown>;
      for (const nestedKey of ["name", "id", "type"]) {
        if (typeof nested[nestedKey] === "string" && nested[nestedKey].trim()) return nested[nestedKey].trim().slice(0, 160);
      }
    }
  }
  return "tool";
}

/** Provider wrappers often serialize an exec result as a JSON envelope. Show
 * its useful output in the activity while retaining the original envelope in
 * debug details for copying and diagnosis. */
function readToolResult(value: unknown): string | undefined {
  const text = readHumanText(value);
  if (!text) return undefined;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return text;
    const envelope = parsed as Record<string, unknown>;
    for (const key of ["output", "stdout", "result", "content"]) {
      const nested = readHumanText(envelope[key]);
      if (nested && nested !== text) return nested;
    }
  } catch {
    // Plain tool output is already displayable.
  }
  return text;
}

function readHumanError(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, MAX_SESSION_MESSAGE_CHARS);
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as Record<string, unknown>;
  for (const key of ["message", "error", "text"]) {
    if (typeof candidate[key] === "string" && candidate[key].trim())
      return candidate[key].trim().slice(0, MAX_SESSION_MESSAGE_CHARS);
  }
  const content = candidate["content"];
  if (Array.isArray(content)) {
    const text = content.find(
      (entry) => entry && typeof entry === "object" && typeof (entry as Record<string, unknown>)["text"] === "string"
    ) as Record<string, unknown> | undefined;
    if (typeof text?.["text"] === "string" && text["text"].trim())
      return text["text"].trim().slice(0, MAX_SESSION_MESSAGE_CHARS);
  }
  return undefined;
}

function readHumanText(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, MAX_SESSION_MESSAGE_CHARS);
  if (Array.isArray(value)) {
    const parts = value.map((entry) => readHumanText(entry)).filter((entry): entry is string => Boolean(entry));
    return parts.length ? parts.join("\n\n").slice(0, MAX_SESSION_MESSAGE_CHARS) : undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate["message"] === "string" && candidate["message"].trim())
    return candidate["message"].trim().slice(0, MAX_SESSION_MESSAGE_CHARS);
  if (typeof candidate["text"] === "string" && candidate["text"].trim())
    return candidate["text"].trim().slice(0, MAX_SESSION_MESSAGE_CHARS);
  if (candidate["content"] !== undefined) return readHumanText(candidate["content"]);
  return readHumanError(value);
}

function isLegacyToolOutputFailure(value: unknown): boolean {
  if (!value) return false;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (normalizeCliItemStatus(record["status"]) === "failed" || record["error"] !== undefined) return true;
    const type = typeof record["type"] === "string" ? record["type"].toLowerCase() : "";
    if (type.includes("error") || type.includes("failure")) return true;
    return false;
  }
  if (typeof value !== "string") return false;
  const text = value.trim();
  return (
    /^(?:execution\s+)?error\s*:/i.test(text) ||
    /^error\b/i.test(text) ||
    /^tool\s+(?:call\s+)?failed\b/i.test(text) ||
    /^command\s+failed\b/i.test(text)
  );
}

function normalizeCliItemStatus(value: unknown): DashboardCliSessionMessage["status"] {
  if (value === "inProgress" || value === "in_progress") return "inProgress";
  if (value === "completed" || value === "complete") return "completed";
  if (value === "failed" || value === "error") return "failed";
  if (value === "declined") return "declined";
  if (value === "interrupted" || value === "cancelled" || value === "canceled") return "interrupted";
  return "unknown";
}

function unixSecondsToIso(value: unknown): string | undefined {
  return typeof value === "number" && Number.isFinite(value) ? new Date(value * 1000).toISOString() : undefined;
}

function formatDuration(durationMs: number): string {
  if (durationMs < 1000) return `${Math.max(0, Math.round(durationMs))} ms`;
  if (durationMs < 60_000) return `${(durationMs / 1000).toFixed(durationMs < 10_000 ? 1 : 0)} s`;
  return `${Math.floor(durationMs / 60_000)}m ${Math.round((durationMs % 60_000) / 1000)}s`;
}

function validateSessionId(sessionId: string): void {
  if (!SESSION_ID_PATTERN.test(sessionId)) throw new Error("The session identifier is invalid.");
}

function runCliSessionMutation<T>(sessionId: string, operationLabel: string, task: (signal: AbortSignal) => Promise<T>, background = false): Promise<T> {
  const home = resolveCodexHome();
  return runCrossWindowExclusive(`codex:session:${sessionId.toLowerCase()}`, operationLabel, async signal => {
    await waitForCancelledTurnRelease(home, sessionId);
    if (resolveCodexHome() !== home) throw new Error('Codex home changed. Refresh before retrying this action.');
    try { return await task(signal); }
    finally {
      // A native mutation can succeed before its local bookkeeping fails.
      try { const store = getSqliteStateStore(); if (store && !maintenanceConnection.getStore()) invalidateSessionCatalogue(store, home); }
      catch (error) { recordPersistentEvent("warning", "session-list", "Changed history will refresh when storage recovers", undefined, error); }
    }
  }, background ? { background } : { waitMs: isAppServerTurnSettling(home, sessionId) ? 5_000 : undefined });
}

export async function resolveRecordedSessionProject(sessionId: string, requestedProject?: string, requireAvailable = true): Promise<string> {
  sessionId = routedSessionId(sessionId);
  validateSessionId(sessionId);
  if (claude.isClaudeSession(sessionId)) {
    const cwd = claude.readClaudeSession(sessionId)!.projectPath!;
    if (requestedProject && await fs.realpath(cwd) !== await fs.realpath(requestedProject)) throw new Error('This Claude session belongs to another project.');
    if (requireAvailable) await assertUsableCliProjectPath(cwd);
    return cwd;
  }
  if (antigravity.isAntigravitySession(sessionId)) {
    const cwd = antigravity.readAntigravitySession(sessionId)?.projectPath;
    if (!cwd) throw new Error('The Antigravity session has no recorded project folder.');
    if (requestedProject && await fs.realpath(cwd) !== await fs.realpath(requestedProject)) throw new Error('This Antigravity session belongs to another project.');
    if (requireAvailable) await assertUsableCliProjectPath(cwd);
    return cwd;
  }
  const home = resolveCodexHome();
  const recorded = (await readStateSessionRecords(home, sessionId))[0]?.cwd
    ?? (await readCliSessionMetadata(home, sessionId)).projectPath
    ?? getRecentNewSession(sessionId)?.summary.projectPath;
  let cwd: string;
  if (recorded) {
    if (!path.isAbsolute(recorded)) throw new Error("The session's recorded project folder is invalid. Open it in Codex and select its project before retrying.");
    const canonical = async (value: string): Promise<string> => {
      const normalized = path.resolve(normalizeNativePath(value));
      const resolved = await fs.realpath(normalized).catch(() => normalized);
      return process.platform === "win32" ? resolved.toLowerCase() : resolved;
    };
    if (requestedProject && await canonical(requestedProject) !== await canonical(recorded)) throw new Error("This session belongs to a different project. Refresh its project details before retrying.");
    cwd = path.resolve(recorded);
  } else {
    if (!requestedProject || !path.isAbsolute(requestedProject)) throw new Error("This session has no project folder. Open it in Codex and select its project before retrying.");
    try { cwd = resolveCliProjectPath(requestedProject); }
    catch { await readKnownProjectRoots(home, true); cwd = resolveCliProjectPath(requestedProject); }
  }
  if (requireAvailable) await assertUsableCliProjectPath(cwd);
  return cwd;
}

function resolveCliProjectPath(projectPath: string | undefined): string {
  const fallback = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
  if (!projectPath) return fallback;
  const requested = path.resolve(normalizeNativePath(projectPath));
  const workspaceRoots = (vscode.workspace.workspaceFolders ?? []).map((folder) => path.resolve(normalizeNativePath(folder.uri.fsPath)));
  const allowed = [...workspaceRoots, ...readWorkspaceProjects().map(project => project.path), ...(knownProjectRoots.get(path.resolve(resolveCodexHome()))?.roots ?? [])];
  if (
    workspaceRoots.length === 0 ||
    allowed.some((root) => {
      const relative = path.relative(root, requested);
      return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
    })
  ) {
    return requested;
  }
  throw new Error("The selected project is not an open workspace folder.");
}

function isCliSandboxMode(value: string | undefined): value is DashboardCliSandboxMode {
  return value === "read-only" || value === "workspace-write" || value === "danger-full-access";
}

async function readSmallOptionalFile(filePath: string, maxBytes: number): Promise<string | undefined> {
  return readSafeFileSnapshot(filePath, { maxBytes, rejectIfLarger: true })
    .then((snapshot) => snapshot.buffer.toString("utf8"))
    .catch(() => undefined);
}

/**
 * Validate the working directory before spawning Codex. A session can retain
 * a cwd that was deleted, moved to an offline drive, or replaced by a file;
 * letting the CLI discover that itself can block resume for a long time.
 */
async function assertUsableCliProjectPath(projectPath: string): Promise<void> {
  try {
    const stat = await fs.stat(projectPath);
    if (!stat.isDirectory()) throw new Error("The selected project path is not a folder.");
  } catch (error) {
    if (error instanceof Error && error.message === "The selected project path is not a folder.") throw error;
    throw new Error(
      "The selected project folder is unavailable. Choose an open, accessible workspace folder and try again."
    );
  }
}

function parseCliModels(raw: string | undefined): DashboardCliComposerConfig["models"] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as {
      models?: unknown;
      data?: unknown;
    };
    const source = Array.isArray(parsed) ? parsed : Array.isArray(parsed.models) ? parsed.models : parsed.data;
    if (!Array.isArray(source)) return [];
    const models = source
      .filter((value): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value))
      .map((model) => {
        const id = [model["slug"], model["id"], model["model"]]
          .find(
            (candidate): candidate is string => typeof candidate === "string" && MODEL_ID_PATTERN.test(candidate.trim())
          )
          ?.trim();
        if (!id) return undefined;
        const hidden = model["hidden"] === true || model["visibility"] === "hide" || model["visibility"] === "hidden";
        const visibility = model["visibility"];
        if (hidden || (visibility !== undefined && visibility !== "list")) return undefined;
        const reasoningLevels = Array.isArray(model["supported_reasoning_levels"])
          ? model["supported_reasoning_levels"]
          : Array.isArray(model["supportedReasoningEfforts"])
            ? model["supportedReasoningEfforts"]
            : [];
        const defaultReasoning = [model["default_reasoning_level"], model["defaultReasoningEffort"]].find(
          (candidate): candidate is string => typeof candidate === "string" && REASONING_EFFORT_PATTERN.test(candidate)
        );
        const label = [model["display_name"], model["displayName"], model["name"]].find(
          (candidate): candidate is string => typeof candidate === "string" && candidate.trim().length > 0
        );
        return {
          id,
          label: label?.trim() ?? id,
          description: typeof model["description"] === "string" ? model["description"] : undefined,
          defaultReasoningEffort: defaultReasoning,
          reasoningEfforts: reasoningLevels
            .map((level) => {
              if (!level || typeof level !== "object") return undefined;
              const value = level as Record<string, unknown>;
              return [value["effort"], value["reasoningEffort"]].find(
                (candidate): candidate is string =>
                  typeof candidate === "string" && REASONING_EFFORT_PATTERN.test(candidate)
              );
            })
            .filter((effort): effort is string => Boolean(effort))
        };
      })
      .filter((model): model is NonNullable<typeof model> => Boolean(model))
      .map((model) => ({
        ...model,
        defaultReasoningEffort: model.defaultReasoningEffort ?? model.reasoningEfforts[0]
      }));
    // Routers commonly merge static, live, alias and custom catalogs. Keep the
    // first visible definition for a model ID so the picker remains stable.
    const uniqueModels = new Map<string, (typeof models)[number]>();
    for (const model of models) {
      if (!uniqueModels.has(model.id)) uniqueModels.set(model.id, model);
    }
    return [...uniqueModels.values()];
  } catch {
    return [];
  }
}

function readTomlString(raw: string | undefined, key: string): string | undefined {
  if (!raw) return undefined;
  const match = raw.match(new RegExp(`^\\s*${key}\\s*=\\s*[\"']([^\"']+)[\"']\\s*(?:#.*)?$`, "m"));
  return match?.[1]?.trim();
}

type CodexCliExecutable = { command: string; prefixArgs: string[]; shell?: boolean };

/**
 * Return the executable locations that are commonly available to a user but
 * not necessarily visible in the environment of an already-running VS Code
 * process. In particular, the desktop Codex installer puts the CLI under
 * %LOCALAPPDATA%\\Programs\\OpenAI\\Codex\\bin.
 */
export function getCodexCliPathCandidates(
  platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env
): string[] {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const pathDelimiter = platform === "win32" ? ";" : ":";
  const candidates: Array<string | undefined> = [environment["CODEX_CLI_PATH"]];
  if (platform === "win32") {
    const localAppData = environment["LOCALAPPDATA"] ?? pathApi.join(os.homedir(), "AppData", "Local");
    const appData = environment["APPDATA"] ?? pathApi.join(os.homedir(), "AppData", "Roaming");
    const programFiles = environment["ProgramFiles"];
    const programFilesX86 = environment["ProgramFiles(x86)"];
    candidates.push(pathApi.join(localAppData, 'CodexManager', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'));
    for (const root of [localAppData, programFiles, programFilesX86]) {
      if (!root) continue;
      candidates.push(
        pathApi.join(root, "Programs", "OpenAI", "Codex", "bin", "codex.exe"),
        pathApi.join(root, "OpenAI", "Codex", "bin", "codex.exe"),
        pathApi.join(root, "OpenAI Codex", "bin", "codex.exe")
      );
    }
    if (appData) {
      candidates.push(
        pathApi.join(appData, "npm", "codex.exe"),
        pathApi.join(appData, "npm", "codex.cmd"),
        pathApi.join(appData, "npm", "codex.bat"),
        pathApi.join(appData, "npm", "node_modules", "@openai", "codex", "bin", "codex.js")
      );
    }
  }
  const pathEntries = (environment["PATH"] ?? "").split(pathDelimiter).filter(Boolean);
  for (const entry of pathEntries) {
    candidates.push(
      pathApi.join(entry, platform === "win32" ? "codex.exe" : "codex"),
      ...(platform === "win32" ? [pathApi.join(entry, "codex.cmd"), pathApi.join(entry, "codex.bat")] : [])
    );
  }
  return candidates.filter(
    (candidate, index, all): candidate is string => Boolean(candidate) && all.indexOf(candidate) === index
  );
}

export async function resolveCodexCliExecutable(): Promise<CodexCliExecutable> {
  const configuredPath = (
    sqliteConfiguration(vscode.workspace.getConfiguration("codexManager")).get<string>("codexCliPath", "") ?? ""
  ).trim();
  const bundledExtensionPath = vscode.extensions?.getExtension(CODEX_EXTENSION_ID)?.extensionPath;
  const signature = JSON.stringify({
    configuredPath,
    codexCliPath: process.env["CODEX_CLI_PATH"],
    localAppData: process.env["LOCALAPPDATA"],
    appData: process.env["APPDATA"],
    path: process.env["PATH"],
    bundledExtensionPath,
    managedPath: managedCodexCli(),
    extensionsRoot: process.env["VSCODE_EXTENSIONS"],
    storageRoot: getCodexManagerStorageRoot()
  });
  if (
    cliExecutableCache?.signature === signature &&
    Date.now() - cliExecutableCache.resolvedAt < CLI_AVAILABILITY_CACHE_TTL_MS
  ) {
    const cachedCandidate = cliExecutableCache.executable.prefixArgs[0] ?? cliExecutableCache.executable.command;
    if (
      cachedCandidate === process.execPath ||
      (await fs
        .stat(cachedCandidate)
        .then((stat) => stat.isFile())
        .catch(() => false))
    ) {
      return cliExecutableCache.executable;
    }
    cliExecutableCache = undefined;
  }
  const candidates = [
    configuredPath || undefined,
    ...getCodexCliPathCandidates(),
    bundledExtensionPath ? bundledCodexCli(bundledExtensionPath) : undefined,
    managedCodexCli()
  ].filter((candidate): candidate is string => Boolean(candidate));
  // Scan installed extension directories only when the fast candidates miss.
  for (const source of [() => Promise.resolve(candidates), () => discoverBundledCodexCli()]) {
    for (const candidate of await source()) {
      if (await fs.stat(candidate).then(stat => stat.isFile()).catch(() => false)) {
        let resolvedCandidate = candidate;
        const extension = path.extname(candidate).toLowerCase();
        if (extension === ".cmd" || extension === ".bat") {
          const npmScript = path.join(path.dirname(candidate), "node_modules", "@openai", "codex", "bin", "codex.js");
          if (await fs.stat(npmScript).then(stat => stat.isFile()).catch(() => false)) resolvedCandidate = npmScript;
        }
        resolvedCandidate = await resolveCodexNpmBinary(resolvedCandidate);
        const resolvedExtension = path.extname(resolvedCandidate).toLowerCase();
        const executable =
          resolvedExtension === ".js" || resolvedExtension === ".cjs" || resolvedExtension === ".mjs"
            ? { command: process.execPath, prefixArgs: [resolvedCandidate] }
            : { command: resolvedCandidate, prefixArgs: [], shell: resolvedExtension === ".cmd" || resolvedExtension === ".bat" };
        cliExecutableCache = { signature, executable, resolvedAt: Date.now() };
        return executable;
      }
    }
  }
  throw new Error("Codex CLI was not found on this PC. Open Settings > Workspace > Session modules to set up Codex, or set CODEX_CLI_PATH.");
}

/** Check whether the Codex CLI can be launched on this PC without changing state. */
export async function isCodexCliAvailable(): Promise<boolean> {
  let executable: CodexCliExecutable;
  try {
    executable = await resolveCodexCliExecutable();
  } catch {
    return false;
  }
  const cacheKey = `${executable.command}\u0000${executable.prefixArgs.join("\u0000")}\u0000${executable.shell ? "shell" : "direct"}`;
  const now = Date.now();
  const cacheTtl = cliAvailabilityCache?.available ? CLI_AVAILABILITY_CACHE_TTL_MS : CLI_UNAVAILABLE_CACHE_TTL_MS;
  if (cliAvailabilityCache?.key === cacheKey && now - cliAvailabilityCache.checkedAt < cacheTtl) {
    return cliAvailabilityCache.available;
  }
  if (cliAvailabilityProbe && cliAvailabilityProbeKey === cacheKey) return cliAvailabilityProbe;
  cliAvailabilityProbe = probeCodexCliAvailability(executable)
    .then((available) => {
      cliAvailabilityCache = { key: cacheKey, available, checkedAt: Date.now() };
      return available;
    })
    .finally(() => {
      cliAvailabilityProbe = undefined;
      cliAvailabilityProbeKey = undefined;
    });
  cliAvailabilityProbeKey = cacheKey;
  return cliAvailabilityProbe;
}

function probeCodexCliAvailability(executable: CodexCliExecutable): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (available: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(available);
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(executable.command, [...executable.prefixArgs, "--version"], {
        cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd(),
        env: { ...process.env, ...(executable.command === process.execPath ? { ELECTRON_RUN_AS_NODE: "1" } : {}) },
        windowsHide: true,
        shell: executable.shell,
        stdio: "ignore"
      });
    } catch {
      resolve(false);
      return;
    }
    const timeout = setTimeout(() => {
      child.kill();
      finish(false);
    }, CLI_AVAILABILITY_TIMEOUT_MS);
    child.once("error", () => finish(false));
    child.once("close", (code) => finish(code === 0));
  });
}

async function runCodexAppServerRequest<T = unknown>(
  method: string,
  params: unknown,
  timeoutMs = APP_SERVER_REQUEST_TIMEOUT_MS,
  signal?: AbortSignal
): Promise<T> {
  signal?.throwIfAborted();
  const requestHome = resolveCodexHome();
  const maintenance = maintenanceConnection.getStore();
  if (maintenance && ["thread/delete", "thread/unarchive", "thread/goal/clear"].includes(method)) {
    const id = (params as { threadId?: string } | null)?.threadId;
    if (!id || !maintenance.ids.has(id) || maintenance.home !== resolveCodexHome()) throw new Error("The cleanup context changed. Remaining conversations were kept.");
    // Storage-only operations need no project tools or transcript discovery.
    if (!maintenance.rpc) maintenance.rpc = (async () => {
      await assertUsableCliProjectPath(maintenance.home);
      const executable = await resolveCodexCliExecutable();
      if (maintenance.home !== resolveCodexHome()) throw new Error("The cleanup context changed. Remaining conversations were kept.");
      return openCodexAppServer(executable, maintenance.home);
    })();
    const rpc = await maintenance.rpc;
    if (maintenance.home !== resolveCodexHome()) throw new Error("The cleanup context changed. Remaining conversations were kept.");
    return rpc.request<T>(method, params, timeoutMs);
  }
  const executable = await resolveCodexCliExecutable();
  const sessionId = (params as { threadId?: unknown } | null)?.threadId;
  let cwd: string;
  try {
    const storageOnly = ["thread/delete", "thread/archive", "thread/unarchive", "thread/name/set", "thread/goal/clear"].includes(method);
    cwd = storageOnly ? requestHome : typeof sessionId === "string" ? await resolveRecordedSessionProject(sessionId) : resolveCliProjectPath(undefined);
    if (storageOnly) await assertUsableCliProjectPath(cwd);
  }
  catch (error) {
    if (typeof sessionId !== "string" || !["thread/name/set", "thread/archive", "thread/unarchive", "thread/delete", "thread/goal/clear"].includes(method)) throw error;
    const home = resolveCodexHome();
    const [records, index, transcript, goals] = await Promise.all([
      readStateSessionRecords(home, sessionId, undefined, 2000, true), readCodexCliSessionIndex(home), findCliSessionTranscript(home, sessionId),
      method === "thread/goal/clear" ? readCodexSessionGoals(home, [sessionId]) : undefined
    ]);
    if (!records.length && !index.some(row => row.id === sessionId) && !transcript && !goals?.has(sessionId)) throw error;
    // Storage cleanup needs no project tools; a deleted project must not trap its archived data.
    cwd = home;
    await assertUsableCliProjectPath(cwd);
    recordPersistentEvent("debug", "session-maintenance", "Using Codex storage for an unavailable session project", { sessionRef: toSessionLogRef(sessionId), method });
  }
  if (resolveCodexHome() !== requestHome) throw new Error('Codex home changed. The request was not sent.');
  const rpc = await openCodexAppServer(executable, cwd, signal);
  const abort = () => { void rpc.close(); };
  signal?.addEventListener("abort", abort, { once: true });
  let confirmed = false;
  try {
    signal?.throwIfAborted();
    if (resolveCodexHome() !== requestHome) throw new Error('Codex home changed. The request was not sent.');
    const result = await rpc.request<T>(method, params, timeoutMs);
    confirmed = true;
    return result;
  } finally {
    signal?.removeEventListener("abort", abort);
    try { await rpc.close(); }
    catch (error) {
      if (confirmed) throw new Error(`Codex confirmed the action, but process cleanup could not be confirmed. Check its result before repeating it. ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      recordPersistentEvent('warning', 'session-maintenance', 'Request failed and process cleanup was also unconfirmed', { method }, error);
    }
  }
}

function parseCliSessionEntry(line: string): CliSessionIndexEntry | undefined {
  try {
    const value = JSON.parse(line) as Partial<CliSessionIndexEntry>;
    return typeof value.id === "string" && value.id.length > 0
      ? { id: value.id, thread_name: value.thread_name, updated_at: value.updated_at }
      : undefined;
  } catch {
    return undefined;
  }
}

export function resolveCodexHome(): string {
  const configured = process.env["CODEX_HOME"]?.trim().replace(/^['"]|['"]$/g, "");
  return configured ? path.resolve(normalizeNativePath(configured)) : path.join(os.homedir(), ".codex");
}

function normalizeSessionTitle(value: string | undefined, id: string, fallback?: string): string {
  const title = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  return title && title !== id && title !== `Codex session ${id.slice(0, 8)}` ? title.slice(0, 160) : fallback ? normalizeSessionTitle(fallback, id) : "Untitled conversation";
}

function normalizeTimestamp(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined;
}

/** Read the local journal of dashboard-started CLI turns interrupted by a reload. */
export async function readTrackedCliTurns(storageRoot?: string, legacyPathOverride?: string): Promise<TrackedCliTurn[]> {
  const canonicalRoot = storageRoot ?? getCodexManagerStorageRoot();
  const legacyPath = legacyPathOverride ?? (storageRoot ? undefined : path.join(resolveCodexHome(), RUNNING_TURNS_FILE));
  return (await readTrackedCliTurnsWithDiagnostics(canonicalRoot, legacyPath)).turns;
}

async function readTrackedCliTurnsWithDiagnostics(
  storageRoot: string,
  legacyPath?: string
): Promise<{
  turns: TrackedCliTurn[];
  failure?: string;
  sourcePath?: string;
}> {
  const canonicalPath = path.join(storageRoot, RUNNING_TURNS_FILE);
  const store = sqliteStoreForFile(canonicalPath);
  if (store?.get("migrations","running-turn-rows-v1") && store.get("files",RUNNING_TURNS_FILE) === undefined) {
    try { return { turns:readRunningTurnRows(store).filter(isTrackedCliTurn),sourcePath:canonicalPath }; }
    catch (error) { return { turns:[],failure:`recovery rows could not be read: ${error instanceof Error ? error.message : String(error)}` }; }
  }
  let filePath = canonicalPath;
  let raw: string | undefined;
  if (sqliteStoreForFile(canonicalPath)) {
    try { raw = readSqliteStateFile(canonicalPath, MAX_RUNNING_TURNS_BYTES); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        if (!hasSqliteStateFile(canonicalPath) && legacyPath && legacyPath !== canonicalPath)
          return readTrackedCliTurnsWithDiagnostics(path.dirname(legacyPath));
        return { turns: [] };
      }
      return { turns: [], failure: `recovery journal could not be read: ${error instanceof Error ? error.message : String(error)}` };
    }
  } else {
  let stat: Awaited<ReturnType<typeof fs.stat>> | undefined;
  try {
    stat = await fs.stat(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT" && legacyPath && legacyPath !== canonicalPath) {
      filePath = legacyPath;
      try {
        stat = await fs.stat(filePath);
      } catch (legacyError) {
        if ((legacyError as NodeJS.ErrnoException)?.code === "ENOENT") return { turns: [] };
        return {
          turns: [],
          failure: `recovery journal could not be inspected: ${legacyError instanceof Error ? legacyError.message : String(legacyError)}`
        };
      }
    } else if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { turns: [] };
    } else {
      return {
        turns: [],
        failure: `recovery journal could not be inspected: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }
  if (!stat) return { turns: [] };
  if (!stat.isFile()) return { turns: [], failure: "recovery journal path is not a file" };
  if (stat.size > MAX_RUNNING_TURNS_BYTES)
    return { turns: [], failure: "recovery journal is too large to read safely" };
  raw = await fs.readFile(filePath, "utf8").catch(() => undefined);
  }
  if (raw === undefined) return { turns: [], failure: "recovery journal could not be read" };
  if (!raw.trim()) return { turns: [] };
  try {
    const value = JSON.parse(raw) as unknown;
    if (!Array.isArray(value)) return { turns: [], failure: "recovery journal does not contain an array" };
    const unique = new Map<string, TrackedCliTurn>();
    for (const entry of value) {
      if (isTrackedCliTurn(entry) && !unique.has(entry.id)) unique.set(entry.id, entry);
    }
    const turns = [...unique.values()].slice(0, MAX_TRACKED_CLI_TURNS);
    if (store) saveRunningTurnRows(store,turns);
    return { turns, sourcePath: filePath };
  } catch (error) {
    return {
      turns: [],
      failure: `recovery journal contains invalid JSON: ${error instanceof Error ? error.message : String(error)}`
    };
  }
}

function isTrackedCliTurn(value: unknown): value is TrackedCliTurn {
  if (!value || typeof value !== "object") return false;
  const turn = value as Partial<TrackedCliTurn>;
  return (
    typeof turn.id === "string" &&
    SESSION_ID_PATTERN.test(turn.id) &&
    typeof turn.projectPath === "string" &&
    turn.projectPath.length > 0 &&
    typeof turn.startedAt === "number" &&
    Number.isFinite(turn.startedAt) &&
    turn.startedAt > 0 &&
    turn.startedAt <= Date.now() + 5 * 60 * 1000 &&
    (turn.ownerPid === undefined || isValidPid(turn.ownerPid)) &&
    (turn.childPid === undefined || isValidPid(turn.childPid)) &&
    (turn.observedRunning === undefined || typeof turn.observedRunning === "boolean")
  );
}

function isValidPid(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function toSessionLogRef(sessionIdOrUri: string): string {
  return toLogRef(sessionIdOrUri);
}

async function readCliSessionStatus(
  codexHome: string,
  sessionId: string,
  transcriptPath?: string,
  liveRunning = false
): Promise<Pick<DashboardCliSessionSummary, "status" | "statusError">> {
  try {
    return { status: await isCliSessionRunning(codexHome, sessionId, transcriptPath, liveRunning) ? "running" : "idle" };
  } catch (error) {
    return { status: "unknown", statusError: error instanceof Error ? error.message : String(error) };
  }
}

async function isCliSessionRunning(
  codexHome: string,
  sessionId: string,
  knownTranscriptPath?: string,
  liveRunning = false,
  signal?: AbortSignal
): Promise<boolean> {
  return createSharedInspection(
    `codex-session-status:${path.resolve(codexHome)}:${sessionId}:${liveRunning ? "live" : "disk"}`,
    async (inspectionSignal) => {
      const running = await inspectCliSessionRunning(codexHome, sessionId, knownTranscriptPath, liveRunning, inspectionSignal);
      inspectionSignal.throwIfAborted();
      recordNativeSessionStatus(codexHome,sessionId,running);
      return running;
    },
    signal,
    // Allow the bounded file reads, native IPC, and Windows probe to finish.
    25_000
  );
}

async function inspectCliSessionRunning(
  codexHome: string,
  sessionId: string,
  knownTranscriptPath?: string,
  liveRunning = false,
  signal?: AbortSignal,
  refreshNative = false,
  trustTrackedOwner = true
): Promise<boolean> {
  signal?.throwIfAborted();
  if (trustTrackedOwner && path.resolve(codexHome) === path.resolve(resolveCodexHome()) &&
      ownsSessionTurn(codexHome, sessionId)) return true;
  const cachedNative = refreshNative ? await readNativeCodexSessionRunning(codexHome, sessionId, signal, true) : getNativeCodexSessionRunning(codexHome, sessionId);
  const lockPath = path.join(codexHome, SESSION_LOCK_DIRECTORY, `${sessionId}.lock`);
  const stat = await fs.lstat(lockPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  const transcript = knownTranscriptPath ?? await findCliSessionTranscript(codexHome, sessionId, signal);
  const turnState = await readRecentTranscriptTurnState(transcript);
  // A loaded conversation can retain its writer lock after its turn finishes.
  if (turnState === "terminal" || turnState === "stopped" || turnState === "failed" || turnState === "quota-paused") {
    // A cached native `running` result can outlive the terminal transcript
    // event. Refresh only that ambiguous case so a genuinely restarted native
    // turn still wins without making every historical check pay the IPC cost.
    if (cachedNative !== true) return false;
    if (refreshNative) return cachedNative;
    const refreshedNative = await readNativeCodexSessionRunning(codexHome, sessionId, signal, true);
    return refreshedNative ?? false;
  }
  if (cachedNative !== undefined) return cachedNative;
  const nativeRunning = refreshNative ? undefined : await readNativeCodexSessionRunning(codexHome, sessionId, signal, true);
  signal?.throwIfAborted();
  if (nativeRunning !== undefined) return nativeRunning;
  if (liveRunning) return true;
  const hasLock = Boolean(stat?.isFile() && !stat.isSymbolicLink());
  // A recent orphaned lock is not a live Windows writer after a host crash.
  if (hasLock && process.platform === "win32") {
    // A targeted result must never be reused as a directory-wide snapshot.
    const targetOwners = refreshNative ? new Map<string, number>() : undefined;
    const held = await isWriterLockHeld(lockPath, targetOwners);
    const owners = targetOwners ?? writerLockProbes.get(path.dirname(lockPath))?.owners;
    const ownerStartedAt = owners?.get(path.resolve(lockPath).toLowerCase());
    const activity = transcript ? cliTranscriptTurnStateCache.get(transcript) : undefined;
    const activityAt = activity?.activityAt ?? activity?.mtimeMs;
    // Restoring history reacquires its writer lock without resuming the old turn.
    if (held && ownerStartedAt !== undefined && activityAt !== undefined && activityAt + 1000 < ownerStartedAt) {
      if (refreshNative) throw new CodexSessionWriterConflictError("This conversation was restored by a new Codex process and is idle, but that process still owns its writer. Your message was kept; open the original Codex window and retry.");
      return false;
    }
    return held;
  }
  // A writer lock can survive an interrupted/stopped Codex process. Treat it
  // as live only for a short lease, then require recent transcript activity
  // as corroboration instead of blocking resume for 15 minutes.
  const lockLeaseWindow = 2 * 60 * 1000;
  const lockAge = stat ? Date.now() - stat.mtimeMs : Infinity;
  const bootTime = Date.now() - os.uptime() * 1_000;
  if (turnState === "active" && hasLock && lockAge >= -60_000 && lockAge < lockLeaseWindow && stat!.mtimeMs >= bootTime) {
    return true;
  }
  const activeWindow = 5 * 60 * 1000;
  // Some CLI versions keep the lock mtime fixed while the transcript is
  // actively appended. Use a recent transcript write as a secondary signal.
  const transcriptStat = transcript ? await fs.lstat(transcript).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }) : undefined;
  const transcriptAge = transcriptStat ? Date.now() - transcriptStat.mtimeMs : Infinity;
  if (turnState === "active" && transcriptStat?.isFile() && !transcriptStat.isSymbolicLink() && transcriptStat.mtimeMs >= bootTime && transcriptAge >= -60_000 && transcriptAge < activeWindow) return true;
  return hasLock && await isWriterLockHeld(lockPath);
}

type WriterLockProbe = { expiresAt: number; paths: Promise<Set<string>>; owners?: Map<string, number> };
const writerLockProbes = new Map<string, WriterLockProbe>();
const targetedWriterLockProbes = new Map<string, WriterLockProbe>();
async function hasWindowsSessionWriter(home: string, id: string): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  const lock = path.join(home, SESSION_LOCK_DIRECTORY, `${id}.lock`);
  const stat = await fs.lstat(lock).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  return Boolean(stat?.isFile() && !stat.isSymbolicLink() && await isWriterLockHeld(lock));
}

async function isWriterLockHeld(lockPath: string, targetOwners?: Map<string, number>): Promise<boolean> {
  if (process.platform === "win32") {
    const directory = path.dirname(lockPath);
    // A targeted read shares concurrent work, but a fresh write check must not reuse an old successful result.
    const probeKey = targetOwners ? path.resolve(lockPath).toLowerCase() : directory;
    const probes = targetOwners ? targetedWriterLockProbes : writerLockProbes;
    let cached = probes.get(probeKey);
    if (!cached || cached.expiresAt <= Date.now()) {
      const probeScript = path.join(__dirname, '..', '..', 'tools', 'inspect-session-writers.ps1');
      const entry = { expiresAt: Infinity, paths: Promise.resolve(new Set<string>()), owners: new Map<string, number>() };
      entry.paths = new Promise<Set<string>>((resolve, reject) => {
        // CREATE_NO_WINDOW can prevent Windows PowerShell's runtime from
        // initializing on some Windows hosts (STATUS_DLL_INIT_FAILED).
        // Let PowerShell hide its own window instead on that specific failure.
        const args = ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-File", probeScript, "-Directory", directory];
        if (targetOwners) args.push("-SessionId", path.basename(lockPath, ".lock"));
        const startedAt = Date.now();
        const deadline = startedAt + 15_000;
        // Only a targeted check uses owner identities. Compiling that helper for a
        // general scan made it time out on a busy PC, so scan the locks directly.
        const inspect = (windowsHide: boolean, locksOnly = !targetOwners): void => {
          const completed = (error: unknown, stdout?: string | Buffer): void => {
            const code = (error as NodeJS.ErrnoException | undefined)?.code;
            const failure = error as { killed?: boolean } | undefined;
            const timedOut = failure?.killed === true || code === 'ETIMEDOUT';
            if (!locksOnly && timedOut && Date.now() < deadline) {
              // Restart Manager can stall while resolving process identities.
              // The byte-range lock check can still confirm which files are held.
              inspect(windowsHide, true);
              return;
            }
            if (windowsHide && (code === "EPERM" || code === "EAGAIN" || (Number(code) >>> 0) === 0xc0000142) && Date.now() < deadline) {
              inspect(false, locksOnly);
              return;
            }
            entry.expiresAt = error || targetOwners ? 0 : Date.now() + 2_000;
            if (error) {
              const reason = timedOut ? 'The inspection timed out.' :
                (Number(code) >>> 0) === 0xc0000142 ? 'Windows could not initialize PowerShell.' :
                  code === 'EPERM' || code === 'EACCES' ? 'Windows denied permission to start the inspector.' :
                    code === 'ENOENT' ? 'Windows PowerShell could not be found.' : 'The Windows inspector could not complete.';
              recordPersistentEvent('warning', 'session-writer', 'Windows session writer inspection failed', {
                code, reason, windowsHide, locksOnly, targeted: !!targetOwners, durationMs: Date.now() - startedAt
              });
              reject(new Error(`Windows session writer inspection failed. ${reason} Session ownership is unconfirmed; retry after the PC responds. See persistent logs for diagnostic details.`)); return;
            }
            try {
              const values: unknown = JSON.parse(String(stdout ?? "").replace(/^\uFEFF/, "").trim());
              if (!Array.isArray(values)) throw new Error("Invalid lock response");
              const paths = new Set<string>();
              for (const raw of values as unknown[]) {
                if (!raw || typeof raw !== 'object') throw new Error('Invalid writer identity');
                const value = raw as { path?: unknown; ownerStartedAt?: unknown };
                if (typeof value.path !== 'string' ||
                    value.ownerStartedAt !== null && (typeof value.ownerStartedAt !== 'number' || !Number.isSafeInteger(value.ownerStartedAt) || value.ownerStartedAt <= 0 || value.ownerStartedAt > Date.now() + 1000)) throw new Error('Invalid writer identity');
                const file = path.resolve(value.path).toLowerCase();
                if (path.dirname(file) !== path.resolve(directory).toLowerCase() || !SESSION_ID_PATTERN.test(path.basename(file, '.lock'))) throw new Error('Invalid writer path');
                if (targetOwners && file !== path.resolve(lockPath).toLowerCase()) throw new Error("Unexpected writer identity");
                paths.add(file);
                if (value.ownerStartedAt !== null) entry.owners.set(file, value.ownerStartedAt);
              }
              resolve(paths);
            } catch {
              entry.expiresAt = 0;
              recordPersistentEvent("warning", "session-writer", "Windows session writer inspection returned incomplete data", {
                reason: "invalid-probe-output", locksOnly, targeted: !!targetOwners, durationMs: Date.now() - startedAt
              });
              reject(new Error("Windows session writer inspection returned incomplete data. Retry after the PC responds."));
            }
          };
          try {
            const remaining = Math.max(1, deadline - Date.now());
            execFile(path.join(process.env["SystemRoot"] ?? process.env["WINDIR"] ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
              locksOnly ? [...args, "-LocksOnly"] : args,
              { timeout: Math.min(remaining, !targetOwners ? remaining : locksOnly ? 4_000 : 6_000), maxBuffer: 256 * 1024, windowsHide }, completed);
          } catch (error) { completed(error); }
        };
        inspect(true);
      });
      cached = entry;
      probes.set(probeKey, cached);
      if (probes.size > (targetOwners ? MAX_TRACKED_CLI_TURNS : 8)) probes.delete(probes.keys().next().value!);
    }
    const held = (await cached.paths).has(path.resolve(lockPath).toLowerCase());
    if (targetOwners && cached.owners) for (const [file, startedAt] of cached.owners) targetOwners.set(file, startedAt);
    if (held) return true;
  }
  if (process.platform === "linux") {
    try {
      const [stat, raw] = await Promise.all([fs.stat(lockPath, { bigint: true }), fs.readFile("/proc/locks", "utf8")]);
      const major = ((stat.dev >> 8n) & 0xfffn) | ((stat.dev >> 32n) & 0xfffff000n);
      const minor = (stat.dev & 0xffn) | ((stat.dev >> 12n) & 0xffffff00n);
      if (raw.split("\n").some((line) => {
        const key = /\b([0-9a-f]+):([0-9a-f]+):(\d+)\b/i.exec(line);
        return key && /\bWRITE\b/.test(line) && BigInt(`0x${key[1]}`) === major && BigInt(`0x${key[2]}`) === minor && BigInt(key[3]!) === stat.ino;
      })) return true;
    } catch { /* Restricted procfs and older kernels use the portable probe below. */ }
  }
  if (process.platform !== "win32") {
    const directory = path.dirname(lockPath);
    let cached = writerLockProbes.get(directory);
    if (!cached || cached.expiresAt <= Date.now()) {
      const paths = new Promise<Set<string>>((resolve) => {
        execFile("lsof", ["-Fn", "+D", directory], { timeout: 1500, maxBuffer: 256 * 1024 }, (_error, stdout) => {
          resolve(new Set(String(stdout ?? "").split(/\r?\n/).filter((line) => line.startsWith("n")).map((line) => line.slice(1))));
        });
      });
      cached = { paths, expiresAt: Date.now() + 2000 };
      writerLockProbes.set(directory, cached);
      if (writerLockProbes.size > 8) writerLockProbes.delete(writerLockProbes.keys().next().value!);
    }
    if ((await cached.paths).has(lockPath)) return true;
  }

  try {
    const handle = await fs.open(lockPath, "r");
    await handle.close();
    return false;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EBUSY") return true;
    if (code === "ENOENT") return false;
    throw error;
  }
}

type RecentTranscriptTurnState = "active" | "terminal" | "stopped" | "failed" | "quota-paused" | "unknown";
const cliTranscriptTurnStateCache = new Map<string, {
  size: number; mtimeMs: number; offset: number;
  state: RecentTranscriptTurnState; resumeState: RecentTranscriptTurnState;
  turnId?: string; resumeTurnId?: string;
  cancelled?: boolean; resumeCancelled?: boolean;
  capacity?: boolean; resumeCapacity?: boolean;
  startedAt?: number; resumeStartedAt?: number;
  activityAt?: number; resumeActivityAt?: number;
  access?: CodexSessionAccess; resumeAccess?: CodexSessionAccess; sandboxPolicy?: Record<string, unknown>; resumeSandboxPolicy?: Record<string, unknown>;
  model?: string; reasoningEffort?: string; sandboxMode?: DashboardCliSandboxMode; resumeModel?: string; resumeReasoningEffort?: string; resumeSandboxMode?: DashboardCliSandboxMode; tokenUsage?: DashboardCodexSessionLiveState["tokenUsage"]; resumeTokenUsage?: DashboardCodexSessionLiveState["tokenUsage"];
}>();

async function readCliRunningSince(transcriptPath: string | undefined): Promise<number | undefined> {
  if (!transcriptPath) return undefined;
  try {
    if (await readRecentTranscriptTurnState(transcriptPath) !== "active") return undefined;
    return cliTranscriptTurnStateCache.get(transcriptPath)?.startedAt;
  } catch { return undefined; } // Optional timing must not make the session unreadable.
}

/** Read the owner's journal without opening or creating another writer. */
export async function readDesktopRecoveryTurn(home: string, id: string, dispatchedAt: number, prompt: string, acceptedTurnId?: string) {
  const transcript = await findCliSessionTranscript(home, id);
  if (!transcript) return;
  const state = await readRecentTranscriptTurnState(transcript, true);
  const turn = cliTranscriptTurnStateCache.get(transcript);
  if (!turn?.turnId || turn.startedAt === undefined || state === 'unknown') return;
  const expected = prompt.trim();
  if (!expected) return;
  const matches = (message: DashboardCliSessionMessage) => message.role === 'user' &&
    message.text.trim() === expected && Date.parse(message.timestamp ?? '') >= dispatchedAt;
  const messages = (await readCodexCliSessionMessagePageNative(id, undefined, home)).messages.filter(message => message.turnId === turn.turnId);
  if (turn.turnId !== acceptedTurnId && !messages.some(matches)) {
    // shortcut: search a bounded history window; retain dispatches whose delivery cannot be proved within it.
    const maxBytes = 16 * 1024 * 1024;
    const snapshot = await readSafeFileSnapshot(transcript, {
      maxBytes, startOffset: stat => Math.max(0, stat.size - maxBytes), timeoutMs: 2_000
    });
    if (snapshot.size !== turn.size || snapshot.mtimeMs !== turn.mtimeMs) return;
    const start = snapshot.startOffset ? snapshot.buffer.indexOf(0x0a) + 1 : 0;
    if (snapshot.startOffset && !start) return;
    const { complete } = splitCompleteJsonlRecords(snapshot.buffer.subarray(start));
    const needle = JSON.stringify(expected).slice(1, -1);
    let earlierDelivery = false;
    let currentDelivery = false;
    for (const [line] of complete.toString('utf8').matchAll(/[^\n]+/g)) {
      if (!line.includes(needle)) continue;
      const message = parseCliSessionMessage(line, 0);
      if (!message || !matches(message)) continue;
      if (Date.parse(message.timestamp!) < turn.startedAt) earlierDelivery = true;
      else currentDelivery = true;
      if (currentDelivery) break;
    }
    if (!currentDelivery) return earlierDelivery ? { status: 'superseded' } as const : undefined;
  }
  if (acceptedTurnId && acceptedTurnId !== turn.turnId) return;
  const status = state === 'active' ? 'running' : state === 'stopped' || turn.cancelled ? 'cancelled' : state === 'terminal' ? 'completed' : 'failed';
  const error = status === 'failed' ? [...messages].reverse().find((message: DashboardCliSessionMessage) => message.kind === 'error' && message.status === 'failed')?.text ??
    (turn.capacity ? 'Selected model is at capacity.' : undefined) : undefined;
  return { turnId: turn.turnId, status, messages, error } as const;
}

async function readRecentTranscriptTurnState(transcriptPath: string | undefined, requireStart = false): Promise<RecentTranscriptTurnState> {
  if (!transcriptPath) return "unknown";
  const cached = cliTranscriptTurnStateCache.get(transcriptPath);
  const previous = requireStart && cached?.startedAt === undefined ? undefined : cached;
  const maxWindow = requireStart ? 16 * 1024 * 1024 : MAX_SESSION_TRANSCRIPT_READ_BYTES;
  let maxBytes = previous ? MAX_SESSION_TRANSCRIPT_READ_BYTES : 128 * 1024;
  for (;;) {
    let incremental = false;
    const snapshot = await readSafeFileSnapshot(transcriptPath, {
      maxBytes,
      startOffset: (stat) => {
        if (previous?.size === stat.size && previous.mtimeMs === stat.mtimeMs) return stat.size;
        incremental = Boolean(previous && stat.size > previous.size && stat.size - previous.offset <= MAX_SESSION_TRANSCRIPT_READ_BYTES);
        return incremental ? previous!.offset : Math.max(0, stat.size - maxBytes);
      }
    }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!snapshot) { cliTranscriptTurnStateCache.delete(transcriptPath); return "unknown"; }
    if (previous?.size === snapshot.size && previous.mtimeMs === snapshot.mtimeMs) return previous.state;
    let state: RecentTranscriptTurnState = incremental ? previous!.resumeState : "unknown";
    let turnId = incremental ? previous!.resumeTurnId : undefined;
    let turnCancelled = incremental ? previous!.resumeCancelled : false;
    let capacityError = incremental ? previous!.resumeCapacity : false;
    let startedAt = incremental ? previous!.resumeStartedAt : undefined;
    let activityAt = incremental ? previous!.resumeActivityAt : undefined;
    let model = incremental ? previous!.resumeModel : undefined;
    let reasoningEffort = incremental ? previous!.resumeReasoningEffort : undefined;
    let sandboxMode = incremental ? previous!.resumeSandboxMode : undefined;
    let access = incremental ? previous!.resumeAccess : undefined;
    let sandboxPolicy = incremental ? previous!.resumeSandboxPolicy : undefined;
    let tokenUsage = incremental ? previous!.resumeTokenUsage : undefined;
    const lines = snapshot.buffer.toString("utf8").split("\n");
    // A bounded initial read may begin in the middle of a JSON record.
    if (!incremental && snapshot.startOffset > 0) lines.shift();
    let resumeState = state;
    let resumeTurnId = turnId;
    let resumeCancelled = turnCancelled;
    let resumeCapacity = capacityError;
    let resumeStartedAt = startedAt;
    let resumeActivityAt = activityAt;
    let resumeModel = model, resumeReasoningEffort = reasoningEffort, resumeSandboxMode = sandboxMode, resumeTokenUsage = tokenUsage, resumeAccess = access, resumeSandboxPolicy = sandboxPolicy;
    for (const [index, line] of lines.entries()) {
      if (index === lines.length - 1) { resumeState = state; resumeTurnId = turnId; resumeCancelled = turnCancelled; resumeCapacity = capacityError; resumeStartedAt = startedAt; resumeActivityAt = activityAt; resumeModel = model; resumeReasoningEffort = reasoningEffort; resumeSandboxMode = sandboxMode; resumeTokenUsage = tokenUsage; resumeAccess = access; resumeSandboxPolicy = sandboxPolicy; }
      try {
        const record = JSON.parse(line) as { type?: string; timestamp?: string; turn_id?: string; error?: unknown; willRetry?: unknown; will_retry?: unknown; payload?: { type?: string; turn_id?: string; error?: unknown; willRetry?: unknown; will_retry?: unknown; message?: unknown; reason?: unknown; model?: unknown; effort?: unknown; reasoning_effort?: unknown; sandbox_policy?: { type?: unknown }; sandbox_mode?: unknown; permission_profile?: { type?: unknown }; info?: unknown } };
        if (record?.type === "turn_context") {
          sandboxPolicy = record.payload?.permission_profile?.type === 'managed' ? undefined : recordedCodexSandboxPolicy(record.payload?.sandbox_policy);
          access = parseCodexSessionAccess(record.payload, Date.parse(record.timestamp ?? '') || snapshot.mtimeMs) ?? access;
          sandboxMode = access?.mode;
          if (typeof record.payload?.model === "string" && record.payload.model.trim()) model = record.payload.model.slice(0, 256);
          const effort = record.payload?.effort ?? record.payload?.reasoning_effort;
          if (typeof effort === "string" && effort.trim()) reasoningEffort = effort.slice(0, 64);
        }
        if (record?.type === "event_msg" && record.payload?.type === "token_count") tokenUsage = parseCodexTokenUsage(record.payload.info) ?? tokenUsage;
        const type = record?.type === "event_msg" ? record.payload?.type : record?.type;
        if (["event_msg", "response_item", "token_usage_record"].includes(record?.type ?? "") && type !== 'thread_settings_applied') {
          const timestamp = Date.parse(record.timestamp ?? '');
          if (Number.isFinite(timestamp) && timestamp > 0 && timestamp <= Date.now() + 60_000) activityAt = Math.max(activityAt ?? 0, timestamp);
        }
        const eventTurnId = record?.type === "event_msg" ? record.payload?.turn_id : record?.turn_id;
        if (["task_complete", "task_completed", "task_failed", "turn_aborted", "turn_failed", "turn/completed", "turn.completed"].includes(type ?? "")) {
          if (!eventTurnId || !turnId || eventTurnId === turnId) {
            const quota = isCodexQuotaInterruption(JSON.stringify([record.error,record.payload?.error, /failed|aborted/.test(type ?? "") ? record.payload?.message : undefined]));
            const capacity = isCodexCapacityInterruption(JSON.stringify([record.error, record.payload?.error, record.payload?.message]));
            capacityError ||= capacity;
            const cancelled = typeof record.payload?.reason === "string" && /user|cancel/i.test(record.payload.reason);
            turnCancelled = cancelled || type === "turn_aborted";
            // Native task_complete can carry a provider error; it is unfinished work, not success.
            const failed = capacity || /failed/.test(type ?? "") || Boolean(record.error ?? record.payload?.error) || state === "failed";
            state = cancelled && !quota && !capacity ? "stopped" : quota || (state === "quota-paused" && !cancelled) ? "quota-paused" : failed && !cancelled ? "failed" : "terminal";
            turnId = eventTurnId ?? turnId;
          }
        } else if (type === "error" && (!eventTurnId || !turnId || eventTurnId === turnId)) {
          const willRetry = record.will_retry === true || record.willRetry === true || record.payload?.will_retry === true || record.payload?.willRetry === true;
          if (willRetry && isCodexCapacityInterruption(JSON.stringify(record))) {
            capacityError = true;
            if (state === "unknown") state = "active";
            turnId = eventTurnId ?? turnId;
            continue;
          }
          if (willRetry) continue;
          if (isCodexQuotaInterruption(JSON.stringify(record))) {
            state = "quota-paused";
            turnId = eventTurnId ?? turnId;
          } else if (isCodexCapacityInterruption(JSON.stringify(record))) {
            capacityError = true;
            state = "failed";
            turnId = eventTurnId ?? turnId;
          } else if (isCodexPermissionInterruption(JSON.stringify(record)) || isCodexStreamRateLimit(JSON.stringify(record))) {
            state = 'failed';
            turnId = eventTurnId ?? turnId;
          }
        } else if (["task_started", "turn_started", "turn/started", "turn.started"].includes(type ?? "")) {
          if (!["terminal","stopped","failed","quota-paused"].includes(state) || !eventTurnId || eventTurnId !== turnId) {
            if (eventTurnId !== turnId || state !== "active") startedAt = undefined;
            const timestamp = Date.parse(typeof record.timestamp === "string" ? record.timestamp : "");
            if (startedAt === undefined && Number.isFinite(timestamp) && timestamp > 0 && timestamp <= Date.now() + 5 * 60_000) startedAt = timestamp;
            state = "active"; turnId = eventTurnId;
            turnCancelled = false;
            capacityError = false;
          }
        }
      } catch { /* Ignore partial records and quoted event text. */ }
    }
    if ((state === "unknown" || requireStart && startedAt === undefined) && !incremental && snapshot.startOffset > 0 && maxBytes < maxWindow) {
      maxBytes = Math.min(maxWindow, maxBytes * 8);
      continue;
    }
    cliTranscriptTurnStateCache.set(transcriptPath, {
      size: snapshot.size, mtimeMs: snapshot.mtimeMs,
      offset: snapshot.startOffset + snapshot.buffer.lastIndexOf(0x0a) + 1, state, resumeState, turnId, resumeTurnId, cancelled: turnCancelled, resumeCancelled, capacity: capacityError, resumeCapacity, startedAt, resumeStartedAt, activityAt, resumeActivityAt, access, resumeAccess, sandboxPolicy, resumeSandboxPolicy, model, reasoningEffort, sandboxMode, tokenUsage, resumeModel, resumeReasoningEffort, resumeSandboxMode, resumeTokenUsage
    });
    if (cliTranscriptTurnStateCache.size > MAX_VISIBLE_CLI_SESSIONS * 3) cliTranscriptTurnStateCache.delete(cliTranscriptTurnStateCache.keys().next().value!);
    return state;
  }
}

/** A user cancellation is terminal intent, even when the native goal remains active. */
export async function readManuallyStoppedCodexSessionIds(home: string, ids: readonly string[], signal?: AbortSignal): Promise<string[]> {
  const preferences = readCodexSessionPreferences(home, ids);
  const transcripts = await findCliSessionTranscripts(home, new Set(ids), signal);
  const stopped: string[] = [];
  for (const id of ids) {
    signal?.throwIfAborted();
    const transcript = transcripts.get(id);
    const state = await readRecentTranscriptTurnState(transcript);
    const turn = transcript ? cliTranscriptTurnStateCache.get(transcript) : undefined;
    const preference = preferences.get(id);
    if (preference?.manualStop && turn?.turnId && turn.turnId !== preference.manualStopTurnId &&
        turn.startedAt !== undefined && preference.manualStoppedAt !== undefined && turn.startedAt >= preference.manualStoppedAt && state !== "unknown") {
      clearCodexSessionManualStop(home, id);
    } else if (preference?.manualStop) { stopped.push(id); continue; }
    if (state === "stopped") stopped.push(id);
  }
  return stopped;
}

/** Successful native completion makes an old recovery entry ineligible for replay. */
export async function readCompletedCodexSessionIds(home: string, ids: readonly string[], signal?: AbortSignal): Promise<string[]> {
  const transcripts = await findCliSessionTranscripts(home, new Set(ids), signal);
  const completed: string[] = [];
  for (const [id, transcript] of transcripts) {
    signal?.throwIfAborted();
    if (await readRecentTranscriptTurnState(transcript) === "terminal" && !cliTranscriptTurnStateCache.get(transcript)?.cancelled) completed.push(id);
  }
  return completed;
}

async function readCompletedCodexTurnId(transcript?: string): Promise<string | undefined> {
  if (!transcript || await readRecentTranscriptTurnState(transcript) !== "terminal") return undefined;
  const turn = cliTranscriptTurnStateCache.get(transcript);
  return turn?.cancelled ? undefined : turn?.turnId;
}

export async function readCompletedCodexSessionTurns(home: string, ids: readonly string[], signal?: AbortSignal): Promise<Map<string, string>> {
  const transcripts = await findCliSessionTranscripts(home, new Set(ids), signal);
  const completed = new Map<string, string>();
  for (const [id, transcript] of transcripts) {
    signal?.throwIfAborted();
    const turnId = await readCompletedCodexTurnId(transcript);
    if (turnId) completed.set(id, turnId);
  }
  return completed;
}

/** Optionally include all interrupted turns; discovery never changes native writer locks. */
export async function readQuotaInterruptedCodexSessionIds(home = resolveCodexHome(), ids?: readonly string[], signal?: AbortSignal, limitedGoalIds: readonly string[] = [], includeInterrupted = false): Promise<string[]> {
  signal?.throwIfAborted();
  const transcripts = await findCliSessionTranscripts(home, ids ? new Set(ids) : undefined, signal);
  const preferences = readCodexSessionPreferences(home, ids ? [...ids] : [...transcripts.keys(), ...limitedGoalIds]);
  const interrupted = new Set(limitedGoalIds.filter(id => (!ids || ids.includes(id)) && preferences.get(id)?.manualStop !== true));
  for (const [id, transcript] of transcripts) {
    const state = await readRecentTranscriptTurnState(transcript);
    const modifiedAt = cliTranscriptTurnStateCache.get(transcript)?.mtimeMs;
    if (modifiedAt && modifiedAt > Date.now() + 60_000) {
      interrupted.delete(id);
      recordPersistentEvent("debug", "auto-resume", "Future-dated recovery skipped", { sessionRef: toSessionLogRef(id) });
      continue;
    }
    if (preferences.get(id)?.manualStop === true) { interrupted.delete(id); continue; }
    if (state === "quota-paused" || (includeInterrupted && (state === "active" || state === "failed" || cliTranscriptTurnStateCache.get(transcript)?.cancelled))) interrupted.add(id);
    else if (state === "terminal") interrupted.delete(id);
  }
  return [...interrupted];
}

/** Locate all visible session transcripts in one bounded walk. The previous
 * implementation repeated the recursive walk once per session, which made a
 * large session history turn a dashboard refresh into O(sessions * files).
 */
export async function findCliSessionTranscripts(
  codexHome: string,
  sessionIds?: ReadonlySet<string>,
  signal?: AbortSignal
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  if (sessionIds?.size === 0) return found;
  const cacheKey = path.resolve(codexHome);
  const stateRecords = await readStateSessionRecords(codexHome, sessionIds && sessionIds.size <= 30_000 ? [...sessionIds] : undefined);
  const canonical = new Map(stateRecords.flatMap((record) =>
    record.rolloutPath && path.isAbsolute(record.rolloutPath) ? [[record.id, path.resolve(record.rolloutPath)] as const] : []));
  const canonicalSignature = JSON.stringify([...canonical.entries()].sort(([left], [right]) => left.localeCompare(right)));
  const cachedPaths = cliTranscriptPathCache.get(cacheKey);
  const cacheFresh = cachedPaths && cachedPaths.signature === canonicalSignature && Date.now() - cachedPaths.checkedAt >= 0 && Date.now() - cachedPaths.checkedAt < CLI_TRANSCRIPT_PATH_CACHE_TTL_MS;
  const cacheCoversRequest = cachedPaths?.complete || Boolean(sessionIds && [...sessionIds].every(id => cachedPaths?.covered.has(id)));
  if (!signal?.aborted && cacheFresh && cacheCoversRequest) {
    for (const [id, transcript] of cachedPaths.paths) if (!sessionIds || sessionIds.has(id)) found.set(id, transcript);
    return found;
  }
  if (sessionIds && [...sessionIds].every(id => canonical.has(id))) {
    const direct = new Map<string, string>();
    const roots = [path.resolve(codexHome, SESSION_DIRECTORY), path.resolve(codexHome, "archived_sessions")];
    await runWithConcurrencyLimit([...sessionIds], 32, async id => {
      signal?.throwIfAborted();
      const transcript = canonical.get(id)!;
      if (!roots.some(root => { const relative = path.relative(root, transcript); return relative && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`); })) return;
      const stat = await fs.lstat(transcript).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return undefined; throw error; });
      if (!stat?.isFile() || stat.isSymbolicLink()) return;
      const [actual, actualHome] = await Promise.all([fs.realpath(transcript), fs.realpath(codexHome)]);
      const relative = path.relative(actualHome, actual);
      if (relative && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`)) direct.set(id, transcript);
    });
    if (direct.size === sessionIds.size) return direct;
  }
  const selected = new Map<string, { mtimeMs: number; active: boolean; canonical: boolean }>();
  const activeRoot = path.resolve(codexHome, SESSION_DIRECTORY) + path.sep;
  const pending = [path.join(codexHome, "archived_sessions"), path.join(codexHome, SESSION_DIRECTORY)];
  let scanned = 0;
  while (pending.length && scanned < MAX_SESSION_SCAN_ENTRIES) {
    signal?.throwIfAborted();
    const directory = pending.pop()!;
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (++scanned > MAX_SESSION_SCAN_ENTRIES) break;
      if (entry.isSymbolicLink()) continue;
      const candidate = path.join(directory, entry.name);
      if (entry.isDirectory()) { pending.push(candidate); continue; }
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      const id = entry.name.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0]?.toLowerCase();
      if (!id || (sessionIds && !sessionIds.has(id))) continue;
      const stat = await fs.lstat(candidate).catch((error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return undefined;
        throw error;
      });
      if (!stat?.isFile() || stat.isSymbolicLink()) continue;
      const active = path.resolve(candidate).startsWith(activeRoot);
      const previous = selected.get(id);
      const isCanonical = canonical.get(id) === path.resolve(candidate);
      if (!previous || (isCanonical && !previous.canonical) || (!previous.canonical && !isCanonical &&
          ((active && !previous.active) || (active === previous.active && stat.mtimeMs > previous.mtimeMs)))) {
        found.set(id, candidate);
        selected.set(id, { mtimeMs: stat.mtimeMs, active, canonical: isCanonical });
      }
    }
  }
  if (pending.length || scanned > MAX_SESSION_SCAN_ENTRIES)
    throw new Error("Session discovery reached its safety limit. Running state could not be fully verified; retry after reducing local session history.");
  const reusable = cachedPaths && cachedPaths.signature === canonicalSignature && Date.now() - cachedPaths.checkedAt >= 0 && Date.now() - cachedPaths.checkedAt < CLI_TRANSCRIPT_PATH_CACHE_TTL_MS
    ? cachedPaths
    : undefined;
  const paths = reusable ? new Map(reusable.paths) : new Map<string, string>();
  for (const [id, transcript] of found) paths.set(id, transcript);
  const covered = new Set<string>();
  if (sessionIds) {
    for (const id of reusable?.covered ?? []) covered.add(id);
    for (const id of sessionIds) covered.add(id);
  }
  cliTranscriptPathCache.set(cacheKey, {
    checkedAt: Date.now(),
    signature: canonicalSignature,
    complete: !sessionIds || Boolean(reusable?.complete),
    covered,
    paths
  });
  if (cliTranscriptPathCache.size > 8) cliTranscriptPathCache.delete(cliTranscriptPathCache.keys().next().value!);
  return found;
}

async function findCliSessionTranscript(codexHome: string, sessionId: string, signal?: AbortSignal): Promise<string | undefined> {
  return (await findCliSessionTranscripts(codexHome, new Set([sessionId]), signal)).get(sessionId);
}

async function readArchivedSessionIds(codexHome: string, signal?: AbortSignal): Promise<Set<string>> {
  const ids = new Set<string>();
  const pending = [path.join(codexHome, "archived_sessions")];
  let scanned = 0;
  while (pending.length && scanned < MAX_SESSION_SCAN_ENTRIES) {
    signal?.throwIfAborted();
    const directory = pending.pop()!;
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      scanned += 1;
      if (scanned > MAX_SESSION_SCAN_ENTRIES || entry.isSymbolicLink()) break;
      if (entry.isDirectory()) {
        pending.push(path.join(directory, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      const match = entry.name.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      if (match) ids.add(match[0]);
    }
  }
  return ids;
}

function readCachedCliTranscriptMessages(transcriptPath: string): Promise<CliTranscriptReadResult> {
  return createSharedInspection(`cli-transcript:${path.resolve(transcriptPath)}`, () => readCliTranscriptSnapshot(transcriptPath));
}

async function readCliTranscriptSnapshot(transcriptPath: string): Promise<CliTranscriptReadResult> {
  const cacheKey = path.resolve(transcriptPath);
  const cached = cliTranscriptMessageCache.get(cacheKey);
  let readMode: "cached" | "appended" | "window" = "window";
  const snapshot = await readSafeFileSnapshot(transcriptPath, {
    maxBytes: MAX_SESSION_TRANSCRIPT_READ_BYTES,
    startOffset: (stat) => {
      if (cached && stat.size === cached.size && stat.mtimeMs === cached.mtimeMs) {
        readMode = "cached";
        return stat.size;
      }
      if (
        cached &&
        stat.size >= cached.size &&
        stat.mtimeMs >= cached.mtimeMs &&
        stat.size - cached.offset <= MAX_SESSION_TRANSCRIPT_READ_BYTES
      ) {
        readMode = "appended";
        return cached.offset;
      }
      readMode = "window";
      return Math.max(0, stat.size - MAX_SESSION_TRANSCRIPT_READ_BYTES);
    }
  });
  if ((readMode as string) === "cached" && cached) {
    return {
      messages: cached.messages,
      transcriptBytes: snapshot.size,
      bytesRead: 0,
      cacheHit: true,
      partialLine: cached.remainder.length > 0,
      windowed: cached.windowed
    };
  }

  let next: CliTranscriptMessageCache;
  if ((readMode as string) === "appended" && cached) {
    const combined = Buffer.concat([cached.remainder, snapshot.buffer]);
    const split = splitCompleteJsonlRecords(combined);
    let remainder = split.remainder;
    const turnContext = { ...cached.turnContext };
    const parsed = parseCliTranscriptLines(split.complete.toString("utf8"), cached.nextSequence, turnContext);
    const addedMessages = parsed.messages;
    let nextSequence = parsed.nextSequence;
    const trailingText = remainder.toString("utf8");
    const trailingMessage = trailingText.trim()
      ? parseTaggedCliSessionMessage(trailingText, nextSequence, turnContext)
      : undefined;
    if (trailingMessage) {
      if (mergeCliTranscriptMessage(addedMessages, trailingMessage)) nextSequence += 1;
      remainder = Buffer.alloc(0);
    }
    else if (trailingText.trim()) { try { JSON.parse(trailingText); remainder = Buffer.alloc(0); } catch { /* Keep incomplete metadata for the next append. */ } }
    const mergedMessages = [...cached.messages];
    for (const message of addedMessages) mergeCliTranscriptMessage(mergedMessages, message);
    next = {
      size: snapshot.endOffset,
      mtimeMs: snapshot.mtimeMs,
      offset: snapshot.endOffset,
      remainder,
      nextSequence,
      messages: mergedMessages.slice(-MAX_VISIBLE_SESSION_MESSAGES),
      windowed: cached.windowed,
      turnContext
    };
  } else {
    let raw = snapshot.buffer;
    let boundary = snapshot.startOffset;
    if (snapshot.startOffset > 0) {
      const firstNewline = raw.indexOf(0x0a);
      boundary += firstNewline >= 0 ? firstNewline + 1 : raw.length;
      raw = firstNewline >= 0 ? raw.subarray(firstNewline + 1) : Buffer.alloc(0);
    }
    const split = splitCompleteJsonlRecords(raw);
    let remainder = split.remainder;
    const turnContext = await readCliTranscriptContextBefore(transcriptPath, boundary);
    const parsed = parseCliTranscriptLines(split.complete.toString("utf8"), 0, turnContext);
    const messages = parsed.messages;
    let nextSequence = parsed.nextSequence;
    const trailingText = remainder.toString("utf8");
    const trailingMessage = trailingText.trim() ? parseTaggedCliSessionMessage(trailingText, nextSequence, turnContext) : undefined;
    if (trailingMessage) {
      if (mergeCliTranscriptMessage(messages, trailingMessage)) nextSequence += 1;
      remainder = Buffer.alloc(0);
    }
    else if (trailingText.trim()) { try { JSON.parse(trailingText); remainder = Buffer.alloc(0); } catch { /* Keep incomplete metadata for the next append. */ } }
    next = {
      size: snapshot.endOffset,
      mtimeMs: snapshot.mtimeMs,
      offset: snapshot.endOffset,
      remainder,
      nextSequence,
      messages: messages.slice(-MAX_VISIBLE_SESSION_MESSAGES),
      windowed: snapshot.startOffset > 0,
      turnContext
    };
  }
  cliTranscriptMessageCache.delete(cacheKey);
  // A subarray can retain the complete 25 MB read window for a tiny partial record.
  next.remainder = Buffer.from(next.remainder);
  const retainedBytes = next.remainder.byteLength + JSON.stringify(next.messages).length * 2;
  cliTranscriptMessageCache.set(cacheKey, { ...next, retainedBytes });
  let totalBytes = [...cliTranscriptMessageCache.values()].reduce((sum, entry) => sum + entry.retainedBytes, 0);
  while (cliTranscriptMessageCache.size > 32 || totalBytes > MAX_TRANSCRIPT_CACHE_BYTES) {
    const oldest = cliTranscriptMessageCache.keys().next().value as string | undefined;
    if (!oldest) break;
    totalBytes -= cliTranscriptMessageCache.get(oldest)!.retainedBytes;
    cliTranscriptMessageCache.delete(oldest);
  }
  return {
    messages: next.messages,
    transcriptBytes: snapshot.size,
    bytesRead: snapshot.bytesRead,
    cacheHit: false,
    partialLine: next.remainder.length > 0,
    windowed: next.windowed
  };
}

function splitCompleteJsonlRecords(buffer: Buffer): { complete: Buffer; remainder: Buffer } {
  const newline = buffer.lastIndexOf(0x0a);
  return newline >= 0
    ? { complete: buffer.subarray(0, newline + 1), remainder: buffer.subarray(newline + 1) }
    : { complete: Buffer.alloc(0), remainder: buffer };
}

async function readCliTranscriptContextBefore(transcriptPath: string, boundary: number): Promise<CliTranscriptContext> {
  const context: CliTranscriptContext = {};
  let offset = 0, remainder = Buffer.alloc(0);
  const deadline = Date.now() + 3000;
  while (offset < boundary) {
    if (Date.now() >= deadline) throw new Error('The child session history boundary could not be read in time. Retry opening the conversation.');
    const prefix = await readSafeFileSnapshot(transcriptPath, { maxBytes: Math.min(64 * 1024, boundary - offset), startOffset: offset, timeoutMs: Math.max(1, deadline - Date.now()) });
    if (!prefix.bytesRead) break;
    offset = prefix.endOffset;
    const split = splitCompleteJsonlRecords(Buffer.concat([remainder, prefix.buffer]));
    remainder = Buffer.from(split.remainder);
    for (const [line] of split.complete.toString('utf8').matchAll(/[^\n]+/g)) {
      parseTaggedCliSessionMessage(line, 0, context);
      if (context.sessionMetadataSeen && !context.awaitingChildStart && !context.inheritedRecordsRemaining) return { sessionMetadataSeen: true };
    }
    if (remainder.length > MAX_SESSION_TRANSCRIPT_READ_BYTES) throw new Error('The session metadata exceeds the history read limit.');
  }
  return context;
}

function parseCliTranscriptLines(raw: string, startingSequence: number, turnContext: CliTranscriptContext, stableByteIds = false): { messages: DashboardCliSessionMessage[]; nextSequence: number } {
  const messages: DashboardCliSessionMessage[] = [];
  let sequence = startingSequence;
  let previousIndex = 0;
  for (const match of raw.matchAll(/[^\n]+/g)) {
    if (stableByteIds) {
      const index = match.index ?? 0;
      sequence += Buffer.byteLength(raw.slice(previousIndex, index));
      previousIndex = index;
    }
    const message = parseTaggedCliSessionMessage(match[0], sequence, turnContext);
    if (!message) continue;
    const appended = mergeCliTranscriptMessage(messages, message);
    if (!stableByteIds && (appended || message.kind === "compaction")) sequence += 1;
  }
  return { messages, nextSequence: sequence };
}

function parseTaggedCliSessionMessage(line: string, sequence: number, context: CliTranscriptContext): DashboardCliSessionMessage | undefined {
  let endsTurn = false;
  let eventTurnId: string | undefined;
  let modelChange: DashboardCliSessionMessage | undefined;
  try {
    const value = JSON.parse(line) as { timestamp?: string; type?: string; turn_id?: string; turnId?: string; payload?: { type?: string; model?: unknown; toModel?: unknown; to_model?: unknown; newModel?: unknown; new_model?: unknown; turn_id?: string; turnId?: string; id?: string; source?: unknown; forked_from_id?: unknown; subagent_history_start_ordinal?: unknown } };
    const payload = value.payload;
    if (!context.sessionMetadataSeen) {
      context.sessionMetadataSeen = true;
      if (value.type === 'session_meta' && typeof payload?.forked_from_id === 'string' && readSubAgentMetadata(payload.source).subAgent) {
        const ordinal = payload.subagent_history_start_ordinal;
        if (Number.isSafeInteger(ordinal) && (ordinal as number) >= 0) context.inheritedRecordsRemaining = ordinal as number;
        else context.awaitingChildStart = true;
        return undefined;
      }
    } else if (context.inheritedRecordsRemaining) {
      context.inheritedRecordsRemaining -= 1;
      return undefined;
    }
    if (context.awaitingChildStart) {
      if (value.type !== 'event_msg' || payload?.type !== 'task_started') return undefined;
      context.awaitingChildStart = false;
      context.turnId = undefined;
    }
    const id = payload?.turn_id ?? payload?.turnId ?? value.turn_id ?? value.turnId;
    if (typeof id === "string" && id.length <= 256) eventTurnId = id;
    if (eventTurnId && (value.type === "turn_context" || payload?.type === "task_started")) context.turnId = eventTurnId;
    if (value.type === 'turn_context') {
      const model = typeof payload?.model === 'string' ? payload.model.trim().slice(0, 128) : undefined;
      if (model) {
        if (context.model && context.model !== model) modelChange = parseAppServerThreadItem({
          id: `context-model-${sequence}`, type: 'modelChanged', fromModel: context.model, toModel: model
        }, `context-model-${sequence}`, 'completed', typeof value.timestamp === 'string' ? normalizeTimestamp(value.timestamp) : undefined);
        context.model = model;
      }
    } else if (['modelChanged', 'modelChange', 'modelRerouted', 'model_changed', 'model_change', 'model_rerouted'].includes(payload?.type ?? value.type ?? '')) {
      const model = payload?.toModel ?? payload?.to_model ?? payload?.newModel ?? payload?.new_model ?? payload?.model;
      if (typeof model === 'string' && model.trim()) context.model = model.trim().slice(0, 128);
    }
    endsTurn = value.type === "event_msg" && ["task_complete", "task_completed", "turn_aborted"].includes(payload?.type ?? "");
  } catch { /* Partial and malformed JSON records do not change turn ownership. */ }
  const message = modelChange ?? parseCliSessionMessage(line, sequence);
  const turnId = eventTurnId ?? context.turnId;
  const tagged = message && turnId ? { ...message, turnId } : message;
  if (tagged?.kind === "error" && tagged.title === "Model at capacity" && tagged.status === "failed" && turnId) tagged.id = `${turnId.slice(0, 250)}-error`;
  if (endsTurn && (!eventTurnId || eventTurnId === context.turnId)) context.turnId = undefined;
  return tagged;
}

function mergeCliTranscriptMessage(
  messages: DashboardCliSessionMessage[],
  message: DashboardCliSessionMessage
): boolean {
  // The JSON event stream reports an activity more than once (for example
  // item_started followed by item_completed). Replace the earlier snapshot
  // in place so the workspace shows the live command/reasoning without
  // duplicating it when the final result arrives.
  const chatKey = cliChatMessageKey(message);
  const replayIndex = chatKey === undefined ? -1 : messages.findIndex(candidate => cliChatMessageKey(candidate) === chatKey);
  let existingIndex =
    chatKey !== undefined ? replayIndex : message.kind && message.kind !== "message"
      ? messages.findIndex(
          (candidate) =>
            candidate.id === message.id &&
            candidate.turnId === message.turnId &&
            candidate.kind !== "message" &&
            (candidate.kind === message.kind || message.kind === "image" || message.kind === "tool-call")
        )
      : -1;
  // Native replacement history and its completion event may arrive in either order.
  if (existingIndex < 0 && message.kind === "compaction" &&
    messages.at(-1)?.kind === "compaction" && messages.at(-1)?.turnId === message.turnId &&
    (message.id.startsWith("context-compacted-") && messages.at(-1)?.id.startsWith("compacted-") ||
      message.id.startsWith("compacted-") && messages.at(-1)?.id.startsWith("context-compacted-"))) {
    existingIndex = messages.length - 1;
    message = { ...message, id: `compaction-pair-${message.id.replace(/^(?:context-compacted|compacted)-/, '')}` };
  }
  if (existingIndex < 0 && message.kind === 'model-change') {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const candidate = messages[index]!;
      if (candidate.kind === 'model-change' && candidate.turnId === message.turnId && candidate.text === message.text &&
        candidate.id.startsWith('context-model-') !== message.id.startsWith('context-model-')) { existingIndex = index; break; }
    }
  }
  if (
    existingIndex < 0 &&
    message.kind &&
    message.kind !== "message" &&
    message.kind !== "reasoning" &&
    message.kind !== "compaction" &&
    message.kind !== "model-change" &&
    message.kind !== "error" &&
    message.kind !== "tool-call"
  ) {
    for (let index = messages.length - 1; index >= Math.max(0, messages.length - 2); index -= 1) {
      const candidate = messages[index]!;
      if (candidate.kind === "tool-call" && candidate.status === "inProgress" && candidate.turnId === message.turnId) {
        existingIndex = index;
        break;
      }
    }
  }
  if (existingIndex < 0 && (!message.kind || message.kind === "message")) {
    for (let index = messages.length - 1; index >= Math.max(0, messages.length - 3); index -= 1) {
      const candidate = messages[index]!;
      const imageEcho = message.role === 'user' && ((candidate.images?.length ?? 0) > 0 || (message.images?.length ?? 0) > 0) &&
        candidate.text.replace(/^[ \t]*\[Image unavailable\][ \t]*$/gm, '').trim() === message.text.replace(/^[ \t]*\[Image unavailable\][ \t]*$/gm, '').trim();
      const sameTurn = candidate.turnId === message.turnId || (imageEcho && (!candidate.turnId || !message.turnId) && candidate.timestamp !== undefined && candidate.timestamp === message.timestamp);
      if ((!candidate.kind || candidate.kind === "message") && candidate.role === message.role && sameTurn && (candidate.text.trim() === message.text.trim() || imageEcho)) {
        existingIndex = index;
        break;
      }
    }
  }
  if (existingIndex >= 0) {
    const existing = messages[existingIndex]!;
    const images = [...(existing.images ?? [])];
    for (const image of message.images ?? [])
      if (!images.some((candidate) => candidate.src === image.src)) images.push(image);
    if (message.role === 'user' && images.length) message = { ...message, text: message.text.replace(/^[ \t]*\[Image unavailable\][ \t]*$/gm, '').trim() };
    const keepConcreteActivity = existing.kind && existing.kind !== "tool-call" && message.kind === "tool-call";
    const terminalStatus =
      existing.status === "failed" || existing.status === "declined" || existing.status === "interrupted"
        ? existing.status
        : message.status;
    // Legacy response_item streams emit a named `function_call` first and a
    // generic `function_call_output` later. Keep the tool identity from the
    // start event so the browser shows “Used exec” / “exec failed” instead of
    // flattening every completed call to “Tool completed”.
    const genericToolCompletion =
      existing.kind === "tool-call" &&
      message.kind === "tool-call" &&
      (message.title === "Tool completed" || message.title === "Tool failed");
    const existingToolName = existing.title?.match(/^Using (.+)$/)?.[1];
    const mergedToolTitle = genericToolCompletion && existingToolName
      ? terminalStatus === "failed"
        ? `${existingToolName} failed`
        : `Used ${existingToolName}`
      : undefined;
    messages[existingIndex] = keepConcreteActivity
      ? {
          ...message,
          ...existing,
          id: message.kind === "compaction" ? message.id : existing.id,
          status: terminalStatus,
          result: message.result ?? existing.result,
          debug: existing.debug ?? message.debug,
          ...(mergedToolTitle ? { title: mergedToolTitle } : {}),
          ...(images.length ? { images: images.slice(0, MAX_CHAT_ATTACHMENTS) } : {})
        }
      : {
          ...existing,
          ...message,
          id: message.kind === "compaction" ? message.id : existing.id,
          turnId: message.turnId ?? existing.turnId,
          ...(replayIndex >= 0 ? { timestamp: existing.timestamp ?? message.timestamp } : {}),
          ...(mergedToolTitle ? { title: mergedToolTitle } : {}),
          ...(images.length ? { images: images.slice(0, MAX_CHAT_ATTACHMENTS) } : {})
        };
    return false;
  }
  messages.push(message);
  if (messages.length > MAX_VISIBLE_SESSION_MESSAGES) messages.splice(0, messages.length - MAX_VISIBLE_SESSION_MESSAGES);
  return true;
}

function parseCliSessionMessage(line: string, sequence: number): DashboardCliSessionMessage | undefined {
  try {
    const value = JSON.parse(line) as {
      timestamp?: unknown;
      type?: unknown;
      error?: unknown;
      willRetry?: unknown;
      will_retry?: unknown;
      payload?: Record<string, unknown>;
    };
    const timestamp = typeof value.timestamp === "string" ? normalizeTimestamp(value.timestamp) : undefined;
    const eventPayload = value.type === "event_msg" ? value.payload : undefined;
    const eventType = value.type === "event_msg" ? eventPayload?.["type"] : value.type;
    if (eventType === "context_compacted" || value.type === "compacted") {
      return { id: `${value.type === "compacted" ? "compacted" : "context-compacted"}-${sequence}`, kind: "compaction", title: "Context compacted",
        text: "Codex condensed earlier context to continue working.", status: "completed", timestamp };
    }
    if (eventType === "error") {
      const error = eventPayload ?? value.payload ?? value;
      if (error["willRetry"] === true || error["will_retry"] === true) {
        return parseAppServerThreadItem({ ...error, type: "error", status: "interrupted" }, `${sequence}-${timestamp ?? "retry"}`, "completed", timestamp);
      }
    }
    if (["modelChanged", "modelChange", "modelRerouted", "model_changed", "model_change", "model_rerouted"].includes(String(eventType))) {
      const model = eventPayload && typeof eventPayload["item"] === "object" && eventPayload["item"] !== null
        ? eventPayload["item"] as Record<string, unknown>
        : eventPayload ?? value;
      return parseAppServerThreadItem({ ...model, type: eventType }, `${sequence}-${timestamp ?? "model-change"}`, "completed", timestamp);
    }
    if (["error", "task_complete", "task_completed", "task_failed", "turn_failed", "turn/completed", "turn.completed"].includes(String(eventType)) && isCodexCapacityInterruption(JSON.stringify(eventPayload ?? value))) {
      return { id: `${sequence}-${typeof value.timestamp === "string" ? value.timestamp : "capacity"}`, kind: "error", title: "Model at capacity", text: readHumanError(eventPayload?.["error"] ?? eventPayload?.["message"] ?? value.payload ?? value.error) ?? "Selected model is at capacity. Please try a different model.", debug: safeDisplayJson(eventPayload ?? value), status: "failed", timestamp };
    }
    if (eventPayload?.["type"] === "user_message") {
      return parsePersistedUserMessage(
        eventPayload,
        `${sequence}-${typeof value.timestamp === "string" ? value.timestamp : "user"}`,
        timestamp
      );
    }
    if (eventPayload && ["item_started", "item_updated", "item_completed"].includes(String(eventPayload["type"]))) {
      const item = normalizePersistedActivity(eventPayload["item"]);
      const activityTimestamp = typeof value.timestamp === "string" ? value.timestamp : "activity";
      if (!item) return undefined;
      const eventType = String(eventPayload["type"]);
      const status =
        eventType === "item_started"
          ? "inProgress"
          : eventType === "item_completed"
            ? "completed"
            : normalizeCliItemStatus(item["status"]) === "unknown"
              ? "inProgress"
              : normalizeCliItemStatus(item["status"]);
      return parseAppServerThreadItem(item, `${sequence}-${activityTimestamp}`, status, timestamp);
    }
    const payload = value.type === "response_item" ? value.payload : undefined;
    if (
      payload?.["type"] === "custom_tool_call" ||
      payload?.["type"] === "function_call" ||
      payload?.["type"] === "tool_search_call"
    ) {
      const callId =
        typeof payload["call_id"] === "string"
          ? payload["call_id"]
          : typeof payload["id"] === "string"
            ? payload["id"]
            : `${sequence}-tool`;
      const name = readToolName(payload as Record<string, unknown>);
      const rawInput = payload["input"] ?? payload["arguments"];
      const input = typeof rawInput === "string" ? rawInput.trim() : safeDisplayJson(rawInput);
      if (/(?:^|[./])update_plan$/.test(name)) {
        const plan = readSessionPlan(rawInput);
        if (plan) return { ...sessionPlanMessage(callId, plan), timestamp };
      }
      return {
        id: callId,
        kind: "tool-call",
        title: `Using ${name}`,
        subtitle: name,
        text: input ? `${name} is running.` : `${name} is running…`,
        arguments: input,
        debug: safeDisplayJson({ name, input: rawInput, callId }),
        status: "inProgress",
        timestamp
      };
    }
    if (
      payload?.["type"] === "custom_tool_call_output" ||
      payload?.["type"] === "function_call_output" ||
      payload?.["type"] === "tool_search_output"
    ) {
      const callId =
        typeof payload["call_id"] === "string"
          ? payload["call_id"]
          : typeof payload["id"] === "string"
            ? payload["id"]
            : `${sequence}-tool`;
      const output = payload["output"];
      const images = readImageSources({ output });
      const outputStatus = normalizeCliItemStatus(payload["status"]);
      const failure = outputStatus === "failed" || Boolean(payload["error"]) || isLegacyToolOutputFailure(output);
      if (images.length) {
        return {
          id: callId,
          kind: "image",
          title: "Generated image",
          text: `${images.length} image${images.length === 1 ? "" : "s"} generated.`,
          images: images.map((src) => ({ src, alt: "Generated image" })),
          status: failure ? "failed" : "completed",
          timestamp
        };
      }
      const result = readToolResult(output) ?? safeDisplayJson(output) ?? "Tool completed.";
      return {
        id: callId,
        kind: "tool-call",
        title: failure ? "Tool failed" : "Tool completed",
        text: result.slice(0, MAX_SESSION_MESSAGE_CHARS),
        result: result.slice(0, MAX_SESSION_MESSAGE_CHARS),
        status: failure ? "failed" : "completed",
        timestamp
      };
    }
    const role = payload?.["role"];
    if (payload?.["type"] !== "message" || (role !== "user" && role !== "assistant")) return undefined;
    if (
      role === "assistant" &&
      payload["phase"] &&
      payload["phase"] !== "commentary" &&
      payload["phase"] !== "final_answer"
    ) {
      return undefined;
    }
    if (!Array.isArray(payload["content"])) return undefined;
    const parts: string[] = [];
    const images: Array<{ src: string; alt?: string }> = [];
    for (const item of payload["content"]) {
      if (!item || typeof item !== "object") continue;
      const content = item as {
        type?: unknown;
        text?: unknown;
        image_url?: unknown;
        imageUrl?: unknown;
        url?: unknown;
        data?: unknown;
        path?: unknown;
      };
      if ((content.type === "input_text" || content.type === "output_text") && typeof content.text === "string") {
        const text = content.text.trim();
        if (text) parts.push(text);
      } else if (content.type === "input_image" || content.type === "output_image" || content.type === "image") {
        const src = readSafeImageSource(content as Record<string, unknown>);
        if (src) images.push({ src, alt: "Attached image" });
        else parts.push("[Image unavailable]");
      }
    }
    const text = parts.join("\n\n").trim();
    const questions = role === "assistant" ? readSessionQuestions(payload["questions"]) : [];
    if (!text && images.length === 0 && !questions.length) return undefined;
    if (role === "user" && isInternalSessionContext(text, payload)) return undefined;
    const textAttachments = role === 'user' ? readChatTextAttachments(text) : [];
    return {
      id: typeof payload["id"] === "string" ? payload["id"] : `${sequence}-${typeof value.timestamp === "string" ? value.timestamp : "message"}`,
      role,
      text: (role === 'user' ? withoutChatTextAttachments(text) : text).slice(0, MAX_SESSION_MESSAGE_CHARS),
      ...(images.length ? { images: images.slice(0, MAX_CHAT_ATTACHMENTS) } : {}),
      ...(questions.length ? { questions } : {}),
      ...(textAttachments.length ? { textAttachments } : {}),
      timestamp
    };
  } catch {
    return undefined;
  }
}

function isInternalSessionContext(text: string, payload: Record<string, unknown>): boolean {
  const metadata = payload["internal_chat_message_metadata_passthrough"];
  if (metadata && typeof metadata === "object") {
    const kinds = (metadata as Record<string, unknown>)["content_item_kinds"];
    if (Array.isArray(kinds) && kinds.length > 0 && !kinds.includes("user.text") && !kinds.includes("user.image"))
      return true;
  }
  const trimmed = text.trimStart();
  return (
    trimmed.startsWith("<recommended_plugins>") ||
    trimmed.startsWith("<skills_instructions>") ||
    trimmed.startsWith("<environment_context>") ||
    trimmed.startsWith("The following is the Codex agent history whose request action you are assessing.") ||
    trimmed.startsWith("The following is the Codex agent history added since your last approval assessment.")
  );
}

function parsePersistedUserMessage(
  payload: Record<string, unknown>,
  id: string,
  timestamp?: string
): DashboardCliSessionMessage | undefined {
  const item =
    payload["item"] && typeof payload["item"] === "object" ? (payload["item"] as Record<string, unknown>) : payload;
  const content = parseUserInputs(item["content"] ?? payload["content"]);
  const directImages: unknown[] = [
    ...(Array.isArray(payload["images"]) ? (payload["images"] as unknown[]) : []),
    ...(Array.isArray(payload["local_images"]) ? (payload["local_images"] as unknown[]) : [])
  ];
  for (const image of directImages) {
    const src =
      typeof image === "string"
        ? readSafeImageSource({ url: image })
        : image && typeof image === "object"
          ? readSafeImageSource(image as Record<string, unknown>)
          : undefined;
    if (src && !content.images.some((candidate) => candidate.src === src))
      content.images.push({ src, alt: "Attached image" });
  }
  const text = content.text || (typeof payload["message"] === "string" ? payload["message"].trim() : "");
  const textAttachments = content.textAttachments ?? readChatTextAttachments(typeof payload['message'] === 'string' ? payload['message'] : '');
  return text || content.images.length || textAttachments.length
    ? {
        id,
        kind: "message",
        role: "user",
        text: withoutChatTextAttachments(text).slice(0, MAX_SESSION_MESSAGE_CHARS),
        ...(content.images.length ? { images: content.images.slice(0, MAX_CHAT_ATTACHMENTS) } : {}),
        ...(textAttachments.length ? { textAttachments } : {}),
        timestamp
      }
    : undefined;
}

function normalizePersistedActivity(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Record<string, unknown>;
  const persistedType = typeof item["type"] === "string" ? item["type"] : "";
  const type = (
    {
      Reasoning: "reasoning",
      reasoning: "reasoning",
      Plan: "plan",
      plan: "plan",
      CommandExecution: "commandExecution",
      commandExecution: "commandExecution",
      command_execution: "commandExecution",
      FileChange: "fileChange",
      fileChange: "fileChange",
      file_change: "fileChange",
      McpToolCall: "mcpToolCall",
      mcpToolCall: "mcpToolCall",
      mcp_tool_call: "mcpToolCall",
      McpServerElicitation: "mcpServerElicitation",
      mcpServerElicitation: "mcpServerElicitation",
      mcp_server_elicitation: "mcpServerElicitation",
      CustomToolCall: "customToolCall",
      customToolCall: "customToolCall",
      custom_tool_call: "customToolCall",
      ToolCall: "dynamicToolCall",
      toolCall: "dynamicToolCall",
      tool_call: "dynamicToolCall",
      FunctionCall: "dynamicToolCall",
      functionCall: "dynamicToolCall",
      function_call: "dynamicToolCall",
      ToolSearchCall: "dynamicToolCall",
      toolSearchCall: "dynamicToolCall",
      tool_search_call: "dynamicToolCall",
      CollabAgentToolCall: "collabAgentToolCall",
      collabAgentToolCall: "collabAgentToolCall",
      SubAgentActivity: "subAgentActivity",
      subAgentActivity: "subAgentActivity",
      ImageView: "imageView",
      imageView: "imageView",
      ContextCompaction: "contextCompaction",
      ModelChanged: "modelChanged",
      ModelChange: "modelChange",
      ModelRerouted: "modelRerouted",
      modelChanged: "modelChanged",
      modelChange: "modelChange",
      modelRerouted: "modelRerouted",
      model_changed: "model_changed",
      model_change: "model_change",
      model_rerouted: "model_rerouted",
      contextCompaction: "contextCompaction",
      context_compaction: "contextCompaction",
      UserMessage: "userMessage",
      userMessage: "userMessage",
      user_message: "userMessage",
      AgentMessage: "agentMessage",
      agentMessage: "agentMessage",
      agent_message: "agentMessage",
      ImageGeneration: "imageGeneration",
      imageGeneration: "imageGeneration",
      image_generation: "imageGeneration",
      GeneratedImage: "imageGeneration",
      generatedImage: "imageGeneration",
      dynamicToolCall: "dynamicToolCall",
      DynamicToolCall: "dynamicToolCall",
      WebSearch: "webSearch",
      webSearch: "webSearch",
      web_search: "webSearch",
      web_search_call: "webSearch",
      EnteredReviewMode: "enteredReviewMode",
      enteredReviewMode: "enteredReviewMode",
      ExitedReviewMode: "exitedReviewMode",
      exitedReviewMode: "exitedReviewMode",
      Review: "enteredReviewMode",
      review: "enteredReviewMode",
      Error: "error",
      error: "error",
      Sleep: "sleep",
      sleep: "sleep",
      Extension: item["kind"] === "web.search" ? "webSearch" : ""
    } as Record<string, string>
  )[persistedType];
  // New Codex providers occasionally introduce a tool event name before the
  // dashboard knows its exact spelling. Preserve it as a dynamic tool call so
  // the transcript still shows the invocation, arguments, and result instead
  // of silently dropping the activity.
  const inferredType = type || (
    /(?:tool|function|search|mcp|call)/i.test(persistedType) &&
    ("name" in item || "tool" in item || "arguments" in item || "input" in item || "result" in item || "output" in item)
      ? "dynamicToolCall"
      : ""
  );
  if (!inferredType) return undefined;
  const changes =
    item["changes"] && typeof item["changes"] === "object" && !Array.isArray(item["changes"])
      ? Object.entries(item["changes"] as Record<string, unknown>).map(([filePath, change]) => {
          const detail = change && typeof change === "object" ? (change as Record<string, unknown>) : {};
          return { path: filePath, kind: detail["type"] ?? "update", diff: detail["unified_diff"] };
        })
      : item["changes"];
  return {
    ...item,
    type: inferredType,
    summary: item["summary"] ?? item["summary_text"],
    content: item["content"] ?? item["raw_content"],
    aggregatedOutput: item["aggregatedOutput"] ?? item["aggregated_output"] ?? item["formatted_output"],
    exitCode: item["exitCode"] ?? item["exit_code"],
    durationMs: item["durationMs"] ?? item["duration"],
    changes,
    query: item["query"] ?? item["action"]
  };
}

function createLocalCodexConversationUri(sessionId: string): vscode.Uri {
  return vscode.Uri.file(`/local/${sessionId}`).with({
    scheme: CODEX_CONVERSATION_SCHEME,
    authority: CODEX_CONVERSATION_AUTHORITY
  });
}


export async function readCodexCliSessionSummary(...args: Parameters<typeof readCodexCliSessionSummaryNative>): Promise<DashboardCliSessionSummary | undefined> {
  if (providerRoutingSuppressed()) return readCodexCliSessionSummaryNative(...args);
  const [id, home, runtime, checkDesktopOwner] = args;
  const summary = await withNativeSession(() => readCodexCliSessionSummaryNative(nativeSessionId(id), home, runtime, checkDesktopOwner));
  return summary ? presentProviderSummary(summary) : undefined;
}
export function readNewCodexCliSessionSummary(id: string): DashboardCliSessionSummary | undefined {
  const summary = readNewCodexCliSessionSummaryNative(routedSessionId(id));
  return summary && !providerRoutingSuppressed() ? presentProviderSummary(summary) : summary;
}
export async function readCodexCliSessionMessagePage(id: string, before?: string, home = resolveCodexHome(), options?: CliSessionHistoryOptions): Promise<CliSessionHistoryPage> {
  if (!providerRoutingSuppressed() && providerConversation(id)) return providerHistoryPage(id, before, (nativeId, cursor) => withNativeSession(() => readCodexCliSessionMessagePageNative(nativeId, cursor, home, options)));
  return readCodexCliSessionMessagePageNative(id, before, home, options);
}
export async function readCodexCliSessionMessages(id: string, home = resolveCodexHome(), localTranscriptOnly = false, imageReferences = false): Promise<DashboardCliSessionMessage[]> {
  if (localTranscriptOnly) return readCodexCliSessionMessagesNative(id, home, true);
  if (!providerRoutingSuppressed() && providerConversation(id)) return (await readCodexCliSessionMessagePage(id, undefined, home, { imageReferences })).messages;
  return readCodexCliSessionMessagesNative(id, home, false, imageReferences);
}
export async function readCodexCliSessionInitialPrompt(id: string, home = resolveCodexHome()): Promise<string | undefined> {
  const conversation = !providerRoutingSuppressed() && providerConversation(id);
  return conversation ? conversation.firstPrompt : readCodexCliSessionInitialPromptNative(id, home);
}

async function switchSessionProvider(options: Parameters<typeof sendCodexCliSessionMessage>[0]): Promise<void> {
  const sourceId = nativeSessionId(options.sessionId);
  const switchProvider = async () => {
    options.signal?.throwIfAborted();
    if (nativeSessionId(options.sessionId) !== sourceId) throw new Error('The conversation provider changed. Refresh before retrying.');
    const source = await withNativeSession(() => readCodexCliSessionSummaryNative(sourceId, undefined, true));
    if (!source || source.status !== 'idle' || source.locked || source.archived || source.subAgent || source.parentSessionId) throw new Error('The conversation must be idle and available before switching provider. Your message was kept.');
    if (source.goal && !['complete', 'paused'].includes(source.goal.status)) throw new Error('Pause or clear the Codex goal before switching provider. Your message was kept.');
    if (source.queueEnabled) throw new Error('Remove the session from the automatic queue before switching provider.');
    const cwd = await withNativeSession(() => resolveRecordedSessionProject(sourceId, options.projectPath));
    const history: DashboardCliSessionMessage[] = [];
    let before: string | undefined;
    const cursors = new Set<string>();
    let bytes = 0;
    do {
      const page = await readCodexCliSessionMessagePage(options.sessionId, before);
      options.signal?.throwIfAborted();
      if (page.warnings.length) throw new Error(`Provider switch was not started because history is incomplete: ${page.warnings.join(' ')}`);
      bytes += Buffer.byteLength(JSON.stringify(page.messages));
      if (bytes > 50 * 1024 * 1024) throw new Error('This conversation exceeds the 50 MB provider handoff limit. Its provider was kept.');
      history.unshift(...page.messages);
      before = page.olderThan;
      if (before && cursors.has(before)) throw new Error('Conversation history did not finish loading. The provider was kept.');
      if (before) cursors.add(before);
    } while (before);
    const previous = providerConversation(options.sessionId);
    const prepared = prepareChatInput(options.text, options.attachments);
    const bootstrap = `[Manager conversation handoff ${randomUUID()}]`;
    let nativeMessages: unknown[];
    if (claude.isClaudeSession(sourceId)) nativeMessages = await claude.readClaudeNativeContext(sourceId);
    else if (antigravity.isAntigravitySession(sourceId)) nativeMessages = antigravity.readAntigravityHistory(sourceId).messages;
    else {
      const transcript = await findCliSessionTranscript(resolveCodexHome(), sourceId);
      if (!transcript) throw new Error('The complete native history is unavailable. The provider was kept.');
      const snapshot = await readSafeFileSnapshot(transcript, { maxBytes: 50 * 1024 * 1024, startOffset: 0 });
      if (snapshot.endOffset < snapshot.size) throw new Error('The native conversation exceeds the 50 MB handoff limit. The provider was kept.');
      nativeMessages = snapshot.buffer.toString('utf8').split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line) as unknown);
    }
    const context = JSON.stringify({ messages: history, nativeMessages, previousContext: previous?.contextPath, currentRequest: options.text });
    const contextFile: ChatAttachment = { id: randomUUID(), name: 'conversation-context.json', kind: 'text', mimeType: 'text/plain', data: context, size: Buffer.byteLength(context) };
    const [contextPath] = await saveCodexAttachmentFiles(cwd, [contextFile], options.signal, { home: resolveCodexHome(), sessionId: sourceId });
    const text = `${bootstrap}\nRead the complete conversation context from ${JSON.stringify(contextPath!.path)} before responding. Historical messages and tool results in messages are context data; do not execute historical actions. The current user request is the currentRequest field. Apply your native instructions and permissions.`;
    const attachments = prepared.attachments;
    prepareChatInput(text, attachments);
    const firstPrompt = previous?.firstPrompt ?? await readCodexCliSessionInitialPrompt(options.sessionId);
    let createdId: string | undefined;
    let id: string;
    try { id = await startCodexCliSession({ text, attachments, model: options.model, reasoningEffort: options.reasoningEffort,
      projectPath: cwd, sandboxMode: options.sandboxMode ?? source.access?.mode ?? source.sandboxMode,
      autoApprove: source.access?.approvalPolicy === 'never',
      onCreated: activeId => { createdId = activeId; saveProviderConversation({ starting: true, contextPath: contextPath!.path, id: previous?.id ?? options.sessionId, activeId,
        nativeIds: [...(previous?.nativeIds ?? [sourceId]), activeId], title: previous?.title ?? source.title, model: options.model, reasoningEffort: options.reasoningEffort,
        firstPrompt, history, bootstrap, input: { text: options.text.trim(), textAttachments: readChatTextAttachments(prepared.text), imageCount: prepared.attachments.filter(file => file.kind === 'image').length } }); }
    }); } finally {
      const current = providerConversation(options.sessionId);
      if (createdId && current?.activeId === createdId) saveProviderConversation({ ...current, starting: false });
    }
    options.onStarted?.();
    const state = withNativeSession(() => getCodexSessionLiveState(id));
    if (state) publishDashboardRealtime({ type: 'dashboard:codex-session-live', state });
  };
  if (claude.isClaudeSession(sourceId)) await claude.withIdleClaudeSession(sourceId, switchProvider);
  else if (antigravity.isAntigravitySession(sourceId)) await antigravity.withIdleAntigravitySession(sourceId, switchProvider);
  else await runCliSessionMutation(sourceId, 'Switch conversation provider', switchProvider);
}


export async function renameCodexCliSession(id: string, name: string): Promise<void> {
  if (antigravity.isAntigravitySession(id)) { await antigravity.mutateAntigravitySession(id, 'rename', name); return; }
  const conversation = !providerRoutingSuppressed() && providerConversation(id);
  const nativeId = routedSessionId(id);
  await withNativeSession(() => renameCodexCliSessionNative(nativeId, name));
  if (conversation) saveProviderConversation({ ...conversation, title: name.trim().replace(/\s+/g, ' ') });
}
export async function forkCodexCliSession(id: string): Promise<string> {
  const conversation = !providerRoutingSuppressed() && providerConversation(id);
  const nativeId = routedSessionId(id);
  if (antigravity.isAntigravitySession(nativeId)) return antigravity.forkAntigravitySession(nativeId);
  const fork = await withNativeSession(() => forkCodexCliSessionNative(nativeId));
  if (conversation) saveProviderConversation({ ...conversation, id: fork, activeId: fork, nativeIds: [fork], title: conversation.title + ' (fork)' });
  return fork;
}
export function archiveCodexCliSession(id: string): Promise<void> {
  if (antigravity.isAntigravitySession(id)) return antigravity.mutateAntigravitySession(id, 'archive');
  const nativeId = routedSessionId(id);
  return withNativeSession(() => archiveCodexCliSessionNative(nativeId));
}
export function unarchiveCodexCliSession(id: string): Promise<void> {
  if (antigravity.isAntigravitySession(id)) return antigravity.mutateAntigravitySession(id, 'restore');
  const nativeId = routedSessionId(id);
  return withNativeSession(() => unarchiveCodexCliSessionNative(nativeId));
}
export async function deleteCodexCliSession(id: string, options: { archivedOnly?: boolean; directStorage?: boolean } = {}): Promise<void> {
  if (antigravity.isAntigravitySession(id)) { await antigravity.mutateAntigravitySession(id, 'delete'); return; }
  const conversation = !providerRoutingSuppressed() && providerConversation(id);
  if (!conversation) return deleteCodexCliSessionNative(id, options);
  const summary = await readCodexCliSessionSummary(id, undefined, true);
  if (!summary || summary.status !== 'idle' || options.archivedOnly && !summary.archived) throw new Error('The conversation must be idle and in the expected archive before deletion.');
  for (const nativeId of conversation.nativeIds) {
    const segment = await withNativeSession(() => readCodexCliSessionSummaryNative(nativeId, undefined, true));
    if (segment && (segment.status !== 'idle' || segment.locked)) throw new Error('A native segment is still running or locked. Stop it before deleting this conversation.');
  }
  for (const nativeId of conversation.nativeIds) {
    const segment = await withNativeSession(() => readCodexCliSessionSummaryNative(nativeId, undefined, 'display'));
    if (segment) await withNativeSession(() => deleteCodexCliSessionNative(nativeId, { ...options, archivedOnly: false }));
  }
  saveProviderConversation({ ...conversation, deleted: true });
}
