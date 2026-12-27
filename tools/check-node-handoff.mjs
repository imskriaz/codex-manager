import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, cp, writeFile } from "node:fs/promises";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { createRequire } from "node:module";
import { randomBytes, randomUUID } from "node:crypto";

// Disposable storage and port: never stop the user's running dashboard.
for (const key of Object.keys(process.env)) if (key.startsWith("CODEX_MANAGER_")) delete process.env[key];
const root = await mkdtemp(path.join(os.tmpdir(), "manager-node-handoff-"));
const project = path.resolve(import.meta.dirname, "..");
process.env.CODEX_MANAGER_STORAGE_ROOT = root;
process.env.CODEX_MANAGER_ADMIN_USERNAME = 'manager-test';
process.env.CODEX_HOME = root;
process.env.NODE_PATH = path.join(project, "tools", "node-vscode-shim");
const require = createRequire(import.meta.url);
require("node:module").Module._initPaths();
const { SqliteStateStore, configureSqliteStateStore, writeSqliteStateFile, readSqliteStateFile } = require("../out/storage/sqliteState.js");
const { DashboardAuth, DASHBOARD_PASSPHRASE_KEY } = require("../out/services/dashboardAuth.js");
const { configureCrossWindowOperationCoordinator } = require("../out/utils/crossWindowOperations.js");
const store = await SqliteStateStore.open(path.join(root, "manager.sqlite"));
configureSqliteStateStore(store);
await configureCrossWindowOperationCoordinator(root);
const password = randomBytes(24).toString("hex");
const legacyToken = randomBytes(32).toString("hex");
const { createHash } = require("node:crypto");
const secrets = new Map([
  [DASHBOARD_PASSPHRASE_KEY, password],
  ["codexManager.webDashboard.sessions.v1", JSON.stringify([{ fingerprint: createHash("sha256").update(legacyToken).digest("hex"), expiresAt: Date.now() + 60_000 }])]
]);
const deviceId = randomUUID();
secrets.set("codexManager.encryptedSync.deviceId", deviceId);
const { createSqliteSecretStorage } = require("../out/storage/sqliteSecrets.js");
const vscode = require("vscode");
vscode.env.appHost = "desktop";
const subscriptions = [];
const sharedSecrets = await createSqliteSecretStorage(store, { keys: async () => [...secrets.keys()], get: async key => secrets.get(key) }, subscriptions);
vscode.env.appHost = "node";
const auth = new DashboardAuth(sharedSecrets, {});
await auth.refresh();
store.set("global", "codexManager.webDashboard.deviceId", deviceId);
writeSqliteStateFile(path.join(root, "logging-settings.json"), JSON.stringify({ enabled: true, retentionDays: 3, level: "info" }));
const placeholder = net.createServer(socket => socket.destroy());
await new Promise(resolve => placeholder.listen(0, "127.0.0.1", resolve));
const port = placeholder.address().port;
const origin = `http://127.0.0.1:${port}`;
const pidPath = path.join(root, "always-online-relay.pid");
const configPath = path.join(root, "always-online-relay.json");
const adminToken = randomBytes(32).toString("hex");
writeSqliteStateFile(configPath, JSON.stringify({ mode: "node", port, pidPath, adminToken, workspaceStoragePath: root }));
const settingsNamespace = `settings:${createHash("sha256").update(root).digest("hex")}`;
store.set(settingsNamespace, "webDashboardEnabled", true);
store.set(settingsNamespace, "cloudflaredDomain", "https://dashboard.example");
const children = new Set();
function launch(args, script = 'start-node.cjs') {
  const child = spawn(process.execPath, [path.join(project, "tools", script), ...args], {
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: process.env
  });
  children.add(child);
  let output = "";
  child.stdout.on("data", chunk => { output += chunk; });
  child.stderr.on("data", chunk => { output += chunk; });
  const done = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", code => { children.delete(child); resolve({ code, output }); });
  });
  return { child, done, get output() { return output; } };
}
async function ready() {
  const deadline = Date.now() + 35_000;
  let lastStatus;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${origin}/login`, { redirect: "manual", signal: AbortSignal.timeout(1_000), headers: { host: "dashboard.example", "x-forwarded-proto": "https" } });
      lastStatus = response.status;
      await response.body?.cancel();
      if (lastStatus === 200) return;
    }
    catch { /* Port handoff is expected until the owner releases it. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Standalone did not become ready. Last HTTP status: ${lastStatus ?? "none"}.`);
}
const remote = (url, options = {}) => fetch(`${origin}${url}`, {
  ...options, redirect: "manual", signal: AbortSignal.timeout(5_000),
  headers: { host: "dashboard.example", "x-forwarded-proto": "https", ...options.headers }
});
async function stop() {
  await fetch(`${origin}/shutdown`, { method: "POST", headers: { "X-Codex-Admin": adminToken }, signal: AbortSignal.timeout(2_000) });
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    try { readSqliteStateFile(pidPath); }
    catch (error) { if (error.code === "ENOENT") return; throw error; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error("Standalone did not release its SQLite PID.");
}
const timings = {};
let first;
async function checkChromeSidebar() {
  const { chromium } = await import('playwright');
  const { execFileSync } = await import('node:child_process');
  const http = await import('node:http');
  const https = await import('node:https');
  const key = path.join(root, 'sidebar-test.key');
  const cert = path.join(root, 'sidebar-test.pem');
  execFileSync(process.env.OPENSSL_COMMAND || (process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl'),
    ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', key, '-out', cert, '-days', '1', '-nodes', '-subj', '/CN=localhost',
     '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore' });
  let workspaceOffline = false;
  const proxy = https.createServer({ key: await readFile(key), cert: await readFile(cert) }, (request, response) => {
    if (workspaceOffline && request.url === '/workspace') {
      response.writeHead(503, { 'Cache-Control': 'no-store' }).end('Server offline');
      return;
    }
    const headers = { ...request.headers, host: 'dashboard.example', 'x-forwarded-proto': 'https' };
    if (headers.origin === testOrigin) headers.origin = 'https://dashboard.example';
    const upstream = http.request(origin + request.url, { method: request.method, headers }, reply => {
      response.writeHead(reply.statusCode, reply.headers);
      reply.pipe(response);
    });
    upstream.on('error', () => response.writeHead(502).end());
    request.pipe(upstream);
  });
  const sockets = new Set();
  const upgrades = [];
  proxy.on('upgrade', (request, socket, head) => {
    const headers = { ...request.headers, host: 'dashboard.example', 'x-forwarded-proto': 'https' };
    if (headers.origin === testOrigin) headers.origin = 'https://dashboard.example';
    const upgrade = { origin: headers.origin, cookie: Boolean(headers.cookie) };
    upgrades.push(upgrade);
    const upstream = http.request(origin + request.url, { headers });
    sockets.add(socket);
    socket.on('error', () => upstream.destroy());
    socket.on('close', () => sockets.delete(socket));
    upstream.on('error', error => { upgrade.error = error.code; socket.destroy(); });
    upstream.on('response', response => { upgrade.status = response.statusCode; response.resume(); socket.destroy(); });
    upstream.on('upgrade', (response, peer, pending) => {
      upgrade.status = 101;
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(response.headers).map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n`);
      if (pending.length) socket.write(pending);
      if (head.length) peer.write(head);
      socket.on('close', () => peer.destroy());
      peer.on('error', () => socket.destroy());
      socket.pipe(peer).pipe(socket);
    });
    upstream.end();
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const testOrigin = 'https://127.0.0.1:' + proxy.address().port;
  const extension = path.join(root, 'chrome-extension');
  await cp(path.join(project, 'chrome-extension'), extension, { recursive: true });
  const manifestPath = path.join(extension, 'manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  // Grant access to the disposable host without a native permission dialog.
  manifest.host_permissions.push('https://127.0.0.1/*');
  manifest.externally_connectable.matches.push('https://127.0.0.1/*');
  await writeFile(manifestPath, JSON.stringify(manifest));
  let context;
  try {
    context = await chromium.launchPersistentContext(path.join(root, 'chrome-profile'), {
      channel: 'chromium', headless: true, ignoreHTTPSErrors: true, viewport: { width: 390, height: 780 },
      args: ['--ignore-certificate-errors', `--disable-extensions-except=${extension}`, `--load-extension=${extension}`]
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const extensionOrigin = 'chrome-extension://' + new URL(worker.url()).hostname;
    const behavior = await worker.evaluate(() => chrome.sidePanel.getPanelBehavior());
    assert.equal(behavior.openPanelOnActionClick, true);
    await worker.evaluate(address => chrome.storage.local.set({ dashboardOrigin: address }), testOrigin);
    const sidebar = await context.newPage();
    const workspaceTraffic = [];
    sidebar.on('response', response => {
      if (response.url().startsWith(testOrigin + '/workspace')) workspaceTraffic.push({ status: response.status() });
    });
    sidebar.on('requestfailed', request => {
      if (request.url().startsWith(testOrigin + '/workspace')) workspaceTraffic.push({ error: request.failure()?.errorText });
    });
    sidebar.on('console', message => {
      if (message.type() === 'error' && /frame|security/i.test(message.text())) workspaceTraffic.push({ console: message.text() });
    });
    await sidebar.route('https://api.github.com/repos/**', route => route.fulfill({ json: {
      tag_name: 'v1.0.10', assets: [{ name: 'codex-manager-chrome-1.0.10.zip', browser_download_url: 'https://github.com/imskriaz/codex-manager-chrome-extension/releases/download/v1.0.10/codex-manager-chrome-1.0.10.zip' }]
    } }));
    await sidebar.goto(extensionOrigin + '/sidepanel.html');
    const workspace = sidebar.frameLocator('#workspace');
    await workspace.getByLabel('Email').waitFor();
    assert.equal(await sidebar.getByRole('heading', { name: 'Connection settings' }).isVisible(), false);
    await sidebar.getByRole('button', { name: 'Sidebar settings' }).click();
    await sidebar.getByRole('link', { name: /Download update/ }).waitFor();
    assert.equal(await sidebar.getByRole('status').filter({hasText: 'Version 1.0.10 available.'}).count(), 1);
    await sidebar.getByRole('button', { name: 'Back to Workspace' }).click();
    const frameSnapshot = sidebar.waitForEvent('websocket', socket => socket.url().startsWith(testOrigin.replace('https:', 'wss:') + '/ws?'));
    await workspace.getByLabel('Email').fill('manager-test');
    await workspace.getByLabel('Password').fill(password);
    await workspace.locator('button[type="submit"]').click();
    try {
      await (await frameSnapshot).waitForEvent('framereceived', { predicate: event => JSON.parse(event.payload).type === 'dashboard:snapshot', timeout: 15_000 });
    } catch (error) {
      console.error('Sidebar socket handshakes', upgrades);
      throw error;
    }
    console.log('Chrome sidebar received the authenticated WebSocket snapshot.');
    await workspace.locator('#dashboard-main').waitFor({ state: 'attached', timeout: 15_000 });
    const frame = sidebar.frames().find(frame => frame.url().startsWith(testOrigin + '/workspace'));
    assert.ok(frame);
    const toolbar = workspace.locator('.cli-content-toolbar');
    const workspaceMenu = toolbar.getByRole('button', { name: 'Sidebar settings', exact: true });
    const workspaceToggle = toolbar.getByRole('button', { name: 'Show sessions sidebar' });
    await workspaceMenu.waitFor();
    await sidebar.locator('.sidebar-toolbar').waitFor({ state: 'hidden' });
    const [menuBox, toggleBox, frameBox] = await Promise.all([
      workspaceMenu.boundingBox(), workspaceToggle.boundingBox(), sidebar.locator('#workspace').boundingBox()
    ]);
    assert.ok(menuBox && toggleBox && frameBox);
    assert.ok(Math.abs(menuBox.y + menuBox.height / 2 - toggleBox.y - toggleBox.height / 2) <= 1);
    assert.ok(menuBox.x > frameBox.x + frameBox.width / 2);
    assert.equal(frameBox.y, 0, 'the extension adds no row above the Workspace toolbar');
    await workspaceMenu.click();
    await sidebar.getByRole('heading', { name: 'Connection settings' }).waitFor();
    await sidebar.getByRole('button', { name: 'Back to Workspace' }).click();
    await workspace.getByRole('button', { name: 'Show sessions sidebar' }).click();
    await workspace.locator('.cli-settings-shortcut').click();
    await workspace.getByRole('button', { name: 'Sidebar connection settings' }).click();
    await sidebar.getByRole('heading', { name: 'Connection settings' }).waitFor();
    assert.equal(await frame.evaluate(() => fetch('/api/state', { cache: 'no-store' }).then(result => result.status)), 200);
    assert.equal((await context.cookies(testOrigin)).find(cookie => cookie.name === 'codex_dashboard_session')?.sameSite, 'Strict');
    workspaceOffline = true;
    await sidebar.getByRole('button', { name: 'Reload Workspace' }).click();
    await sidebar.getByRole('button', { name: 'Retry', exact: true }).waitFor({ timeout: 15_000 });
    assert.equal(await sidebar.locator('#status').textContent(), 'Workspace unavailable.');
    workspaceOffline = false;
    await sidebar.getByRole('button', { name: 'Retry', exact: true }).click();
    try {
      await sidebar.getByRole('heading', { name: 'Connection settings' }).waitFor({ state: 'hidden', timeout: 15_000 });
    } catch (error) {
      console.error('Retry failed:', await sidebar.locator('#status').textContent(), sidebar.frames().map(item => item.url()), workspaceTraffic,
        await sidebar.locator('#workspace').evaluate(node => ({ src: node.src, hidden: node.hidden, width: node.offsetWidth })));
      throw error;
    }
    const tab = await context.newPage();
    await tab.goto(testOrigin + '/workspace');
    await tab.getByRole('button', { name: 'Show sessions sidebar' }).click();
    await tab.getByRole('button', { name: 'Account menu' }).click();
    await tab.getByRole('menuitem', { name: 'Open account center' }).click();
    try {
      await workspace.locator('#settingsOpenButton').waitFor({ timeout: 10_000 });
    } catch (error) {
      console.error('Sidebar account center', await worker.evaluate(async () => ({
        native: (await chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] })).length,
        intents: Object.keys(await chrome.storage.session.get(null))
      })), sidebar.frames().map(frame => frame.url()), context.pages().map(page => page.url()));
      throw error;
    }
    assert.equal((await worker.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] }))).length, 1);
    assert.equal(new URL(tab.url()).pathname, '/workspace');
    assert.equal(await workspace.locator('.account-count-badges').count(), 0);
    await sidebar.locator('.sidebar-toolbar').waitFor({ state: 'hidden' });
    if (await tab.getByRole('button', { name: 'Show sessions sidebar' }).isVisible()) {
      await tab.getByRole('button', { name: 'Show sessions sidebar' }).click();
    }
    await tab.locator('.cli-settings-shortcut').click();
    const notificationSettings = tab.locator('.browser-notification-settings');
    assert.equal(await notificationSettings.getByRole('link', { name: 'Download Chrome extension' }).getAttribute('href'), '/downloads/codex-manager-chrome.zip');
    const zip = await context.request.get(testOrigin + '/downloads/codex-manager-chrome.zip');
    assert.equal(zip.status(), 200);
    assert.ok(zip.headers()['content-disposition'].startsWith('attachment'));
    assert.deepEqual(await zip.body(), await readFile(path.join(project, 'dist', 'codex-manager-chrome.zip')));
    console.log('Chrome sidebar placement, sign-in, WebSocket, account center, retry, and download passed.');
  } finally {
    for (const socket of sockets) socket.destroy();
    await context?.close();
    proxy.closeAllConnections();
    await new Promise(resolve => proxy.close(resolve));
  }
}
try {
  const started = performance.now();
  first = launch(["--config", configPath]);
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(first.child.exitCode, null, "handoff must wait while the old owner holds the port");
  await new Promise(resolve => placeholder.close(resolve));
  await ready();
  timings.handoffReadyMs = Math.round(performance.now() - started);
  if (process.argv.includes('--chrome-sidebar')) {
    await checkChromeSidebar();
  } else {
  let workerPid = readSqliteStateFile(pidPath);
  assert.notEqual(workerPid, String(first.child.pid), 'The supervisor keeps the port-owning worker in a separate process');
  process.kill(Number(workerPid), 0);
  let response = await remote("/api/state", { headers: { cookie: `codex_dashboard_session=${legacyToken}` } });
  assert.equal(response.status, 200, "existing browser login must survive VS Code -> Node");
  assert.equal((await response.json()).connectedPeers.find(peer => peer.local).id, deviceId, "Node must retain the VS Code device identity");
  response = await remote("/login");
  assert.ok((await response.text()).includes('type="password"'), "standalone must show the password form");
  response = await remote("/login", { method: "POST", body: "password=wrong", headers: { "content-type": "application/x-www-form-urlencoded" } });
  assert.equal(response.status, 401);
  const loginStarted = performance.now();
  response = await remote("/login", { method: "POST", body: new URLSearchParams({ username: 'manager-test', password }), headers: { "content-type": "application/x-www-form-urlencoded" } });
  timings.loginMs = Math.round(performance.now() - loginStarted);
  assert.equal(response.status, 303);
  const cookie = response.headers.get("set-cookie").split(";")[0];
  assert.equal((await remote("/api/state", { headers: { cookie } })).status, 200);
  process.kill(Number(workerPid), 'SIGKILL');
  const recoveryDeadline = Date.now() + 35_000;
  while (readSqliteStateFile(pidPath) === workerPid) {
    assert.ok(Date.now() < recoveryDeadline, 'Standalone must recover a killed worker without VS Code');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  workerPid = readSqliteStateFile(pidPath);
  await ready();
  assert.equal((await remote('/api/state', { headers: { cookie } })).status, 200, 'Browser login survives automatic crash recovery');
  const competing = await launch(["--data-dir", root, "--port", String(port)]).done;
  assert.equal(competing.code, 1, "a competing host must fail");
  assert.match(competing.output, /already owned by another host/);
  assert.equal(readSqliteStateFile(pidPath), workerPid, "competing launch must not remove the owner's PID");
  await stop();
  assert.equal((await first.done).code, 0);
  const background = await launch(["--background", "--config", configPath]).done;
  assert.equal(background.code, 0, background.output);
  assert.match(background.output, /running in background/);
  await ready();
  response = await remote("/api/state", { headers: { cookie } });
  assert.equal(response.status, 200, "login must survive background restart");
  assert.equal((await response.json()).connectedPeers.find(peer => peer.local).id, deviceId);
  const previousPid = readSqliteStateFile(pidPath);
  const restartStarted = performance.now();
  const restarted = await launch(['--restart-only', '--config', configPath], 'update-standalone.cjs').done;
  assert.equal(restarted.code, 0, restarted.output);
  await ready();
  timings.standaloneRestartMs = Math.round(performance.now() - restartStarted);
  assert.notEqual(readSqliteStateFile(pidPath), previousPid, 'Standalone restart starts a new host without VS Code');
  response = await remote('/api/state', {headers:{cookie}});
  assert.equal(response.status, 200, 'The authenticated browser reconnects after standalone restart');
  assert.equal((await response.json()).connectedPeers.find(peer => peer.local).id, deviceId);
  const logout = await remote("/logout", { method: "POST", headers: { cookie, origin: "https://dashboard.example" } });
  assert.equal(logout.status, 303);
  await auth.refresh();
  assert.ok(!JSON.parse(await auth.readSessions()).some(session => session.fingerprint === createHash("sha256").update(cookie.split("=")[1]).digest("hex")), "VS Code must see Node logout");
  assert.equal((await remote("/api/state", { headers: { cookie } })).status, 401);
  await stop();
  store.set(settingsNamespace, "webDashboardEnabled", false);
  const disabled = await launch(["--background", "--config", configPath]).done;
  assert.equal(disabled.code, 1, disabled.output);
  assert.match(disabled.output, /Enable Web Dashboard/, "Disabled dashboards report startup failure instead of readiness");
  assert.doesNotMatch(disabled.output, /running in background/);
  const logs = await SqliteStateStore.open(path.join(root, "manager_logs.sqlite"));
  try {
    const records = logs.keys("logs").map(key => logs.get("logs", key)).filter(record => record.scope === "node-host");
    const messages = records.map(record => record.message);
    for (const message of ["Standalone startup started", "Standalone ready", "Standalone startup failed", "Standalone shutdown started"])
      assert.ok(messages.includes(message), `Shared system log must retain: ${message}`);
    assert.ok(records.some(record => record.message === 'Authenticated standalone shutdown requested' && record.details?.reason === 'standalone-restart'), 'System log identifies a standalone restart request');
  } finally { logs.close(); }
  console.log(JSON.stringify({ passed: true, checks: ["handoff", "same-device-id", "same-password", "existing-cookie", "fresh-login", "wrong-password", "exclusive-port-owner", "sqlite-pid", "hidden-background", "restart-cookie", "independent-standalone-restart", "shutdown-reason", "shared-logout", "shared-diagnostics", "disabled-startup-error"], timings }));
  }
} catch (error) {
  console.error(first?.output ?? 'Worker output unavailable.');
  console.error(await readFile(path.join(root, 'always-online-relay-startup.log'), 'utf8').catch(() => 'Startup log unavailable.'));
  throw error;
} finally {
  if (placeholder.listening) await new Promise(resolve => placeholder.close(resolve));
  try { await stop(); } catch { /* The host may already be stopped or not yet started. */ }
  for (const child of children) child.kill();
  await Promise.allSettled([...children].map(child => new Promise(resolve => child.once("exit", resolve))));
  configureSqliteStateStore(undefined);
  for (const subscription of subscriptions) subscription.dispose();
  store.close();
  assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
  // Windows can retain a detached host's working directory briefly after shutdown.
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
