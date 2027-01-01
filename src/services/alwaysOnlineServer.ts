import { installRelayStartup, removeRelayStartup, resolveNodeExecutable } from "../utils/relayStartup";
import { getCodexManagerConfiguration } from "../infrastructure/config/extensionSettings";
import * as crypto from "crypto";
import * as fs from "fs/promises";
import * as http from "http";
import * as path from "path";
import { spawn, type ChildProcess } from "child_process";
import * as vscode from "vscode";
import type { EncryptedSyncManager } from "./encryptedSync";
import { getCodexManagerStorageRoot } from "../utils/storageRoot";
import { deleteSqliteStateFile, readSqliteStateFile, sqliteStoreForFile, writeSqliteStateFile } from "../storage/sqliteState";
import { recordPersistentEvent } from "../utils/persistentLog";
import { runCrossWindowExclusive, CrossWindowOperationBusyError } from '../utils/crossWindowOperations';
import { recordHostLifecycle } from './hostLifecycle';

const STARTUP_OPERATION = 'host:windows-startup';

function formatSystemStartupRegistrationError(error: unknown): Error {
  const original = error instanceof Error ? error : new Error(String(error));
  if (process.platform !== 'win32' || !/Windows Task Scheduler|Task Scheduler|Run the Manager host as administrator/i.test(original.message)) return original;
  const instruction = vscode.env.appHost === 'node'
    ? 'Open PowerShell as Administrator and run `codex-manager --restart`, then retry Verify and enable.'
    : 'Close VS Code, reopen it using Run as administrator, then retry Verify and enable.';
  return new Error(`Windows startup registration needs administrator access. ${instruction}`);
}

/** Reuses the normal dashboard port; the detached relay takes over when the
 * VS Code-managed server releases it. */
export const ALWAYS_ONLINE_RELAY_PORT = 39875;
const CONFIG_FILE = "always-online-relay.json";
const PID_FILE = "always-online-relay.pid";
const SECRET_KEY = "codexManager.webDashboard.alwaysOnlineAdminToken.v1";
const LOCAL_HOST_KEY_SECRET = "codexManager.webDashboard.alwaysActiveHostKey.v1";

type RelayConfig = { port: number; mode?: "relay" | "node"; hostKey: string; adminToken: string; pidPath: string; modulePaths: string[]; claimRegistryPath?: string; workspaceStoragePath?: string };
type PreparedRelay = RelayConfig & {
  executable: string;
  configPath: string;
  scriptTarget: string;
  launchArgs?: string[];
  previousKey?: string;
  previousAdminToken?: string;
};
type RelayConfigurationResult = "started" | "already-running" | "stopped" | "paused" | "waiting-for-configuration";

