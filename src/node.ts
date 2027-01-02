/* eslint-disable @typescript-eslint/require-await -- Host adapters expose promise APIs over synchronous storage and cleanup. */
import { registerManagerUpdates } from './services/managerUpdate';
import { appendFileSync, readFileSync } from "node:fs";
import * as path from "path";
import * as vscode from "vscode";
import { initializeSqliteContextWithRetry } from "./storage/sqliteContext";
import { deleteSqliteStateFile, getSqliteStateStore, isSqliteBusy, readSqliteStateFile, writeSqliteStateFile } from "./storage/sqliteState";
import { AccountsRepository } from "./storage";
import { WebDashboardServer } from "./services/webDashboardServer";
import { configureCrossWindowOperationCoordinator } from "./utils/crossWindowOperations";
import { getCodexManagerStorageRoot } from "./utils/storageRoot";
import { disposePersistentLogging, registerPersistentLogging, recordPersistentEvent } from "./utils/persistentLog";
import { waitWithin } from "./utils/concurrency";
import { registerNodeBackgroundServices } from "./services/nodeBackgroundServices";
import { cancelCodexSessionAutoResume, prepareCodexSessionsForExtensionHostRestart } from "./services/codexSessionAutoResume";
import { disposeSessionRecording } from "./services/sessionRecording";
import { EncryptedSyncManager } from "./services/encryptedSync";
import { getCodexManagerConfiguration } from "./infrastructure/config/extensionSettings";
import { initializeCodexProxyEnvironment, disposeCodexProxyEnvironment } from "./infrastructure/config/proxyEnvironment";
import { startHostLifecycle, recordHostLifecycle } from './services/hostLifecycle';
import { observeSavedDesktopRecovery } from './services/codexDesktopRecovery';
import { getCodexHome } from './codex/authFile';
import { resolveMasterOfficeUsername } from './services/officeUsers';

function createMemento(): vscode.Memento {
  const values = new Map<string, unknown>();
  return {
    keys: () => [...values.keys()],
    get: <T>(key: string, fallback?: T) => values.has(key) ? values.get(key) as T : fallback,
    update: async (key: string, value: unknown) => { if (value === undefined) values.delete(key); else values.set(key, value); }
  };
}

function createContext(): vscode.ExtensionContext {
  const extensionRoot = path.resolve(__dirname, "..");
  const uri = vscode.Uri.file(extensionRoot);
  const packageJSON = JSON.parse(readFileSync(path.join(extensionRoot, "package.json"), "utf8")) as Record<string, unknown>;
  return {
    extensionUri: uri,
    extension: { packageJSON, extensionUri: uri },
    extensionPath: extensionRoot,
    storageUri: vscode.Uri.file(process.env["CODEX_MANAGER_WORKSPACE_STORAGE"] ?? process.env["CODEX_MANAGER_STORAGE_ROOT"] ?? extensionRoot),
    globalState: createMemento(),
    workspaceState: createMemento(),
    secrets: undefined,
    subscriptions: []
  } as unknown as vscode.ExtensionContext;
}

