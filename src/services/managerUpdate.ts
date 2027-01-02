import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import * as vscode from 'vscode';
import JSZip from 'jszip';
import type { ManagerUpdateRequest, ManagerUpdateStatus } from '../domain/dashboard/types';
import { getSqliteStateStore } from '../storage/sqliteState';
import { runCrossWindowExclusive } from '../utils/crossWindowOperations';
import { recordPersistentEvent } from '../utils/persistentLog';
import { getCodexManagerStorageRoot } from '../utils/storageRoot';
import { listCodexSessionLiveStates } from './codexSessionLive';
import { isProviderBusy } from './providerActivity';
import { downloadManagerRelease, latestManagerRelease, newerRelease } from './managerRelease';

const exec = promisify(execFile);
const interval = 6 * 3600000;
const namespace = 'manager-updates';
const kind = (): ManagerUpdateStatus['host'] => vscode.env.appHost === 'node' ? 'standalone' : 'vsix';
const store = () => {
  const db = getSqliteStateStore();
  if (!db) {throw new Error('Manager storage is unavailable.');}
  return db;
};
const enabled = () => store().get(namespace, kind() + '-enabled') === true;

export function managerUpdateBusy(): boolean {
  return listCodexSessionLiveStates().some(s => !s.deviceId && ['running', 'starting'].includes(s.status)) ||
    isProviderBusy('antigravity') || isProviderBusy('claude');
}

function verifyManifest(raw: string, version: string): void {
  const pkg = JSON.parse(raw) as { name: string; publisher: string; version: string };
  if (pkg.name !== 'codex-manager' || pkg.publisher !== 'imskriaz' || pkg.version !== version)
    {throw new Error('Manager package identity or version does not match the GitHub release.');}
}