export class AlwaysOnlineServer implements vscode.Disposable {
  private child: ChildProcess | undefined;
  private childLaunchError: Error | undefined;
  private sessionActive = false;
  private preparedRelay: PreparedRelay | undefined;
  private waitingForConfiguration = false;
  private verifiedConfiguration: string | undefined;
  private applying: Promise<RelayConfigurationResult> | undefined;
  private disposed = false;
  private startupWarning: string | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly encryptedSync?: EncryptedSyncManager,
    private readonly isConfiguredHostLocal: () => Promise<boolean> = () => Promise.resolve(false)
  ) {}

  applyConfiguration(): Promise<RelayConfigurationResult> {
    if (this.disposed) return Promise.resolve("stopped");
    if (this.applying) return this.applying;
    const task = (async () => {
      for (;;) {
        const configuration = this.settingsKey();
        try {
          const result = await this.applyConfigurationInternal();
          if (this.disposed || configuration === this.settingsKey()) return result;
        } catch (error) {
          if (this.disposed || configuration === this.settingsKey()) throw error;
        }
      }
    })().finally(() => { if (this.applying === task) this.applying = undefined; });
    this.applying = task;
    return task;
  }

  private async applyConfigurationInternal(): Promise<RelayConfigurationResult> {
    const configuration = this.configurationKey();
    let enabled = false;
    try { enabled = !!configuration && await this.isConfiguredHostLocal(); }
    catch (error) { console.debug("[codexManager] tunnel host check deferred", error); }
    if (this.disposed || configuration !== this.configurationKey()) { this.verifiedConfiguration = undefined; await this.stop(); return "stopped"; }
    this.verifiedConfiguration = enabled ? configuration : undefined;
    if (!enabled) {
      this.waitingForConfiguration = false;
      await this.stop();
      return "stopped";
    }
    const hostKey = await this.encryptedSync?.getRealtimeRelayKey() ?? await this.getLocalHostKey();
    if (this.disposed || configuration !== this.configurationKey()) { this.verifiedConfiguration = undefined; await this.stop(); return "stopped"; }
    if (!hostKey) {
      // A missing shared password must not leave a previously prepared relay armed.
      await this.stop();
      this.waitingForConfiguration = true;
      return "waiting-for-configuration";
    }
    this.waitingForConfiguration = false;
    if (this.sessionActive) {
      // Prepare everything needed for a synchronous detached handoff. VS Code
      // does not await Disposable.dispose(), so beginning this work from
      // dispose() is too late and can leave the shared dashboard port empty.
      await this.prepareRelay(hostKey);
      // Disposal may already have handed off while boot registration waited.
      if (this.disposed) return "stopped";
      if (configuration !== this.configurationKey()) { await this.stop(); return "stopped"; }
      return "paused";
    }
    return this.start(hostKey);
  }

  isWaitingForConfiguration(): boolean {
    return this.waitingForConfiguration;
  }

  async enableSystemStartup(): Promise<void> {
    if (process.platform !== 'win32' && process.platform !== 'darwin') throw new Error('Start with system currently requires Windows or macOS.');
    if (!getCodexManagerConfiguration().get<boolean>('webDashboardEnabled', false)) throw new Error('Enable Web Dashboard before setting up system startup.');
    await runCrossWindowExclusive(STARTUP_OPERATION, 'System startup setup', async () => {
      if (vscode.env.appHost === 'node') {
        // Register the configuration that actually launched this host. Preparing
        // a VS Code handoff here can rotate its token and stop the live dashboard.
        const configPath = process.env['CODEX_MANAGER_CONFIG_PATH'] ?? path.join(getCodexManagerStorageRoot(), CONFIG_FILE);
        const saved = await readPreviousRelayConfig(configPath);
        const port = Number(process.env['CODEX_MANAGER_PORT'] ?? ALWAYS_ONLINE_RELAY_PORT);
        if (saved?.mode !== 'node' || !saved.adminToken || saved.adminToken !== process.env['CODEX_MANAGER_ADMIN_TOKEN'] || saved.port !== port) {
          throw new Error('Restart standalone Manager with its saved configuration before enabling system startup.');
        }
        const script = path.join(this.context.extensionPath, 'tools', 'start-node.cjs');
        try {
          await fs.access(script);
          await installRelayStartup(configPath, script, await resolveNodeExecutable());
          await getCodexManagerConfiguration().update('alwaysActiveStartWithSystem', true, vscode.ConfigurationTarget.Global);
          recordPersistentEvent('info', 'node-host', 'System startup registration saved', { startWithSystem: true });
        } catch (error) {
          recordPersistentEvent('error', 'node-host', 'System startup registration failed', { startWithSystem: true }, error);
          throw formatSystemStartupRegistrationError(error);
        }
        return;
      }
      await this.prepareRelay(await this.getLocalHostKey(true), true);
    });
  }

  async enableWindowsStartup(): Promise<void> {
    if (process.platform !== 'win32' && process.platform !== 'darwin') throw new Error('Start with Windows currently requires Windows or macOS.');
    if (!getCodexManagerConfiguration().get<boolean>('webDashboardEnabled', false)) throw new Error('Enable Web Dashboard before setting up startup.');
    await runCrossWindowExclusive(STARTUP_OPERATION, 'Windows startup setup', async () => {
      if (vscode.env.appHost === 'node') {
        const configPath = process.env['CODEX_MANAGER_CONFIG_PATH'] ?? path.join(getCodexManagerStorageRoot(), CONFIG_FILE);
        const saved = await readPreviousRelayConfig(configPath);
        const port = Number(process.env['CODEX_MANAGER_PORT'] ?? ALWAYS_ONLINE_RELAY_PORT);
        if (saved?.mode !== 'node' || !saved.adminToken || saved.adminToken !== process.env['CODEX_MANAGER_ADMIN_TOKEN'] || saved.port !== port)
          throw new Error('Restart standalone Manager with its saved configuration before enabling Windows startup.');
        const script = path.join(this.context.extensionPath, 'tools', 'start-node.cjs');
        await fs.access(script);
        await installRelayStartup(configPath, script, process.execPath, true, 'login');
        await getCodexManagerConfiguration().update('alwaysActiveStartWithWindows', true, vscode.ConfigurationTarget.Global);
        return;
      }
      const config = getCodexManagerConfiguration();
      await config.update('alwaysActiveStartWithWindows', true, vscode.ConfigurationTarget.Global);
      try { await this.prepareRelay(await this.getLocalHostKey(true), true); }
      catch (error) {
        try { await config.update('alwaysActiveStartWithWindows', false, vscode.ConfigurationTarget.Global); } catch { /* Keep the registration error as the user-facing result. */ }
        throw formatSystemStartupRegistrationError(error);
      }
    });
  }

  async prepareForShutdown(): Promise<void> {
    if (this.preparedRelay && this.verifiedConfiguration === this.configurationKey()) return;
    await this.applyConfiguration();
  }

  /** Release the shared port while the VS Code dashboard is active. */
  async prepareForVscodeSession(): Promise<void> {
    this.sessionActive = true;
    try {
      const storage = getCodexManagerStorageRoot();
      const configPath = path.join(storage, CONFIG_FILE);
      const config = JSON.parse(sqliteStoreForFile(configPath) ? readSqliteStateFile(configPath) : await fs.readFile(configPath, "utf8")) as Partial<RelayConfig>;
      if (config.adminToken) {
        await waitForRelayShutdown(ALWAYS_ONLINE_RELAY_PORT, config.adminToken, path.join(storage, PID_FILE), config.mode ?? "relay");
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      // No previous relay is normal on first activation.
    }
  }

  async start(hostKey?: string): Promise<"started" | "already-running"> {
    const prepared = await this.prepareRelay(hostKey);
    if (this.disposed) { await this.stop(); throw new Error("Relay preparation stopped because this window closed."); }
    const existingPid = await readLivePid(prepared.pidPath);
    if (existingPid) {
      // A changed encrypted-sync passphrase changes the relay key; restart so
      // peers are not split across two authentication keys.
      if (prepared.previousKey === prepared.hostKey && prepared.previousAdminToken === prepared.adminToken && await hostIsHealthy(prepared.port, prepared.mode ?? "relay")) {
        return "already-running";
      }
      await waitForRelayShutdown(
        ALWAYS_ONLINE_RELAY_PORT,
        prepared.previousAdminToken ?? prepared.adminToken,
        prepared.pidPath,
        prepared.mode ?? "relay"
      );
    }
    if (await hostIsHealthy(prepared.port, prepared.mode ?? "relay")) {
      return "already-running";
    }
    if (this.disposed) { await this.stop(); throw new Error("Relay preparation stopped because this window closed."); }
    this.spawnPreparedRelay(prepared);
    const ready = await waitForHost(prepared.port, prepared.mode ?? "relay");
    if (!ready) {
      this.child = undefined;
      if (this.childLaunchError) throw this.childLaunchError;
      if (await portIsOccupied(prepared.port)) throw new Error("The detached host could not become ready because the dashboard port is occupied. Close the other host and retry.");
      throw new Error("The detached Node.js relay did not become ready on 127.0.0.1:39875.");
    }
    return "started";
  }

  async stop(): Promise<void> {
    const storage = getCodexManagerStorageRoot();
    const configPath = path.join(storage, CONFIG_FILE);
    let adminToken: string | undefined;
    try {
      adminToken = (JSON.parse(sqliteStoreForFile(configPath) ? readSqliteStateFile(configPath) : await fs.readFile(configPath, "utf8")) as Partial<RelayConfig>).adminToken;
    } catch (error) {
      if (sqliteStoreForFile(configPath) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      // A missing config means the relay was never enabled.
    }
    const pidPath = path.join(storage, PID_FILE);
    const shutdownTokens = new Set(
      [adminToken, this.preparedRelay?.previousAdminToken].filter((value): value is string => !!value)
    );
    for (const token of shutdownTokens) {
      await waitForRelayShutdown(ALWAYS_ONLINE_RELAY_PORT, token, pidPath, this.preparedRelay?.mode ?? "relay");
      if (!(await readLivePid(pidPath)) && !(await hostIsHealthy(ALWAYS_ONLINE_RELAY_PORT, this.preparedRelay?.mode ?? "relay"))) {
        break;
      }
    }
    this.child = undefined;
    this.preparedRelay = undefined;
    await removeStartupLauncher(this.context);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sessionActive = false;
    if (
      this.preparedRelay &&
      this.verifiedConfiguration !== undefined && this.verifiedConfiguration === this.configurationKey() &&
      (this.preparedRelay.mode !== "node" || getCodexManagerConfiguration().get<boolean>("alwaysActive", false))
    ) {
      // Disposable.dispose() is synchronous. Spawn the already-prepared relay
      // before the extension host exits; it retries the bind until the Web
      // Dashboard releases the shared port.
      this.spawnPreparedRelay(this.preparedRelay);
    }
  }

  private configurationKey(): string | undefined {
    const config = getCodexManagerConfiguration();
    const domain = config.get<string>("cloudflaredDomain", "").trim();
    const alwaysActive = config.get<boolean>("alwaysActive", false);
    const startWithSystem = config.get<boolean>("alwaysActiveStartWithSystem", false);
    const startWithWindows = config.get<boolean>("alwaysActiveStartWithWindows", false);
    const dashboardEnabled = config.get<boolean>("webDashboardEnabled", false);
    const crossSystemEnabled = config.get<boolean>("webSocketServerEnabled", false);
    // Always Active is a local standalone host. Keep it independent from the
    // optional cross-system relay toggle so VS Code can hand off the local
    // dashboard when WS Cross System is disabled.
    if (dashboardEnabled && (alwaysActive || startWithSystem || startWithWindows)) return JSON.stringify(["local", "node", alwaysActive]);
    return dashboardEnabled && crossSystemEnabled && domain
      ? JSON.stringify([domain, "relay"]) : undefined;
  }

  private settingsKey(): string {
    const config = getCodexManagerConfiguration();
    return JSON.stringify([this.configurationKey(), config.get<boolean>("alwaysActiveStartWithWindows", false), config.get<boolean>("alwaysActiveStartWithSystem", false)]);
  }

  private async getLocalHostKey(requested = false): Promise<string | undefined> {
    const config = getCodexManagerConfiguration();
    if (!requested && !config.get<boolean>("alwaysActive", false) && !config.get<boolean>("alwaysActiveStartWithWindows", false) && !config.get<boolean>("alwaysActiveStartWithSystem", false)) return undefined;
    let key = await this.context.secrets.get(LOCAL_HOST_KEY_SECRET);
    if (!key) {
      key = crypto.randomBytes(32).toString("base64url");
      await this.context.secrets.store(LOCAL_HOST_KEY_SECRET, key);
    }
    return key;
  }

  private async prepareRelay(preparedHostKey?: string, enableStartup = false): Promise<PreparedRelay> {
    const hostKey = preparedHostKey ?? (await this.encryptedSync?.getRealtimeRelayKey());
    if (!hostKey) {
      throw new Error("Configure the shared dashboard password and enable WS Cross System before starting the relay.");
    }
    const storage = getCodexManagerStorageRoot();
    await fs.mkdir(storage, { recursive: true });
    const previousConfig = await readPreviousRelayConfig(path.join(storage, CONFIG_FILE));
    const storedAdminToken = await this.context.secrets.get(SECRET_KEY);
    let adminToken = storedAdminToken;
    if (!adminToken || isLegacyRelayAdminToken(adminToken)) {
      const replacement = createRelayAdminToken();
      try {
        await this.context.secrets.store(SECRET_KEY, replacement);
        adminToken = replacement;
      } catch (error) {
        if (!adminToken) {
          throw error;
        }
        // Keep an existing relay usable if Secret Storage cannot persist the
        // rotation. Retry on the next preparation instead of losing the key.
        console.warn("[codexManager] relay admin token rotation failed", error);
        void vscode.window.showWarningMessage(
          "The relay admin token could not be rotated. Retry after Secret Storage is available."
        );
      }
    }
    const pidPath = path.join(storage, PID_FILE);
    if (previousConfig?.adminToken && previousConfig.adminToken !== adminToken) {
      // Keep the old config on disk until the old process has exited. If the
      // host crashes after Secret Storage rotates, the next startup can still
      // authenticate shutdown with the previous config token.
      await waitForRelayShutdown(ALWAYS_ONLINE_RELAY_PORT, previousConfig.adminToken, pidPath, previousConfig.mode ?? "relay");
      if ((await readLivePid(pidPath)) || (await hostIsHealthy(ALWAYS_ONLINE_RELAY_PORT, previousConfig?.mode ?? "relay"))) {
        throw new Error("The previous relay did not stop; its admin token was not rotated on disk.");
      }
    }
    const settings = getCodexManagerConfiguration();
    const mode: "relay" | "node" = enableStartup || settings.get<boolean>("alwaysActive", false) || settings.get<boolean>("alwaysActiveStartWithWindows", false) || settings.get<boolean>("alwaysActiveStartWithSystem", false) ? "node" : "relay";
    const { configPath, scriptTarget, launchArgs } = await this.prepareRelayFiles(mode, storage);
    const executable = await resolveNodeExecutable();
    const prepared: PreparedRelay = {
      executable,
      port: ALWAYS_ONLINE_RELAY_PORT,
      mode,
      hostKey,
      adminToken,
      pidPath,
      modulePaths: [this.context.extensionUri.fsPath, path.join(this.context.extensionUri.fsPath, "node_modules")],
      configPath,
      scriptTarget,
      launchArgs,
      previousKey: previousConfig?.hostKey,
      previousAdminToken: previousConfig?.adminToken
    };
    const config: RelayConfig = {
      port: prepared.port,
      mode: prepared.mode,
      hostKey: prepared.hostKey,
      adminToken: prepared.adminToken,
      pidPath: prepared.pidPath,
      modulePaths: prepared.modulePaths,
      workspaceStoragePath: this.context.storageUri?.fsPath,
      claimRegistryPath: path.join(storage, "account-claim-authority.json")
    };
    if (this.disposed) throw new Error("Background host preparation stopped because this window closed.");
    if (sqliteStoreForFile(configPath)) writeSqliteStateFile(configPath, JSON.stringify(config));
    else await fs.writeFile(configPath, JSON.stringify(config), { encoding: "utf8", mode: 0o600 });
    if (this.disposed) throw new Error("Background host preparation stopped because this window closed.");
    // Startup-task registration is optional boot automation. Record the
    // prepared host first so a slow or unavailable scheduler cannot prevent
    // the normal VS Code shutdown handoff.
    this.preparedRelay = prepared;
    let startWithSystem = enableStartup;
    let startWithWindows = false;
    try {
      await runCrossWindowExclusive(STARTUP_OPERATION, 'System startup setup', async () => {
        const config = getCodexManagerConfiguration();
        startWithSystem = enableStartup || config.get<boolean>('alwaysActiveStartWithSystem', false);
        startWithWindows = config.get<boolean>('alwaysActiveStartWithWindows', false);
        await installRelayStartup(configPath, scriptTarget, executable, startWithSystem);
        if (startWithWindows) await installRelayStartup(configPath, scriptTarget, executable, true, 'login');
        else await removeRelayStartup(configPath, 'login');
        if (enableStartup) await config.update('alwaysActiveStartWithSystem', true, vscode.ConfigurationTarget.Global);
      }, { background: !enableStartup });
      this.startupWarning = undefined;
      recordPersistentEvent("info", "node-host", startWithSystem || startWithWindows ? "System startup registration saved" : "System startup registration removed", {
        configPath, scriptTarget, executable, startWithSystem, startWithWindows
      });
    } catch (error) {
      if (!enableStartup && error instanceof CrossWindowOperationBusyError) return prepared;
      if (!enableStartup && !startWithSystem && !startWithWindows) {
        this.startupWarning = undefined;
        recordPersistentEvent('warning', 'node-host', 'Startup removal could not inspect an older registration; startup remains disabled', undefined, error);
        return prepared;
      }
      if (startWithSystem && !enableStartup) {
        try { await getCodexManagerConfiguration().update('alwaysActiveStartWithSystem', false, vscode.ConfigurationTarget.Global); }
        catch (updateError) { recordPersistentEvent('error', 'node-host', 'Failed to reset unverified system startup setting', undefined, updateError); }
      }
      recordPersistentEvent("error", "node-host", "System startup registration failed", {
        configPath, scriptTarget, executable, startWithSystem, startWithWindows
      }, error);
      const displayError = formatSystemStartupRegistrationError(error);
      if (enableStartup) throw displayError;
      const message = `Start with system could not ${startWithSystem ? "register startup. On Windows, run the Manager host (VS Code or standalone Node.js) as administrator; on macOS, use your signed-in user account without sudo, then retry" : "remove startup; it may still start at boot or sign-in"}. Always Active can still keep the host running after VS Code closes. ${displayError.message}`;
      if (message !== this.startupWarning) {
        this.startupWarning = message;
        void vscode.window.showWarningMessage(message);
      }
    }
    return prepared;
  }

  private spawnPreparedRelay(prepared: PreparedRelay): void {
    const node = prepared.executable;
    this.childLaunchError = undefined;
    // A VS Code window can itself have been launched from a standalone host,
    // a test runner, or a shell with old Manager variables. Those values must
    // not override the configuration prepared for this handoff.
    const environment = { ...process.env };
    for (const key of ["CODEX_MANAGER_BUILD_LAUNCH", "CODEX_MANAGER_BUILD_PREFLIGHT", "CODEX_MANAGER_HANDOFF", "CODEX_MANAGER_WORKSPACE_STORAGE"])
      delete environment[key];
    environment["CODEX_MANAGER_CONFIG_PATH"] = prepared.configPath;
    environment["CODEX_MANAGER_STORAGE_ROOT"] = path.dirname(prepared.configPath);
    environment["CODEX_MANAGER_PORT"] = String(prepared.port);
    environment["CODEX_MANAGER_ADMIN_TOKEN"] = prepared.adminToken;
    environment["CODEX_MANAGER_PID_FILE"] = prepared.pidPath;
    if (prepared.mode === "node") environment["CODEX_MANAGER_HANDOFF"] = "1";
    this.child = spawn(node, [prepared.scriptTarget, ...(prepared.launchArgs ?? [])], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: { ...environment, ELECTRON_RUN_AS_NODE: node === process.execPath ? "1" : process.env["ELECTRON_RUN_AS_NODE"] }
    });
    recordPersistentEvent("info", "node-host", "Background host handoff requested", { mode: prepared.mode, pid: this.child.pid, executable: node });
    void recordHostLifecycle(this.context, 'handoff-requested').catch(error => console.warn('[codexManager] handoff close marker could not be saved', error));
    this.child.on("error", (error) => {
      this.childLaunchError = error;
      console.warn("[codexManager] detached relay could not launch", error);
    });
    this.child.unref();
  }

  private async prepareRelayFiles(mode: "relay" | "node", storage: string): Promise<{ configPath: string; scriptTarget: string; launchArgs: string[] }> {
    await fs.mkdir(storage, { recursive: true });
    const configPath = path.join(storage, CONFIG_FILE);
    if (mode === "node") return { configPath, scriptTarget: path.join(this.context.extensionUri.fsPath, "tools", "start-node.cjs"), launchArgs: ["--config", configPath] };
    return { configPath, scriptTarget: path.join(this.context.extensionUri.fsPath, "tools", "always-online-server.js"), launchArgs: [configPath] };
  }
}

