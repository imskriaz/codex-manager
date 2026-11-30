import * as crypto from "crypto";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import * as zlib from "zlib";
import * as vscode from "vscode";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSyncEntry,
  decryptSyncPayload,
  EncryptedSyncManager,
  encryptSyncPayload,
  getEncryptedSyncSettingsFailure,
  mergeSyncAccountDeletions,
  mergeSyncAccounts,
  syncAccountsFingerprint,
  isEncryptedSyncRegistryOverrideEnabled,
  getSyncedAccountLeases,
  type SyncAccountEntry,
  type SyncAccountDeletion,
  type SyncPayload
} from "../src/services/encryptedSync";
import { createSyncAccountLease } from "../src/services/syncLeases";
import { createSyncAccountEnablement } from "../src/services/syncEnablementRegistry";
import {
  getTokenAutomationSnapshot,
  markTokenAutomationRefreshFailure
} from "../src/presentation/workbench/tokenAutomationState";
import * as coordination from "../src/utils/crossWindowOperations";
import * as persistentLog from "../src/utils/persistentLog";
import { removeTestDirectory } from "./testFilesystem";
import { configureSqliteStateStore, listSqliteStateFiles, readSqliteStateFile, SqliteStateStore } from "../src/storage/sqliteState";

const PASSPHRASE = "correct horse battery staple";

