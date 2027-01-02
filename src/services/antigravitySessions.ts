import { recordSessionInitiator, withSessionInitiator } from './officeAudit';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { createInterface } from 'node:readline';
import { getCodexHome } from '../codex/authFile';
import { prepareChatInput, readChatTextAttachments, type ChatAttachment } from '../domain/chatAttachments';
import type { DashboardCliSessionMessage, DashboardCliSessionSummary } from '../domain/dashboard/types';
import type { DashboardCliSandboxMode } from '../domain/dashboard/types';
import type { CodexSessionAccess } from '../domain/codexSessionAccess';
import { assertRuntimeModuleEnabled } from '../infrastructure/config/extensionSettings';
import { getSqliteStateStore } from '../storage/sqliteState';
import { runCrossWindowExclusive } from '../utils/crossWindowOperations';
import { discoverAntigravityQuota, nativeAntigravityModel, resolveAntigravityCli, resolveAntigravityTurnModel } from './antigravityCliRuntime';
import { materializeChatAttachments } from './codexChatAttachments';
import { reserveCodexSessionLive } from './codexSessionLive';
import { recordPersistentEvent } from '../utils/persistentLog';
import { getCodexManagerStorageRoot } from '../utils/storageRoot';
import { isCodexQuotaInterruption } from '../domain/codexSessionState';
import { markProviderQuotaRejected, prepareProviderTurn, recordProviderQuota } from './providerAccounts';
import { resolveNodeExecutable } from '../utils/relayStartup';
import { setupMcpClient } from '../../tools/mcp-setup.cjs';
import { antigravityAcpActivity, antigravityDetails, antigravityObject as record, antigravityString as string, antigravityUsage, runAntigravityAcpTurn } from './antigravityAcp';
import { autoApprovePendingCodexPrompts, listPendingCodexAppServerPrompts } from './codexAppServerPrompts';
import { providerConversation } from './sessionProviders';
import { readCodexSessionPreferences } from './codexSessionPreferences';

type SavedSession = { summary: DashboardCliSessionSummary; nativeId?: string; firstPrompt: string; turns: number; ownerPid?: number; quotaRejectedLoginId?: string };
type TurnOptions = { text: string; attachments?: ChatAttachment[]; model?: string; reasoningEffort?: string; sandboxMode?: DashboardCliSandboxMode; autoApprove?: boolean; projectPath?: string; signal?: AbortSignal; onCreated?: (id: string) => void; onStarted?: () => void };
type ActiveTurn = { id: string; queued: string[]; startedAt: number; controller: AbortController; done: Promise<void>; updateApproval?: (enabled: boolean) => CodexSessionAccess };

/** Antigravity's stream-json protocol is forward-compatible. */
export type AntigravityStepType = 'user_input' | 'checkpoint' | 'agent_response' | 'tool' | (string & {});
export type AntigravityStepState = 'ACTIVE' | 'DONE' | 'FAILED' | (string & {});
export interface AntigravityStreamStep {
  step_type?: AntigravityStepType;
  state?: AntigravityStepState;
  conversation_id?: string;
  text_delta?: string;
  text?: string;
  tool_name?: string;
  name?: string;
  command?: string;
  input?: unknown;
  arguments?: unknown;
  parameters?: unknown;
  output?: unknown;
  result?: unknown;
  error?: unknown;
  [key: string]: unknown;
}
export interface AntigravityStreamEvent {
  event?: string;
  type?: string;
  conversation_id?: string;
  step_update?: AntigravityStreamStep;
  result?: { status?: string; response?: unknown; error?: unknown; usage?: unknown; conversation_id?: string; [key: string]: unknown };
  error?: unknown;
  message?: unknown;
  [key: string]: unknown;
}
const active = new Map<string, ActiveTurn>();
const validId = (id: string) => /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id);
const scope = () => 'antigravity-sessions:' + createHash('sha256').update(getCodexHome()).digest('hex');
const ANTIGRAVITY_RESPONSE_TIMEOUT_MS = 5 * 60_000;

function titleCase(value: string): string {
  return value.replace(/[_-]+/g, ' ').replace(/\b\w/g, character => character.toUpperCase()).slice(0, 160);
}

