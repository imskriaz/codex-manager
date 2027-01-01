import { execFile } from 'node:child_process';
import * as vscode from 'vscode';
import { resolveClaudeCliExecutable } from './claudeCliRuntime';
import { installManagedClaudeCli, installManagedCodexCli, resolveCodexNpmBinary } from './codexCliRuntime';
import { resolveCodexCliExecutable } from './codexSessionResume';
import { installManagedAntigravityCli, readAntigravityRelease, resolveAntigravityCli, updateAntigravityCli } from './antigravityCliRuntime';
import type { WorkspaceRuntime } from '../domain/dashboard/types';
import type { WorkspaceSessionProvider } from '../domain/dashboard/types';
import { workspaceSessionProviderLabels } from '../domain/dashboard/workspaceSessionProviders';
import { waitWithin } from '../utils/concurrency';
import { getCodexManagerConfiguration } from '../infrastructure/config/extensionSettings';
import { runCrossWindowExclusive } from '../utils/crossWindowOperations';
import { updateConfigurationBatch } from '../storage/sqliteContext';
import { getSqliteStateStore } from '../storage/sqliteState';

type Provider = WorkspaceSessionProvider;
const pending = new Map<Provider, { operation: 'enable' | 'update'; task: Promise<WorkspaceRuntime> }>();
const label = (provider: Provider) => workspaceSessionProviderLabels[provider];
const quote = (value: string) => process.platform === 'win32' ? "'" + value.replace(/'/g, "''") + "'" : "'" + value.replace(/'/g, "'\\''") + "'";

/** Preserve previously working providers without installing anything at startup. */
export async function migrateWorkspaceRuntimeModules(providers: Provider[]): Promise<void> {
  const store = getSqliteStateStore();
  for (const provider of providers) {
    const intent = store?.get('runtime', `${provider}-module-intent`);
    try {
      const runtime = await inspectRuntime(provider);
      if (!runtime.available || pending.has(provider) || intent !== store?.get('runtime', `${provider}-module-intent`)) continue;
      await getCodexManagerConfiguration().update(`${provider}ModuleEnabled`, true, vscode.ConfigurationTarget.Global);
    } catch (error) { console.warn(`[codexManager] ${label(provider)} module needs setup; saved conversations were kept`, error); }
  }
}

