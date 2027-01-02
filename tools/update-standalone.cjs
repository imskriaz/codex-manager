#!/usr/bin/env node
/* Restart work runs detached so losing the initiating dashboard cannot cancel it. */
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { readConfig, createConfig, saveConfigPort } = require('./standalone-config.cjs');

const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
let dataDir = path.resolve(process.env.CODEX_MANAGER_STORAGE_ROOT || path.join(os.homedir(), '.codex'));
let configPath;
let restartId;
let candidate;
let selectedPort = process.env.CODEX_MANAGER_PORT;
for (let index = 0; index < args.length; index++) {
  const value = args[index];
  if (['--data-dir', '--config', '--port', '--restart-id', '--candidate'].includes(value)) {
    if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`Missing value for ${value}.`);
    const next = args[++index];
    if (value === '--data-dir') dataDir = path.resolve(next);
    else if (value === '--config') configPath = path.resolve(next);
    else if (value === '--restart-id') restartId = next;
    else if (value === '--candidate') candidate = path.resolve(next);
    else selectedPort = next;
  } else if (!['--restart-only', '--worker', '--help'].includes(value)) throw new Error(`Unknown option: ${value}`);
}
configPath ??= path.join(dataDir, 'always-online-relay.json');
dataDir = path.dirname(configPath);
const logPath = path.join(dataDir, 'standalone-update.log');
const buildDir = path.join(dataDir, 'standalone-builds');
if (restartId && (!args.includes('--worker') || !/^[a-f0-9-]{36}$/.test(restartId))) throw new Error('Invalid restart worker ID.');
if (candidate && (!args.includes('--worker') || path.dirname(candidate) !== buildDir || !/^build-[a-f0-9-]{36}$/.test(path.basename(candidate)))) throw new Error('Invalid staged standalone build.');
const resultPath = restartId && path.join(dataDir, `standalone-restart-${restartId}.json`);
// Copying the first rollback build on Windows can take several minutes.
const workerTimeout = process.platform === 'win32' ? 600_000 : 210_000;

