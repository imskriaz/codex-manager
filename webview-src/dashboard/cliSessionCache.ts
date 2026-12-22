import { chatUploadTimeoutMs, MAX_CHAT_WIRE_BYTES } from "../../src/domain/chatAttachments";
import type {
  DashboardCliComposerConfig,
  DashboardCliSessionMessage,
  DashboardCliSessionSummary,
  DashboardActionName,
  DashboardState
} from "../../src/domain/dashboard/types";
import { sameCliSessionTarget } from "./cliSessionRoute";
import { normalizeCliComposerDraft, type CliComposerDraft } from "./cliSessionComposerState";
import type { CliHistorySnapshot } from "./cliSessionHistory";
import { dedupeAdjacentCliSessionMessages } from "../../src/domain/codexSessionLive";

const workspaceUser = typeof document !== "undefined" ? document.documentElement.dataset["dashboardUser"] : undefined;
const DB_NAME = workspaceUser && /^[a-zA-Z0-9-]{1,80}$/.test(workspaceUser) ? `codex-manager-cache-user-${workspaceUser}` : "codex-manager-cache";
const DB_VERSION = 1;
const STORE_NAME = "cli-sessions";
const MAX_CACHE_AGE_MS = 30 * 24 * 60 * 60_000;
const DASHBOARD_CACHE_KEY = "dashboard-state";
const MAX_DASHBOARD_CACHE_AGE_MS = MAX_CACHE_AGE_MS;
const MAX_DRAFT_AGE_MS = 30 * 24 * 60 * 60_000;
const MAX_DRAFT_RECORDS = 20;
const MAX_DRAFT_BYTES = MAX_CHAT_WIRE_BYTES * 2;

type CacheRecord = {
  key: string;
  updatedAt: number;
  value: unknown;
  sizeBytes?: number;
};

export type CliSessionListCache = {
  sessions: DashboardCliSessionSummary[];
  composerConfig?: DashboardCliComposerConfig;
  ageMs?: number;
};

const recentSessionLists = new Map<string, { value: CliSessionListCache; updatedAt: number }>();
function rememberSessionList(systemId: string, value: CliSessionListCache, updatedAt: number): void {
  recentSessionLists.delete(systemId);
  if (JSON.stringify(value).length * 2 > 4 * 1024 * 1024) return;
  recentSessionLists.set(systemId, { value, updatedAt });
  if (recentSessionLists.size > 8) recentSessionLists.delete(recentSessionLists.keys().next().value!);
}

export function peekCliSessionListCache(deviceId?: string): CliSessionListCache | undefined {
  const systemId = cacheSystemId(deviceId), record = systemId ? recentSessionLists.get(systemId) : undefined;
  if (!systemId || !record) return undefined;
  const ageMs = Date.now() - record.updatedAt;
  if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > MAX_CACHE_AGE_MS) { recentSessionLists.delete(systemId); return undefined; }
  const sessions = record.value.sessions.filter(session => session && typeof session.id === 'string' && typeof session.title === 'string' && (deviceId ? session.deviceId === deviceId : !session.deviceId));
  return { ...record.value, sessions: ageMs > 5000 ? sessions.map(session => ({
    ...session,
    // Keep brief refresh gaps stable, but never restore old running activity indefinitely.
    status: session.status === 'running' && ageMs >= 30_000 ? 'unknown' : session.status,
    canStop: false,
    locked: session.status === 'running' || session.status === 'unknown',
    statusError: session.statusError ?? 'Session status is stale. Refresh to verify it before acting.'
  })) : sessions, ageMs };
}

function cliSessionKey(session: DashboardCliSessionSummary): string {
  return `${session.deviceId ?? "local"}:${session.id}`;
}

const SESSION_METADATA = ["provider","nativeQuota","model","reasoningEffort","sandboxMode","access","tokenUsage","goal","sessionSurface","subAgent","parentSessionId","agentName","archived"] as const;

function sessionRuntime(session: DashboardCliSessionSummary) {
  const { status, statusCheckedAt, locked, canStop, steerTurnId, statusError, runningBy, runningSince, responseRetry, interrupted, stopped } = session;
  return { status, statusCheckedAt, locked, canStop, steerTurnId, statusError, runningBy, runningSince, responseRetry, interrupted, stopped };
}

/** Missing metadata is inconclusive; explicit goal removal and runtime status remain authoritative. */
export function mergeCachedCliSessions(
  incoming: DashboardCliSessionSummary[],
  previous: DashboardCliSessionSummary[],
  deviceId?: string,
  partial = false
): DashboardCliSessionSummary[] {
  const previousByKey = new Map(previous.map((session) => [cliSessionKey(session), session]));
  const source = incoming.filter(session => deviceId ? session.deviceId === deviceId : !session.deviceId);
  const merged = [...new Map(source.map(session => [cliSessionKey(session), session])).values()].map((session) => {
    const prior = previousByKey.get(cliSessionKey(session));
    return mergeCachedCliSession(session,prior);
  });
  const incomingKeys = new Set(merged.map(cliSessionKey));
  const retained = previous.filter(session => !incomingKeys.has(cliSessionKey(session)) &&
    (partial || (deviceId ? session.deviceId !== deviceId : Boolean(session.deviceId))));
  return deviceId ? [...retained, ...merged] : [...merged, ...retained];
}

