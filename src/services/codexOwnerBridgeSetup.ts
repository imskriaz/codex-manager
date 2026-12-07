import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { bundledCodexCli } from './codexCliRuntime';
import { ownerBridgeDirectory } from './codexOwnerBridge';
import { resolveNodeExecutable } from '../utils/relayStartup';
import { runCrossWindowExclusive } from '../utils/crossWindowOperations';

/** An executable adapter keeps official Codex UI and dashboard on the same writer. */
export async function setupCodexOwnerBridge(context: vscode.ExtensionContext): Promise<boolean> {
  if (vscode.env.appHost === 'node') return false;
  return runCrossWindowExclusive('codex:owner-bridge-setup', 'Connect the Codex owner', () => install(context), { waitMs: 500 });
}

export async function openConnectedCodexDesktop(extensionPath: string): Promise<string> {
  if (process.platform !== 'win32') throw new Error('Connected ChatGPT desktop launch is currently available on Windows.');
  return runCrossWindowExclusive('codex:desktop-owner-launch', 'Open connected ChatGPT desktop', async () => {
    const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
      "$app = Get-AppxPackage -Name 'OpenAI.Codex' | Select-Object -First 1",
      "if (!$app) { return }",
      "$exe = Join-Path $app.InstallLocation 'app\\ChatGPT.exe'",
      "$running = Get-Process -Name ChatGPT -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq (Get-Process -Id $PID).SessionId -and $_.Path -eq $exe }",
      'if ($running) { "running" } else { $exe }'
    ].join('\n')], { windowsHide: true, timeout: 5_000, maxBuffer: 16 * 1024 });
    const executable = stdout.trim();
    if (executable === 'running') throw new Error('ChatGPT desktop is already open. Quit it when its work finishes, then open it through Codex Manager.');
    if (!path.isAbsolute(executable)) throw new Error('Install ChatGPT desktop for Windows before opening a connected window.');
    const alias = path.join(process.env['LOCALAPPDATA'] ?? '', 'Microsoft', 'WindowsApps', 'chatgpt-desktop.exe');
    if (!path.isAbsolute(alias))
      throw new Error('Enable the ChatGPT desktop app execution alias in Windows Settings, then retry.');
    await launchConnectedCodexDesktop(extensionPath, executable, alias);
    return 'ChatGPT desktop is connected. Open a chat there, then refresh the same conversation in the browser to steer it.';
  }, { waitMs: 500 });
}

async function launchConnectedCodexDesktop(extensionPath: string, executable: string, alias: string): Promise<void> {
  const directory = ownerBridgeDirectory();
  const cli = path.join(path.dirname(executable), 'resources', 'codex.exe');
  const launcher = await installCodexOwnerLauncher(extensionPath, path.join(directory, 'desktop'), cli, undefined, directory);
  const launchId = randomUUID();
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_CLI_PATH: launcher, CODEX_MANAGER_DESKTOP_LAUNCH_ID: launchId };
  delete env['ELECTRON_RUN_AS_NODE'];
  // VS Code can use a private account home. Desktop keeps its usual profile.
  delete env['CODEX_HOME'];
  delete env['CODEX_ELECTRON_USER_DATA_PATH'];
  const child = spawn(alias, [], { env, detached: true, stdio: 'ignore' });
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', error => reject(new Error('Windows could not start ChatGPT desktop. Check that its app execution alias is enabled.', { cause: error })));
  });
  child.unref();
  const deadline = Date.now() + 35_000;
  do {
    const names = await fs.readdir(directory);
    for (const name of names.filter(name => /^\d+\.json$/.test(name))) {
      const record = await fs.readFile(path.join(directory, name), 'utf8')
        .then(value => JSON.parse(value) as { launchId?: string }, () => undefined).catch(() => undefined);
      if (record?.launchId === launchId) return;
    }
    // Windows can hand off startup from the first process to the app.
    if (child.exitCode !== null && child.exitCode !== 0) break;
    await delay(200);
  } while (Date.now() < deadline);
  throw new Error('ChatGPT desktop did not confirm the Manager connection. Check that it is open and signed in. Quit the app before retrying the connected launch.');
}

async function install(context: vscode.ExtensionContext): Promise<boolean> {
  const extension = vscode.extensions.getExtension('openai.chatgpt');
  if (!extension || vscode.env.remoteName === 'wsl' || vscode.workspace.getConfiguration('chatgpt').get('runCodexInWindowsSubsystemForLinux', false)) return false;
  const root = ownerBridgeDirectory();
  const config = vscode.workspace.getConfiguration('chatgpt');
  const current = config.get<string>('cliExecutable');
  const previous = await fs.readFile(path.join(root, 'owner.json'), 'utf8').then(value => JSON.parse(value) as { customCli?: string }).catch(() => undefined);
  const managed = current && path.resolve(path.dirname(current)).toLowerCase() === path.resolve(root).toLowerCase() && /^codex-owner(?:-[a-f0-9]{16})?(?:\.exe)?$/i.test(path.basename(current));
  const customCli = current && !managed ? current : previous?.customCli;
  const cli = customCli || bundledCodexCli(extension.extensionPath);
  const launcher = await installCodexOwnerLauncher(context.extensionPath, root, cli, customCli);
  if (current === launcher) return false;
  await config.update('cliExecutable', launcher, vscode.ConfigurationTarget.Global);
  return true;
}

export async function installCodexOwnerLauncher(extensionPath: string, root: string, cli: string, customCli?: string, discoveryDirectory = root): Promise<string> {
  const source = path.join(extensionPath, 'tools', 'codex-owner-launcher.cs');
  const revision = process.platform === 'win32' ? createHash('sha256').update(await fs.readFile(source)).digest('hex').slice(0, 16) : undefined;
  // A running Windows executable cannot be replaced. Select a new source revision instead.
  const launcher = path.join(root, revision ? `codex-owner-${revision}.exe` : 'codex-owner');
  await fs.access(cli);
  const node = await resolveNodeExecutable();
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const script = path.join(root, 'codex-owner-bridge.cjs');
  await fs.copyFile(path.join(extensionPath, 'tools', 'codex-owner-bridge.cjs'), script);
  await fs.writeFile(path.join(root, 'owner.json'), JSON.stringify({ cli, ...(customCli ? { customCli } : {}), ...(discoveryDirectory !== root ? { discoveryDirectory } : {}) }), { mode: 0o600 });
  if (process.platform === 'win32') {
    await fs.writeFile(path.join(root, 'launcher.txt'), [node, script].join('\n'), { mode: 0o600 });
    if (!await fs.stat(launcher).then(() => true, () => false)) {
      const temporary = path.join(root, `launcher-${randomUUID()}.exe`);
      const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;
      try {
        await new Promise<void>((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Add-Type -Path ${quote(source)} -OutputAssembly ${quote(temporary)} -OutputType ConsoleApplication`], { windowsHide: true, timeout: 15_000 }, error => error ? reject(new Error('Codex owner launcher could not be built.', { cause: error })) : resolve()));
        await fs.rename(temporary, launcher);
      } finally { await fs.rm(temporary, { force: true }); }
    }
  } else {
    const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
    await fs.writeFile(launcher, `#!/bin/sh\nexec ${quote(node)} ${quote(script)} ${quote(path.join(root, 'owner.json'))} "$@"\n`, { mode: 0o700 });
  }
  return launcher;
}
