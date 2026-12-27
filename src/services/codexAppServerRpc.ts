import { MAX_CHAT_WIRE_BYTES } from "../domain/chatAttachments";
import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import { StringDecoder } from "node:string_decoder";
import { createServer } from "node:net";
import * as path from "node:path";
import { WebSocket } from "ws";
import { normalizeNativePath } from "../utils/nativePaths";
import { activeApiAccount, apiAccountCodexArgs, apiAccountEnvironment } from './apiAccounts';
import { CODEX_MANAGER_CLIENT_NAME } from '../infrastructure/config/apiEndpoints';
import { recordPersistentEvent } from '../utils/persistentLog';

function clientInfo() {
  return { name: CODEX_MANAGER_CLIENT_NAME, title: 'openai.chatgpt', version: '26.1209.32027' };
}

export type AppServerExecutable = { command: string; prefixArgs: string[]; shell?: boolean };
export type AppServerTransport = "stdio" | "proxy" | "websocket";

function appServerEnvironment(executable: AppServerExecutable): NodeJS.ProcessEnv {
  const env = { ...process.env };
  // An inherited override takes precedence over initialize.clientInfo.
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === 'CODEX_INTERNAL_ORIGINATOR_OVERRIDE') delete env[key];
  }
  const configuredHome = env["CODEX_HOME"]?.trim().replace(/^['"]|['"]$/g, "");
  if (configuredHome) env["CODEX_HOME"] = path.resolve(normalizeNativePath(configuredHome));
  if (executable.command === process.execPath) env["ELECTRON_RUN_AS_NODE"] = "1";
  return env;
}

export class CodexAppServerTurnInterruptedError extends Error {
  constructor() {
    super("Codex stopped this turn before it completed.");
    this.name = "CodexAppServerTurnInterruptedError";
  }
}
export class CodexAppServerDisconnectedError extends Error {
  constructor(message: string) { super(message); this.name = "CodexAppServerDisconnectedError"; }
}
export class CodexAppServerShutdownUnconfirmedError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CodexAppServerShutdownUnconfirmedError";
  }
}
export class CodexAccountQuotaRejectedError extends Error {
  constructor(message: string, readonly turnId?: string) { super(message); this.name = "CodexAccountQuotaRejectedError"; }
}