export function mergeCachedCliSession(
  incoming: DashboardCliSessionSummary,
  previous?: DashboardCliSessionSummary
): DashboardCliSessionSummary {
  if (previous && sameCliSessionTarget(incoming, previous)) {
    if ((previous.access?.updatedAt ?? 0) > (incoming.access?.updatedAt ?? 0))
      incoming = { ...incoming, access: previous.access, sandboxMode: previous.access?.mode };
    if (incoming.statusCheckedAt !== undefined && (previous.statusCheckedAt ?? 0) > incoming.statusCheckedAt)
      incoming = { ...incoming, ...sessionRuntime(previous) };
  }
  // Transcript timestamps do not version current runtime ownership or capability.
  if (previous && sameCliSessionTarget(incoming,previous) && Date.parse(incoming.updatedAt ?? '') < Date.parse(previous.updatedAt ?? '')) return {
    ...previous, ...sessionRuntime(incoming),
    access: (incoming.access?.updatedAt ?? 0) >= (previous.access?.updatedAt ?? 0) ? incoming.access : previous.access,
    sandboxMode: (incoming.access?.updatedAt ?? 0) >= (previous.access?.updatedAt ?? 0) ? incoming.sandboxMode : previous.sandboxMode
  };
  if (!previous || !sameCliSessionTarget(incoming,previous) ||
      !(previous.projectPath && !incoming.projectPath || SESSION_METADATA.some(key=>incoming[key]===undefined && previous[key]!==undefined))) return incoming;
  return { ...incoming,projectPath:incoming.projectPath || previous.projectPath,
    provider: incoming.provider ?? previous.provider, nativeQuota: incoming.nativeQuota ?? previous.nativeQuota,
    tokenUsage: incoming.tokenUsage ?? previous.tokenUsage,
    access: (incoming.access?.updatedAt ?? 0) >= (previous.access?.updatedAt ?? 0) ? incoming.access : previous.access, sandboxMode: incoming.access ? incoming.access.mode : incoming.sandboxMode ?? previous.sandboxMode,
    model:incoming.model ?? previous.model,reasoningEffort:incoming.reasoningEffort ?? previous.reasoningEffort,
    goal:incoming.goal === undefined ? previous.goal : incoming.goal,
    sessionSurface:incoming.sessionSurface ?? previous.sessionSurface,subAgent:incoming.subAgent ?? previous.subAgent,
    parentSessionId:incoming.parentSessionId ?? previous.parentSessionId,agentName:incoming.agentName ?? previous.agentName,
    archived:incoming.archived ?? previous.archived };
}

/** Preference acknowledgements have their own freshness; transcript timestamps do not version them. */
export function mergeConfirmedCliSession(incoming: DashboardCliSessionSummary, previous: DashboardCliSessionSummary | undefined, action: DashboardActionName): DashboardCliSessionSummary {
  const merged = mergeCachedCliSession(incoming, previous);
  if (action === 'setCodexSessionAutoResume' || action === 'setCodexSessionQueue') return {
    ...merged, autoResumeEnabled: incoming.autoResumeEnabled, queueEnabled: incoming.queueEnabled,
    queuePriority: incoming.queuePriority, queueError: incoming.queueError
  };
  if (action === 'renameCodexCliSession') return { ...merged, title: incoming.title };
  if (action === 'moveCodexCliSession') return { ...merged, projectPath: incoming.projectPath };
  if (action === 'setCodexSessionGoalStatus') return { ...merged, goal: incoming.goal };
  return merged;
}

let browserLocalSystemId: string | undefined;
let requireSystemIdentity = false;

export function bindBrowserCacheSystem(systemId?: string): void {
  if (browserLocalSystemId !== systemId) recentSessionLists.clear();
  requireSystemIdentity = true;
  browserLocalSystemId = systemId && systemId !== 'local' ? systemId : undefined;
}
export const cacheSystemId = (deviceId?: string): string | undefined => deviceId && deviceId !== 'local' ? deviceId : browserLocalSystemId ?? (requireSystemIdentity ? undefined : 'local');

let cacheDatabase: Promise<IDBDatabase | undefined> | undefined;
let pendingDashboardState: DashboardState | undefined;
const listWriteVersions = new Map<string, number>();
let dashboardWrite: Promise<void> | undefined;
const draftWrites = new Map<string, { value: CliComposerDraft; waiters: Array<(saved: boolean) => void> }>();
let flushingDrafts: Promise<void> | undefined;

function openCache(): Promise<IDBDatabase | undefined> {
  if (typeof indexedDB === "undefined") return Promise.resolve(undefined);
  if (!cacheDatabase) {
    const opening = new Promise<IDBDatabase | undefined>((resolve) => {
      const invalidate = (): void => { if (cacheDatabase === opening) cacheDatabase = undefined; };
      let settled = false;
      const timer = setTimeout(() => {
        settled = true;
        invalidate();
        resolve(undefined);
      }, 2_000);
      let request: IDBOpenDBRequest;
      try { request = indexedDB.open(DB_NAME, DB_VERSION); }
      catch { clearTimeout(timer); settled = true; resolve(undefined); return; }
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE_NAME))
          request.result.createObjectStore(STORE_NAME, { keyPath: "key" });
      };
      request.onsuccess = () => {
        clearTimeout(timer);
        if (settled) { request.result.close(); return; }
        settled = true;
        const db = request.result;
        db.onclose = invalidate;
        db.onversionchange = () => { invalidate(); db.close(); };
        resolve(db);
      };
      request.onerror = () => {
        if (settled) return;
        clearTimeout(timer);
        settled = true;
        invalidate();
        resolve(undefined);
      };
      request.onblocked = () => {
        if (settled) return;
        clearTimeout(timer);
        settled = true;
        invalidate();
        resolve(undefined);
      };
    });
    cacheDatabase = opening;
  }
  const opening = cacheDatabase;
  return opening.then((db) => {
    if (!db && cacheDatabase === opening) cacheDatabase = undefined;
    return db;
  }, () => { if (cacheDatabase === opening) cacheDatabase = undefined; return undefined; });
}