function run(command, commandArgs, { cwd = root, env = process.env, timeout } = {}) {
  const result = spawnSync(command, commandArgs, { cwd, env, timeout, stdio: resultPath ? 'pipe' : 'inherit', encoding: 'utf8', windowsHide: true });
  if (resultPath) fs.appendFileSync(logPath, (result.stdout || '') + (result.stderr || ''));
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Command failed with exit code ${result.status ?? 'unknown'}: ${path.basename(command)}`);
}

function runNpm(commandArgs, cwd) {
  // Invoke npm's JavaScript entry directly; spawnSync cannot execute npm.cmd on Windows.
  const npmCli = process.env.npm_execpath || path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (fs.existsSync(npmCli)) run(process.execPath, [npmCli, ...commandArgs], { cwd });
  else if (process.platform !== 'win32') run('npm', commandArgs, { cwd });
  else throw new Error('Run this command with npm run standalone:update so the npm CLI path is available.');
}

function stageBuild(source, compile) {
  fs.mkdirSync(buildDir, { recursive: true, mode: 0o700 });
  const staged = path.join(buildDir, `build-${randomUUID()}`);
  fs.mkdirSync(staged, { mode: 0o700 });
  const paths = compile
    ? ['src', 'webview-src', 'tsconfig.json', 'tsconfig.webview.json', 'vite.webview.config.mts', 'package-lock.json', 'package.json', 'media', 'tools', 'skills', 'docs', 'chrome-extension']
    : ['package.json', 'out', 'media', 'tools', 'skills', 'docs', 'dist', 'node_modules'];
  try {
    for (const name of paths) {
      const from = path.join(source, name);
      if (fs.existsSync(from)) fs.cpSync(from, path.join(staged, name), { recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE });
    }
    if (compile) {
      runNpm(['ci', '--include=dev'], staged);
      runNpm(['run', 'compile'], staged);
      if (fs.existsSync(path.join(staged, 'chrome-extension', 'manifest.json'))) runNpm(['run', 'package:chrome-extension'], staged);
    }
    fs.accessSync(path.join(staged, 'out', 'node.js'));
    return staged;
  } catch (error) {
    fs.rmSync(staged, { recursive: true, force: true });
    throw error;
  }
}

function portIsOpen(port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', error => {
      if (error.code === 'ECONNREFUSED') resolve(false);
      // A closing listener can reset a loopback probe before releasing the port.
      else if (error.code === 'ECONNRESET') resolve(true);
      else reject(error);
    });
    socket.setTimeout(500, () => { socket.destroy(); resolve(true); });
  });
}

function waitForStoppedProcess(pid) {
  if (!pid || process.platform !== 'win32') return Promise.resolve();
  // The old host releases its port before finishing shutdown writes. Windows
  // can also return EPERM from a process.kill(pid, 0) probe across accounts.
  const script = `$deadline = [DateTime]::UtcNow.AddSeconds(10)
while (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) {
  if ([DateTime]::UtcNow -ge $deadline) { exit 1 }
  Start-Sleep -Milliseconds 100
}`;
  return new Promise((resolve, reject) => {
    const probe = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, stdio: 'ignore', timeout: 15_000 });
    probe.once('error', reject);
    probe.once('exit', code => code === 0 ? resolve() : reject(new Error(`The previous Manager process (PID ${pid}) did not confirm shutdown.`)));
  });
}

function refreshStartupLauncher(launcherPath, build, vbs = false) {
  const temporaryPath = launcherPath + '.' + randomUUID() + '.tmp';
  let launcher;
  try {
    launcher = fs.readFileSync(launcherPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    return ` Startup launcher update could not be confirmed: ${error.message}`;
  }
  try {
    // Update only this configuration's existing boot launcher. Preserve its
    // executable, logging and task registration while replacing the build path.
    const quote = vbs ? '""' : '"';
    const quotedConfig = quote + (vbs ? configPath : configPath.replaceAll('%', '%%')) + quote;
    if (!launcher.toLowerCase().includes(quotedConfig.toLowerCase())) return '';
    const scriptPath = path.join(build, 'tools', 'start-node.cjs');
    if (/["\r\n]/.test(scriptPath)) throw new Error('The build path cannot be represented in the startup launcher.');
    const quotedScript = quote + (vbs ? scriptPath : scriptPath.replaceAll('%', '%%')) + quote;
    const scriptPattern = vbs ? /""[^"\r\n]+[\\/]tools[\\/]start-node\.cjs""/i : /"[^"\r\n]+[\\/]tools[\\/]start-node\.cjs"/i;
    const updated = launcher.replace(scriptPattern, () => quotedScript);
    if (updated === launcher) return '';
    fs.writeFileSync(temporaryPath, updated, { mode: 0o600 });
    fs.renameSync(temporaryPath, launcherPath);
    return '';
  } catch (error) {
    return ` Startup launcher update could not be confirmed: ${error.message}`;
  } finally {
    try { fs.rmSync(temporaryPath, { force: true }); }
    catch (error) { console.warn(`Startup launcher temporary file cleanup failed: ${error.message}`); }
  }
}

function refreshStartupLaunchers(build) {
  if (process.platform === 'darwin') {
    const plist = path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.codex-manager.always-online.plist');
    const temporary = `${plist}.${randomUUID()}.tmp`;
    const xml = value => value.replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]);
    try {
      const current = fs.readFileSync(plist, 'utf8');
      const args = /(<key>ProgramArguments<\/key>\s*<array>\s*<string>[^<]*<\/string>\s*<string>)([^<]*\/tools\/start-node\.cjs)(<\/string>\s*<string>--config<\/string>\s*<string>)([^<]+)(<\/string>\s*<\/array>)/;
      const list = args.exec(current);
      if (!list) throw new Error('The LaunchAgent arguments could not be verified. Re-enable Start with system to update them.');
      if (list[4] !== xml(configPath)) return '';
      const script = xml(path.join(build, 'tools', 'start-node.cjs'));
      if (list[2] === script) return '';
      fs.writeFileSync(temporary, current.replace(args, (_, head, _old, middle, config, tail) => head + script + middle + config + tail), { mode: 0o600 });
      run('/usr/bin/plutil', ['-lint', temporary], { timeout: 3_000 });
      fs.renameSync(temporary, plist);
      return '';
    } catch (error) {
      return error.code === 'ENOENT' && !fs.existsSync(plist) ? '' : ` Startup launcher update could not be confirmed: ${error.message}`;
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  if (process.platform !== 'win32') return '';
  let warning = refreshStartupLauncher(path.join(dataDir, 'always-online-relay-start.cmd'), build);
  if (process.env.APPDATA) {
    const startup = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    warning += refreshStartupLauncher(path.join(startup, 'CodexManagerAlwaysOnline.cmd'), build);
    warning += refreshStartupLauncher(path.join(startup, 'CodexManagerAlwaysOnline.vbs'), build, true);
  }
  return warning;
}

async function restart() {
  const savedConfig = readConfig(configPath);
  const port = Number(selectedPort ?? savedConfig?.port ?? 39875);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Choose a port between 1 and 65535.');
  const config = savedConfig ?? createConfig(configPath, { port });
  if (!config?.adminToken || config.mode !== 'node') throw new Error(`Port ${port} is configured for another host. Its configuration was left untouched.`);
  const currentPort = config.port ?? port;
  if (currentPort !== port && await portIsOpen(currentPort)) throw new Error(`The configured host is running on port ${currentPort}. Stop it before changing ports.`);
  const owner = process.env.CODEX_MANAGER_UPDATE_OWNER;
  const next = candidate ?? root;
  fs.accessSync(path.join(next, 'out', 'node.js'));
  await preflight(next);
  let previous, storageShape;
  if (await portIsOpen(port)) {
    const current = await readHostStatus(port, config.adminToken);
    if (owner && String(current?.pid) !== owner) throw new Error('Manager update cancelled because the host changed.');
    if (!current) throw new Error(`The running host on port ${port} could not provide a verified rollback build and was left running. Stop it from its own controls before upgrading.`);
    const activeRoot = fs.realpathSync(current.root);
    previous = path.dirname(activeRoot) === buildDir ? activeRoot : stageBuild(activeRoot, false);
    if (previous !== next) await preflight(previous);
    storageShape = readStorageShape(dataDir);
    await stopHost(port, config.adminToken, current.pid, !!owner);
  } else if (owner) throw new Error('Manager update cancelled because the host stopped.');
  try {
    await launchBuild(next, configPath, port, config);
  } catch (error) {
    if (!previous) throw new Error(`Candidate startup failed: ${error.message}. A verified prior build was not available.`);
    try {
      if (await portIsOpen(port)) throw new Error('Port ownership is unresolved. No process was stopped.');
      if (storageShape !== readStorageShape(dataDir)) throw new Error('Storage schema or migrations changed. Saved data was preserved for review.');
      await launchBuild(previous, configPath, port, config);
    } catch (rollback) {
      throw new Error(`Candidate startup failed: ${error.message}. The prior build could not be restored: ${rollback.message}`);
    }
    throw new Error(`Candidate startup failed: ${error.message}. The prior build was restored on port ${port}.${refreshStartupLaunchers(previous)}`);
  }
  let warning = '';
  if (config.port !== port) {
    try { saveConfigPort(configPath, config, port); }
    catch (error) { warning = ` The runtime switched ports, but could not save the new boot port: ${error.message}`; }
  }
  return `Standalone Codex Manager is running at http://127.0.0.1:${port}.${warning}${refreshStartupLaunchers(next)}`;
}

