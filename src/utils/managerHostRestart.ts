import { spawn } from 'node:child_process';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { getCodexManagerStorageRoot } from './storageRoot';
import { reloadExtensionHostWithSessionCapture } from './extensionHostReload';

/** Restart the host that owns the dashboard so stale Codex writers can reconnect. */
export function restartManagerHost(context: vscode.ExtensionContext): void {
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
  child.unref();
}
