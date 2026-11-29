import { readFileSync } from "fs";
import { runInNewContext } from "vm";
import { describe, expect, it, vi } from "vitest";

describe("browser dashboard bridge", () => {
  it.each(["subscribed", "unsubscribed", "failure"])("checks existing push registration before enabling fallback notifications: %s", async mode => {
    let finish!: (value: unknown) => void;
    let fail!: (error: Error) => void;
    const subscription = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
    const documentMock = { readyState: "complete", documentElement: { dataset: {} as Record<string, string> }, addEventListener: vi.fn() };
    const windowMock = { dispatchEvent: vi.fn(), addEventListener: vi.fn(), setTimeout: vi.fn(), location: {} };
    class Event { constructor(_type: string, public options: any) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), {
      window: windowMock, document: documentMock, navigator: { onLine: true, serviceWorker: { register: vi.fn(async () => ({ pushManager: { getSubscription: () => subscription } })) } },
      MessageEvent: Event, console: { error: vi.fn(), warn: vi.fn() }, fetch: vi.fn(), URL, JSON, Date, Map, Error, Array
    });
    expect(documentMock.documentElement.dataset.pushSubscribed).toBe("checking");
    if (mode === "failure") fail(new Error("Storage unavailable"));
    else finish(mode === "subscribed" ? { endpoint: "existing" } : null);
    await vi.waitFor(() => expect(documentMock.documentElement.dataset.pushSubscribed).toBe(mode === "subscribed" ? "true" : "false"));
  });

  it('keeps a live socket healthy when an older snapshot fails and suppresses passive presence error toasts', async () => {
    const events: any[] = []; let socket: any; let rejectSnapshot!: (error: Error) => void;
    class Socket { static OPEN = 1; readyState = 0; listeners = new Map<string, (event?: any) => void>(); constructor() { socket = this; } addEventListener(name: string, listener: (event?: any) => void) { this.listeners.set(name, listener); } close() {} send() {} }
    const windowMock: any = { dispatchEvent: (event: any) => events.push(event.data), WebSocket: Socket, setTimeout: vi.fn(), clearTimeout: vi.fn(), location: { protocol: 'http:', host: 'localhost', hostname: 'localhost' } };
    class Event { constructor(_type: string, public options: any) {} get data() { return this.options.data; } }
    const fetchMock = vi.fn().mockImplementationOnce(() => new Promise((_, reject) => { rejectSnapshot = reject; })).mockRejectedValue(new Error('Offline'));
    runInNewContext(readFileSync('media/webview/browserHost.js', 'utf8'), { window: windowMock, MessageEvent: Event, fetch: fetchMock, console: { error: vi.fn(), warn: vi.fn() }, JSON, Date, Map, Error, Array });
    const refresh = windowMock.acquireVsCodeApi().postMessage({ type: 'dashboard:ready' });
    socket.readyState = 1; socket.listeners.get('open')();
    rejectSnapshot(new Error('Old HTTP request failed')); await refresh;
    expect(events.filter(event => event.type === 'dashboard:host-status').at(-1).stage).toBe('live');
    fetchMock.mockImplementationOnce(() => new Promise((_, reject) => { rejectSnapshot = reject; }));
    const retry = windowMock.acquireVsCodeApi().postMessage({ type: 'dashboard:retry-connection' });
    socket.readyState = 1; socket.listeners.get('open')();
    rejectSnapshot(new Error('Refresh failed')); await retry;
    expect(events.filter(event => event.type === 'dashboard:host-status').some(event => event.detail?.includes('live connection is available'))).toBe(true);
    events.length = 0;
    socket.readyState = 0;
    await windowMock.acquireVsCodeApi().postMessage({ type: 'dashboard:workspace-presence', viewing: true });
    expect(events.filter(event => event.type === 'dashboard:notice')).toEqual([]);
  });
  it.each([
    { transport: "missing", succeeds: true, onLine: true, expected: "degraded" },
    { transport: "connecting", succeeds: true, onLine: true, expected: "degraded" },
    { transport: "connecting", succeeds: true, onLine: false, expected: "degraded" },
    { transport: "live", succeeds: true, onLine: true, expected: "live" },
    { transport: "missing", succeeds: false, onLine: true, expected: "unreachable" },
    { transport: "connecting", succeeds: false, onLine: true, expected: "unreachable" },
    { transport: "live", succeeds: false, onLine: true, expected: "live" }
  ])("finishes manual Retry as $expected with $transport socket and HTTP success=$succeeds, online=$onLine", async ({ transport, succeeds, onLine, expected }) => {
    const events: any[] = [];
    let socket!: Socket;
    class Socket {
      static readonly OPEN = 1;
      readyState = 0;
      listeners = new Map<string, (event?: any) => void>();
      constructor() { socket = this; }
      addEventListener(name: string, listener: (event?: any) => void) { this.listeners.set(name, listener); }
      close() { this.readyState = 3; }
    }
    const response = { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ accounts: [] }) };
    const fetchMock = vi.fn().mockResolvedValueOnce(response);
    if (succeeds) fetchMock.mockResolvedValueOnce(response);
    else fetchMock.mockRejectedValueOnce(new Error("Refresh failed"));
    const windowMock: any = {
      dispatchEvent: (event: any) => events.push(event.data),
      WebSocket: transport === "missing" ? undefined : Socket,
      setTimeout: vi.fn(), clearTimeout: vi.fn(),
      location: { protocol: "http:", host: "localhost" }
    };
    class Event { constructor(_type: string, public options: any) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), {
      window: windowMock, navigator: { onLine }, MessageEvent: Event, fetch: fetchMock,
      console: { error: vi.fn(), warn: vi.fn() }, JSON, Date, Map, Error, Array
    });
    const post = windowMock.acquireVsCodeApi().postMessage;
    // A prior successful snapshot must not hide a failed manual refresh.
    await post({ type: "dashboard:ready" });
    events.length = 0;
    const retry = post({ type: "dashboard:retry-connection" });
    if (transport === "live") { socket.readyState = Socket.OPEN; socket.listeners.get("open")!(); }
    await retry;
    const status = events.filter(event => event.type === "dashboard:host-status").at(-1);
    expect(status).toMatchObject({ stage: expected, retrying: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    if (expected === "degraded") expect(status.detail).toBe("Saved data refreshed. The live connection is still reconnecting.");
    if (expected === "unreachable") expect(status.detail).toBe("The dashboard could not be reached. The cause is not confirmed.");
    if (transport === "live" && !succeeds) expect(status.detail).toContain("live connection is available");
  });
  it('keeps browser deadlines aligned with selected-account bulk updates and remote refresh-all size', async () => {
    let socket!: Socket;
    class Socket {
      static readonly OPEN = 1; readyState = 1;
      listeners = new Map<string, (event?: any) => void>();
      constructor() { socket = this; }
      addEventListener(name: string, listener: (event?: any) => void) { this.listeners.set(name, listener); }
      send = vi.fn(); close = vi.fn();
    }
    const timer = vi.fn();
    const windowMock = { dispatchEvent: vi.fn(), WebSocket: Socket, setTimeout: timer, clearTimeout: vi.fn(), location: { protocol: 'http:', host: 'localhost' },
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> }) };
    class Event { constructor(_type: string, public options: any) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync('media/webview/browserHost.js', 'utf8'), { window: windowMock, MessageEvent: Event, fetch: vi.fn(), console, JSON, Date, Map, Error, Array });
    socket.listeners.get('open')!();
    socket.listeners.get('message')!({ data: JSON.stringify({ type: 'dashboard:snapshot', state: { accounts: [{}], peerAccounts: { remote: Array(20).fill({}) } } }) });
    timer.mockClear();
    const post = windowMock.acquireVsCodeApi!().postMessage;
    await post({ type: 'dashboard:action', action: 'batchSetAccountAutoResetAllowed', requestId: 'bulk', payload: { accountIds: Array.from({ length: 100 }, (_, i) => String(i)), enabled: true } });
    expect(timer.mock.calls.at(-1)?.[1]).toBe(3_015_000);
    await post({ type: 'dashboard:action', action: 'refreshAll', requestId: 'remote', payload: { targetDeviceId: 'remote' } });
    expect(timer.mock.calls.at(-1)?.[1]).toBe(4_815_000);
    await post({ type: 'dashboard:action', action: 'refreshAll', requestId: 'local', payload: { targetDeviceId: 'local' } });
    expect(timer.mock.calls.at(-1)?.[1]).toBe(255_000);
    await post({ type: 'dashboard:action', action: 'steerCodexCliSessionTurn', requestId: 'large-document', payload: { attachments: [{ size: 50 * 1024 * 1024 }] } });
    expect(timer.mock.calls.at(-1)?.[1]).toBe(300_000);
  });
  it.each(["opened", "http", "blocked", "unsafe", "credentials"])("opens external links on the initiating browser without sending a host action: %s", async outcome => {
    const events: Array<Record<string, unknown>> = [];
    const popup = { opener: {} as unknown, location: { replace: vi.fn() }, close: vi.fn() };
    const fetchMock = vi.fn();
    const windowMock = {
      dispatchEvent: (event: { data: Record<string, unknown> }) => events.push(event.data),
      open: vi.fn(() => outcome === "blocked" ? null : popup),
      setTimeout: vi.fn(), clearTimeout: vi.fn(), location: { reload: vi.fn() },
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> })
    };
    class Event { constructor(_type: string, public options: { data: Record<string, unknown> }) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), {
      window: windowMock, navigator: { onLine: false }, MessageEvent: Event, fetch: fetchMock, URL,
      console: { error: vi.fn(), warn: vi.fn() }, Error, TypeError, Array, JSON, Date, Map
    });
    const url = outcome === 'unsafe' ? 'javascript:alert(1)' : outcome === 'credentials' ? 'https://user:password@example.com' : outcome === 'http' ? 'http://example.com/help' : 'https://example.com/help';
    await windowMock.acquireVsCodeApi!().postMessage({ type: "dashboard:action", action: "openExternalUrl", requestId: "local-link", payload: { url, targetDeviceId: "another-pc" } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(events).toContainEqual(expect.objectContaining({ requestId: "local-link", status: ['opened', 'http'].includes(outcome) ? "completed" : "failed" }));
    if (['opened', 'http'].includes(outcome)) { expect(popup.opener).toBeNull(); expect(popup.location.replace).toHaveBeenCalledWith(url); }
    if (['unsafe', 'credentials'].includes(outcome)) expect(windowMock.open).not.toHaveBeenCalled();
  });
  it("releases snapshots after startup instead of keeping inactive system catalogues in the bridge", async () => {
    const events: Array<Record<string, unknown>> = [];
    const snapshot = { accounts: [{ id: "one" }] };
    let finishSecond!: (response: unknown) => void;
    const response = { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => snapshot };
    const fetchMock = vi.fn().mockResolvedValueOnce(response).mockImplementationOnce(() => new Promise(resolve => { finishSecond = resolve; }));
    const windowMock = {
      dispatchEvent: (event: { data: Record<string, unknown> }) => events.push(event.data),
      setTimeout: vi.fn(), clearTimeout: vi.fn(), location: { reload: vi.fn() },
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> })
    };
    class Event { constructor(_type: string, public options: { data: Record<string, unknown> }) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), {
      window: windowMock, MessageEvent: Event, fetch: fetchMock,
      console: { error: vi.fn(), warn: vi.fn() }, Error, Array, JSON, Date, Map
    });
    const post = windowMock.acquireVsCodeApi!().postMessage;
    await post({ type: "dashboard:ready" });
    events.length = 0;
    const pending = post({ type: "dashboard:ready" });
    expect(events.some(event => event.type === "dashboard:snapshot")).toBe(false);
    finishSecond(response);
    await pending;
  });
  it("still replays a snapshot received before the first dashboard listener is ready", async () => {
    const events: any[] = [];
    let socket: Socket, finish!: (value: unknown) => void;
    class Socket {
      static readonly OPEN = 1; readyState = 1;
      listeners = new Map<string, (event?: any) => void>();
      constructor() { socket = this; }
      addEventListener(name: string, callback: (event?: any) => void) { this.listeners.set(name, callback); }
      close = vi.fn();
    }
    const windowMock = { dispatchEvent: (event: any) => events.push(event.data), WebSocket: Socket,
      setTimeout: vi.fn(), clearTimeout: vi.fn(), location: { protocol: "http:", host: "localhost" },
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> }) };
    class Event { constructor(_type: string, public options: any) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), { window: windowMock, MessageEvent: Event,
      fetch: vi.fn(() => new Promise(resolve => { finish = resolve; })), console, JSON, Date, Map, Error, Array });
    socket!.listeners.get("open")!();
    socket!.listeners.get("message")!({ data: JSON.stringify({ type: "dashboard:snapshot", state: { accounts: [], revision: 1 } }) });
    events.length = 0;
    const pending = windowMock.acquireVsCodeApi!().postMessage({ type: "dashboard:ready" });
    expect(events).toContainEqual(expect.objectContaining({ type: "dashboard:snapshot", state: { accounts: [], revision: 1 } }));
    finish({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ accounts: [], revision: 2 }) });
    await pending;
  });
  it("tries the host when the browser reports offline and classifies reachability from the response", async () => {
    const events: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ messages: [{ type: "dashboard:action-result", requestId: "false-offline", status: "completed" }] }) }));
    const timer = vi.fn();
    const windowMock = {
      dispatchEvent: (event: { data: Record<string, unknown> }) => events.push(event.data),
      setTimeout: timer, clearTimeout: vi.fn(), location: { reload: vi.fn() },
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> })
    };
    class Event { constructor(_type: string, public options: { data: Record<string, unknown> }) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), {
      window: windowMock, navigator: { onLine: false }, MessageEvent: Event,
      fetch: fetchMock,
      console: { error: vi.fn(), warn: vi.fn() }, Error, Array, JSON, Date, Map
    });
    await windowMock.acquireVsCodeApi!().postMessage({ type: "dashboard:action", action: "switch", requestId: "false-offline" });
    expect(fetchMock).toHaveBeenCalledWith("/api/message", expect.objectContaining({ method: "POST" }));
    expect(events).toContainEqual(expect.objectContaining({ type: "dashboard:action-result", requestId: "false-offline", status: "completed" }));
    expect(events).toContainEqual(expect.objectContaining({ type: "dashboard:host-status", stage: "degraded" }));
    expect(events).not.toContainEqual(expect.objectContaining({ type: "dashboard:host-status", stage: "offline" }));
  });
  it("reports offline only after the HTTP reachability check fails", async () => {
    const events: Array<Record<string, unknown>> = [];
    const windowMock = { dispatchEvent: (event: { data: Record<string, unknown> }) => events.push(event.data),
      setTimeout: vi.fn(), clearTimeout: vi.fn(), location: { reload: vi.fn() },
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> }) };
    class Event { constructor(_type: string, public options: { data: Record<string, unknown> }) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), { window: windowMock,
      navigator: { onLine: false }, MessageEvent: Event, fetch: vi.fn().mockRejectedValue(new Error("Network failure")),
      console: { error: vi.fn(), warn: vi.fn() }, Error, Array, JSON, Date, Map });
    await windowMock.acquireVsCodeApi!().postMessage({ type: "dashboard:retry-connection" });
    expect(events).toContainEqual(expect.objectContaining({ type: "dashboard:host-status", stage: "offline" }));
  });
  it("replaces stale sockets on retry, network recovery, and suspension without replaying actions", async () => {
    const events: Array<Record<string, unknown>> = [], sockets: Socket[] = [];
    const listeners = new Map<string, () => void>();
    let now = 1000;
    const navigatorMock = { onLine: true };
    const documentMock = { visibilityState: "visible", addEventListener: (name: string, callback: () => void) => listeners.set(name, callback) };
    class Socket {
      static readonly OPEN = 1;
      readyState = 0;
      listeners = new Map<string, (event?: unknown) => void>();
      send = vi.fn(); close = vi.fn(() => { this.readyState = 3; });
      constructor(public url: string) { sockets.push(this); }
      addEventListener(name: string, callback: (event?: unknown) => void) { this.listeners.set(name, callback); }
      open() { this.readyState = Socket.OPEN; this.listeners.get("open")!(); }
    }
    const windowMock = {
      dispatchEvent: (event: { data: Record<string, unknown> }) => events.push(event.data),
      setTimeout: vi.fn(), clearTimeout: vi.fn(),
      addEventListener: (name: string, callback: () => void) => listeners.set(name, callback),
      location: { protocol: "https:", host: "dashboard.example.com", reload: vi.fn() }, WebSocket: Socket,
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> })
    };
    class Event { constructor(_type: string, public options: { data: Record<string, unknown> }) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), {
      window: windowMock, document: documentMock, navigator: navigatorMock, MessageEvent: Event,
      fetch: vi.fn(async () => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({}) })),
      console: { error: vi.fn(), warn: vi.fn() }, Error, Array, JSON, Date: { now: () => now }, Map
    });
    const post = windowMock.acquireVsCodeApi!().postMessage;
    expect(sockets[0]!.url).toBe("wss://dashboard.example.com/ws?updates=1");
    sockets[0]!.open();
    await post({ type: "dashboard:action", requestId: "unconfirmed", action: "switch" });
    await post({ type: "dashboard:retry-connection" });
    expect(sockets[0]!.close).toHaveBeenCalledOnce();
    expect(events.filter(event => event.requestId === "unconfirmed")).toEqual([expect.objectContaining({ status: "failed", error: expect.stringContaining("outcome is unknown") })]);
    expect(events.filter(event => event.type === "dashboard:host-status").at(-1)).toMatchObject({ stage: "degraded", retrying: false });
    expect(events.filter(event => event.type === "dashboard:notice").some(event => event.level === "warning")).toBe(false);
    sockets[0]!.listeners.get("message")!({ data: JSON.stringify({ type: "dashboard:snapshot", state: { stale: true } }) });
    expect(events).not.toContainEqual(expect.objectContaining({ state: { stale: true } }));
    sockets[1]!.open();
    listeners.get("online")!();
    expect(sockets[1]!.close).not.toHaveBeenCalled();
    documentMock.visibilityState = "hidden"; listeners.get("visibilitychange")!();
    now += 1000; documentMock.visibilityState = "visible"; listeners.get("visibilitychange")!();
    expect(sockets).toHaveLength(2);
    documentMock.visibilityState = "hidden"; listeners.get("visibilitychange")!();
    now += 16000; documentMock.visibilityState = "visible"; listeners.get("visibilitychange")!();
    expect(sockets[1]!.close).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(2);
    await post({ type: "dashboard:action", requestId: "recovered", action: "listCodexCliSessions" });
    expect(sockets[1]!.send).toHaveBeenCalledOnce();
    navigatorMock.onLine = false; listeners.get("offline")!();
    expect(events).not.toContainEqual(expect.objectContaining({ stage: "offline" }));
    documentMock.visibilityState = "visible"; listeners.get("visibilitychange")!();
    expect(sockets).toHaveLength(2);
    navigatorMock.onLine = true; listeners.get("online")!();
    expect(sockets).toHaveLength(2);
  });
  it("aborts a stalled HTTP action and reports its unconfirmed outcome", async () => {
    const events: Array<Record<string, unknown>> = [];
    const timers: Array<() => void> = [];
    const windowMock = {
      dispatchEvent: (event: { data: Record<string, unknown> }) => events.push(event.data),
      setTimeout: (callback: () => void) => { timers.push(callback); return timers.length; },
      clearTimeout: vi.fn(), location: { reload: vi.fn() },
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> })
    };
    class Event { constructor(_type: string, public options: { data: Record<string, unknown> }) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), {
      window: windowMock, MessageEvent: Event, AbortController,
      fetch: vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))))),
      console: { error: vi.fn(), warn: vi.fn() }, Error, Array, JSON, Date, Map
    });
    const pending = windowMock.acquireVsCodeApi!().postMessage({ type: "dashboard:action", requestId: "stalled", action: "switch" });
    timers[0]!();
    await pending;
    expect(events).toContainEqual(expect.objectContaining({ type: "dashboard:action-result", requestId: "stalled", status: "failed", error: expect.stringContaining("outcome is unknown") }));
    expect(windowMock.clearTimeout).toHaveBeenCalledOnce();
  });

  it("bounds the socket queue, expires pending actions, and removes completed timers", async () => {
    const events: Array<Record<string, unknown>> = [];
    const timers = new Map<number, () => void>();
    let nextTimer = 0;
    let socket!: Socket;
    class Socket {
      static readonly OPEN = 1;
      readyState = 0;
      listeners = new Map<string, (event?: unknown) => void>();
      send = vi.fn(); close = vi.fn();
      constructor() { socket = this; }
      addEventListener(type: string, callback: (event?: unknown) => void) { this.listeners.set(type, callback); }
    }
    const windowMock = {
      dispatchEvent: (event: { data: Record<string, unknown> }) => events.push(event.data),
      setTimeout: (callback: () => void) => { timers.set(++nextTimer, callback); return nextTimer; },
      clearTimeout: (id: number) => timers.delete(id),
      location: { protocol: "http:", host: "127.0.0.1:39875", reload: vi.fn() }, WebSocket: Socket,
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> })
    };
    class Event { constructor(_type: string, public options: { data: Record<string, unknown> }) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), {
      window: windowMock, MessageEvent: Event, fetch: vi.fn(), console: { error: vi.fn(), warn: vi.fn() }, Error, Array, JSON, Date, Map
    });
    socket.readyState = Socket.OPEN;
    socket.listeners.get("open")!();
    const post = windowMock.acquireVsCodeApi!().postMessage;
    for (let id = 0; id < 129; id++) await post({ type: "dashboard:action", requestId: `queue-${id}`, action: "refresh" });
    expect(socket.send).toHaveBeenCalledTimes(128);
    expect(events).toContainEqual(expect.objectContaining({ requestId: "queue-128", status: "failed", error: expect.stringContaining("queue is full") }));
    await post({ type: "dashboard:action", requestId: "queue-0", action: "refresh" });
    expect(socket.send).toHaveBeenCalledTimes(128);
    socket.listeners.get("message")!({ data: JSON.stringify({ type: "dashboard:action-result", requestId: "queue-0", status: "completed" }) });
    expect(timers.size).toBe(127);
    for (const callback of [...timers.values()]) callback();
    expect(timers.size).toBe(0);
    expect(events.filter((event) => event.status === "failed" && String(event.error).includes("outcome is unknown"))).toHaveLength(127);
    await post({ type: "dashboard:action", requestId: "recovered", action: "refresh" });
    expect(socket.send).toHaveBeenCalledTimes(129);
  });
  it("uses the live WebSocket for requests and publishes connection state without polling", async () => {
    const events: unknown[] = [];
    const sockets: TestWebSocket[] = [];
    const fetchMock = vi.fn();
    class TestMessageEvent {
      constructor(
        _type: string,
        public readonly init: { data: unknown }
      ) {}

      get data(): unknown {
        return this.init.data;
      }
    }
    class TestWebSocket {
      static readonly OPEN = 1;
      readyState = 0;
      readonly send = vi.fn();
      private readonly listeners = new Map<string, Array<(event: { data?: string }) => void>>();

      constructor(public readonly url: string) {
        sockets.push(this);
      }

      addEventListener(type: string, listener: (event: { data?: string }) => void): void {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
      }

      emit(type: string, event: { data?: string } = {}): void {
        for (const listener of this.listeners.get(type) ?? []) listener(event);
      }

      close(): void {
        this.readyState = 3;
      }
    }
    const windowMock = {
      dispatchEvent: vi.fn((event: { data: unknown }) => events.push(event.data)),
      setInterval: vi.fn(),
      setTimeout: vi.fn(),
      location: { protocol: "http:", host: "127.0.0.1:39875", reload: vi.fn() },
      WebSocket: TestWebSocket,
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> })
    };

    const code = readFileSync("media/webview/browserHost.js", "utf8");
    runInNewContext(code, {
      window: windowMock,
      MessageEvent: TestMessageEvent,
      fetch: fetchMock,
      console: { error: vi.fn() },
      Error,
      Array,
      JSON
    });

    expect(sockets[0]?.url).toBe("ws://127.0.0.1:39875/ws?updates=1");
    sockets[0]!.readyState = TestWebSocket.OPEN;
    sockets[0]!.emit("open");
    expect(events).toContainEqual({ type: "dashboard:connection", transport: "websocket", connected: true });

    const action = { type: "dashboard:action", requestId: "request-live", action: "refreshAll" };
    await windowMock.acquireVsCodeApi?.().postMessage(action);
    expect(sockets[0]!.send).toHaveBeenCalledWith(JSON.stringify(action));
    expect(fetchMock).not.toHaveBeenCalled();

    sockets[0]!.emit("message", { data: JSON.stringify({ type: "dashboard:notice", level: "info", message: "Synced." }) });
    expect(events).toContainEqual({ type: "dashboard:notice", level: "info", message: "Synced." });

    sockets[0]!.emit("error");
    expect(sockets[0]!.readyState).toBe(TestWebSocket.OPEN);

    expect(windowMock.setInterval).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    await windowMock.acquireVsCodeApi?.().postMessage({ type: "dashboard:action", action: "refreshView", requestId: "recover-view" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sockets[0]!.send).toHaveBeenCalledTimes(2);
    sockets[0]!.emit("message", { data: JSON.stringify({ type: "dashboard:action-result", action: "refreshView", requestId: "recover-view", status: "completed" }) });
    expect(events).toContainEqual(expect.objectContaining({ requestId: "recover-view", status: "completed" }));
  });

  it("does not close a browser WebSocket re-entrantly from its error event", () => {
    const source = readFileSync("media/webview/browserHost.js", "utf8");
    expect(source).toContain('socket.addEventListener("error", () => undefined);');
    expect(source).not.toContain('socket.addEventListener("error", () => socket.close());');
  });

  it("reconnects quickly with bounded backoff and resets after a successful connection", () => {
    const source = readFileSync("media/webview/browserHost.js", "utf8");
    expect(source).toContain("let reconnectDelayMs = 500;");
    expect(source).toContain("const maxReconnectDelayMs = 5000;");
    expect(source).toContain("reconnectDelayMs = Math.min(reconnectDelayMs * 2, maxReconnectDelayMs);");
    expect(source).not.toContain("window.setTimeout(connectRealtime, 3000)");
  });

  it("reports bounded socket, first-live, and reconnect timings", async () => {
    const events: Array<Record<string, unknown>> = [], timers: Array<{ callback: () => void; delay: number }> = [];
    class Socket {
      static readonly OPEN = 1; readyState = 0; listeners = new Map<string, (event?: any) => void>();
      addEventListener(type: string, callback: (event?: any) => void): void { this.listeners.set(type, callback); }
      close(): void { this.readyState = 3; }
      send(): void {}
    }
    const sockets: Socket[] = [], Factory = class extends Socket { constructor() { super(); sockets.push(this); } };
    const windowMock = { dispatchEvent: (event: { data: Record<string, unknown> }) => events.push(event.data),
      setTimeout: (callback: () => void, delay: number) => { timers.push({ callback, delay }); return timers.length; }, clearTimeout: vi.fn(),
      location: { protocol: "http:", host: "127.0.0.1:39875" }, WebSocket: Factory,
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> }) };
    class Event { constructor(_type: string, public options: { data: Record<string, unknown> }) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), { window: windowMock, MessageEvent: Event,
      fetch: vi.fn(async () => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({}) })), console, Error, Array, JSON, Date, Map });
    sockets[0]!.readyState = Socket.OPEN; sockets[0]!.listeners.get("open")!();
    sockets[0]!.listeners.get("message")!({ data: JSON.stringify({ type: "dashboard:codex-session-live", state: {} }) });
    expect(events.filter(event => event.type === "dashboard:host-status" && event.stage === "live").at(-1)?.timings).toEqual(expect.objectContaining({ socketMs: expect.any(Number), firstLiveMs: expect.any(Number) }));
    sockets[0]!.listeners.get("close")!({ code: 1006 });
    timers.find(timer => timer.delay === 500)?.callback(); sockets[1]!.readyState = Socket.OPEN; sockets[1]!.listeners.get("open")!();
    expect(events.filter(event => event.type === "dashboard:host-status" && event.stage === "live").at(-1)?.timings).toEqual(expect.objectContaining({ reconnectMs: expect.any(Number) }));
  });

  it("resolves a failed remote action immediately instead of leaving the modal waiting", async () => {
    const events: unknown[] = [];
    const windowMock = {
      dispatchEvent: vi.fn((event: { data: unknown }) => events.push(event.data)),
      setInterval: vi.fn(),
      location: { reload: vi.fn() },
      acquireVsCodeApi: undefined as
        | undefined
        | (() => { postMessage(message: unknown): Promise<void> })
    };
    class TestMessageEvent {
      constructor(
        _type: string,
        public readonly init: { data: unknown }
      ) {}

      get data(): unknown {
        return this.init.data;
      }
    }
    const code = readFileSync("media/webview/browserHost.js", "utf8");
    runInNewContext(code, {
      window: windowMock,
      MessageEvent: TestMessageEvent,
      fetch: vi.fn(async () => ({ status: 502, ok: false })),
      console: { error: vi.fn() },
      Error,
      Array,
      JSON
    });

    await windowMock.acquireVsCodeApi?.().postMessage({
      type: "dashboard:action",
      requestId: "remote-oauth-1",
      action: "prepareOAuthSession"
    });

    expect(events).toContainEqual({
      type: "dashboard:action-result",
      requestId: "remote-oauth-1",
      action: "prepareOAuthSession",
      accountId: undefined,
      status: "failed",
      error: "Dashboard action failed (502)"
    });
    expect(events.filter((event) => event.type === "dashboard:notice")).toEqual([]);
  });

  it("reports an unconfirmed action when the live socket closes and checks host reachability", async () => {
    const events: Array<Record<string, unknown>> = [];
    class TestMessageEvent {
      constructor(_type: string, public readonly init: { data: Record<string, unknown> }) {}
      get data(): Record<string, unknown> { return this.init.data; }
    }
    class TestWebSocket {
      static readonly OPEN = 1;
      readyState = 0;
      private readonly listeners = new Map<string, Array<(event: { code?: number; data?: string }) => void>>();
      readonly send = vi.fn();
      addEventListener(type: string, listener: (event: { code?: number; data?: string }) => void): void {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
      }
      emit(type: string, event: { code?: number; data?: string } = {}): void {
        for (const listener of this.listeners.get(type) ?? []) listener(event);
      }
    }
    const sockets: TestWebSocket[] = [];
    const WebSocketFactory = class extends TestWebSocket {
      constructor(_url: string) { super(); sockets.push(this); }
    };
    const windowMock = {
      dispatchEvent: vi.fn((event: { data: Record<string, unknown> }) => events.push(event.data)),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
      location: { protocol: "http:", host: "127.0.0.1:39875", reload: vi.fn() },
      WebSocket: WebSocketFactory,
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> })
    };
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), {
      window: windowMock,
      MessageEvent: TestMessageEvent,
      fetch: vi.fn(async () => { throw new Error("host down"); }),
      console: { error: vi.fn(), warn: vi.fn() },
      Error, Array, JSON, Date, Map
    });
    sockets[0]!.readyState = TestWebSocket.OPEN;
    sockets[0]!.emit("open");
    await windowMock.acquireVsCodeApi?.().postMessage({ type: "dashboard:action", requestId: "save-1", action: "saveWorkspaceFile" });
    sockets[0]!.emit("close", { code: 1006 });
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: "dashboard:host-status", stage: "unreachable" })));
    expect(events).toContainEqual(expect.objectContaining({
      type: "dashboard:action-result", requestId: "save-1", status: "failed",
      error: expect.stringContaining("outcome is unknown")
    }));
    expect(events).toContainEqual({ type: "dashboard:connection", transport: "websocket", connected: false });
  });

  it("gives an explicit terminal result for a manual connection retry", async () => {
    const events: Array<Record<string, unknown>> = [];
    class TestMessageEvent {
      constructor(_type: string, public readonly init: { data: Record<string, unknown> }) {}
      get data(): Record<string, unknown> { return this.init.data; }
    }
    const windowMock = {
      dispatchEvent: vi.fn((event: { data: Record<string, unknown> }) => events.push(event.data)),
      location: { reload: vi.fn() },
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> })
    };
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), {
      window: windowMock,
      MessageEvent: TestMessageEvent,
      fetch: vi.fn(async () => { throw new Error("host down"); }),
      console: { error: vi.fn(), warn: vi.fn() },
      Error, Array, JSON, Date, Map
    });
    await windowMock.acquireVsCodeApi?.().postMessage({ type: "dashboard:retry-connection" });
    expect(events).toContainEqual(expect.objectContaining({ type: "dashboard:host-status", stage: "unreachable", retrying: false, detail: expect.stringContaining("cause is not confirmed") }));
  });
  it("replays an early connection to the mounted UI and recovers a stalled handshake", async () => {
    const events: Array<Record<string, unknown>> = [];
    const timers: Array<{ callback: () => void; delay: number }> = [];
    const sockets: Socket[] = [];
    class Socket {
      static readonly OPEN = 1;
      readyState = 0;
      listeners = new Map<string, (event?: unknown) => void>();
      close = vi.fn();
      constructor() { sockets.push(this); }
      addEventListener(type: string, callback: (event?: unknown) => void): void { this.listeners.set(type, callback); }
    }
    const windowMock = {
      dispatchEvent: (event: { data: Record<string, unknown> }) => events.push(event.data),
      setTimeout: (callback: () => void, delay: number) => { timers.push({ callback, delay }); return timers.length; },
      clearTimeout: vi.fn(),
      location: { protocol: "http:", host: "127.0.0.1:39875", reload: vi.fn() },
      WebSocket: Socket,
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> })
    };
    class Event { constructor(_type: string, public options: { data: Record<string, unknown> }) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), {
      window: windowMock, MessageEvent: Event, fetch: vi.fn(async () => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({}) })), console, Error, Array, JSON, Date, Map
    });
    timers.find(timer => timer.delay === 10_000)!.callback();
    expect(sockets[0]!.close).toHaveBeenCalledOnce();
    expect(events).toContainEqual(expect.objectContaining({ type: "dashboard:host-status", stage: "reconnecting" }));
    timers.find(timer => timer.delay === 500)!.callback();
    sockets[1]!.readyState = Socket.OPEN;
    sockets[1]!.listeners.get("open")!();
    events.length = 0; // UI mounts after open; ready must replay transport state.
    await windowMock.acquireVsCodeApi!().postMessage({ type: "dashboard:ready" });
    expect(events).toContainEqual({ type: "dashboard:connection", transport: "websocket", connected: true });
    expect(events).toContainEqual(expect.objectContaining({ type: "dashboard:host-status", stage: "live" }));
  });

  it("fails expired HTTP switches once and routes to sign-in without replay", async () => {
    const events: Array<Record<string, unknown>> = [];
    const assign = vi.fn();
    const fetchMock = vi.fn(async () => ({ ok: false, status: 401 }));
    const windowMock = { dispatchEvent: (event: { data: Record<string, unknown> }) => events.push(event.data),
      location: { pathname: "/", assign }, acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> }) };
    class Event { constructor(_type: string, public options: { data: Record<string, unknown> }) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), { window: windowMock, MessageEvent: Event, fetch: fetchMock, console, Error, Array, JSON, Date, Map });
    const post = windowMock.acquireVsCodeApi!().postMessage;
    await post({ type: "dashboard:action", requestId: "expired", action: "switch" });
    await post({ type: "dashboard:action", requestId: "retry", action: "switch" });
    expect(events).toContainEqual(expect.objectContaining({ requestId: "expired", status: "failed", error: expect.stringContaining("was not performed") }));
    expect(events).toContainEqual(expect.objectContaining({ requestId: "retry", status: "failed", error: expect.stringContaining("was not sent") }));
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(assign).toHaveBeenCalledExactlyOnceWith("/login?returnTo=%2F");
  });

  it("redirects an expired initial snapshot while preserving the conversation return path", async () => {
    const assign = vi.fn();
    const windowMock = { dispatchEvent: vi.fn(), location: { pathname: "/workspace/12345678-1234-1234-1234-123456789abc", search: "?device=remote", assign },
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> }) };
    class Event { constructor(_type: string, public options: unknown) {} }
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), { window: windowMock, MessageEvent: Event, fetch: vi.fn(async () => ({ ok: false, status: 401 })), console, Error, Array, JSON, Date, Map });
    await windowMock.acquireVsCodeApi!().postMessage({ type: "dashboard:ready" });
    expect(assign).toHaveBeenCalledExactlyOnceWith("/login?returnTo=%2Fworkspace%2F12345678-1234-1234-1234-123456789abc%3Fdevice%3Dremote");
  });

  it("stops reconnecting and preserves uncertain outcomes when an authenticated socket expires", async () => {
    const events: Array<Record<string, unknown>> = [];
    let socket!: Socket;
    class Socket {
      static readonly OPEN = 1; readyState = 0;
      listeners = new Map<string, (event?: any) => void>();
      send = vi.fn(); close = vi.fn();
      constructor() { socket = this; }
      addEventListener(type: string, callback: (event?: unknown) => void) { this.listeners.set(type, callback); }
    }
    const assign = vi.fn();
    const windowMock = { dispatchEvent: (event: { data: Record<string, unknown> }) => events.push(event.data), setTimeout: vi.fn(), clearTimeout: vi.fn(),
      location: { protocol: "https:", host: "dashboard.example", pathname: "/", assign }, WebSocket: Socket,
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> }) };
    class Event { constructor(_type: string, public options: { data: Record<string, unknown> }) {} get data() { return this.options.data; } }
    const fetchMock = vi.fn();
    runInNewContext(readFileSync("media/webview/browserHost.js", "utf8"), { window: windowMock, MessageEvent: Event, fetch: fetchMock, console, Error, Array, JSON, Date, Map });
    socket.readyState = Socket.OPEN; socket.listeners.get("open")!();
    await windowMock.acquireVsCodeApi!().postMessage({ type: "dashboard:action", requestId: "uncertain", action: "switch" });
    socket.listeners.get("close")!({ code: 4001 });
    expect(events).toContainEqual(expect.objectContaining({ requestId: "uncertain", status: "failed", error: expect.stringContaining("outcome is unknown") }));
    expect(assign).toHaveBeenCalledExactlyOnceWith("/login?returnTo=%2F");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(socket.send).toHaveBeenCalledOnce();
  });

  it("never lets an older HTTP read replace a newer live snapshot", async () => {
    const events: any[] = [], sockets: Socket[] = [];
    const reads: Array<(response: unknown) => void> = [];
    class Socket {
      static readonly OPEN = 1; readyState = 1;
      listeners = new Map<string, (event?: any) => void>(); send = vi.fn(); close = vi.fn();
      constructor() { sockets.push(this); }
      addEventListener(name: string, callback: (event?: any) => void) { this.listeners.set(name, callback); }
    }
    const windowMock = { dispatchEvent: (event: any) => events.push(event.data), WebSocket: Socket,
      setTimeout: vi.fn(), clearTimeout: vi.fn(), location: { protocol: 'http:', host: 'localhost' },
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> }) };
    class Event { constructor(_type: string, public options: any) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync('media/webview/browserHost.js', 'utf8'), { window: windowMock, MessageEvent: Event,
      fetch: vi.fn(() => new Promise(resolve => reads.push(resolve))), console, JSON, Date, Map, Error, Array });
    sockets[0]!.listeners.get('open')!();
    const post = windowMock.acquireVsCodeApi!().postMessage;
    const state = post({ type: 'dashboard:ready' });
    const live = (n: number) => sockets[0]!.listeners.get('message')!({ data: JSON.stringify({ type: 'dashboard:snapshot', state: { revision: n } }) });
    const response = (data: unknown) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => data });
    live(2); reads[0]!(response({ revision: 1 })); await state;
    const action = post({ type: 'dashboard:action', action: 'refreshView', requestId: 'refresh-race' });
    live(3);
    sockets[0]!.listeners.get('message')!({ data: JSON.stringify({ type: 'dashboard:action-result', requestId: 'refresh-race', action: 'refreshView', status: 'completed' }) }); await action;
    expect(events.filter(event => event.type === 'dashboard:snapshot').map(event => event.state.revision)).toEqual([2, 3]);
    expect(events).toContainEqual(expect.objectContaining({ requestId: 'refresh-race', status: 'completed' }));
  });

  it('rejects late HTTP and socket confirmations after the origin changes host PC', async () => {
    const events: any[] = [], sockets: Socket[] = [], reads: Array<(response: unknown) => void> = [];
    class Socket {
      static readonly OPEN = 1; readyState = 1;
      listeners = new Map<string, (event?: any) => void>(); send = vi.fn(); close = vi.fn();
      constructor() { sockets.push(this); }
      addEventListener(name: string, callback: (event?: any) => void) { this.listeners.set(name, callback); }
    }
    const windowMock = { dispatchEvent: (event: any) => events.push(event.data), WebSocket: Socket,
      setTimeout: vi.fn(), clearTimeout: vi.fn(), location: { protocol: 'http:', host: 'localhost' },
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> }) };
    class Event { constructor(_type: string, public options: any) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync('media/webview/browserHost.js', 'utf8'), { window: windowMock, MessageEvent: Event,
      fetch: vi.fn(() => new Promise(resolve => reads.push(resolve))), console: { error: vi.fn() }, JSON, Date, Map, Error, Array });
    const socket = sockets[0]!; socket.listeners.get('open')!();
    const post = windowMock.acquireVsCodeApi!().postMessage;
    const push = (data: unknown) => socket.listeners.get('message')!({ data: JSON.stringify(data) });
    const system = (id: string) => push({ type: 'dashboard:snapshot', state: { connectedPeers: [{ id, local: true }] } });
    system('host-a');
    await post({ type: 'dashboard:action', action: 'switch', requestId: 'old-socket' });
    const http = post({ type: 'dashboard:action', action: 'refreshView', requestId: 'old-http' });
    system('host-b');
    push({ type: 'dashboard:action-result', action: 'switch', requestId: 'old-socket', status: 'completed' });
    socket.listeners.get('message')!({ data: JSON.stringify({ type: 'dashboard:action-result', requestId: 'old-http', action: 'refreshView', status: 'completed', payload: { cliSessions: [{ id: 'old-host-data' }] } }) });
    await http;
    expect(events.filter(event => event.requestId === 'old-socket').map(event => event.status)).toEqual(['failed']);
    expect(events.filter(event => event.requestId === 'old-http').map(event => event.status)).toEqual(['failed']);
    expect(events.find(event => event.requestId === 'old-http').error).toContain('connection closed');
    expect(socket.send).toHaveBeenCalledTimes(2);
  });

  it('bounds and deduplicates HTTP fallback actions without marking a full queue offline', async () => {
    const events: any[] = [], reads: Array<(response: unknown) => void> = [];
    const windowMock = { dispatchEvent: (event: any) => events.push(event.data), setTimeout: vi.fn(), clearTimeout: vi.fn(), location: {},
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> }) };
    class Event { constructor(_type: string, public options: any) {} get data() { return this.options.data; } }
    const fetchMock = vi.fn(() => new Promise(resolve => reads.push(resolve)));
    runInNewContext(readFileSync('media/webview/browserHost.js', 'utf8'), { window: windowMock, MessageEvent: Event, fetch: fetchMock, console, JSON, Date, Map, Error, Array });
    const post = windowMock.acquireVsCodeApi!().postMessage;
    const action = (n: number) => ({ type: 'dashboard:action', action: 'refresh', requestId: `http-${n}` });
    const pending = Array.from({ length: 128 }, (_, n) => post(action(n)));
    await post(action(0)); await post(action(128));
    expect(fetchMock).toHaveBeenCalledTimes(128);
    expect(events.some(event => event.stage === 'unreachable')).toBe(false);
    expect(events).toContainEqual(expect.objectContaining({ requestId: 'http-128', error: expect.stringContaining('was not sent') }));
    reads.forEach((resolve, n) => resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ messages: [{ type: 'dashboard:action-result', requestId: `http-${n}`, status: 'completed' }] }) }));
    await Promise.all(pending);
    const next = post(action(129)); expect(fetchMock).toHaveBeenCalledTimes(129);
    reads[128]!({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ messages: [] }) }); await next;
    expect(events).toContainEqual(expect.objectContaining({ requestId: 'http-129', status: 'failed', error: expect.stringContaining('outcome is unknown') }));
  });

  it('delivers local link results after callers can register their request', async () => {
    const events: any[] = [];
    const windowMock = { dispatchEvent: (event: any) => events.push(event.data), location: {}, setTimeout: vi.fn(),
      open: () => ({ opener: null, location: { replace: vi.fn() }, close: vi.fn() }),
      acquireVsCodeApi: undefined as undefined | (() => { postMessage(message: unknown): Promise<void> }) };
    class Event { constructor(_type: string, public options: any) {} get data() { return this.options.data; } }
    runInNewContext(readFileSync('media/webview/browserHost.js', 'utf8'), { window: windowMock, MessageEvent: Event, fetch: vi.fn(), URL, console, JSON, Date, Map, Error, Array });
    const pending = windowMock.acquireVsCodeApi!().postMessage({ type: 'dashboard:action', requestId: 'link', action: 'openExternalUrl', payload: { url: 'https://example.com' } });
    expect(events.some(event => event.requestId === 'link')).toBe(false);
    await pending;
    expect(events).toContainEqual(expect.objectContaining({ requestId: 'link', status: 'completed' }));
  });

});