async function openCacheTransaction(mode: IDBTransactionMode): Promise<IDBTransaction | undefined> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const pending = openCache(), opening = cacheDatabase;
    const db = await pending;
    if (!db) return undefined;
    try { return db.transaction(STORE_NAME, mode); }
    catch (error) {
      // Retry only before a transaction exists; replaying writes after an abort could duplicate work.
      if ((error as DOMException).name !== 'InvalidStateError') return undefined;
      if (cacheDatabase === opening) cacheDatabase = undefined;
      try { db.close(); } catch { /* already closed */ }
    }
  }
  return undefined;
}

export async function readCliSessionListCache(deviceId?: string): Promise<CliSessionListCache | undefined> {
  const systemId = cacheSystemId(deviceId);
  if (!systemId) return undefined;
  const version = listWriteVersions.get(`list:${systemId}`) ?? 0;
  const cached = await readFreshRecord<Partial<CliSessionListCache>>(`list:${systemId}`, MAX_CACHE_AGE_MS);
  if (version !== (listWriteVersions.get(`list:${systemId}`) ?? 0)) return peekCliSessionListCache(deviceId);
  if (cached && Array.isArray(cached.value.sessions)) {
    const updatedAt = Date.now() - cached.ageMs;
    if (updatedAt >= (recentSessionLists.get(systemId)?.updatedAt ?? 0))
      rememberSessionList(systemId, cached.value as CliSessionListCache, updatedAt);
  }
  return peekCliSessionListCache(deviceId);
}

export async function readCliComposerDraft(key: string): Promise<CliComposerDraft | undefined> {
  const record = readRecoveryRecord(`composer:${key}`, MAX_DRAFT_AGE_MS) ?? await readFreshRecord<unknown>(`composer:${key}`, MAX_DRAFT_AGE_MS);
  return record ? normalizeCliComposerDraft(record.value) : undefined;
}

export async function readLegacyCliComposerDraft(key: string): Promise<CliComposerDraft | undefined> {
  try {
    const parts = JSON.parse(key) as unknown[];
    if (!Array.isArray(parts) || parts.length !== 3 || parts[0] === 'local') return undefined;
    parts[0] = 'local';
    return readCliComposerDraft(JSON.stringify(parts));
  } catch { return undefined; }
}

/** One durable record per device/session, so separate open chats cannot overwrite each other. */
const unsavedComposerDrafts = new Set<string>();
export function hasUnsavedCliComposerDrafts(): boolean { return unsavedComposerDrafts.size > 0; }

export async function writeCliComposerDraft(key: string, value: CliComposerDraft): Promise<boolean> {
  if (!normalizeCliComposerDraft(value)) return false;
  const recovered = writeRecoveryRecord(`composer:${key}`, value);
  if (!recovered) { try { localStorage.removeItem(`${DB_NAME}:recovery:composer:${key}`); } catch { /* database-only storage */ } }
  if (value.text || value.attachments.length) unsavedComposerDrafts.add(key);
  else unsavedComposerDrafts.delete(key);
  const result = new Promise<boolean>((resolve) => {
    const existing = draftWrites.get(key);
    draftWrites.set(key, { value, waiters: [...(existing?.waiters ?? []), resolve] });
  });
  startComposerFlush();
  if (recovered) { unsavedComposerDrafts.delete(key); return true; }
  return result;
}

function startComposerFlush(): void {
  flushingDrafts ??= flushComposerWrites().finally(() => {
    flushingDrafts = undefined;
    if (draftWrites.size) startComposerFlush();
  });
}

async function flushComposerWrites(): Promise<void> {
  while (draftWrites.size) {
    const [key, pending] = draftWrites.entries().next().value!;
    draftWrites.delete(key);
    const saved = await saveCliComposerDraft(key, pending.value);
    if ((saved || readRecoveryRecord(`composer:${key}`, MAX_DRAFT_AGE_MS)) && !draftWrites.has(key)) unsavedComposerDrafts.delete(key);
    for (const resolve of pending.waiters) resolve(saved);
  }
}

async function saveCliComposerDraft(key: string, value: CliComposerDraft): Promise<boolean> {
  const normalized = normalizeCliComposerDraft(value);
  if (!normalized) return false;
  const transaction = await openCacheTransaction("readwrite");
  if (!transaction) return false;
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => { try { transaction.abort(); } catch { /* settled */ } resolve(false); }, chatUploadTimeoutMs(normalized.attachments) ? 15_000 : 3_000);
    const store = transaction.objectStore(STORE_NAME);
    const target = `composer:${key}`;
    const record: CacheRecord = { key: target, updatedAt: Date.now(), value: normalized };
    record.sizeBytes = JSON.stringify(record).length * 2;
    let count = 0;
    let bytes = record.sizeBytes;
    const emptyDrafts: Array<{ key: string; updatedAt: number; size: number }> = [];
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (!entry) {
        for (const empty of emptyDrafts.sort((a, b) => a.updatedAt - b.updatedAt)) {
          if (count < MAX_DRAFT_RECORDS && bytes <= MAX_DRAFT_BYTES) break;
          store.delete(empty.key); count -= 1; bytes -= empty.size;
        }
        if (count >= MAX_DRAFT_RECORDS || bytes > MAX_DRAFT_BYTES) { transaction.abort(); return; }
        store.put(record);
        return;
      }
      const prior = entry.value as CacheRecord | undefined;
      if (!prior || typeof prior.key !== "string") { entry.continue(); return; }
      if (prior.key.startsWith("composer:") && prior.key !== target) {
        if (!Number.isFinite(prior.updatedAt) || prior.updatedAt > Date.now() || Date.now() - prior.updatedAt > MAX_DRAFT_AGE_MS)
          entry.delete();
        else {
          const draft = normalizeCliComposerDraft(prior.value);
          if (!draft) { entry.delete(); entry.continue(); return; }
          const size = Number.isFinite(prior.sizeBytes) && prior.sizeBytes! > 0 && prior.sizeBytes! <= MAX_DRAFT_BYTES
            ? prior.sizeBytes! : JSON.stringify({ key: prior.key, updatedAt: prior.updatedAt, value: draft }).length * 2;
          count += 1; bytes += size;
          if (!draft.text && !draft.attachments.length) emptyDrafts.push({ key: prior.key, updatedAt: prior.updatedAt, size });
        }
      }
      entry.continue();
    };
    transaction.oncomplete = () => { clearTimeout(timer); resolve(true); };
    transaction.onerror = transaction.onabort = () => { clearTimeout(timer); resolve(false); };
  }).catch(() => false);
}

