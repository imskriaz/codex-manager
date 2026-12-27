import { CODEX_GOAL_CONTINUE_PROMPT } from "../src/domain/codexSessionState";
import { mkdtemp, realpath, mkdir, rm, writeFile, appendFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import * as vscode from "vscode";
import { isRuntimeModuleEnabled } from '../src/infrastructure/config/extensionSettings';
import { CodexAppServerDisconnectedError } from "../src/services/codexAppServerRpc";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ open: vi.fn(), spawn: vi.fn() }));
vi.mock("child_process", async (original) => ({ ...await original<typeof import("child_process")>(), spawn: mocks.spawn }));
vi.mock("../src/services/codexAppServerRpc", () => ({ CodexAppServerRpc: { open: mocks.open }, CodexAppServerTurnInterruptedError: class extends Error {}, CodexAppServerDisconnectedError: class extends Error {} }));
import { readCodexCliComposerConfig, setCodexSessionAccess, observeRunningCodexSession, readCodexCliSessionSummary, startCodexCliSession, sendCodexCliSessionMessage, cancelCodexCliSessionTurn, readNewCodexCliSessionSummary, steerCodexCliSessionTurn, resumeCodexSessionGoal, setCodexSessionGoalStatus, renameCodexCliSession, archiveCodexCliSession, unarchiveCodexCliSession, deleteCodexCliSession, clearCodexSessionGoal, withCodexSessionMaintenance } from "../src/services/codexSessionResume";
import { getCodexSessionLiveState } from "../src/services/codexSessionLive";
import { listPendingCodexAppServerPrompts, respondCodexAppServerPrompt } from '../src/services/codexAppServerPrompts';
import { resumeCodexSessionWork } from '../src/services/codexSessionRecovery';
import { updateNativeCodexSessionAccess, cancelNativeCodexSessionTurn, getNativeCodexSessionTurnId, getNativeCodexSessionRunning, readNativeCodexSessionRunning, startNativeCodexSessionTurn, steerNativeCodexSessionTurn } from "../src/services/codexNativeSessionStatus";
import { subscribeDashboardRealtime } from "../src/services/dashboardRealtime";
import * as diagnostics from "../src/utils/persistentLog";
import { readCodexSessionPreferences, readCodexSessionTitleOverrides, writeCodexSessionPreference } from '../src/services/codexSessionPreferences';
import { configureSqliteStateStore, SqliteStateStore } from '../src/storage/sqliteState';
import { saveAccountIndex } from '../src/storage/sqliteAccounts';
import { loadCodexModels, testCodexModel, readCodexSkills, setCodexSessionAutoResume, setCodexSessionQueue } from '../src/services/codexSessionResume';
import { CodexSessionWriterConflictError, moveCodexCliSession, resolveRecordedSessionProject } from '../src/services/codexSessionResume';
import { sessionQuestionReply } from '../src/domain/sessionQuestions';
import { saveSessionStatus } from '../src/storage/sqliteSessions';

const id = "01a04882-d037-7a42-ad24-9afb61901199";
let root: string;
let preferenceStore: SqliteStateStore;
let previousHome: string | undefined;
function seedGoal(status: string) {
  const db = new DatabaseSync(path.join(root, "goals_1.sqlite"));
  try {
    db.exec("CREATE TABLE thread_goals(thread_id TEXT PRIMARY KEY, objective TEXT, status TEXT, time_used_seconds INTEGER)");
    db.prepare("INSERT INTO thread_goals VALUES (?, 'Finish this task', ?, 0)").run(id, status);
  } finally { db.close(); }
}
beforeEach(async () => {
  vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(false);
  vi.mocked(updateNativeCodexSessionAccess).mockReset().mockResolvedValue(false);
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "codex-native-start-")));
  preferenceStore = await SqliteStateStore.open(path.join(root, "manager.sqlite"));
  configureSqliteStateStore(preferenceStore);
  previousHome = process.env["CODEX_HOME"];
  process.env["CODEX_HOME"] = root;
  vi.stubEnv("CODEX_CLI_PATH", process.execPath);
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (_key: string, fallback?: unknown) => fallback, inspect: () => ({ globalValue: "app-server-stdio", workspaceValue: "cli" }) } as unknown as vscode.WorkspaceConfiguration);
});
afterEach(async () => {
  Reflect.deleteProperty(vscode.env, 'appHost');
  vi.unstubAllEnvs();
  if (previousHome === undefined) delete process.env["CODEX_HOME"]; else process.env["CODEX_HOME"] = previousHome;
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (_key: string, fallback?: unknown) => fallback } as vscode.WorkspaceConfiguration);
  vi.clearAllMocks();
  vi.mocked(startNativeCodexSessionTurn).mockReset().mockResolvedValue(false);
  vi.mocked(steerNativeCodexSessionTurn).mockReset().mockResolvedValue(false);
  vi.mocked(getNativeCodexSessionRunning).mockReturnValue(undefined);
  vi.mocked(getNativeCodexSessionTurnId).mockReturnValue(undefined);
  configureSqliteStateStore(undefined); preferenceStore.close();
  await rm(root, { recursive: true, force: true });
});