describe("encrypted account sync", () => {
  // This scenario performs several full-strength scrypt derivations, including password rotation.
  it.each([false, true])("coalesces backup bursts, skips authenticated unchanged files, and retries changed/missing/rotated storage (SQLite: %s)", async sqlite => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "codex-vault-performance-"));
    const store = sqlite ? await SqliteStateStore.open(path.join(directory, "manager.sqlite")) : undefined;
    configureSqliteStateStore(store);
    vi.spyOn(vscode.workspace, "getConfiguration").mockReturnValue({ get: (key: string, fallback?: unknown) => key === "encryptedSyncEnabled" ? false : fallback } as never);
    const secrets = new Map([["codexManager.encryptedSync.passphrase", PASSPHRASE]]);
    const state = new Map<string, unknown>();
    const context = {
      subscriptions: [],
      globalState: { get: (key: string, fallback?: unknown) => state.get(key) ?? fallback, update: async (key: string, value: unknown) => { state.set(key, value); }, setKeysForSync: vi.fn() },
      secrets: { get: async (key: string) => secrets.get(key) ?? "device-one", store: async (key: string, value: string) => { secrets.set(key, value); }, delete: async (key: string) => { secrets.delete(key); } }
    } as unknown as vscode.ExtensionContext;
    let entries = [createEntry("one", 100), createEntry("two", 200)];
    const repo = {
      invalidateCachedIndex: vi.fn(), listAccounts: vi.fn(async () => entries.map(entry => ({ id: entry.id, email: entry.email }))),
      exportSharedAccounts: vi.fn(async (ids: string[]) => entries.filter(entry => ids.includes(entry.id!))), flush: vi.fn()
    };
    const legacy = path.join(directory, "encrypted-accounts-vault.json");
    const file = path.join(directory, "accounts", "one@example.com.json");
    const read = () => sqlite ? Promise.resolve(readSqliteStateFile(file)) : fs.readFile(file, "utf8");
    const drain = (manager: EncryptedSyncManager) => (manager as unknown as { durableVaultWriteChain: Promise<void> }).durableVaultWriteChain;
    let manager = new EncryptedSyncManager(context, repo as never, legacy);
    try {
      await manager.start(); await drain(manager);
      const original = await read();
      manager.dispose(); manager = new EncryptedSyncManager(context, repo as never, legacy);
      await manager.start(); await drain(manager);
      expect(await read()).toBe(original);
      const exports = repo.exportSharedAccounts.mock.calls.length;
      for (let index = 0; index < 20; index++) manager.onVaultMutation("credentials-changed", ["one"]);
      for (let index = 0; index < 520; index++) manager.onVaultMutation("credentials-changed", [`queued-${index}`]);
      await drain(manager);
      expect(repo.exportSharedAccounts).toHaveBeenCalledTimes(exports + 1);
      expect(await read()).toBe(original);

      repo.exportSharedAccounts.mockResolvedValueOnce([]);
      manager.onVaultMutation("sync-configured"); await drain(manager);
      expect(await read()).toBe(original);
      manager.onVaultMutation("credentials-changed", ["one"]); await drain(manager);
      if (!sqlite) {
        const temporary = file + ".tmp-newer-interrupted";
        await fs.writeFile(temporary, await encryptSyncPayload(createPayload([createEntry("one", 900, "superseded-update")]), PASSPHRASE));
        await fs.utimes(file, new Date(1), new Date(1));
        manager.onVaultMutation("credentials-changed", ["one"]); await drain(manager);
        expect((await fs.stat(file)).mtimeMs).toBeGreaterThanOrEqual((await fs.stat(temporary)).mtimeMs);
        expect((await decryptSyncPayload(await read(), PASSPHRASE)).accounts[0]?.tokens?.refresh_token).toBe("refresh");
      }

      entries = [createEntry("one", 300, "new-refresh"), entries[1]!];
      const beforeFailure = repo.exportSharedAccounts.mock.calls.length;
      repo.exportSharedAccounts.mockRejectedValueOnce(Object.assign(new Error("storage full"), { code: "ENOSPC" }));
      manager.onVaultMutation("credentials-changed", ["one"]); await drain(manager);
      await vi.waitFor(() => expect(repo.exportSharedAccounts.mock.calls.length).toBeGreaterThan(beforeFailure + 1), { timeout: 5_000 });
      await drain(manager);
      expect((await decryptSyncPayload(await read(), PASSPHRASE)).accounts[0]?.tokens?.refresh_token).toBe("new-refresh");

      if (sqlite) { const { deleteSqliteStateFile } = await import("../src/storage/sqliteState"); deleteSqliteStateFile(file); }
      else await fs.unlink(file);
      manager.onVaultMutation("credentials-changed", ["one"]); await drain(manager);
      expect((await decryptSyncPayload(await read(), PASSPHRASE)).accounts[0]?.tokens?.refresh_token).toBe("new-refresh");
      const newPassword = "new confirmed shared password";
      let release!: () => void;
      const blocked = new Promise<void>(resolve => { release = resolve; });
      repo.exportSharedAccounts.mockImplementationOnce(async ids => { await blocked; return entries.filter(entry => ids.includes(entry.id!)); });
      const beforeRotation = repo.exportSharedAccounts.mock.calls.length;
      entries = [createEntry("one", 400, "rotated-refresh"), entries[1]!];
      manager.onVaultMutation("credentials-changed", ["one"]);
      await vi.waitFor(() => expect(repo.exportSharedAccounts.mock.calls.length).toBeGreaterThan(beforeRotation));
      expect(await manager.configure({ passphrase: newPassword, confirmation: newPassword, currentPassphrase: PASSPHRASE, deferSync: true })).toBe(true);
      release(); await drain(manager);
      expect(secrets.get("codexManager.encryptedSync.passphrase")).toBe(newPassword);
      await expect(decryptSyncPayload(await read(), newPassword)).resolves.toBeDefined();
      await expect(decryptSyncPayload(await read(), PASSPHRASE)).rejects.toThrow();
    } finally { manager.dispose(); configureSqliteStateStore(undefined); store?.close(); await removeTestDirectory(directory); }
  }, 90_000);

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it("retains pending mutations when another window recently synced", async () => {
    vi.spyOn(coordination, "runSharedMaintenance").mockResolvedValue({ ran: false });
    const manager = new EncryptedSyncManager({ subscriptions: [] } as never, {} as never);
    const pending = (manager as unknown as { pendingVaultMutationReasons: Set<string> }).pendingVaultMutationReasons;
    pending.add("account-added");
    await expect(manager.syncNow(false, false, false)).resolves.toBe(false);
    expect(pending.has("account-added")).toBe(true);
    manager.dispose();
  });
  it("shares first-time device identity creation and retries a failed secret read", async () => {
    const secrets = new Map<string, string>();
    let releaseRead: (() => void) | undefined;
    const firstRead = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    let reads = 0;
    const context = {
      secrets: {
        get: vi.fn(async (key: string) => {
          reads += 1;
          if (reads === 1) {
            await firstRead;
            throw new Error("Secret Storage unavailable");
          }
          return secrets.get(key);
        }),
        store: vi.fn(async (key: string, value: string) => {
          secrets.set(key, value);
        })
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);

    const failedFirst = manager.getPresenceDeviceId();
    const failedSecond = manager.getPresenceDeviceId();
    expect(context.secrets.get).toHaveBeenCalledTimes(1);
    releaseRead?.();
    await expect(failedFirst).rejects.toThrow("Secret Storage unavailable");
    await expect(failedSecond).rejects.toThrow("Secret Storage unavailable");

    const first = manager.getPresenceDeviceId();
    const second = manager.getPresenceDeviceId();
    expect(await first).toBe(await second);
    expect(context.secrets.get).toHaveBeenCalledTimes(2);
    expect(context.secrets.store).toHaveBeenCalledTimes(1);
    expect(await manager.getPresenceDeviceId()).toBe(await first);
    manager.dispose();
  });

  it("saves a shared password without silently enabling or starting encrypted sync", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" ? false : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: { get: vi.fn(() => undefined), update: vi.fn(async () => undefined), setKeysForSync: vi.fn() },
      secrets: {
        get: vi.fn(async () => undefined),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);
    const queue = vi.spyOn(manager, "queueBackgroundSync").mockImplementation(() => undefined);
    const sync = vi.spyOn(manager, "syncNow").mockResolvedValue(true);

    await expect(
      manager.configure({ passphrase: PASSPHRASE, confirmation: PASSPHRASE, deferSync: true })
    ).resolves.toBe(true);

    expect(context.secrets.store).toHaveBeenCalledWith("codexManager.encryptedSync.passphrase", PASSPHRASE);
    expect(queue).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
    manager.dispose();
  });

  it("requires the current password and re-encrypts the vault when rotating it", async () => {
    const oldPassword = "old shared password";
    const newPassword = "new shared password";
    const state = new Map<string, unknown>([
      ["codexManager.encryptedSync.v1", await encryptSyncPayload(createPayload([createEntry("one", 100)]), oldPassword)]
    ]);
    const secretValues = new Map<string, string>([["codexManager.encryptedSync.passphrase", oldPassword]]);
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string) => state.get(key) as T | undefined,
        update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) => secretValues.get(key)),
        store: vi.fn(async (key: string, value: string) => secretValues.set(key, value)),
        delete: vi.fn(async (key: string) => secretValues.delete(key))
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);

    await expect(
      manager.configure({ passphrase: newPassword, confirmation: newPassword, currentPassphrase: "incorrect" })
    ).resolves.toBe(false);
    await expect(
      decryptSyncPayload(state.get("codexManager.encryptedSync.v1") as string, oldPassword)
    ).resolves.toBeDefined();

    await expect(
      manager.configure({ passphrase: newPassword, confirmation: newPassword, currentPassphrase: oldPassword })
    ).resolves.toBe(true);
    await expect(
      decryptSyncPayload(state.get("codexManager.encryptedSync.v1") as string, newPassword)
    ).resolves.toBeDefined();
    await expect(
      decryptSyncPayload(state.get("codexManager.encryptedSync.v1") as string, oldPassword)
    ).rejects.toThrow();
    expect(context.secrets.delete).toHaveBeenCalledWith("codexManager.webDashboard.sessions.v1");
    expect(secretValues.get("codexManager.encryptedSync.passphrase")).toBe(newPassword);
    manager.dispose();
  });

  it("batches background writes without forcing a Settings Sync request", async () => {
    vi.useFakeTimers();
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: { get: vi.fn(() => undefined), update: vi.fn(async () => undefined), setKeysForSync: vi.fn() },
      secrets: {
        get: vi.fn(async () => undefined),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);
    const sync = vi.spyOn(manager, "syncNow").mockResolvedValue(true);

    manager.queueBackgroundSync(5 * 60 * 1000);
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 - 1);
    expect(sync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(sync).toHaveBeenCalledWith(false, false, false);
    manager.dispose();
  });

  it("uses an authenticated realtime publisher when VS Code Settings Sync is signed out", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    vi.mocked(vscode.window.showErrorMessage).mockClear();
    vi.mocked(vscode.commands.executeCommand).mockRejectedValueOnce(new Error("not signed in"));
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: { get: vi.fn(() => undefined), update: vi.fn(async () => undefined), setKeysForSync: vi.fn() },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "device-one"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const repo = { flush: vi.fn(async () => undefined) };
    const manager = new EncryptedSyncManager(context, repo as never);
    const publishRealtime = vi.fn(async () => true);
    manager.setRealtimeSyncPublisher(publishRealtime);

    await expect(manager.syncNow(true, false, true)).resolves.toBe(true);

    expect(publishRealtime).toHaveBeenCalledOnce();
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalledWith(expect.stringContaining("sync is unavailable"));
    manager.dispose();
    vi.mocked(vscode.commands.executeCommand).mockReset().mockResolvedValue(undefined);
  });

  it("runs Settings Sync when its authentication account is not exposed to extensions", async () => {
    vi.mocked(vscode.authentication.getAccounts).mockResolvedValue([]);
    vi.mocked(vscode.commands.executeCommand).mockResolvedValue(undefined);
    const manager = new EncryptedSyncManager({} as vscode.ExtensionContext, {} as never);

    const ready = await (
      manager as unknown as {
        ensureSettingsSyncReady(showFailure?: boolean): Promise<boolean>;
      }
    ).ensureSettingsSyncReady();

    expect(ready).toBe(true);
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("workbench.userDataSync.actions.syncNow");
    expect(vscode.authentication.getAccounts).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
    manager.dispose();
  });

  it.each([false, true])("standalone requires peer confirmation without invoking VS Code (confirmed: %s)", async (confirmed) => {
    const previousHost = Object.getOwnPropertyDescriptor(vscode.env, "appHost");
    Object.defineProperty(vscode.env, "appHost", { configurable: true, value: "node" });
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => key === "encryptedSyncEnabled" ? true : fallback
    } as vscode.WorkspaceConfiguration);
    vi.mocked(vscode.commands.executeCommand).mockClear();
    const manager = new EncryptedSyncManager({} as vscode.ExtensionContext, {} as never);
    const publish = vi.fn(async () => confirmed);
    manager.setRealtimeSyncPublisher(publish);
    try {
      await expect(manager.syncNow(true, false)).resolves.toBe(confirmed);
      expect(publish).toHaveBeenCalledOnce();
      expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
      expect(getEncryptedSyncSettingsFailure()).toBe(confirmed ? undefined : "Connect another PC with the same dashboard address and shared password, then retry sync.");
    } finally {
      manager.dispose();
      if (previousHost) Object.defineProperty(vscode.env, "appHost", previousHost);
      else Reflect.deleteProperty(vscode.env, "appHost");
    }
  });

  it.each([false, true])("restores credentials from the encrypted user-owned vault after reinstall (SQLite: %s)", async (sqlite) => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "codex-manager-durable-vault-"));
    const store = sqlite ? await SqliteStateStore.open(path.join(directory, "codex-manager.sqlite")) : undefined;
    configureSqliteStateStore(store);
    const legacyVaultPath = path.join(directory, "encrypted-accounts-vault.json");
    const vaultPath = path.join(directory, "accounts", "durable-account@example.com.json");
    const entry = createEntry("durable-account", 500, "durable-refresh-token");
    const createContext = () => {
      const state = new Map<string, unknown>();
      return {
        subscriptions: [] as vscode.Disposable[],
        globalState: {
          get: <T>(key: string, fallback?: T) => (state.has(key) ? (state.get(key) as T) : fallback),
          update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
          setKeysForSync: vi.fn()
        },
        secrets: {
          get: vi.fn(async (key: string) =>
            key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "device-one"
          ),
          store: vi.fn(async () => undefined),
          delete: vi.fn(async () => undefined)
        }
      } as unknown as vscode.ExtensionContext;
    };

    try {
      const sourceRepo = {
        invalidateCachedIndex: vi.fn(),
        listAccounts: vi.fn(async () => [{ id: entry.id }]),
        exportSharedAccounts: vi.fn(async () => [entry]),
        importSharedAccountsWithSummary: vi.fn(),
        flush: vi.fn(async () => undefined)
      };
      const source = new EncryptedSyncManager(createContext(), sourceRepo as never, legacyVaultPath);
      await source.start();
      await vi.waitFor(async () => expect(sqlite ? readSqliteStateFile(vaultPath) : await fs.readFile(vaultPath, "utf8")).toContain("ciphertext"), {
        timeout: 10_000
      });
      const rawVault = sqlite ? readSqliteStateFile(vaultPath) : await fs.readFile(vaultPath, "utf8");
      expect(rawVault).not.toContain("durable-refresh-token");
      source.dispose();

      let restoredEntries: SyncAccountEntry[] = [];
      const restoredRepo = {
        invalidateCachedIndex: vi.fn(),
        listAccounts: vi.fn(async () => restoredEntries.map((account) => ({ id: account.id }))),
        exportSharedAccounts: vi.fn(async () => restoredEntries),
        importSharedAccountsWithSummary: vi.fn(async (accounts: SyncAccountEntry[]) => {
          restoredEntries = accounts;
          return {
            total: accounts.length,
            successCount: accounts.length,
            overwriteCount: 0,
            failedCount: 0,
            importedEmails: accounts.map((account) => account.email ?? ""),
            failures: []
          };
        }),
        flush: vi.fn(async () => undefined)
      };
      const restored = new EncryptedSyncManager(createContext(), restoredRepo as never, legacyVaultPath);

      await restored.start();

      expect(restoredRepo.importSharedAccountsWithSummary).toHaveBeenCalledOnce();
      expect(restoredEntries[0]?.tokens?.refresh_token).toBe("durable-refresh-token");
      restored.dispose();
    } finally {
      configureSqliteStateStore(undefined);
      store?.close();
      await removeTestDirectory(directory);
    }
  });

  it("rebuilds a corrupted account index from the durable encrypted vault", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "codex-manager-corrupt-index-vault-"));
    const legacyVaultPath = path.join(directory, "encrypted-accounts-vault.json");
    const accountsDirectory = path.join(directory, "accounts");
    const entry = createEntry("recovered-account", 500, "recovered-refresh-token");
    await fs.mkdir(accountsDirectory, { recursive: true });
    await fs.writeFile(
      path.join(accountsDirectory, "recovered-account@example.com.json"),
      await encryptSyncPayload(createPayload([entry]), PASSPHRASE),
      "utf8"
    );
    const state = new Map<string, unknown>();
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string, fallback?: T) => (state.has(key) ? (state.get(key) as T) : fallback),
        update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "device-one"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    let restoredEntries: SyncAccountEntry[] = [];
    const repo = {
      invalidateCachedIndex: vi.fn(),
      listAccounts: vi
        .fn()
        .mockRejectedValueOnce(new Error("Accounts index is corrupted"))
        .mockImplementation(async () => restoredEntries.map((account) => ({ id: account.id }))),
      getIndexHealthSummary: vi.fn(async () => ({ status: "corrupted_unrecoverable", availableBackups: 0 })),
      exportSharedAccounts: vi.fn(async () => restoredEntries),
      restoreSharedAccountsWithSummary: vi.fn(async (accounts: SyncAccountEntry[]) => {
        restoredEntries = accounts;
        return {
          total: accounts.length,
          successCount: accounts.length,
          overwriteCount: 0,
          failedCount: 0,
          importedEmails: accounts.map((account) => account.email ?? ""),
          failures: []
        };
      }),
      flush: vi.fn(async () => undefined)
    };

    try {
      const manager = new EncryptedSyncManager(context, repo as never, legacyVaultPath);
      await manager.start();

      expect(repo.restoreSharedAccountsWithSummary).toHaveBeenCalledOnce();
      expect(restoredEntries[0]?.tokens?.refresh_token).toBe("recovered-refresh-token");
      manager.dispose();
    } finally {
      await removeTestDirectory(directory);
    }
  });

  it("stores each account in its own email-named encrypted file and recovers around one corrupt file", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "codex-manager-account-vaults-"));
    const legacyVaultPath = path.join(directory, "encrypted-accounts-vault.json");
    const accountsDirectory = path.join(directory, "accounts");
    const entries = [
      createEntry("first", 500, "first-refresh-token"),
      createEntry("second", 600, "second-refresh-token")
    ];
    const createContext = () => {
      const state = new Map<string, unknown>();
      return {
        subscriptions: [] as vscode.Disposable[],
        globalState: {
          get: <T>(key: string, fallback?: T) => (state.has(key) ? (state.get(key) as T) : fallback),
          update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
          setKeysForSync: vi.fn()
        },
        secrets: {
          get: vi.fn(async (key: string) =>
            key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "device-one"
          ),
          store: vi.fn(async () => undefined),
          delete: vi.fn(async () => undefined)
        }
      } as unknown as vscode.ExtensionContext;
    };

    try {
      const sourceRepo = {
        invalidateCachedIndex: vi.fn(),
        listAccounts: vi.fn(async () => entries.map((entry) => ({ id: entry.id, email: entry.email }))),
        exportSharedAccounts: vi.fn(async (ids: string[]) => entries.filter((entry) => ids.includes(entry.id!))),
        flush: vi.fn(async () => undefined)
      };
      const source = new EncryptedSyncManager(createContext(), sourceRepo as never, legacyVaultPath);
      await source.start();
      await vi.waitFor(
        async () =>
          expect((await fs.readdir(accountsDirectory)).sort()).toEqual([
            "first@example.com.json",
            "second@example.com.json"
          ]),
        { timeout: 10_000 }
      );
      for (const fileName of await fs.readdir(accountsDirectory)) {
        const raw = await fs.readFile(path.join(accountsDirectory, fileName), "utf8");
        expect(raw).toContain("ciphertext");
        expect(raw).not.toContain("refresh-token");
      }
      source.dispose();

      await fs.writeFile(path.join(accountsDirectory, "second@example.com.json"), "damaged", "utf8");
      vi.mocked(vscode.window.showWarningMessage).mockClear();
      let restoredEntries: SyncAccountEntry[] = [];
      const restoredRepo = {
        invalidateCachedIndex: vi.fn(),
        listAccounts: vi.fn(async () => restoredEntries.map((entry) => ({ id: entry.id, email: entry.email }))),
        exportSharedAccounts: vi.fn(async (ids: string[]) =>
          restoredEntries.filter((entry) => ids.includes(entry.id!))
        ),
        importSharedAccountsWithSummary: vi.fn(async (accounts: SyncAccountEntry[]) => {
          restoredEntries = accounts;
          return {
            total: accounts.length,
            successCount: accounts.length,
            overwriteCount: 0,
            failedCount: 0,
            importedEmails: accounts.map((account) => account.email ?? ""),
            failures: []
          };
        }),
        flush: vi.fn(async () => undefined)
      };
      const restored = new EncryptedSyncManager(createContext(), restoredRepo as never, legacyVaultPath);

      vi.spyOn(persistentLog, "recordPersistentEvent");
      await restored.start();

      expect(restoredEntries.map((entry) => entry.email)).toEqual(["first@example.com"]);
      expect(restoredEntries[0]?.tokens?.refresh_token).toBe("first-refresh-token");
      expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
      expect(persistentLog.recordPersistentEvent).toHaveBeenCalledWith(
        "warning", "startup", "Durable account vault recovery completed",
        { restoredCount: 1, unreadableVaultCount: 1, unreadableFilesKept: true }, expect.any(Error)
      );
      await expect(fs.readFile(path.join(accountsDirectory, "second@example.com.json"), "utf8")).resolves.toBe(
        "damaged"
      );
      restored.dispose();
    } finally {
      await removeTestDirectory(directory);
    }
  });

  it.each([false, true])("recovers temp-only and newer durable account snapshots after an interrupted update (SQLite: %s)", async (sqlite) => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "codex-manager-account-vault-temps-"));
    const store = sqlite ? await SqliteStateStore.open(path.join(directory, "codex-manager.sqlite")) : undefined;
    configureSqliteStateStore(store);
    const legacyVaultPath = path.join(directory, "encrypted-accounts-vault.json");
    const accountsDirectory = path.join(directory, "accounts");
    await fs.mkdir(accountsDirectory, { recursive: true });
    const orphan = createEntry("orphan", 500, "orphan-refresh-token");
    const older = createEntry("newer", 500, "older-refresh-token");
    const newer = createEntry("newer", 600, "newer-refresh-token");
    const orphanFinal = path.join(accountsDirectory, "orphan@example.com.json");
    const newerFinal = path.join(accountsDirectory, "newer@example.com.json");
    const emptyTemp = path.join(accountsDirectory, "empty@example.com.json.tmp-interrupted");
    await fs.writeFile(emptyTemp, "");
    await fs.writeFile(
      `${orphanFinal}.tmp-interrupted`,
      await encryptSyncPayload(createPayload([orphan]), PASSPHRASE),
      "utf8"
    );
    await fs.writeFile(newerFinal, await encryptSyncPayload(createPayload([older]), PASSPHRASE), "utf8");
    await new Promise((resolve) => setTimeout(resolve, 20));
    await fs.writeFile(
      `${newerFinal}.tmp-interrupted`,
      await encryptSyncPayload(createPayload([newer]), PASSPHRASE),
      "utf8"
    );
    let restoredEntries: SyncAccountEntry[] = [];
    const state = new Map<string, unknown>();
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string, fallback?: T) => (state.has(key) ? (state.get(key) as T) : fallback),
        update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "device-one"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const repo = {
      invalidateCachedIndex: vi.fn(),
      listAccounts: vi.fn(async () => restoredEntries.map((entry) => ({ id: entry.id, email: entry.email }))),
      exportSharedAccounts: vi.fn(async (ids: string[]) => restoredEntries.filter((entry) => ids.includes(entry.id!))),
      importSharedAccountsWithSummary: vi.fn(async (accounts: SyncAccountEntry[]) => {
        restoredEntries = accounts;
        return {
          total: accounts.length,
          successCount: accounts.length,
          overwriteCount: 0,
          failedCount: 0,
          importedEmails: accounts.map((account) => account.email ?? ""),
          failures: []
        };
      }),
      flush: vi.fn(async () => undefined)
    };

    try {
      const manager = new EncryptedSyncManager(context, repo as never, legacyVaultPath);
      vi.spyOn(persistentLog, "recordPersistentEvent");
      await manager.start();
      expect(persistentLog.recordPersistentEvent).toHaveBeenCalledWith("info", "startup", "Durable account vault recovery completed", { restoredCount: 2, unreadableVaultCount: 0, unreadableFilesKept: true }, undefined);

      expect(restoredEntries.map((entry) => entry.id).sort()).toEqual(["newer", "orphan"]);
      expect(restoredEntries.find((entry) => entry.id === "newer")?.tokens?.refresh_token).toBe("newer-refresh-token");
      expect(await fs.readFile(emptyTemp, "utf8")).toBe("");
      expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
      expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
      if (sqlite) {
        expect(readSqliteStateFile(orphanFinal)).toContain("ciphertext");
        expect(await fs.readFile(`${orphanFinal}.tmp-interrupted`, "utf8")).toContain("ciphertext");
        expect((await decryptSyncPayload(readSqliteStateFile(newerFinal), PASSPHRASE)).accounts[0]?.tokens?.refresh_token).toBe("newer-refresh-token");
      } else await expect(fs.access(orphanFinal)).resolves.toBeUndefined();
      manager.dispose();
    } finally {
      configureSqliteStateStore(undefined);
      store?.close();
      await removeTestDirectory(directory);
    }
  });

  it.each([false, true])("deletes only the intentionally removed account vault file (SQLite: %s)", async (sqlite) => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "codex-manager-account-vault-delete-"));
    const store = sqlite ? await SqliteStateStore.open(path.join(directory, "codex-manager.sqlite")) : undefined;
    configureSqliteStateStore(store);
    const legacyVaultPath = path.join(directory, "encrypted-accounts-vault.json");
    const accountsDirectory = path.join(directory, "accounts");
    let entries = [createEntry("kept", 500), createEntry("removed", 600)];
    const state = new Map<string, unknown>();
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string, fallback?: T) => (state.has(key) ? (state.get(key) as T) : fallback),
        update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "device-one"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const repo = {
      invalidateCachedIndex: vi.fn(),
      listAccounts: vi.fn(async () => entries.map((entry) => ({ id: entry.id, email: entry.email }))),
      exportSharedAccounts: vi.fn(async (ids: string[]) => entries.filter((entry) => ids.includes(entry.id!))),
      flush: vi.fn(async () => undefined)
    };

    try {
      const manager = new EncryptedSyncManager(context, repo as never, legacyVaultPath);
      await manager.start();
      await vi.waitFor(async () => expect(sqlite ? listSqliteStateFiles(accountsDirectory) : await fs.readdir(accountsDirectory)).toHaveLength(2), { timeout: 10_000 });

      entries = entries.filter((entry) => entry.id !== "removed");
      manager.onAccountsMutated({ addedAccountIds: [], removedAccountIds: ["removed"] });

      await vi.waitFor(async () => expect(sqlite ? listSqliteStateFiles(accountsDirectory) : await fs.readdir(accountsDirectory)).toEqual(["kept@example.com.json"]), {
        timeout: 10_000
      });
      manager.dispose();
    } finally {
      configureSqliteStateStore(undefined);
      store?.close();
      await removeTestDirectory(directory);
    }
  });

  it("migrates the combined legacy vault into per-account email files", async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "codex-manager-account-vault-migrate-"));
    const legacyVaultPath = path.join(directory, "encrypted-accounts-vault.json");
    const accountsDirectory = path.join(directory, "accounts");
    const legacyEntries = [createEntry("legacy-one", 500), createEntry("legacy-two", 600)];
    await fs.writeFile(legacyVaultPath, await encryptSyncPayload(createPayload(legacyEntries), PASSPHRASE), "utf8");
    let restoredEntries: SyncAccountEntry[] = [];
    const state = new Map<string, unknown>();
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string, fallback?: T) => (state.has(key) ? (state.get(key) as T) : fallback),
        update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "device-one"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const repo = {
      invalidateCachedIndex: vi.fn(),
      listAccounts: vi.fn(async () => restoredEntries.map((entry) => ({ id: entry.id, email: entry.email }))),
      exportSharedAccounts: vi.fn(async (ids: string[]) => restoredEntries.filter((entry) => ids.includes(entry.id!))),
      importSharedAccountsWithSummary: vi.fn(async (accounts: SyncAccountEntry[]) => {
        restoredEntries = accounts;
        return {
          total: accounts.length,
          successCount: accounts.length,
          overwriteCount: 0,
          failedCount: 0,
          importedEmails: accounts.map((account) => account.email ?? ""),
          failures: []
        };
      }),
      flush: vi.fn(async () => undefined)
    };

    try {
      const manager = new EncryptedSyncManager(context, repo as never, legacyVaultPath);
      await manager.start();

      await vi.waitFor(
        async () =>
          expect((await fs.readdir(accountsDirectory)).sort()).toEqual([
            "legacy-one@example.com.json",
            "legacy-two@example.com.json"
          ]),
        { timeout: 10_000 }
      );
      await vi.waitFor(async () => await expect(fs.access(legacyVaultPath)).rejects.toThrow(), {
        timeout: 10_000
      });
      expect(restoredEntries).toHaveLength(2);
      manager.dispose();
    } finally {
      await removeTestDirectory(directory);
    }
  });

  it("queues background sync after a local account removal so its tombstone is published", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    const state = new Map<string, unknown>();
    const updates: Array<[string, unknown]> = [];
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string) => state.get(key) as T | undefined,
        update: vi.fn(async (key: string, value: unknown) => {
          updates.push([key, value]);
          state.set(key, value);
        }),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) => (key === "codexManager.encryptedSync.deviceId" ? "device-one" : undefined)),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);
    const queue = vi.spyOn(manager, "queueBackgroundSync").mockImplementation(() => undefined);

    manager.onAccountsMutated({ addedAccountIds: [], removedAccountIds: ["removed-account"] });

    expect(manager.isAccountDeletionPending("removed-account")).toBe(true);
    await vi.waitFor(() => expect(queue).toHaveBeenCalledWith(10 * 60 * 1000));
    expect(state.get("codexManager.encryptedSync.localDeletions.v1")).toEqual([
      expect.objectContaining({ accountId: "removed-account", deviceId: "device-one" })
    ]);
    expect(updates).toEqual(
      expect.arrayContaining([
        ["codexManager.encryptedSync.localDeletions.v1", expect.any(Array)],
        ["codexManager.encryptedSync.localEnablement.v1", expect.any(Array)],
        ["codexManager.encryptedSync.localEnablementPending.v1", ["removed-account"]],
        ["codexManager.encryptedSync.vaultDirty.v1", ["account-removed"]]
      ])
    );
    manager.dispose();
  });

  it("never opens a native VS Code password input", async () => {
    vi.mocked(vscode.window.showInputBox).mockClear();
    vi.mocked(vscode.window.showWarningMessage).mockClear();
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: { get: vi.fn(() => undefined), update: vi.fn(async () => undefined), setKeysForSync: vi.fn() },
      secrets: {
        get: vi.fn(async () => undefined),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);

    await expect(manager.configure()).resolves.toBe(false);

    expect(vscode.window.showInputBox).not.toHaveBeenCalled();
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(expect.stringMatching(/dashboard.*on-screen/i));
    manager.dispose();
  });

  it("queues claim changes without queuing credential or token-setting changes", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    const state = new Map<string, unknown>();
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string) => state.get(key) as T | undefined,
        update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async () => "device-one"),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);
    const queue = vi.spyOn(manager, "queueBackgroundSync").mockImplementation(() => undefined);

    manager.onVaultMutation("credentials-changed");
    manager.onVaultMutation("token-refresh-setting-changed");
    await manager.completeAccountEnablement("account-one", false);

    await vi.waitFor(() => {
      expect(state.get("codexManager.encryptedSync.vaultDirty.v1")).toEqual(["enablement-changed"]);
    });
    expect(queue).toHaveBeenCalledTimes(1);
    expect(queue).toHaveBeenNthCalledWith(1, 10 * 60 * 1000);
    manager.dispose();
  });

  it("retries a failed durable background sync without losing pending work", async () => {
    vi.useFakeTimers();
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: { get: vi.fn(), update: vi.fn(async () => undefined), setKeysForSync: vi.fn() },
      secrets: { get: vi.fn(), store: vi.fn(), delete: vi.fn() }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);
    const sync = vi.spyOn(manager, "syncNow").mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    manager.onVaultMutation("enablement-changed");
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20 * 60 * 1000);
    expect(sync).toHaveBeenCalledTimes(2);
    manager.dispose();
  });

  it("encrypts and decrypts an authenticated compressed vault without exposing credentials", async () => {
    const payload = createPayload([createEntry("one", 100, "refresh-secret")]);
    payload.leases = [
      createSyncAccountLease({ accountId: "one", deviceId: "device-one", deviceName: "Office PC", now: 123 })
    ];
    payload.enablementRegistry = [
      createSyncAccountEnablement({
        accountId: "one",
        deviceId: "device-one",
        deviceName: "Office PC",
        enabled: true,
        now: 123
      })
    ];
    const encrypted = await encryptSyncPayload(payload, PASSPHRASE);

    expect(encrypted).not.toContain("refresh-secret");
    expect(encrypted).not.toContain(PASSPHRASE);
    expect(encrypted).not.toContain("Office PC");
    const decrypted = await decryptSyncPayload(encrypted, PASSPHRASE);
    expect(decrypted.accounts).toEqual(payload.accounts.map(createSyncEntry));
    expect(decrypted.leases).toEqual(payload.leases);
    expect(decrypted.enablementRegistry).toEqual(payload.enablementRegistry);
  });

  it("builds and applies encrypted real-time peer vault updates", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) =>
        key === "encryptedSyncEnabled" || key === "fullCrossPcAccountSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback,
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    const local = createEntry("local", 100, "local-refresh");
    const remote = createEntry("remote", 200, "remote-refresh");
    const durable = createEntry("durable", 150, "durable-refresh");
    const durablePayload = createPayload([durable]);
    durablePayload.enablementRegistry = [
      createSyncAccountEnablement({
        accountId: durable.id,
        deviceId: "durable-device",
        deviceName: "Durable PC",
        enabled: true
      })
    ];
    durablePayload.updatedAt = 10_000;
    const state = new Map<string, unknown>([
      ["codexManager.encryptedSync.v1", await encryptSyncPayload(durablePayload, PASSPHRASE)]
    ]);
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string) => state.get(key) as T | undefined,
        update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "device-one"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const repo = {
      listAccounts: vi.fn(async () => [{ id: local.id, enabled: true }]),
      exportSharedAccounts: vi.fn(async () => [local]),
      importSharedAccountsWithSummary: vi.fn(async () => ({ failedCount: 0 })),
      removeAccount: vi.fn(async () => undefined),
      invalidateCachedIndex: vi.fn(),
      setAccountEnabledFromSync: vi.fn(async () => undefined)
    };
    const manager = new EncryptedSyncManager(context, repo as never);
    const outbound = await manager.getRealtimeEncryptedVault();
    expect(outbound).toEqual(expect.any(String));
    expect(outbound).not.toContain("local-refresh");
    const fullSyncOutbound = await decryptSyncPayload(outbound!, PASSPHRASE);
    expect(fullSyncOutbound.accounts.map((entry) => entry.id)).toEqual(["local"]);
    expect(fullSyncOutbound.accounts[0]?.tokens?.refresh_token).toBe("local-refresh");
    const peerPayload = createPayload([remote]);
    peerPayload.enablementRegistry = [
      createSyncAccountEnablement({
        accountId: remote.id,
        deviceId: "remote-device",
        deviceName: "Remote PC",
        enabled: true
      })
    ];
    peerPayload.updatedAt = 1;
    const inbound = await encryptSyncPayload(peerPayload, PASSPHRASE);

    await expect(manager.applyRealtimeEncryptedVault(inbound)).resolves.toBe(true);
    expect(repo.importSharedAccountsWithSummary).toHaveBeenCalled();
    const mergedVault = await decryptSyncPayload(state.get("codexManager.encryptedSync.v1") as string, PASSPHRASE);
    expect(mergedVault.accounts.map((entry) => entry.id)).toEqual(["durable", "local", "remote"]);
    expect(mergedVault.enablementRegistry?.map((entry) => entry.accountId).sort()).toEqual([
      "durable",
      "local",
      "remote"
    ]);
    expect(repo.setAccountEnabledFromSync).toHaveBeenCalledWith("durable", false);
    expect(repo.setAccountEnabledFromSync).toHaveBeenCalledWith("remote", false);
    manager.dispose();
  });

  it("round-trips account add and credential update across two isolated PCs without enabling the receiving account", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) =>
        key === "encryptedSyncEnabled" || key === "fullCrossPcAccountSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback,
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    vi.mocked(vscode.workspace.onDidChangeConfiguration).mockReturnValue({ dispose: vi.fn() });

    const createPc = (deviceId: string, initial: SyncAccountEntry[]) => {
      const state = new Map<string, unknown>();
      const accounts = new Map(initial.map((entry) => [entry.id!, entry]));
      const enabled = new Map(initial.map((entry) => [entry.id!, true]));
      const context = {
        subscriptions: [] as vscode.Disposable[],
        globalState: {
          get: <T>(key: string) => state.get(key) as T | undefined,
          update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
          setKeysForSync: vi.fn()
        },
        secrets: {
          get: vi.fn(async (key: string) => (key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : deviceId)),
          store: vi.fn(async () => undefined),
          delete: vi.fn(async () => undefined)
        }
      } as unknown as vscode.ExtensionContext;
      const repo = {
        listAccounts: vi.fn(async () => [...accounts.keys()].map((id) => ({ id, enabled: enabled.get(id) === true }))),
        exportSharedAccounts: vi.fn(async (ids: string[]) =>
          ids.map((id) => accounts.get(id)).filter((entry): entry is SyncAccountEntry => Boolean(entry))
        ),
        importSharedAccountsWithSummary: vi.fn(async (entries: SyncAccountEntry[]) => {
          for (const entry of entries) accounts.set(entry.id!, entry);
          return { failedCount: 0, successCount: entries.length };
        }),
        setAccountEnabledFromSync: vi.fn(async (id: string, next: boolean) => enabled.set(id, next)),
        removeAccount: vi.fn(async (id: string) => accounts.delete(id)),
        invalidateCachedIndex: vi.fn(),
        flush: vi.fn(async () => undefined)
      };
      return { state, accounts, enabled, context, repo, manager: new EncryptedSyncManager(context, repo as never) };
    };

    const first = createPc("device-first", [createEntry("shared", 100, "first-refresh")]);
    const second = createPc("device-second", []);
    try {
      await first.manager.start();
      await second.manager.start();
      first.manager.onAccountsMutated({ addedAccountIds: ["shared"], removedAccountIds: [] });
      await expect(first.manager.syncNow(false, false, false)).resolves.toBe(true);
      const published = first.state.get("codexManager.encryptedSync.v1") as string;
      expect(published).not.toContain("first-refresh");

      second.state.set("codexManager.encryptedSync.v1", published);
      await expect(second.manager.syncNow(false, false, false)).resolves.toBe(true);
      expect(second.accounts.get("shared")?.tokens?.refresh_token).toBe("first-refresh");
      expect(second.enabled.get("shared")).toBe(false);

      second.accounts.set("shared", {
        ...createEntry("shared", 200, "updated-refresh"),
        credential_updated_at: 200,
        tags: ["second-pc-only"]
      });
      second.manager.onVaultMutation("credentials-changed", ["shared"]);
      await expect(second.manager.syncNow(false, false, false)).resolves.toBe(true);
      const updated = second.state.get("codexManager.encryptedSync.v1") as string;
      expect((await decryptSyncPayload(updated, PASSPHRASE)).accounts[0]?.tags).toBeUndefined();

      first.state.set("codexManager.encryptedSync.v1", updated);
      await expect(first.manager.syncNow(false, false, false)).resolves.toBe(true);
      expect(first.accounts.get("shared")?.tokens?.refresh_token).toBe("updated-refresh");
      expect(first.enabled.get("shared")).toBe(true);
    } finally {
      first.manager.dispose();
      second.manager.dispose();
    }
  }, 30_000);

  it("decrypts early v1 vaults that implicitly used gzip", async () => {
    const payload = createPayload([createEntry("legacy", 100, "legacy-refresh")]);
    const encrypted = await encryptLegacySyncPayload(payload, PASSPHRASE);

    const decrypted = await decryptSyncPayload(encrypted, PASSPHRASE);
    expect(decrypted.accounts).toEqual(payload.accounts.map(createSyncEntry));
    expect(decrypted.format).toBe(payload.format);
    expect(decrypted.version).toBe(payload.version);
  });

  it("rejects a wrong passphrase and authenticated-header tampering", async () => {
    const encrypted = await encryptSyncPayload(createPayload([createEntry("one", 100)]), PASSPHRASE);
    await expect(decryptSyncPayload(encrypted, "this is the wrong passphrase")).rejects.toThrow(/incorrect|modified/i);

    const envelope = JSON.parse(encrypted) as { updatedAt: number };
    envelope.updatedAt += 1;
    await expect(decryptSyncPayload(JSON.stringify(envelope), PASSPHRASE)).rejects.toThrow(/incorrect|modified/i);
  });

  it("merges concurrent additions and deterministically keeps the freshest token", () => {
    const older = createEntry("shared", 100, "older");
    const newer = createEntry("shared", 200, "newer");
    const merged = mergeSyncAccounts([older, createEntry("local", 100)], [newer, createEntry("remote", 100)]);

    expect(merged.map((entry) => entry.id)).toEqual(["local", "remote", "shared"]);
    expect(merged.find((entry) => entry.id === "shared")?.tokens?.refresh_token).toBe("newer");
  });

  it("keeps a deleted account removed when a stale PC still uploads it", () => {
    const deletion: SyncAccountDeletion = { accountId: "removed", deletedAt: 500_000, deviceId: "device-one" };
    const mergedDeletions = mergeSyncAccountDeletions([deletion], []);
    const merged = mergeSyncAccounts([], [createEntry("removed", 900)], mergedDeletions);

    expect(merged).toEqual([]);
    expect(mergedDeletions).toEqual([deletion]);
  });

  it("allows an explicitly recreated account to supersede an older deletion", () => {
    const recreated = { ...createEntry("removed", 900), created_at: 600 };
    const deletion: SyncAccountDeletion = { accountId: "removed", deletedAt: 500_000, deviceId: "device-one" };

    expect(mergeSyncAccounts([recreated], [], [deletion])).toEqual([recreated]);
  });

  it("round-trips authenticated deletion tombstones", async () => {
    const payload = createPayload([]);
    payload.deletions = [{ accountId: "removed", deletedAt: 500_000, deviceId: "device-one" }];

    const encrypted = await encryptSyncPayload(payload, PASSPHRASE);

    await expect(decryptSyncPayload(encrypted, PASSPHRASE)).resolves.toEqual(payload);
  });

  it("does not upload quota, logs, usage, active-account state, or other volatile dashboard data", () => {
    const entry = createSyncEntry({
      ...createEntry("one", 100),
      quota: { hourly_percentage: 50, raw_data: { private: "diagnostic" } },
      quota_error: { message: "private diagnostic" },
      tags: ["local-only"],
      queue_priority: true,
      enabled: false
    } as SyncAccountEntry & { enabled: boolean });

    expect(entry.quota).toBeUndefined();
    expect(entry.quota_error).toBeUndefined();
    expect(entry.tags).toBeUndefined();
    expect(entry.queue_priority).toBeUndefined();
    expect(entry.last_used).toBeUndefined();
    expect(entry).not.toHaveProperty("enabled");
  });

  it("keeps an explicit off choice after restart and resumes only when enabled", async () => {
    vi.useFakeTimers();
    let enabled = false;
    const configUpdate = vi.fn();
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" ? enabled : key === "webDashboardEnabled" ? false : fallback),
      update: configUpdate,
      inspect: () => ({ globalValue: enabled })
    } as unknown as vscode.WorkspaceConfiguration);
    let onChange!: (event: vscode.ConfigurationChangeEvent) => void;
    vi.mocked(vscode.workspace.onDidChangeConfiguration).mockImplementation((listener) => {
      onChange = listener;
      return { dispose: vi.fn() };
    });
    const context = {
      subscriptions: [],
      globalState: {
        get: (key: string) => (key === "codexManager.encryptedSync.v1" ? "saved-vault" : undefined),
        update: vi.fn(),
        setKeysForSync: vi.fn()
      },
      secrets: { get: vi.fn(async () => PASSPHRASE), store: vi.fn(), delete: vi.fn() }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);
    const sync = vi.spyOn(manager, "syncNow").mockResolvedValue(true);
    await manager.start();
    expect(configUpdate).not.toHaveBeenCalled();
    expect(context.globalState.setKeysForSync).toHaveBeenLastCalledWith([]);
    expect(manager.canRefreshAccount("locally-owned")).toBe(true);
    expect(manager.canAutomateAccount("locally-owned")).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sync).not.toHaveBeenCalled();
    await expect(manager.signRealtimePeerPayload("peer")).resolves.toBeUndefined();
    await expect(manager.getRealtimeRelayKey()).resolves.toBeUndefined();
    await expect(manager.getRealtimeEncryptedVault()).resolves.toBeUndefined();
    await expect(manager.applyRealtimeEncryptedVault("peer-vault")).resolves.toBe(false);
    enabled = true;
    onChange({ affectsConfiguration: () => true } as vscode.ConfigurationChangeEvent);
    expect(context.globalState.setKeysForSync).toHaveBeenLastCalledWith(["codexManager.encryptedSync.v1"]);
    await expect(manager.signRealtimePeerPayload("peer")).resolves.toEqual(expect.any(String));
    enabled = false;
    onChange({ affectsConfiguration: () => true } as vscode.ConfigurationChangeEvent);
    expect(context.globalState.setKeysForSync).toHaveBeenLastCalledWith([]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sync).not.toHaveBeenCalled();
    expect(context.secrets.delete).not.toHaveBeenCalled();
    manager.dispose();
  });

  it.each([false, true])("authenticates dashboard peers independently from disabled account sync when WS is %s", async ws => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({get:(key:string,fallback:unknown)=>key==='encryptedSyncEnabled'?false:key==='webDashboardEnabled'?true:key==='webSocketServerEnabled'?ws:fallback} as never);
    const secrets={get:vi.fn(async()=>PASSPHRASE)};
    const manager=new EncryptedSyncManager({secrets} as never,{} as never);
    try {
      expect(manager.isCrossPcEnabled()).toBe(ws);
      const signed=await manager.signRealtimePeerPayload('presence');
      if(ws) {
        expect(signed).toEqual(expect.any(String));
        await expect(manager.verifyRealtimePeerPayload('presence',signed!)).resolves.toBe(true);
        await expect(manager.verifyRealtimePeerPayload('changed',signed!)).resolves.toBe(false);
        await expect(manager.getRealtimeRelayKey()).resolves.toEqual(expect.any(String));
        secrets.get.mockResolvedValue('different password');
        await expect(manager.verifyRealtimePeerPayload('presence',signed!)).resolves.toBe(false);
        secrets.get.mockResolvedValue(undefined as never);
        await expect(manager.signRealtimePeerPayload('presence')).resolves.toBeUndefined();
      } else {
        expect(signed).toBeUndefined();await expect(manager.getRealtimeRelayKey()).resolves.toBeUndefined();
      }
      await expect(manager.getRealtimeEncryptedVault()).resolves.toBeUndefined();
      await expect(manager.applyRealtimeEncryptedVault('vault')).resolves.toBe(false);
    } finally {manager.dispose();}
  });

  it.each([false, true])('lets WS control transport independently with account sync %s', enabled => {
    let ws = true;
    let dashboard = true;
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) => key === 'encryptedSyncEnabled' ? enabled : key === 'webSocketServerEnabled' ? ws : key === 'webDashboardEnabled' ? dashboard : fallback } as never);
    const manager = new EncryptedSyncManager({} as never, {} as never);
    try {
      expect(manager.isCrossPcEnabled()).toBe(true);
      ws = false;
      expect(manager.isCrossPcEnabled()).toBe(false);
      ws = true;
      dashboard = false;
      expect(manager.isCrossPcEnabled()).toBe(false);
    } finally { manager.dispose(); }
  });

  it("honors enabled cross-PC claim checks while local account use avoids credential sync", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => key === "encryptedSyncEnabled" ? true : fallback,
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    vi.mocked(vscode.workspace.onDidChangeConfiguration).mockReturnValue({ dispose: vi.fn() });

    const secretGet = vi.fn(async () => undefined);
    const setKeysForSync = vi.fn();
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: vi.fn(() => undefined),
        update: vi.fn(async () => undefined),
        setKeysForSync
      },
      secrets: {
        get: secretGet,
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);

    await manager.start();
    expect(setKeysForSync).toHaveBeenCalledWith(["codexManager.encryptedSync.v1"]);
    expect(secretGet).toHaveBeenCalledTimes(2);
    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith("workbench.userDataSync.actions.syncNow");

    await expect(manager.prepareAccountSwitch("account-one")).resolves.toBeUndefined();
    await manager.cancelAccountSwitch("account-one");
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

    expect(secretGet).toHaveBeenCalledTimes(2);
    manager.dispose();
  });

  it("queues a vault rebuild when the full account-sync gate changes", async () => {
    vi.useFakeTimers();
    let fullAccountSyncEnabled = true;
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) =>
        key === "encryptedSyncEnabled"
          ? true
          : key === "fullCrossPcAccountSyncEnabled"
            ? fullAccountSyncEnabled
            : fallback,
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    let onChange!: (event: vscode.ConfigurationChangeEvent) => void;
    vi.mocked(vscode.workspace.onDidChangeConfiguration).mockImplementation((listener) => {
      onChange = listener;
      return { dispose: vi.fn() };
    });
    const state = new Map<string, unknown>();
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string) => state.get(key) as T | undefined,
        update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "device-one"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);
    await manager.start();
    const queue = vi.spyOn(manager, "queueBackgroundSync");

    fullAccountSyncEnabled = false;
    onChange({
      affectsConfiguration: (section) => section === "codexManager.fullCrossPcAccountSyncEnabled"
    } as vscode.ConfigurationChangeEvent);

    await vi.waitFor(() => {
      expect(state.get("codexManager.encryptedSync.vaultDirty.v1")).toEqual(["sync-configured"]);
    });
    expect(queue).toHaveBeenCalledWith(10 * 60 * 1000);
    manager.dispose();
  });

  it("does not show a VS Code notification when startup sync only needs its passphrase", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    vi.mocked(vscode.window.showWarningMessage).mockClear();
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: vi.fn((key: string) => (key === "codexManager.encryptedSync.v1" ? "downloaded-vault" : undefined)),
        update: vi.fn(async () => undefined),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async () => undefined),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);

    await manager.start();

    expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
    manager.dispose();
  });

  it("does not create scheduled Settings Sync traffic for a clean vault", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    vi.mocked(vscode.workspace.onDidChangeConfiguration).mockReturnValue({ dispose: vi.fn() });
    const secretGet = vi.fn(async () => undefined);
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: { get: vi.fn(() => undefined), update: vi.fn(async () => undefined), setKeysForSync: vi.fn() },
      secrets: {
        get: secretGet,
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);

    await manager.start();
    expect(secretGet).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(59 * 60 * 1000);
    expect(secretGet).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(60 * 1000);
    expect(secretGet).toHaveBeenCalledTimes(2);
    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith("workbench.userDataSync.actions.syncNow");
    manager.dispose();
  });

  it("merges a vault downloaded after startup without requiring another command", async () => {
    vi.useFakeTimers();
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    const initial = await encryptSyncPayload(createPayload([createEntry("initial", 100)]), PASSPHRASE);
    const downloaded = await encryptSyncPayload(createPayload([createEntry("new-account", 200)]), PASSPHRASE);
    const state = new Map<string, unknown>([["codexManager.encryptedSync.v1", initial]]);
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string) => state.get(key) as T | undefined,
        update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) => (key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "device")),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const repo = {
      listAccounts: vi.fn(async () => []),
      exportSharedAccounts: vi.fn(async () => []),
      importSharedAccountsWithSummary: vi.fn(async () => ({ failedCount: 0 })),
      removeAccount: vi.fn(async () => undefined),
      invalidateCachedIndex: vi.fn(),
      setAccountEnabledFromSync: vi.fn(async () => undefined)
    };
    const manager = new EncryptedSyncManager(context, repo as never);

    await manager.start();
    const sync = vi.spyOn(manager, "syncNow").mockResolvedValue(true);
    state.set("codexManager.encryptedSync.v1", downloaded);
    await vi.advanceTimersByTimeAsync(5 * 1000);

    expect(sync).toHaveBeenCalledWith(false, false, false);
    manager.dispose();
  }, 15_000);

  it("requires the encrypted sync passphrase before enabling local rescue override", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    const state = new Map<string, unknown>();
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string, fallback?: T) => (state.has(key) ? (state.get(key) as T) : fallback),
        update: vi.fn(async (key: string, value: unknown) => {
          if (value === undefined) state.delete(key);
          else state.set(key, value);
        }),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "local-device"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);

    await manager.start();
    await expect(manager.setRegistryOverrideEnabled(true, { passphrase: "wrong passphrase value" })).resolves.toBe(
      false
    );
    expect(isEncryptedSyncRegistryOverrideEnabled()).toBe(false);
    expect(state.get("codexManager.encryptedSync.enablementOverride.v1")).toBeUndefined();

    vi.mocked(vscode.commands.executeCommand).mockClear().mockResolvedValue(undefined);
    await expect(manager.setRegistryOverrideEnabled(true, { passphrase: PASSPHRASE })).resolves.toBe(true);
    expect(isEncryptedSyncRegistryOverrideEnabled()).toBe(true);
    expect(state.get("codexManager.encryptedSync.enablementOverride.v1")).toBe(true);
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("codexManager.refreshAllQuotas", {
      silent: true,
      forceRefresh: true,
      excludeCurrent: false,
      respectQuotaCheckGap: false
    });

    await expect(manager.setRegistryOverrideEnabled(false)).resolves.toBe(true);
    expect(isEncryptedSyncRegistryOverrideEnabled()).toBe(false);

    vi.mocked(vscode.commands.executeCommand).mockRejectedValueOnce(new Error("quota service unavailable"));
    vi.mocked(vscode.window.showWarningMessage).mockClear();
    await expect(manager.setRegistryOverrideEnabled(true, { passphrase: PASSPHRASE })).resolves.toBe(true);
    await vi.waitFor(() =>
      expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(
        expect.stringMatching(/Rescue override is enabled.*immediate quota refresh failed.*scheduled refresh/i)
      )
    );
    expect(isEncryptedSyncRegistryOverrideEnabled()).toBe(true);
    await expect(manager.setRegistryOverrideEnabled(false)).resolves.toBe(true);
    manager.dispose();
  });

  it("purges legacy synchronized sessions without importing their credentials", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    const remote = createEntry("new-session", 100);
    const state = new Map<string, unknown>([
      ["codexManager.encryptedSync.v1", await encryptSyncPayload(createPayload([remote]), PASSPHRASE)]
    ]);
    let imported = false;
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string) => state.get(key) as T | undefined,
        update: vi.fn(async (key: string, value: unknown) => {
          if (value === undefined) state.delete(key);
          else state.set(key, value);
        }),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "new-device"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const repo = {
      listAccounts: vi.fn(async () => (imported ? [{ id: "new-session", enabled: true }] : [])),
      exportSharedAccounts: vi.fn(async () => []),
      importSharedAccountsWithSummary: vi.fn(async () => {
        imported = true;
        return { failedCount: 0 };
      }),
      removeAccount: vi.fn(async () => undefined),
      invalidateCachedIndex: vi.fn(),
      setAccountEnabledFromSync: vi.fn(async () => undefined)
    };
    const manager = new EncryptedSyncManager(context, repo as never);

    await expect(manager.syncNow(false, false, false)).resolves.toBe(true);

    expect(repo.importSharedAccountsWithSummary).not.toHaveBeenCalled();
    expect(repo.setAccountEnabledFromSync).not.toHaveBeenCalled();
    const sanitized = await decryptSyncPayload(state.get("codexManager.encryptedSync.v1") as string, PASSPHRASE);
    expect(sanitized.accounts).toEqual([]);
    expect(state.get("codexManager.encryptedSync.localEnablement.v1")).toEqual([]);
    manager.dispose();
  });

  it("authenticates real-time peer heartbeats with the encrypted sync passphrase", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: { get: vi.fn(), update: vi.fn(async () => undefined), setKeysForSync: vi.fn() },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "device-one"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const manager = new EncryptedSyncManager(context, {} as never);
    const payload = JSON.stringify({ deviceId: "device-one", sentAt: 123 });
    const signature = await manager.signRealtimePeerPayload(payload);

    expect(signature).toEqual(expect.any(String));
    await expect(manager.verifyRealtimePeerPayload(payload, signature!)).resolves.toBe(true);
    await expect(manager.verifyRealtimePeerPayload(`${payload}x`, signature!)).resolves.toBe(false);
    manager.dispose();
  });

  it("preserves explicit local enablement after peer heartbeat authority is lost", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    const claim = createSyncAccountEnablement({
      accountId: "one",
      deviceId: "device-one",
      deviceName: "This PC",
      enabled: true,
      now: 500
    });
    const state = new Map<string, unknown>([["codexManager.encryptedSync.localEnablement.v1", [claim]]]);
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string) => state.get(key) as T | undefined,
        update: vi.fn(async (key: string, value: unknown) => state.set(key, value)),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "device-one"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const repo = {
      listAccounts: vi.fn(async () => [
        { id: "one", enabled: true },
        { id: "two", enabled: true }
      ]),
      setAccountEnabledFromSync: vi.fn(async () => undefined)
    };
    const manager = new EncryptedSyncManager(context, repo as never);

    await expect(manager.fenceLocalAccountsAfterPresenceLoss()).resolves.toEqual([]);
    expect(repo.setAccountEnabledFromSync).not.toHaveBeenCalled();
    expect(state.get("codexManager.encryptedSync.localEnablement.v1")).toEqual([claim]);
    manager.dispose();
  });

  it("automatically disables a locally enabled foreign claim when rescue is turned off", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    const account = createEntry("one", 100);
    const remotePayload = createPayload([account]);
    const claimAt = Date.now();
    remotePayload.enablementRegistry = [
      createSyncAccountEnablement({
        accountId: "one",
        deviceId: "office-device",
        deviceName: "Office PC",
        enabled: true,
        now: claimAt,
        lastSyncedAt: claimAt
      })
    ];
    const state = new Map<string, unknown>([
      ["codexManager.encryptedSync.v1", await encryptSyncPayload(remotePayload, PASSPHRASE)]
    ]);
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string, fallback?: T) => (state.has(key) ? (state.get(key) as T) : fallback),
        update: vi.fn(async (key: string, value: unknown) => {
          if (value === undefined) state.delete(key);
          else state.set(key, value);
        }),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "laptop-device"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const repo = {
      listAccounts: vi.fn(async () => [{ id: "one", enabled: true }]),
      setAccountEnabledFromSync: vi.fn(async () => undefined)
    };
    const manager = new EncryptedSyncManager(context, repo as never);

    await manager.start();

    expect(repo.setAccountEnabledFromSync).not.toHaveBeenCalled();
    await expect(manager.canAutomateAccountAfterVaultRefresh("one")).resolves.toBe(false);
    await expect(manager.prepareAccountSwitch("one")).rejects.toThrow(/Office PC/i);
    expect(manager.canAutomateAccount("one")).toBe(false);
    expect(getSyncedAccountLeases()).toEqual([
      expect.objectContaining({ accountId: "one", deviceName: "Office PC", isCurrentDevice: false })
    ]);

    manager.setOnlineDeviceIds(["laptop-device"]);
    expect(getSyncedAccountLeases()).toEqual([
      expect.objectContaining({ accountId: "one", deviceName: "Office PC", online: false })
    ]);
    await expect(manager.prepareAccountSwitch("one")).rejects.toThrow(/Office PC/i);
    await expect(manager.prepareAccountEnablement("one", true)).rejects.toThrow(/Office PC/i);
    expect(manager.canAutomateAccount("one")).toBe(false);
    manager.setOnlineDeviceIds(["laptop-device", "office-device"]);
    expect(getSyncedAccountLeases()).toEqual([
      expect.objectContaining({ accountId: "one", deviceName: "Office PC", online: true })
    ]);
    await expect(manager.prepareAccountSwitch("one")).rejects.toThrow(/Office PC/i);
    manager.setOnlineDeviceIds(undefined);
    await expect(manager.prepareAccountSwitch("one")).rejects.toThrow(/Office PC/i);

    vi.mocked(vscode.commands.executeCommand).mockClear().mockResolvedValue(undefined);
    await expect(manager.setRegistryOverrideEnabled(true, { passphrase: PASSPHRASE })).resolves.toBe(true);
    await expect(manager.prepareAccountSwitch("one")).resolves.toBeUndefined();
    await expect(manager.prepareAccountEnablement("one", true)).resolves.toBeUndefined();
    expect(manager.canRefreshAccount("one")).toBe(true);
    expect(manager.canAutomateAccount("one")).toBe(true);
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("codexManager.refreshAllQuotas", {
      silent: true,
      forceRefresh: true,
      excludeCurrent: false,
      respectQuotaCheckGap: false
    });
    await expect(manager.completeAccountEnablement("one", true)).resolves.toBeUndefined();
    expect(repo.setAccountEnabledFromSync).not.toHaveBeenCalled();
    await expect(manager.setRegistryOverrideEnabled(false)).resolves.toBe(true);
    expect(repo.setAccountEnabledFromSync).toHaveBeenCalledOnce();
    expect(repo.setAccountEnabledFromSync).toHaveBeenCalledWith("one", false);
    expect(isEncryptedSyncRegistryOverrideEnabled()).toBe(false);
    manager.dispose();
  });

  it("removes legacy account-use leases from the next meaningful vault write", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    vi.mocked(vscode.workspace.onDidChangeConfiguration).mockReturnValue({ dispose: vi.fn() });

    const account = createEntry("one", 100);
    const remotePayload = createPayload([account]);
    remotePayload.leases = [
      createSyncAccountLease({ accountId: "one", deviceId: "old-device", deviceName: "Old PC", now: 123 })
    ];
    const state = new Map<string, unknown>([
      ["codexManager.encryptedSync.v1", await encryptSyncPayload(remotePayload, PASSPHRASE)]
    ]);
    const update = vi.fn(async (key: string, value: unknown) => {
      if (value === undefined) state.delete(key);
      else state.set(key, value);
    });
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string) => state.get(key) as T | undefined,
        update,
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "local-device"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const repo = {
      listAccounts: vi.fn(async () => [{ id: "one" }]),
      exportSharedAccounts: vi.fn(async () => [account]),
      importSharedAccountsWithSummary: vi.fn(async () => ({ failedCount: 0 })),
      removeAccount: vi.fn(async () => undefined)
    };
    const manager = new EncryptedSyncManager(context, repo as never);

    await manager.start();
    await manager.syncNow(false, false);

    const rewritten = state.get("codexManager.encryptedSync.v1");
    expect(typeof rewritten).toBe("string");
    const decrypted = await decryptSyncPayload(rewritten as string, PASSPHRASE);
    expect(decrypted.leases).toBeUndefined();
    expect(update).toHaveBeenCalledWith("codexManager.encryptedSync.v1", expect.any(String));
    manager.dispose();
  }, 15_000);

  it("ignores volatile timestamps but detects credential changes", () => {
    const first = createEntry("one", 100, "first");
    const touched = { ...first, last_used: 999 };
    const refreshed = createEntry("one", 200, "second");

    expect(syncAccountsFingerprint([first])).toBe(syncAccountsFingerprint([touched]));
    expect(syncAccountsFingerprint([first])).not.toBe(syncAccountsFingerprint([refreshed]));
  });

  it("prefers the newest credential revision when token expiry is unchanged", () => {
    const older = { ...createEntry("one", 200, "older"), credential_updated_at: 1_000 };
    const newer = { ...createEntry("one", 200, "newer"), credential_updated_at: 2_000 };

    expect(mergeSyncAccounts([older], [newer])[0]?.tokens?.refresh_token).toBe("newer");
  });

  it("prefers server-issued token freshness when PC clocks disagree", () => {
    const staleFromFastClock = {
      ...createEntry("one", 200, "stale"),
      credential_updated_at: 9_000_000
    };
    const freshFromSlowClock = {
      ...createEntry("one", 300, "fresh"),
      credential_updated_at: 1_000
    };

    expect(mergeSyncAccounts([staleFromFastClock], [freshFromSlowClock])[0]?.tokens?.refresh_token).toBe("fresh");
  });

  it("does not import remote credentials or alter local token automation errors", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" || key === "encryptedSyncClaimAllAccountsEnabled" ? true : fallback),
      update: vi.fn(),
      inspect: vi.fn()
    } as unknown as vscode.WorkspaceConfiguration);
    const local = createEntry("one", 100, "expired-refresh");
    const remote = createEntry("one", 200, "reauthorized-refresh");
    const state = new Map<string, unknown>([
      ["codexManager.encryptedSync.v1", await encryptSyncPayload(createPayload([remote]), PASSPHRASE)]
    ]);
    const context = {
      subscriptions: [] as vscode.Disposable[],
      globalState: {
        get: <T>(key: string) => state.get(key) as T | undefined,
        update: vi.fn(async (key: string, value: unknown) => {
          if (value === undefined) state.delete(key);
          else state.set(key, value);
        }),
        setKeysForSync: vi.fn()
      },
      secrets: {
        get: vi.fn(async (key: string) =>
          key === "codexManager.encryptedSync.passphrase" ? PASSPHRASE : "laptop-device"
        ),
        store: vi.fn(async () => undefined),
        delete: vi.fn(async () => undefined)
      }
    } as unknown as vscode.ExtensionContext;
    const repo = {
      listAccounts: vi.fn(async () => [{ id: "one", enabled: true }]),
      exportSharedAccounts: vi.fn(async () => [local]),
      importSharedAccountsWithSummary: vi.fn(async () => ({ failedCount: 0 })),
      removeAccount: vi.fn(async () => undefined),
      invalidateCachedIndex: vi.fn(),
      setAccountEnabledFromSync: vi.fn(async () => undefined)
    };
    markTokenAutomationRefreshFailure("one", "API returned 401: token expired");
    const manager = new EncryptedSyncManager(context, repo as never);

    await expect(manager.syncNow(false, false, false)).resolves.toBe(true);

    expect(repo.invalidateCachedIndex).toHaveBeenCalled();
    expect(repo.importSharedAccountsWithSummary).not.toHaveBeenCalled();
    expect(getTokenAutomationSnapshot().accounts.one?.lastError).toContain("token expired");
    const sanitized = await decryptSyncPayload(state.get("codexManager.encryptedSync.v1") as string, PASSPHRASE);
    expect(sanitized.accounts).toEqual([]);
    manager.dispose();
  });

  it("rejects malformed session metadata and oversized credentials", async () => {
    const malformed = {
      ...createEntry("one", 100),
      email: 42
    } as unknown as SyncAccountEntry;
    await expect(encryptSyncPayload(createPayload([malformed]), PASSPHRASE)).rejects.toThrow(/invalid account/i);

    const oversized = createEntry("one", 100);
    oversized.tokens!.access_token = "x".repeat(512 * 1024 + 1);
    await expect(encryptSyncPayload(createPayload([oversized]), PASSPHRASE)).rejects.toThrow(/invalid account/i);
  });

  it("drops unsupported remote account fields after authenticated decryption", async () => {
    const account = {
      ...createEntry("one", 100),
      quota: { hourly_percentage: 50 },
      tags: ["device-local"]
    };
    const encrypted = await encryptSyncPayload(createPayload([account]), PASSPHRASE);
    const decrypted = await decryptSyncPayload(encrypted, PASSPHRASE);

    expect(decrypted.accounts[0]?.quota).toBeUndefined();
    expect(decrypted.accounts[0]?.tags).toBeUndefined();
  });
});