async function readPreviousRelayConfig(configPath: string): Promise<Partial<RelayConfig> | undefined> {
  try {
    return JSON.parse(sqliteStoreForFile(configPath) ? readSqliteStateFile(configPath) : await fs.readFile(configPath, "utf8")) as Partial<RelayConfig>;
  } catch (error) {
    if (sqliteStoreForFile(configPath) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

export function createRelayAdminToken(): string {
  let token: string;
  // Random hyphens can resemble the old timestamp/random/hostname format.
  do { token = crypto.randomBytes(32).toString("base64url"); } while (isLegacyRelayAdminToken(token));
  return token;
}

export function isLegacyRelayAdminToken(token: string): boolean {
  return token.length < 43 || /^[0-9a-z]{7,12}-[0-9a-z]{4,13}-.+$/i.test(token);
}

function relayIsHealthy(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (healthy: boolean): void => { clearTimeout(deadline); resolve(healthy); };
    const deadline = setTimeout(() => { request.destroy(); finish(false); }, 800);
    const request = http.get({ host: "127.0.0.1", port, path: "/health", timeout: 800 }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        if (body.length <= 4096) body += chunk;
      });
      response.once("end", () => finish(isAlwaysOnlineRelayHealthResponse(response.statusCode, body)));
      response.once("error", () => finish(false));
      response.once("aborted", () => finish(false));
    });
    request.on("error", () => finish(false));
    request.on("timeout", () => {
      request.destroy();
      finish(false);
    });
  });
}