describe("native App Server new sessions", () => {
  it.each([true, false])('honors confirmed Auto approve = %s before a private turn with a new hook', async autoApprove => {
    const hook = { key: 'project.hook', currentHash: 'hash', sourcePath: path.join(root, 'hooks.json'), enabled: true, eventName: 'PreToolUse', handlerType: 'command', command: 'echo review' };
    let trusted = false;
    const rpc = {
      ownsPrivateProcess: true,
      request: vi.fn(async (method: string) => {
        if (method === 'hooks/list') return { data: [{ hooks: [{ ...hook, trustStatus: trusted ? 'trusted' : 'untrusted' }] }] };
        if (method === 'config/batchWrite') { trusted = true; return {}; }
        return { thread: { id }, permissions: ':danger-full-access', approvalPolicy: autoApprove ? 'never' : 'on-request' };
      }),
      onNotification: () => () => undefined,
      onServerRequest: () => () => undefined,
      close: vi.fn(),
      startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (turn: string) => void) => {
        expect(trusted).toBe(autoApprove);
        started('hook-turn');
      })
    };
    mocks.open.mockResolvedValue(rpc);
    const started = startCodexCliSession({ text: 'Start', projectPath: root, autoApprove });
    if (!autoApprove) {
      await vi.waitFor(() => expect(listPendingCodexAppServerPrompts().some(prompt => prompt.threadId === id)).toBe(true));
      expect(rpc.startAndWaitForTurn).not.toHaveBeenCalled();
      await respondCodexAppServerPrompt(listPendingCodexAppServerPrompts().find(prompt => prompt.threadId === id)!.id, 'decline');
    }
    await expect(started).resolves.toBe(id);
    expect(rpc.startAndWaitForTurn).toHaveBeenCalledOnce();
    expect(listPendingCodexAppServerPrompts().find(prompt => prompt.threadId === id)).toBeUndefined();
  });
  it.each(['confirmed', 'unconfirmed', 'running', 'unknown', 'queued', 'stale'] as const)('changes the native working folder only after an idle verified move (%s)', async scenario => {
    const destination = path.join(root, 'destination');
    await mkdir(destination);
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'session_index.jsonl'), JSON.stringify({ id, thread_name: 'Move me' }) + '\n');
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    const db = new DatabaseSync(path.join(root, 'state_5.sqlite'));
    db.exec('CREATE TABLE threads(id TEXT PRIMARY KEY,cwd TEXT,archived INTEGER)');
    db.prepare('INSERT INTO threads VALUES(?,?,0)').run(id, root);
    db.close();
    if (scenario === 'running') vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(true);
    if (scenario === 'unknown') vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(undefined);
    if (scenario === 'queued') writeCodexSessionPreference(root, id, { queue: true });
    const rpc = { request: vi.fn(async () => {
      if (scenario === 'confirmed') {
        const db = new DatabaseSync(path.join(root, 'state_5.sqlite'));
        try { db.prepare('UPDATE threads SET cwd=? WHERE id=?').run(destination, id); } finally { db.close(); }
      }
      return { thread: { id, cwd: destination } };
    }), close: vi.fn(), startAndWaitForTurn: vi.fn() };
    mocks.open.mockResolvedValue(rpc);
    const move = moveCodexCliSession(id, destination, scenario === 'stale' ? destination : root);
    if (scenario === 'confirmed') {
      expect(await move).toMatchObject({ id, projectPath: destination });
      expect(rpc.request).toHaveBeenCalledWith('thread/resume', { threadId: id, cwd: destination, excludeTurns: true }, 15_000);
      expect(await resolveRecordedSessionProject(id)).toBe(destination);
      expect(await readCodexCliSessionSummary(id)).toMatchObject({ projectPath: destination });
      expect(rpc.startAndWaitForTurn).not.toHaveBeenCalled();
      expect(rpc.close).toHaveBeenCalledOnce();
    } else {
      await expect(move).rejects.toThrow(scenario === 'unconfirmed' ? 'did not confirm' : scenario === 'queued' ? 'queue' : scenario === 'stale' ? 'different project' : 'idle');
      if (scenario !== 'unconfirmed') expect(rpc.request).not.toHaveBeenCalled();
      expect(await resolveRecordedSessionProject(id)).toBe(root);
    }
  });
  it('starts an independent native session while another startup is waiting and another turn is running', async () => {
    const ids = [id, '01a04882-d037-7a42-ad24-9afb61901200', '01a04882-d037-7a42-ad24-9afb61901201'];
    let acceptFirst!: () => void, finish!: () => void;
    const acceptance = new Promise<void>(resolve => { acceptFirst = resolve; });
    const completion = new Promise<void>(resolve => { finish = resolve; });
    const connections = ids.map((sessionId, index) => ({ request: vi.fn(async () => ({ thread: { id: sessionId }, sandbox: { type: 'readOnly' }, approvalPolicy: 'never' })), onServerRequest: () => () => undefined, onNotification: () => () => undefined, close: vi.fn(),
      startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { if (index === 0) await acceptance; started(`turn-${index}`); await completion; }) }));
    for (const rpc of connections) mocks.open.mockResolvedValueOnce(rpc);
    const first = startCodexCliSession({ text: 'First', projectPath: root, sandboxMode: 'read-only' });
    try {
      await vi.waitFor(() => expect(connections[0]!.startAndWaitForTurn).toHaveBeenCalled());
      await expect(startCodexCliSession({ text: 'Second', projectPath: root, sandboxMode: 'read-only' })).resolves.toBe(ids[1]);
      await expect(startCodexCliSession({ text: 'Third', projectPath: root, sandboxMode: 'read-only' })).resolves.toBe(ids[2]);
      expect(readNewCodexCliSessionSummary(ids[1]!)?.status).toBe('running');
      expect(readNewCodexCliSessionSummary(ids[2]!)?.status).toBe('running');
      expect(connections.every(rpc => !rpc.close.mock.calls.length)).toBe(true);
    } finally { acceptFirst(); finish(); await first; await vi.waitFor(() => expect(connections.every(rpc => rpc.close.mock.calls.length === 1)).toBe(true)); }
  });
  it('rejects a standalone access change for an unavailable session', async () => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    await expect(setCodexSessionAccess(id, 'workspace-write', false)).rejects.toThrow('This session is unavailable or archived');
    expect(mocks.open).not.toHaveBeenCalled();
  });
  it.each([['read-only', 'readOnly'], ['workspace-write', 'workspaceWrite']] as const)('preserves and changes the %s sandbox for later standalone turns', async (sandboxMode, type) => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    const listeners = new Set<(method: string, raw: unknown) => void>();
    let approvalPolicy = 'never';
    let sandboxType: string = type;
    const settings = () => ({ sandboxPolicy: { type: sandboxType }, approvalPolicy, ...(sandboxType === 'dangerFullAccess' ? { permissions: ':danger-full-access' } : {}) });
    const rpc = { request: vi.fn(async (method: string, params: Record<string, unknown>) => {
      if (method === 'thread/settings/update') {
        approvalPolicy = String(params['approvalPolicy'] ?? approvalPolicy);
        if (params['permissions'] === ':danger-full-access') sandboxType = 'dangerFullAccess';
        else if (params['sandboxPolicy']) sandboxType = (params['sandboxPolicy'] as { type: string }).type;
        for (const listener of listeners) listener('thread/settings/updated', { threadId: id, threadSettings: settings() });
      }
      return { thread: { id }, ...settings() };
    }), onNotification: (listener: (method: string, raw: unknown) => void) => { listeners.add(listener); return () => listeners.delete(listener); }, onServerRequest: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started?: (id: string) => void) => { started?.('restricted-turn'); }) };
    mocks.open.mockResolvedValue(rpc);
    await expect(startCodexCliSession({ text: 'Inspect', projectPath: root, sandboxMode })).resolves.toBe(id);
    expect(rpc.request).toHaveBeenCalledWith('thread/start', expect.objectContaining({ sandbox: sandboxMode }));
    expect(readNewCodexCliSessionSummary(id)?.access).toMatchObject({ mode: sandboxMode });
    await vi.waitFor(() => expect(rpc.close).toHaveBeenCalled());
    await sendCodexCliSessionMessage({ sessionId: id, text: 'Continue', projectPath: root });
    expect(await setCodexSessionAccess(id, undefined, false)).toMatchObject({ mode: sandboxMode });
    await sendCodexCliSessionMessage({ sessionId: id, text: 'Continue again', projectPath: root });
    expect(rpc.startAndWaitForTurn).toHaveBeenCalledTimes(3);
    for (const call of rpc.startAndWaitForTurn.mock.calls) expect(call[1]).toMatchObject({ sandboxPolicy: { type } });
    expect(JSON.stringify([...rpc.request.mock.calls, ...rpc.startAndWaitForTurn.mock.calls])).not.toMatch(/danger/i);
    await expect(setCodexSessionAccess(id, 'danger-full-access')).resolves.toMatchObject({ mode: 'danger-full-access', approvalPolicy: 'on-request' });
    await sendCodexCliSessionMessage({ sessionId: id, text: 'Use the new access', projectPath: root });
    expect(rpc.startAndWaitForTurn.mock.lastCall?.[1]).toMatchObject({ permissions: ':danger-full-access', approvalPolicy: 'on-request' });
    await expect(setCodexSessionAccess(id, sandboxMode)).resolves.toMatchObject({ mode: sandboxMode, approvalPolicy: 'on-request' });
    await sendCodexCliSessionMessage({ sessionId: id, text: 'Use restricted access again', projectPath: root });
    expect(rpc.startAndWaitForTurn.mock.lastCall?.[1]).toMatchObject({ sandboxPolicy: { type }, approvalPolicy: 'on-request' });
    expect(rpc.startAndWaitForTurn.mock.lastCall?.[1]).not.toHaveProperty('permissions');
  });
  it('saves an explicit Auto approve Off change for subsequent standalone continuations', async () => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'session_index.jsonl'), JSON.stringify({ id, thread_name: 'Approval toggle' }) + '\n');
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    let settings = { permissions: ':danger-full-access', approvalPolicy: 'never' };
    const listeners = new Set<(method: string, raw: unknown) => void>();
    const rpc = { request: vi.fn(async (method: string) => {
      if (method === 'thread/settings/update') {
        settings = { permissions: ':danger-full-access', approvalPolicy: 'on-request' };
        for (const listener of listeners) listener('thread/settings/updated', { threadId: id, threadSettings: settings });
      }
      return settings;
    }), onNotification: (listener: (method: string, raw: unknown) => void) => { listeners.add(listener); return () => listeners.delete(listener); }, onServerRequest: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async () => {}) };
    mocks.open.mockResolvedValue(rpc);
    expect(await setCodexSessionAccess(id, undefined, false)).toMatchObject({ profile: ':danger-full-access', approvalPolicy: 'on-request' });
    await sendCodexCliSessionMessage({ sessionId: id, text: 'Continue', projectPath: root });
    expect(rpc.startAndWaitForTurn).toHaveBeenCalledWith(id, expect.objectContaining({ permissions: ':danger-full-access', approvalPolicy: 'on-request' }), expect.any(Number), expect.any(Function));
  });
  it.each(['node', 'desktop'].flatMap(appHost => [undefined, true, false].map(autoApprove => ({ appHost, autoApprove }))))('uses Auto approve $autoApprove (default On) for fresh $appHost sessions across turns', async ({ appHost, autoApprove }) => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: appHost });
    const approvalPolicy = autoApprove === false ? 'on-request' : 'never';
    const rpc = { request: vi.fn(async () => ({ thread: { id }, permissions: ':danger-full-access', approvalPolicy })), onNotification: () => () => undefined, onServerRequest: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started('standalone-start'); }) };
    mocks.open.mockResolvedValue(rpc);
    await expect(startCodexCliSession({ text: 'Run', projectPath: root, autoApprove })).resolves.toBe(id);
    expect(rpc.request).toHaveBeenCalledWith('thread/start', { cwd: root, permissions: ':danger-full-access', approvalPolicy });
    expect(readNewCodexCliSessionSummary(id)?.access).toMatchObject({ profile: ':danger-full-access', approvalPolicy });
    await vi.waitFor(() => expect(rpc.close).toHaveBeenCalled());
    await sendCodexCliSessionMessage({ sessionId: id, text: 'Continue', projectPath: root });
    expect(rpc.startAndWaitForTurn.mock.calls.at(-1)?.[1]).toMatchObject({ permissions: ':danger-full-access', approvalPolicy });
  });
  it.each(['confirmed', 'rejected', 'storage-full'] as const)('confirms and saves standalone Full before resuming an old restricted session (%s)', async scenario => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), [
      { type: 'session_meta', payload: { id, cwd: root } },
      { type: 'turn_context', payload: { sandbox_policy: { type: 'workspaceWrite' }, approval_policy: 'on-request' } }
    ].map(row => JSON.stringify(row)).join('\n') + '\n');
    const full = { permissions: ':danger-full-access', approvalPolicy: 'never' };
    const restricted = { permissions: ':workspace', approvalPolicy: 'on-request' };
    const listeners = new Set<(method: string, raw: unknown) => void>();
    const rpc = { request: vi.fn(async (method: string) => {
      if (method === 'thread/resume') return scenario === 'storage-full' ? full : restricted;
      for (const listener of listeners) listener('thread/settings/updated', { threadId: id, threadSettings: scenario === 'rejected' ? restricted : full });
      return {};
    }), onNotification: (listener: (method: string, raw: unknown) => void) => { listeners.add(listener); return () => listeners.delete(listener); }, onServerRequest: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async () => {}) };
    mocks.open.mockResolvedValue(rpc);
    const write = scenario === 'storage-full' ? vi.spyOn(preferenceStore, 'set').mockImplementation(() => { throw new Error('storage full'); }) : undefined;
    try {
      const result = sendCodexCliSessionMessage({ sessionId: id, text: 'Continue', projectPath: root });
      if (scenario === 'confirmed') {
        await result;
        expect(rpc.startAndWaitForTurn).toHaveBeenCalledWith(id, expect.objectContaining(full), expect.any(Number), expect.any(Function));
      } else {
        await expect(result).rejects.toThrow(scenario === 'rejected' ? 'different permissions' : 'recovery storage could not save');
        expect(rpc.startAndWaitForTurn).not.toHaveBeenCalled();
      }
      expect(rpc.request).toHaveBeenCalledWith('thread/resume', { threadId: id, cwd: root, excludeTurns: true, ...full });
      expect(startNativeCodexSessionTurn).not.toHaveBeenCalled();
      expect(listeners.size).toBe(0);
    } finally { write?.mockRestore(); }
  });
  it('keeps a standalone Play continuation alive after acceptance and uses the standalone transport', async () => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'session_index.jsonl'), JSON.stringify({ id, thread_name: 'Recoverable' }) + '\n');
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), [
      { type: 'session_meta', payload: { id, cwd: root, source: 'cli' } },
      { type: 'event_msg', payload: { type: 'task_started', turn_id: 'old-turn' } },
      { type: 'event_msg', payload: { type: 'turn_aborted', turn_id: 'old-turn', reason: 'user cancelled' } }
    ].map(row => JSON.stringify(row)).join('\n') + '\n');
    let finish!: () => void;
    const completed = new Promise<void>(resolve => { finish = resolve; });
    const rpc = { request: vi.fn(async () => ({ permissions: ':danger-full-access', approvalPolicy: 'never' })), onNotification: () => () => undefined, onServerRequest: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started('play-turn'); await completed; }) };
    mocks.open.mockResolvedValue(rpc);
    try {
      expect(await resumeCodexSessionWork(id, undefined, 'automatic', 'private')).toBe('idle');
      expect(rpc.startAndWaitForTurn).not.toHaveBeenCalled();
      expect(await resumeCodexSessionWork(id, undefined, 'user', 'private')).toBe('continued');
      expect(mocks.open).toHaveBeenCalledWith(expect.anything(), root, expect.any(AbortSignal), process.platform === 'win32' ? 'websocket' : 'proxy');
      expect(rpc.close).not.toHaveBeenCalled();
      expect(rpc.startAndWaitForTurn).toHaveBeenCalledOnce();
    } finally { finish(); await vi.waitFor(() => expect(rpc.close).toHaveBeenCalled()); Reflect.deleteProperty(vscode.env, 'appHost'); }
  });
  it.each([undefined, 'danger-full-access'] as const)('starts Full sessions (%s) with a durable profile on the first and later turns', async sandboxMode => {
    let finish!: () => void;
    const completed = new Promise<void>(resolve => { finish = resolve; });
    const full = { thread: { id }, sandbox: { type: 'dangerFullAccess' }, activePermissionProfile: { id: ':danger-full-access' }, approvalPolicy: 'never' };
    const rpc = { request: vi.fn(async () => full), onServerRequest: () => () => undefined, onNotification: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started('full-start'); await completed; }) };
    mocks.open.mockResolvedValue(rpc);
    try {
      await expect(startCodexCliSession({ text: 'Start Full', projectPath: root, sandboxMode, autoApprove: true })).resolves.toBe(id);
      expect(rpc.request).toHaveBeenCalledExactlyOnceWith('thread/start', { cwd: root, permissions: ':danger-full-access', approvalPolicy: 'never' });
      const turn = rpc.startAndWaitForTurn.mock.calls[0]?.[1];
      expect(turn).toMatchObject({ permissions: ':danger-full-access' });
      expect(turn).not.toHaveProperty('sandboxPolicy');
      expect(readNewCodexCliSessionSummary(id)?.access).toMatchObject({ mode: 'danger-full-access', profile: ':danger-full-access', approvalPolicy: 'never' });
    } finally { finish(); await completed; await new Promise(resolve => setTimeout(resolve, 0)); }
    await sendCodexCliSessionMessage({ sessionId: id, text: 'Continue Full', projectPath: root });
    expect(rpc.request).toHaveBeenLastCalledWith('thread/resume', { threadId: id, cwd: root, excludeTurns: true, permissions: ':danger-full-access' });
    expect(rpc.startAndWaitForTurn.mock.calls.at(-1)?.[1]).toMatchObject({ permissions: ':danger-full-access', approvalPolicy: 'never' });
  });

  it.each(['workspace-write', 'read-only'] as const)('keeps explicitly selected %s sessions restricted', async sandboxMode => {
    const policy = { type: sandboxMode === 'read-only' ? 'readOnly' : 'workspaceWrite' };
    const rpc = { request: vi.fn(async () => ({ thread: { id }, sandbox: policy, approvalPolicy: 'on-request' })), onServerRequest: () => () => undefined, onNotification: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started('restricted-start'); }) };
    mocks.open.mockResolvedValue(rpc);
    await startCodexCliSession({ text: 'Stay restricted', projectPath: root, sandboxMode, autoApprove: false });
    expect(rpc.request).toHaveBeenCalledExactlyOnceWith('thread/start', { cwd: root, sandbox: sandboxMode, approvalPolicy: 'on-request' });
    expect(rpc.startAndWaitForTurn.mock.calls[0]?.[1]).toMatchObject({ sandboxPolicy: policy });
    expect(rpc.startAndWaitForTurn.mock.calls[0]?.[1]).not.toHaveProperty('permissions');
  });

  it.each(['workspace', 'offline', 'storage-full'])('does not start a turn when Full cannot be confirmed or saved (%s)', async failure => {
    const listeners = new Set<(method: string, raw: unknown) => void>();
    const initial = { thread: { id }, sandbox: { type: 'workspaceWrite' }, activePermissionProfile: { id: ':workspace' }, approvalPolicy: 'never' };
    const rpc = { request: vi.fn(async (method: string) => {
      if (method === 'thread/start') return failure === 'storage-full' ? { ...initial, sandbox: { type: 'dangerFullAccess' }, activePermissionProfile: { id: ':danger-full-access' } } : initial;
      if (failure === 'offline') throw new Error('Owner disconnected');
      for (const listener of listeners) listener('thread/settings/updated', { threadId: id, threadSettings: initial });
      return {};
    }), onServerRequest: () => () => undefined, onNotification: (listener: (method: string, raw: unknown) => void) => { listeners.add(listener); return () => listeners.delete(listener); }, close: vi.fn(), startAndWaitForTurn: vi.fn() };
    mocks.open.mockResolvedValue(rpc);
    const write = failure === 'storage-full' ? vi.spyOn(preferenceStore, 'set').mockImplementation(() => { throw new Error('storage full'); }) : undefined;
    try {
      await expect(startCodexCliSession({ text: 'Start Full', projectPath: root })).rejects.toThrow(failure === 'storage-full' ? 'recovery storage could not save' : failure === 'offline' ? 'Owner disconnected' : 'different permissions');
      expect(rpc.startAndWaitForTurn).not.toHaveBeenCalled();
      expect(rpc.close).toHaveBeenCalledOnce();
      expect(listeners.size).toBe(0);
    } finally { write?.mockRestore(); }
  });

  it('selects the Full profile when changing a native session without changing approvals', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'session_index.jsonl'), JSON.stringify({ id, thread_name: 'Full access session' }) + '\n');
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    const nativeAccess = await import('../src/services/codexNativeSessionStatus');
    vi.mocked(updateNativeCodexSessionAccess).mockImplementationOnce(async () => {
      vi.mocked(nativeAccess.getNativeCodexSessionAccess).mockReturnValue({ mode: 'danger-full-access', profile: ':danger-full-access', approvalPolicy: 'on-request', updatedAt: Date.now() });
      return true;
    });
    try {
      expect(await setCodexSessionAccess(id, 'danger-full-access')).toMatchObject({ mode: 'danger-full-access', profile: ':danger-full-access', approvalPolicy: 'on-request' });
      expect(updateNativeCodexSessionAccess).toHaveBeenCalledExactlyOnceWith(root, id, { permissions: ':danger-full-access' });
      expect(mocks.open).not.toHaveBeenCalled();
    } finally { vi.mocked(nativeAccess.getNativeCodexSessionAccess).mockReturnValue(undefined); }
  });

  it('defaults unconfigured resumed sessions to Full and keeps Full on later turns', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + "\n");
    const rpc = { request: vi.fn(async () => ({ sandboxPolicy: { type: 'dangerFullAccess' }, activePermissionProfile: { id: ':danger-full-access' } })), onServerRequest: () => () => undefined, onNotification: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started('full-turn'); }) };
    mocks.open.mockResolvedValue(rpc);
    await sendCodexCliSessionMessage({ sessionId: id, text: 'Continue', projectPath: root });
    expect(rpc.request).toHaveBeenCalledWith('thread/resume', expect.objectContaining({ permissions: ':danger-full-access' }));
    await sendCodexCliSessionMessage({ sessionId: id, text: 'Continue again', projectPath: root });
    for (const call of rpc.startAndWaitForTurn.mock.calls) expect(call[1]).toMatchObject({ permissions: ':danger-full-access' });
  });

  it('deletes a stored session without waiting for renderer IPC or project discovery', async () => {
    const db = new DatabaseSync(path.join(root, 'state_1.sqlite'));
    db.exec('CREATE TABLE threads(id TEXT PRIMARY KEY, archived INTEGER, rollout_path TEXT)');
    db.prepare('INSERT INTO threads VALUES(?,1,?)').run(id, path.join(root, 'archived_sessions', `rollout-${id}.jsonl`)); db.close();
    const rpc = { request: vi.fn(async () => ({})), close: vi.fn() }; mocks.open.mockResolvedValue(rpc);
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(undefined);
    vi.mocked(readNativeCodexSessionRunning).mockClear();
    await deleteCodexCliSession(id);
    expect(readNativeCodexSessionRunning).not.toHaveBeenCalled();
    expect(rpc.request).toHaveBeenCalledExactlyOnceWith('thread/delete', { threadId: id }, expect.any(Number));
    expect(mocks.open.mock.calls[0]?.[1]).toBe(root);
  });
  it('loads only enabled project skills, validates names, and closes discovery without starting a turn', async () => {
    const rpc = { request: vi.fn(async () => ({ data: [{ cwd: root, skills: [{ name: 'review', description: 'Review changes' }, { name: 'disabled', enabled: false }, { name: '<unsafe>' }, { name: 'review', description: 'Duplicate' }] }, { cwd: path.join(root, 'other'), skills: [{ name: 'other-project' }] }] })), close: vi.fn() };
    mocks.open.mockResolvedValue(rpc);
    expect(await readCodexSkills(root)).toEqual({ skills: [{ name: 'review', description: 'Review changes' }] });
    expect(rpc.request).toHaveBeenCalledExactlyOnceWith('skills/list', { cwds: [root], forceReload: true }, 10_000);
    expect(rpc.close).toHaveBeenCalledOnce();
    expect(startNativeCodexSessionTurn).not.toHaveBeenCalled();
  });
  it('keeps available skills visible when some skill files fail to load', async () => {
    mocks.open.mockResolvedValue({ request: async () => ({ data: [{ cwd: root, skills: [{ name: 'review' }], errors: [{ message: 'Unreadable skill' }] }] }), close: vi.fn() });
    expect(await readCodexSkills(root)).toMatchObject({ skills: [{ name: 'review' }], warning: expect.stringContaining('Some skills could not be loaded') });
  });
  it.each(['offline', 'malformed', 'home-changed'])('reports inconclusive skill discovery (%s)', async scenario => {
    const rpc = { request: vi.fn(async () => { if (scenario === 'offline') throw new Error('Offline'); return {}; }), close: vi.fn() };
    mocks.open.mockImplementation(async () => { if (scenario === 'home-changed') process.env.CODEX_HOME = path.join(root, 'other'); return rpc; });
    try { await expect(readCodexSkills(root)).rejects.toThrow(); expect(rpc.close).toHaveBeenCalledOnce(); }
    finally { process.env.CODEX_HOME = root; }
  });
  it.each([false, true])('switches between Auto Resume, off, and queue without losing uncertain starts (global %s)', globalEnabled => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === 'autoResumeEnabled' ? globalEnabled : fallback } as vscode.WorkspaceConfiguration);
    setCodexSessionAutoResume(id, true);
    expect(readCodexSessionPreferences(root, [id]).get(id)?.autoResume).toBe(globalEnabled ? undefined : true);
    setCodexSessionQueue(id, true, 2);
    expect(readCodexSessionPreferences(root, [id]).get(id)).toMatchObject({ autoResume: false, queue: true, priority: 2 });
    setCodexSessionAutoResume(id, false);
    expect(readCodexSessionPreferences(root, [id]).get(id)).toMatchObject({ autoResume: false, queue: false });
    setCodexSessionQueue(id, true, 3);
    setCodexSessionAutoResume(id, true);
    expect(readCodexSessionPreferences(root, [id]).get(id)?.autoResume).toBe(globalEnabled ? undefined : true);
    expect(readCodexSessionPreferences(root, [id]).get(id)?.queue).not.toBe(true);
    writeCodexSessionPreference(root, id, { queue: true, queueClaimId: 'uncertain', queueError: 'Review this start' });
    expect(() => setCodexSessionAutoResume(id, true)).toThrow('Review the previous queue attempt');
    setCodexSessionAutoResume(id, false);
    expect(readCodexSessionPreferences(root, [id]).get(id)).toMatchObject({ autoResume: false, queue: false, queueClaimId: 'uncertain', queueError: 'Review this start' });
  });

  it('supplies document uploads to Codex as private file references instead of image or binary inline input', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    const rpc = { request: vi.fn(async () => ({})), onServerRequest: () => () => undefined, onNotification: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started('document-turn'); }) };
    mocks.open.mockResolvedValue(rpc);
    await sendCodexCliSessionMessage({ sessionId: id, text: 'Read the document', projectPath: root, attachments: [{ id: 'report', name: 'report.pdf', kind: 'file', mimeType: 'application/pdf', data: 'data:application/pdf;base64,JVBERi0=', size: 5 }] });
    expect(rpc.startAndWaitForTurn).toHaveBeenCalledWith(id, expect.objectContaining({ input: [expect.objectContaining({ type: 'text', text: expect.stringContaining('attachment_paths') })] }), expect.any(Number), expect.any(Function));
    expect(JSON.stringify(rpc.startAndWaitForTurn.mock.calls)).not.toContain('JVBERi0=');
  });

  it('continues an active goal privately with a goal-preserving message and never contacts the native owner', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    seedGoal('active');
    const rpc = { request: vi.fn(async () => ({})), onServerRequest: () => () => undefined, onNotification: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started('private-goal-turn'); }) };
    mocks.open.mockResolvedValue(rpc);
    await resumeCodexSessionGoal({ id, title: 'Goal', status: 'idle', projectPath: root, goal: { objective: 'Finish', status: 'active' } }, undefined, 'automatic', true);
    expect(startNativeCodexSessionTurn).not.toHaveBeenCalled(); expect(rpc.startAndWaitForTurn).toHaveBeenCalledWith(id, expect.objectContaining({ input: [{ type: "text", text: CODEX_GOAL_CONTINUE_PROMPT, text_elements: [] }] }), expect.any(Number), expect.any(Function));
  });

  it.each([false, true])('fences automatic goal continuation to the completed turn after thread resume (changed: %s)', async changed => {
    await mkdir(path.join(root, 'sessions'));
    const transcript = path.join(root, 'sessions', `rollout-${id}.jsonl`);
    const event = (type: string, turn_id: string) => JSON.stringify({ type: 'event_msg', payload: { type, turn_id } }) + '\n';
    await writeFile(transcript, JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n' + event('task_complete', 'completed-turn'));
    seedGoal('active');
    const rpc = {
      request: vi.fn(async () => {
        if (changed) await appendFile(transcript, event('task_started', 'new-turn'));
        return {};
      }),
      onServerRequest: () => () => undefined,
      onNotification: () => () => undefined,
      close: vi.fn(),
      startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => started('goal-turn'))
    };
    mocks.open.mockResolvedValue(rpc);
    const claim = vi.fn(turn => turn === 'completed-turn');
    await resumeCodexSessionGoal({ id, title: 'Goal', status: 'idle', projectPath: root }, undefined, 'automatic', true, claim);
    if (changed) {
      expect(claim).not.toHaveBeenCalled();
      expect(rpc.startAndWaitForTurn).not.toHaveBeenCalled();
    } else {
      expect(claim).toHaveBeenCalledExactlyOnceWith('completed-turn');
      expect(rpc.startAndWaitForTurn).toHaveBeenCalledExactlyOnceWith(id, expect.objectContaining({ input: [{ type: "text", text: CODEX_GOAL_CONTINUE_PROMPT, text_elements: [] }] }), expect.any(Number), expect.any(Function));
    }
    await vi.waitFor(() => expect(rpc.close).toHaveBeenCalledOnce());
  });

  it("holds an unconfirmed goal start across automatic recovery and accepts an explicit resume", async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    seedGoal('active');
    const rpc = {
      request: vi.fn(async () => ({})),
      onServerRequest: () => () => undefined,
      onNotification: () => () => undefined,
      close: vi.fn(),
      startAndWaitForTurn: vi.fn<(id: string, params: unknown, timeout: number, started: (turn: string) => void) => Promise<void>>()
        .mockRejectedValueOnce(new Error("Connection lost before the start reply."))
        .mockImplementationOnce(async (_id, _params, _timeout, started) => started("confirmed"))
    };
    mocks.open.mockResolvedValue(rpc);
    const session = { id, title: 'Goal', status: 'idle' as const, projectPath: root };
    await expect(resumeCodexSessionGoal(session, undefined, "automatic", true)).rejects.toThrow("Connection lost");
    await expect(resumeCodexSessionGoal(session, undefined, "automatic", true)).rejects.toThrow("An earlier goal start was not confirmed");
    expect(rpc.startAndWaitForTurn).toHaveBeenCalledOnce();
    await expect(resumeCodexSessionGoal(session, undefined, "user", true)).resolves.toBe("started");
    expect(rpc.startAndWaitForTurn).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(rpc.close).toHaveBeenCalledTimes(2));
  });

  it.each(['manual-stop', 'paused', 'writer-conflict'])('keeps private goal recovery safe when %s', async scenario => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    seedGoal(scenario === 'paused' ? 'paused' : 'active');
    if (scenario === 'manual-stop') writeCodexSessionPreference(root, id, { manualStop: true });
    const rpc = { request: vi.fn(async () => { throw new Error('already has an active writer'); }), onNotification: () => () => undefined, onServerRequest: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn() };
    mocks.open.mockResolvedValue(rpc);
    await expect(resumeCodexSessionGoal({ id, title: 'Goal', status: 'idle', projectPath: root }, undefined, 'automatic', true)).rejects.toThrow(scenario === 'manual-stop' ? 'explicitly stopped' : scenario === 'paused' ? 'paused' : 'active writer');
    expect(startNativeCodexSessionTurn).not.toHaveBeenCalled();
    expect(rpc.startAndWaitForTurn).not.toHaveBeenCalled();
    if (scenario !== 'writer-conflict') expect(mocks.open).not.toHaveBeenCalled();
    else expect(rpc.close).toHaveBeenCalled();
  });

  it('holds automatic standalone goal recovery for quota-interrupted turns', async () => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    await mkdir(path.join(root, 'sessions'));
    await writeFile(
      path.join(root, 'sessions', `rollout-${id}.jsonl`),
      JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n' +
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_failed', turn_id: 'quota-turn', message: 'usage limit reached' } }) + '\n'
    );
    seedGoal('active');
    const rpc = { request: vi.fn(), close: vi.fn() };
    mocks.open.mockResolvedValue(rpc);
    try {
      await expect(resumeCodexSessionGoal({ id, title: 'Quota task', status: 'idle', interrupted: true, projectPath: root }, undefined, 'automatic', true))
        .rejects.toThrow('Quota interruption must be handled by the conversation’s original runtime');
      expect(mocks.open).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(vscode.env, 'appHost');
    }
  });

  it.each(["active", "paused", "blocked", "usage_limited", "idle"])("uses the same standalone connection for native goal recovery (%s)", async status => {
    Object.defineProperty(vscode.env, "appHost", { configurable: true, value: "node" });
    vi.stubEnv("CODEX_CLI_PATH", process.execPath);
    await mkdir(path.join(root, "sessions"));
    await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id, cwd: root } }) + "\n");
    seedGoal(status === "idle" ? "active" : status);
    const request = vi.fn(async (method: string) => method === 'thread/read' ? { thread: { status: { type: 'idle' } } } : method === "thread/resume" ?
      { sandbox: { type: "dangerFullAccess" }, activePermissionProfile: { id: ":danger-full-access" }, approvalPolicy: "never" } : { goal: { status: "active" } });
    const rpc = {
      request,
      onServerRequest: () => () => undefined,
      onNotification: () => () => undefined,
      close: vi.fn(),
      startAndWaitForTurn: vi.fn(async (_id, _params, _timeout, started) => { started('fallback-turn'); }),
      followGoalTurns: vi.fn(async (_id: string, resume: () => Promise<void>, activate: ((stillWaitingForStart: () => boolean) => Promise<void>) | undefined, _timeout: number, started: (id: string) => void, completed: (id: string) => void) => {
        await resume();
        if (status === "idle") return undefined;
        if (status !== "active") await activate?.(() => true);
        started("first-native-goal-turn");
        completed("first-native-goal-turn");
        started("next-native-goal-turn");
        completed("next-native-goal-turn");
        return "next-native-goal-turn";
      })
    };
    mocks.open.mockResolvedValue(rpc);
    await expect(resumeCodexSessionGoal({ id, title: "Goal", status: "idle", projectPath: root }, undefined, "user", true))
      .resolves.toBe('started');
    if (status === 'idle') expect(rpc.startAndWaitForTurn).toHaveBeenCalledExactlyOnceWith(id, expect.objectContaining({ input: expect.arrayContaining([expect.objectContaining({ text: CODEX_GOAL_CONTINUE_PROMPT })]) }), expect.any(Number), expect.any(Function));
    else expect(rpc.startAndWaitForTurn).not.toHaveBeenCalled();
    expect(startNativeCodexSessionTurn).not.toHaveBeenCalled();
    expect(rpc.request.mock.calls.map(([method]) => method)).toEqual(status === 'idle' ? ['thread/resume', 'thread/read'] : status === "active" ?
      ["thread/resume"] : ["thread/resume", "thread/goal/set"]);
    await vi.waitFor(() => expect(rpc.close).toHaveBeenCalledOnce());
    if (status !== "idle") expect(getCodexSessionLiveState(id)).toMatchObject({ turnId: "next-native-goal-turn", status: "completed" });
  });

  it.each(['running', 'unknown', 'paused', 'offline'])('keeps an idle-goal fallback from sending when state becomes %s', async scenario => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    vi.stubEnv('CODEX_CLI_PATH', process.execPath);
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    seedGoal('active');
    const rpc = {
      request: vi.fn(async (method: string) => {
        if (method !== 'thread/read') return {};
        if (scenario === 'offline') throw new Error('Disconnected');
        if (scenario === 'paused') {
          const db = new DatabaseSync(path.join(root, 'goals_1.sqlite'));
          try { db.exec("UPDATE thread_goals SET status='paused'"); } finally { db.close(); }
        }
        return { thread: { status: { type: scenario === 'paused' ? 'idle' : scenario === 'running' ? 'active' : 'unknown' } } };
      }),
      onServerRequest: () => () => undefined,
      onNotification: () => () => undefined,
      close: vi.fn(), startAndWaitForTurn: vi.fn(),
      followGoalTurns: vi.fn(async (_id, resume) => { await resume(); })
    };
    mocks.open.mockResolvedValue(rpc);
    await expect(resumeCodexSessionGoal({ id, title: 'Goal', status: 'idle', projectPath: root }, undefined, 'automatic', true)).rejects.toThrow();
    expect(rpc.startAndWaitForTurn).not.toHaveBeenCalled();
  });

  it('preserves the previous mode when storage fails or the queue is full', () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === 'autoResumeEnabled' ? false : fallback } as vscode.WorkspaceConfiguration);
    setCodexSessionAutoResume(id, true);
    const write = vi.spyOn(preferenceStore, 'set').mockImplementation(() => { throw new Error('storage full'); });
    expect(() => setCodexSessionQueue(id, true)).toThrow('storage full');
    expect(readCodexSessionPreferences(root, [id]).get(id)?.autoResume).toBe(true);
    write.mockRestore();
    for (let index = 0; index < 256; index++) writeCodexSessionPreference(root, `${index}`.padStart(36, '0'), { queue: true });
    expect(() => setCodexSessionQueue(id, true)).toThrow('queue is full');
    expect(readCodexSessionPreferences(root, [id]).get(id)?.autoResume).toBe(true);
  });
  it.each(['thread not found','conversation does not exist','session has already been deleted','network offline'])("deletes Manager-only entries from obsolete projects with result: %s", async message => {
    const rpc = { request: vi.fn().mockRejectedValue(new Error(message)), close: vi.fn() };
    mocks.open.mockResolvedValue(rpc);
    const operation = deleteCodexCliSession(id);
    if (message === 'network offline') await expect(operation).rejects.toThrow(message);
    else await expect(operation).resolves.toBeUndefined();
    expect(mocks.open.mock.calls[0]?.[1]).toBe(root);
    expect(rpc.request).toHaveBeenCalledOnce();
  });

  it.each(['archive', 'delete'] as const)('retires queue preferences only after confirmed native %s', async operation => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    writeCodexSessionPreference(root, id, { queue: true, priority: 3, autoResume: false });
    const rpc = { request: vi.fn(async () => { throw new Error('Native operation failed'); }), close: vi.fn() };
    mocks.open.mockResolvedValue(rpc);
    const mutate = operation === 'archive' ? archiveCodexCliSession : deleteCodexCliSession;
    await expect(mutate(id)).rejects.toThrow('Native operation failed');
    expect(readCodexSessionPreferences(root, [id]).get(id)).toMatchObject({ queue: true, priority: 3, autoResume: false });
    rpc.request.mockResolvedValueOnce({} as never);
    await mutate(id);
    expect(readCodexSessionPreferences(root, [id]).get(id)).toMatchObject(operation === 'delete' ? {} : { queue: false, autoResume: false });
    expect(readCodexSessionPreferences(root, [id]).get(id)?.priority).toBeUndefined();
  });

  it.each(['archive', 'delete'] as const)('reports a confirmed %s with unavailable queue storage without replaying it', async operation => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    const rpc = { request: vi.fn(async (_method: string) => ({})), close: vi.fn() };
    mocks.open.mockResolvedValue(rpc); configureSqliteStateStore(undefined);
    const mutate = operation === 'archive' ? archiveCodexCliSession : deleteCodexCliSession;
    await expect(mutate(id)).rejects.toThrow('queue cleanup could not be saved');
    expect(rpc.request).toHaveBeenCalledTimes(1);
    expect(rpc.request.mock.calls[0]?.[0]).toBe(`thread/${operation}`);
  });

  it.each([false, true])('preserves confirmed action and primary failure details when process cleanup fails (request failed: %s)', async failed => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    const rpc = { request: vi.fn(async () => { if (failed) throw new Error('Original provider rejection'); return {}; }), close: vi.fn(async () => { throw new Error('Process tree stop unconfirmed'); }) };
    mocks.open.mockResolvedValue(rpc);
    await expect(deleteCodexCliSession(id)).rejects.toThrow(failed ? 'Original provider rejection' : 'Codex confirmed the action, but process cleanup could not be confirmed');
    expect(rpc.request).toHaveBeenCalledTimes(1);
  });

  it.each(['completed', 'missing', 'during-resume', 'writer-conflict', 'private-writer-conflict', 'truncated', 'cancelled', 'home-changed', 'resume-failed'])('does not send recovery after completion or unsafe startup (%s)', async scenario => {
    await mkdir(path.join(root, 'sessions'));
    const transcript = path.join(root, 'sessions', `rollout-${id}.jsonl`);
    const event = (type: string) => JSON.stringify({ type: 'event_msg', payload: { type, turn_id: 'finished-turn' } }) + '\n';
    await writeFile(transcript, JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n' +
      (scenario === 'missing' ? '' : event('task_started') + event(scenario === 'completed' ? 'task_complete' : 'task_failed')));
    const controller = new AbortController();
    const rpc = {
      request: vi.fn(async () => {
        if (scenario === 'resume-failed') throw new Error('Storage full');
        if (scenario === 'private-writer-conflict') throw new Error('thread already has an active writer');
        if (scenario === 'truncated') await writeFile(transcript, '');
        else await appendFile(transcript, event('task_started').replaceAll('finished-turn', 'successful-turn') + event('task_complete').replaceAll('finished-turn', 'successful-turn'));
        if (scenario === 'cancelled') controller.abort(new Error('Recovery cancelled'));
        if (scenario === 'home-changed') process.env['CODEX_HOME'] = path.join(root, 'other');
        if (scenario === 'writer-conflict') throw new Error('thread already has an active writer');
        return {};
      }),
      close: vi.fn(), onNotification: () => () => undefined, onServerRequest: () => () => undefined, startAndWaitForTurn: vi.fn()
    };
    if (scenario === 'completed') vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
    mocks.open.mockResolvedValue(rpc);
    const accepted = vi.fn(), updates = vi.fn();
    const off = subscribeDashboardRealtime(message => { if (message.type === 'dashboard:codex-session-live') updates(message); });
    try {
      const sending = sendCodexCliSessionMessage({ sessionId: id, text: 'Continue if not completed', interruptedOnly: true, onStarted: accepted, signal: controller.signal, preferPrivate: scenario === 'private-writer-conflict' });
      const errors: Record<string, string> = { missing: 'could not be verified', truncated: 'could not be verified', cancelled: 'Recovery cancelled', 'home-changed': 'home changed', 'resume-failed': 'Storage full' };
      if (scenario === 'private-writer-conflict') await expect(sending).rejects.toBeInstanceOf(CodexSessionWriterConflictError);
      else if (errors[scenario]) await expect(sending).rejects.toThrow(errors[scenario]); else await sending;
      expect(mocks.open).toHaveBeenCalledTimes(['completed', 'missing'].includes(scenario) ? 0 : 1);
      expect(rpc.startAndWaitForTurn).not.toHaveBeenCalled(); expect(startNativeCodexSessionTurn).not.toHaveBeenCalled();
      expect(accepted).not.toHaveBeenCalled();
      if (scenario !== 'private-writer-conflict') expect(updates).not.toHaveBeenCalled();
      if (mocks.open.mock.calls.length) expect(rpc.close).toHaveBeenCalled();
    } finally { off(); process.env['CODEX_HOME'] = root; }
  });

  it('allows an explicit user message after a completed turn', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n' +
      ['task_started', 'task_complete'].map(type => JSON.stringify({ type: 'event_msg', payload: { type, turn_id: 'old-turn' } })).join('\n') + '\n');
    const rpc = { request: vi.fn(async () => ({})), close: vi.fn(), onNotification: () => () => undefined, onServerRequest: () => () => undefined,
      startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started('new-user-turn'); }) };
    mocks.open.mockResolvedValue(rpc);
    const accepted = vi.fn();
    await sendCodexCliSessionMessage({ sessionId: id, text: 'New instructions', onStarted: accepted });
    expect(rpc.startAndWaitForTurn).toHaveBeenCalledOnce(); expect(accepted).toHaveBeenCalledOnce();
  });

  it("reuses and closes one native process for concurrent cleanup without bypassing running protection", async () => {
    const secondId = "01a04882-d037-7a42-ad24-9afb61901200";
    const rpc = { request: vi.fn(async () => ({})), close: vi.fn() }; mocks.open.mockResolvedValue(rpc);
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
    await withCodexSessionMaintenance([id, secondId], () => Promise.all([deleteCodexCliSession(id), unarchiveCodexCliSession(secondId)]));
    expect(mocks.open).toHaveBeenCalledExactlyOnceWith(expect.anything(), root, undefined, "stdio");
    expect(rpc.request.mock.calls.map(([method]) => method).sort()).toEqual(["thread/delete", "thread/unarchive"]);
    expect(rpc.close).toHaveBeenCalledOnce();
    mocks.open.mockClear(); rpc.close.mockClear(); rpc.request.mockClear();
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(true);
    await expect(withCodexSessionMaintenance([id], () => deleteCodexCliSession(id))).rejects.toThrow("Stop the active");
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it("keeps failed cleanup outcomes and closes its process without replaying mutations", async () => {
    const rpc = { request: vi.fn().mockRejectedValueOnce(new Error("Storage full")).mockResolvedValue({}), close: vi.fn() }; mocks.open.mockResolvedValue(rpc);
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
    await withCodexSessionMaintenance([id], async () => {
      await expect(deleteCodexCliSession(id)).rejects.toThrow("Storage full");
      await unarchiveCodexCliSession(id);
    });
    expect(mocks.open).toHaveBeenCalledOnce(); expect(rpc.close).toHaveBeenCalledOnce();
    expect(rpc.request).toHaveBeenCalledTimes(2);
  });

  it("does not open cleanup processes for missing selection, changed home, or failed startup", async () => {
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
    await expect(withCodexSessionMaintenance([], () => deleteCodexCliSession(id))).rejects.toThrow("cleanup context changed");
    await expect(withCodexSessionMaintenance([id], async () => {
      process.env["CODEX_HOME"] = path.join(root, "other");
      try { await unarchiveCodexCliSession(id); } finally { process.env["CODEX_HOME"] = root; }
    })).rejects.toThrow("cleanup context changed");
    expect(mocks.open).not.toHaveBeenCalled();
    mocks.open.mockRejectedValue(new Error("Codex unavailable"));
    await withCodexSessionMaintenance([id], async () => {
      await expect(deleteCodexCliSession(id)).rejects.toThrow("Codex unavailable");
      await expect(unarchiveCodexCliSession(id)).rejects.toThrow("Codex unavailable");
    });
    expect(mocks.open).toHaveBeenCalledOnce();
  });

  it('preserves model-capacity failure details from native turns for account recovery', async () => {
    await mkdir(path.join(root, 'sessions'));
    const transcript = path.join(root, 'sessions', `rollout-${id}.jsonl`);
    const event = (type: string, error?: string) => JSON.stringify({ type: 'event_msg', payload: { type, turn_id: 'capacity-turn', ...(error ? { error: { message: error } } : {}) } }) + '\n';
    await writeFile(transcript, event('task_started'));
    const updates: Array<{ status: string; error?: string }> = [];
    const stop = subscribeDashboardRealtime(message => { if (message.type === 'dashboard:codex-session-live' && message.state.sessionId === id) updates.push(message.state); });
    try {
      observeRunningCodexSession({ id, title: 'Native capacity failure', status: 'running' });
      await vi.waitFor(() => expect(updates[0]?.status).toBe('running'));
      await appendFile(transcript, event('error', 'Selected model is at capacity') + event('task_complete'));
      await vi.waitFor(() => expect(updates.at(-1)).toMatchObject({ status: 'failed', error: expect.stringContaining('model is at capacity') }));
    } finally { stop(); }
  });

  it.each(["active", "finished", "delayed", "cancelled", "changed", "raced"])("observes restored native work without another prompt or Stop ownership (%s)", async scenario => {
    await mkdir(path.join(root, "sessions"));
    const transcript = path.join(root, "sessions", `rollout-${id}.jsonl`), startedAt = Date.now();
    const event = (type: string, turn = "restored-turn") => JSON.stringify({ timestamp: new Date(turn === "old-turn" ? startedAt - 60_000 : startedAt).toISOString(), type: "event_msg", payload: { type, turn_id: turn } }) + "\n";
    await writeFile(transcript, JSON.stringify({ type: "session_meta", payload: { id, cwd: root } }) + "\n" +
      (scenario === "delayed" ? event("task_started", "old-turn") + event("task_complete", "old-turn") : event("task_started")) +
      (scenario === "finished" ? event("task_complete") : ""));
    const updates: Array<{ streamId: string; status: string }> = [];
    const unsubscribe = subscribeDashboardRealtime(message => { if (message.type === "dashboard:codex-session-live" && message.state.sessionId === id) updates.push(message.state); });
    const log = vi.spyOn(diagnostics, "recordPersistentEvent");
    const session = { id, title: "Restored goal", status: "running" as const, runningSince: scenario === "delayed" ? undefined : startedAt };
    try {
      if (scenario === "raced") {
        vi.mocked(getNativeCodexSessionRunning).mockReturnValue(true);
        vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(true);
        const rpc = { request: vi.fn(), close: vi.fn() }; mocks.open.mockResolvedValue(rpc);
        await resumeCodexSessionGoal({ ...session, status: "idle", projectPath: root });
        expect(mocks.open).not.toHaveBeenCalled();
      }
      observeRunningCodexSession(session); observeRunningCodexSession(session);
      if (scenario === "delayed") await appendFile(transcript, event("task_started"));
      await vi.waitFor(() => expect(updates[0]?.status).toBe("running"));
      if (scenario === 'active') {
        vi.mocked(getNativeCodexSessionRunning).mockReturnValue(true);
        vi.mocked(getNativeCodexSessionTurnId).mockReturnValue("restored-turn");
        saveSessionStatus(preferenceStore,root,id,'running');
        expect((await readCodexCliSessionSummary(id, root, "display"))?.steerTurnId).toBe("restored-turn");
        vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
        vi.mocked(getNativeCodexSessionTurnId).mockReturnValue(undefined);
        expect((await readCodexCliSessionSummary(id, root, "display"))?.steerTurnId).toBeUndefined();
        vi.mocked(getNativeCodexSessionRunning).mockReturnValue(true);
        expect((await readCodexCliSessionSummary(id, root, "display"))?.steerTurnId).toBeUndefined();
        await expect(steerCodexCliSessionTurn({ sessionId: id, expectedTurnId: "restored-turn", text: "Old observer" })).rejects.toThrow(/does not own/);
        expect(steerNativeCodexSessionTurn).not.toHaveBeenCalled();
        vi.mocked(getNativeCodexSessionTurnId).mockReturnValue('restored-turn');
        vi.mocked(steerNativeCodexSessionTurn).mockResolvedValueOnce(true);
        await steerCodexCliSessionTurn({sessionId:id,expectedTurnId:'restored-turn',text:'Follow up',projectPath:root});
        expect(steerNativeCodexSessionTurn).toHaveBeenCalledWith(root,id,'restored-turn',expect.any(Array),root);
      }
      expect(await cancelCodexCliSessionTurn(id)).toBe(false);
      if (scenario !== "finished") await appendFile(transcript, scenario === "changed" ? event("task_started", "different-turn") + event("task_complete", "different-turn") : event(scenario === "cancelled" ? "turn_aborted" : "task_complete"));
      if (scenario === "changed") {
        await vi.waitFor(() => expect(log).toHaveBeenCalledWith("warning", "session-resume", "Restored native turn ended without confirmed completion", expect.anything(), expect.any(Error)));
        expect(log).toHaveBeenCalledWith("warning", "session-turn", "Official native turn observation ended", expect.objectContaining({ status: "disconnected", completionConfirmed: false }), expect.any(Error));
        expect(updates).toHaveLength(1);
      } else {
        await vi.waitFor(() => expect(updates).toHaveLength(2));
        expect(updates[1]?.status).toBe(scenario === "cancelled" ? "cancelled" : "completed");
        expect(updates[1]?.streamId).toBe(updates[0]?.streamId);
        expect(log).toHaveBeenCalledWith("info", "session-turn", "Official native turn observation ended", expect.objectContaining({ status: scenario === "cancelled" ? "cancelled" : "completed", completionConfirmed: scenario !== "cancelled", source: "official-transcript" }), scenario === "cancelled" ? expect.any(Error) : undefined);
        expect(log).not.toHaveBeenCalledWith("warning", "session-resume", "Restored native turn ended without confirmed completion", expect.anything(), expect.anything());
      }
      expect(startNativeCodexSessionTurn).not.toHaveBeenCalled(); expect(mocks.open).not.toHaveBeenCalled();
    } finally { unsubscribe(); log.mockRestore(); }
  });

  it.each([false, true])("does not replay old completion when restored work has no verified journal (missing: %s)", async missing => {
    await mkdir(path.join(root, "sessions"));
    if (!missing) await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), ["task_started", "task_complete"].map(type => JSON.stringify({ timestamp: new Date(Date.now() - 60_000).toISOString(), type: "event_msg", payload: { type, turn_id: "old-turn" } })).join("\n") + "\n");
    const log = vi.spyOn(diagnostics, "recordPersistentEvent"), update = vi.fn();
    const unsubscribe = subscribeDashboardRealtime(update);
    try {
      observeRunningCodexSession({ id, title: "Restored goal", status: "running" });
      await vi.waitFor(() => expect(log).toHaveBeenCalledWith("warning", "session-resume", "Restored native turn ended without confirmed completion", expect.anything(), expect.any(Error)), { timeout: 6_500 });
      expect(update).not.toHaveBeenCalled(); expect(mocks.open).not.toHaveBeenCalled();
    } finally { unsubscribe(); log.mockRestore(); }
  });

  it.each(["journal", "missing-journal", "goal-pause-failure"])("releases a stopped native turn without depending on its journal (%s)", async scenario => {
    const log = vi.spyOn(diagnostics, "recordPersistentEvent");
    const cancelled = vi.fn();
    const unsubscribe = subscribeDashboardRealtime(event => { if (event.type === "dashboard:codex-session-live" && event.state.status === "cancelled") cancelled(event.state); });
    await mkdir(path.join(root, "sessions"));
    await writeFile(path.join(root, "session_index.jsonl"), JSON.stringify({ id, thread_name: "Owned native task" }) + "\n");
    const transcript = path.join(root, "sessions", `rollout-${id}.jsonl`);
    await writeFile(transcript, JSON.stringify({ type: "session_meta", payload: { id, cwd: root } }) + "\n");
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
    vi.mocked(startNativeCodexSessionTurn).mockImplementationOnce(async (_home, _id, _params, _signal, started) => {
      started?.("owned-native-turn");
      await appendFile(transcript, JSON.stringify({ type: "event_msg", payload: { type: "task_started", turn_id: "owned-native-turn" } }) + "\n");
      return true;
    });
    let stopped!: () => void;
    const stopping = new Promise<void>(resolve => { stopped = resolve; });
    vi.mocked(cancelNativeCodexSessionTurn).mockImplementationOnce(async (_home, _id, _turn, onStopped) => {
      await stopping;
      if (scenario === "journal") await appendFile(transcript, JSON.stringify({ type: "event_msg", payload: { type: "turn_aborted", turn_id: "owned-native-turn" } }) + "\n");
      onStopped?.();
      if (scenario === "goal-pause-failure") throw new Error("The turn stopped, but its goal could not pause: storage full");
      return true;
    });
    const accepted = vi.fn();
    const sending = sendCodexCliSessionMessage({ sessionId: id, text: "Continue", onStarted: accepted });
    try {
      await Promise.race([
        vi.waitFor(() => expect(accepted).toHaveBeenCalledOnce(), { timeout: 5_000 }),
        sending.then(() => { throw new Error("The native turn ended before it was accepted."); })
      ]);
      expect(await readCodexCliSessionSummary(id)).toMatchObject({ locked: true, status: "running" });
      vi.mocked(getNativeCodexSessionTurnId).mockReturnValue('owned-native-turn');
      await expect(steerCodexCliSessionTurn({sessionId:id,expectedTurnId:'another-turn',text:'Follow up'})).rejects.toThrow('turn changed');
      vi.mocked(steerNativeCodexSessionTurn).mockResolvedValueOnce(true);
      await steerCodexCliSessionTurn({sessionId:id,expectedTurnId:'owned-native-turn',text:'Follow up',projectPath:root});
      expect(steerNativeCodexSessionTurn).toHaveBeenCalledWith(root,id,'owned-native-turn',[expect.objectContaining({type:'text',text:'Follow up'})],root);
      vi.mocked(steerNativeCodexSessionTurn).mockRejectedValueOnce(new Error('Steer outcome unconfirmed'));
      await expect(steerCodexCliSessionTurn({sessionId:id,expectedTurnId:'owned-native-turn',text:'Do not retry'})).rejects.toThrow('unconfirmed');
      expect(steerNativeCodexSessionTurn).toHaveBeenCalledTimes(2);
      const first = cancelCodexCliSessionTurn(id), second = cancelCodexCliSessionTurn(id);
      const results = scenario === "goal-pause-failure" ? Promise.all([expect(first).rejects.toThrow("goal could not pause"), expect(second).rejects.toThrow("goal could not pause")]) : Promise.all([expect(first).resolves.toBe(true), expect(second).resolves.toBe(true)]);
      await vi.waitFor(() => expect(cancelNativeCodexSessionTurn).toHaveBeenCalledOnce());
      expect(readCodexSessionPreferences(root, [id]).get(id)?.manualStop).toBe(true);
      stopped();
      await results;
      await expect(sending).rejects.toThrow("stopped");
      expect(await readCodexCliSessionSummary(id)).toMatchObject({ locked: false, status: "idle" });
      expect(cancelNativeCodexSessionTurn).toHaveBeenCalledWith(root, id, "owned-native-turn", expect.any(Function));
      expect(cancelled).toHaveBeenCalledWith(expect.objectContaining({ sessionId: id, turnId: "owned-native-turn", status: "cancelled" }));
      expect(await cancelCodexCliSessionTurn(id)).toBe(false);
      expect(mocks.open).not.toHaveBeenCalled();
      expect(log).toHaveBeenCalledWith("info", "session-turn", "Official native turn accepted", expect.objectContaining({ turnRef: expect.any(String), transport: "official-native" }));
      if (scenario !== "goal-pause-failure") expect(log).toHaveBeenCalledWith("info", "session-stop", "Official Stop confirmed", expect.objectContaining({ origin: "user", actor: "manager", goalPauseRequested: true }));
    } finally { stopped(); unsubscribe(); log.mockRestore(); vi.mocked(getNativeCodexSessionRunning).mockReturnValue(undefined); vi.mocked(cancelNativeCodexSessionTurn).mockReset().mockResolvedValue(false); }
  });

  it.each([true, false])('stops a restored private-server turn through its native owner (observed: %s)', async observed => {
    await mkdir(path.join(root, 'sessions'));
    const transcript = path.join(root, 'sessions', `rollout-${id}.jsonl`);
    const event = (type: string) => JSON.stringify({ timestamp: new Date().toISOString(), type: 'event_msg', payload: { type, turn_id: 'restored-stop' } }) + '\n';
    await writeFile(transcript, JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n' + event('task_started'));
    await writeFile(path.join(root, 'session_index.jsonl'), JSON.stringify({ id, thread_name: 'Restored task' }) + '\n');
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(true);
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(true);
    const updates: string[] = [];
    const stop = subscribeDashboardRealtime(message => { if (message.type === 'dashboard:codex-session-live' && message.state.sessionId === id) updates.push(message.state.status); });
    try {
      expect(await readCodexCliSessionSummary(id)).toMatchObject({ status: 'running', canStop: true });
      if (observed) {
        observeRunningCodexSession({ id, title: 'Restored task', status: 'running' });
        await vi.waitFor(() => expect(updates).toContain('running'));
      }
      vi.mocked(cancelNativeCodexSessionTurn).mockImplementationOnce(async (_home, _id, _turn, onStopped) => {
        await appendFile(transcript, event('turn_aborted'));
        vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
        vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(false);
        onStopped?.();
        return true;
      });
      expect(await cancelCodexCliSessionTurn(id)).toBe(true);
      expect(cancelNativeCodexSessionTurn).toHaveBeenCalledWith(root, id, 'restored-stop', expect.any(Function));
      if (observed) await vi.waitFor(() => expect(updates).toContain('cancelled'));
      expect(await readCodexCliSessionSummary(id)).toMatchObject({ status: 'idle', locked: false, canStop: false });
      expect(startNativeCodexSessionTurn).not.toHaveBeenCalled();
      expect(readCodexSessionPreferences(root, [id]).get(id)?.manualStop).toBe(true);
    } finally { stop(); }
  });
  it("confirms explicit goal controls in the recorded project without adding a user instruction", async () => {
    const log = vi.spyOn(diagnostics, "recordPersistentEvent");
    try {
    await mkdir(path.join(root, "sessions"));
    await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id, cwd: root } }) + "\n");
    const rpc = { request: vi.fn(async (_method: string, params: { status: string }) => ({ goal: { status: params.status } })), close: vi.fn() }; mocks.open.mockResolvedValue(rpc);
    await setCodexSessionGoalStatus(id, "paused"); await setCodexSessionGoalStatus(id, "active");
    expect(rpc.request).toHaveBeenCalledWith("thread/goal/set", { threadId: id, status: "paused", origin: "user" }, expect.any(Number));
    expect(rpc.request).toHaveBeenCalledWith("thread/goal/set", { threadId: id, status: "active", origin: "user" }, expect.any(Number));
    expect(mocks.open.mock.calls.every(([, cwd]) => cwd === root)).toBe(true);
    rpc.request.mockResolvedValueOnce({ goal: { status: "active" } });
    await expect(setCodexSessionGoalStatus(id, "paused")).rejects.toThrow("did not confirm");
    expect(log).toHaveBeenCalledWith("info", "session-goal", "Goal status change confirmed", expect.objectContaining({ requestedStatus: "paused", actor: "manager", origin: "user" }));
    expect(log).toHaveBeenCalledWith("warning", "session-goal", "Goal status change failed", expect.objectContaining({ requestedStatus: "paused", confirmed: false, phase: "official-api" }), expect.any(Error));
    } finally { log.mockRestore(); }
  });
  it("rejects a goal paused after automatic recovery selection before activating or starting it", async () => {
    await mkdir(path.join(root, "sessions"));
    await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id, cwd: root } }) + "\n");
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
    seedGoal("paused");
    await expect(resumeCodexSessionGoal({ id, title: "Paused task", status: "idle", projectPath: root }, undefined, "automatic")).rejects.toThrow("no longer eligible");
    expect(mocks.open).not.toHaveBeenCalled();
    expect(startNativeCodexSessionTurn).not.toHaveBeenCalled();
  });
  it("rechecks a completed goal before automatic clear and preserves replacement or active goals", async () => {
    await mkdir(path.join(root, "sessions"));
    await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id, cwd: root } }) + "\n");
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
    seedGoal("active");
    const rpc = { request: vi.fn(async () => ({})), close: vi.fn() }; mocks.open.mockResolvedValue(rpc);
    await clearCodexSessionGoal(id, "Do all work");
    expect(rpc.request).not.toHaveBeenCalled();
  });
  it("allows storage cleanup for a deleted project without running a turn in another workspace", async () => {
    await mkdir(path.join(root, "sessions"));
    await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id, cwd: path.join(root, "deleted-project") } }) + "\n");
    const rpc = { request: vi.fn(async () => ({})), close: vi.fn() }; mocks.open.mockResolvedValue(rpc);
    await archiveCodexCliSession(id); await unarchiveCodexCliSession(id); await clearCodexSessionGoal(id); await deleteCodexCliSession(id);
    expect(mocks.open.mock.calls.every(([, cwd]) => cwd === root)).toBe(true);
    expect(rpc.request.mock.calls.map(([method]) => method)).toEqual(["thread/archive", "thread/unarchive", "thread/goal/clear", "thread/delete"]);
    await expect(sendCodexCliSessionMessage({ sessionId: id, text: "Continue" })).rejects.toThrow();
    expect(mocks.open).toHaveBeenCalledTimes(4);
  });
  it("publishes a capacity rejection before native turn acceptance for automatic account handling", async () => {
    await mkdir(path.join(root, "sessions"));
    await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id, cwd: root } }) + "\n");
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
    vi.mocked(startNativeCodexSessionTurn).mockRejectedValueOnce(new Error("Selected model is at capacity. Please try a different model."));
    const events: unknown[]=[];const stop=subscribeDashboardRealtime(message=>{if(message.type==='dashboard:codex-session-live'&&message.state.status==='failed')events.push(message.state);});
    try {await expect(sendCodexCliSessionMessage({sessionId:id,text:'Continue'})).rejects.toThrow('capacity');expect(events).toHaveLength(1);expect(events[0]).toMatchObject({sessionId:id,status:'failed',error:expect.stringContaining('capacity')});}
    finally {stop();}
  });
  it.each(["ide", "standalone", "writer conflict"])("continues through the native owner without duplicating its writer (%s)", async mode => {
    const known = mode !== "writer conflict";
    if (mode === "standalone") Object.defineProperty(vscode.env, "appHost", { configurable: true, value: "node" });
    const directory = path.join(root, "sessions"); await mkdir(directory);
    const transcript = path.join(directory, `rollout-${id}.jsonl`);
    await writeFile(transcript, JSON.stringify({ type: "session_meta", payload: { id, cwd: root } }) + "\n");
    const native = vi.mocked(startNativeCodexSessionTurn);
    native.mockImplementationOnce(async (_home, _id, params) => {
      expect(params).toMatchObject({ cwd: root, input: [{ text: "Continue" }] });
      if (mode === "standalone") expect(params).not.toHaveProperty("permissions");
      await appendFile(transcript, ["task_started", "task_complete"].map(type => JSON.stringify({ type: "event_msg", payload: { type, turn_id: "native-continued" } })).join("\n") + "\n");
      return true;
    });
    if (known) vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
    const rpc = { request: vi.fn(async () => { throw new Error("thread already has an active writer"); }), close: vi.fn(), onNotification: () => () => undefined, onServerRequest: () => () => undefined };
    mocks.open.mockResolvedValue(rpc);
    const accepted = vi.fn();
    const completed = vi.fn();
    const unsubscribe = subscribeDashboardRealtime(event => { if (event.type === "dashboard:codex-session-live" && event.state.status === "completed") completed(event.state); });
    try {
      await sendCodexCliSessionMessage({ sessionId: id, text: "Continue", onStarted: accepted });
      expect(accepted).toHaveBeenCalledOnce(); expect(native).toHaveBeenCalledOnce();
      expect(mocks.open).toHaveBeenCalledTimes(known ? 0 : 1);
      expect(completed).toHaveBeenCalledWith(expect.objectContaining({ sessionId: id, status: "completed" }));
      expect(completed).toHaveBeenCalledOnce();
    } finally { unsubscribe(); vi.mocked(getNativeCodexSessionRunning).mockReturnValue(undefined); }
  });
  it("steers when a stale idle send encounters a native active writer", async () => {
    await mkdir(path.join(root, "sessions"));
    await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id, cwd: root } }) + "\n");
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(true);
    vi.mocked(getNativeCodexSessionTurnId).mockReturnValue("native-active-turn");
    vi.mocked(steerNativeCodexSessionTurn).mockResolvedValue(true);
    const accepted = vi.fn();
    await sendCodexCliSessionMessage({ sessionId: id, text: "Follow up", onStarted: accepted });
    expect(steerNativeCodexSessionTurn).toHaveBeenCalledWith(root, id, "native-active-turn", expect.any(Array), root);
    expect(accepted).toHaveBeenCalledOnce();
    expect(mocks.open).not.toHaveBeenCalled();
  });
  it('does not steer a recovery prompt into a turn that resumed before dispatch', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(true);
    vi.mocked(getNativeCodexSessionTurnId).mockReturnValue('resumed-turn');
    const accepted = vi.fn();
    await sendCodexCliSessionMessage({ sessionId: id, text: 'Continue if not completed', interruptedOnly: true, onStarted: accepted });
    expect(steerNativeCodexSessionTurn).not.toHaveBeenCalled();
    expect(startNativeCodexSessionTurn).not.toHaveBeenCalled();
    expect(accepted).not.toHaveBeenCalled();
    expect(mocks.open).not.toHaveBeenCalled();
  });
  it('refreshes the native summary used by dashboard send guards', async () => {
    await writeFile(path.join(root, 'session_index.jsonl'), JSON.stringify({ id, thread_name: 'Chat' }) + '\n');
    vi.mocked(readNativeCodexSessionRunning).mockImplementation(async (_home, _id, _signal, fresh) => fresh ? false : true);
    await expect(readCodexCliSessionSummary(id, root, true)).resolves.toMatchObject({ status: 'idle', locked: false });
    expect(readNativeCodexSessionRunning).toHaveBeenCalledWith(root, id, undefined, true);
  });
  it.each([false, true])('preserves uploads once when a send becomes guidance for an active native turn (mixed: %s)', async mixed => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(true);
    vi.mocked(getNativeCodexSessionTurnId).mockReturnValue('native-active-turn');
    vi.mocked(steerNativeCodexSessionTurn).mockResolvedValue(true);
    const image = { id: 'image', name: 'image.png', kind: 'image' as const, mimeType: 'image/png', data: 'data:image/png;base64,iVBORw0KGgo=', size: 8 };
    const attachments = [image, ...(mixed ? [
      { id: 'notes', name: 'notes.txt', kind: 'text' as const, mimeType: 'text/plain', data: 'Notes', size: 5 },
      { id: 'report', name: 'report.pdf', kind: 'file' as const, mimeType: 'application/pdf', data: 'data:application/pdf;base64,JVBERi0=', size: 5 }
    ] : [])];
    await expect(sendCodexCliSessionMessage({ sessionId: id, text: 'Review this', attachments })).resolves.toBe('steered');
    expect(steerNativeCodexSessionTurn).toHaveBeenCalledWith(root, id, 'native-active-turn', expect.arrayContaining([{ type: 'image', url: image.data }]), root);
    if (mixed) {
      const input = vi.mocked(steerNativeCodexSessionTurn).mock.calls[0]![3] as Array<{ type: string; text?: string }>;
      const text = input.find(item => item.type === 'text')!.text!;
      expect(text.match(/<attached_file name="notes.txt"/g)).toHaveLength(1);
      expect(text.match(/<attachment_paths>/g)).toHaveLength(1);
    }
    expect(mocks.open).not.toHaveBeenCalled();
  });
  it('pins the account home while saving the question-reply fence', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    const save = preferenceStore.set.bind(preferenceStore);
    const spy = vi.spyOn(preferenceStore, 'set').mockImplementation((namespace, key, value) => {
      save(namespace, key, value);
      if (namespace === 'question-replies') process.env['CODEX_HOME'] = path.join(root, 'other-home');
    });
    try {
      const text = sessionQuestionReply({ id: 'ask', text: '', questions: [{ title: 'Continue?' }] }, { '0': 'Yes' });
      await expect(sendCodexCliSessionMessage({ sessionId: id, text })).rejects.toThrow('home changed');
      expect(startNativeCodexSessionTurn).not.toHaveBeenCalled();
      expect(mocks.open).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
  it.each([['cancelled', 2], ['cancelled', 3], ['home-changed', 2], ['home-changed', 3], ['stopped', 2], ['stopped', 3]] as const)('does not steer when %s during ownership check %s', async (scenario, boundary) => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    const controller = new AbortController();
    let reads = 0;
    vi.mocked(readNativeCodexSessionRunning).mockImplementation(async () => {
      if (++reads === boundary) {
        if (scenario === 'cancelled') controller.abort(new Error('Send cancelled'));
        if (scenario === 'home-changed') process.env['CODEX_HOME'] = path.join(root, 'other-home');
        if (scenario === 'stopped') writeCodexSessionPreference(root, id, { manualStop: true });
      }
      return true;
    });
    vi.mocked(getNativeCodexSessionTurnId).mockReturnValue('native-active-turn');
    vi.mocked(steerNativeCodexSessionTurn).mockResolvedValue(true);
    const accepted = vi.fn();
    await expect(sendCodexCliSessionMessage({ sessionId: id, text: 'Follow up', signal: controller.signal, onStarted: accepted })).rejects.toThrow(scenario === 'cancelled' ? 'cancelled' : scenario === 'home-changed' ? 'home changed' : 'stopped');
    expect(steerNativeCodexSessionTurn).not.toHaveBeenCalled();
    expect(mocks.open).not.toHaveBeenCalled();
    expect(accepted).not.toHaveBeenCalled();
  });
  it('refreshes stale running state on send and starts the message exactly once', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n' + JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: 'orphaned' } }) + '\n');
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(true);
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(false);
    const rpc = { request: vi.fn(async () => ({ thread: { id } })), close: vi.fn(), onNotification: () => () => undefined, onServerRequest: () => () => undefined, startAndWaitForTurn: vi.fn(async (_id, _params, _timeout, started) => started('recovered-turn')) };
    mocks.open.mockResolvedValue(rpc);
    const accepted = vi.fn();
    const notices: unknown[] = [];
    const unsubscribe = subscribeDashboardRealtime(event => { if (event.type === 'dashboard:notice') notices.push(event); });
    try {
      await sendCodexCliSessionMessage({ sessionId: id, text: 'Continue', onStarted: accepted });
      expect(readNativeCodexSessionRunning).toHaveBeenCalledWith(root, id, expect.any(AbortSignal), true);
      expect(rpc.startAndWaitForTurn).toHaveBeenCalledOnce();
      expect(accepted).toHaveBeenCalledOnce();
      expect(notices).toEqual([]);
      expect(steerNativeCodexSessionTurn).not.toHaveBeenCalled();
    } finally { unsubscribe(); }
  });
  it('keeps a live native writer without a verified turn locked and reports the conflict', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(true);
    await expect(sendCodexCliSessionMessage({ sessionId: id, text: 'Continue' })).rejects.toThrow('active turn could not be verified');
    expect(mocks.open).not.toHaveBeenCalled();
    expect(startNativeCodexSessionTurn).not.toHaveBeenCalled();
    expect(steerNativeCodexSessionTurn).not.toHaveBeenCalled();
  });
  it('preserves ownership inspection errors without attempting a turn', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    vi.mocked(readNativeCodexSessionRunning).mockRejectedValue(new Error('Writer inspection failed'));
    await expect(sendCodexCliSessionMessage({ sessionId: id, text: 'Continue' })).rejects.toThrow('Writer inspection failed');
    expect(mocks.open).not.toHaveBeenCalled();
    expect(startNativeCodexSessionTurn).not.toHaveBeenCalled();
  });
  it('sends once when the native turn finishes during the final ownership check', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValueOnce(true).mockResolvedValue(false);
    const rpc = { request: vi.fn(async () => ({ thread: { id } })), close: vi.fn(), onNotification: () => () => undefined, onServerRequest: () => () => undefined, startAndWaitForTurn: vi.fn(async (_id, _params, _timeout, started) => started('new-turn')) };
    mocks.open.mockResolvedValue(rpc);
    const accepted = vi.fn();
    await sendCodexCliSessionMessage({ sessionId: id, text: 'Follow up', onStarted: accepted });
    expect(rpc.startAndWaitForTurn).toHaveBeenCalledOnce();
    expect(accepted).toHaveBeenCalledOnce();
    expect(steerNativeCodexSessionTurn).not.toHaveBeenCalled();
  });
  it('preserves a failed native ownership recheck instead of replacing it with a busy error', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('Native owner disconnected during refresh'));
    await expect(sendCodexCliSessionMessage({ sessionId: id, text: 'Continue' })).rejects.toThrow('Native owner disconnected during refresh');
    expect(mocks.open).not.toHaveBeenCalled();
    expect(steerNativeCodexSessionTurn).not.toHaveBeenCalled();
  });
  it('bounds stalled ownership checks and never sends after a late response', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    let release!: (running: boolean) => void;
    vi.mocked(readNativeCodexSessionRunning).mockReturnValue(new Promise(resolve => { release = resolve; }));
    vi.useFakeTimers();
    try {
      const send = sendCodexCliSessionMessage({ sessionId: id, text: 'Continue' });
      const failed = expect(send).rejects.toThrow('Session ownership could not be verified. Your message was not sent.');
      await vi.waitFor(() => expect(readNativeCodexSessionRunning).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(25_001);
      await failed;
      expect(vi.mocked(readNativeCodexSessionRunning).mock.calls[0]?.[2]?.aborted).toBe(true);
      release(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(mocks.open).not.toHaveBeenCalled();
      expect(startNativeCodexSessionTurn).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  it.each(["active", "usage_limited", "paused"])("continues a native-owned %s goal once and reactivates interrupted paused work", async status => {
    await mkdir(path.join(root, "sessions"));
    const transcript = path.join(root, "sessions", `rollout-${id}.jsonl`);
    await writeFile(transcript, JSON.stringify({ type: "session_meta", payload: { id, cwd: root } }) + "\n" + JSON.stringify({ type: "event_msg", payload: { type: "task_failed", turn_id: "interrupted" } }) + "\n");
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
    vi.mocked(startNativeCodexSessionTurn).mockImplementationOnce(async (_home, _id, _turn, _signal, onStarted) => {
      await appendFile(transcript, ["task_started", "task_complete"].map(type => JSON.stringify({ type: "event_msg", payload: { type, turn_id: "native-goal" } })).join("\n") + "\n");
      onStarted?.("native-goal"); return true;
    });
    const completed = vi.fn();
    const unsubscribe = subscribeDashboardRealtime(event => { if (event.type === "dashboard:codex-session-live" && event.state.status === "completed") completed(event.state); });
    seedGoal(status);
    const rpc = { request: vi.fn(async () => ({ goal: { status: "active" } })), close: vi.fn() };
    mocks.open.mockResolvedValue(rpc);
    try {
      await resumeCodexSessionGoal({ id, title: "Native goal", status: "idle", interrupted: true, projectPath: root });
      if (status === "paused") {
        expect(rpc.request).toHaveBeenCalledExactlyOnceWith("thread/goal/set", { threadId: id, status: "active", origin: "automatic" }, 10_000);
        expect(rpc.request.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(startNativeCodexSessionTurn).mock.invocationCallOrder[0]!);
        expect(rpc.close).toHaveBeenCalledOnce();
      } else expect(mocks.open).not.toHaveBeenCalled();
      expect(startNativeCodexSessionTurn).toHaveBeenCalledExactlyOnceWith(root, id, { threadId: id, input: [{ type: "text", text: CODEX_GOAL_CONTINUE_PROMPT, text_elements: [] }], cwd: root }, expect.any(AbortSignal), expect.any(Function));
      await vi.waitFor(() => expect(completed).toHaveBeenCalledWith(expect.objectContaining({ sessionId: id, status: "completed" })));
    } finally { unsubscribe(); vi.mocked(getNativeCodexSessionRunning).mockReturnValue(undefined); }
  });
  it.each(["unavailable", "not-accepted", "unconfirmed", "complete", "blocked", "paused", "stopped"])("retains goal recovery without a prompt or private fallback when %s", async scenario => {
    await mkdir(path.join(root, "sessions"));
    await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id, cwd: root } }) + "\n" + JSON.stringify({ type: "event_msg", payload: { type: scenario === "stopped" ? "turn_aborted" : "task_complete", ...(scenario === "stopped" ? { reason: "user_cancelled" } : {}) } }) + "\n");
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(scenario === "unavailable" ? undefined : false);
    seedGoal(["complete", "blocked", "paused"].includes(scenario) ? scenario : "active");
    if (scenario === "unavailable") vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(undefined);
    if (scenario === "unconfirmed") vi.mocked(startNativeCodexSessionTurn).mockRejectedValueOnce(new Error("Unconfirmed native start"));
    await expect(resumeCodexSessionGoal({ id, title: "Goal", status: "idle", projectPath: root })).rejects.toThrow(scenario === "unconfirmed" ? "Unconfirmed" : scenario === "unavailable" ? "runtime is unavailable" : scenario === "not-accepted" ? "owner is unavailable" : "no longer eligible");
    expect(mocks.open).not.toHaveBeenCalled();
    expect(startNativeCodexSessionTurn).toHaveBeenCalledTimes(["not-accepted", "unconfirmed"].includes(scenario) ? 1 : 0);
  });
  it("runs storage-only lifecycle changes without discovering the recorded project", async () => {
    const project = path.join(root, "recorded-project"); await mkdir(project); await mkdir(path.join(root, "sessions"));
    await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id, cwd: project } }) + "\n");
    const rpc = { request: vi.fn(async () => ({})), close: vi.fn() }; mocks.open.mockResolvedValue(rpc);
    await renameCodexCliSession(id, "Renamed task"); await archiveCodexCliSession(id); await unarchiveCodexCliSession(id); await deleteCodexCliSession(id);
    expect(rpc.request.mock.calls.map(([method]) => method)).toEqual(["thread/name/set", "thread/archive", "thread/unarchive", "thread/delete"]);
    expect(mocks.open.mock.calls.map(([, cwd]) => cwd)).toEqual([root,root,root,root]);
    expect(mocks.spawn).not.toHaveBeenCalled(); expect(rpc.close).toHaveBeenCalledTimes(4);
  });
  it('renames a running private turn through its existing connection without waiting for its writer', async () => {
    let finish!: () => void;
    const completed = new Promise<void>(resolve => { finish = resolve; });
    const rpc = { request: vi.fn(async () => ({ thread: { id }, sandbox: { type: 'dangerFullAccess' }, activePermissionProfile: { id: ':danger-full-access' }, approvalPolicy: 'never' })), onServerRequest: () => () => undefined, onNotification: () => () => undefined,
      close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started('rename-active'); await completed; }) };
    mocks.open.mockResolvedValue(rpc);
    try {
      await startCodexCliSession({ text: 'Keep working', projectPath: root });
      await renameCodexCliSession(id, '  Updated   title  ');
      expect(mocks.open).toHaveBeenCalledOnce();
      expect(rpc.request).toHaveBeenLastCalledWith('thread/name/set', { threadId: id, name: 'Updated title' }, 10_000);
      expect(rpc.close).not.toHaveBeenCalled();
      expect(getCodexSessionLiveState(id)?.status).toBe('running');
      expect(readNewCodexCliSessionSummary(id)?.title).toBe('Updated title');
      expect(readCodexSessionTitleOverrides(root, [id]).get(id)).toBe('Updated title');
    } finally { finish(); await completed; await new Promise(resolve => setTimeout(resolve, 0)); }
  });
  it.each(['Owner disconnected', 'App-server request timed out'])('keeps the saved title when rename fails: %s', async error => {
    const rpc = { request: vi.fn().mockRejectedValue(new Error(error)), close: vi.fn() };
    mocks.open.mockResolvedValue(rpc);
    await expect(renameCodexCliSession(id, 'Unconfirmed title')).rejects.toThrow(error);
    expect(rpc.request).toHaveBeenCalledExactlyOnceWith('thread/name/set', { threadId: id, name: 'Unconfirmed title' }, 10_000);
    expect(readCodexSessionTitleOverrides(root, [id]).has(id)).toBe(false);
    expect(rpc.close).toHaveBeenCalledOnce();
  });
  it.each(['   ', 'x'.repeat(161)])('validates a new title before opening an app-server', async title => {
    await expect(renameCodexCliSession(id, title)).rejects.toThrow();
    expect(mocks.open).not.toHaveBeenCalled();
  });
  it("rejects a different selected project instead of sending in an unrelated workspace", async () => {
    const project = path.join(root, "recorded-project"); await mkdir(project); await mkdir(path.join(root, "sessions"));
    await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id, cwd: project } }) + "\n");
    await expect(sendCodexCliSessionMessage({ sessionId: id, text: "Continue", projectPath: root })).rejects.toThrow();
    expect(mocks.open).not.toHaveBeenCalled();
  });
  it("continues a goal in its recorded closed project through the official owner without a prompt", async () => {
    const project = path.join(root, "goal-project");
    await mkdir(project); await mkdir(path.join(root, "sessions"));
    const transcript = path.join(root, "sessions", `rollout-${id}.jsonl`);
    await writeFile(transcript, JSON.stringify({ type: "session_meta", payload: { id, cwd: project } }) + "\n");
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(false);
    seedGoal("active");
    vi.mocked(startNativeCodexSessionTurn).mockImplementationOnce(async (_home, _id, _turn, _signal, onStarted) => {
      await appendFile(transcript, JSON.stringify({ type: "event_msg", payload: { type: "task_complete", turn_id: "closed-project-goal" } }) + "\n");
      onStarted?.("closed-project-goal"); return true;
    });
    await resumeCodexSessionGoal({ id, title: "Goal", status: "idle", projectPath: project });
    expect(startNativeCodexSessionTurn).toHaveBeenCalledWith(root, id, { threadId: id, input: [{ type: "text", text: CODEX_GOAL_CONTINUE_PROMPT, text_elements: [] }], cwd: project }, expect.any(AbortSignal), expect.any(Function));
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.spawn).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(getCodexSessionLiveState(id)?.status).toBe("completed"));
  });
  it("rejects an unavailable project before launching App Server", async () => {
    await expect(resumeCodexSessionGoal({ id, title: "Missing project", status: "idle", projectPath: path.join(root, "missing") })).rejects.toThrow();
    expect(mocks.open).not.toHaveBeenCalled();
  });
  it("does not continue an existing session without a recorded or selected project", async () => {
    await expect(sendCodexCliSessionMessage({ sessionId: id, text: "Continue" })).rejects.toThrow("no project folder");
    expect(mocks.open).not.toHaveBeenCalled();
  });
  it("uses the selected App Server transport to continue a closed transcript-only project with composer settings", async () => {
    const project = path.join(root, "closed-project"), workspace = path.join(root, "open-project");
    await Promise.all([project, workspace, path.join(root, "sessions")].map(directory => mkdir(directory)));
    await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id, cwd: project } }) + "\n");
    const previousFolders = vscode.workspace.workspaceFolders;
    Object.assign(vscode.workspace, { workspaceFolders: [{ name: "open-project", uri: { fsPath: workspace } }] });
    const rpc = { request: vi.fn(async () => ({})), onServerRequest: () => () => undefined, onNotification: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started("resumed-turn"); }) };
    mocks.open.mockResolvedValue(rpc);
    try {
      await sendCodexCliSessionMessage({ sessionId: id, text: "continue", projectPath: project, model: "gpt-5", reasoningEffort: "high", sandboxMode: "read-only" });
      expect(mocks.open).toHaveBeenCalledWith(expect.anything(), project, undefined, "stdio");
      expect(rpc.request).toHaveBeenCalledWith("thread/resume", { threadId: id, cwd: project, excludeTurns: true });
      expect(rpc.startAndWaitForTurn).toHaveBeenCalledWith(id, expect.objectContaining({ cwd: project, model: "gpt-5", effort: "high", sandboxPolicy: expect.objectContaining({ type: "readOnly" }), input: [expect.objectContaining({ type: "text", text: "continue" })] }), expect.any(Number), expect.any(Function));
      expect(getCodexSessionLiveState(id)?.status).toBe("completed");
      expect(mocks.spawn).not.toHaveBeenCalled();
      expect(rpc.close).toHaveBeenCalled();
    } finally { Object.assign(vscode.workspace, { workspaceFolders: previousFolders }); }
  });
  it('steers a normal follow-up through the owned connection while its turn holds the mutation lease', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    let finish!: () => void;
    const completed = new Promise<void>(resolve => { finish = resolve; });
    const rpc = { request: vi.fn(async (method: string) => method === 'turn/steer' ? { turnId: 'held-turn' } : { thread: { id } }), onServerRequest: () => () => undefined, onNotification: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started('held-turn'); await completed; }) };
    mocks.open.mockResolvedValue(rpc);
    const first = sendCodexCliSessionMessage({ sessionId: id, text: 'Initial message' });
    const accepted = vi.fn();
    try {
      await vi.waitFor(() => expect(getCodexSessionLiveState(id)?.turnId).toBe('held-turn'));
      vi.mocked(readNativeCodexSessionRunning).mockImplementation(async () => { throw new Error('Optional native discovery must not block owned guidance'); });
      await expect(sendCodexCliSessionMessage({ sessionId: id, text: 'Follow up immediately', onStarted: accepted })).resolves.toBe('steered');
      expect(accepted).toHaveBeenCalledOnce();
      expect(rpc.request).toHaveBeenCalledWith('turn/steer', expect.objectContaining({ threadId: id, expectedTurnId: 'held-turn' }));
      expect(mocks.open).toHaveBeenCalledOnce();
      expect(rpc.startAndWaitForTurn).toHaveBeenCalledOnce();
    } finally { finish(); await first; }
  });
  it("steers only the expected owned turn through its existing connection", async () => {
    let finish!: () => void;
    const completed = new Promise<void>((resolve) => { finish = resolve; });
    const rpc = { request: vi.fn(async (method: string) => method === "turn/steer" ? { turnId: "turn-1" } : { thread: { id }, sandbox: { type: "dangerFullAccess" }, activePermissionProfile: { id: ":danger-full-access" }, approvalPolicy: "never" }), onServerRequest: () => () => undefined, onNotification: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started("turn-1"); await completed; }) };
    mocks.open.mockResolvedValue(rpc);
    try {
      await startCodexCliSession({ text: "First prompt", projectPath: root });
      expect(readNewCodexCliSessionSummary(id)?.steerTurnId).toBe("turn-1");
      process.env["CODEX_HOME"] = path.join(root, "other-home");
      try {
        expect(readNewCodexCliSessionSummary(id)?.steerTurnId).toBeUndefined();
        await expect(steerCodexCliSessionTurn({ sessionId: id, expectedTurnId: "turn-1", text: "Wrong home" })).rejects.toThrow(/does not own/);
        expect(rpc.request).not.toHaveBeenCalledWith("turn/steer", expect.anything());
      } finally { process.env["CODEX_HOME"] = root; }
      await expect(steerCodexCliSessionTurn({ sessionId: id, expectedTurnId: "other", text: "Guide" })).rejects.toThrow(/turn changed/);
      vi.mocked(getNativeCodexSessionRunning).mockReturnValue(true);
      await steerCodexCliSessionTurn({ sessionId: id, expectedTurnId: "turn-1", text: "Guide" });
      expect(steerNativeCodexSessionTurn).not.toHaveBeenCalled();
      expect(rpc.request).toHaveBeenCalledWith("turn/steer", { threadId: id, expectedTurnId: "turn-1", input: [expect.objectContaining({ text: "Guide", type: "text" })] });
      expect(mocks.open).toHaveBeenCalledTimes(1);
      expect(getCodexSessionLiveState(id)?.status).toBe("running");
    } finally { finish(); await completed; await new Promise((resolve) => setTimeout(resolve, 0)); }
    await expect(steerCodexCliSessionTurn({ sessionId: id, expectedTurnId: "turn-1", text: "Guide" })).rejects.toThrow(/does not own/);
  });
  it("acknowledges the first accepted turn immediately and stops through App Server without launching exec", async () => {
    let finish!: () => void;
    const completed = new Promise<void>((resolve) => { finish = resolve; });
    const rpc = { request: vi.fn(async () => ({ thread: { id }, sandbox: { type: "readOnly" }, approvalPolicy: "never" })), onServerRequest: () => () => undefined, onNotification: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => { started("turn-1"); await completed; }) };
    mocks.open.mockResolvedValue(rpc);
    try {
      await expect(startCodexCliSession({ text: "First prompt", projectPath: root, reasoningEffort: "high", sandboxMode: "read-only" })).resolves.toBe(id);
      expect(rpc.request).toHaveBeenCalledWith("thread/start", expect.objectContaining({ cwd: root, sandbox: "read-only" }));
      expect(rpc.startAndWaitForTurn).toHaveBeenCalledWith(id, expect.objectContaining({ effort: "high", input: [expect.objectContaining({ type: "text", text: "First prompt" })] }), expect.any(Number), expect.any(Function));
      expect(readNewCodexCliSessionSummary(id)).toMatchObject({ status: "running", canStop: true, sandboxMode: "read-only", access: {mode:"read-only"} });
      expect(await Promise.all([cancelCodexCliSessionTurn(id), cancelCodexCliSessionTurn(id)])).toEqual([true, true]);
      expect(rpc.request.mock.calls.filter(([method]) => method === 'turn/interrupt')).toHaveLength(1);
      expect(readCodexSessionPreferences(root, [id]).get(id)?.manualStop).toBe(true);
      expect(rpc.request).toHaveBeenCalledWith("turn/interrupt", { threadId: id, turnId: "turn-1" }, 10000);
      expect(mocks.spawn).not.toHaveBeenCalled();
    } finally { finish(); await completed; await new Promise((resolve) => setTimeout(resolve, 0)); }
    expect(rpc.close).toHaveBeenCalled();
  });
  it("keeps acknowledged Stop cancelled when closing the private connection disconnects the turn", async () => {
    let disconnect!: (error: Error) => void;
    let notifyDisconnect!: (error: Error) => void;
    const rpc = { request: vi.fn(async () => ({ thread: { id }, sandbox: { type: "readOnly" }, approvalPolicy: "never" })), onServerRequest: () => () => undefined, onNotification: () => () => undefined,
      onDisconnect: (listener: typeof notifyDisconnect) => { notifyDisconnect = listener; return () => undefined; },
      close: vi.fn(() => { const error = new CodexAppServerDisconnectedError("Connection closed"); notifyDisconnect?.(error); disconnect?.(error); }),
      startAndWaitForTurn: vi.fn((_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => new Promise<void>((_resolve, reject) => { disconnect = reject; started("stop-turn"); })) };
    mocks.open.mockResolvedValue(rpc);
    await expect(startCodexCliSession({ text: "First prompt", projectPath: root, sandboxMode: "read-only" })).resolves.toBe(id);
    expect(await cancelCodexCliSessionTurn(id)).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(getCodexSessionLiveState(id)?.status).toBe("cancelled");
  });
  it('verifies recovery state after a disconnected private turn releases its writer', async () => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    let disconnect!: (error: Error) => void;
    const turn = new Promise<void>((_, reject) => { disconnect = reject; });
    let release!: () => void;
    const closing = new Promise<void>(resolve => { release = resolve; });
    const rpc = {
      request: vi.fn(async () => ({ thread: { id }, sandbox: { type: 'readOnly' }, approvalPolicy: 'never' })),
      onServerRequest: () => () => undefined,
      onNotification: () => () => undefined,
      close: vi.fn(() => closing),
      startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started: (id: string) => void) => {
        started('disconnected-turn');
        await turn;
      })
    };
    mocks.open.mockResolvedValue(rpc);
    await startCodexCliSession({ text: 'First prompt', projectPath: root, sandboxMode: 'read-only' });
    try {
      expect(await readCodexCliSessionSummary(id, root, false)).toMatchObject({ status: 'running' });
      disconnect(new CodexAppServerDisconnectedError('Connection closed'));
      await vi.waitFor(() => expect(rpc.close).toHaveBeenCalled());
      expect(getCodexSessionLiveState(id)?.status).toBe('disconnected');
      const inspection = readCodexCliSessionSummary(id, root, false);
      const observed = vi.fn();
      void inspection.then(observed, observed);
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(observed).not.toHaveBeenCalled();
      release();
      await expect(inspection).resolves.toMatchObject({ status: 'idle' });
    } finally { release(); }
  });
  it.each(['follow-up', 'archive', 'delete', 'new-session-delete'])('accepts %s after completion while the previous private writer is still closing', async operation => {
    await mkdir(path.join(root, 'sessions'));
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), JSON.stringify({ type: 'session_meta', payload: { id, cwd: root } }) + '\n');
    let finish!: () => void, release!: () => void, ready!: () => void;
    const turn = new Promise<void>(resolve => { finish = resolve; });
    const closing = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { ready = resolve; });
    const notifications = new Set<(method: string, value: unknown) => void>();
    const rpc = { request: vi.fn(async () => ({ thread: { id }, sandbox: { type: 'readOnly' }, approvalPolicy: 'never' })), onServerRequest: () => () => undefined,
      onNotification: (listener: (method: string, value: unknown) => void) => { notifications.add(listener); return () => notifications.delete(listener); },
      close: vi.fn(() => closing), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, onStarted: (id: string) => void) => { onStarted('first-turn'); ready(); await turn; }) };
    const next = { ...rpc, request: vi.fn(async () => ({ sandbox: { type: 'readOnly' }, approvalPolicy: 'never' })), close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, onStarted: (id: string) => void) => { onStarted('next-turn'); }) };
    mocks.open.mockResolvedValueOnce(rpc).mockResolvedValue(next);
    const first = operation === 'new-session-delete' ? startCodexCliSession({ text: 'First', projectPath: root, sandboxMode: 'read-only' }) : sendCodexCliSessionMessage({ sessionId: id, text: 'First', projectPath: root, sandboxMode: 'read-only' });
    try {
      await started;
      for (const notify of notifications) notify('turn/completed', { threadId: id, turn: { id: 'first-turn', status: 'completed' } });
      finish();
      await vi.waitFor(() => expect(rpc.close).toHaveBeenCalled());
      const followUp = operation === 'archive' ? archiveCodexCliSession(id) : operation.includes('delete') ? deleteCodexCliSession(id) : sendCodexCliSessionMessage({ sessionId: id, text: 'Follow-up', projectPath: root, sandboxMode: 'read-only' });
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(next.request).not.toHaveBeenCalled();
      release();
      await first;
      await expect(followUp).resolves.toBeUndefined();
      if (operation === 'follow-up') expect(next.startAndWaitForTurn).toHaveBeenCalledOnce();
      else expect(next.request).toHaveBeenCalledWith(operation === 'archive' ? 'thread/archive' : 'thread/delete', expect.anything(), expect.anything());
    } finally { finish(); release(); await first; }
  });
  it("reports initialization failure without silently falling back to CLI exec", async () => {
    mocks.open.mockRejectedValue(new Error("initialize unavailable"));
    await expect(startCodexCliSession({ text: "First prompt", projectPath: root })).rejects.toThrow("initialize unavailable");
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
  it("reports a rejected first turn and closes its App Server connection", async () => {
    const rpc = { request: vi.fn(async () => ({ thread: { id }, sandbox: { type: "dangerFullAccess" }, activePermissionProfile: { id: ":danger-full-access" }, approvalPolicy: "never" })), onServerRequest: () => () => undefined, onNotification: () => () => undefined, close: vi.fn(), startAndWaitForTurn: vi.fn(async () => { throw new Error("Quota unavailable. Switch accounts."); }) };
    mocks.open.mockResolvedValue(rpc);
    await expect(startCodexCliSession({ text: "First prompt", projectPath: root })).rejects.toThrow("Quota unavailable");
    expect(rpc.close).toHaveBeenCalled();
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
});

it('updates an idle session through Codex without starting or replaying a user turn', async () => {
  await mkdir(path.join(root,'sessions'));
  await writeFile(path.join(root,'session_index.jsonl'),JSON.stringify({id,thread_name:'Access session'})+'\n');
  await writeFile(path.join(root,'sessions',`rollout-${id}.jsonl`),JSON.stringify({type:'session_meta',payload:{id,cwd:root}})+'\n');
  const listeners = new Set<(method: string, value: unknown) => void>();
  const rpc={request:vi.fn(async(method: string)=>{ if(method==='thread/settings/update') for(const listener of listeners) listener('thread/settings/updated',{threadId:id,threadSettings:{sandboxPolicy:{type:'readOnly',networkAccess:false}}}); return {}; }),onNotification:(listener: (method:string,value:unknown)=>void)=>{listeners.add(listener);return()=>listeners.delete(listener);},close:vi.fn()};mocks.open.mockResolvedValue(rpc);
  const access=await setCodexSessionAccess(id,'read-only');expect(access.mode).toBe('read-only');
  expect(rpc.request.mock.calls.map(call=>call[0])).toEqual(['thread/resume','thread/settings/update']);
  expect(rpc.request).toHaveBeenLastCalledWith('thread/settings/update',{threadId:id,sandboxPolicy:{type:'readOnly',networkAccess:false}},10000);
  expect(rpc.close).toHaveBeenCalledOnce();
  expect((await readCodexCliSessionSummary(id,root))?.access?.mode).toBe('read-only');
});
it('keeps access unchanged when the native owner cannot confirm the change', async () => {
  await mkdir(path.join(root,'sessions'));
  await writeFile(path.join(root,'session_index.jsonl'),JSON.stringify({id,thread_name:'Access session'})+'\n');
  await writeFile(path.join(root,'sessions',`rollout-${id}.jsonl`),JSON.stringify({type:'session_meta',payload:{id,cwd:root}})+'\n');
  vi.mocked(updateNativeCodexSessionAccess).mockRejectedValueOnce(new Error('Outcome unconfirmed'));
  await expect(setCodexSessionAccess(id,'danger-full-access')).rejects.toThrow('unconfirmed');
  expect(mocks.open).not.toHaveBeenCalled();expect((await readCodexCliSessionSummary(id,root))?.access).toBeUndefined();
});

it('resumes opaque managed permissions without replacing their exclusions with a legacy sandbox',async()=>{
  await mkdir(path.join(root,'sessions'));
  const profile={type:'managed',file_system:{type:'restricted',entries:[{path:{type:'path',path:root},access:'write'},{path:{type:'path',path:path.join(root,'private')},access:'none'}]},network:'restricted'};
  const lines=[{type:'session_meta',payload:{id,cwd:root}},{type:'turn_context',payload:{turn_id:'old',sandbox_policy:{type:'workspace-write',writable_roots:[root]},permission_profile:profile}},{type:'event_msg',payload:{type:'task_complete',turn_id:'old'}}];
  await writeFile(path.join(root,'sessions',`rollout-${id}.jsonl`),lines.map(value=>JSON.stringify(value)).join('\n')+'\n');
  await readCodexCliSessionSummary(id,root);
  const rpc={request:vi.fn(async()=>({sandbox:{type:'workspaceWrite',writableRoots:[root]}})),onServerRequest:()=>()=>{},onNotification:()=>()=>{},close:vi.fn(),startAndWaitForTurn:vi.fn(async(_id:string,_params:unknown,_timeout:number,started:(id:string)=>void)=>{started('next');})};mocks.open.mockResolvedValue(rpc);
  await sendCodexCliSessionMessage({sessionId:id,text:'Continue',projectPath:root});
  expect(rpc.request).toHaveBeenCalledWith('thread/resume',{threadId:id,cwd:root,excludeTurns:true});
  const turn=rpc.startAndWaitForTurn.mock.calls[0]?.[1];expect(turn).not.toHaveProperty('sandboxPolicy');expect(turn).not.toHaveProperty('permissions');
});

it('discovers live models over stale cache, reads all pages and refreshes after credentials change', async () => {
  let fallbackIds = 'gpt-6.2-sol';
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === 'codexFallbackModelIds' ? fallbackIds : fallback, update: vi.fn(async (_key, value) => { fallbackIds = value; }) } as never);
  await writeFile(path.join(root, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'stale-model', visibility: 'list' }] }));
  await writeFile(path.join(root, 'config.toml'), 'model = "live-two"\n');
  const request = vi.fn(async (_method: string, params: any) => params.cursor ? { data: [{ id: 'live-two', displayName: 'Live two', defaultReasoningEffort: 'high', supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }], nextCursor: null } : { data: [null, { id: 'live-one' }, { id: 'hidden', hidden: true }], nextCursor: 'next' });
  mocks.open.mockResolvedValue({ request, close: vi.fn() });
  const config = await readCodexCliComposerConfig(root, false);
  expect(config.models.filter(model => model.provider !== 'claude').map(model => model.id)).toEqual(['live-one', 'live-two']);
  expect(config.modelDiscoveryWarning).toBeUndefined();
  expect(config.models.some(model => model.id === 'stale-model')).toBe(false);
  expect(config.models.find(model => model.id === 'gpt-6.2-sol')).toBeUndefined();
  expect(fallbackIds).toBe('gpt-6.2-sol');
  expect(config.defaultModel).toBe('live-two'); expect(config.defaultReasoningEffort).toBe('high');
  expect(request).toHaveBeenCalledWith('model/list', expect.objectContaining({ cursor: 'next' }), expect.any(Number));
  await readCodexCliComposerConfig(root, false); expect(request).toHaveBeenCalledTimes(2);
  await writeFile(path.join(root, 'auth.json'), JSON.stringify({ access_token: 'changed' }));
  await readCodexCliComposerConfig(root, false); expect(request).toHaveBeenCalledTimes(4);
  await readCodexCliComposerConfig(root, false, true); expect(request).toHaveBeenCalledTimes(6);
});
it.each(['offline', 'duplicate-cursor'])('keeps cached models with a warning when live discovery is incomplete: %s', async scenario => {
  await writeFile(path.join(root, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'saved-model', visibility: 'list' }] }));
  const request = vi.fn(async () => { if (scenario === 'offline') throw new Error('Disconnected'); return { data: [{ id: 'partial' }], nextCursor: 'same' }; });
  mocks.open.mockResolvedValue({ request, close: vi.fn() });
  const config = await readCodexCliComposerConfig(root);
  expect(config.models.map(model => model.id)).toEqual(expect.arrayContaining(['saved-model','gpt-6.2-sol','gpt-6.2-astra'])); expect(config.modelDiscoveryWarning).toContain('saved catalog');
  if (scenario === 'duplicate-cursor') expect(request).toHaveBeenCalledTimes(2);
});

