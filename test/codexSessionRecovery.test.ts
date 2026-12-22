import { CodexNativeOwnerUnavailableError, CodexSessionWriterConflictError } from '../src/services/codexSessionResume';
import { readNativeCodexSessionRunning } from '../src/services/codexNativeSessionStatus';
import { reconcileDesktopRecoveryDispatch, resumeDesktopConversation } from '../src/services/codexDesktopRecovery';
import * as vscode from "vscode";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ summary: vi.fn(), stopped: vi.fn(), quotaInterrupted: vi.fn(), quotaFallback: vi.fn(), send: vi.fn(), goal: vi.fn(), observe: vi.fn(), files: vi.fn(), log: vi.fn() }));
vi.mock('../src/services/codexDesktopRecovery', () => ({ reconcileDesktopRecoveryDispatch: vi.fn(), resumeDesktopConversation: vi.fn(async () => { throw new Error('Another Codex writer is unavailable.'); }) }));
vi.mock("../src/services/codexSessionResume", () => ({ CodexNativeOwnerUnavailableError: class extends Error {}, CodexSessionWriterConflictError: class extends Error {}, observeRunningCodexSession: mocks.observe, readManuallyStoppedCodexSessionIds: mocks.stopped, readQuotaInterruptedCodexSessionIds: mocks.quotaInterrupted, readCodexCliSessionSummary: mocks.summary, sendCodexCliSessionMessage: mocks.send, resumeCodexSessionGoal: mocks.goal, resumeQuotaInterruptedSessionInCurrentRuntime: mocks.quotaFallback, resolveCodexHome: () => "recovery-test", toSessionLogRef: () => "session-ref" }));
vi.mock("node:fs/promises", () => ({ readdir: mocks.files }));
vi.mock("../src/utils/persistentLog", async importOriginal => ({
  ...await importOriginal<typeof import("../src/utils/persistentLog")>(),
  recordPersistentEvent: mocks.log
}));
import { CodexRecoveryHeldError, resumeCodexSessionWork } from "../src/services/codexSessionRecovery";
import { clearExplicitSessionGoalPause, markExplicitSessionGoalPause } from "../src/services/codexSessionGoals";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.summary.mockResolvedValue({ id: "session", title: "Pending task", status: "idle", interrupted: true, goal: null, projectPath: "project" });
  mocks.files.mockResolvedValue([]);
  mocks.stopped.mockResolvedValue([]);
  mocks.quotaInterrupted.mockResolvedValue([]);
  mocks.goal.mockResolvedValue("started");
  mocks.send.mockImplementation(async options => { options.onStarted(); });
});
afterEach(() => vi.useRealTimers());