export async function startNodeHost(): Promise<void> {
  const preflight = process.env['CODEX_MANAGER_BUILD_PREFLIGHT'] === '1';
  const context = await initializeSqliteContextWithRetry(createContext());
  const repo = new AccountsRepository(context);
  const sync = new EncryptedSyncManager(context, repo);
  repo.setAccountSwitchCoordinator(sync);
  const dashboard = new WebDashboardServer(context, repo, sync, { failOnAddressInUse: true, preflight });
  const pidFile = process.env["CODEX_MANAGER_PID_FILE"];
  let ownsDashboard = false;
  let closing: Promise<void> | undefined;
  const shutdown = (): Promise<void> => closing ??= (async () => {
    recordPersistentEvent("info", "node-host", "Standalone shutdown started", { pid: process.pid });
    void recordHostLifecycle(context, 'closing').catch(error => console.warn('[codexManager] standalone shutdown start could not be recorded', error));
    dashboard.prepareForShutdown();
    cancelCodexSessionAutoResume("Standalone is shutting down.");
    if (ownsDashboard && !preflight) {
      const controller = new AbortController();
      try {
        await waitWithin(prepareCodexSessionsForExtensionHostRestart(context, true, undefined, undefined, controller.signal),
          5_000, "Standalone recovery capture timed out. The previous snapshot was retained.", controller.signal);
        recordPersistentEvent("info", "node-host", "Standalone shutdown recovery saved");
      } catch (error) {
        recordPersistentEvent("warning", "node-host", "Standalone shutdown recovery could not be confirmed; previous snapshot retained", undefined, error);
      } finally { controller.abort(); }
    }
    await dashboard.stop();
    dashboard.dispose();
    sync.dispose();
    disposeCodexProxyEnvironment();
    for (const subscription of context.subscriptions) subscription.dispose();
    disposeSessionRecording();
    if (ownsDashboard) {
      await waitWithin(repo.flush(), 1_500, "Final account save did not finish before shutdown.")
        .catch(error => recordPersistentEvent("warning", "node-host", "Standalone shutdown could not confirm the final account save", undefined, error));
    }
    repo.dispose();
    if (pidFile) getSqliteStateStore()?.transaction(() => {
      try { if (readSqliteStateFile(pidFile) === String(process.pid)) deleteSqliteStateFile(pidFile); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    });
    await waitWithin(recordHostLifecycle(context, 'closed'), 500, 'Standalone shutdown completion log was not confirmed.')
      .catch(error => console.warn('[codexManager] standalone shutdown completion could not be recorded', error));
    await disposePersistentLogging(true);
    getSqliteStateStore()?.close();
  })().catch(async error => {
    await waitWithin(recordHostLifecycle(context, 'failed', error), 500, 'Standalone shutdown failure log was not confirmed.')
      .catch(logError => console.warn('[codexManager] standalone shutdown failure could not be recorded', logError));
    await waitWithin(disposePersistentLogging(true), 500, 'Standalone failure logs did not finish saving.').catch(() => undefined);
    throw error;
  });
  const exit = (): void => {
    if (process.connected) process.send?.({ type: 'codex-manager-stopping' });
    void shutdown().then(() => process.exit(0), error => { console.error("[codexManager] Node shutdown failed", error); process.exit(1); });
  };
  process.once("SIGINT", exit);
  process.once("SIGTERM", exit);
  try {
    await waitWithin(registerPersistentLogging(context), 2_000, "Standalone diagnostics initialization timed out.").catch(error => console.warn("[codexManager] standalone diagnostics unavailable", error));
    recordPersistentEvent("info", "node-host", "Standalone startup started", { pid: process.pid });
    void startHostLifecycle(context, 'node').catch(error => console.warn('[codexManager] standalone close tracking could not initialize', error));
    await configureCrossWindowOperationCoordinator(getCodexManagerStorageRoot());
    await resolveMasterOfficeUsername();
    await initializeCodexProxyEnvironment().catch(error => console.warn("[codexManager] standalone provider connection settings failed:", error));
    await repo.init();
    const deadline = Date.now() + 8_000;
    const handoff = process.env["CODEX_MANAGER_HANDOFF"] === "1";
    if (!preflight && !handoff) {
      const config = getCodexManagerConfiguration();
      if (!config.get<boolean>("webDashboardEnabled", false)) {
        await config.update?.("webDashboardEnabled", true, vscode.ConfigurationTarget.Global);
      }
    }
    let waitingForStartup = false;
    for (;;) {
      try {
        await dashboard.start();
        if (!dashboard.isListening()) throw new Error("The standalone dashboard did not open its listening port. Enable Web Dashboard and retry startup.");
        ownsDashboard = true;
        break;
      }
      catch (error) {
        const portBusy = handoff && error instanceof Error && error.message.includes("already owned by another host");
        if (closing || Date.now() >= deadline || !portBusy && !isSqliteBusy(error)) throw error;
        if (!waitingForStartup) recordPersistentEvent("info", "node-host", portBusy ? "Waiting for the current dashboard host to release the port" : "Waiting for dashboard startup storage", { pid: process.pid });
        waitingForStartup = true;
        await new Promise(resolve => setTimeout(resolve, 150));
      }
    }
    // Replace an old record in one write once this process owns the port.
    if (pidFile) writeSqliteStateFile(pidFile, String(process.pid));
    if (!preflight) {
      let syncReady = false;
      void sync.start().then(() => { if (!closing) { syncReady = true; dashboard.publishLocalStateChange(); } })
        .catch(error => console.warn("[codexManager] standalone account claims could not initialize:", error));
      registerManagerUpdates(context);
      registerNodeBackgroundServices(context, repo, dashboard, id =>
        !getCodexManagerConfiguration().get<boolean>("encryptedSyncEnabled", false) || syncReady && sync.canAutomateAccount(id));
      try { observeSavedDesktopRecovery(getCodexHome()); }
      catch (error) { recordPersistentEvent("warning", "desktop-recovery", "Saved desktop monitoring could not restart", undefined, error); }
    }
    recordPersistentEvent("info", "node-host", "Standalone ready", { pid: process.pid, url: dashboard.getUrl(), version: (context.extension.packageJSON as { version: string }).version });
    appendStartupTrace("Standalone host ready", { pid: process.pid, url: dashboard.getUrl() });
  } catch (error) {
    recordPersistentEvent("error", "node-host", "Standalone startup failed", { pid: process.pid }, error);
    appendStartupTrace("Standalone host failed", { error: error instanceof Error ? error.stack || error.message : String(error) });
    await shutdown();
    process.removeListener("SIGINT", exit);
    process.removeListener("SIGTERM", exit);
    throw error;
  }
  console.log(`Codex Manager Node host listening at ${dashboard.getUrl()}`);
  if (process.send) process.send({ type: "codex-manager-ready", url: dashboard.getUrl() });
}

function appendStartupTrace(message: string, details?: Record<string, unknown>): void {
  try {
    const root = getCodexManagerStorageRoot();
    appendFileSync(path.join(root, "always-online-relay-startup.log"), `[${new Date().toISOString()}] ${message}${details ? ` ${JSON.stringify(details)}` : ""}\n`, { encoding: "utf8" });
  } catch {
    // Startup diagnostics must never mask the host result.
  }
}

if (require.main === module) {
  startNodeHost().catch((error) => {
    console.error(`[codexManager] Node host failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