function nodeHostIsHealthy(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (healthy: boolean): void => { clearTimeout(deadline); resolve(healthy); };
    const deadline = setTimeout(() => { request.destroy(); finish(false); }, 800);
    const request = http.get({ host: "127.0.0.1", port, path: "/api/state", timeout: 800 }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        body += chunk;
        if (body.length > 8 * 1024 * 1024) { request.destroy(); finish(false); }
      });
      response.once("end", () => {
        try {
          const state = JSON.parse(body) as { accounts?: unknown; settings?: unknown; panelTitle?: unknown };
          finish(response.statusCode === 200 && Array.isArray(state.accounts) && !!state.settings && typeof state.panelTitle === "string");
        } catch { finish(false); }
      });
      response.once("error", () => finish(false));
      response.once("aborted", () => finish(false));
    });
    request.on("error", () => finish(false));
    request.on("timeout", () => { request.destroy(); finish(false); });
  });
}

function hostIsHealthy(port: number, mode: "relay" | "node"): Promise<boolean> {
  return mode === "node" ? nodeHostIsHealthy(port) : relayIsHealthy(port);
}

export function isAlwaysOnlineRelayHealthResponse(statusCode: number | undefined, body: string): boolean {
  if (statusCode !== 200 || body.length > 4096) return false;
  try {
    const payload = JSON.parse(body) as { ok?: unknown; service?: unknown; port?: unknown };
    return (
      payload.ok === true && payload.service === "codex-manager-relay" && payload.port === ALWAYS_ONLINE_RELAY_PORT
    );
  } catch {
    return false;
  }
}