function turnFailure(raw: unknown, fallback: string, turnId?: string): Error {
  const details = raw && typeof raw === 'object' ? raw as Record<string, unknown> : undefined;
  const info = details?.['codexErrorInfo'] ?? details?.['codex_error_info'] ?? details?.['data'];
  const message = typeof details?.['message'] === 'string' ? details['message'] as string : fallback;
  const isQuota = (value: unknown) => value === 'usageLimitReached' || value === 'usage_limit_reached';
  return isQuota(info) || info && typeof info === 'object' && Object.keys(info).some(isQuota)
    ? new CodexAccountQuotaRejectedError(message, turnId) : new Error(message);
}
type RpcResponse = { id?: unknown; method?: unknown; params?: unknown; result?: unknown; error?: { message?: unknown } };
export type AppServerRequest = { id: string | number; method: string; params: unknown };
type PendingRequest = { method: string; resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

function appServerExitError(code: number | null, stderr: string, transport: AppServerTransport): Error {
  const detail = stderr.trim().slice(-512);
  const guidance = transport === "proxy" && /no complete local package/i.test(detail)
    ? "The installed official Codex CLI package is incomplete. Update or reinstall the official Codex extension/CLI, then retry."
    : transport === "proxy" && /app-server-control\.sock|dead network|failed to connect/i.test(detail)
      ? "The official Codex app-server daemon is unavailable. Restart or update official Codex, then retry."
      : undefined;
  return new Error(`Codex app-server ${transport} exited with code ${code ?? "unknown"}.${guidance ? ` ${guidance}` : ""}${detail ? ` ${detail}` : ""}`);
}

/** One scoped app-server connection; browser actions use the official app-server transport. */
export class CodexAppServerRpc {
  private readonly child: ChildProcessWithoutNullStreams;
  private socket?: WebSocket;
  private readonly decoder = new StringDecoder("utf8");
  private lineBuffer = "";
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly notifications = new Set<(method: string, params: unknown) => void>();
  private readonly serverRequests = new Set<(request: AppServerRequest) => void>();
  private readonly disconnects = new Set<(error: Error) => void>();
  private closed = false;
  private transportError?: Error;
  private stderr = "";
  readonly transport: AppServerTransport;
  private childExited = false;
  private teardown?: Promise<void>;

  private constructor(child: ChildProcessWithoutNullStreams, transport: AppServerTransport) {
    this.child = child;
    this.transport = transport;
    child.once("exit", () => { this.childExited = true; });
    child.on("error", (error) => this.fail(error));
    child.stdin.on("error", (error) => this.fail(error));
    child.stdout.on("error", (error) => this.fail(error));
    child.stderr.on("error", (error) => this.fail(error));
    child.on("close", (code) => this.fail(appServerExitError(code, this.stderr, transport)));
  }

  static async open(executable: AppServerExecutable, cwd: string, signal?: AbortSignal, transport: AppServerTransport = "stdio"): Promise<CodexAppServerRpc> {
    signal?.throwIfAborted();
    if (activeApiAccount('openai')) {
      transport = 'stdio';
      executable = { ...executable, prefixArgs: [...executable.prefixArgs, ...apiAccountCodexArgs()] };
    }
    if (transport === "websocket") return CodexAppServerRpc.openWebSocket(executable, cwd, signal);
    const args = transport === "proxy" ? ["app-server", "proxy"] : ["app-server", "--stdio"];
    const child = spawn(executable.command, [...executable.prefixArgs, ...args], {
      cwd,
      env: apiAccountEnvironment('openai', appServerEnvironment(executable)),
      windowsHide: true,
      shell: executable.shell,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"]
    });
    const client = new CodexAppServerRpc(child, transport);
    const abort = () => { void client.close(); };
    signal?.addEventListener("abort", abort, { once: true });
    child.stderr.on("data", (chunk: Buffer | string) => {
      client.stderr = `${client.stderr}${chunk.toString()}`.slice(-2048);
    });
    try {
      child.stdout.on("data", (chunk: Buffer) => client.receiveChunk(chunk));
      await client.request("initialize", {
        clientInfo: clientInfo(),
        capabilities: { experimentalApi: true }
      }, 30_000);
      signal?.throwIfAborted();
      client.send({ method: "initialized", params: {} });
      return client;
    } catch (error) {
      await client.close();
      throw error;
    } finally {
      signal?.removeEventListener("abort", abort);
    }
  }

  get ownsPrivateProcess(): boolean { return this.transport !== 'proxy'; }

  private static async openWebSocket(executable: AppServerExecutable, cwd: string, signal?: AbortSignal): Promise<CodexAppServerRpc> {
    const port = await new Promise<number>((resolve, reject) => {
      const server = createServer();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (!address || typeof address === "string") { server.close(); reject(new Error("Could not reserve a local app-server port.")); return; }
        server.close((error) => error ? reject(error) : resolve(address.port));
      });
    });
    const child = spawn(executable.command, [...executable.prefixArgs, "app-server", "--listen", `ws://127.0.0.1:${port}`, "--analytics-default-enabled"], {
      cwd,
      env: appServerEnvironment(executable),
      windowsHide: true,
      shell: executable.shell,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"]
    });
    const client = new CodexAppServerRpc(child, "websocket");
    const abort = () => { void client.close(); };
    signal?.addEventListener("abort", abort, { once: true });
    child.stdout.resume();
    try {
      signal?.throwIfAborted();
      const url = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error("The official Codex app-server WebSocket did not start within 30 seconds."));
        }, 30_000);
        const onStderr = (chunk: Buffer | string) => {
          client.stderr = `${client.stderr}${chunk.toString()}`.slice(-4096);
          if (/listening on:\s+ws:\/\/127\.0\.0\.1:\d+/.test(client.stderr)) {
            cleanup();
            resolve(`ws://127.0.0.1:${port}`);
          }
        };
        let off = () => undefined as void;
        const cleanup = () => { clearTimeout(timer); child.stderr.off("data", onStderr); off(); };
        off = client.onDisconnect((error) => { cleanup(); reject(error); });
        child.stderr.on("data", onStderr);
      });
      child.stderr.on("data", (chunk: Buffer | string) => { client.stderr = `${client.stderr}${chunk.toString()}`.slice(-4096); });
      signal?.throwIfAborted();
      const socket = new WebSocket(url, { handshakeTimeout: 30_000, maxPayload: MAX_CHAT_WIRE_BYTES });
      client.socket = socket;
      socket.on("message", (data) => {
        const text = typeof data === "string" ? data : Buffer.isBuffer(data) ? data.toString() : data instanceof ArrayBuffer ? Buffer.from(data).toString() : Buffer.concat(data).toString();
        client.receive(text);
      });
      socket.on("error", (error) => client.fail(error instanceof Error ? error : new Error(String(error))));
      socket.on("close", () => client.fail(new Error("Codex app-server WebSocket closed.")));
      await new Promise<void>((resolve, reject) => {
        const onOpen = () => { cleanup(); resolve(); };
        const onError = (error: Error) => { cleanup(); reject(error); };
        const onClose = () => { cleanup(); reject(client.transportError ?? new Error("Codex app-server WebSocket closed before connecting.")); };
        const cleanup = () => { socket.off("open", onOpen); socket.off("error", onError); socket.off("close", onClose); };
        socket.once("open", onOpen);
        socket.once("error", onError);
        socket.once("close", onClose);
      });
        await client.request("initialize", {
          clientInfo: clientInfo(),
          capabilities: { experimentalApi: true }
        }, 30_000);
        signal?.throwIfAborted();
        client.send({ method: "initialized", params: {} });
        return client;
    } catch (error) {
      await client.close();
      throw error;
    } finally {
      signal?.removeEventListener("abort", abort);
    }
  }

  async request<T>(method: string, params: unknown, timeoutMs = 30_000): Promise<T> {
    if (this.closed) throw this.transportError ?? new Error("Codex app-server connection is closed.");
    if (this.pending.size >= 64) throw new Error("Codex app-server request queue is full. Wait for pending actions before retrying.");
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        const guidance = method === "initialize" && this.transport === "proxy" ? " The official Codex app-server daemon is unavailable or unresponsive; restart or update official Codex, then retry." : "";
        reject(new CodexAppServerDisconnectedError(`Codex app-server did not answer ${method} within ${Math.ceil(timeoutMs / 1000)} seconds.${guidance} Its outcome is unconfirmed; refresh before retrying.`));
      }, timeoutMs);
      this.pending.set(id, { method, resolve: (value) => resolve(value as T), reject, timer });
      try {
        this.send({ method, id, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  onNotification(listener: (method: string, params: unknown) => void): () => void {
    this.notifications.add(listener);
    return () => this.notifications.delete(listener);
  }

  onServerRequest(listener: (request: AppServerRequest) => void): () => void {
    this.serverRequests.add(listener);
    return () => this.serverRequests.delete(listener);
  }

  onDisconnect(listener: (error: Error) => void): () => void {
    if (this.closed) listener(this.transportError ?? new CodexAppServerDisconnectedError("Codex app-server connection closed."));
    else this.disconnects.add(listener);
    return () => this.disconnects.delete(listener);
  }

  answerServerRequest(id: string | number, result: unknown): void {
    this.send({ id, result });
  }

  rejectServerRequest(id: string | number, message: string): void {
    this.send({ id, error: { code: -32000, message } });
  }

  async startAndWaitForTurn(
    threadId: string,
    params: Record<string, unknown>,
    timeoutMs: number,
    onTurnStarted?: (turnId: string) => void
  ): Promise<void> {
    let turnId: string | undefined;
    const earlyCompletions = new Map<string, Record<string, unknown>>();
    let settle!: (params: Record<string, unknown>) => void;
    let failTurn!: (error: Error) => void;
    const completed = new Promise<void>((resolve, reject) => {
      failTurn = reject;
      settle = (payload) => {
        const turn = payload["turn"] as Record<string, unknown> | undefined;
        const status = turn?.["status"];
        if (status === "completed" && !turn?.["error"]) resolve();
        else if (status === "interrupted") reject(new CodexAppServerTurnInterruptedError());
        else {
          reject(turnFailure(turn?.["error"], "Codex did not complete the turn.", turnId));
        }
      };
    });
    void completed.catch(() => undefined);
    this.disconnects.add(failTurn);
    const off = this.onNotification((method, raw) => {
      if (method !== "turn/completed" || !raw || typeof raw !== "object") return;
      const payload = raw as Record<string, unknown>;
      if (payload["threadId"] !== threadId) return;
      const eventTurn = payload["turn"] as Record<string, unknown> | undefined;
      if (!turnId && typeof eventTurn?.["id"] === "string") {
        if (earlyCompletions.size >= 64) earlyCompletions.delete(earlyCompletions.keys().next().value!);
        earlyCompletions.set(eventTurn["id"], payload);
      }
      else if (eventTurn?.["id"] === turnId) settle(payload);
    });
    let timeout: NodeJS.Timeout | undefined;
    let ownershipCheck: NodeJS.Timeout | undefined;
    let waiting = true;
    let resetDeadline: (() => void) | undefined;
    const quietTurnCheckMs = 60_000;
    const checkQuietTurn = (): void => {
      if (ownershipCheck) clearTimeout(ownershipCheck);
      if (timeoutMs <= quietTurnCheckMs || !waiting) return;
      ownershipCheck = setTimeout(() => {
        void this.request<{ thread?: { status?: { type?: string } } }>(
          'thread/read', { threadId, includeTurns: false }, 10_000
        ).then(async result => {
          if (!waiting || !['idle', 'notLoaded', 'systemError'].includes(result.thread?.status?.type ?? '')) return;
          const history = await this.request<{ thread?: { turns?: Array<{ id?: string; status?: string }> } }>(
            'thread/read', { threadId, includeTurns: true }, 10_000
          );
          const turn = history.thread?.turns?.find(value => value.id === turnId);
          if (waiting && turn && ['completed', 'failed', 'interrupted'].includes(turn.status ?? '')) settle({ turn });
        }).catch(() => {
          // A status read can fail while the turn still has an active writer.
          // Keep the original deadline and transport disconnect handling.
        }).finally(() => { if (!ownershipCheck && waiting) checkQuietTurn(); });
        ownershipCheck = undefined;
      }, quietTurnCheckMs);
    };
    const offProgress = this.onNotification((_method, raw) => {
      if (!turnId || !raw || typeof raw !== 'object') return;
      const event = raw as { threadId?: string; turnId?: string };
      if (event.threadId === threadId && (!event.turnId || event.turnId === turnId)) {
        resetDeadline?.();
        checkQuietTurn();
      }
    });
    try {
      const started = await this.request<{ turn?: { id?: unknown; status?: unknown; error?: { message?: unknown } } }>("turn/start", params);
      turnId = typeof started.turn?.id === "string" ? started.turn.id : undefined;
      if (!turnId) throw new Error("Codex started a turn without returning its ID. Refresh the session before retrying.");
      if (started.turn?.status === "failed" || started.turn?.error)
        throw turnFailure(started.turn.error, "Codex rejected the turn before it could start.", turnId);
      if (started.turn?.status === "interrupted") throw new CodexAppServerTurnInterruptedError();
      onTurnStarted?.(turnId);
      if (started.turn?.status === "completed") return;
      const earlyCompletion = earlyCompletions.get(turnId);
      earlyCompletions.clear();
      if (earlyCompletion) settle(earlyCompletion);
      checkQuietTurn();
      await Promise.race([
        completed,
        new Promise<never>((_, reject) => {
          resetDeadline = () => {
            if (timeout) clearTimeout(timeout);
            timeout = setTimeout(() => {
              // Verify an idle stream before closing it; long active turns need no replay.
              void this.request<{ thread?: { turns?: Array<{ id?: string; status?: string }> } }>('thread/read', { threadId, includeTurns: true }).then(result => {
                if (!waiting) return;
                const turn = result.thread?.turns?.find(value => value.id === turnId);
                if (turn && ['inProgress', 'running'].includes(turn.status ?? '')) resetDeadline?.();
                else if (turn && ['completed', 'failed', 'interrupted'].includes(turn.status ?? '')) settle({ turn });
                else reject(new CodexAppServerDisconnectedError('The turn status could not be verified after the connection stopped responding.'));
              }, error => { if (waiting) reject(new CodexAppServerDisconnectedError(`The turn status could not be verified: ${error instanceof Error ? error.message : String(error)}`)); });
            }, timeoutMs);
          };
          resetDeadline();
        })
      ]);
    } finally {
      waiting = false;
      if (timeout) clearTimeout(timeout);
      if (ownershipCheck) clearTimeout(ownershipCheck);
      off();
      offProgress();
      this.disconnects.delete(failTurn);
    }
  }

  /** A reopened goal can start before the resume reply and continue through several turns. */
  async followGoalTurns(
    threadId: string,
    resume: () => Promise<void>,
    reactivate: ((stillWaitingForStart: () => boolean) => Promise<void>) | undefined,
    timeoutMs: number,
    onStarted: (turnId: string) => void,
    onCompleted: (turnId: string) => void
  ): Promise<string | undefined> {
    const idleWaitMs = 1_500;
    let turnId: string | undefined;
    let lastCompleted: string | undefined;
    let failure: Error | undefined;
    let wake: (() => void) | undefined;
    const waitForNotification = (ms: number) => new Promise<boolean>(resolve => {
      const timer = setTimeout(() => { wake = undefined; resolve(false); }, ms);
      wake = () => { clearTimeout(timer); wake = undefined; resolve(true); };
    });
    const fail = (error: Error) => {
      failure = error;
      wake?.();
    };
    const finish = (turn: { id?: string; status?: string; error?: { message?: string } }) => {
      if (!turnId || turn.id !== turnId) return;
      if (turn.status === "interrupted") return fail(new CodexAppServerTurnInterruptedError());
      if (turn.status !== "completed" || turn.error) return fail(turnFailure(turn.error, "Codex did not complete the goal turn.", turnId));
      lastCompleted = turnId;
      turnId = undefined;
      onCompleted(lastCompleted);
    };
    const offDisconnect = this.onDisconnect(fail);
    const stillWaitingForStart = () => !turnId && !lastCompleted && !failure;
    const off = this.onNotification((method, raw) => {
      if (!raw || typeof raw !== "object" || failure) return;
      const payload = raw as { threadId?: string; turnId?: string; turn?: { id?: string; status?: string; error?: { message?: string } } };
      if (payload.threadId !== threadId || payload.turnId && payload.turnId !== turnId) return;
      try {
        if (method === "turn/started" && payload.turn?.id && !turnId && payload.turn.id !== lastCompleted) {
          turnId = payload.turn.id;
          onStarted(turnId);
          wake?.();
        } else if (method === "turn/completed" && payload.turn?.id && payload.turn.id === turnId) {
          finish(payload.turn);
          wake?.();
        } else if (turnId) wake?.();
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
    try {
      if (failure) throw failure;
      await resume();
      if (reactivate && stillWaitingForStart()) {
        await waitForNotification(idleWaitMs);
        if (stillWaitingForStart()) await reactivate(stillWaitingForStart);
      }
      while (!failure) {
        const current = turnId;
        if (await waitForNotification(current ? timeoutMs : idleWaitMs)) continue;
        if (!current) return lastCompleted;
        let turns;
        try {
          turns = (await this.request<{ data?: Array<{ id?: string; status?: string; error?: { message?: string } }> }>(
            "thread/turns/list", { threadId, limit: 1, sortDirection: "desc" }
          )).data;
        } catch (error) {
          if (turnId !== current) continue;
          throw new CodexAppServerDisconnectedError(`The goal turn status could not be verified: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (turnId !== current) continue;
        const turn = turns?.find(candidate => candidate.id === current);
        if (turn && ["inProgress", "running"].includes(turn.status ?? "")) continue;
        if (!turn || !["completed", "failed", "interrupted"].includes(turn.status ?? ""))
          throw new CodexAppServerDisconnectedError("The goal turn status could not be verified after the connection stopped responding.");
        finish(turn);
      }
      const finalError: Error = failure || new Error("Codex goal recovery ended unexpectedly.");
      throw finalError;
    } finally {
      wake?.();
      off();
      offDisconnect();
    }
  }

  close(): Promise<void> {
    if (!this.closed) this.fail(new Error("Codex app-server connection closed."));
    return this.teardown ?? Promise.resolve();
  }

  private send(message: unknown): void {
    if (this.closed) throw this.transportError ?? new Error("Codex app-server connection is closed.");
    const encoded = JSON.stringify(message);
    const request = message as { method?: string; params?: { input?: Array<{ type?: string }> } };
    const limit = ['turn/start','turn/steer'].includes(request.method ?? '') && Array.isArray(request.params?.input) && request.params.input.some(item => item.type === 'image') ? MAX_CHAT_WIRE_BYTES : 2 * 1024 * 1024;
    if (this.socket) {
      if (this.socket.readyState !== WebSocket.OPEN || this.socket.bufferedAmount > 2 * 1024 * 1024 || Buffer.byteLength(encoded, "utf8") > limit) throw new Error("The Codex app-server WebSocket is closed, the queue is full, or the request is too large.");
      this.socket.send(encoded);
      return;
    }
    if (Buffer.byteLength(encoded, "utf8") > limit || this.child.stdin.writableLength > 2 * 1024 * 1024) throw new Error("The Codex app-server message queue is full or the request is too large.");
    this.child.stdin.write(`${encoded}\n`, "utf8");
  }

  private receiveChunk(chunk: Buffer): void {
    if (this.closed) return;
    this.lineBuffer += this.decoder.write(chunk);
    let newline: number;
    while ((newline = this.lineBuffer.indexOf("\n")) >= 0) {
      if (Buffer.byteLength(this.lineBuffer.slice(0, newline), "utf8") > MAX_CHAT_WIRE_BYTES) { this.fail(new Error("Codex app-server sent an oversized protocol message.")); return; }
      const line = this.lineBuffer.slice(0, newline);
      this.lineBuffer = this.lineBuffer.slice(newline + 1);
      this.receive(line);
      if (this.closed) return;
    }
    if (Buffer.byteLength(this.lineBuffer, "utf8") > MAX_CHAT_WIRE_BYTES) this.fail(new Error("Codex app-server sent an oversized unfinished protocol message."));
  }

  private receive(raw: string): void {
    let message: RpcResponse;
    try { message = JSON.parse(raw) as RpcResponse; } catch { return; }
    if (!message || typeof message !== "object" || Array.isArray(message)) return;
    if (typeof message.id === "number" || typeof message.id === "string") {
      const pending = typeof message.method !== "string" && typeof message.id === "number" ? this.pending.get(message.id) : undefined;
      if (pending) {
        if (!Object.prototype.hasOwnProperty.call(message, "result") && !message.error) return;
        this.pending.delete(message.id as number);
        clearTimeout(pending.timer);
        if (message.error) pending.reject(pending.method === 'turn/start'
          ? turnFailure(message.error, 'Codex rejected the request.')
          : new Error(typeof message.error.message === "string" ? message.error.message : "Codex rejected the request."));
        else pending.resolve(message.result);
      } else if (typeof message.method === "string") {
        if (this.serverRequests.size === 0) {
          this.rejectServerRequest(message.id, `Codex Manager cannot answer ${message.method} without a dashboard prompt.`);
        } else {
          for (const listener of this.serverRequests) {
            try { listener({ id: message.id, method: message.method, params: message.params }); }
            catch { this.rejectServerRequest(message.id, "The dashboard could not display this request."); }
          }
        }
      }
    } else if (typeof message.method === "string") {
      for (const listener of this.notifications) {
        try { listener(message.method, message.params); } catch { /* One display listener cannot break turn tracking. */ }
      }
    }
  }

  private fail(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.transportError = error instanceof CodexAppServerDisconnectedError ? error : new CodexAppServerDisconnectedError(error.message);
    for (const listener of this.disconnects) { try { listener(this.transportError); } catch { /* Cleanup continues for every waiter. */ } }
    this.disconnects.clear();
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(this.transportError);
    }
    this.pending.clear();
    this.lineBuffer = "";
    // Closing the socket first can make the server exit before Windows inspects its tree.
    this.teardown = this.terminateOwnedChild().finally(() => {
      if (this.socket?.readyState === WebSocket.CONNECTING) this.socket.terminate();
      else this.socket?.close();
    });
    void this.teardown.catch(() => undefined);
  }

  private terminateOwnedChild(): Promise<void> {
    const child = this.child;
    if (this.childExited || child.exitCode != null || child.signalCode != null) {
      child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy();
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const verifyWindowsTree = process.platform === "win32" && !!child.pid;
      const startedAt = performance.now();
      let treeStopped = !verifyWindowsTree;
      let failure: Error | undefined;
      let verification: NodeJS.Timeout | undefined;
      let cleanupExitCode: number | null | undefined;
      let cleanupSpawnFailed = false;
      const finish = () => {
        if (!this.childExited || !treeStopped) return;
        clearTimeout(timer); clearTimeout(verification); child.off("exit", finish);
        child.stdin.destroy(); child.stdout.destroy(); child.stderr.destroy();
        if (failure) reject(failure); else resolve();
      };
      const kill = () => { if (this.childExited) return; try { child.kill("SIGKILL"); } catch { /* Already exited. */ } };
      const timer = setTimeout(() => {
        recordPersistentEvent("warning", "codex-runtime", "Private app-server shutdown unconfirmed", {
          transport: this.transport, wrapperExited: this.childExited, treeConfirmed: treeStopped,
          cleanupExitCode, cleanupSpawnFailed,
          durationMs: Math.round(performance.now() - startedAt)
        });
        failure ??= new CodexAppServerShutdownUnconfirmedError("Codex Manager could not confirm its private app-server process stopped. Refresh before starting another writer.");
        treeStopped = true; kill(); this.childExited = true; finish();
      }, verifyWindowsTree ? 6_000 : 3_000);
      child.once("exit", finish);
      // A Node or shell shim can own a Codex grandchild holding the writer handle.
      if (!treeStopped) {
        let cleanupOutput = '', outputTruncated = false;
        const capture = (chunk: Buffer | string) => {
          cleanupOutput += chunk.toString();
          if (cleanupOutput.length > 64 * 1024) { outputTruncated = true; cleanupOutput = cleanupOutput.slice(0, 64 * 1024); }
        };
        const confirmedGone = () => {
          if (!this.childExited || outputTruncated) return false;
          // Only inspect the first PID on each report line; parent PIDs can be ours.
          const targets = new Set([...cleanupOutput.matchAll(/^[^\r\n]*?\bPID\s+(\d+)\b/gm)].map(match => Number(match[1])));
          if (!targets.has(child.pid!)) return false;
          return [...targets].every(pid => {
            try { process.kill(pid, 0); return false; }
            catch (error) { return (error as NodeJS.ErrnoException).code === 'ESRCH'; }
          });
        };
        const failed = (error?: unknown) => {
          // A wrapper exit alone cannot confirm that its descendants released the writer.
          failure = new CodexAppServerShutdownUnconfirmedError("Codex Manager could not stop its private app-server process tree. Refresh before starting another writer.", { cause: { error, output: cleanupOutput, outputTruncated } });
          const verify = () => {
            if (confirmedGone()) {
              failure = undefined; treeStopped = true; finish();
            } else {
              verification = setTimeout(verify, 50);
            }
          };
          verify();
        };
        try {
          const killer = spawn(path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
          killer.stdout?.on('data', capture);
          killer.stderr?.on('data', capture);
          killer.once("error", error => { cleanupSpawnFailed = true; failed(error); });
          killer.once("exit", code => { cleanupExitCode = code; if (code !== 0) failed(new Error(`Windows process cleanup exited with code ${code}.`)); else { treeStopped = true; kill(); finish(); } });
          killer.unref();
        } catch (error) { cleanupSpawnFailed = true; failed(error); }
      } else {
        if (child.pid) { try { process.kill(-child.pid, "SIGKILL"); } catch { /* Direct child fallback. */ } }
        kill();
      }
    });
  }

}