function stepActivity(turnId: string, step: AntigravityStreamStep): DashboardCliSessionMessage {
  const tool = record(step['tool_info']);
  const name = string(step.tool_name ?? tool['name'] ?? step.name);
  const input = tool['parameters'] ?? step.parameters ?? step.input ?? step.arguments;
  const params = record(input);
  const command = string(step.command ?? params['CommandLine'] ?? params['command']);
  const error = tool['error'] ?? step.error;
  const output = tool['output'] ?? step.output ?? step.result ?? step['progress'];
  const type = name.toLowerCase();
  const fileChange = /write|edit|patch|delete|move|rename/.test(type) && /file|patch|replace/.test(type);
  const kind = step['subagent_info'] || step.step_type === 'subagent' ? 'collaboration' : fileChange ? 'file-change' :
    command || /command|terminal|shell/.test(type) ? 'command' : /search_web|web_search|read_url/.test(type) ? 'web-search' : 'tool-call';
  const status = step.step_type === 'error_message' || error != null || /FAILED|ERROR/.test(string(step.state)) ? 'failed' : step.state === 'ACTIVE' ? 'inProgress' : step.state === 'DONE' ? 'completed' : 'unknown';
  const title = titleCase(name || string(step.step_type) || 'Antigravity step');
  const duration = step['duration_seconds'];
  const file = string(params['TargetFile'] ?? params['FilePath'] ?? params['path']);
  return { id: turnId + '-step-' + randomUUID(), turnId, kind, title, status,
    text: antigravityDetails(step.text ?? step['summary'] ?? record(error)['message'] ?? error ?? title),
    ...(command ? { command: antigravityDetails(command) } : {}),
    ...(fileChange && file ? { changes: [{ path: file.slice(0, 1000), kind: /delete/.test(type) ? 'delete' : 'update' }] } : {}),
    ...(input !== undefined ? { arguments: antigravityDetails(input) } : {}),
    ...(output !== undefined ? { output: antigravityDetails(output) } : {}),
    ...(typeof duration === 'number' && Number.isFinite(duration) && duration >= 0 ? { durationMs: Math.round(duration * 1000) } : {}),
    debug: antigravityDetails(step) };
}

function eventActivity(turnId: string, eventName: string, event: AntigravityStreamEvent): DashboardCliSessionMessage | undefined {
  if (/^(?:user|result)$/i.test(eventName)) return undefined;
  const error = event.error ?? event['error_message'];
  const failed = /error|fail|reject/i.test(eventName) || error !== undefined;
  const title = eventName === 'init' ? 'Antigravity session initialized' : titleCase(eventName);
  const text = antigravityDetails(record(error)['message'] ?? error ?? event.message ?? event['text'] ?? title);
  return { id: turnId + '-event-' + randomUUID(), turnId, kind: failed ? 'error' : 'tool-call', title, text,
    status: failed ? 'failed' : 'completed', debug: antigravityDetails(event) };
}

export class AntigravityTurnCancelledError extends Error {
  constructor() { super('Antigravity turn was stopped.'); }
}

function store() {
  const state = getSqliteStateStore();
  if (!state) throw new Error('Antigravity session storage is unavailable.');
  return state;
}

function saved(id: string): SavedSession | undefined {
  return validId(id) ? getSqliteStateStore()?.get<SavedSession>(scope(), id.toLowerCase()) : undefined;
}

function requireSession(id: string): SavedSession {
  const session = saved(id);
  if (!session) throw new Error('This Antigravity session could not be found. Refresh and try again.');
  return session;
}

const sessionKey = (id: string) => `${scope()}:${id}`;
export const isAntigravitySession = (id: string) => !!saved(id);
export const antigravityInitialPrompt = (id: string) => requireSession(id).firstPrompt;
/** Returns the login that rejected the latest turn, for combined quota availability only. */
export function antigravityQuotaRejectedLogin(id: string): string | undefined {
  const conversation = providerConversation(id);
  return conversation?.deleted ? undefined : saved(conversation?.activeId ?? id)?.quotaRejectedLoginId;
}