export async function readCliSessionMessagesCache(
  sessionId: string,
  deviceId?: string
): Promise<DashboardCliSessionMessage[] | undefined> {
  const systemId = cacheSystemId(deviceId);
  if (!systemId) return undefined;
  const key = `messages:${JSON.stringify([systemId, sessionId])}`;
  const memory = peekBrowserCache<DashboardCliSessionMessage[]>(key);
  if (memory) return dedupeAdjacentCliSessionMessages(memory);
  let pending = browserReadLoads.get(key);
  if (!pending) {
    pending = readFreshRecord<unknown>(key, MAX_CACHE_AGE_MS).then(cached => {
      if (browserReadLoads.get(key) !== pending) return peekBrowserCache<DashboardCliSessionMessage[]>(key);
      if (!cached || !Array.isArray(cached.value)) return undefined;
      const messages = dedupeAdjacentCliSessionMessages(cached.value as DashboardCliSessionMessage[]);
      rememberBrowserRead(key, messages, Date.now() - cached.ageMs);
      return messages;
    }).finally(() => { if (browserReadLoads.get(key) === pending) browserReadLoads.delete(key); });
    browserReadLoads.set(key, pending);
  }
  return structuredClone(await pending) as DashboardCliSessionMessage[] | undefined;
}

export function peekCliSessionMessagesCache(sessionId: string, deviceId?: string): DashboardCliSessionMessage[] | undefined {
  const systemId = cacheSystemId(deviceId);
  const messages = systemId ? peekBrowserCache<DashboardCliSessionMessage[]>(`messages:${JSON.stringify([systemId, sessionId])}`) : undefined;
  return messages ? dedupeAdjacentCliSessionMessages(messages) : undefined;
}

function cliHistoryCacheKey(sessionId: string, deviceId?: string): string | undefined {
  const systemId = cacheSystemId(deviceId);
  return systemId ? `history:${JSON.stringify([systemId, sessionId])}` : undefined;
}

export function peekCliHistoryCache(sessionId: string, deviceId?: string): CliHistorySnapshot | undefined {
  const key = cliHistoryCacheKey(sessionId, deviceId);
  const history = key ? peekBrowserCache<CliHistorySnapshot>(key) : undefined;
  return history ? { ...history, recent: dedupeAdjacentCliSessionMessages(history.recent), older: dedupeAdjacentCliSessionMessages(history.older) } : undefined;
}

export async function readCliHistoryCache(sessionId: string, deviceId?: string): Promise<CliHistorySnapshot | undefined> {
  const key = cliHistoryCacheKey(sessionId, deviceId);
  const history = key ? await readBrowserCache<CliHistorySnapshot>(key) : undefined;
  return history ? { ...history, recent: dedupeAdjacentCliSessionMessages(history.recent), older: dedupeAdjacentCliSessionMessages(history.older) } : undefined;
}

export async function writeCliHistoryCache(sessionId: string, deviceId: string | undefined, history: CliHistorySnapshot): Promise<void> {
  const key = cliHistoryCacheKey(sessionId, deviceId);
  if (key) await writeBrowserCache(key, {
    ...history,
    recent: dedupeAdjacentCliSessionMessages(history.recent),
    older: dedupeAdjacentCliSessionMessages(history.older)
  });
}

export async function invalidateCliHistoryCache(sessionId: string, deviceId?: string): Promise<void> {
  const key = cliHistoryCacheKey(sessionId, deviceId);
  if (key) await deleteBrowserCache(key);
}

export async function writeCliSessionListCache(value: CliSessionListCache, deviceId?: string): Promise<void> {
  const systemId = cacheSystemId(deviceId);
  if (!systemId) return;
  const key = `list:${systemId}`;
  const version = (listWriteVersions.get(key) ?? 0) + 1;
  listWriteVersions.set(key, version);
  const previous = value.composerConfig ? undefined : peekCliSessionListCache(deviceId) ?? await readCliSessionListCache(deviceId);
  if (listWriteVersions.get(key) !== version) return;
  const sessions = value.sessions.filter(session => deviceId ? session.deviceId === deviceId : !session.deviceId);
  const updatedAt = Date.now(), next = {
    sessions: mergeCachedCliSessions(sessions, previous?.sessions ?? [], deviceId),
    composerConfig: value.composerConfig ?? previous?.composerConfig
  };
  rememberSessionList(systemId, next, updatedAt);
  await writeRecord({ key, updatedAt, value: next });
}