async function stageStandalone(file: string, version: string, check: () => void): Promise<void> {
  const config = process.env['CODEX_MANAGER_CONFIG_PATH'] ?? path.join(getCodexManagerStorageRoot(), 'always-online-relay.json');
  const build = path.join(path.dirname(config), 'standalone-builds', 'build-' + randomUUID());
  await mkdir(build, { recursive: true, mode: 0o700 });
  try {
    await exec(process.platform === 'win32' ? 'tar.exe' : 'tar', ['-xzf', file, '--strip-components=1', '-C', build], { cwd: build, windowsHide: true, timeout: 60000 });
    verifyManifest(await readFile(path.join(build, 'package.json'), 'utf8'), version);
    const updater = path.join(build, 'tools', 'update-standalone.cjs');
    await access(updater);
    await access(path.join(build, 'out', 'node.js'));
    check();
    const cli = [path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
      path.resolve(path.dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js')].find(p => existsSync(p));
    const args = ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--no-bin-links'];
    if (!cli && process.platform === 'win32') {throw new Error('Install npm alongside Node.js to update standalone.');}
    try {
      await exec(cli ? process.execPath : 'npm', cli ? [cli, ...args] : args, { cwd: build, windowsHide: true, timeout: 240000 });
    } catch { throw new Error('Could not install standalone dependencies. Check npm connectivity and disk space.'); }
    check();
    // The packaged launcher recognizes a staged root and owns preflight,
    // authenticated shutdown, rollback and boot registration.
    const child = spawn(process.execPath, [updater, '--restart-only', '--config', config], {
      cwd: build, windowsHide: true, detached: true, stdio: 'ignore',
      env: { ...process.env, CODEX_MANAGER_UPDATE_OWNER: String(process.pid) }
    });
    await new Promise<void>((resolve, reject) => {
      child.once('error', reject);
      child.once('spawn', resolve);
    });
    child.once('exit', code => {
      if (code !== 0) {
        recordPersistentEvent('warning', 'manager-update', 'Standalone handoff failed. Review standalone-update.log.');
        try { store().set(namespace, 'standalone-pending', undefined); } catch { /* Host closed. */ }
      }
    });
    child.unref();
  } catch (error) {
    await rm(build, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

async function install(bytes: Buffer, version: string, check: () => void): Promise<void> {
  const temp = await mkdtemp(path.join(tmpdir(), 'manager-update-'));
  try {
    const file = path.join(temp, kind() === 'vsix' ? 'manager.vsix' : 'manager.tgz');
    await writeFile(file, bytes, { mode: 0o600 });
    if (kind() === 'standalone') {return await stageStandalone(file, version, check);}
    const manifest = (await JSZip.loadAsync(bytes)).file('extension/package.json');
    if (!manifest) {throw new Error('Missing VSIX manifest.');}
    verifyManifest(await manifest.async('string'), version);
    check();
    await vscode.commands.executeCommand('workbench.extensions.installExtension', vscode.Uri.file(file));
  } finally { await rm(temp, { recursive: true, force: true }).catch(() => undefined); }
}

type Pending = { version: string; at: number };
export async function manageManagerUpdate(context: vscode.ExtensionContext, request: ManagerUpdateRequest, automatic = false): Promise<ManagerUpdateStatus> {
  const host = kind();
  const current = (context.extension.packageJSON as { version: string }).version;
  const prefs = () => ({ host, current, enabled: enabled() });
  if (request.operation === 'configure' && typeof request.enabled === 'boolean') {
    store().set(namespace, host + '-enabled', request.enabled);
    store().set(namespace, host + '-next', 0);
    return prefs();
  }
  if (request.operation === 'status') {return prefs();}
  if (request.operation !== 'check' && request.operation !== 'install') {throw new Error('Invalid Manager update request.');}
  return runCrossWindowExclusive('manager-update:' + host, 'Manager update', async signal => {
    if (automatic && (!enabled() || (store().get<number>(namespace, host + '-next') ?? 0) > Date.now())) {return prefs();}
    if (automatic) {store().set(namespace, host + '-next', Date.now() + 15 * 60000);}
    const release = await latestManagerRelease(host);
    const newer = newerRelease(release.version, current);
    const pending = store().get<Pending>(namespace, host + '-pending');
    const waiting = newer && pending?.version === release.version && Date.now() - pending.at < (host === 'vsix' ? 24 * 3600000 : 600000);
    const handoff = host === 'vsix' ? 'VSIX installed. Reload the VS Code window to activate the update.' : 'Standalone update staged. Manager will restart after verification.';
    const result = { ...prefs(), latest: release.version, notes: release.notes, available: newer && !!release.digest && !waiting,
      message: waiting ? handoff : !newer ? 'You’re up to date.' : release.digest ? 'Update available.' : 'Waiting for a verified GitHub package.' };
    if (request.operation !== 'install' || !result.available) {
      if (automatic && (!newer || waiting)) {store().set(namespace, host + '-next', Date.now() + interval);}
      return result;
    }
    if (!automatic && request.version !== release.version) {throw new Error('GitHub has a different release. Check updates again to review its changes.');}
    const check = () => {
      signal.throwIfAborted();
      if (automatic && !enabled()) {throw new Error('Automatic updates were turned off.');}
      if (managerUpdateBusy()) {throw new Error('Manager is busy. Retry when active turns finish.');}
    };
    check();
    const bytes = await downloadManagerRelease(release);
    check();
    await install(bytes, release.version, check);
    store().set(namespace, host + '-pending', { version: release.version, at: Date.now() });
    if (automatic) {store().set(namespace, host + '-next', Date.now() + interval);}
    recordPersistentEvent('info', 'manager-update', 'Manager update handed off', { host, version: release.version });
    return { ...result, available: false, message: handoff };
  });
}

export function registerManagerUpdates(context: vscode.ExtensionContext): void {
  let running = false;
  const tick = async () => {
    if (running) {return;}
    running = true;
    try {
      if (!enabled() || (store().get<number>(namespace, kind() + '-next') ?? 0) > Date.now() || managerUpdateBusy()) {return;}
      await manageManagerUpdate(context, { operation: 'install' }, true);
    } catch (error) {
      recordPersistentEvent('warning', 'manager-update', 'Automatic Manager update deferred', undefined, error);
    } finally { running = false; }
  };
  const timer = setInterval(() => void tick(), 60000);
  timer.unref?.();
  context.subscriptions.push({ dispose: () => clearInterval(timer) });
}
