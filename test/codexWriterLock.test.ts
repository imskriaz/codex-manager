import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readCodexArchiveMaintenanceState, readCodexCliSessionSummary, readRunningCodexSessionIds } from "../src/services/codexSessionResume";

const probe = vi.hoisted(() => ({ code: undefined as string | undefined, nativeMode: "", held: [] as string[], calls: [] as { command: string; args: string[]; options: { windowsHide: boolean; timeout: number } }[] }));
vi.mock("child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("child_process")>();
  return { ...actual, execFile: (...args: any[]) => {
    if (/(?:^|[\\/])powershell\.exe$/i.test(String(args[0])) && probe.nativeMode) {
      probe.calls.push({ command: args[0], args: args[1], options: args[2] });
      if (probe.nativeMode === 'held') { args.at(-1)(null, JSON.stringify(probe.held.map(path => ({ path, ownerStartedAt: null })))); return {}; }
      if (probe.nativeMode === 'clear') { args.at(-1)(null, '[]'); return {}; }
      if (probe.nativeMode === "slow") { setTimeout(() => args.at(-1)(null, "[]"), 5200); return {}; }
      if (probe.nativeMode === "owner-timeout") {
        if (!args[1].includes("-LocksOnly")) args.at(-1)(Object.assign(new Error("Owner lookup timed out"), { killed: true }));
        else args.at(-1)(null, JSON.stringify(probe.held.filter(file => path.dirname(file) === args[1][args[1].indexOf("-Directory") + 1])
          .map(file => ({ path: file, ownerStartedAt: null }))));
        return {};
      }
      if (probe.nativeMode === "incomplete") { args.at(-1)(null, "{}"); return {}; }
      if (probe.nativeMode === "spawn-denied") throw Object.assign(new Error("spawn EPERM"), { code: "EPERM" });
      const startupFailure = probe.calls.length === 1 || probe.nativeMode === "always-fail";
      args.at(-1)(startupFailure ? Object.assign(new Error("Command failed: powershell.exe -EncodedCommand PRIVATE_ENCODED_PAYLOAD"), { code: 0xc0000142 }) : null, "[]");
      return {};
    }
    return (actual.execFile as any)(...args);
  } };
});
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, open: async (...args: Parameters<typeof actual.open>) => {
    if (String(args[0]).endsWith(".lock") && probe.code)
      throw Object.assign(new Error("Writer lock probe failed"), { code: probe.code });
    return actual.open(...args);
  } };
});

const id = "01a04882-d037-7a42-ad24-9afb61901188";
const roots: string[] = [];
afterEach(async () => { probe.code = undefined; probe.nativeMode = ""; probe.held = []; probe.calls = []; await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "codex-writer-probe-"));
  roots.push(root);
  await mkdir(path.join(root, "thread-writer-locks"));
  await writeFile(path.join(root, "thread-writer-locks", `${id}.lock`), "");
  await writeFile(path.join(root, "session_index.jsonl"), JSON.stringify({ id, thread_name: "Writer", updated_at: new Date().toISOString() }));
  return root;
}

