import { appendFile, mkdtemp, mkdir, rm, truncate, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import * as vscode from "vscode";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ heldLocks: new Set<string>(), nativeHeldLocks: new Set<string>(), ownerStartedAt: undefined as number | undefined, nativeProbeError: false, probes: [] as string[][], lockError: undefined as string | undefined, openRpc: vi.fn() }));
vi.mock("fs/promises", async (original) => {
  const fs = await original<typeof import("fs/promises")>();
  return { ...fs, open: (...args: Parameters<typeof fs.open>) => {
    if (String(args[0]).endsWith(".lock")) {
      const code = mocks.lockError ?? (mocks.heldLocks.has(String(args[0])) ? "EBUSY" : undefined);
      if (code) return Promise.reject(Object.assign(new Error(code), { code }));
    }
    return fs.open(...args);
  } };
});
vi.mock("child_process", async (original) => {
  const child = await original<typeof import("child_process")>();
  return { ...child, execFile: (...args: any[]) => {
    if (/(?:^|[\\/])powershell\.exe$/i.test(String(args[0]))) { mocks.probes.push(args[1]); args.at(-1)(mocks.nativeProbeError ? new Error("inspection timeout") : null, JSON.stringify([...mocks.nativeHeldLocks].map(path => ({ path, ownerStartedAt: mocks.ownerStartedAt ?? null })))); return {}; }
    if (args[0] === "lsof") { args.at(-1)(mocks.lockError ? Object.assign(new Error(mocks.lockError), { code: mocks.lockError }) : null, mocks.lockError ? "" : [...mocks.heldLocks].map((file) => `n${file}`).join("\n")); return {}; }
    return (child.execFile as any)(...args);
  } };
});
vi.mock("../src/services/codexAppServerRpc", () => ({ CodexAppServerRpc: { open: mocks.openRpc }, CodexAppServerTurnInterruptedError: class extends Error {}, CodexAppServerDisconnectedError: class extends Error {} }));
import { getCodexSessionReadNotice, onDidInspectRunningCodexSessions, readCodexArchiveMaintenanceState, readCodexCliSessions, readCodexCliSessionSummary, readCodexCliSessionMessages, readQuotaInterruptedCodexSessionIds, readRecentRunningCodexSessionIds, readRunningCodexSessionIds, sendCodexCliSessionMessage } from "../src/services/codexSessionResume";
import { readAutoResumeCodexSessionIds } from "../src/services/codexSessionAutoResumeSelection";
import { getNativeCodexSessionRunning, readNativeCodexSessionRunning } from "../src/services/codexNativeSessionStatus";

const id = "01a04882-d037-7a42-ad24-9afb61901188";
let home: string;
let transcript: string;
let lock: string;
let previousHome: string | undefined;
const event = (type: string, turnId = "turn-1") => JSON.stringify({ type: "event_msg", payload: { type, turn_id: turnId } }) + "\n";
const select = (previous: string[] = []) => readAutoResumeCodexSessionIds(home, [home], [], undefined, "running", false, undefined, undefined, previous);

beforeEach(async () => {
  vi.mocked(readNativeCodexSessionRunning).mockReset().mockResolvedValue(undefined);
  home = await mkdtemp(path.join(os.tmpdir(), "codex-running-state-"));
  previousHome = process.env["CODEX_HOME"];
  process.env["CODEX_HOME"] = home;
  vi.stubEnv("CODEX_CLI_PATH", process.execPath);
  transcript = path.join(home, "sessions", `rollout-${id}.jsonl`);
  lock = path.join(home, "thread-writer-locks", `${id}.lock`);
  await mkdir(path.dirname(transcript));
  await mkdir(path.dirname(lock));
  await writeFile(lock, "");
  mocks.heldLocks.add(lock);
  await writeFile(path.join(home, "session_index.jsonl"), JSON.stringify({ id, thread_name: "Session" }));
  await writeFile(transcript, JSON.stringify({ type: "session_meta", payload: { source: "vscode", cwd: home } }) + "\n" + event("task_started"));
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === "codexSessionTransport" ? "cli" : fallback } as vscode.WorkspaceConfiguration);
});
afterEach(async () => {
  vi.useRealTimers();
  if (previousHome === undefined) delete process.env["CODEX_HOME"]; else process.env["CODEX_HOME"] = previousHome;
  mocks.heldLocks.clear(); mocks.nativeHeldLocks.clear(); mocks.ownerStartedAt = undefined; mocks.nativeProbeError = false; mocks.lockError = undefined; mocks.openRpc.mockReset();
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (_key: string, fallback?: unknown) => fallback } as vscode.WorkspaceConfiguration);
  await rm(home, { recursive: true, force: true });
});

