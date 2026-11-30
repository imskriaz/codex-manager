import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
try {
  const started = performance.now();
  first = launch(["--config", configPath]);
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(first.child.exitCode, null, "handoff must wait while the old owner holds the port");
  await new Promise(resolve => placeholder.close(resolve));
  await ready();
  timings.handoffReadyMs = Math.round(performance.now() - started);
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