describe("writer lock evidence", () => {
  it.skipIf(process.platform !== 'win32')('keeps a desktop writer visible after its turn goes idle', async () => {
    const root = await fixture();
    await mkdir(path.join(root, 'sessions'));
    const event = (type: string) => JSON.stringify({ type: 'event_msg', payload: { type, turn_id: 'turn' } });
    await writeFile(path.join(root, 'sessions', `rollout-${id}.jsonl`), [event('task_started'), event('task_complete'), ''].join('\n'));
    probe.nativeMode = 'held';
    probe.held = [path.join(root, 'thread-writer-locks', `${id}.lock`)];
    expect(await readCodexCliSessionSummary(id, root)).toMatchObject({ status: 'idle', locked: false, writerLocked: true });
    expect(await readRunningCodexSessionIds(root)).toEqual([]);
  });
  it.skipIf(process.platform !== 'win32')('refreshes cached lock ownership before archive or deletion', async () => {
    const root = await fixture();
    probe.nativeMode = 'held'; probe.held = [path.join(root, 'thread-writer-locks', `${id}.lock`)];
    expect(await readCodexCliSessionSummary(id, root)).toMatchObject({ status: 'running' });
    probe.held = [];
    expect(await readCodexArchiveMaintenanceState(id, root, true)).toMatchObject({ status: 'idle' });
    probe.held = [path.join(root, 'thread-writer-locks', `${id}.lock`)];
    expect(await readCodexArchiveMaintenanceState(id, root, true)).toMatchObject({ status: 'running' });
  });
  it.skipIf(process.platform !== "win32")("distinguishes a fresh orphaned turn from a held writer before recovery", async () => {
    const root = await fixture();
    await mkdir(path.join(root, "sessions"));
    await writeFile(path.join(root, "sessions", `rollout-${id}.jsonl`), JSON.stringify({ type: "event_msg", payload: { type: "task_started", turn_id: "interrupted" } }) + "\n");
    probe.nativeMode = "recover";
    await expect(readCodexCliSessionSummary(id, root)).resolves.toMatchObject({ status: "idle", interrupted: true, locked: false });
    probe.code = "EBUSY";
    await expect(readCodexCliSessionSummary(id, root)).resolves.toMatchObject({ status: "running", interrupted: false, locked: true });
    probe.code = undefined;
    await expect(readCodexCliSessionSummary(id, root)).resolves.toMatchObject({ status: "idle", interrupted: true, locked: false });
  });
  it.skipIf(process.platform !== "win32")("lets a Windows probe finish after the old five-second deadline", async () => {
    const root = await fixture();
    probe.nativeMode = "slow";
    await expect(readRunningCodexSessionIds(root)).resolves.toEqual([]);
    expect(probe.calls).toHaveLength(1);
    expect(path.isAbsolute(probe.calls[0]!.command)).toBe(true);
    expect(probe.calls[0]!.command).toContain(path.join("System32", "WindowsPowerShell", "v1.0", "powershell.exe"));
  });
  it.skipIf(process.platform !== "win32")("keeps incomplete native output inconclusive and retries after recovery", async () => {
    const root = await fixture();
    probe.nativeMode = "incomplete";
    await expect(readRunningCodexSessionIds(root)).rejects.toThrow("incomplete data");
    probe.nativeMode = "recover";
    await expect(readRunningCodexSessionIds(root)).resolves.toEqual([]);
    expect(probe.calls.map(call => call.args.includes('-LocksOnly'))).toEqual([false, true, false]);
  });
  it.skipIf(process.platform !== "win32")("checks byte-range locks when Windows owner lookup times out", async () => {
    const idle = await fixture();
    const busy = await fixture();
    probe.nativeMode = "owner-timeout";
    probe.held = [path.join(busy, "thread-writer-locks", `${id}.lock`)];
    await expect(readRunningCodexSessionIds(idle)).resolves.toEqual([]);
    await expect(readRunningCodexSessionIds(busy)).resolves.toEqual([id]);
    expect(probe.calls.map(call => call.args.includes("-LocksOnly"))).toEqual([false, true, false, true]);
  });
  it.skipIf(process.platform !== "win32")("reports a real held Windows lock without a process identity", async () => {
    const root = await fixture();
    const directory = path.join(root, 'thread-writer-locks');
    const lock = path.join(directory, `${id}.lock`);
    const script = path.join(root, 'check-lock.ps1');
    const inspector = path.resolve('tools/inspect-session-writers.ps1');
    const powershell = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    await writeFile(script, [
      'param($LockPath, $ProbePath, $SessionId)',
      "$ErrorActionPreference = 'Stop'",
      '$stream = [IO.File]::Open($LockPath, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::ReadWrite)',
      'try {',
      '    $stream.Lock(0, 1)',
      '    & $ProbePath -Directory (Split-Path -Parent $LockPath) -SessionId $SessionId -LocksOnly',
      '    $stream.Unlock(0, 1)',
      '    & $ProbePath -Directory (Split-Path -Parent $LockPath) -SessionId $SessionId -LocksOnly',
      '} finally { $stream.Dispose() }'
    ].join('\n'));
    const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, lock, inspector, id],
      { encoding: 'utf8', timeout: 10_000, windowsHide: true });
    expect(result.status, result.error?.message || result.stderr).toBe(0);
    const [held, free] = result.stdout.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(line => JSON.parse(line));
    expect(held).toEqual([{ path: lock, ownerStartedAt: null }]);
    expect(free).toEqual([]);
  });
  it.skipIf(process.platform !== "win32")("discards a failed spawn so the same session can recover after permissions return", async () => {
    const root = await fixture();
    probe.nativeMode = "spawn-denied";
    await expect(readRunningCodexSessionIds(root)).rejects.toThrow("Windows session writer inspection failed");
    expect(probe.calls).toHaveLength(2);
    probe.nativeMode = "recover";
    await expect(readRunningCodexSessionIds(root)).resolves.toEqual([]);
    expect(probe.calls).toHaveLength(3);
  });
  it.skipIf(process.platform !== "win32")("retries a Windows runtime startup failure with PowerShell hiding its own window", async () => {
    const root = await fixture();
    probe.nativeMode = "recover";
    probe.code = "EBUSY";
    await expect(readRunningCodexSessionIds(root)).resolves.toEqual([id]);
    expect(probe.calls).toHaveLength(2);
    expect(probe.calls.map(call => call.options.windowsHide)).toEqual([true, false]);
    expect(probe.calls[1]!.args).toEqual(expect.arrayContaining(["-WindowStyle", "Hidden", "-File", "-Directory"]));
    expect(probe.calls[1]!.args).not.toContain('-EncodedCommand');
    expect(probe.calls[1]!.args.at(-1)).toBe(path.join(root, 'thread-writer-locks'));
    expect(probe.calls[1]!.options.timeout).toBeLessThanOrEqual(probe.calls[0]!.options.timeout);
  });
  it.skipIf(process.platform !== "win32")("keeps failed retry inconclusive instead of reporting an idle session", async () => {
    const root = await fixture();
    probe.nativeMode = "always-fail";
    const error = await readRunningCodexSessionIds(root).catch(error => error as Error);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('Windows could not initialize PowerShell');
    expect((error as Error).message).not.toMatch(/EncodedCommand|PRIVATE_ENCODED_PAYLOAD|Command failed/);
    expect((error as Error).message).toContain('ownership is unconfirmed');
    expect(probe.calls).toHaveLength(2);
  });
  it("uses a held OS lock without a transcript start marker and clears it when released", async () => {
    const root = await fixture();
    probe.nativeMode = "clear";
    probe.code = "EBUSY";
    await expect(readCodexCliSessionSummary(id, root)).resolves.toMatchObject({ status: "running", locked: true });
    await expect(readRunningCodexSessionIds(root)).resolves.toEqual([id]);
    probe.code = undefined;
    await expect(readCodexCliSessionSummary(id, root)).resolves.toMatchObject({ status: "idle", locked: false });
    await expect(readRunningCodexSessionIds(root)).resolves.toEqual([]);
  });
  it("handles a removed lock and surfaces unreadable locks without claiming running", async () => {
    const root = await fixture();
    probe.code = "ENOENT";
    await expect(readCodexCliSessionSummary(id, root)).resolves.toMatchObject({ status: "idle", locked: false });
    probe.code = "EACCES";
    await expect(readRunningCodexSessionIds(root)).rejects.toMatchObject({ code: "EACCES" });
  });
});