export async function writeCliSessionMessagesCache(
  sessionId: string,
  messages: DashboardCliSessionMessage[],
  deviceId?: string
): Promise<void> {
  const systemId = cacheSystemId(deviceId);
  if (!systemId) return;
  const key = `messages:${JSON.stringify([systemId, sessionId])}`;
  messages = dedupeAdjacentCliSessionMessages(messages);
  browserReadLoads.delete(key);
  rememberBrowserRead(key, messages);
  await writeRecord({ key, updatedAt: Date.now(), value: messages });
}

export async function readDashboardStateCache(): Promise<DashboardState | undefined> {
  const cached = await readFreshRecord<unknown>(DASHBOARD_CACHE_KEY, MAX_DASHBOARD_CACHE_AGE_MS);
  if (!cached?.value || typeof cached.value !== "object" || !("state" in cached.value)) return undefined;
  const state = { ...(cached.value as { state: DashboardState }).state };
  delete state.usageHistory;
  delete state.dailyUsageCache;
  return state;
}

export async function readDashboardAccountsCache(deviceId: string): Promise<DashboardState["accounts"] | undefined> {
  const cached = await readFreshRecord<DashboardState["accounts"]>(`accounts:${deviceId}`, MAX_DASHBOARD_CACHE_AGE_MS);
  if (cached && Array.isArray(cached.value)) return cached.value;
  const legacy = await readDashboardStateCache();
  return legacy?.peerAccounts?.[deviceId] ?? (legacy?.connectedPeers?.some(peer => peer.local && peer.id === deviceId) ? legacy.accounts : undefined);
}

export function scopeDashboardAccounts(state: DashboardState, deviceId?: string): DashboardState {
  const accounts = deviceId ? state.peerAccounts?.[deviceId] : undefined;
  return { ...state, peerAccounts: deviceId && accounts ? { [deviceId]: accounts } : {} };
}

export function writeDashboardStateCache(state: DashboardState): Promise<void> {
  // Keep recovery metadata, while graph history stays in the host database.
  pendingDashboardState = { ...state, peerAccounts: { ...pendingDashboardState?.peerAccounts, ...state.peerAccounts } };
  delete pendingDashboardState.usageHistory;
  delete pendingDashboardState.dailyUsageCache;
  dashboardWrite ??= flushDashboardStateWrites().finally(() => {
    dashboardWrite = undefined;
    if (pendingDashboardState) void writeDashboardStateCache(pendingDashboardState);
  });
  return dashboardWrite;
}

export async function invalidateCliSessionCache(sessionId?: string, deviceId?: string): Promise<void> {
  const systemId = cacheSystemId(deviceId);
  if (!systemId) return;
  const listKey = `list:${systemId}`, messagesKey = `messages:${JSON.stringify([systemId, sessionId])}`;
  const historyKey = sessionId ? cliHistoryCacheKey(sessionId, deviceId) : undefined;
  if (sessionId) {
    browserReadMemory.delete(messagesKey);
    browserReadLoads.delete(messagesKey);
  }
  if (historyKey) {
    browserReadMemory.delete(historyKey);
    browserReadLoads.delete(historyKey);
  }
  listWriteVersions.set(listKey, (listWriteVersions.get(listKey) ?? 0) + 1);
  recentSessionLists.delete(systemId);
  const transaction = await openCacheTransaction("readwrite");
  if (!transaction) return;
  await new Promise<void>((resolve) => {
    const finish = (): void => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => { try { transaction.abort(); } catch { /* settled */ } finish(); }, 3_000);
    const store = transaction.objectStore(STORE_NAME);
    store.delete(listKey);
    if (sessionId) store.delete(messagesKey);
    if (historyKey) store.delete(`browser:${historyKey}`);
    transaction.oncomplete = transaction.onerror = transaction.onabort = finish;
  }).catch(() => undefined);
}

async function flushDashboardStateWrites(): Promise<void> {
  while (pendingDashboardState) {
    const state = pendingDashboardState;
    pendingDashboardState = undefined;
    const updatedAt = Date.now();
    const localId = state.connectedPeers?.find(peer => peer.local)?.id ?? "local";
    await writeRecords([
      { key: DASHBOARD_CACHE_KEY, updatedAt, value: { state: scopeDashboardAccounts(state) } },
      ...Object.entries({ ...state.peerAccounts, [localId]: state.accounts }).filter(([, accounts]) => Array.isArray(accounts)).map(([deviceId, accounts]) =>
        ({ key: `accounts:${deviceId}`, updatedAt, value: accounts }))
    ]);
  }
}

async function readFreshRecord<T>(key: string, maxAgeMs: number): Promise<{ value: T; ageMs: number } | undefined> {
  const record = await readRecord(key);
  if (!record) return undefined;
  const ageMs = Date.now() - record.updatedAt;
  if (key.startsWith("browser:message-queue:") && (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > maxAgeMs)) throw new Error("Saved queue timing is invalid. It was kept; check the device clock before resending.");
  return Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= maxAgeMs ? { value: record.value as T, ageMs } : undefined;
}

async function readRecord(key: string): Promise<CacheRecord | undefined> {
  const strict = key.startsWith('browser:message-queue:');
  const transaction = await openCacheTransaction("readonly");
  if (!transaction) { if (strict) throw new Error('Browser storage is unavailable. The saved queue was kept; retry when storage is available.'); return undefined; }
  return new Promise<CacheRecord | undefined>((resolve, reject) => {
    const finish = (record?: CacheRecord): void => { clearTimeout(timer); resolve(record); };
    const failed = () => { clearTimeout(timer); if (strict) reject(new Error('Saved queue could not be read. It was kept; refresh before sending.')); else resolve(undefined); };
    const timer = setTimeout(() => { try { transaction.abort(); } catch { /* settled */ } failed(); }, strict || key.startsWith('composer:') ? 15_000 : 3_000);
    transaction.onabort = transaction.onerror = failed;
    const request = transaction.objectStore(STORE_NAME).get(key);
    request.onsuccess = () => finish(request.result as CacheRecord | undefined);
    request.onerror = failed;
  }).catch(error => { if (strict) throw error; return undefined; });
}

