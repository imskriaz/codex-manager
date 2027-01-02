import { createECDH, randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const send = vi.hoisted(() => vi.fn());
// Keep the machine name short enough to test the full title on hosted runners.
vi.mock("node:os", async (original) => ({
  ...await original<typeof import("node:os")>(),
  hostname: () => "test-workstation"
}));
vi.mock("web-push", async (original) => {
  const module = await original<typeof import("web-push")>();
  const api = (module as any).default ?? module;
  return { default: { generateVAPIDKeys: api.generateVAPIDKeys.bind(api), sendNotification: send } };
});
import { BrowserPushService, BrowserPushRegistrationConflictError, validateBrowserPushSubscription } from "../src/services/browserPush";
import { WebDashboardServer, fingerprintWebDashboardSession } from '../src/services/webDashboardServer';
import * as vscode from 'vscode';
import { publishDashboardRealtime } from "../src/services/dashboardRealtime";
import * as sqliteState from "../src/storage/sqliteState";

const subscription = (name = "one") => {
  const key = createECDH("prime256v1");
  key.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
    keys: { p256dh: key.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") }
  };
};
let stored: Map<string, string>;
let service: BrowserPushService;
let password: string;
const settle = async () => {
  await (service as unknown as { sends: Promise<void> }).sends;
};
beforeEach(() => {
  stored = new Map();
  password = "shared-password";
  send.mockReset().mockResolvedValue({ statusCode: 201 });
  service = new BrowserPushService(
    {
      get: async (key: string) => stored.get(key),
      store: async (key: string, value: string) => {
        stored.set(key, value);
      }
    } as never,
    async () => password
  );
});
afterEach(() => vi.restoreAllMocks());

describe("persistent browser push", () => {
  it("suppresses pushes while a dashboard, workspace, or VS Code window is being viewed, preserving in-app notices", async () => {
    const secrets = { get: async (key: string) => stored.get(key), store: async (key: string, value: string) => { stored.set(key, value); } };
    const server = new WebDashboardServer({ extensionUri: { fsPath: process.cwd() }, secrets } as never, {} as never);
    const host = server as any;
    const socket = { readyState: 1, bufferedAmount: 0, send: vi.fn(), close: vi.fn() };
    const nativeState = { focused: false };
    Object.defineProperty(vscode.window, 'state', { configurable: true, value: nativeState });
    await host.browserPush.subscribe(subscription(), fingerprintWebDashboardSession('local'), 'https://dashboard.example');
    host.webSocketClients.add(socket);
    vi.spyOn(host, 'refreshCliSessionRealtimeLifecycle').mockImplementation(() => undefined);
    vi.spyOn(host, 'publishLocalPeerState').mockImplementation(() => undefined);
    vi.spyOn(host, 'publishRealtimeState').mockImplementation(() => undefined);
    const notify = async (message: string) => {
      host.broadcastRealtimeNotice({ level: 'error', message });
      await host.browserPush.flush();
    };
    try {
      host.updateWorkspaceViewer(socket, true);
      await notify('Dashboard action failed');
      host.updateWorkspaceViewer(socket, true, 'worker');
      host.notifyCodexRequest({ id: 'approval', threadId: 'thread', kind: 'command', title: 'Approve command', detail: 'Run tests' });
      await host.browserPush.flush();
      expect(send).not.toHaveBeenCalled();
      expect(socket.send.mock.calls.map(call => JSON.parse(call[0]))).toContainEqual(expect.objectContaining({ type: 'dashboard:notice', message: 'Dashboard action failed' }));
      host.updateWorkspaceViewer(socket, false);
      nativeState.focused = true;
      await notify('Native action failed');
      expect(send).not.toHaveBeenCalled();
      nativeState.focused = false;
      await notify('Background action failed');
      expect(send).toHaveBeenCalledOnce();
      send.mockClear();
      host.updateWorkspaceViewer(socket, true);
      expect(await host.browserPush.sendTest()).toEqual({ subscriptions: 1, accepted: 1, failed: 0 });
      expect(send).toHaveBeenCalledOnce();
    } finally {
      delete (vscode.window as any).state;
      host.webSocketClients.clear(); await server.stop(); server.dispose();
    }
  });

  it("does not let stale, disconnected, or restricted viewers suppress administrator pushes", async () => {
    const server = new WebDashboardServer({ extensionUri: { fsPath: process.cwd() } } as never, {} as never);
    const host = server as any, socket = { readyState: 1 };
    try {
      host.workspaceViewerLastSeen.set(socket, { lastSeenAt: Date.now() - 45_001, deviceId: host.deviceId });
      expect(host.isUserViewingNotifications()).toBe(false);
      host.workspaceViewerLastSeen.set(socket, { lastSeenAt: Date.now(), deviceId: host.deviceId });
      socket.readyState = 3;
      expect(host.isUserViewingNotifications()).toBe(false);
      socket.readyState = 1;
      host.browserSocketOfficeUser.set(socket, { role: 'user' });
      expect(host.isUserViewingNotifications()).toBe(false);
      host.browserSocketOfficeUser.set(socket, { role: 'admin' });
      expect(host.isUserViewingNotifications()).toBe(true);
      host.workspaceViewerLastSeen.clear();
      host.peerSessions.set('relay', { deviceId: 'relay', dashboardTargets: [host.deviceId] });
      host.peerLastSeenAt.set('relay', Date.now());
      expect(host.isUserViewingNotifications()).toBe(true);
      host.peerLastSeenAt.set('relay', Date.now() - 120_001);
      expect(host.isUserViewingNotifications()).toBe(false);
    } finally { await server.stop(); server.dispose(); }
  });

  it("rechecks foreground viewing before queued delivery and permits later background delivery", async () => {
    let viewing = false;
    const foregroundService = new BrowserPushService({ get: async (key: string) => stored.get(key), store: async (key: string, value: string) => { stored.set(key, value); } } as never,
      async () => password, async () => true, () => viewing);
    await foregroundService.subscribe(subscription(), 'phone', 'https://dashboard.example', password);
    let finish!: () => void;
    send.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    foregroundService.notify({ level: 'error', message: 'First failure' });
    await vi.waitFor(() => expect(finish).toBeDefined());
    const notice = { level: 'warning' as const, message: 'Approve command?', notificationId: 'queued', actions: ['Approve'] };
    foregroundService.notify(notice);
    viewing = true; finish();
    await foregroundService.flush();
    expect(send).toHaveBeenCalledOnce();
    viewing = false;
    foregroundService.notify(notice);
    await foregroundService.flush();
    expect(send).toHaveBeenCalledTimes(2);
    foregroundService.notify({ ...notice, notificationId: 'seen-at-origin', suppressPush: true });
    await foregroundService.flush();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("gives mirrored and realtime notices the same source for browser deduplication", async () => {
    const server = new WebDashboardServer({ extensionUri: { fsPath: process.cwd() }, secrets: {} } as never, {} as never);
    const socket = { readyState: 1, bufferedAmount: 0, send: vi.fn(), close: vi.fn() };
    const host = server as any;
    host.webSocketClients.add(socket);
    host.browserPush = { notify: vi.fn() };
    try {
      publishDashboardRealtime({ type: "dashboard:notice", level: "error", message: "Action failed" });
      host.broadcastRealtimeNotice({ level: "error", message: "Action failed" });
      expect(socket.send).toHaveBeenCalledTimes(2);
      const notices = socket.send.mock.calls.map(call => JSON.parse(call[0]));
      expect(notices[0]).toEqual(notices[1]);
      expect(notices[0].systemName).toBe(hostname());
    } finally { host.webSocketClients.clear(); await server.stop(); server.dispose(); }
  });

  it('delivers a remote event through the dashboard host to its registered browser exactly once', async () => {
    await service.subscribe(subscription(), 'phone', 'https://dashboard.example', password);
    const server = new WebDashboardServer({ extensionUri: { fsPath: process.cwd() }, secrets: {} } as never, {} as never,
      { verifyRealtimePeerPayload: async () => true, setOnlineDeviceIds: vi.fn() } as never);
    const host = server as any, socket = { readyState: 1, bufferedAmount: 0, send: vi.fn(), close: vi.fn() };
    host.browserPush = service; host.peerSocket = socket;
    const event = { type: 'peer:notice', deviceId: 'remote-pc', eventId: 'remote-failure', sentAt: Date.now(), signature: 'signed', notice: { level: 'error', message: 'Switch failed.', systemName: 'Remote PC' } };
    try {
      await host.acceptPeerNotification(event, socket); await host.acceptPeerNotification(event, socket); await settle();
      expect(send).toHaveBeenCalledTimes(1);
      expect(JSON.parse(send.mock.calls[0]![1])).toMatchObject({ title: 'Remote PC · Codex Manager', body: 'Switch failed.' });
    } finally { await server.stop(); server.dispose(); }
  });
  it('preserves a signed foreground suppression hint through a relay while delivering the dashboard toast', async () => {
    await service.subscribe(subscription(), 'phone', 'https://dashboard.example', password);
    const server = new WebDashboardServer({ extensionUri: { fsPath: process.cwd() }, secrets: {} } as never, {} as never,
      { verifyRealtimePeerPayload: async () => true, setOnlineDeviceIds: vi.fn() } as never);
    const host = server as any, socket = { readyState: 1, bufferedAmount: 0, send: vi.fn(), close: vi.fn() };
    host.browserPush = service; host.peerSocket = socket; host.webSocketClients.add(socket);
    const event = { type: 'peer:notice', deviceId: 'remote-pc', eventId: 'viewed-failure', sentAt: Date.now(), signature: 'signed', notice: { level: 'error', message: 'Switch failed.', suppressPush: true } };
    try {
      await host.acceptPeerNotification(event, socket); await settle();
      expect(send).not.toHaveBeenCalled();
      expect(socket.send).toHaveBeenCalledWith(expect.stringContaining('Switch failed.'));
    } finally { host.webSocketClients.clear(); await server.stop(); server.dispose(); }
  });
  it("rebinds a proven browser after login and prunes expired conflicts without taking another device", async () => {
    const first = subscription(); await service.subscribe(first, "old-login", "https://dashboard.example", password);
    await service.subscribe(first, "new-login", "https://dashboard.example", password);
    expect(await service.isSubscribed(first.endpoint, "new-login", "https://dashboard.example")).toBe(true);
    const changed = { ...first, keys: subscription("other").keys };
    await expect(service.subscribe(changed, "other-device", "https://dashboard.example", password)).rejects.toBeInstanceOf(BrowserPushRegistrationConflictError);
    const state = JSON.parse(stored.get("codexManager.browserPush.v1")!); state.subscriptions[0].expiresAt = Date.now() - 1; stored.set("codexManager.browserPush.v1", JSON.stringify(state));
    await service.subscribe(changed, "other-device", "https://dashboard.example", password);
    expect(await service.isSubscribed(first.endpoint, "other-device", "https://dashboard.example")).toBe(true);
  });
  it("reports actual provider acceptance and removes rejected subscriptions from a test send", async () => {
    await service.subscribe(subscription(), "phone", "https://dashboard.example", password);
    await service.subscribe(subscription("expired"), "other", "https://dashboard.example", password);
    send.mockResolvedValueOnce({ statusCode: 201 }).mockRejectedValueOnce({ statusCode: 410 });
    expect(await service.sendTest()).toEqual({ subscriptions: 2, accepted: 1, failed: 1 });
    expect(send).toHaveBeenCalledWith(expect.anything(), expect.stringContaining("Test notification received."), expect.objectContaining({ TTL: 120, timeout: 8000, urgency: "high" }));
    send.mockClear();
    expect(await service.sendTest()).toEqual({ subscriptions: 1, accepted: 1, failed: 0 });
    expect(send).toHaveBeenCalledOnce();
    expect(JSON.parse(send.mock.calls[0][1]).url).toBe("/");
  });
  it("does not claim delivery with no subscribers, a changed password, or a provider failure", async () => {
    expect(await service.sendTest()).toEqual({ subscriptions: 0, accepted: 0, failed: 0 });
    const phone = subscription();
    await service.subscribe(phone, "phone", "https://dashboard.example", password);
    password = "rotated";
    expect(await service.sendTest()).toEqual({ subscriptions: 0, accepted: 0, failed: 0 });
    expect(send).not.toHaveBeenCalled();
    await service.subscribe(phone, "phone", "https://dashboard.example", password);
    send.mockRejectedValueOnce(new Error("Provider timeout"));
    expect(await service.sendTest()).toEqual({ subscriptions: 1, accepted: 0, failed: 1 });
    expect(await service.sendTest()).toEqual({ subscriptions: 1, accepted: 1, failed: 0 });
  });
  it("coalesces repeated test requests and exposes them to reload delivery flushing", async () => {
    await service.subscribe(subscription(), "phone", "https://dashboard.example", password);
    let finish: (() => void) | undefined;
    send.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const first = service.sendTest(); expect(service.sendTest()).toBe(first);
    await vi.waitFor(() => expect(finish).toBeDefined());
    let flushed = false; void service.flush().then(() => { flushed = true; });
    expect(flushed).toBe(false); finish!();
    expect(await first).toEqual({ subscriptions: 1, accepted: 1, failed: 0 });
    await service.flush(); expect(flushed).toBe(true); expect(send).toHaveBeenCalledOnce();
  });
  it("surfaces storage and full-queue failures without leaving test delivery stuck", async () => {
    stored.set("codexManager.browserPush.v1", "corrupt");
    await expect(service.sendTest()).rejects.toThrow();
    stored.clear(); await service.subscribe(subscription(), "phone", "https://dashboard.example", password);
    (service as unknown as { queued: number }).queued = 32;
    await expect(service.sendTest()).rejects.toThrow("busy");
    (service as unknown as { queued: number }).queued = 0;
    expect(await service.sendTest()).toEqual({ subscriptions: 1, accepted: 1, failed: 0 });
  });
  it("checks the registered owner and detects logout or changed-password subscriptions", async () => {
    const item = subscription(); await service.subscribe(item, "owner", "https://dashboard.example", password);
    expect(await service.isSubscribed(item.endpoint, "owner", "https://dashboard.example")).toBe(true);
    expect(await service.isSubscribed(item.endpoint, "other", "https://dashboard.example")).toBe(false);
    password = "changed";
    expect(await service.isSubscribed(item.endpoint, "owner", "https://dashboard.example")).toBe(false);
    await service.revokeOwner("owner");
    expect(await service.isSubscribed(item.endpoint, "owner", "https://dashboard.example")).toBe(false);
  });
  it('keeps local master notifications readable when PostgreSQL is unavailable', async () => {
    const item = subscription('master');
    stored.set('codexManager.browserPush.v1', JSON.stringify({ keys: { publicKey: 'key', privateKey: 'private' }, subscriptions: [{ ...item, owner: 'master', origin: 'local', expiresAt: Date.now() + 60_000 }] }));
    vi.spyOn(sqliteState, 'getSqliteStateStore').mockReturnValue({
      get: (namespace: string, key: string) => namespace === 'migrations' && key === 'office-postgres-v1' ? true : (() => { throw new Error('database unavailable'); })()
    } as never);
    expect(await service.hasSubscriptions()).toBe(true);
  });
  it("sends an error to all subscribed devices in parallel and exposes a completion barrier", async () => {
    await service.subscribe(subscription(), "one", "https://dashboard.example", password);
    await service.subscribe(subscription("two"), "two", "https://dashboard.example", password);
    const finish: Array<() => void> = [];
    send.mockImplementation(() => new Promise<void>(resolve => finish.push(resolve)));
    service.notify({ level: "error", message: "Codex Manager could not reload" });
    let drained = false;
    void service.flush().then(() => { drained = true; });
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(drained).toBe(false);
    finish.forEach(resolve => resolve());
    await service.flush();
    expect(drained).toBe(true);
  });
  it("uses a session title as the browser push title", async () => {
    await service.subscribe(subscription(), "phone", "https://dashboard.example", password);
    service.notify({ level: "error", title: "Fix SMS end to end", message: "Session failed. Open the dashboard to review the turn." });
    await settle();
    const payload = JSON.parse(send.mock.calls[0]![1]);
    expect(payload.title).toBe(`${hostname()} · Fix SMS end to end`);
    expect(payload.body).toContain("Session failed");
  });
  it("does not send administrator notifications to a restricted workspace owner", async () => {
    const privateService = new BrowserPushService({get:async(key:string)=>stored.get(key),store:async(key:string,value:string)=>{stored.set(key,value);}} as never, async () => password, async owner => owner === "master");
    await privateService.subscribe(subscription("master"), "master", "https://dashboard.example", password);
    await privateService.subscribe(subscription("team"), "team", "https://dashboard.example", password);
    privateService.notify({level:"error",message:"Private account quota warning"});
    await privateService.flush();
    expect(send).toHaveBeenCalledTimes(1);
    send.mockClear();
    const testDelivery=await privateService.sendTest();
    expect(testDelivery.subscriptions).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].endpoint).toContain("master");
  });
  it("pushes Codex approval and question requests with review actions", async () => {
    await service.subscribe(subscription(), "phone", "https://dashboard.example", password);
    const server = new WebDashboardServer({ extensionUri: { fsPath: process.cwd() }, secrets: {} } as never, {} as never,
      { verifyRealtimePeerPayload: async () => true, setOnlineDeviceIds: vi.fn() } as never);
    const host = server as any;
    host.browserPush = service;
    host.deviceId = "local-device";
    host.notifyCodexRequest({ id: "approval", threadId: "thread", kind: "command", title: "Approve command", detail: "Run tests" });
    await settle();
    expect(JSON.parse(send.mock.calls[0]![1])).toMatchObject({ notificationId: expect.stringContaining(":approval"), actions: ["Approve", "Decline"] });
    send.mockClear();
    const sessionId = "01a04882-d037-7a42-ad24-9afb61901188";
    host.notifyCodexRequest({ id: "question", threadId: sessionId, deviceId: "worker", kind: "question", title: "Codex has a question", questions: [{ id: "choice", header: "Choice", question: "Private question text", isSecret: true }] });
    await settle();
    expect(JSON.parse(send.mock.calls[0]![1])).toMatchObject({ notificationId: expect.stringContaining(":question"), actions: ["Answer"], url: `/workspace/${sessionId}?device=worker` });
    expect(send.mock.calls[0]![1]).not.toContain("Private question text");
    await server.stop(); server.dispose();
  });
  it('includes public questions and suggested answers while routing complex or secret questions to review', async () => {
    await service.subscribe(subscription(), 'phone', 'https://dashboard.example', password);
    const host = Object.assign(Object.create(WebDashboardServer.prototype), { email: { notify: vi.fn() }, browserPush: service, deviceId: 'local', codexPushActions: new Map(), peerSessions: new Map() });
    const question = { id: 'choice', header: 'Choose', question: 'Which approach?', isSecret: false, options: [{ label: 'Small fix', description: '' }, { label: 'Full fix', description: '' }] };
    for (const scenario of ['short', 'long', 'multiple', 'secret', 'duplicates']) {
      send.mockClear();
      const item = { ...question, ...(scenario === 'long' ? { question: 'Long question '.repeat(30) } : {}), ...(scenario === 'secret' ? { isSecret: true } : {}), ...(scenario === 'duplicates' ? { options: [question.options[0], question.options[0]] } : {}) };
      host.notifyCodexRequest({ id: scenario, threadId: 'session', kind: 'question', title: 'Codex question', questions: scenario === 'multiple' ? [item, { ...item, id: 'second' }] : [item] });
      await settle();
      const payload = JSON.parse(send.mock.calls[0]![1]);
      expect(payload.actions).toEqual(scenario === 'short' ? ['Small fix', 'Full fix'] : ['long', 'duplicates'].includes(scenario) ? ['Reply','Answer'] : ['Answer']);
      if (scenario === 'short') { expect(payload.body).toContain('Which approach?'); expect(payload.body).toContain('Small fix'); }
      if (scenario === 'secret') expect(payload.body).not.toContain('Which approach?');
    }
  });
  it("does not push routine lifecycle or account progress", async () => {
    await service.subscribe(subscription(), "phone", "https://dashboard.example", password);
    service.notify({ level: "info", message: "Auto resume reopened 1 running VS Code Codex session: “Fix SMS end to end”." });
    await settle();
    for (const message of ["Session completed", "Session cancelled", "Reloading Codex Manager", "Switched account", "Quotas refreshed"]) service.notify({ level: "info", message });
    await settle();
    expect(send).not.toHaveBeenCalled();
  });
  it("prefixes a remote system without replacing it with the relay host", async () => {
    await service.subscribe(subscription(), "phone", "https://dashboard.example", password);
    service.notify({ level: "error", title: "Build task", systemName: "Worker Two", message: "Session failed" });
    await settle();
    expect(JSON.parse(send.mock.calls[0]![1]).title).toBe("Worker Two · Build task");
    send.mockClear();
    await service.sendTest();
    expect(JSON.parse(send.mock.calls[0]![1]).title).toBe(`${hostname()} · Codex Manager`);
  });

  it("delivers short push text with its action and destination", async () => {
    await service.subscribe(subscription(), "phone", "https://dashboard.example", password);
    service.notify({
      level: "warning", notificationId: "quota-warning", actions: ["Review"], url: "/workspace",
      message: "Automatic quota recovery paused after 3 attempts. Saved work was kept. Review the conversation before resuming. Running Codex session metadata is missing or incomplete."
    });
    await settle();
    const payload = JSON.parse(send.mock.calls[0]![1]);
    expect(payload.body).toBe("Quota recovery paused (3 tries). Review chat.");
    expect(payload).toMatchObject({ actions: ["Review"], url: "/workspace" });
  });
  it("rejects arbitrary endpoints, private hosts, credentials, and malformed keys", () => {
    const valid = subscription();
    for (const endpoint of [
      "http://fcm.googleapis.com/path",
      "https://127.0.0.1/path",
      "https://fcm.googleapis.com.evil.example/path",
      "https://user:pass@fcm.googleapis.com/path",
      "https://fcm.googleapis.com:8443/path"
    ]) {
      expect(() => validateBrowserPushSubscription({ ...valid, endpoint })).toThrow();
    }
    expect(() => validateBrowserPushSubscription({ ...valid, keys: { ...valid.keys, auth: "bad" } })).toThrow();
    expect(validateBrowserPushSubscription(valid)).toEqual(valid);
  });

  it("persists one VAPID key across concurrent subscriptions and host restarts", async () => {
    const keys = await Promise.all([service.publicKey(), service.publicKey()]);
    expect(keys[0]).toBe(keys[1]);
    await Promise.all([
      service.subscribe(subscription(), "device1", "https://dashboard.example", password),
      service.subscribe(subscription("two"), "device2", "https://dashboard.example", password)
    ]);
    const second = new BrowserPushService(
      {
        get: async (key: string) => stored.get(key),
        store: async (key: string, value: string) => {
          stored.set(key, value);
        }
      } as never,
      async () => password
    );
    expect(await second.publicKey()).toBe(keys[0]);
    service.notify({ level: "warning", message: "Quota is low" });
    await settle();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      expect.objectContaining({ timeout: 8000, TTL: 300 })
    );
  });

  it("merges registrations made by separate host instances", async () => {
    const make = () => new BrowserPushService({
      get: async (key: string) => stored.get(key),
      store: async (key: string, value: string) => { stored.set(key, value); }
    } as never, async () => password);
    const first = make(), second = make();
    await Promise.all([
      first.subscribe(subscription("instance-one"), "one", "https://dashboard.example", password),
      second.subscribe(subscription("instance-two"), "two", "https://dashboard.example", password)
    ]);
    expect(JSON.parse(stored.get("codexManager.browserPush.v1")!).subscriptions).toHaveLength(2);
  });

  it("deduplicates major events, excludes routine notices, and validates single-use actions", async () => {
    await service.subscribe(subscription(), "device", "https://dashboard.example", password);
    service.notify({ level: "info", message: "Quotas refreshed" });
    service.notify({
      level: "warning",
      message: "Switch account?",
      notificationId: "prompt",
      actions: ["Switch", "Cancel"]
    });
    service.notify({
      level: "warning",
      message: "Switch account?",
      notificationId: "prompt",
      actions: ["Switch", "Cancel"]
    });
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(service.takeAction("prompt", "Delete")).toBe(false);
    expect(service.takeAction("prompt", "Switch")).toBe(true);
    expect(service.takeAction("prompt", "Switch")).toBe(false);
    service.dismiss("prompt");
  });

  it("retains event delivery across reconnects and restarts without hiding another system or request", async () => {
    await service.subscribe(subscription(), "phone", "https://dashboard.example", password);
    const notice = { level: "warning" as const, notificationId: "approval-1", systemName: "Worker One", message: "Approve command?", actions: ["Approve"] };
    service.notify(notice);
    await settle();
    const restart = new BrowserPushService({ get: async (key: string) => stored.get(key), store: async (key: string, value: string) => { stored.set(key, value); } } as never, async () => password);
    restart.notify(notice);
    await restart.flush();
    expect(send).toHaveBeenCalledTimes(1);
    restart.notify({ ...notice, systemName: "Worker Two" });
    restart.notify({ ...notice, notificationId: "approval-2" });
    await restart.flush();
    expect(send).toHaveBeenCalledTimes(3);
    expect(new Set(send.mock.calls.map(call => JSON.parse(call[1]).eventId)).size).toBe(3);
  });

  it("retries failed endpoints without repeating delivery to devices that accepted the event", async () => {
    const first = subscription("first"), second = subscription("second");
    await service.subscribe(first, "first", "https://dashboard.example", password);
    await service.subscribe(second, "second", "https://dashboard.example", password);
    send.mockImplementationOnce(async () => undefined).mockRejectedValueOnce(new Error("offline"));
    const notice = { level: "error" as const, notificationId: "failure", message: "Session failed" };
    service.notify(notice);
    await settle();
    service.notify(notice);
    await settle();
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.calls[2][0].endpoint).toBe(second.endpoint);
  });

  it("removes expired endpoints, revokes logout/password changes, and keeps network failures retryable", async () => {
    const first = subscription();
    await service.subscribe(first, "device", "https://dashboard.example", password);
    send.mockRejectedValueOnce({ statusCode: 410 });
    service.notify({ level: "error", message: "Failed once" });
    await settle();
    service.notify({ level: "error", message: "Failed twice" });
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    await service.subscribe(first, "device", "https://dashboard.example", password);
    password = "rotated";
    service.notify({ level: "error", message: "Password changed" });
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    await service.subscribe(first, "device", "https://dashboard.example", password);
    await service.revokeOwner("device");
    service.notify({ level: "error", message: "Logged out" });
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    await service.subscribe(first, "device", "https://dashboard.example", password);
    send.mockRejectedValueOnce(new Error("offline"));
    service.notify({ level: "error", message: "Offline" });
    await settle();
    service.notify({ level: "info", message: "Switched to the next account" });
    await settle();
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("renews the same device after login expiry and reports storage and capacity failures", async () => {
    const first = subscription();
    await service.subscribe(first, "login1", "https://dashboard.example", password);
    await service.subscribe(first, "login2", "https://dashboard.example", password);
    await service.revokeOwner("login1");
    service.notify({ level: "warning", message: "Still subscribed" });
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    const raw = JSON.parse(stored.get("codexManager.browserPush.v1")!);
    raw.subscriptions = Array.from({ length: 64 }, (_, index) => ({
      ...first,
      endpoint: `${first.endpoint}/${index}`,
      owner: "device",
      origin: "https://dashboard.example",
      expiresAt: Date.now() + 10000
    }));
    stored.set("codexManager.browserPush.v1", JSON.stringify(raw));
    await expect(service.subscribe(subscription("full"), "device", "https://dashboard.example")).rejects.toThrow(
      "devices"
    );
    stored.set("codexManager.browserPush.v1", "partial");
    await expect(service.publicKey()).rejects.toThrow();
  });
  it('tracks background subscriptions and preserves safe related notification targets', async () => {
    expect(await service.hasSubscriptions()).toBe(false);
    const target = subscription('target'); await service.subscribe(target, 'owner', 'https://dashboard.example');
    expect(await service.hasSubscriptions()).toBe(true);
    service.notify({ level: 'warning', message: 'Task needs review', url: '/tasks?device=worker' }); await settle();
    expect(JSON.parse(send.mock.calls[0]![1]).url).toBe('/tasks?device=worker');
    await service.unsubscribe(target.endpoint, 'owner', 'https://dashboard.example'); expect(await service.hasSubscriptions()).toBe(false);
  });

});

it('delivers subscriber notices only to that subscriber, independently of an administrator viewing the dashboard',async()=>{
 const secrets={get:async(key:string)=>stored.get(key),store:async(key:string,value:string)=>{stored.set(key,value);}};
 service=new BrowserPushService(secrets,async()=>password,async(owner,notice)=>notice?.workspaceOwner===owner,()=>true);
 const alex=subscription('alex'),sam=subscription('sam');await service.subscribe(alex,'alex','https://dashboard.example');await service.subscribe(sam,'sam','https://dashboard.example');
 service.notify({workspaceOwner:'alex',level:'info',title:'Response ready',message:'Your response is ready.',notificationId:'alex-turn',url:'/workspace/11111111-1111-4111-8111-111111111111'});await settle();expect(send).toHaveBeenCalledTimes(1);expect(send.mock.calls[0]?.[0].endpoint).toBe(alex.endpoint);expect(JSON.parse(send.mock.calls[0]?.[1])).not.toHaveProperty('workspaceOwner');
});

it('drops a registration bound to other push keys but keeps one the service refuses for another reason', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  let sent = 0;
  const deliver = async () => { service.notify({ level: 'error', message: `Failed ${++sent}` } as never); await settle(); };
  await service.subscribe(subscription('kept'), 'session', 'https://dashboard.example');
  send.mockRejectedValue({ statusCode: 403, body: 'quota policy' });
  await deliver(); await deliver();
  expect(send).toHaveBeenCalledTimes(2);
  expect(warn.mock.calls.flat().join(' ')).toContain('fcm.googleapis.com');
  expect(warn.mock.calls.flat().join(' ')).not.toContain('/fcm/send/');
  send.mockRejectedValue({ statusCode: 403, body: 'the VAPID credentials in the authorization header do not correspond to the credentials used to create the subscriptions.' });
  await deliver();
  send.mockClear();
  await deliver();
  expect(send).not.toHaveBeenCalled();
});
