import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, realpath, mkdir, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// Exercise restart interruption on a disposable host, never the user's dashboard.
const fixture = await realpath(await mkdtemp(path.join(os.tmpdir(), 'manager-update-%literal%-')));
const storage = path.join(fixture, 'data with spaces');
const require = createRequire(import.meta.url);
const environment = { ...process.env };
for (const key of Object.keys(environment)) if (key.startsWith('CODEX_MANAGER_')) delete environment[key];
environment.APPDATA = path.join(fixture, 'appdata');
const pending = new Set();
let port;
let token;
let db;

function launch(script, args = [], env = {}) {
  const child = spawn(process.execPath, [path.join(fixture, 'tools', script), ...args], {
    env: { ...environment, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  });
  pending.add(child);
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const done = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', code => { pending.delete(child); resolve({ code, output }); });
  });
  return { child, done };
}

async function until(check, timeout = 12_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check().catch(() => false);
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Disposable host did not reach the expected state.');
}
async function state() {
  const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(500) });
  return response.json();
}
async function stop() {
  await fetch(`http://127.0.0.1:${port}/shutdown`, { method: 'POST', headers: { 'X-Codex-Admin': token }, signal: AbortSignal.timeout(500) });
  await until(async () => { try { await state(); return false; } catch { return true; } });
}

