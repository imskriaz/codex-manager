import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const manifest = JSON.parse(await readFile('package.json', 'utf8'));
const temp = await realpath(tmpdir());
const fixture = await mkdtemp(path.join(temp, 'manager-standalone-package-'));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('CODEX_MANAGER_') && key !== 'NODE_PATH'));
const npmCli = process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
const npm = (args, timeout) => process.platform === 'win32' || process.env.npm_execpath
  ? run(process.execPath, [npmCli, ...args], { env, timeout, windowsHide: true })
  : run('npm', args, { env, timeout });
let port, token, hostPid, released = false;
try {
  const { stdout } = await npm(['pack', '--ignore-scripts', '--json'], 60_000);
  const [{ filename, files }] = JSON.parse(stdout);
  const entries = new Set(files.map(file => file.path));
  for (const required of ['out/node.js', 'tools/start-node.cjs', 'tools/update-standalone.cjs', 'tools/standalone-supervisor.cjs',
    'tools/node-vscode-shim/vscode.js', 'media/webview/dashboard/dashboard.js', 'media/webview/dashboard/dashboard-manifest.json']) assert.ok(entries.has(required), `Standalone package is missing ${required}`);
  const archive = path.resolve(filename);
  await npm(['install', '--omit=dev', '--no-audit', '--no-fund', '--prefix', fixture, archive], 240_000);
  const build = path.join(fixture, 'node_modules', manifest.name);
  const launcher = path.join(build, 'tools', 'start-node.cjs');
  const version = await run(process.execPath, [launcher, '--version'], { env, timeout: 10_000, windowsHide: true });
  assert.equal(version.stdout.trim(), manifest.version, 'Standalone CLI matches the manifest version');

  const storage = path.join(fixture, 'storage');
  await mkdir(storage);
  const socket = createServer();
  await new Promise((resolve, reject) => { socket.once('error', reject); socket.listen(0, '127.0.0.1', resolve); });
  port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  const config = path.join(storage, 'always-online-relay.json');
  const require = createRequire(import.meta.url);
  token = require(path.join(build, 'tools', 'standalone-config.cjs')).createConfig(config, { port }).adminToken;
  const launch = await run(process.execPath, [launcher, '--background', '--config', config], {
    env: { ...env, CODEX_HOME: storage, CODEX_MANAGER_BUILD_PREFLIGHT: '1', CODEX_MANAGER_ADMIN_USERNAME: 'package-smoke', APPDATA: fixture },
    timeout: 48_000, windowsHide: true
  });
  hostPid = Number(/\(PID (\d+)\)/.exec(launch.stdout)?.[1]);
  const headers = { 'X-Codex-Admin': token };
  const base = `http://127.0.0.1:${port}`;
  const denied = await fetch(`${base}/standalone-status`, { signal: AbortSignal.timeout(5_000) });
  assert.equal(denied.status, 403);
  await denied.body?.cancel();
  const owner = await fetch(`${base}/standalone-status`, { headers, signal: AbortSignal.timeout(5_000) });
  assert.equal(owner.status, 200);
  const status = await owner.json();
  assert.equal(status.pid, hostPid);
  assert.equal(await realpath(status.root), await realpath(build));
  const response = await fetch(`${base}/assets/dashboard-manifest.json`, { signal: AbortSignal.timeout(5_000) });
  assert.equal(response.status, 200);
  const dashboard = Object.values(await response.json());
  const optional = dashboard.find(module => module.file.includes('workspaceCodeEditor-'));
  assert.ok(optional, 'A lazy editor chunk is packaged');
  const lazy = await fetch(`${base}/assets/${optional.file}`, { signal: AbortSignal.timeout(5_000) });
  assert.equal(lazy.status, 200);
  assert.ok((await lazy.arrayBuffer()).byteLength > 0);
  const checksum = createHash('sha256').update(await readFile(archive)).digest('hex');
  await writeFile(`${archive}.sha256`, `${checksum}  ${filename}\n`);
  console.log(`Standalone package installed and dashboard assets verified: ${filename} (${checksum})`);
} finally {
  if (port && token) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/shutdown`, {
        method: 'POST', headers: { 'X-Codex-Admin': token, ...(hostPid ? { 'X-Codex-Owner-Pid': String(hostPid) } : {}) }, signal: AbortSignal.timeout(5_000)
      });
      released = response.ok;
      await response.body?.cancel();
    } catch (error) {
      if (hostPid && error.cause?.code !== 'ECONNREFUSED') throw error;
      released = true;
    }
  }
  if (!port || released) {
    assert.equal(path.dirname(fixture), temp);
    assert.ok(path.basename(fixture).startsWith('manager-standalone-package-'));
    await rm(fixture, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
}