it('tests the exact model in an ephemeral read-only thread and preserves native failures', async () => {
  const rpc = { request: vi.fn(async () => ({ thread: { id, ephemeral: true }, model: 'custom-model' })), close: vi.fn(), startAndWaitForTurn: vi.fn(async () => undefined) };
  mocks.open.mockResolvedValue(rpc);
  await expect(testCodexModel('custom-model')).resolves.toContain('successfully');
  expect(rpc.request).toHaveBeenCalledWith('thread/start', expect.objectContaining({ model: 'custom-model', ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never' }), 10_000);
  expect(rpc.startAndWaitForTurn).toHaveBeenCalledWith(id, expect.objectContaining({ model: 'custom-model' }), 15_000, expect.any(Function));
  rpc.startAndWaitForTurn.mockRejectedValueOnce(new Error('This account cannot use custom-model'));
  await expect(testCodexModel('custom-model')).rejects.toThrow('This account cannot use');
  expect(rpc.close).toHaveBeenCalled();
});
it('does not treat model substitution as a successful availability test', async () => {
  const rpc = { request: vi.fn(async () => ({ thread: { id, ephemeral: true }, model: 'different-model' })), close: vi.fn(), startAndWaitForTurn: vi.fn() };
  mocks.open.mockResolvedValue(rpc);
  await expect(testCodexModel('custom-model')).rejects.toThrow('did not confirm');
  expect(rpc.startAndWaitForTurn).not.toHaveBeenCalled();
});
it('interrupts an unfinished test and preserves its original timeout even when interruption fails', async () => {
  const rpc = { request: vi.fn(async (method: string) => {
    if (method === 'turn/interrupt') throw new Error('Connection lost');
    return { thread: { id, ephemeral: true }, model: 'custom-model' };
  }), close: vi.fn(), startAndWaitForTurn: vi.fn(async (_id: string, _params: unknown, _timeout: number, started?: (id: string) => void) => { started?.('test-turn'); throw new Error('Test request timed out'); }) };
  mocks.open.mockResolvedValue(rpc);
  await expect(testCodexModel('custom-model')).rejects.toThrow('Test request timed out');
  expect(rpc.request).toHaveBeenCalledWith('turn/interrupt', { threadId: id, turnId: 'test-turn' }, 1000);
  expect(rpc.close).toHaveBeenCalledOnce();
});
it('keeps custom provider catalogs separate from OpenAI fallbacks', async () => {
  await writeFile(path.join(root, 'config.toml'), 'model_provider = "custom"\n');
  mocks.open.mockResolvedValue({ request: vi.fn(async () => ({ data: [{ id: 'provider-model' }] })), close: vi.fn() });
  const config = await readCodexCliComposerConfig(root, false);
  expect(config.models.map(model => model.id)).toEqual(['provider-model']);
  expect(config.modelDiscoveryWarning).toBeUndefined();
});
it('keeps discovered models available when fallback settings are malformed', async () => {
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === 'codexFallbackModelIds' ? 'bad$model' : fallback } as never);
  mocks.open.mockResolvedValue({ request: vi.fn(async () => ({ data: [{ id: 'live-model' }] })), close: vi.fn() });
  const config = await readCodexCliComposerConfig(root, false);
  expect(config.models.map(model => model.id)).toEqual(['live-model']);
  expect(config.modelDiscoveryWarning).toBeUndefined();
});
it('preserves custom fallbacks while loading fresh models and keeps native failures visible', async () => {
  let ids = 'custom-model';
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === 'codexFallbackModelIds' ? ids : fallback, update: vi.fn(async (_key, value) => { ids = value; }) } as never);
  const request = vi.fn().mockResolvedValueOnce({ data: [{ id: 'old-model' }] }).mockResolvedValueOnce({ data: [{ id: 'new-model', displayName: 'New live model' }] });
  mocks.open.mockResolvedValue({ request, close: vi.fn() });
  await readCodexCliComposerConfig(root, false);
  await expect(loadCodexModels()).resolves.toMatchObject({ ids: expect.stringContaining('gpt-6.2-sol'), message: expect.stringContaining('Loaded 1 models') });
  const config = await readCodexCliComposerConfig(root, false);
  expect(config.models[0]).toMatchObject({ id: 'new-model', label: 'New live model' });
  expect(request).toHaveBeenCalledTimes(2);
  request.mockRejectedValueOnce(new Error('Sign-in expired'));
  await expect(loadCodexModels()).rejects.toThrow('Sign-in expired');
  expect(ids.split('\n')).toEqual(expect.arrayContaining(['custom-model', 'new-model', 'gpt-6.2-sol', 'gpt-6.2-astra']));
});