describe("post-load session recovery", () => {
  it.each(["idle", "running"] as const)("preserves a quota-interrupted original runtime when the turn is %s", async status => {
    const original = Object.getOwnPropertyDescriptor(vscode.env, "appHost");
    Object.defineProperty(vscode.env, "appHost", { configurable: true, value: "node" });
    mocks.summary.mockResolvedValue({ id: "session", status, sessionSurface: "app-server", interrupted: true, goal: null });
    mocks.quotaInterrupted.mockResolvedValue(["session"]);
    try {
      const work = resumeCodexSessionWork("session", undefined, "automatic", "private");
      if (status === "idle") {
        await expect(work).rejects.toBeInstanceOf(CodexRecoveryHeldError);
        expect(mocks.observe).not.toHaveBeenCalled();
      } else {
        await expect(work).resolves.toBe("running");
        expect(mocks.observe).toHaveBeenCalledOnce();
      }
      expect(mocks.send).not.toHaveBeenCalled();
      expect(mocks.goal).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(vscode.env, "appHost", original);
      else Reflect.deleteProperty(vscode.env, "appHost");
    }
  });
  it.each(['desktop', 'vscode'] as const)('waits five seconds before standalone fallback for missing %s runtime', async surface => {
    vi.useFakeTimers(); vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(undefined);
    const work = resumeCodexSessionWork('session', undefined, 'automatic', 'native', surface);
    await vi.advanceTimersByTimeAsync(4999); expect(mocks.send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2); expect(await work).toBe('continued');
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ preferPrivate: true }));
  });
  it.each(['continued', 'goal', 'locked'] as const)('checks quota recovery in the current App Server runtime (%s)', async outcome => {
    const original = Object.getOwnPropertyDescriptor(vscode.env, 'appHost');
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    const session = { id: 'session', status: 'idle', sessionSurface: 'app-server', interrupted: true,
      locked: outcome === 'locked', goal: outcome === 'goal' ? { status: 'usage_limited' } : null };
    mocks.summary.mockResolvedValue(session);
    mocks.quotaInterrupted.mockResolvedValue(['session']);
    mocks.quotaFallback.mockResolvedValue(outcome);
    const verifyQuota = vi.fn(async () => true);
    try {
      const work = resumeCodexSessionWork('session', undefined, 'automatic', 'private', 'app-server', verifyQuota);
      if (outcome === 'locked') {
        await expect(work).rejects.toMatchObject({ reason: 'writer-release-pending' });
        expect(mocks.quotaFallback).not.toHaveBeenCalled();
      } else {
        await expect(work).resolves.toBe(outcome);
        expect(mocks.quotaFallback).toHaveBeenCalledWith('recovery-test', session, verifyQuota, expect.any(AbortSignal));
      }
      expect(mocks.send).not.toHaveBeenCalled();
      expect(mocks.goal).not.toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(vscode.env, 'appHost', original);
      else Reflect.deleteProperty(vscode.env, 'appHost');
    }
  });
  it('rechecks the latest turn after clearing an older delivered desktop dispatch', async () => {
    vi.mocked(reconcileDesktopRecoveryDispatch).mockResolvedValueOnce('superseded');
    mocks.summary.mockResolvedValueOnce({ id: 'session', title: 'Pending task', status: 'idle', interrupted: true, goal: null });
    mocks.summary.mockResolvedValueOnce({ id: 'session', title: 'Pending task', status: 'running', goal: null });
    expect(await resumeCodexSessionWork('session')).toBe('running');
    expect(mocks.summary).toHaveBeenCalledTimes(2);
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it('keeps original-runtime recovery in its verified owner', async () => {
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(false);
    expect(await resumeCodexSessionWork('session', undefined, 'automatic', 'native', 'desktop')).toBe('continued');
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ nativeOnly: true }));
    expect(resumeDesktopConversation).not.toHaveBeenCalled();
  });
  it('does not fall back while the original runtime retains a writer lock', async () => {
    vi.useFakeTimers(); vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(undefined);
    mocks.summary.mockResolvedValue({ id: 'session', status: 'idle', writerLocked: true, interrupted: true, goal: null });
    const result = expect(resumeCodexSessionWork('session', undefined, 'automatic', 'native', 'vscode')).rejects.toThrow('ownership is not released');
    await vi.advanceTimersByTimeAsync(5001); await result; expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each(['unknown', 'unreadable'])('keeps automatic quota recovery pending when the original writer is %s', async state => {
    vi.useFakeTimers();
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(undefined);
    const summary = { id: 'session', status: 'unknown', interrupted: true, goal: null };
    mocks.summary.mockResolvedValueOnce(summary);
    if (state === 'unreadable') mocks.summary.mockRejectedValueOnce(new Error('Writer probe failed'));
    else mocks.summary.mockResolvedValueOnce(summary);
    const work = resumeCodexSessionWork('session', undefined, 'automatic', 'native', 'vscode', async () => true);
    const held = expect(work).rejects.toMatchObject({ reason: 'writer-release-pending' });
    await vi.advanceTimersByTimeAsync(5_001);
    await held;
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.quotaFallback).not.toHaveBeenCalled();
  });
  it('can use the desktop daemon when Desktop still holds the original chat after the grace period', async () => {
    vi.useFakeTimers();
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(undefined);
    mocks.summary.mockResolvedValue({ id: 'session', status: 'idle', writerLocked: true, interrupted: true, goal: null });
    vi.mocked(resumeDesktopConversation).mockResolvedValueOnce(undefined);
    const work = resumeCodexSessionWork('session', undefined, 'automatic', 'native', 'desktop');
    await vi.advanceTimersByTimeAsync(4999);
    expect(resumeDesktopConversation).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(await work).toBe('continued');
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each(['interrupted', 'running', 'completed', 'uncertain'] as const)('rechecks Desktop after standalone fallback finds an active writer (%s)', async state => {
    vi.useFakeTimers();
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(undefined);
    const dispatch = vi.fn();
    vi.mocked(resumeDesktopConversation).mockImplementationOnce(async (_home, _id, _text, signal, beforeDispatch) => {
      const outcome = await beforeDispatch?.(signal!);
      if (outcome) return outcome;
      dispatch();
    });
    mocks.send.mockImplementationOnce(async () => {
      if (state === 'uncertain') throw new Error('The turn start reply was lost');
      if (state === 'running') mocks.summary.mockResolvedValue({ id: 'session', status: 'running', sessionSurface: 'desktop' });
      if (state === 'completed') mocks.summary.mockResolvedValue({ id: 'session', status: 'idle', interrupted: false, goal: null });
      throw new CodexSessionWriterConflictError('thread already has an active writer');
    });
    const work = resumeCodexSessionWork('session', undefined, 'automatic', 'native', 'desktop');
    const result = state === 'uncertain' ? expect(work).rejects.toThrow('turn start reply was lost') :
      expect(work).resolves.toBe(state === 'interrupted' ? 'continued' : state === 'completed' ? 'idle' : 'running');
    await vi.advanceTimersByTimeAsync(5001);
    await result;
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ preferPrivate: true, interruptedOnly: true }));
    expect(dispatch).toHaveBeenCalledTimes(state === 'interrupted' ? 1 : 0);
    if (state === 'uncertain') expect(resumeDesktopConversation).not.toHaveBeenCalled();
    else expect(resumeDesktopConversation).toHaveBeenCalledExactlyOnceWith('recovery-test', 'session', 'Continue if not completed', expect.any(AbortSignal), expect.any(Function));
    if (state === 'running') expect(mocks.observe).toHaveBeenCalledOnce();
  });
  it('queues through Desktop when its IPC owner is unavailable and its writer is still held', async () => {
    vi.useFakeTimers();
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(false);
    mocks.summary.mockResolvedValue({ id: 'session', status: 'idle', interrupted: true, goal: null, writerLocked: true, sessionSurface: 'desktop' });
    mocks.send.mockRejectedValueOnce(new CodexNativeOwnerUnavailableError('The original owner is unavailable'));
    vi.mocked(resumeDesktopConversation).mockResolvedValueOnce(undefined);
    const work = resumeCodexSessionWork('session', undefined, 'automatic', 'native', 'desktop');
    await vi.advanceTimersByTimeAsync(5001);
    await expect(work).resolves.toBe('continued');
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ nativeOnly: true }));
    expect(resumeDesktopConversation).toHaveBeenCalledOnce();
  });
  it('cancels background runtime waiting for a manual standalone choice', async () => {
    vi.mocked(readNativeCodexSessionRunning).mockImplementationOnce((_home, _id, signal) => new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason))));
    const automatic = resumeCodexSessionWork('session', undefined, 'automatic', 'native', 'desktop');
    const rejected = expect(automatic).rejects.toThrow('yielded');
    await vi.waitFor(() => expect(readNativeCodexSessionRunning).toHaveBeenCalled());
    expect(await resumeCodexSessionWork('session', undefined, 'user', 'private')).toBe('continued'); await rejected;
    expect(mocks.send).toHaveBeenCalledOnce();
  });
  it.each(['automatic', 'user', 'queue'] as const)('routes %s recovery through the desktop daemon after read-only owner discovery fails', async origin => {
    mocks.summary.mockResolvedValue({ id: 'session', title: 'Desktop chat', status: 'idle', locked: true, interrupted: true, goal: null });
    vi.mocked(readNativeCodexSessionRunning).mockRejectedValue(new Error('Owner timed out'));
    vi.mocked(resumeDesktopConversation).mockResolvedValueOnce(undefined);
    expect(await resumeCodexSessionWork('session', undefined, origin, 'private')).toBe('continued');
    expect(resumeDesktopConversation).toHaveBeenCalledExactlyOnceWith('recovery-test', 'session', 'Continue if not completed', expect.any(AbortSignal));
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it('routes a locked native-app session to the desktop queue after restart', async () => {
    mocks.summary.mockResolvedValue({ id: 'session', title: 'Desktop chat', status: 'idle', locked: true, interrupted: true, goal: null });
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(undefined);
    vi.mocked(resumeDesktopConversation).mockResolvedValueOnce(undefined);
    expect(await resumeCodexSessionWork('session', undefined, 'automatic', 'native')).toBe('continued');
    expect(resumeDesktopConversation).toHaveBeenCalledExactlyOnceWith('recovery-test', 'session', 'Continue if not completed', expect.any(AbortSignal));
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each([false, true, undefined])('uses a verified desktop owner for a locked private chat (running %s)', async running => {
    mocks.summary.mockResolvedValue({ id: 'session', title: 'Desktop chat', status: 'idle', locked: true, interrupted: true, goal: null });
    vi.mocked(readNativeCodexSessionRunning).mockResolvedValue(running);
    const work = resumeCodexSessionWork('session', undefined, 'automatic', 'private');
    if (running === undefined) {
      await expect(work).rejects.toThrow('Another Codex writer');
      expect(mocks.send).not.toHaveBeenCalled();
    } else {
      expect(await work).toBe(running ? 'running' : 'continued');
      if (!running) expect(mocks.send).toHaveBeenCalledWith(expect.not.objectContaining({ preferPrivate: true }));
      else expect(mocks.send).not.toHaveBeenCalled();
    }
  });
  it.each(['automatic', 'user'] as const)('uses the same private goal, interrupted-chat, and reconnect rules for %s recovery', async origin => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    try {
      mocks.summary.mockResolvedValueOnce({ id: 'session', status: 'running', locked: true });
      expect(await resumeCodexSessionWork('session', undefined, origin)).toBe('running');
      expect(mocks.send).not.toHaveBeenCalled(); expect(mocks.goal).not.toHaveBeenCalled();
      mocks.summary.mockResolvedValueOnce({ id: 'session', status: 'idle', goal: { status: 'active' } });
      expect(await resumeCodexSessionWork('session', undefined, origin)).toBe('goal');
      expect(mocks.goal).toHaveBeenCalledWith(expect.objectContaining({ id: 'session' }), expect.any(AbortSignal), origin, true);
      expect(mocks.send).not.toHaveBeenCalled();
      expect(await resumeCodexSessionWork('session', undefined, origin)).toBe('continued');
      expect(mocks.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: 'Continue if not completed', interruptedOnly: true, preferPrivate: true, clearManualStop: origin === 'user' }));
    } finally { Reflect.deleteProperty(vscode.env, 'appHost'); }
  });
  it('starts manual Play after startup verification is cancelled without replaying a launch', async () => {
    mocks.summary.mockImplementationOnce(() => new Promise(() => undefined));
    const controller = new AbortController();
    const automatic = resumeCodexSessionWork('session', controller.signal, 'automatic', 'private');
    const failed = expect(automatic).rejects.toThrow();
    controller.abort();
    const manual = resumeCodexSessionWork('session', undefined, 'user', 'private');
    await failed; expect(await manual).toBe('continued'); expect(mocks.send).toHaveBeenCalledOnce();
  });
  it('promotes pending automatic verification when the user clicks Play, without starting a duplicate turn', async () => {
    let verify!: (ids: string[]) => void;
    mocks.stopped.mockReturnValue(new Promise<string[]>(resolve => { verify = resolve; }));
    const automatic = resumeCodexSessionWork('session', undefined, 'automatic', 'private');
    await vi.waitFor(() => expect(mocks.stopped).toHaveBeenCalled());
    expect(resumeCodexSessionWork('session', undefined, 'user', 'private')).toBe(automatic);
    verify(['session']);
    expect(await automatic).toBe('continued'); expect(mocks.send).toHaveBeenCalledOnce();
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ clearManualStop: true }));
  });
  it("uses the private writer in Node without depending on a VS Code tab", async () => {
    Object.defineProperty(vscode.env, "appHost", { configurable: true, value: "node" });
    try {
      expect(await resumeCodexSessionWork("session")).toBe("continued");
      expect(mocks.summary).toHaveBeenCalledWith("session", "recovery-test", false);
      expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ preferPrivate: true }));
    } finally { Reflect.deleteProperty(vscode.env, "appHost"); }
  });
  it('keeps a manually stopped active goal idle during automatic recovery', async () => {
    mocks.stopped.mockResolvedValue(['session']);
    mocks.summary.mockResolvedValue({ id: 'session', status: 'idle', interrupted: true, goal: { status: 'active' } });
    expect(await resumeCodexSessionWork('session')).toBe('idle');
    expect(mocks.goal).not.toHaveBeenCalled(); expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.log).toHaveBeenCalledWith("info", "session-resume", "Recovery skipped", expect.objectContaining({ reason: "manual-stop", origin: "automatic", goalStatus: "active" }));
    expect(await resumeCodexSessionWork('session', undefined, 'user')).toBe('goal');
  });
  it("sends exactly Continue if not completed and logs a session reference after acceptance", async () => {
    expect(await resumeCodexSessionWork("session")).toBe("continued");
    expect(mocks.summary).toHaveBeenCalledWith("session", "recovery-test", true);
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ text: "Continue if not completed", projectPath: "project", interruptedOnly: true }));
    expect(mocks.log).toHaveBeenCalledWith("info", "session-resume", "Continue accepted", { sessionRef: "session-ref" });
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("Pending task");
  });
  it("leaves a session idle when it finishes before provider acceptance", async () => {
    mocks.send.mockResolvedValue(undefined);
    expect(await resumeCodexSessionWork("session")).toBe("idle");
    expect(mocks.log).not.toHaveBeenCalledWith("info", "session-resume", "Continue accepted", expect.anything());
  });
  it("resumes an eligible native goal through goal recovery", async () => {
    mocks.summary.mockResolvedValue({ id: "session", title: "Goal task", status: "idle", goal: { status: "usage_limited" } });
    expect(await resumeCodexSessionWork("session")).toBe("goal");
    expect(mocks.goal).toHaveBeenCalledOnce(); expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each(["running", "idle"] as const)("reports %s when goal recovery did not start another turn", async outcome => {
    mocks.summary.mockResolvedValue({ id: "session", title: "Goal task", status: "idle", goal: { status: "active" } });
    mocks.goal.mockResolvedValue(outcome);
    expect(await resumeCodexSessionWork("session")).toBe(outcome);
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each(["automatic", "queue"] as const)("resumes an interrupted paused goal during %s recovery", async origin => {
    mocks.summary.mockResolvedValue({ id: "session", title: "Interrupted goal", status: "idle", interrupted: true, goal: { status: "paused" } });
    expect(await resumeCodexSessionWork("session", undefined, origin)).toBe("goal");
    expect(mocks.goal).toHaveBeenCalledOnce(); expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.log).toHaveBeenCalledWith("info", "session-resume", "Goal recovery requested", expect.objectContaining({ goalStatus: "paused", reason: "interrupted-paused-goal", origin, promptKind: "none" }));
  });
  it("allows an explicit user Resume of a paused goal", async () => {
    mocks.summary.mockResolvedValue({ id: "session", title: "Paused task", status: "idle", interrupted: true, goal: { status: "paused" } });
    expect(await resumeCodexSessionWork("session", undefined, "user")).toBe("goal");
    expect(mocks.goal).toHaveBeenCalledOnce(); expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each(["paused", "blocked", "complete", "budget_limited"])("preserves a %s goal", async status => {
    mocks.summary.mockResolvedValue({ id: "session", status: "idle", interrupted: true, goal: { status } });
    if (status === "paused") markExplicitSessionGoalPause("recovery-test", "session");
    expect(await resumeCodexSessionWork("session")).toBe("idle");
    expect(mocks.send).not.toHaveBeenCalled(); expect(mocks.goal).not.toHaveBeenCalled();
    expect(mocks.log).toHaveBeenCalledWith("info", "session-resume", "Goal left unchanged", expect.objectContaining({ goalStatus: status, reason: status === "paused" ? "explicit-pause" : "goal-not-eligible" }));
    clearExplicitSessionGoalPause("recovery-test", "session");
  });
  it("does not duplicate a native goal that resumed while the editor loaded", async () => {
    mocks.summary.mockResolvedValue({ id: "session", status: "running", locked: true });
    expect(await resumeCodexSessionWork("session")).toBe("running");
    expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.observe).toHaveBeenCalledWith(expect.objectContaining({ id: "session", status: "running" }));
  });
  it.each([undefined, { status: "unknown" }, { archived: true }, { subAgent: true }])("fails closed for unsafe metadata %j", async session => {
    mocks.summary.mockResolvedValue(session);
    await expect(resumeCodexSessionWork("session")).rejects.toThrow();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("does not mistake unavailable goal storage for a non-goal session", async () => {
    mocks.summary.mockResolvedValue({ status: "idle", interrupted: true }); mocks.files.mockResolvedValue(["goals_1.sqlite"]);
    await expect(resumeCodexSessionWork("session")).rejects.toThrow("Goal status is unavailable");
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("retains non-goal recovery when transcript interruption evidence is unavailable", async () => {
    mocks.summary.mockResolvedValue({ id: "session", title: "Partial history", status: "idle", goal: null });
    await expect(resumeCodexSessionWork("session")).rejects.toThrow("Interrupted work could not be verified");
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("recognizes older hosts with no native goal database", async () => {
    mocks.summary.mockResolvedValue({ status: "idle", interrupted: true });
    expect(await resumeCodexSessionWork("session")).toBe("continued");
  });
  it("coalesces duplicate recovery and returns without waiting for a long accepted turn", async () => {
    let finish!: () => void;
    mocks.send.mockImplementation(options => { options.onStarted(); return new Promise<void>(resolve => { finish = resolve; }); });
    const first = resumeCodexSessionWork("session");
    expect(resumeCodexSessionWork("session")).toBe(first);
    expect(await first).toBe("continued"); expect(mocks.send).toHaveBeenCalledOnce(); finish();
  });
  it("reports launch failures without claiming Continue was sent", async () => {
    mocks.send.mockRejectedValue(new Error("Project folder is missing"));
    await expect(resumeCodexSessionWork("session")).rejects.toThrow("Project folder is missing");
    expect(mocks.log).not.toHaveBeenCalledWith("info", "session-resume", "Continue accepted", expect.anything());
  });
  it("bounds a missing acceptance and aborts a late launch", async () => {
    vi.useFakeTimers(); let signal: AbortSignal | undefined;
    mocks.send.mockImplementation(options => { signal = options.signal; return new Promise(() => undefined); });
    const pending = expect(resumeCodexSessionWork("session")).rejects.toThrow("Continue was not confirmed");
    await vi.advanceTimersByTimeAsync(15_001); await pending;
    expect(signal?.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0);
  });
  it("bounds an unconfirmed goal continuation and retains recovery", async () => {
    vi.useFakeTimers(); let signal: AbortSignal | undefined;
    mocks.summary.mockResolvedValue({ id: "session", title: "Goal task", status: "idle", goal: { status: "active" } });
    mocks.goal.mockImplementation((_session, abortSignal) => { signal = abortSignal; return new Promise(() => undefined); });
    const pending = expect(resumeCodexSessionWork("session")).rejects.toThrow("Goal resume was not confirmed");
    await vi.advanceTimersByTimeAsync(25_001); await pending;
    expect(signal?.aborted).toBe(true); expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.log).toHaveBeenCalledWith("warning", "session-resume", "Post-load recovery could not be confirmed", expect.objectContaining({ sessionRef: "session-ref", durationMs: 25_000 }), expect.any(Error));
    expect(mocks.log).toHaveBeenCalledWith("warning", "session-resume", "Post-load recovery could not be confirmed", expect.objectContaining({ phase: "goal-continuation", origin: "automatic", goalStatus: "active", recoveryRetained: true }), expect.any(Error));
  });
  it("never sends after cancellation during the state check", async () => {
    const controller = new AbortController(); controller.abort();
    await expect(resumeCodexSessionWork("session", controller.signal)).rejects.toThrow();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("allows the native three-second state check and keeps one traceable session reference", async () => {
    vi.useFakeTimers();
    mocks.summary.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ id: "session", title: "Loaded native task", status: "running" }), 3_000)));
    const pending = resumeCodexSessionWork("session");
    await vi.advanceTimersByTimeAsync(3_001);
    expect(await pending).toBe("running"); expect(mocks.send).not.toHaveBeenCalled();
    expect(mocks.log).toHaveBeenCalledWith("info", "session-resume", "Native session already running; no prompt sent", { sessionRef: "session-ref", activitySource: "official-native", nativeRunning: true });
  });
  it('falls back to private continuation only after idle and unlocked state is verified', async () => {
    mocks.summary.mockResolvedValueOnce({ id: 'session', status: 'unknown' }).mockResolvedValueOnce({ id: 'session', status: 'idle', interrupted: true, goal: null });
    expect(await resumeCodexSessionWork('session')).toBe('continued'); expect(mocks.summary).toHaveBeenLastCalledWith('session', 'recovery-test', false); expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ preferPrivate: true, interruptedOnly: true }));
  });
  it('preserves paused goals and active writer ownership in private recovery', async () => {
    mocks.summary.mockResolvedValue({ id: 'session', status: 'idle', locked: true, interrupted: true, goal: null });
    await expect(resumeCodexSessionWork('session', undefined, 'automatic', 'private')).rejects.toThrow(/writer/); expect(mocks.send).not.toHaveBeenCalled();
    mocks.summary.mockResolvedValue({ id: 'session', status: 'idle', interrupted: true, goal: { status: 'paused' } }); markExplicitSessionGoalPause('recovery-test', 'session');
    expect(await resumeCodexSessionWork('session', undefined, 'automatic', 'private')).toBe('idle'); expect(mocks.goal).not.toHaveBeenCalled(); clearExplicitSessionGoalPause('recovery-test', 'session');
  });
  it('resumes an eligible goal through the private connection through goal recovery', async () => {
    mocks.summary.mockResolvedValue({ id: 'session', status: 'idle', goal: { status: 'active' } });
    expect(await resumeCodexSessionWork('session', undefined, 'automatic', 'private')).toBe('goal'); expect(mocks.goal).toHaveBeenCalledWith(expect.objectContaining({ id: 'session' }), expect.any(AbortSignal), 'automatic', true); expect(mocks.send).not.toHaveBeenCalled();
  });

  it('uses a private goal fallback after a confirmed unavailable owner without replaying an uncertain start', async () => {
    mocks.summary.mockResolvedValue({ id: 'session', status: 'idle', goal: { status: 'active' } });
    mocks.goal.mockRejectedValueOnce(new CodexNativeOwnerUnavailableError('Owner unavailable')).mockResolvedValueOnce('started');
    expect(await resumeCodexSessionWork('session')).toBe('goal'); expect(mocks.goal).toHaveBeenCalledTimes(2); expect(mocks.goal.mock.calls[1]![3]).toBe(true);
    mocks.goal.mockReset().mockRejectedValue(new Error('Goal resume was not confirmed'));
    await expect(resumeCodexSessionWork('session')).rejects.toThrow(/not confirmed/); expect(mocks.goal).toHaveBeenCalledOnce();
  });

});