async function writeRecord(record: CacheRecord): Promise<void> {
  const previous = recordWrites.get(record.key) ?? Promise.resolve();
  const work = previous.catch(() => undefined).then(() => writeRecords([record]));
  recordWrites.set(record.key, work);
  try { await work; } finally { if (recordWrites.get(record.key) === work) recordWrites.delete(record.key); }
}

const recordWrites = new Map<string, Promise<void>>();

async function writeRecords(input: CacheRecord[]): Promise<void> {
  const records = input.filter(record => { record.sizeBytes = JSON.stringify(record).length * 2; return record.sizeBytes <= 4 * 1024 * 1024; });
  let incomingBytes = records.reduce((total, record) => total + record.sizeBytes!, 0);
  while (records.length > 80 || incomingBytes > 24 * 1024 * 1024) incomingBytes -= records.shift()!.sizeBytes!;
  if (!records.length) return;
  const keys = new Set(records.map(record => record.key));
  const tx = await openCacheTransaction('readwrite'); if (!tx) return;
  await new Promise<void>(resolve => {
    const store = tx.objectStore(STORE_NAME);
    const timer = setTimeout(() => { try { tx.abort(); } catch { /* settled */ } resolve(); }, 3000);
    const prior: Array<{ key: string; at: number; bytes: number }> = [];
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (row) {
        const value = row.value as CacheRecord | undefined;
        if (typeof value?.key !== 'string') { row.continue(); return; }
        if (!value.key.startsWith('composer:') && !value.key.startsWith('browser:outbox:') && !value.key.startsWith('browser:message-queue:') && !value.key.startsWith('browser:workspace-drafts:') && !keys.has(value.key)) {
          if (!Number.isFinite(value.updatedAt) || value.updatedAt > Date.now() || Date.now() - value.updatedAt > MAX_CACHE_AGE_MS) row.delete();
          else prior.push({ key: value.key, at: value.updatedAt, bytes: value.sizeBytes ?? JSON.stringify(value).length * 2 });
        }
        row.continue(); return;
      }
      let bytes = prior.reduce((total, value) => total + value.bytes, records.reduce((total, record) => total + record.sizeBytes!, 0));
      prior.sort((a,b) => a.at - b.at);
      while (prior.length + records.length > 80 || bytes > 24 * 1024 * 1024) {
        const evicted = prior.shift(); if (!evicted) break;
        store.delete(evicted.key); bytes -= evicted.bytes;
      }
      try { for (const record of records) store.put(record); }
      catch { clearTimeout(timer); try { tx.abort(); } catch { /* already closed */ } resolve(); }
    };
    tx.oncomplete = tx.onerror = tx.onabort = () => { clearTimeout(timer); resolve(); };
  }).catch(() => undefined);
}

