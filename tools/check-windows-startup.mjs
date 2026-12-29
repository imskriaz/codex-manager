import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile, access, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

if (process.platform !== 'win32') {
  console.log('Windows startup smoke skipped on this platform.');
  process.exit(0);
}
// Exercise the generated boot launcher in disposable folders; never register a real task.
const fixture = await mkdtemp(path.join(tmpdir(), 'manager startup '));
const require = createRequire(import.meta.url);
const childProcess = require('node:child_process');
const originalExec = childProcess.execFile;
const savedAppData = process.env.APPDATA;
const startup = path.join(fixture, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
const config = path.join(fixture, 'always-online-relay.json');
const marker = path.join(fixture, 'started.json');
const probe = path.join(fixture, 'probe.cjs');
try {
  await mkdir(startup, { recursive: true });
  await writeFile(config, '{}');
  await writeFile(probe, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, JSON.stringify({config:process.argv[2], electron:process.env.ELECTRON_RUN_AS_NODE}));`);
  process.env.APPDATA = fixture;
  childProcess.execFile = (command, args, options, callback) => {
    if (command === 'powershell.exe') { callback(null, JSON.stringify({ elevated: true, registration: 'boot' }), ''); return; }
    if (command === 'reg.exe') { callback(Object.assign(new Error('Fixture registry empty'), { code: 1 })); return; }
    return originalExec(command, args, options, callback);
  };
  const { installRelayStartup, removeRelayStartup } = require('../out/utils/relayStartup.js');
  await installRelayStartup(config, probe, process.execPath);
  const launcher = path.join(fixture, 'always-online-relay-start.cmd');
  assert.match(await readFile(launcher, 'utf8'), /Windows boot task triggered/);
  await new Promise((resolve, reject) => originalExec('cmd.exe', ['/d', '/c', launcher], { windowsHide: true, timeout: 5000 }, error => error ? reject(error) : resolve()));
  const deadline = Date.now() + 5000;
  let started;
  while (Date.now() < deadline) {
    try { started = JSON.parse(await readFile(marker, 'utf8')); break; }
    catch { await new Promise(resolve => setTimeout(resolve, 50)); }
  }
  assert.deepEqual(started, { config, electron: '1' });
  await removeRelayStartup(config);
  await assert.rejects(access(launcher));
  console.log(JSON.stringify({ hiddenBootLaunch: 'passed', customPathsWithSpaces: 'passed', cleanup: 'passed' }));
} finally {
  childProcess.execFile = originalExec;
  if (savedAppData === undefined) delete process.env.APPDATA; else process.env.APPDATA = savedAppData;
  await rm(fixture, { recursive: true, force: true });
}