export async function manageWorkspaceRuntime(provider: Provider, operation: 'check' | 'checkUpdate' | 'enable' | 'update'): Promise<WorkspaceRuntime> {
  if (operation === 'check') return inspectRuntime(provider);
  if (operation === 'checkUpdate') {
    const runtime = await inspectRuntime(provider);
    if (provider === 'antigravity') {
      if (!runtime.available) return runtime;
      const { version: latestVersion } = await readAntigravityRelease();
      const current = runtime.version?.match(/\b\d+\.\d+\.\d+\b/)?.[0];
      const updateAvailable = current !== undefined && latestVersion.localeCompare(current, 'en', { numeric: true }) > 0;
      return { ...runtime, latestVersion, updateAvailable, message: updateAvailable ?
        `Antigravity ${latestVersion} is available.` : `Antigravity is up to date (${runtime.version}).` };
    }
    const packageName = provider === 'codex' ? '@openai/codex' : '@anthropic-ai/claude-code';
    const response = await fetch(`https://registry.npmjs.org/${packageName}/latest`, { signal: AbortSignal.timeout(5_000), redirect: 'error' });
    if (!response.ok) throw new Error(`Update check failed (${response.status}). Check your connection and retry.`);
    const raw = await response.text();
    if (raw.length > 16_000) throw new Error('The update registry response was too large. Retry the update check.');
    const release = JSON.parse(raw) as { version?: unknown } | null;
    const latestVersion = release?.version;
    if (typeof latestVersion !== 'string' || !/^\d+\.\d+\.\d+$/.test(latestVersion)) throw new Error('The registry returned no valid latest runtime version. Retry the update check.');
    const current = runtime.version?.match(/\b(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?/);
    const latest = latestVersion.split('.').map(Number);
    let updateAvailable = !current;
    if (current) {
      updateAvailable = !!current[4];
      for (let index = 0; index < 3; index++) {
        const installed = Number(current[index + 1]);
        if (latest[index] !== installed) { updateAvailable = latest[index]! > installed; break; }
      }
    }
    return { ...runtime, latestVersion, updateAvailable, message: updateAvailable ? `${label(provider)} ${latestVersion} is available. Select the download icon to update.` : `${label(provider)} is up to date (${runtime.version}).` };
  }
  const existing = pending.get(provider);
  if (existing) {
    if (existing.operation !== operation) throw new Error('Another runtime setup action is running. Wait for its result before retrying.');
    return existing.task;
  }
  const setup = runCrossWindowExclusive(`runtime:${provider}-module-setup`, `${label(provider)} module setup`, async signal => {
    const store = getSqliteStateStore();
    const revision = store?.get('runtime', `${provider}-module-intent`);
    if (operation === 'update') {
      const config = getCodexManagerConfiguration();
      const previousPath = config.get<string>('codexCliPath', '');
      const previousClaudeOverride = process.env['CLAUDE_CLI_PATH'];
      const checkSelection = () => {
        signal.throwIfAborted();
        if (revision !== store?.get('runtime', `${provider}-module-intent`)) throw new Error('Module settings changed during the update. The module was not enabled; check the selected runtime in Settings before retrying.');
        if ((provider === 'codex' && config.get<string>('codexCliPath', '') !== previousPath) || (provider === 'claude' && process.env['CLAUDE_CLI_PATH'] !== previousClaudeOverride)) throw new Error('The CLI path changed during the update. Your selection was kept; check the runtime before retrying.');
      };
      if (provider === 'antigravity') {
        const before = await inspectRuntime(provider);
        if (!before.executable) throw new Error('Enable the Antigravity module to install its CLI first.');
        const { version: latestVersion } = await readAntigravityRelease(signal);
        if (before.version?.match(/\b\d+\.\d+\.\d+\b/)?.[0] === latestVersion)
          return { ...before, latestVersion, updateAvailable: false, message: `Antigravity is up to date (${before.version}).` };
        await updateAntigravityCli(before.executable, signal);
        checkSelection();
        const runtime = await inspectRuntime(provider);
        if (runtime.version?.match(/\b\d+\.\d+\.\d+\b/)?.[0] !== latestVersion)
          throw new Error('The new Antigravity version was not confirmed. Check the runtime before retrying.');
        return { ...runtime, latestVersion, updateAvailable: false, message: `Antigravity updated to ${runtime.version}.` };
      }
      const installed = await (provider === 'codex' ? installManagedCodexCli(true, checkSelection) : installManagedClaudeCli(true, checkSelection));
      const runtime = await verifyRuntime(provider, installed);
      checkSelection();
      if (provider === 'codex') {
        await config.update('codexCliPath', runtime.executable, vscode.ConfigurationTarget.Global);
        if (config.get<string>('codexCliPath', '') !== runtime.executable) throw new Error('The runtime was downloaded, but selecting it could not be confirmed. Check the Codex CLI path in Settings.');
      } else if (await resolveClaudeCliExecutable() !== runtime.executable) throw new Error('Claude was updated, but CLAUDE_CLI_PATH still selects another runtime. Update that override and check again.');
      return { ...runtime, enabled: config.get<boolean>(`${provider}ModuleEnabled`, false), message: `${label(provider)} runtime updated and selected (${runtime.version}). Existing processes keep their current version; new Manager processes use this runtime. Check for updates to confirm the latest registry version, then refresh the model list.` };
    }
    let runtime = await inspectRuntime(provider);
    const reused = runtime.available;
    if (!runtime.available) {
      const installed = await (provider === 'antigravity' ? installManagedAntigravityCli(signal) :
        provider === 'claude' ? installManagedClaudeCli() : installManagedCodexCli());
      runtime = await verifyRuntime(provider, installed);
    }
    signal.throwIfAborted();
    if (revision !== store?.get('runtime', `${provider}-module-intent`)) throw new Error('Module settings changed during setup. The runtime was kept, but the module was not enabled. Review Settings before retrying.');
    const config = getCodexManagerConfiguration();
    await updateConfigurationBatch(config, [['cliIntegrationEnabled', true], [`${provider}ModuleEnabled`, true]]);
    if (!config.get<boolean>(`${provider}ModuleEnabled`, false)) throw new Error(`${label(provider)} was verified, but enabling the module was not confirmed. Refresh Settings before retrying.`);
    return { ...runtime, enabled: true, message: `${label(provider)} module enabled. ${reused ? 'Existing runtime verified and reused.' : 'Runtime downloaded separately and verified.'} Sign in on this host if needed, then refresh the model list.` };
  }, { waitMs: 2_000 }).finally(() => pending.delete(provider));
  pending.set(provider, { operation, task: setup });
  return setup;
}

async function inspectRuntime(provider: Provider): Promise<WorkspaceRuntime> {
  let executable: string | undefined;
  if (provider === 'claude') executable = await waitWithin(resolveClaudeCliExecutable(), 2_000, 'Claude detection timed out. Retry before downloading.');
  else if (provider === 'antigravity') executable = await waitWithin(resolveAntigravityCli(), 2_000, 'Antigravity detection timed out. Retry before installing.');
  else {
    try {
      const cli = await waitWithin(resolveCodexCliExecutable(), 5_000, 'Codex detection timed out. Retry before downloading.');
      if (cli.shell) throw new Error('The Codex launcher requires a shell. Set CODEX_CLI_PATH to its native executable or JavaScript entry before enabling it.');
      executable = cli.prefixArgs[0] ?? cli.command;
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('Codex CLI was not found on this PC.')) throw error;
    }
  }
  return executable ? verifyRuntime(provider, executable) : { provider, available: false, message: `${label(provider)} was not found on this host. Enable the module to install it separately.` };
}

async function verifyRuntime(provider: Provider, original: string): Promise<WorkspaceRuntime> {
  const executable = provider === 'codex' ? await resolveCodexNpmBinary(original) : original;
  const script = /\.(?:c?js|mjs)$/i.test(executable);
  const env = { ...process.env };
  if (script) env['ELECTRON_RUN_AS_NODE'] = '1';
  else delete env['ELECTRON_RUN_AS_NODE'];
  const version = await new Promise<string>((resolve, reject) => execFile(script ? process.execPath : executable, [...(script ? [executable] : []), '--version'], {
    windowsHide: true, timeout: 5_000, maxBuffer: 128 * 1024, env
  }, (error, stdout) => {
    if (error) reject(new Error(`${label(provider)} could not be verified. Setup did not enable the module. ${error.message}`, { cause: error }));
    else if (!/\d+\.\d+\.\d+/.test(stdout)) reject(new Error(`${label(provider)} returned no recognizable version. Check its installation before retrying.`));
    else resolve(stdout.trim());
  }));
  const command = script ? `node ${quote(executable)}` : `${process.platform === 'win32' ? '& ' : ''}${quote(executable)}`;
  return { provider, available: true, executable, version, loginCommand: `${command} ${provider === 'claude' ? 'auth login' : 'login'}`, message: `${label(provider)} verified on this host (${version}). Sign-in may still be required.` };
}