it('hides Codex models only when every saved account is disabled', async () => {
  await writeFile(path.join(root, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'saved-model', visibility: 'list' }] }));
  const account = (id: string, enabled: boolean) => ({ id, email: `${id}@example.test`, accountId: id, enabled, isActive: false, createdAt: 1, updatedAt: 1 });
  const listed = async (accounts: ReturnType<typeof account>[]) => {
    saveAccountIndex(preferenceStore, { accounts } as never);
    return (await readCodexCliComposerConfig()).models.some(model => model.id === 'saved-model');
  };
  expect(await listed([account('one', false), account('two', true)])).toBe(true);
  expect(await listed([account('one', false), account('two', false)])).toBe(false);
  expect((await readCodexCliComposerConfig(undefined, false)).models.some(model => model.id === 'saved-model')).toBe(true);
  expect(await listed([])).toBe(true);
});

it('keeps API model catalogues available when session modules are disabled', async () => {
  await writeFile(path.join(root, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'api-only-model', display_name: 'API model', visibility: 'list' }] }));
  vi.mocked(isRuntimeModuleEnabled).mockReturnValue(false);
  try {
    expect((await readCodexCliComposerConfig()).models).toEqual([]);
    expect((await readCodexCliComposerConfig(undefined, false)).models.some(model => model.id === 'api-only-model')).toBe(true);
  } finally { vi.mocked(isRuntimeModuleEnabled).mockReturnValue(true); }
});