function portIsOccupied(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (occupied: boolean): void => { clearTimeout(deadline); resolve(occupied); };
    const deadline = setTimeout(() => { request.destroy(); finish(true); }, 500);
    const request = http.get({ host: "127.0.0.1", port, path: "/health", timeout: 500 }, (response) => {
      response.resume();
      finish(true);
    });
    request.on("error", (error: NodeJS.ErrnoException) => finish(error.code !== "ECONNREFUSED"));
    request.on("timeout", () => {
      request.destroy();
      finish(true);
    });
  });
}

function waitForHost(port: number, mode: "relay" | "node"): Promise<boolean> {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const poll = () => {
      hostIsHealthy(port, mode)
        .then((ok) => {
          if (ok) resolve(true);
          else if (Date.now() - startedAt > 8_000) resolve(false);
          else setTimeout(poll, 150);
        })
        .catch(() => resolve(false));
    };
    poll();
  });
}

function requestShutdown(port: number, token: string): Promise<void> {
  return new Promise((resolve) => {
    const finish = (): void => { clearTimeout(deadline); resolve(); };
    const deadline = setTimeout(() => { request.destroy(); finish(); }, 1_000);
    const request = http.request(
      {
        host: "127.0.0.1",
        port,
        path: "/shutdown",
        method: "POST",
        headers: { "X-Codex-Admin": token, "X-Codex-Shutdown-Reason": "vscode-host-control" },
        timeout: 1_000
      },
      (response) => {
        response.resume();
        response.once("end", finish);
        response.once("error", finish);
        response.once("aborted", finish);
      }
    );
    request.on("error", finish);
    request.on("timeout", () => {
      request.destroy();
      finish();
    });
    request.end();
  });
}