async function readHostStatus(port, token) {
  const response = await fetch(`http://127.0.0.1:${port}/standalone-status`, { headers: { 'X-Codex-Admin': token }, signal: AbortSignal.timeout(2_000), redirect: 'error' });
  if (response.status === 403) { await response.body?.cancel(); throw new Error('Shutdown refused (HTTP 403); the existing host was left running.'); }
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) { await response.body?.cancel(); return; }
  try {
    const value = await response.json();
    if (Number.isSafeInteger(value.pid) && value.pid > 0 && typeof value.root === 'string' && path.isAbsolute(value.root)) return value;
  } catch { /* Older endpoints do not provide an authenticated build identity. */ }
}

async function stopHost(port, token, pid, idleUpdate = false) {
  let response, requestError;
  try {
    response = await fetch(`http://127.0.0.1:${port}/shutdown`, {
      method: 'POST', headers: { 'X-Codex-Admin': token, 'X-Codex-Shutdown-Reason': 'standalone-restart', ...(idleUpdate ? { 'X-Codex-Idle-Update': '1' } : {}), ...(pid ? { 'X-Codex-Owner-Pid': String(pid) } : {}) }, signal: AbortSignal.timeout(5_000), redirect: 'error'
    });
  } catch (error) {
    requestError = error;
  }
  if (response) {
    await response.body?.cancel().catch(() => undefined);
    if (!response.ok) throw new Error(`Shutdown refused (HTTP ${response.status}); the existing host was left running.`);
  }
  // The host can close its HTTP connection before the shutdown response arrives.
  // Continue only after the configured port is released.
  const deadline = Date.now() + 15_000;
  while (await portIsOpen(port)) {
    if (Date.now() >= deadline) throw new Error(`Host still owns port ${port}; no process was forcibly stopped.`, { cause: requestError });
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  await waitForStoppedProcess(pid);
}

function readStorageShape(directory) {
  const file = path.join(directory, 'manager.sqlite');
  if (!fs.existsSync(file)) return '';
  const { DatabaseSync } = require('node:sqlite');
  const store = new DatabaseSync(file, { readOnly: true });
  try {
    store.exec('PRAGMA busy_timeout=1000; BEGIN');
    return JSON.stringify([
      store.prepare('PRAGMA user_version').get(),
      store.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type,name").all(),
      store.prepare("SELECT key,value FROM state WHERE namespace='migrations' ORDER BY key").all()
    ]);
  } finally { store.close(); }
}

function buildEnvironment(configuration, port, config, launch) {
  const storage = path.dirname(configuration);
  const env = { ...process.env, CODEX_MANAGER_STORAGE_ROOT: storage, CODEX_MANAGER_PORT: String(port), CODEX_MANAGER_ADMIN_TOKEN: config.adminToken,
    CODEX_MANAGER_PID_FILE: config.pidPath || path.join(storage, 'always-online-relay.pid'), CODEX_MANAGER_BUILD_LAUNCH: launch };
  delete env.CODEX_MANAGER_UPDATE_OWNER;
  delete env.CODEX_MANAGER_BUILD_PREFLIGHT;
  return env;
}

async function verifyBuild(build, port, token, launch) {
  const status = await readHostStatus(port, token);
  if (!status || status.launch !== launch || fs.realpathSync(status.root) !== fs.realpathSync(build)) throw new Error('The candidate could not confirm ownership of its configured dashboard port.');
  return status;
}

async function launchBuild(build, configuration, port, config) {
  const launch = randomUUID();
  const env = buildEnvironment(configuration, port, config, launch);
  run(process.execPath, [path.join(build, 'tools', 'start-node.cjs'), '--background', '--config', configuration], { cwd: build, env, timeout: 47_000 });
  return verifyBuild(build, port, config.adminToken, launch);
}

async function preflight(build) {
  const temporary = fs.realpathSync(os.tmpdir());
  const scratch = fs.mkdtempSync(path.join(temporary, 'manager-preflight-'));
  const storage = path.join(scratch, 'storage');
  const configuration = path.join(storage, 'always-online-relay.json');
  const port = await reserveLocalPort();
  const config = createConfig(configuration, { port }), launch = randomUUID();
  const env = { ...buildEnvironment(configuration, port, config, launch), CODEX_MANAGER_BUILD_PREFLIGHT: '1', CODEX_HOME: storage,
    CODEX_MANAGER_WORKSPACE_STORAGE: storage, CODEX_MANAGER_ADMIN_USERNAME: 'preflight', APPDATA: scratch };
  // Own the disposable process directly so its SQLite handles and cwd are released before scratch cleanup on Windows.
  const host = spawn(process.execPath, [path.join(build, 'tools', 'start-node.cjs'), '--host-worker', '--config', configuration], {
    cwd: storage, env, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc']
  });
  const closed = new Promise(resolve => host.once('close', resolve));
  let status;
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Candidate preflight startup timed out.')), 30_000);
      host.once('error', error => { clearTimeout(timer); reject(error); });
      host.once('close', code => { clearTimeout(timer); reject(new Error(`Candidate preflight exited before readiness (${code}).`)); });
      host.on('message', message => {
        if (message?.type === 'codex-manager-ready') { clearTimeout(timer); resolve(); }
        else if (message?.type === 'codex-manager-startup-error') { clearTimeout(timer); reject(new Error(message.error)); }
      });
    });
    status = await verifyBuild(build, port, config.adminToken, launch);
    if (status.pid !== host.pid) throw new Error('Candidate preflight port changed ownership.');
    for (const asset of ['/assets/dashboard.js', '/assets/dashboard-manifest.json']) {
      const response = await fetch(`http://127.0.0.1:${port}${asset}`, { signal: AbortSignal.timeout(3_000), redirect: 'error' });
      const bytes = await response.arrayBuffer();
      if (!response.ok || !bytes.byteLength) throw new Error(`Preflight could not read ${asset}.`);
    }
  } finally {
    try {
      if (status?.pid === host.pid) await stopHost(port, config.adminToken, status.pid);
    } finally {
      const kill = setTimeout(() => host.kill('SIGKILL'), status ? 3_000 : 0);
      const deadline = setTimeout(() => { if (host.connected) host.disconnect(); }, 5_000);
      await closed;
      clearTimeout(kill);
      clearTimeout(deadline);
      if (path.dirname(scratch) === temporary && path.basename(scratch).startsWith('manager-preflight-')) {
        try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }); }
        catch (error) { console.warn(`Could not remove disposable preflight storage: ${error.message}`); }
      }
    }
  }
}

function reserveLocalPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

function launchRestartWorker() {
  fs.mkdirSync(dataDir, { recursive: true });
  const log = fs.openSync(logPath, 'a', 0o600);
  let child;
  try {
    child = spawn(process.execPath, [__filename, '--worker', '--restart-only', '--config', configPath, '--candidate', candidate, ...(selectedPort ? ['--port', String(selectedPort)] : [])], {
      detached: true, windowsHide: true, stdio: ['ignore', log, log, 'ipc'], env: process.env
    });
  } finally { fs.closeSync(log); }
  console.log(`Restart worker started independently (PID ${child.pid}); log: ${logPath}`);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (child.connected) child.disconnect();
      child.unref();
      reject(new Error(`Restart confirmation timed out; the independent worker is still running. Check ${logPath}.`));
    }, workerTimeout);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`Restart worker exited without confirmation (${code}). Check ${logPath}.`)); });
    child.once('message', result => {
      clearTimeout(timer);
      if (child.connected) child.disconnect();
      child.unref();
      if (result.error) reject(new Error(result.error)); else resolve(result.message);
    });
  });
}

async function launchWindowsRestartWorker() {
  fs.mkdirSync(dataDir, { recursive: true });
  const id = randomUUID();
  const file = path.join(dataDir, `standalone-restart-${id}.json`);
  const commandArgs = [process.execPath, __filename, '--worker', '--restart-only', '--config', configPath,
    '--candidate', candidate, '--restart-id', id, ...(selectedPort ? ['--port', selectedPort] : [])];
  if (commandArgs.some(value => value.includes('"'))) throw new Error('Restart paths cannot contain quotes.');
  // WMI owns the worker so Windows terminal tree cleanup cannot kill the replacement.
  const launch = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', `
    $ErrorActionPreference = 'Stop'
    [Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
    $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
    $startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{
      ShowWindow = [uint16]0; EnvironmentVariables = [string[]]$request.environment
    }
    $result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{
      CommandLine = $request.commandLine; CurrentDirectory = $request.directory; ProcessStartupInformation = $startup
    }
    if ($result.ReturnValue -ne 0) { throw "Independent restart launch failed ($($result.ReturnValue))." }
    Write-Output $result.ProcessId
  `], {
    input: JSON.stringify({ commandLine: commandArgs.map(value => `"${value}"`).join(' '), directory: root,
      environment: Object.entries(process.env).map(([key, value]) => `${key}=${value}`) }),
    encoding: 'utf8', windowsHide: true, timeout: 30_000
  });
  if (launch.error || launch.status !== 0) throw new Error(`Independent restart launch failed or was not confirmed. Check ${logPath}. ${launch.error?.message || launch.stderr.trim()}`);
  console.log(`Independent restart worker started (PID ${launch.stdout.trim()}); log: ${logPath}`);
  const deadline = Date.now() + workerTimeout;
  while (Date.now() < deadline) {
    let result;
    try { result = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (result) {
      fs.unlinkSync(file);
      if (result.error) throw new Error(result.error);
      return result.message;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Restart confirmation timed out; check ${logPath} and ${file}.`);
}

