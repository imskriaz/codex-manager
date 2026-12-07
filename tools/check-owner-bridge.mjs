import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as os from 'node:os';

// Real official app-server, isolated history, and a local inference fixture: no account or model calls.
const cli = process.argv[2];
assert.ok(cli, 'Pass the installed official Codex executable.');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'owner-bridge-real-'));
process.env.CODEX_HOME = root; process.env.CODEX_MANAGER_STORAGE_ROOT = root;
process.env.NODE_PATH = path.resolve('tools/node-vscode-shim');
const require = createRequire(import.meta.url); require('node:module').Module._initPaths();
const { ownerBridgeDirectory } = require('../out/services/codexOwnerBridge.js');
const { readNativeCodexSessionRunning, getNativeCodexSessionTurnId, startNativeCodexSessionTurn, steerNativeCodexSessionTurn, cancelNativeCodexSessionTurn, disposeNativeCodexSessionStatus } = require('../out/services/codexNativeSessionStatus.js');
const { SqliteStateStore, configureSqliteStateStore } = require('../out/storage/sqliteState.js');
const { coordinateCodexSessions } = require('../out/services/sessionCoordination.js');
const { resumeCodexSessionWork } = require('../out/services/codexSessionRecovery.js');
const { readDesktopRecoveryTurn } = require('../out/services/codexSessionResume.js');
const { reconcileDesktopRecoveryDispatch } = require('../out/services/codexDesktopRecovery.js');
const vscode = require('vscode');
await vscode.workspace.getConfiguration('codexManager').update('codexModuleEnabled', true);
await vscode.workspace.getConfiguration('codexManager').update('cliIntegrationEnabled', true);
vscode.workspace.workspaceFolders = [{ uri: vscode.Uri.file(root), name: 'Owner fixture', index: 0 }];
const store = await SqliteStateStore.open(path.join(root, 'manager.sqlite')); configureSqliteStateStore(store);
const browserTest = process.argv.includes('--browser');
let host, browser;
const admin = randomUUID();
let origin;
async function steerFromBrowser(threadId, turnId) {
  for (const [key, value] of Object.entries({ webDashboardEnabled: true, cliIntegrationEnabled: true, codexModuleEnabled: true, autoResumeEnabled: false, autoSwitchEnabled: false, autoResetEnabled: false }))
    store.set('settings-overrides:global', key, value);
  const listener = createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  origin = `http://127.0.0.1:${port}`;
  host = spawn(process.execPath, [path.resolve('tools/start-node.cjs')], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    env: { ...process.env, CODEX_MANAGER_PORT: String(port), CODEX_MANAGER_ADMIN_TOKEN: admin, CODEX_MANAGER_HANDOFF: '', CODEX_MANAGER_WORKSPACE_STORAGE: root }
  });
  host.stderr.on('data', data => { stderr += data.toString(); });
  await waitFor(async () => {
    try { return (await fetch(origin + '/api/state', { signal: AbortSignal.timeout(500) })).ok; } catch { return false; }
  }, 'The isolated browser dashboard did not start');
  const { chromium } = await import('playwright');
  browser = await chromium.launch({ channel: process.platform === 'win32' ? 'msedge' : undefined });
  const page = await browser.newPage();
  await page.addInitScript(() => {
    window.ownerTestResults = [];
    window.addEventListener('message', ({ data }) => {
      if (data?.type === 'dashboard:action-result' && data.action === 'steerCodexCliSessionTurn') window.ownerTestResults.push(data);
    });
  });
  await page.goto(`${origin}/workspace/${threadId}`);
  const composer = page.locator('.cli-composer textarea');
  await page.waitForFunction(() => document.querySelector('[aria-label="Stop"]'));
  await composer.fill('Keep the same task context.');
  const send = page.getByRole('button', { name: 'Send follow-up', exact: true });
  await send.click();
  const completed = await page.waitForFunction(() => window.ownerTestResults[0]);
  const result = await completed.jsonValue();
  assert.equal(result.status, 'completed', result.error);
  assert.match(result.payload.notice.message, /Follow-up sent/);
  const stale = await page.evaluate(async ({ threadId, turnId }) => {
    const requestId = crypto.randomUUID();
    window.acquireVsCodeApi().postMessage({ type: 'dashboard:action', action: 'steerCodexCliSessionTurn', requestId,
      payload: { sessionId: threadId, expectedTurnId: turnId + '-stale', text: 'Do not send this stale follow-up.' } });
    return requestId;
  }, { threadId, turnId });
  const rejected = await page.waitForFunction(id => window.ownerTestResults.find(result => result.requestId === id), stale);
  const failure = await rejected.jsonValue();
  assert.equal(failure.status, 'failed');
  assert.match(failure.error, /changed/i);
}
async function waitFor(check, error, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`${error}: ${stderr.slice(-1200)}`);
}
const directory = ownerBridgeDirectory(); await fs.mkdir(directory, { recursive: true });
let inferenceRequests = 0;
const inference = createServer((request, response) => {
  if (!request.url?.endsWith('/responses')) { response.writeHead(404).end(); return; }
  inferenceRequests++;
  response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
  response.write('event: response.created\ndata: {"type":"response.created","response":{"id":"fixture-response","status":"in_progress"}}\n\n');
});
await new Promise(resolve => inference.listen(0, '127.0.0.1', resolve));
const port = inference.address().port;
await fs.writeFile(path.join(root, 'config.toml'), `model="gpt-5.1-codex"\nmodel_provider="fixture"\n[model_providers.fixture]\nname="Local fixture"\nbase_url="http://127.0.0.1:${port}/v1"\nwire_api="responses"\nrequires_openai_auth=false\n`);
let executable = process.execPath;
let args = ['-e', `require(${JSON.stringify(path.resolve('tools/codex-owner-bridge.cjs'))}).run(${JSON.stringify(path.resolve(cli))},['app-server'],${JSON.stringify(directory)})`];
if (process.platform === 'win32') {
  executable = path.join(directory, 'codex-owner.exe');
  const quote = value => `'${value.replaceAll("'", "''")}'`;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -Path ${quote(path.resolve('tools/codex-owner-launcher.cs'))} -OutputAssembly ${quote(executable)} -OutputType ConsoleApplication`], { windowsHide: true, timeout: 15_000 });
  await fs.writeFile(path.join(directory, 'launcher.txt'), [process.execPath, path.resolve('tools/codex-owner-bridge.cjs')].join('\n'));
  await fs.writeFile(path.join(directory, 'owner.json'), JSON.stringify({ cli: path.resolve(cli) }));
  args = ['app-server'];
}
const child = spawn(executable, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, CODEX_INTERNAL_ORIGINATOR_OVERRIDE: 'Codex Desktop', CODEX_MANAGER_DESKTOP_LAUNCH_ID: randomUUID() } });
let sequence = 0, stderr = '';
const pending = new Map();
const rpc = (method, params) => new Promise((resolve, reject) => {
  const id = ++sequence; const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out: ${stderr.slice(-1000)}`)); }, 15_000);
  pending.set(id, { resolve, reject, timer }); child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
});
createInterface({ input: child.stdout }).on('line', line => {
  const value = JSON.parse(line), request = pending.get(value.id);
  if (value.method === 'error') console.log('fixture error', JSON.stringify(value.params));
  if (!request) return; pending.delete(value.id); clearTimeout(request.timer);
  if (value.error) request.reject(new Error(value.error.message)); else request.resolve(value.result);
});
child.stderr.on('data', data => { stderr += data.toString(); });
try {
  await rpc('initialize', { clientInfo: { name: 'codex-manager-test', version: '1' }, capabilities: { experimentalApi: true } });
  child.stdin.write(JSON.stringify({ method: 'initialized', params: {} }) + '\n');
  const { thread: source } = await rpc('thread/start', { cwd: root, approvalPolicy: 'never', sandbox: 'read-only' });
  const { thread: destination } = await rpc('thread/start', { cwd: root, approvalPolicy: 'never', sandbox: 'read-only' });
  let initialDestinationTurn;
  await startNativeCodexSessionTurn(root, destination.id, { threadId: destination.id, input: [{ type: 'text', text: 'Create isolated destination history.' }] }, undefined, id => { initialDestinationTurn = id; });
  await cancelNativeCodexSessionTurn(root, destination.id, initialDestinationTurn);
  const previousInferenceRequests = inferenceRequests;
  assert.equal(await readNativeCodexSessionRunning(root, source.id, undefined, true), false);
  let sourceTurn;
  const prompt = 'Wait for a handover.';
  const dispatchedAt = Date.now();
  assert.equal(await startNativeCodexSessionTurn(root, source.id, { threadId: source.id, input: [{ type: 'text', text: prompt }] }, undefined, id => { sourceTurn = id; }), true);
  for (let attempt = 0; attempt < 200 && inferenceRequests === previousInferenceRequests; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(inferenceRequests > previousInferenceRequests, `The isolated turn reached the local inference fixture: ${stderr.slice(-1500)}`);
  assert.equal(await readNativeCodexSessionRunning(root, source.id, undefined, true), true);
  let journalTurn;
  for (let attempt = 0; attempt < 40 && !journalTurn; attempt++) {
    journalTurn = await readDesktopRecoveryTurn(root, source.id, dispatchedAt, prompt);
    if (!journalTurn) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(journalTurn?.turnId, sourceTurn, 'The actual native journal confirms the exact continuation turn');
  assert.equal(journalTurn?.status, 'running');
  const originalOwnerRequests = inferenceRequests;
  assert.equal(await resumeCodexSessionWork(source.id, undefined, 'automatic', 'native', 'vscode'), 'running');
  assert.equal(inferenceRequests, originalOwnerRequests, 'Auto Resume must keep the original running turn without sending a second prompt');
  if (browserTest) await steerFromBrowser(source.id, sourceTurn);
  else assert.equal(await steerNativeCodexSessionTurn(root, source.id, sourceTurn, [{ type: 'text', text: 'Keep the same task context.' }], root), true);
  const handover = { operation: 'handover', operationId: 'verified-handover', toSessionId: source.id, expectedTurnId: sourceTurn, handoverToSessionId: destination.id, text: 'Continue the source task after its confirmed Stop.', start: true };
  assert.equal((await coordinateCodexSessions(root, destination.id, handover)).control.status, 'completed');
  assert.equal((await coordinateCodexSessions(root, destination.id, handover)).control.status, 'completed');
  assert.equal(await readNativeCodexSessionRunning(root, source.id, undefined, true), false);
  assert.equal(await readNativeCodexSessionRunning(root, destination.id, undefined, true), true);
  const destinationTurn = getNativeCodexSessionTurnId(root, destination.id);
  assert.equal(await cancelNativeCodexSessionTurn(root, destination.id, destinationTurn), true);
  let newerTurn;
  assert.equal(await startNativeCodexSessionTurn(root, source.id, { threadId: source.id, input: [{ type: 'text', text: 'Begin a later isolated turn.' }] }, undefined, id => { newerTurn = id; }), true);
  assert.notEqual(newerTurn, sourceTurn);
  const dispatchKey = JSON.stringify([path.resolve(root), source.id]);
  store.set('desktop-resume-dispatch', dispatchKey, { dispatchedAt, prompt });
  let newerHistory;
  for (let attempt = 0; attempt < 40; attempt++) {
    newerHistory = await readDesktopRecoveryTurn(root, source.id, dispatchedAt, prompt);
    if (newerHistory?.status === 'superseded') break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(newerHistory?.status, 'superseded', 'The original app server must persist the newer turn');
  const reconciled = await reconcileDesktopRecoveryDispatch(root, source.id);
  assert.equal(reconciled, 'superseded', 'A newer native turn must not be blocked by an older delivered continuation');
  assert.equal(store.get('desktop-resume-dispatch', dispatchKey), undefined);
  assert.equal(await resumeCodexSessionWork(source.id, undefined, 'automatic', 'native', 'vscode'), 'running');
  assert.equal(await cancelNativeCodexSessionTurn(root, source.id, newerTurn), true);
  console.log(JSON.stringify({ officialAppServer: true, nativeLauncher: process.platform === 'win32', sameOwnerSend: true, originalOwnerAutoResume: true, supersededDesktopDispatch: true, steer: true, browser: browserTest, confirmedStop: true, coordinatedHandover: true, duplicateStartPrevented: true, inferenceRequests, externalModelCalls: 0 }));
} finally {
  await browser?.close();
  if (host && host.exitCode === null) {
    const exited = new Promise(resolve => host.once('exit', resolve));
    await fetch(origin + '/shutdown', { method: 'POST', headers: { 'X-Codex-Admin': admin }, signal: AbortSignal.timeout(2000) }).catch(() => undefined);
    await Promise.race([exited, new Promise(resolve => setTimeout(() => { host.kill(); resolve(); }, 2500))]);
  }
  disposeNativeCodexSessionStatus();
  for (const request of pending.values()) clearTimeout(request.timer);
  child.stdin.end();
  await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise(resolve => setTimeout(() => { child.kill(); resolve(); }, 2000))]);
  inference.closeAllConnections(); await new Promise(resolve => inference.close(resolve));
  configureSqliteStateStore(undefined); store.close();
  assert.ok(path.resolve(root).startsWith(path.resolve(os.tmpdir()) + path.sep));
  await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