function alive(pid: number | undefined): boolean {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** Keep this build's Manager tools available to Antigravity. A chat never fails because of this optional step. */
async function ensureAntigravityManagerMcp(executable: string): Promise<void> {
  try {
    await setupMcpClient('antigravity', { executable, node: await resolveNodeExecutable(),
      script: path.resolve(__dirname, '../../tools/codex-manager-mcp.mjs'), storageRoot: getCodexManagerStorageRoot() });
  } catch (error) { console.warn('[codexManager] Antigravity MCP setup did not finish; the chat continues without Manager tools', error); }
}

export function readAntigravitySession(id: string): DashboardCliSessionSummary | undefined {
  const entry = saved(id);
  if (!entry) return undefined;
  const turn = active.get(sessionKey(entry.summary.id));
  const running = !!turn;
  const elsewhere = entry.ownerPid !== process.pid && alive(entry.ownerPid);
  const preference = readCodexSessionPreferences(getCodexHome(), [entry.summary.id]).get(entry.summary.id);
  return withSessionInitiator({ ...entry.summary, status: running || elsewhere ? 'running' : 'idle', statusError: undefined,
    steerTurnId: turn?.id, runningSince: turn?.startedAt ?? (elsewhere ? entry.summary.runningSince : undefined), locked: elsewhere,
    stopped: !running && entry.summary.stopped,
    canStop: running, runningBy: running ? 'Codex Manager' : elsewhere ? 'another Manager process' : undefined,
    interrupted: !running && !elsewhere && (entry.summary.interrupted || entry.summary.status === 'running'),
    autoResumeEnabled: preference?.autoResume ?? entry.summary.autoResumeEnabled !== false,
    queueEnabled: preference?.queue === true, queuePriority: preference?.queue ? preference.priority ?? 3 : undefined,
    queueError: preference?.queue ? preference.queueError : undefined });
}

export function listAntigravitySessions(): DashboardCliSessionSummary[] {
  return (getSqliteStateStore()?.keys(scope()) ?? []).flatMap(id => readAntigravitySession(id) ?? []);
}

export function readAntigravityHistory(id: string, before?: string) {
  const session = requireSession(id);
  if (before !== undefined && (!/^\d{1,9}$/.test(before) || Number(before) > session.turns)) throw new Error('The Antigravity history cursor is invalid.');
  const end = before === undefined ? session.turns : Number(before);
  const start = Math.max(0, end - 60);
  const messages: DashboardCliSessionMessage[] = session.turns === 0
    ? [{ id: `initial-${id}`, role: 'user', text: session.firstPrompt }, ...(store().get<DashboardCliSessionMessage[]>(sessionKey(session.summary.id), '0') ?? [])]
    : [];
  for (let turn = start + 1; turn <= end; turn++) {
    const stored = store().get<DashboardCliSessionMessage[]>(sessionKey(session.summary.id), String(turn)) ?? [];
    for (const message of stored) {
      if (!message.debug?.includes('"sessionUpdate"')) { messages.push(message); continue; }
      let update: Record<string, unknown>;
      try { update = record(JSON.parse(message.debug)); } catch { messages.push(message); continue; }
      if (update['sessionUpdate'] === 'usage_update') continue;
      if (message.kind === 'tool-call' || message.kind === 'file-change') {
        const activity = antigravityAcpActivity(message.id, message.turnId ?? '', update);
        messages.push({ ...message, ...activity, arguments: undefined });
      } else messages.push(message);
    }
  }
  return { messages, olderThan: start ? String(start) : undefined, warnings: [] as string[] };
}

export function withIdleAntigravitySession<T>(id: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  return runCrossWindowExclusive(sessionKey(id.toLowerCase()), 'Antigravity session', work);
}

export async function mutateAntigravitySession(id: string, action: 'rename' | 'archive' | 'restore' | 'delete', title?: string): Promise<void> {
  id = id.toLowerCase();
  await withIdleAntigravitySession(id, () => {
    const entry = requireSession(id);
    if (action === 'delete') {
      store().transaction(() => {
        for (const key of store().keys(sessionKey(id))) store().set(sessionKey(id), key, undefined);
        store().set(scope(), id, undefined);
      });
      return Promise.resolve();
    }
    if (action === 'rename') {
      const name = title?.trim().replace(/\s+/g, ' ');
      if (!name || name.length > 160) throw new Error('Enter a session name of 1–160 characters.');
      entry.summary.title = name;
    } else entry.summary.archived = action === 'archive';
    entry.summary.updatedAt = new Date().toISOString();
    store().set(scope(), id, entry);
    return Promise.resolve();
  });
}

export async function forkAntigravitySession(id: string): Promise<string> {
  assertRuntimeModuleEnabled('antigravity');
  return withIdleAntigravitySession(id, async lease => {
    const source = requireSession(id);
    if (source.summary.archived || !source.nativeId || !source.summary.projectPath) throw new Error('Open a saved Antigravity session before forking.');
    const executable = await resolveAntigravityCli();
    if (!executable) throw new Error('Install the Antigravity CLI on this host before forking.');
    const signal = AbortSignal.any([lease, AbortSignal.timeout(55_000)]);
    const cwd = source.summary.projectPath;
    const child = spawn(executable, ['acp'], { cwd, signal, windowsHide: true, stdio: 'pipe', ...(executable.toLowerCase().endsWith('.cmd') ? { shell: true } : {}) });
    child.stderr.resume();
    child.on('error', () => undefined);
    child.stdin.on('error', () => undefined);
    try {
      const result = await runAntigravityAcpTurn({ child, signal, cwd, fork: source.nativeId });
      const nativeId = string(result['sessionId']);
      if (!validId(nativeId) || nativeId === source.nativeId) throw new Error('Antigravity did not confirm a new fork.');
      const fork = randomUUID();
      const summary: DashboardCliSessionSummary = { ...source.summary, id: fork, title: source.summary.title.slice(0, 153) + ' (fork)',
        status: 'idle', runningSince: undefined, interrupted: false, stopped: false, updatedAt: new Date().toISOString() };
      store().transaction(() => {
        for (const key of store().keys(sessionKey(source.summary.id))) {
          store().set(sessionKey(fork), key, store().get(sessionKey(source.summary.id), key));
        }
        store().set(scope(), fork, { summary, nativeId, firstPrompt: source.firstPrompt, turns: source.turns } satisfies SavedSession);
      });
      return fork;
    } finally { if (child.exitCode === null && child.signalCode === null) child.kill(); }
  });
}

export async function setAntigravityAccess(id: string, mode?: import('../domain/dashboard/types').DashboardCliSandboxMode, autoApprove?: boolean) {
  if (mode !== undefined && !['read-only', 'workspace-write', 'danger-full-access'].includes(mode)) throw new Error('Choose a valid Antigravity access mode.');
  if (autoApprove !== undefined && typeof autoApprove !== 'boolean') throw new Error('Choose a valid Antigravity approval setting.');
  if (mode === undefined && autoApprove === undefined) throw new Error('Choose permissions or an approval policy.');
  const turn = active.get(sessionKey(id.toLowerCase()));
  if (turn && !mode && autoApprove !== undefined && turn.updateApproval) {
    const access = turn.updateApproval(autoApprove);
    autoApprovePendingCodexPrompts(id);
    return access;
  }
  if (turn) throw new Error('Stop the current Antigravity turn before changing these permissions.');
  await withIdleAntigravitySession(id, () => {
    const entry = requireSession(id);
    const saved = entry.summary.access;
    const sandboxMode = mode ?? saved?.mode ?? entry.summary.sandboxMode ?? 'danger-full-access';
    const approvalPolicy = autoApprove === undefined ? saved?.approvalPolicy ?? 'never' : autoApprove ? 'never' : 'on-request';
    entry.summary = { ...entry.summary, sandboxMode, access: { ...saved, mode: sandboxMode, approvalPolicy, updatedAt: Date.now() } };
    store().set(scope(), id, entry);
    return Promise.resolve();
  });
  return requireSession(id).summary.access;
}

export async function startAntigravitySession(options: TurnOptions): Promise<string> {
  assertRuntimeModuleEnabled('antigravity');
  const id = randomUUID();
  const cwd = await realpath(options.projectPath || process.cwd());
  const initialMode = options.sandboxMode ?? 'danger-full-access';
  const initialAccess: CodexSessionAccess = { mode: initialMode, approvalPolicy: options.autoApprove === false ? 'on-request' : 'never', updatedAt: Date.now() };
  const entry: SavedSession = { firstPrompt: options.text, turns: 0, summary: { id, projectPath: cwd, provider: 'antigravity',
    title: options.text.trim().split(/\r?\n/, 1)[0]?.slice(0, 160) || 'New Antigravity chat', status: 'idle', archived: false, goal: null,
    model: options.model, reasoningEffort: options.reasoningEffort, sandboxMode: initialMode, access: initialAccess, updatedAt: new Date().toISOString() } };
  store().set(scope(), id, entry);
  recordSessionInitiator(id);
  const work = runTurn(entry, options, () => undefined);
  options.onCreated?.(id);
  void work.catch(error => {
    if (entry.turns > 0 || active.has(sessionKey(id))) return;
    const message = error instanceof Error ? error.message : String(error);
    entry.summary = { ...entry.summary, status: 'idle', interrupted: true, updatedAt: new Date().toISOString() };
    store().transaction(() => {
      store().set(scope(), id, entry);
      store().set(sessionKey(id), '0', [{ id: `${id}-startup-error`, kind: 'error', status: 'failed', text: message }]);
    });
    recordPersistentEvent('error', 'antigravity', 'Antigravity turn failed to start', undefined, error);
  });
  return id;
}

export async function sendAntigravityMessage(id: string, options: TurnOptions): Promise<void> {
  assertRuntimeModuleEnabled('antigravity');
  await runTurn(requireSession(id), options, () => options.onStarted?.());
}

/** Antigravity's stream process accepts one prompt per turn. Queue a follow-up instead of losing it. */
export async function steerAntigravityMessage(id: string, options: TurnOptions & { expectedTurnId: string }): Promise<void> {
  const key = sessionKey(id.toLowerCase());
  const turn = active.get(key);
  if (!turn) throw new Error('No Antigravity turn is running. Use send to continue this session.');
  if (turn.controller.signal.aborted || options.expectedTurnId !== turn.id) throw new Error('This Antigravity turn has changed. Refresh before sending the follow-up.');
  const prepared = prepareChatInput(options.text, options.attachments);
  if (prepared.attachments.length) throw new Error('Antigravity cannot queue image steering while a turn is running. Send the follow-up after this turn finishes.');
  const text = prepared.text.trim();
  if (!text) throw new Error('Write a follow-up before steering the Antigravity turn.');
  if ([...turn.queued, text].join('\n\n').length > 64_000) throw new Error('Queued Antigravity follow-ups exceed 64,000 characters.');
  turn.queued.push(text);
}

export async function stopAntigravitySession(id: string, expectedTurnId?: string): Promise<void> {
  const turn = active.get(sessionKey(id.toLowerCase()));
  if (!turn || (expectedTurnId && expectedTurnId !== turn.id)) throw new Error('This Antigravity turn is no longer active. Refresh the session.');
  turn.controller.abort(new AntigravityTurnCancelledError());
  await turn.done;
}

async function runTurn(initial: SavedSession, options: TurnOptions, onAccepted: () => void): Promise<void> {
  const id = initial.summary.id;
  const key = sessionKey(id);
  if (active.has(key)) throw new Error('This Antigravity session is already running.');
  let markDone!: () => void;
  const done = new Promise<void>(resolve => { markDone = resolve; });
  const turn: ActiveTurn = { id: randomUUID(), queued: [], controller: new AbortController(), done, startedAt: Date.now() };
  active.set(key, turn);
  try {
    await withIdleAntigravitySession(id, async lease => {
      let request = options;
      for (;;) {
        await executeTurn(initial, request, onAccepted, lease, turn);
        if (!turn.queued.length || turn.controller.signal.aborted) break;
        request = { text: turn.queued.splice(0).join('\n\n'), projectPath: initial.summary.projectPath };
        turn.id = randomUUID();
        turn.startedAt = Date.now();
        turn.updateApproval = undefined;
        onAccepted = () => undefined;
      }
    });
  } finally {
    active.delete(key);
    markDone();
  }
}

export const invalidAntigravityMedia = /(?:INVALID_ARGUMENT|code 400).*?(?:file or media data|malformed (?:file|media))|Antigravity rejected file or media data/is;
async function executeTurn(initial: SavedSession, options: TurnOptions, onAccepted: () => void, lease: AbortSignal, turn: ActiveTurn): Promise<void> {
    const id = initial.summary.id;
    const entry = initial.turns ? requireSession(id) : initial;
    const { controller, id: turnId } = turn;
    controller.signal.throwIfAborted();
    if (entry.summary.archived) throw new Error('Restore this Antigravity session before sending.');
    const cwd = entry.summary.projectPath!;
    if (options.projectPath && await realpath(options.projectPath) !== cwd) throw new Error('This Antigravity session belongs to another project.');
    if (!(await stat(cwd)).isDirectory()) throw new Error('The Antigravity project folder is unavailable.');
    const model = options.model ?? entry.summary.model;
    const reasoningEffort = options.reasoningEffort ?? entry.summary.reasoningEffort;
    const sandboxMode = options.sandboxMode ?? entry.summary.sandboxMode ?? 'danger-full-access';
    let autoApprove = options.autoApprove ?? (entry.summary.access?.approvalPolicy ? entry.summary.access.approvalPolicy === 'never' : true);
    nativeAntigravityModel(model);
    const prepared = prepareChatInput(options.text, options.attachments);
    if (!prepared.text || prepared.text.length > 64_000) throw new Error('Write an Antigravity message of 1–64,000 characters.');
    const images = prepared.attachments.filter(file => file.kind === 'image');
    const executable = await resolveAntigravityCli();
    if (!executable) throw new Error('Install the Antigravity CLI (agy) on this host, then sign in with agy login.');
    const loginId = await prepareProviderTurn('antigravity', () => listAntigravitySessions().some(session => session.id !== id && session.status === 'running'), model);
    const slug = await resolveAntigravityTurnModel(model, reasoningEffort);
    await ensureAntigravityManagerMcp(executable);
    const startup = new AbortController();
    const abortStartup = () => startup.abort(options.signal?.reason);
    options.signal?.throwIfAborted();
    options.signal?.addEventListener('abort', abortStartup, { once: true });
    const signal = AbortSignal.any([controller.signal, lease, startup.signal]);
    const key = sessionKey(id);
    const prompt: DashboardCliSessionMessage = { id: `${turnId}-user`, turnId, role: 'user', text: options.text.trim(),
      textAttachments: readChatTextAttachments(prepared.text) };
    const response: DashboardCliSessionMessage = { id: `${turnId}-assistant`, turnId, role: 'assistant', text: '' };
    const activities = new Map<string, DashboardCliSessionMessage>();
    const remember = (key: string, message: DashboardCliSessionMessage) => {
      const prior = activities.get(key);
      const item = prior ? { ...prior, ...message, id: prior.id } : message;
      if (!prior && activities.size >= 300) activities.delete(activities.keys().next().value!);
      activities.set(key, item);
      if (accepted) { touchActivity(); publish(item); }
    };
    const listeners = new Set<(method: string, params: unknown) => void>();
    const emit = (method: string, fields: object) => { for (const listener of listeners) listener(method, { ...fields, threadId: id, turnId }); };
    const publish = (message: DashboardCliSessionMessage) => emit('item/completed', { item: { id: message.id, message: { ...message } } });
    const live = reserveCodexSessionLive('antigravity');
    let accepted = false, nativeId = entry.nativeId, result: Record<string, unknown> | undefined;
    // A provider-side tool can leave an unreadable media part in a native transcript.
    // Recover only on the next explicit message. Never replay a tool or a failed turn automatically.
    const previous = entry.turns ? store().get<DashboardCliSessionMessage[]>(key, String(entry.turns)) : undefined;
    const recoverText = nativeId && previous?.some(m => m.kind === 'error' && invalidAntigravityMedia.test(m.text));
    if (recoverText) nativeId = undefined;
    let lastActivityAt = 0;
    const touchActivity = () => {
      if (!accepted || Date.now() - lastActivityAt < 1000) return;
      lastActivityAt = Date.now();
      entry.summary.updatedAt = new Date(lastActivityAt).toISOString();
      store().set(scope(), id, entry);
    };
    let stderr = '', failure: Error | undefined, blockedNotice = '';
    let child: ChildProcessWithoutNullStreams | undefined;
    let exited: Promise<{ code: number | null; error?: Error }> | undefined;
    let timer: NodeJS.Timeout | undefined, responseTimer: NodeJS.Timeout | undefined, turnTimer: NodeJS.Timeout | undefined;
    const armResponseTimeout = () => {
      clearTimeout(responseTimer);
      responseTimer = setTimeout(() => {
        const visibleId = providerConversation(id)?.id ?? id;
        if (listPendingCodexAppServerPrompts().some(request => request.threadId === visibleId)) { armResponseTimeout(); return; }
        startup.abort(new Error('Antigravity reported no turn progress for 5 minutes. Check the saved conversation before retrying.'));
      }, ANTIGRAVITY_RESPONSE_TIMEOUT_MS);
    };
    const persist = (messages: DashboardCliSessionMessage[]) => store().transaction(() => {
      store().set(key, String(entry.turns), messages);
      store().set(scope(), id, entry);
    });
    const updateUsage = (usage: ReturnType<typeof antigravityUsage>) => {
      const values = Object.fromEntries(Object.entries(usage).filter(([, value]) => value !== undefined));
      if (!Object.keys(values).length) return;
      const tokenUsage = entry.summary.tokenUsage = { ...entry.summary.tokenUsage, ...values };
      emit('thread/tokenUsage/updated', { tokenUsage: { modelContextWindow: tokenUsage.contextWindow,
        last: { totalTokens: tokenUsage.contextTokens }, total: { inputTokens: tokenUsage.input, cachedInputTokens: tokenUsage.cachedInput,
          outputTokens: tokenUsage.output, reasoningOutputTokens: tokenUsage.reasoningOutput, totalTokens: tokenUsage.total } } });
    };
    const accept = () => {
      if (accepted || !nativeId) return;
      entry.nativeId = nativeId;
      entry.turns++;
      entry.ownerPid = process.pid;
      const access: CodexSessionAccess = { mode: sandboxMode, approvalPolicy: autoApprove ? 'never' : 'on-request', updatedAt: Date.now() };
      entry.summary = { ...entry.summary, model, reasoningEffort, sandboxMode, access, status: 'running', steerTurnId: turnId, runningSince: Date.now(), updatedAt: new Date().toISOString(), interrupted: false, stopped: false };
      delete entry.quotaRejectedLoginId;
      persist([prompt]);
      accepted = true;
      clearTimeout(timer);
      armResponseTimeout();
      options.signal?.removeEventListener('abort', abortStartup);
      live.attach(id, { onNotification: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, onDisconnect: () => () => undefined }, raw => {
        const turns = record(record(raw)['thread'])['turns'] as { items?: { message?: DashboardCliSessionMessage }[] }[] | undefined;
        return turns?.[0]?.items?.flatMap(item => item.message ?? []) ?? [];
      });
      live.started(turnId);
      publish(prompt);
      for (const activity of activities.values()) publish(activity);
      onAccepted();
    };
    try {
      store();
      let text = await materializeChatAttachments(prepared.text, prepared.attachments, cwd, signal, { home: getCodexHome(), sessionId: id });
      signal.throwIfAborted();
      if (recoverText) {
        const history = readAntigravityHistory(id).messages.filter(m => m.role === 'user' || m.role === 'assistant')
          .map(m => [m.role, m.text]);
        text = 'The previous Antigravity conversation rejected media. Use this prior transcript as context only. Check the current files before repeating any work.\n' +
          JSON.stringify(history).slice(-48_000) + '\nCurrent message:\n' + text;
        remember('recovery', { id: turnId + '-recovery', turnId, kind: 'tool-call', status: 'completed', text: 'Resumed in a fresh Antigravity conversation using saved text history.' });
      }
      const useAcp = !autoApprove || sandboxMode === 'read-only' || images.length > 0;
      const mode = sandboxMode === 'read-only' ? 'plan' : sandboxMode === 'workspace-write' ? 'accept-edits' : undefined;
      const args = useAcp ? ['acp'] : ['--input-format', 'stream-json', '--output-format', 'stream-json', '--print-timeout', '30m', '--disable-slash-commands', '--model', slug, ...(mode ? ['--mode', mode] : [])];
      if (sandboxMode === 'read-only') args.push('--sandbox');
      if (!useAcp && autoApprove) args.push('--dangerously-skip-permissions');
      if (!useAcp && nativeId) args.push('--conversation', nativeId);
      child = spawn(executable, args, { cwd, signal, windowsHide: true, stdio: 'pipe', ...(executable.toLowerCase().endsWith('.cmd') ? { shell: true } : {}) });
      const processHandle = child;
      exited = new Promise(resolve => {
        let error: Error | undefined;
        processHandle.on('error', reason => { error = reason; });
        processHandle.once('close', code => resolve({ code, error }));
      });
      turn.updateApproval = useAcp ? enabled => {
        const access: CodexSessionAccess = { mode: sandboxMode, approvalPolicy: enabled ? 'never' : 'on-request', updatedAt: Date.now() };
        entry.summary = { ...entry.summary, access };
        store().set(scope(), id, entry);
        autoApprove = enabled;
        return access;
      } : undefined;
      timer = setTimeout(() => startup.abort(new Error('Antigravity did not confirm the message. Check the provider before retrying.')), 60_000);
      turnTimer = setTimeout(() => startup.abort(new Error('Antigravity reached the 30-minute turn limit. Check the saved conversation before retrying.')), 30 * 60_000);
      child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
      child.stdin.on('error', () => { /* The process exit or result reports a rejected request. */ });
      if (useAcp) {
        const final = await runAntigravityAcpTurn({ child, signal, threadId: id, nativeId, cwd, model: slug, mode: sandboxMode, autoApprove: () => autoApprove, text, images,
          ready: reportedId => { nativeId = reportedId; accept(); },
          update: update => {
            armResponseTimeout();
            const type = string(update['sessionUpdate']);
            if (type === 'user_message_chunk') return;
            if (type === 'usage_update') { updateUsage(antigravityUsage(update)); return; }
            if (['available_commands_update', 'current_mode_update', 'config_option_update', 'session_info_update'].includes(type)) return;
            const content = record(update['content']);
            if (type === 'agent_message_chunk' && typeof content['text'] === 'string') {
              response.text = (response.text + content['text']).slice(0, 200_000);
              touchActivity();
              publish(response);
              return;
            }
            const key = string(update['toolCallId'] ?? update['messageId'] ?? update['planId']) ||
              (type === 'agent_thought_chunk' ? 'thought' : type === 'plan' || type === 'plan_update' ? 'plan' : randomUUID());
            const message = antigravityAcpActivity(turnId + '-' + randomUUID(), turnId, update);
            const previous = activities.get('acp:' + key);
            if (type === 'agent_thought_chunk' && previous) message.text = (previous.text + message.text).slice(0, 12_000);
            if (type === 'tool_call_update' && previous) {
              if (!update['title']) message.title = previous.title;
              if (!update['kind'] && !message.changes?.length) message.kind = previous.kind;
              if (!update['status']) message.status = previous.status;
              if (message.text === 'tool call update') message.text = previous.text;
            }
            remember('acp:' + key, message);
          }
        });
        if (final['stopReason'] === 'cancelled') throw new AntigravityTurnCancelledError();
        if (final['stopReason'] !== 'end_turn') throw new Error('Antigravity stopped before completing the turn (' + (string(final['stopReason']) || 'unknown') + ').');
        // The completed ACP response confirms the turn. The process remains an ACP server until closed.
        result = { status: 'SUCCESS', usage: final['usage'] };
        if (child.exitCode === null && child.signalCode === null) child.kill();
      } else {
      child.stdin.end(`${JSON.stringify({ event: 'user', message: { content: text } })}\n`);
      const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
      for await (const line of lines) {
        if (!line.trim()) continue;
        if (line.length > 2_000_000) throw new Error('Antigravity returned an oversized event.');
        const event = record(JSON.parse(line)) as AntigravityStreamEvent;
        const step = record(event['step_update']);
        const payload = record(event['result']);
        const reportedId = string(event['conversation_id'] ?? step['conversation_id'] ?? payload['conversation_id']);
        if (reportedId) {
          if (!validId(reportedId) || (nativeId && nativeId !== reportedId)) throw new Error('Antigravity reported an unexpected conversation ID.');
          nativeId = reportedId;
        }
        const eventName = string(event['event'] ?? event['type'] ?? step['step_type'] ?? 'event');
        if (eventName === 'step_update') {
          if (step['step_type'] === 'user_input' && step['state'] === 'DONE') accept();
          if (accepted && typeof step['step_type'] === 'string' && step['step_type'] !== 'user_input') armResponseTimeout();
          const delta = typeof step['text_delta'] === 'string' ? step['text_delta'] : step['text'];
          if (accepted && step['step_type'] === 'agent_response' && typeof delta === 'string') {
            response.text = (response.text + delta).slice(0, 200_000);
            touchActivity();
            publish(response);
          }
          if (accepted && step['step_type'] !== 'agent_response' && step['step_type'] !== 'user_input') {
            const activity = stepActivity(turnId, step);
            const nativeStepId = step['step_index'] ?? step['step_id'] ?? step['id'];
            const activityKey = typeof nativeStepId === 'number' || typeof nativeStepId === 'string' ? nativeStepId : activity.id;
            remember(`step:${activityKey}`, activity);
          }
        }
        if (eventName === 'result') {
          result = payload;
          if (payload['status'] === 'SUCCESS') accept();
        }
        if (eventName !== 'step_update' && eventName !== 'result') {
          const activity = eventActivity(turnId, eventName, event);
          if (activity) remember(activity.id, activity);
        }
      }
      }
      const outcome = await exited;
      signal.throwIfAborted();
      clearTimeout(responseTimer);
      clearTimeout(turnTimer);
      if (outcome.error) throw outcome.error;
      if (result?.['status'] === 'CANCELED') throw new AntigravityTurnCancelledError();
      if (!accepted || (!useAcp && outcome.code !== 0) || result?.['status'] !== 'SUCCESS') {
        throw new Error(antigravityDetails(result?.['error'] ?? (stderr.trim() || 'Antigravity exited before confirming a response (' + (string(result?.['status']) || 'no result') + ').'), 2000));
      }
      const structured = result['structured_output'];
      response.text = structured === undefined ? string(result['response']).slice(0, 200_000) || response.text
        : '~~~~json\n' + JSON.stringify(structured, undefined, 2).slice(0, 199_980) + '\n~~~~';
      if (!response.text.trim()) throw new Error('Antigravity finished without an assistant response. Check the saved conversation before retrying.');
      publish(response);
      updateUsage(antigravityUsage(result));
      entry.summary.nativeQuota = await discoverAntigravityQuota();
      recordProviderQuota('antigravity', loginId, entry.summary.nativeQuota);
      blockedNotice = stderr.split(/\r?\n/).filter(line => /denied|requires approval/i.test(line)).join('\n').slice(0, 1600);
    } catch (error) {
      failure = signal.aborted && signal.reason instanceof Error ? signal.reason : error instanceof Error ? error : new Error(String(error));
      if (invalidAntigravityMedia.test(failure.message)) {
        failure = new Error(images.length
          ? 'Antigravity rejected the attachment (code 400). Remove it or attach a new copy.'
          : 'Antigravity rejected file or media data (code 400). Send another message to continue from saved text in a fresh conversation.');
      }
      if (!(failure instanceof AntigravityTurnCancelledError) && isCodexQuotaInterruption(failure.message)) {
        entry.quotaRejectedLoginId = loginId;
        if (!accepted) store().set(scope(), id, entry);
        markProviderQuotaRejected('antigravity', loginId, model);
      }
      throw failure;
    } finally {
      clearTimeout(timer);
      clearTimeout(responseTimer);
      clearTimeout(turnTimer);
      options.signal?.removeEventListener('abort', abortStartup);
      if (child && child.exitCode === null && child.signalCode === null) child.kill();
      for (const activity of activities.values()) if (activity.status === 'inProgress') { activity.status = failure ? 'interrupted' : 'unknown'; publish(activity); }
      try {
        await exited;
        if (accepted) {
          const stopped = failure instanceof AntigravityTurnCancelledError;
          entry.ownerPid = undefined;
          entry.summary = { ...entry.summary, status: 'idle', steerTurnId: undefined, runningSince: undefined, interrupted: !!failure, stopped, updatedAt: new Date().toISOString() };
          const notice = stopped ? undefined : failure?.message || blockedNotice;
          const messages = [prompt, ...activities.values(), ...(response.text ? [response] : [])];
          if (notice) messages.push({ id: `${turnId}-notice`, turnId, kind: failure ? 'error' : 'tool-call', status: failure ? 'failed' : 'completed', text: notice });
          if (turn.queued.length && failure) messages.push({ id: turnId + '-unsent', turnId, kind: 'tool-call', status: 'interrupted',
            text: 'Follow-up was not sent because the turn ended early.\n' + turn.queued.join('\n\n') });
          persist(messages);
          live.finish(stopped ? 'cancelled' : failure ? 'failed' : 'completed', stopped ? undefined : failure?.message);
          if (notice && !failure) publish(messages[messages.length - 1]!);
          if (failure && !stopped) recordPersistentEvent('error', 'antigravity', 'Antigravity turn failed', undefined, failure);
          else if (blockedNotice) recordPersistentEvent('warning', 'antigravity', 'Antigravity skipped tools requiring approval');
        }
      } finally { live.dispose(); }
    }
}