async function removeStartupLauncher(context: vscode.ExtensionContext): Promise<void> {
  await runCrossWindowExclusive(STARTUP_OPERATION, 'System startup setup', async () => {
    if (!getCodexManagerConfiguration().get<boolean>('alwaysActiveStartWithSystem', false)) await removeRelayStartup();
  }, { background: true });
  void context;
}

async function clearStalePid(pidPath: string, expected: number): Promise<void> {
  const store = sqliteStoreForFile(pidPath);
  if (store) {
    store.transaction(() => {
      try { if (Number(readSqliteStateFile(pidPath).trim()) === expected) deleteSqliteStateFile(pidPath); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    });
  } else {
    try { if (Number((await fs.readFile(pidPath, "utf8")).trim()) === expected) await fs.unlink(pidPath); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
}

async function readLivePid(pidPath: string): Promise<number | undefined> {
  let value: number | undefined;
  const sqlitePid = sqliteStoreForFile(pidPath);
  try {
    const text = sqlitePid ? readSqliteStateFile(pidPath) : await fs.readFile(pidPath, "utf8");
    value = Number(text.trim());
    if (!Number.isInteger(value) || value <= 0) return undefined;
    process.kill(value, 0);
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM" && value) return value;
    if ((error as NodeJS.ErrnoException).code === "ESRCH" && value) {
      await clearStalePid(pidPath, value);
      return undefined;
    }
    if (sqlitePid && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return undefined;
  }
}

async function waitForRelayShutdown(port: number, token: string, pidPath: string, mode: "relay" | "node" = "relay"): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    const [pid, healthy] = await Promise.all([readLivePid(pidPath), hostIsHealthy(port, mode)]);
    if (!pid && !healthy) {
      return;
    }
    // A crashed host can leave its PID record behind. Do not wait on an
    // unrelated process when the dashboard port is already free.
    if (!healthy && !(await portIsOccupied(port))) {
      if (pid) await clearStalePid(pidPath, pid);
      return;
    }
    await requestShutdown(port, token);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The detached host did not confirm shutdown. Check the running host before retrying.");
}