describe("shared running-session detection and auto resume", () => {
  it.skipIf(process.platform !== 'win32').each([false, true])('does not mistake restored ownership for an executing turn (fresh settings: %s)', async settings => {
    const old = new Date(Date.now() - 35 * 60_000);
    await writeFile(transcript, JSON.stringify({ type: 'session_meta', payload: { source: 'vscode', cwd: home } }) + '\n' + JSON.stringify({ timestamp: old.toISOString(), type: 'event_msg', payload: { type: 'task_started', turn_id: 'turn-1' } }) + '\n');
    mocks.nativeHeldLocks.add(lock);
    mocks.ownerStartedAt = Date.now() - 10 * 60_000;
    if (settings) await appendFile(transcript, JSON.stringify({ timestamp: new Date().toISOString(), type: 'event_msg', payload: { type: 'thread_settings_applied' } }) + '\n');
    else await utimes(transcript, old, old);
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: 'idle', interrupted: true, canStop: false, runningSince: undefined });
    expect(await readRunningCodexSessionIds(home)).toEqual([]);
    expect(await select()).toEqual([]);
    expect(await select([id])).toEqual([id]);
    const sessions = await readCodexCliSessions(home);
    expect(sessions[0]?.status).toBe('idle');
    expect(getCodexSessionReadNotice(sessions)).toBeUndefined();
    expect(await readCodexArchiveMaintenanceState(id, home, true)).toMatchObject({ status: 'running' });
    await expect(sendCodexCliSessionMessage({ sessionId: id, text: 'Continue' })).rejects.toThrow('still owns its writer');
    expect(mocks.openRpc).not.toHaveBeenCalled();
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(true);
    expect(await readRunningCodexSessionIds(home)).toEqual([id]);
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(undefined);
    await appendFile(transcript, JSON.stringify({ timestamp: new Date().toISOString(), type: 'event_msg', payload: { type: 'task_started', turn_id: 'new-turn' } }) + '\n');
    expect(await readRunningCodexSessionIds(home)).toEqual([id]);
  });

  it.skipIf(process.platform !== 'win32')('keeps a quiet long turn running when its writer predates execution', async () => {
    const old = new Date(Date.now() - 35 * 60_000);
    await utimes(transcript, old, old);
    mocks.nativeHeldLocks.add(lock);
    mocks.ownerStartedAt = Date.now() - 60 * 60_000;
    expect(await readRunningCodexSessionIds(home)).toEqual([id]);
    expect(await select()).toEqual([id]);
  });

  it.skipIf(process.platform !== 'win32').each([false, true])('rechecks a cached writer on send without deleting its lock (still held: %s)', async held => {
    mocks.nativeHeldLocks.add(lock);
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: 'running', locked: true });
    if (!held) { mocks.nativeHeldLocks.clear(); mocks.heldLocks.clear(); }
    const rpc = { request: vi.fn(async () => ({ thread: { id } })), close: vi.fn(), onNotification: () => () => undefined, onServerRequest: () => () => undefined, startAndWaitForTurn: vi.fn(async () => undefined) };
    mocks.openRpc.mockResolvedValue(rpc);
    const send = sendCodexCliSessionMessage({ sessionId: id, text: 'Continue' });
    if (held) {
      await expect(send).rejects.toThrow('live writer, but its Codex owner could not be reached');
      expect(mocks.openRpc).not.toHaveBeenCalled();
    } else {
      await expect(send).resolves.toBeUndefined();
      expect(rpc.startAndWaitForTurn).toHaveBeenCalledOnce();
    }
    expect(mocks.probes.some(args => args.includes(path.dirname(lock)) && args.includes('-SessionId') && args.includes(id))).toBe(true);
    await expect((await import('node:fs/promises')).stat(lock)).resolves.toMatchObject({ size: 0 });
  });
  it.each([false, true])('recognizes terminal sandbox failures while leaving provider retries active (%s)', async willRetry => {
    await appendFile(transcript, JSON.stringify({ type: 'event_msg', payload: { type: 'error', turn_id: 'turn-1', error: { message: 'Windows sandbox setup failed' }, will_retry: willRetry } }) + '\n');
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: willRetry ? 'running' : 'idle' });
  });
  it.each([false, true])('recognizes terminal stream rate limits while leaving provider retries active (%s)', async willRetry => {
    await appendFile(transcript, JSON.stringify({ type: 'event_msg', payload: { type: 'error', turn_id: 'turn-1', error: { message: 'exceeded retry limit, last status: 429 Too Many Requests', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 429 } } }, will_retry: willRetry } }) + '\n');
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: willRetry ? 'running' : 'idle' });
  });
  it.each(['disabled','managed'])('detects %s permission profiles directly from the native database',async type=>{
    const database=new DatabaseSync(path.join(home,'state_5.sqlite'));
    const policy=type==='disabled'?{type}:{type,file_system:{type:'restricted',entries:[{path:{type:'path',path:home},access:'write'}]},network:'restricted'};
    database.exec('CREATE TABLE threads (id TEXT PRIMARY KEY,cwd TEXT,sandbox_policy TEXT,updated_at INTEGER)');
    database.prepare('INSERT INTO threads VALUES (?,?,?,?)').run(id,home,JSON.stringify(policy),Math.floor(Date.now()/1000));database.close();
    expect((await readCodexCliSessionSummary(id,home))?.access?.mode).toBe(type==='disabled'?'danger-full-access':'workspace-write');
  });

  it("keeps retry errors separate from tools and deduplicates capacity errors within their own turn", async () => {
    const record = (payload: unknown) => JSON.stringify({ type: "event_msg", payload }) + "\n";
    const error = { message: "Selected model is at capacity.", codex_error_info: "server_overloaded" };
    await appendFile(transcript, record({ type: "item_started", item: { id: "active-tool", type: "mcpToolCall", server: "mcp", tool: "check" } }) + record({ type: "error", turn_id: "turn-1", error, will_retry: true }));
    const retry = await readCodexCliSessionMessages(id, home);
    expect(retry).toContainEqual(expect.objectContaining({ id: "active-tool", kind: "tool-call", status: "inProgress" }));
    expect(retry).toContainEqual(expect.objectContaining({ kind: "error", title: "Retry attempt" }));
    await appendFile(transcript, record({ type: "error", turn_id: "turn-1", error, will_retry: false }) + record({ type: "task_complete", turn_id: "turn-1", error }));
    expect((await readCodexCliSessionMessages(id, home)).filter(message => message.title === "Model at capacity")).toHaveLength(1);
    await appendFile(transcript, event("task_started", "turn-2") + record({ type: "error", turn_id: "turn-2", error }) + record({ type: "error", turn_id: "turn-1", error }));
    const failures = (await readCodexCliSessionMessages(id, home)).filter(message => message.title === "Model at capacity");
    expect(failures.map(message => message.turnId)).toEqual(["turn-1", "turn-2"]);
  });

  it("recognizes the native usageLimitExceeded code without treating temporary rate limits as exhausted quota", async () => {
    const error = (code: string) => JSON.stringify({ type: "event_msg", payload: { type: "error", turn_id: "turn-1", error: { message: "Request could not complete", codex_error_info: code } } }) + "\n";
    await appendFile(transcript, error("rateLimitExceeded"));
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "running" });
    await appendFile(transcript, error("usageLimitExceeded"));
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "idle", interrupted: true });
    expect(await readQuotaInterruptedCodexSessionIds(home, [id])).toEqual([id]);
  });

  it.each(["will_retry", "willRetry"])("keeps retryable capacity errors active with %s and restores history without a live retry", async flag => {
    for (const topLevel of [false, true]) {
      const payload = { type: "error", turn_id: "turn-1", error: { message: "Selected model is at capacity. Retry in 2s." }, [flag]: true };
      await appendFile(transcript, JSON.stringify(topLevel ? payload : { type: "event_msg", payload }) + "\n");
      expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "running" });
      expect(await readCodexCliSessionMessages(id, home)).toContainEqual(expect.objectContaining({ kind: "error", title: "Retry attempt", status: "interrupted", text: payload.error.message }));
    }
    await appendFile(transcript, event("task_complete"));
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "idle", interrupted: false });
  });

  it("keeps routine background inspection quiet while retaining real inspection failures", () => {
    const pending = { id: "pending", title: "Pending", status: "unknown" as const, statusError: "Running state is being checked. Conversation history remains available." };
    expect(getCodexSessionReadNotice([pending])).toBeUndefined();
    expect(getCodexSessionReadNotice([{ ...pending, statusError: 'Checking saved running activity. Refresh before sending.' }])).toBeUndefined();
    expect(getCodexSessionReadNotice([{ ...pending, statusError: 'Conversation details are still being checked.' }])).toBeUndefined();
    expect(getCodexSessionReadNotice([pending, { ...pending, id: "failed", statusError: "Inspection timeout" }])?.message).toContain("Inspection timeout");
    expect(getCodexSessionReadNotice([{ ...pending, statusError: undefined }])).toBeDefined();
  });
  it("retains an explicitly stopped conversation for non-goal recovery without calling it running", async () => {
    await appendFile(transcript, event("turn_aborted"));
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "idle", interrupted: true, stopped: true });
    expect(await readQuotaInterruptedCodexSessionIds(home, [id], undefined, [], true)).toEqual([id]);
    expect(await readQuotaInterruptedCodexSessionIds(home, [id], undefined, [], false)).toEqual([]);
    await appendFile(transcript, event("task_started", "next-turn") + event("task_complete", "next-turn"));
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "idle", interrupted: false, stopped: false });
  });
  it("reads the recorded model and thinking from native turn context across partial appends", async () => {
    const context = (model: unknown, effort: unknown) => JSON.stringify({ type: "turn_context", payload: { model, effort } });
    await appendFile(transcript, context("gpt-native", "high"));
    expect((await readCodexCliSessions(home))[0]).toMatchObject({ model: "gpt-native", reasoningEffort: "high" });
    await appendFile(transcript, "\n" + context("gpt-next", "medium").slice(0, -3));
    expect((await readCodexCliSessionSummary(id, home))).toMatchObject({ model: "gpt-native", reasoningEffort: "high" });
    await appendFile(transcript, context("gpt-next", "medium").slice(-3) + "\n");
    expect((await readCodexCliSessions(home))[0]).toMatchObject({ model: "gpt-next", reasoningEffort: "medium" });
    await appendFile(transcript, context({}, 42) + "\n");
    expect((await readCodexCliSessions(home))[0]).toMatchObject({ model: "gpt-next", reasoningEffort: "medium" });
  });
  it('reads changed full-access and managed profiles across native turn context appends', async () => {
    for (const [payload, mode] of [
      [{ sandbox_policy: { type: 'dangerFullAccess' } }, 'danger-full-access'],
      [{ permission_profile: { type: 'disabled' }, active_permission_profile: { id: ':danger-full-access' } }, 'danger-full-access'],
      [{ sandbox_policy: { type: 'workspace-write', network_access: false }, active_permission_profile: { id: ':workspace' } }, 'workspace-write'],
      [{ sandbox_policy: { type: 'readOnly' } }, 'read-only']
    ] as const) {
      await appendFile(transcript, JSON.stringify({ type: 'turn_context', payload }) + '\n');
      expect((await readCodexCliSessionSummary(id, home))?.access?.mode).toBe(mode);
    }
  });

  it('reads native session access and cumulative usage while keeping current context tokens separate', async () => {
    await appendFile(transcript, JSON.stringify({ type: 'turn_context', payload: { sandbox_policy: { type: 'read-only' }, model: 'native-model', effort: 'high' } }) + '\n');
    await appendFile(transcript, JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { total_tokens: 9000, input_tokens: 8000, output_tokens: 1000 }, last_token_usage: { total_tokens: 200 }, model_context_window: 1000 } } }) + '\n');
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ sandboxMode: 'read-only', tokenUsage: { total: 9000, contextTokens: 200, contextWindow: 1000 } });
  });

  it("retains an interrupted native turn after the writer disappears and clears recovery on completion", async () => {
    await rm(lock);
    const old = new Date(Date.now() - 10 * 60_000);
    await utimes(transcript, old, old);
    expect((await readCodexCliSessions(home))[0]).toMatchObject({ status: "idle", interrupted: true });
    await appendFile(transcript, event("task_failed"));
    expect((await readCodexCliSessions(home))[0]).toMatchObject({ status: "idle", interrupted: true });
    await appendFile(transcript, event("task_started", "next") + event("task_complete", "next"));
    expect((await readCodexCliSessions(home))[0]).toMatchObject({ status: "idle", interrupted: false, runningSince: undefined });
  });
  it("keeps the current turn start across partial appends and duplicate starts, then resets for the next turn", async () => {
    mocks.heldLocks.add(lock);
    const first = Date.now() - 125_000, second = first + 60_000;
    const start = (timestamp: number, turn = "turn-1") => JSON.stringify({ timestamp: new Date(timestamp).toISOString(), type: "event_msg", payload: { type: "task_started", turn_id: turn } });
    await writeFile(transcript, start(first));
    await expect(readCodexCliSessionSummary(id, home)).resolves.toMatchObject({ status: "running", runningSince: first });
    await appendFile(transcript, "\n" + start(second) + "\n");
    await expect(readCodexCliSessionSummary(id, home)).resolves.toMatchObject({ runningSince: first });
    await appendFile(transcript, event("task_complete") + start(second, "turn-2"));
    await expect(readCodexCliSessionSummary(id, home)).resolves.toMatchObject({ runningSince: second });
    await appendFile(transcript, "\n" + event("task_complete", "turn-2"));
    const complete = await readCodexCliSessionSummary(id, home);
    expect(complete?.status).toBe("idle");
    expect(complete?.runningSince).toBeUndefined();
  });

  it("leaves missing, invalid and future turn times unavailable", async () => {
    mocks.heldLocks.add(lock);
    for (const timestamp of [undefined, "invalid", new Date(Date.now() + 10 * 60_000).toISOString()]) {
      await writeFile(transcript, JSON.stringify({ timestamp, type: "event_msg", payload: { type: "task_started", turn_id: String(timestamp) } }) + "\n");
      expect((await readCodexCliSessionSummary(id, home))?.runningSince).toBeUndefined();
    }
  });
  it("does not reuse a completed turn's start while the native owner starts new work", async () => {
    await writeFile(transcript, JSON.stringify({ timestamp: new Date(Date.now() - 60_000).toISOString(), type: "event_msg", payload: { type: "task_started", turn_id: "old-turn" } }) + "\n" + event("task_complete", "old-turn"));
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(true);
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(true);
    try {
      expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "running", runningSince: undefined });
    } finally { vi.mocked(getNativeCodexSessionRunning).mockReturnValue(undefined); }
  });
  it("refreshes a cached native running result after a terminal transcript event", async () => {
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(true);
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(false);
    try {
      await appendFile(transcript, event("task_complete"));
      expect(await readRunningCodexSessionIds(home)).toEqual([]);
      expect(readNativeCodexSessionRunning).toHaveBeenCalledWith(home, id, expect.anything(), true);
    } finally { vi.mocked(getNativeCodexSessionRunning).mockReturnValue(undefined); }
  });
  it('does not renew cached running activity when a terminal transcript is confirmed and native refresh is unavailable', async () => {
    vi.mocked(getNativeCodexSessionRunning).mockReturnValue(true);
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(undefined);
    try {
      await appendFile(transcript, event('task_complete'));
      expect(await readRunningCodexSessionIds(home)).toEqual([]);
    } finally { vi.mocked(getNativeCodexSessionRunning).mockReturnValue(undefined); }
  });
  it("retains recent verified checks for recovery while safety checks remain fresh", async () => {
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(true);
    const checked = vi.fn();
    const listener = onDidInspectRunningCodexSessions(checked);
    try {
      expect(await readRunningCodexSessionIds(home)).toEqual([id]);
      expect(readRecentRunningCodexSessionIds(home)).toEqual([id]);
      const reads = vi.mocked(readNativeCodexSessionRunning).mock.calls.length;
      const copy = readRecentRunningCodexSessionIds(home)!;
      copy.length = 0;
      expect(readRecentRunningCodexSessionIds(home)).toEqual([id]);
      expect(readNativeCodexSessionRunning).toHaveBeenCalledTimes(reads);
      vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(false);
      expect(await readRunningCodexSessionIds(home)).toEqual([]);
      expect(readRecentRunningCodexSessionIds(home)).toEqual([]);
      expect(checked).toHaveBeenCalledTimes(2);
      const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 30_001);
      try { expect(readRecentRunningCodexSessionIds(home)).toBeUndefined(); }
      finally { clock.mockRestore(); }
    } finally { listener.dispose(); }
  });

  it("checks only requested open sessions and keeps partial observations out of full-scan recovery", async () => {
    const other = "01a04882-d037-7a42-ad24-9afb61901189";
    await writeFile(path.join(home, "sessions", `rollout-${other}.jsonl`), event("task_started"));
    vi.mocked(readNativeCodexSessionRunning).mockImplementation(async (_home, requested) => {
      if (requested === other) throw new Error("unrelated session unavailable");
      return true;
    });
    expect(await readRunningCodexSessionIds(home, undefined, [id])).toEqual([id]);
    expect(readRecentRunningCodexSessionIds(home, [id])).toEqual([id]);
    expect(readRecentRunningCodexSessionIds(home)).toBeUndefined();
    await expect(readRunningCodexSessionIds(home)).rejects.toThrow("unrelated session unavailable");
    expect(readRecentRunningCodexSessionIds(home)).toBeUndefined();
    expect(readRecentRunningCodexSessionIds(home, [id])).toEqual([id]);
  });

  it("returns unknown history on a hung inspection and recovers on the next refresh", async () => {
    vi.useFakeTimers();
    vi.mocked(readNativeCodexSessionRunning).mockImplementation(() => new Promise(() => undefined));
    const pending = readCodexCliSessions(home);
    await vi.waitFor(() => expect(readNativeCodexSessionRunning).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(30_000);
    const sessions = await pending;
    expect(sessions[0]).toMatchObject({ status: "unknown", locked: true, statusError: "Session inspection timed out." });
    expect(getCodexSessionReadNotice(sessions)?.message).toContain("timed out");
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(false);
    expect((await readCodexCliSessions(home))[0]).toMatchObject({ status: "idle", locked: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("bounds concurrent native reads and reuses the scan when listing historical sessions", async () => {
    const ids = Array.from({ length: 300 }, (_, index) => `01a04882-d037-7a42-ad24-${String(index).padStart(12, "0")}`);
    await rm(transcript);
    await rm(lock);
    await writeFile(path.join(home, "session_index.jsonl"), ids.map(id => JSON.stringify({ id })).join("\n"));
    await Promise.all(ids.map(id => writeFile(path.join(home, "sessions", `rollout-${id}.jsonl`), event("task_started", id))));
    let pending = 0, peak = 0;
    vi.mocked(readNativeCodexSessionRunning).mockImplementation(async () => {
      peak = Math.max(peak, ++pending);
      await new Promise(resolve => setTimeout(resolve, 10));
      pending--;
      return false;
    });
    const sessions = await readCodexCliSessions(home);
    expect(sessions).toHaveLength(300);
    expect(sessions.every(session => session.status === "idle")).toBe(true);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(32);
    expect(readNativeCodexSessionRunning).toHaveBeenCalledTimes(ids.length);
  });

  it("shares concurrent running-session scans and keeps the remaining consumer alive after cancellation", async () => {
    let finish!: (running: boolean) => void;
    vi.mocked(readNativeCodexSessionRunning).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const controller = new AbortController();
    const first = readRunningCodexSessionIds(home, controller.signal);
    const checked = expect(first).rejects.toThrow("disabled");
    const second = readRunningCodexSessionIds(home);
    await vi.waitFor(() => expect(readNativeCodexSessionRunning).toHaveBeenCalledOnce());
    controller.abort(new Error("disabled"));
    await checked;
    finish(false);
    await expect(second).resolves.toEqual([]);
    expect(readNativeCodexSessionRunning).toHaveBeenCalledOnce();
  });
  it("keeps native idle work in recovery without counting its retained writer handle as running", async () => {
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(false);
    mocks.heldLocks.add(lock);
    expect(await readRunningCodexSessionIds(home)).toEqual([]);
    expect(await select()).toEqual([]);
    expect(await select([id])).toEqual([id]);
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "idle", locked: false });
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(true);
    expect(await readRunningCodexSessionIds(home)).toEqual([id]);
    expect(await select()).toEqual([id]);
  });
  it.each(["darwin", "linux"])("keeps a long running writer visible on %s and honors completion", async (platform) => {
    const descriptor = Object.getOwnPropertyDescriptor(process, "platform")!;
    try {
      const old = new Date(Date.now() - 15 * 60_000);
      await utimes(lock, old, old); await utimes(transcript, old, old);
      mocks.heldLocks.add(lock);
      Object.defineProperty(process, "platform", { value: platform });
      expect(await readRunningCodexSessionIds(home)).toEqual([id]);
      await appendFile(transcript, event("task_complete"));
      expect(await readRunningCodexSessionIds(home)).toEqual([]);
    } finally { Object.defineProperty(process, "platform", descriptor); }
  });

  it("detects a long Windows writer even when Node can open its shared lock file", async () => {
    mocks.heldLocks.clear();
    const descriptor = Object.getOwnPropertyDescriptor(process, "platform")!;
    try {
      Object.defineProperty(process, "platform", { value: "win32" });
      const old = new Date(Date.now() - 15 * 60_000);
      await utimes(lock, old, old); await utimes(transcript, old, old);
      mocks.nativeHeldLocks.add(lock);
      expect(await readRunningCodexSessionIds(home)).toEqual([id]);
      await appendFile(transcript, event("task_complete"));
      expect(await readRunningCodexSessionIds(home)).toEqual([]);
    } finally { Object.defineProperty(process, "platform", descriptor); }
  });

  it("retains a Windows probe failure until writer ownership can be verified", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(process, "platform")!;
    try {
      Object.defineProperty(process, "platform", { value: "win32" });
      const old = new Date(Date.now() - 15 * 60_000);
      await utimes(lock, old, old); await utimes(transcript, old, old);
      mocks.nativeProbeError = true;
      await expect(readRunningCodexSessionIds(home)).rejects.toThrow("Windows session writer inspection failed");
      await appendFile(transcript, event("task_started", "fresh-turn"));
      await expect(readRunningCodexSessionIds(home)).rejects.toThrow("Windows session writer inspection failed");
      mocks.nativeProbeError = false;
      expect(await readRunningCodexSessionIds(home)).toEqual([id]);
      await appendFile(transcript, event("task_complete", "fresh-turn"));
      expect(await readRunningCodexSessionIds(home)).toEqual([]);
    } finally { Object.defineProperty(process, "platform", descriptor); }
  });

  it("selects the newest transcript when an older duplicate has already completed", async () => {
    await appendFile(transcript, event("task_complete"));
    const old = new Date(Date.now() - 10 * 60_000);
    await utimes(transcript, old, old);
    const newer = path.join(home, "sessions", `rollout-z-${id}.jsonl`);
    await writeFile(newer, JSON.stringify({ type: "session_meta", payload: { source: "vscode", cwd: home } }) + "\n" + event("task_started", "new-turn"));
    expect(await readRunningCodexSessionIds(home)).toEqual([id]);
    expect(await select()).toEqual([id]);
    await appendFile(newer, event("task_complete", "new-turn"));
    expect(await readRunningCodexSessionIds(home)).toEqual([]);
  });

  it("prefers the canonical state transcript over a newer stale duplicate", async () => {
    const duplicate = path.join(home, "sessions", `rollout-z-${id}.jsonl`);
    await writeFile(duplicate, event("task_complete"));
    const old = new Date(Date.now() - 1000);
    await utimes(transcript, old, old);
    const db = new DatabaseSync(path.join(home, "state_5.sqlite"));
    try {
      db.exec("CREATE TABLE threads (id TEXT, title TEXT, updated_at INTEGER, archived INTEGER, source TEXT, cwd TEXT, rollout_path TEXT)");
      db.prepare("INSERT INTO threads VALUES (?, 'Canonical', 0, 0, 'vscode', ?, ?)").run(id, home, transcript);
      expect(await readRunningCodexSessionIds(home)).toEqual([id]);
      db.prepare("UPDATE threads SET rollout_path = ?").run(duplicate);
      expect(await readRunningCodexSessionIds(home)).toEqual([]);
    } finally { db.close(); }
  });

  it("finds three concurrent parent sessions even with missing locks and an incomplete index", async () => {
    const second = "01a04882-d037-7a42-ad24-9afb61901189";
    const third = "01a04882-d037-7a42-ad24-9afb61901190";
    for (const extra of [second, third]) {
      await writeFile(path.join(home, "sessions", `rollout-${extra}.jsonl`), JSON.stringify({ type: "session_meta", payload: { source: "vscode", cwd: home } }) + "\n" + event("task_started", extra));
    }
    expect(new Set(await readRunningCodexSessionIds(home))).toEqual(new Set([id, second, third]));
    const rows = await readCodexCliSessions(home, 1);
    expect(new Set(rows.filter((row) => row.status === "running").map((row) => row.id))).toEqual(new Set([id, second, third]));
    expect(new Set(await select())).toEqual(new Set([id, second, third]));
    await appendFile(path.join(home, "sessions", `rollout-${third}.jsonl`), event("task_complete", third));
    expect(new Set(await readRunningCodexSessionIds(home))).toEqual(new Set([id, second]));
  });

  it("does not revive stale or pre-reboot transcripts without locks", async () => {
    await rm(lock);
    const old = new Date(Date.now() - 10 * 60_000);
    await utimes(transcript, old, old);
    expect(await readRunningCodexSessionIds(home)).toEqual([]);
    await appendFile(transcript, event("task_started", "new-turn"));
    expect(await readRunningCodexSessionIds(home)).toEqual([id]);
  });

  it("keeps a long active turn running beyond the old tail window and after unchanged refreshes", async () => {
    await appendFile(transcript, JSON.stringify({ type: "response_item", payload: { type: "message", text: "x".repeat(800_000) } }) + "\n");
    const old = new Date(Date.now() - 10 * 60_000);
    await utimes(lock, old, old);
    for (let refresh = 0; refresh < 2; refresh++) {
      expect((await readCodexCliSessions(home))[0]).toMatchObject({ status: "running", locked: true });
      expect(await select()).toEqual([id]);
    }
    await appendFile(transcript, event("task_complete"));
    expect((await readCodexCliSessions(home))[0]).toMatchObject({ status: "idle", locked: false });
    expect(await select()).toEqual([]);
  });

  it.each(["task_complete", "task_completed", "task_failed", "turn_aborted", "turn_failed", "turn/completed"])(
    "honors %s even while an open conversation holds its writer lock", async (type) => {
      mocks.heldLocks.add(lock);
      await appendFile(transcript, event(type));
      expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "idle", locked: false });
      expect(await readRunningCodexSessionIds(home)).toEqual([]);
      expect(await select()).toEqual([]);
      expect(await select([id])).toEqual(["task_failed", "turn_failed", "turn_aborted"].includes(type) ? [id] : []);
    }
  );

  it.each(["task_complete", "task_completed", "turn/completed", "turn.completed"])("retains %s provider errors for recovery until a new turn succeeds", async type => {
    const failed = JSON.stringify({ type: "event_msg", payload: { type, turn_id: "turn-1", error: { message: "Selected model is at capacity. Please try a different model.", codex_error_info: "server_overloaded" } } }) + "\n";
    expect(await select()).toEqual([id]);
    await appendFile(transcript, failed.slice(0, -4));
    expect(await select()).toEqual([id]);
    await appendFile(transcript, failed.slice(-4));
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "idle", interrupted: true });
    expect(await select()).toEqual([]);
    expect(await select([id])).toEqual([id]);
    // Replayed errorless completion and duplicate starts cannot erase the failure.
    await appendFile(transcript, event(type) + event("task_started"));
    expect(await select([id])).toEqual([id]);
    // A delayed error from that turn cannot undo a later successful turn.
    await appendFile(transcript, event("task_started", "next-turn") + event("task_complete", "next-turn") + failed);
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "idle", interrupted: false });
    expect(await select([id])).toEqual([]);
  });

  it.each([null, false, ""])("does not retain successful completion with an empty error %j", async error => {
    await appendFile(transcript, JSON.stringify({ type: "event_msg", payload: { type: "task_complete", turn_id: "turn-1", error } }) + "\n");
    expect(await select([id])).toEqual([]);
  });

  it.each(["error", "task_complete"])("recognizes a standalone %s capacity message without a nested error", async type => {
    await appendFile(transcript, JSON.stringify({ type: "event_msg", payload: { type, turn_id: "turn-1", message: "Selected model is at capacity. Please try a different model." } }) + "\n");
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "idle", interrupted: true });
    expect(await select([id])).toEqual([id]);
    await appendFile(transcript, event("task_started", "new-turn") + event("task_complete", "new-turn"));
    expect(await select([id])).toEqual([]);
  });

  it.each(["error", "turn/completed"])("shows and retains a top-level %s capacity error", async type => {
    await appendFile(transcript, JSON.stringify({ type, turn_id: "turn-1", error: { message: "Selected model is at capacity. Please try a different model." } }) + "\n");
    expect(await readCodexCliSessionSummary(id, home)).toMatchObject({ status: "idle", interrupted: true });
    expect(await select([id])).toEqual([id]);
    expect(await readCodexCliSessionMessages(id, home)).toContainEqual(expect.objectContaining({ kind: "error", title: "Model at capacity", status: "failed" }));
  });

  it("retains top-level completion errors without mistaking quoted errors for failures", async () => {
    await appendFile(transcript, JSON.stringify({ type: "turn/completed", turn_id: "turn-1", error: { message: "Provider unavailable" } }) + "\n");
    expect(await select([id])).toEqual([id]);
    await appendFile(transcript, event("task_started", "next-turn") + JSON.stringify({ type: "event_msg", payload: { type: "task_complete", turn_id: "next-turn", result: { error: "Quoted failure" } } }) + "\n");
    expect(await select([id])).toEqual([]);
  });

  it("ignores nested event names, partial records, and item starts after completion", async () => {
    await appendFile(transcript, JSON.stringify({ type: "response_item", payload: { type: "message", quoted: { type: "task_complete" } } }) + "\n");
    expect(await select()).toEqual([id]);
    const completed = event("task_complete");
    await appendFile(transcript, completed.slice(0, -4));
    expect(await select()).toEqual([id]);
    await appendFile(transcript, completed.slice(-4));
    await appendFile(transcript, event("item_started") + JSON.stringify({ type: "response_item", payload: { quoted: { type: "task_started" } } }) + "\n");
    expect(await select()).toEqual([]);
  });

  it("finds lifecycle events in a bounded tail of oversized transcripts", async () => {
    await truncate(transcript, 26 * 1024 * 1024);
    await appendFile(transcript, "\n" + event("task_started", "turn-2"));
    expect(await select()).toEqual([id]);
    await appendFile(transcript, event("turn_aborted", "turn-2"));
    expect(await select()).toEqual([]);
    expect(await select([id])).toEqual([id]);
  });

  it("does not revive duplicate starts or let delayed completion stop a new turn", async () => {
    expect(await select()).toEqual([id]);
    await appendFile(transcript, event("task_complete") + event("task_started"));
    expect(await select()).toEqual([]);
    await appendFile(transcript, event("task_started", "turn-2") + event("task_complete"));
    expect(await select()).toEqual([id]);
    await appendFile(transcript, event("task_complete", "turn-2"));
    expect(await select()).toEqual([]);
  });

  it("replays a partial UTF-8 record from its original byte boundary", async () => {
    expect(await select()).toEqual([id]);
    const record = Buffer.from(JSON.stringify({ type: "event_msg", payload: { type: "task_complete", turn_id: "turn-1", reason: "完成" } }) + "\n");
    const split = record.indexOf(Buffer.from("完成")) + 1;
    await appendFile(transcript, record.subarray(0, split));
    expect(await select()).toEqual([id]);
    await appendFile(transcript, record.subarray(split));
    expect(await select()).toEqual([]);
  });

  it("invalidates retained state when a transcript is truncated, replaced, or removed", async () => {
    expect(await readRunningCodexSessionIds(home)).toEqual([id]);
    await writeFile(transcript, event("task_complete"));
    expect(await readRunningCodexSessionIds(home)).toEqual([]);
    await writeFile(transcript, event("task_started"));
    expect(await readRunningCodexSessionIds(home)).toEqual([id]);
    mocks.heldLocks.clear();
    await rm(transcript);
    expect(await readRunningCodexSessionIds(home)).toEqual([]);
    mocks.heldLocks.add(lock);
    expect(await readRunningCodexSessionIds(home)).toEqual([id]);
  });

  it("keeps history readable with an explicit unknown status while safety callers reject unreadable locks", async () => {
    const old = new Date(Date.now() - 10 * 60_000);
    await utimes(lock, old, old); await utimes(transcript, old, old);
    mocks.lockError = "EACCES";
    const sessions = await readCodexCliSessions(home);
    expect(sessions[0]).toMatchObject({ status: "unknown", locked: true, statusError: "EACCES" });
    expect(getCodexSessionReadNotice(sessions)).toMatchObject({ level: "warning", message: expect.stringContaining("EACCES") });
    await expect(readCodexCliSessionSummary(id, home)).resolves.toMatchObject({ status: "unknown", locked: true, statusError: "EACCES" });
    await expect(readRunningCodexSessionIds(home)).rejects.toThrow("EACCES");
    await expect(select()).rejects.toThrow("EACCES");
    mocks.lockError = undefined;
    await appendFile(transcript, event("task_started", "recovered-turn"));
    expect(await select()).toEqual([id]);
    const recovered = await readCodexCliSessions(home);
    expect(recovered[0]).toMatchObject({ status: "running", locked: true });
    expect(getCodexSessionReadNotice(recovered)).toBeUndefined();
  });

  it.each([true, false])("clears stale app-server running fields after completion (writer lock: %s)", async (held) => {
    if (held) mocks.heldLocks.add(lock); else await rm(lock);
    await appendFile(transcript, event("task_complete"));
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === "codexSessionTransport" ? "app-server-stdio" : fallback } as vscode.WorkspaceConfiguration);
    mocks.openRpc.mockResolvedValue({ request: vi.fn(async (_method: string, params: { archived: boolean; sourceKinds?: string[] }) => ({ data: params.archived || params.sourceKinds ? [] : [{ id, name: "Session", cwd: home, source: "vscode", status: { type: "active" } }] })), close: vi.fn() });
    expect((await readCodexCliSessions(home))[0]).toMatchObject({ status: "idle", locked: false, canStop: false, runningBy: undefined });
    expect(await select()).toEqual([]);
  });
});
