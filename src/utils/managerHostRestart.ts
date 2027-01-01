import { spawn } from 'node:child_process';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { getCodexManagerStorageRoot } from './storageRoot';
import { reloadExtensionHostWithSessionCapture } from './extensionHostReload';
import { recordPersistentEvent } from './persistentLog';

let stopScheduled = false;

export function stopManagerHost(): void {
  if (vscode.env.appHost !== 'node') throw new Error('Only a standalone Manager host can be stopped from Settings.');
  if (stopScheduled) return;
  stopScheduled = true;
  recordPersistentEvent('info', 'node-host', 'Dashboard requested standalone shutdown', { pid: process.pid });
  // Give the dashboard transport time to deliver its acknowledgment.
  setTimeout(() => process.emit('SIGTERM'), 500).unref();
}

/** Restart the host that owns the dashboard so stale Codex writers can reconnect. */
export async function restartManagerHost(context: vscode.ExtensionContext): Promise<void> {
  if (vscode.env.appHost !== 'node') {
    void reloadExtensionHostWithSessionCapture(true).catch(error =>
      console.warn('[codexManager] manual host restart did not complete', error));
    return;
  }
  const configPath = process.env['CODEX_MANAGER_CONFIG_PATH'] ?? path.join(getCodexManagerStorageRoot(), 'always-online-relay.json');
  const updater = path.join(context.extensionPath, 'tools', 'update-standalone.cjs');
  const child = spawn(process.execPath, [updater, '--restart-only', '--config', configPath], {
    cwd: context.extensionPath,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
    env: process.env
  });
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  child.unref();
}