// Read views are disposable; unsynced outbox writes keep their durable acknowledgement.
const browserReadMemory = new Map<string, { value: unknown; signature: string; bytes: number; at: number; persistedAt: number }>();
const browserReadLoads = new Map<string, Promise<unknown>>();
function rememberBrowserRead(key: string, value: unknown, persistedAt = 0): void {
  browserReadMemory.delete(key);
  if (key.startsWith('outbox:') || key.startsWith('message-queue:')) return;
  let signature: string;
  try { signature = JSON.stringify(value); if (typeof signature !== 'string') return; value = structuredClone(value); } catch { return; }
  const bytes = signature.length * 2;
  if (bytes > 2 * 1024 * 1024) return;
  browserReadMemory.set(key, { value, signature, bytes, at: persistedAt || Date.now(), persistedAt });
  let total = [...browserReadMemory.values()].reduce((sum, entry) => sum + entry.bytes, 0);
  while (browserReadMemory.size > 40 || total > 8 * 1024 * 1024) {
    const oldest = browserReadMemory.keys().next().value!;
    total -= browserReadMemory.get(oldest)!.bytes; browserReadMemory.delete(oldest);
  }
}
export function peekBrowserCache<T>(key: string, maxAgeMs = MAX_CACHE_AGE_MS): T | undefined {
  const memory = browserReadMemory.get(key);
  if (memory && Date.now() >= memory.at && Date.now() - memory.at <= maxAgeMs) {
    browserReadMemory.delete(key); browserReadMemory.set(key, memory);
    return structuredClone(memory.value) as T;
  }
  browserReadMemory.delete(key);
  return undefined;
}
export async function readBrowserCache<T>(key: string, maxAgeMs = MAX_CACHE_AGE_MS): Promise<T | undefined> {
  const recovery = readRecoveryRecord(`browser:${key}`, maxAgeMs);
  if (recovery) return structuredClone(recovery.value) as T;
  const memory = peekBrowserCache<T>(key, maxAgeMs);
  if (memory !== undefined) return memory;
  let pending = browserReadLoads.get(key);
  if (!pending) {
    pending = readFreshRecord<T>(`browser:${key}`, maxAgeMs).then(record => {
      if (browserReadLoads.get(key) !== pending) return browserReadMemory.get(key)?.value;
      if (record) rememberBrowserRead(key, record.value, Date.now() - record.ageMs);
      if (key.startsWith('message-queue:')) writeRecoveryRecord(`browser:${key}`, record?.value ?? []);
      return record?.value;
    }).finally(() => { if (browserReadLoads.get(key) === pending) browserReadLoads.delete(key); });
    browserReadLoads.set(key, pending);
  }
  return structuredClone(await pending) as T | undefined;
}
async function writeBrowserCacheNow(key: string, value: unknown): Promise<boolean> {
  if (key.startsWith('message-queue:') || key.startsWith('workspace-drafts:')) {
    if (writeRecoveryRecord(`browser:${key}`, value)) {
      // The journal is the durable send fence; database maintenance never blocks dispatch.
      queueRecoveryWrite(key, value);
      return true;
    }
    await recoveryWrites.get(key);
    let journal: string | null = null;
    try { journal = localStorage.getItem(`${DB_NAME}:recovery:browser:${key}`); } catch { /* database-only storage */ }
    const saved = key.startsWith('message-queue:') && Array.isArray(value) && !value.length ? await deleteBrowserCacheNow(key) : await persistBrowserCache(key, value);
    if (saved) {
      try { if (localStorage.getItem(`${DB_NAME}:recovery:browser:${key}`) === journal) localStorage.removeItem(`${DB_NAME}:recovery:browser:${key}`); } catch { /* database-only storage */ }
    }
    return saved;
  }
  const previous = browserReadMemory.get(key);
  browserReadLoads.delete(key);
  rememberBrowserRead(key, value);
  const next = browserReadMemory.get(key);
  if (previous && next && previous.signature === next.signature && Date.now() >= previous.persistedAt && Date.now() - previous.persistedAt < 60_000 && previous.persistedAt > 0) {
    next.persistedAt = previous.persistedAt; return true;
  }
  const saved = await persistBrowserCache(key, value);
  if (saved && next && browserReadMemory.get(key) === next) next.persistedAt = Date.now();
  return saved;
}
// IndexedDB transactions for the same cache key can complete out of order.
// Serialize them so a late response cannot restore an older conversation or draft.
const cacheWrites = new Map<string, Promise<boolean>>();
export function writeBrowserCache(key: string, value: unknown): Promise<boolean> {
  let snapshot: unknown;
  try { snapshot = structuredClone(value); } catch { return Promise.resolve(false); }
  const previous = cacheWrites.get(key) ?? Promise.resolve(true);
  const work = previous.catch(() => false).then(() => writeBrowserCacheNow(key, snapshot));
  cacheWrites.set(key, work);
  void work.then(() => {
    if (cacheWrites.get(key) === work) cacheWrites.delete(key);
  }, () => {
    if (cacheWrites.get(key) === work) cacheWrites.delete(key);
  });
  return work;
}
const recoveryWrites = new Map<string, Promise<unknown>>();
function queueRecoveryWrite(key: string, value: unknown): void {
  const snapshot = structuredClone(value);
  const work = (recoveryWrites.get(key) ?? Promise.resolve()).catch(() => undefined)
    .then(() => key.startsWith('message-queue:') && Array.isArray(snapshot) && !snapshot.length ? deleteBrowserCacheNow(key) : persistBrowserCache(key, snapshot)).finally(() => { if (recoveryWrites.get(key) === work) recoveryWrites.delete(key); });
  recoveryWrites.set(key, work);
}
function writeRecoveryRecord(key: string, value: unknown): boolean {
  try {
    const record = JSON.stringify({ updatedAt: Date.now(), value });
    if (record.length * 2 > MAX_DRAFT_BYTES) return false;
    localStorage.setItem(`${DB_NAME}:recovery:${key}`, record);
    return true;
  } catch { return false; }
}
function readRecoveryRecord(key: string, maxAgeMs: number): { value: unknown; ageMs: number } | undefined {
  let raw: string | null;
  try { raw = localStorage.getItem(`${DB_NAME}:recovery:${key}`); } catch { return; }
  if (!raw) return;
  try {
    const record = JSON.parse(raw) as { updatedAt: number; value: unknown };
    const ageMs = Date.now() - record.updatedAt;
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > maxAgeMs) throw new Error('Invalid recovery record timing');
    return { value: record.value, ageMs };
  } catch {
    if (key.startsWith('browser:message-queue:')) throw new Error('The saved queue journal needs repair. Its contents were preserved.');
    return;
  }
}
async function persistBrowserCache(key: string, value: unknown): Promise<boolean> {
  const record: CacheRecord = { key: `browser:${key}`, updatedAt: Date.now(), value };
  try { record.sizeBytes = JSON.stringify(record).length * 2; } catch { return false; }
  if (record.sizeBytes > (key.startsWith('message-queue:') || key.startsWith('outbox:') ? MAX_DRAFT_BYTES : 2 * 1024 * 1024)) return false;
  const durable = record.key.startsWith('browser:outbox:') || record.key.startsWith('browser:message-queue:') || record.key.startsWith('browser:workspace-drafts:');
  const tx = await openCacheTransaction('readwrite'); if (!tx) return false;
  return new Promise<boolean>(resolve => {
    const store = tx.objectStore(STORE_NAME);
    const timer = setTimeout(() => { try { tx.abort(); } catch { /* settled */ } resolve(false); }, record.sizeBytes! > 2 * 1024 * 1024 ? 15_000 : 3000);
    const cached: Array<{ key: string; bytes: number; at: number }> = [];
    let draftCount = 0, draftBytes = durable ? record.sizeBytes! : 0;
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (row) {
        const prior = row.value as CacheRecord;
        if (typeof prior?.key !== 'string') { row.continue(); return; }
        if (prior.key.startsWith('browser:message-queue:') && Array.isArray(prior.value) && prior.value.length === 0) { row.delete(); row.continue(); return; }
        if (prior.key !== record.key) {
          const bytes = prior.sizeBytes ?? JSON.stringify(prior).length * 2;
          if (prior.key.startsWith('browser:outbox:') || prior.key.startsWith('browser:message-queue:') || prior.key.startsWith('browser:workspace-drafts:')) { draftCount++; draftBytes += bytes; }
          else if (!prior.key.startsWith('composer:')) {
            if (!Number.isFinite(prior.updatedAt) || prior.updatedAt > Date.now() || Date.now() - prior.updatedAt > MAX_CACHE_AGE_MS) row.delete();
            else cached.push({ key: prior.key, bytes, at: prior.updatedAt });
          }
        }
        row.continue(); return;
      }
      // A full durable outbox rejects the new write; it never evicts unsynced work.
      if (durable && (draftCount >= 100 || draftBytes > MAX_DRAFT_BYTES * 2)) { tx.abort(); return; }
      let bytes = cached.reduce((sum, entry) => sum + entry.bytes, durable ? 0 : record.sizeBytes!);
      cached.sort((a,b) => a.at - b.at);
      while (cached.length >= 80 || bytes > 24 * 1024 * 1024) { const oldest = cached.shift(); if (!oldest) break; store.delete(oldest.key); bytes -= oldest.bytes; }
      try { store.put(record); }
      catch { clearTimeout(timer); try { tx.abort(); } catch { /* settled */ } resolve(false); }
    };
    tx.oncomplete = () => { clearTimeout(timer); resolve(true); };
    tx.onerror = tx.onabort = () => { clearTimeout(timer); resolve(false); };
  }).catch(() => false);
}