function createPayload(accounts: SyncAccountEntry[]): SyncPayload {
  return {
    format: "codex-manager-encrypted-sync",
    version: 1,
    updatedAt: 123,
    deviceId: "device-one",
    accounts
  };
}

function createEntry(id: string, expiresAt: number, refreshToken = "refresh"): SyncAccountEntry {
  return {
    id,
    email: `${id}@example.com`,
    account_id: `account-${id}`,
    tokens: {
      id_token: jwt(expiresAt),
      access_token: jwt(expiresAt),
      refresh_token: refreshToken,
      account_id: `account-${id}`
    },
    created_at: 1,
    last_used: expiresAt
  };
}

function jwt(expiresAt: number): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode({ exp: expiresAt })}.signature`;
}

async function encryptLegacySyncPayload(payload: SyncPayload, passphrase: string): Promise<string> {
  const salt = Buffer.alloc(16, 1);
  const iv = Buffer.alloc(12, 2);
  const key = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(passphrase, salt, 32, { N: 131_072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 }, (error, value) => {
      if (error) {
        reject(error);
      } else {
        resolve(value);
      }
    });
  });
  const header = {
    format: payload.format,
    version: payload.version,
    updatedAt: payload.updatedAt,
    deviceId: payload.deviceId
  };
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify(header), "utf8"));
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(payload), "utf8"), { level: 9 });
  const ciphertext = Buffer.concat([cipher.update(compressed), cipher.final()]);
  return JSON.stringify({
    ...header,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ciphertext: ciphertext.toString("base64")
  });
}