async function restartWithLock() {
  const lock = path.join(dataDir, 'standalone-restart.lock');
  const token = `${process.pid}:${randomUUID()}`;
  for (;;) {
    try { fs.writeFileSync(lock, token, { mode: 0o600, flag: 'wx' }); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const saved = fs.readFileSync(lock, 'utf8');
      const pid = /^(\d+):[a-f0-9-]{36}$/.exec(saved)?.[1];
      if (!pid) throw new Error('An update is starting or its lock could not be verified. Check the standalone update log before retrying.');
      try { process.kill(Number(pid), 0); }
      catch (probeError) {
        if (probeError.code !== 'ESRCH') throw probeError;
        try { if (fs.readFileSync(lock, 'utf8') === saved) fs.unlinkSync(lock); }
        catch (readError) { if (readError.code !== 'ENOENT') throw readError; }
        continue;
      }
      throw new Error('Another standalone update is still running. Its host and files were left alone.');
    }
  }
  try { return await restart(); }
  finally { if (fs.readFileSync(lock, 'utf8') === token) fs.unlinkSync(lock); }
}

async function main() {
  if (args.includes('--help')) {
    console.log('Usage: npm run standalone:update -- [--data-dir <path>] [--config <path>] [--port <port>]');
    console.log('Stage and verify a build, then restart independently. npm run standalone:restart uses the compiled build.');
    return;
  }
  if (args.includes('--worker')) {
    const result = await restartWithLock().then(message => ({ message }), error => ({ error: error.message }));
    const message = `${new Date().toISOString()} ${result.message || result.error}`;
    if (resultPath) {
      fs.appendFileSync(logPath, message + '\n');
      fs.writeFileSync(resultPath + '.tmp', JSON.stringify(result), { mode: 0o600 });
      fs.renameSync(resultPath + '.tmp', resultPath);
    } else console.log(message);
    if (process.connected) process.send(result, () => { if (process.connected) process.disconnect(); });
    if (result.error) process.exitCode = 1;
    return;
  }
  candidate = path.dirname(root) === buildDir ? root : stageBuild(root, !args.includes('--restart-only'));
  console.log(await (process.platform === 'win32' ? launchWindowsRestartWorker() : launchRestartWorker()));
}

main().catch(error => { console.error(`Standalone update failed: ${error.message}`); process.exitCode = 1; });