export async function listBrowserOutbox<T>(): Promise<Array<{ key: string; value: T }>> {
  const tx = await openCacheTransaction('readonly'); if (!tx) return [];
  return new Promise<Array<{ key: string; value: T }>>(resolve => {
    const rows: Array<{ key: string; value: T }> = [];
    const timer = setTimeout(() => { try { tx.abort(); } catch { /* settled */ } resolve([]); }, 3000);
    const cursor = tx.objectStore(STORE_NAME).openCursor(IDBKeyRange.bound('browser:outbox:', 'browser:outbox:\uffff'));
    cursor.onsuccess = () => {
      const row = cursor.result; if (!row) return;
      const record = row.value as CacheRecord;
      if (typeof record?.key === 'string' && record.key.startsWith('browser:outbox:')) rows.push({ key: record.key.slice(8), value: record.value as T });
      row.continue();
    };
    tx.oncomplete = () => { clearTimeout(timer); resolve(rows); };
    tx.onerror = tx.onabort = () => { clearTimeout(timer); resolve([]); };
  }).catch(() => []);
}
export async function listBrowserMessageQueues(): Promise<Array<{ scope: string; value: unknown }>> {
  const records = new Map<string, unknown>();
  const tx = await openCacheTransaction('readonly');
  let complete = Boolean(tx);
  if (tx) await new Promise<void>((resolve) => {
    const timer = setTimeout(() => { try { tx.abort(); } catch { /* settled */ } finish(false); }, 3_000);
    const finish = (success: boolean) => { clearTimeout(timer); complete = success; resolve(); };
    const cursor = tx.objectStore(STORE_NAME).openCursor(IDBKeyRange.bound('browser:message-queue:', 'browser:message-queue:\uffff'));
    cursor.onsuccess = () => { const row = cursor.result; if (!row) return; const record = row.value as CacheRecord; if (typeof record?.key === 'string' && record.key.startsWith('browser:message-queue:')) records.set(record.key.slice('browser:message-queue:'.length), record.value); row.continue(); };
    tx.oncomplete = () => finish(true);
    tx.onerror = tx.onabort = () => finish(false);
  });
  try {
    const prefix = `${DB_NAME}:recovery:browser:message-queue:`;
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      try { const record = JSON.parse(localStorage.getItem(key)!) as { value: unknown }; records.set(key.slice(prefix.length), record.value); }
      catch { records.set(key.slice(prefix.length), null); }
    }
  } catch { complete = false; }
  if (!complete) throw new Error('Saved queues could not be fully inspected. No blanket clear or repair was performed; retry when browser storage is available.');
  return [...records].filter(([, value]) => !Array.isArray(value) || value.length > 0).map(([scope, value]) => ({ scope, value }));
}
async function deleteBrowserCacheNow(key: string): Promise<boolean> {
  browserReadMemory.delete(key);
  browserReadLoads.delete(key);
  const tx = await openCacheTransaction('readwrite'); if (!tx) return false;
  return new Promise<boolean>(resolve => {
    const timer = setTimeout(() => { try { tx.abort(); } catch { /* settled */ } resolve(false); }, 3000);
    tx.objectStore(STORE_NAME).delete(`browser:${key}`);
    tx.oncomplete = () => { clearTimeout(timer); resolve(true); };
    tx.onerror = tx.onabort = () => { clearTimeout(timer); resolve(false); };
  }).catch(() => false);
}

export function deleteBrowserCache(key: string): Promise<boolean> {
  const previous = cacheWrites.get(key) ?? Promise.resolve(true);
  const work = previous.catch(() => false).then(() => deleteBrowserCacheNow(key));
  cacheWrites.set(key, work);
  void work.then(() => {
    if (cacheWrites.get(key) === work) cacheWrites.delete(key);
  }, () => {
    if (cacheWrites.get(key) === work) cacheWrites.delete(key);
  });
  return work;
}