try {
  await mkdir(path.join(fixture, 'tools'), { recursive: true });
  await mkdir(path.join(fixture, 'out'));
  await mkdir(path.join(fixture, 'media', 'webview', 'dashboard'), { recursive: true });
  await mkdir(storage);
  await writeFile(path.join(fixture, 'media', 'webview', 'dashboard', 'dashboard.js'), 'original dashboard');
  await writeFile(path.join(fixture, 'media', 'webview', 'dashboard', 'dashboard-manifest.json'), '{}');
  for (const file of ['update-standalone.cjs', 'start-node.cjs', 'standalone-config.cjs', 'standalone-supervisor.cjs'])
    await copyFile(new URL(file, import.meta.url), path.join(fixture, 'tools', file));
  await writeFile(path.join(fixture, 'out', 'node.js'), `
    const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
    exports.startNodeHost = () => new Promise((resolve, reject) => {
      const root = path.join(__dirname, '..');
      if (fs.existsSync(path.join(process.env.CODEX_MANAGER_STORAGE_ROOT, 'fail-start')) ||
          !process.env.CODEX_MANAGER_BUILD_PREFLIGHT && fs.existsSync(path.join(__dirname, 'fail-live'))) {
        reject(new Error('Fixture startup failure')); return;
      }
      const server = http.createServer((request, response) => {
        if (request.url === '/shutdown') {
          if (request.headers['x-codex-admin'] !== process.env.CODEX_MANAGER_ADMIN_TOKEN) { response.statusCode = 403; response.end(); return; }
          if (request.headers['x-codex-owner-pid'] && request.headers['x-codex-owner-pid'] !== String(process.pid)) { response.statusCode = 409; response.end(); return; }
          if (request.headers['x-codex-shutdown-reason'] === 'standalone-restart' && fs.existsSync(path.join(process.env.CODEX_MANAGER_STORAGE_ROOT, 'drop-shutdown-response'))) request.socket.destroy();
          else response.end('Stopping');
          process.send?.({ type: 'codex-manager-stopping' });
          fs.writeFileSync(path.join(process.env.CODEX_MANAGER_STORAGE_ROOT, 'stopping'), '1');
          setTimeout(() => server.close(() => process.exit(0)), 1500);
        } else if (request.url === '/crash') { response.end('Exiting'); setTimeout(() => process.exit(0), 10); }
        else if (request.url === '/standalone-status') {
          if (request.headers['x-codex-admin'] !== process.env.CODEX_MANAGER_ADMIN_TOKEN) { response.statusCode = 403; response.end(); return; }
          if (fs.existsSync(path.join(process.env.CODEX_MANAGER_STORAGE_ROOT, 'legacy-status'))) { response.statusCode = 404; response.end(); return; }
          response.setHeader('Content-Type', 'application/json');
          response.end(JSON.stringify({ pid: process.pid, root, launch: process.env.CODEX_MANAGER_BUILD_LAUNCH }));
        } else if (request.url.startsWith('/assets/')) {
          const file = path.join(root, 'media', 'webview', 'dashboard', path.basename(request.url));
          if (!fs.existsSync(file)) { response.statusCode = 404; response.end(); return; }
          response.end(fs.readFileSync(file));
        } else response.end(JSON.stringify({ pid: process.pid, cwd: process.cwd(), root }));
      });
      server.once('error', reject);
      server.listen(Number(process.env.CODEX_MANAGER_PORT), '127.0.0.1', () => {
        process.send?.({ type: 'codex-manager-ready', url: 'http://127.0.0.1:' + process.env.CODEX_MANAGER_PORT });
        resolve();
      });
    });
  `);
  const socket = net.createServer();
  await new Promise(resolve => socket.listen(0, '127.0.0.1', resolve));
  port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const configPath = path.join(storage, 'always-online-relay.json');
  db = new DatabaseSync(path.join(storage, 'manager.sqlite'));
  db.exec('CREATE TABLE state(namespace TEXT,key TEXT,value TEXT,PRIMARY KEY(namespace,key))');
  const configModule = require(path.join(fixture, 'tools', 'standalone-config.cjs'));
  const initial = await launch('start-node.cjs', ['--background', '--data-dir', storage, '--port', String(port)]).done;
  assert.equal(initial.code, 0, initial.output);
  token = configModule.readConfig(configPath).adminToken;
  assert.ok(token.length >= 43, 'Fresh standalone launch saves restart credentials even with an existing database');
  const initialPid = (await state()).pid;
  assert.equal((await state()).cwd, storage, 'The host uses its data directory so its package directory is not locked during Windows npm updates');
  process.kill(initialPid, 'SIGKILL');
  const crashPid = await until(async () => { const current = await state(); return current.pid !== initialPid && current.pid; });
  assert.notEqual(crashPid, initialPid, 'A killed standalone host restarts without VS Code');
  await fetch(`http://127.0.0.1:${port}/crash`);
  const firstPid = await until(async () => { const current = await state(); return current.pid !== crashPid && current.pid; });
  assert.notEqual(firstPid, crashPid, 'Unexpected clean exit also recovers automatically');

  // Version cleanup must preserve a host while its replacement is installed.
  const oldTools = path.join(fixture, 'extensions', 'old', 'tools');
  const newExtension = path.join(fixture, 'extensions', 'new');
  await mkdir(oldTools, {recursive:true});
  await mkdir(newExtension);
  await copyFile(new URL('uninstall.js', import.meta.url), path.join(oldTools, 'uninstall.js'));
  await writeFile(path.join(newExtension, 'package.json'), '{}');
  await writeFile(path.join(fixture, 'extensions', 'extensions.json'), JSON.stringify([
    {identifier:{id:'imskriaz.codex-manager'},relativeLocation:'new'}
  ]));
  await writeFile(path.join(fixture, 'tools', 'cleanup.cjs'), `
    const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
    const file=path.join(__dirname,'../extensions/old/tools/uninstall.js');
    vm.runInNewContext(fs.readFileSync(file,'utf8'),{process,console,Buffer,__dirname:path.dirname(file),
      require:id=>id==='node:child_process'?{execFileSync(){throw {status:1};}}:require(id)});
  `);
  const cleanup = await launch('cleanup.cjs', [], {CODEX_MANAGER_STORAGE_ROOT:storage,APPDATA:path.join(fixture,'appdata')}).done;
  assert.equal(cleanup.code, 0, cleanup.output);
  assert.match(cleanup.output, /preserving the shared standalone host/);
  assert.equal((await state()).pid, firstPid, 'Old-version cleanup never stops the live standalone host');

  await writeFile(configPath, JSON.stringify({ mode: 'node', port: 1, adminToken: 'stale' }));
  assert.equal(configModule.readConfig(configPath).port, port, 'SQLite configuration takes priority over a stale disk file');
  const launcherPath = path.join(storage, 'always-online-relay-start.cmd');
  const batchLiteral = value => value.replaceAll('%', '%%');
  const oldLauncher = `@echo off\r\nstart "" /b "node.exe" "${batchLiteral(path.join(oldTools, 'start-node.cjs'))}" "${batchLiteral(configPath)}"\r\n`;
  await writeFile(launcherPath, oldLauncher);
  const startupFolder = path.join(environment.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
  await mkdir(startupFolder, { recursive: true });
  const loginBatch = path.join(startupFolder, 'CodexManagerAlwaysOnline.cmd');
  const loginVbs = path.join(startupFolder, 'CodexManagerAlwaysOnline.vbs');
  const oldVbs = `Set shell = CreateObject("WScript.Shell")\r\nshell.Run """node.exe"" ""${path.join(oldTools, 'start-node.cjs')}"" ""${configPath}""", 0, False\r\n`;
  await writeFile(loginBatch, oldLauncher);
  await writeFile(loginVbs, oldVbs);
  const restarted = await launch('start-node.cjs', ['--restart', '--data-dir', storage]).done;
  assert.equal(restarted.code, 0, restarted.output);
  const firstBuild = (await state()).root;
  assert.equal(path.dirname(firstBuild), path.join(storage, 'standalone-builds'));
  if (process.platform === 'win32') assert.equal(await readFile(launcherPath, 'utf8'),
    oldLauncher.replace(batchLiteral(path.join(oldTools, 'start-node.cjs')), batchLiteral(path.join(firstBuild, 'tools', 'start-node.cjs'))),
    'Successful standalone updates also move the existing boot launcher to the verified build');
  if (process.platform === 'win32') {
    assert.equal(await readFile(loginBatch, 'utf8'), await readFile(launcherPath, 'utf8'), 'Legacy per-user batch startup moves to the updated build');
    assert.equal(await readFile(loginVbs, 'utf8'), oldVbs.replace(path.join(oldTools, 'start-node.cjs'), path.join(firstBuild, 'tools', 'start-node.cjs')),
      'Per-user hidden startup moves to the updated build while preserving VBScript quoting');
  }
  const secondPid = (await state()).pid;
  assert.notEqual(secondPid, firstPid, 'Restart selects the saved custom port and starts a new process');

  await writeFile(path.join(storage, 'legacy-status'), '1');
  const legacy = await launch('update-standalone.cjs', ['--restart-only', '--data-dir', storage]).done;
  assert.equal(legacy.code, 1, legacy.output);
  assert.match(legacy.output, /could not provide a verified rollback build and was left running/);
  assert.equal((await state()).pid, secondPid, 'An authenticated legacy host stays running when rollback cannot be verified');
  await rm(path.join(storage, 'legacy-status'));

  await rm(path.join(storage, 'stopping'));
  await writeFile(path.join(storage, 'drop-shutdown-response'), '1');
  const interrupted = launch('update-standalone.cjs', ['--restart-only', '--data-dir', storage]);
  await Promise.race([
    until(async () => (await readFile(path.join(storage, 'stopping'), 'utf8')) === '1', 60_000),
    interrupted.done.then(({ code, output }) => {
      throw new Error(`The initiating update exited before requesting shutdown (${code}).\n${output}`);
    })
  ]).catch(async error => {
    const worker = await readFile(path.join(storage, 'standalone-update.log'), 'utf8').catch(() => 'Worker log unavailable.');
    throw new Error(`${error.message}\n${worker}`);
  });
  if (process.platform === 'win32') {
    execFileSync('taskkill.exe', ['/PID', String(interrupted.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'pipe' });
  } else interrupted.child.kill();
  await interrupted.done;
  const thirdPid = await until(async () => { const current = await state(); return current.pid !== secondPid && current.pid; });
  assert.notEqual(thirdPid, secondPid, 'Restart survives a lost shutdown response and the initiating process tree');
  await rm(path.join(storage, 'drop-shutdown-response'));

  const npmFixture = path.join(fixture, 'npm-cli.cjs');
  await writeFile(npmFixture, `const fs = require('node:fs'); fs.appendFileSync(${JSON.stringify(path.join(fixture, 'npm-trace'))},process.argv.slice(2).join(' ')+String.fromCharCode(10)); if (process.argv.includes('compile')) { fs.writeFileSync('media/webview/dashboard/dashboard.js', 'failed new bundle'); process.exit(7); }`);
  const failedBuild = await launch('update-standalone.cjs', ['--data-dir', storage], { npm_execpath: npmFixture }).done;
  assert.equal(failedBuild.code, 1, failedBuild.output);
  assert.match(await readFile(path.join(fixture, 'npm-trace'), 'utf8'), /ci --include=dev\nrun compile\n/);
  assert.equal((await state()).pid, thirdPid, 'Install/build failures leave the old host running');
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/assets/dashboard.js`)).text(), 'original dashboard', 'Failed builds preserve the active host bundle');

  const saved = configModule.readConfig(configPath);
  await writeFile(launcherPath, oldLauncher);
  db.prepare('UPDATE state SET value=? WHERE namespace=? AND key=?')
    .run(JSON.stringify({ text: JSON.stringify({ ...saved, adminToken: 'wrong' }) }), 'files', path.basename(configPath));
  const refused = await launch('update-standalone.cjs', ['--restart-only', '--data-dir', storage]).done;
  assert.equal(refused.code, 1, refused.output);
  assert.match(refused.output, /Shutdown refused \(HTTP 403\)/);
  assert.equal((await state()).pid, thirdPid, 'Authorization failure never stops the owner');
  assert.equal(await readFile(launcherPath, 'utf8'), oldLauncher, 'Refused updates preserve the current boot launcher');
  assert.match(await readFile(path.join(storage, 'standalone-update.log'), 'utf8'), /Shutdown refused/);
  db.prepare('UPDATE state SET value=? WHERE namespace=? AND key=?')
    .run(JSON.stringify({ text: JSON.stringify(saved) }), 'files', path.basename(configPath));
  const rollbackRoot = (await state()).root;
  await writeFile(path.join(fixture, 'out', 'fail-live'), '1');
  const startupFailure = await launch('update-standalone.cjs', ['--restart-only', '--data-dir', storage]).done;
  assert.equal(startupFailure.code, 1, startupFailure.output);
  assert.match(startupFailure.output, /prior build was restored/);
  assert.equal((await state()).root, rollbackRoot, 'A candidate boot failure restores the verified build on the same port');
  assert.match(await readFile(path.join(storage, 'standalone-update.log'), 'utf8'), /Fixture startup failure/, 'Background startup preserves its original error');
  await rm(path.join(fixture, 'out', 'fail-live'));
  const unrelatedVbs = oldVbs.replace(configPath, path.join(fixture, 'another-storage', 'always-online-relay.json'));
  await writeFile(loginVbs, unrelatedVbs);
  await rm(loginBatch);
  await mkdir(loginBatch);
  const recovered = await launch('update-standalone.cjs', ['--restart-only', '--data-dir', storage]).done;
  assert.equal(recovered.code, 0, recovered.output);
  if (process.platform === 'win32') assert.match(recovered.output, /Startup launcher update could not be confirmed/,
    'A fallback startup write failure is reported while the updated host remains available');
  assert.equal(await readFile(loginVbs, 'utf8'), unrelatedVbs, 'Startup entries for another storage directory remain intact');
  await state();
  await stop();
  await new Promise(resolve => setTimeout(resolve, 1_500));
  await assert.rejects(state, 'An intentional shutdown must not restart the host');
  db.prepare('UPDATE state SET value=? WHERE namespace=? AND key=?')
    .run(JSON.stringify({ text: null }), 'files', path.basename(configPath));
  assert.equal(configModule.readConfig(configPath), undefined, 'Deleted SQLite config never falls back to stale disk credentials');
  db.close();
  db = undefined;
  console.log('PASS: crash and unexpected clean-exit recovery without VS Code, intentional shutdown stays stopped, direct launch, old-version cleanup, SQLite priority, custom port, process-tree-independent restart, boot launcher update, Windows npm invocation, build and authorization failures, preserved startup errors.');
} finally {
  try { await stop(); } catch { /* Fixture may not have started. */ }
  for (const child of pending) child.kill();
  db?.close();
  assert.ok(path.resolve(fixture).startsWith((await realpath(os.tmpdir())) + path.sep));
  await rm(fixture, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 });
}
