import * as path from "path";
import * as vscode from "vscode";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkbenchRefreshCoordinator } from "../src/presentation/workbench/refreshCoordinator";
import { refreshImportedAccountQuota } from "../src/commands";
import { readAuthFile } from "../src/codex";
import { autoReloadWindowForAccount, promptWindowReloadForAccount } from "../src/application/accounts/switchEffects";
import { readCurrentAuthAccountStorageId } from "../src/utils/accountIdentity";
import { getCurrentWindowRuntimeAccountId, setCurrentWindowRuntimeAccountId } from "../src/presentation/workbench/windowRuntimeAccount";
import { CrossWindowOperationBusyError } from "../src/utils/crossWindowOperations";

vi.mock("../src/application/accounts/switchEffects", () => ({
  autoReloadWindowForAccount: vi.fn(),
  promptWindowReloadForAccount: vi.fn()
}));

vi.mock("../src/utils/accountIdentity", () => ({
  readCurrentAuthAccountStorageId: vi.fn()
}));

vi.mock("../src/commands", () => ({
  refreshImportedAccountQuota: vi.fn()
}));

vi.mock("../src/codex", () => ({
  getAuthJsonPath: vi.fn(() => "C:/Users/test/.codex/auth.json"),
  getCodexHomeStateKey: vi.fn(() => "test-home"),
  readAuthFile: vi.fn()
}));

vi.mock("../src/presentation/dashboard", () => ({
  refreshQuotaSummaryPanel: vi.fn()
}));

vi.mock("../src/ui", () => ({
  AccountsStatusBarProvider: class {},
  refreshDetailsPanel: vi.fn()
}));

type ExternalChangeSync = {
  syncActiveAccountFromExternalChange: (
    view: { refresh: () => void; markObservedAuthIdentity: (accountId?: string) => void },
    markVisible: () => void,
    markHidden: () => void,
    isVisible: () => boolean
  ) => Promise<void>;
};

describe("workbench external account synchronization", () => {
  it("retries an unchanged snapshot after a view refresh fails", async () => {
    const repo = {
      listAccounts: vi.fn().mockResolvedValue([]),
      getIndexHealthSummary: vi.fn().mockResolvedValue({ status: "healthy", availableBackups: 0 })
    };
    const refresh = vi.fn().mockRejectedValueOnce(new Error("Dashboard temporarily unavailable")).mockResolvedValue(undefined);
    const coordinator = new WorkbenchRefreshCoordinator({} as never, repo as never, { refresh } as never);
    await expect(coordinator.refreshViewsIfNeeded()).rejects.toThrow("temporarily unavailable");
    await coordinator.refreshViewsIfNeeded();
    await coordinator.refreshViewsIfNeeded();
    expect(refresh).toHaveBeenCalledTimes(2);
  });
  beforeEach(() => {
    vi.mocked(vscode.extensions.getExtension).mockReturnValue({ isActive: true } as never);
    vi.mocked(autoReloadWindowForAccount).mockReset();
    vi.mocked(promptWindowReloadForAccount).mockReset();
    vi.mocked(readCurrentAuthAccountStorageId).mockReset();
    vi.mocked(readAuthFile).mockReset();
    vi.mocked(refreshImportedAccountQuota).mockReset();
    vi.mocked(vscode.window.showInformationMessage).mockReset();
    vi.mocked(vscode.window.showWarningMessage).mockReset();
    vi.mocked(vscode.window.showErrorMessage).mockReset();
    setCurrentWindowRuntimeAccountId("old-account");
  });

  it("automatically binds local auth.json and refreshes quota without notifications", async () => {
    vi.mocked(readAuthFile).mockResolvedValue({
      tokens: { id_token: "id-token", access_token: "access-token" }
    } as never);
    vi.mocked(refreshImportedAccountQuota).mockResolvedValue({ error: undefined } as never);

    const account = {
      id: "local-account",
      email: "local@example.com",
      isActive: true,
      createdAt: 1,
      updatedAt: 2
    };
    const repo = {
      listAccounts: vi.fn(async () => []),
      importCurrentAuth: vi.fn(async () => account)
    };
    const view = { refresh: vi.fn(), markObservedAuthIdentity: vi.fn() };
    const coordinator = new WorkbenchRefreshCoordinator({} as vscode.ExtensionContext, repo as never, {} as never);

    await coordinator.autoImportCurrentAccountIfNeeded(view);

    expect(repo.importCurrentAuth).toHaveBeenCalledTimes(1);
    expect(refreshImportedAccountQuota).toHaveBeenCalledWith(repo, account.id);
    expect(view.refresh).toHaveBeenCalledTimes(1);
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });

  it("binds local auth.json without polling an account owned by another PC", async () => {
    vi.mocked(readAuthFile).mockResolvedValue({
      tokens: { id_token: "id-token", access_token: "access-token" }
    } as never);
    const account = {
      id: "foreign-owned",
      email: "foreign@example.com",
      isActive: true,
      createdAt: 1,
      updatedAt: 2
    };
    const repo = {
      listAccounts: vi.fn(async () => []),
      importCurrentAuth: vi.fn(async () => account)
    };
    const view = { refresh: vi.fn(), markObservedAuthIdentity: vi.fn() };
    const canAutomateAccount = vi.fn(() => false);
    const coordinator = new WorkbenchRefreshCoordinator(
      {} as vscode.ExtensionContext,
      repo as never,
      {} as never,
      canAutomateAccount
    );

    await coordinator.autoImportCurrentAccountIfNeeded(view);

    expect(repo.importCurrentAuth).toHaveBeenCalledOnce();
    expect(canAutomateAccount).toHaveBeenCalledWith(account.id);
    expect(refreshImportedAccountQuota).not.toHaveBeenCalled();
    expect(view.refresh).toHaveBeenCalledOnce();
  });

  it("keeps background binding failures quiet and leaves diagnostics in the log", async () => {
    vi.mocked(readAuthFile).mockResolvedValue({
      tokens: { id_token: "id-token", access_token: "access-token" }
    } as never);
    const importError = new Error("keychain unavailable");
    const repo = {
      listAccounts: vi.fn(async () => []),
      importCurrentAuth: vi.fn(async () => {
        throw importError;
      })
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await new WorkbenchRefreshCoordinator(
      {} as vscode.ExtensionContext,
      repo as never,
      {} as never
    ).autoImportCurrentAccountIfNeeded({ refresh: vi.fn(), markObservedAuthIdentity: vi.fn() });

    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("automatic local auth.json binding skipped"),
      "keychain unavailable"
    );
    warn.mockRestore();
  });

  it("watches the repository's canonical account index path", () => {
    const watchedPatterns: Array<{ base: string; pattern: string }> = [];
    class RelativePattern {
      constructor(
        readonly base: string,
        readonly pattern: string
      ) {}
    }
    const createWatcher = () => ({
      onDidChange: vi.fn(),
      onDidCreate: vi.fn(),
      onDidDelete: vi.fn(),
      dispose: vi.fn()
    });
    (vscode as unknown as { RelativePattern: typeof RelativePattern }).RelativePattern = RelativePattern;
    (
      vscode.workspace as unknown as {
        createFileSystemWatcher: (pattern: RelativePattern) => ReturnType<typeof createWatcher>;
      }
    ).createFileSystemWatcher = vi.fn((pattern) => {
      watchedPatterns.push(pattern);
      return createWatcher();
    });

    const accountsIndexPath = path.join("C:", "Users", "test", ".codex-manager", "accounts-index.json");
    const coordinator = new WorkbenchRefreshCoordinator(
      { subscriptions: [] } as unknown as vscode.ExtensionContext,
      { accountsIndexPath } as never,
      {} as never
    );

    const disposable = coordinator.registerAuthFileWatcher({ refresh: vi.fn(), markObservedAuthIdentity: vi.fn() });

    expect(watchedPatterns).toContainEqual({
      base: path.dirname(accountsIndexPath),
      pattern: path.basename(accountsIndexPath)
    });
    disposable.dispose();
  });

  it.each([Object.assign(new Error('database is locked'), { errcode: 5 }), new CrossWindowOperationBusyError('Codex credentials')])("defers a busy startup identity read without changing the runtime account: %s", async error => {
    vi.mocked(readCurrentAuthAccountStorageId).mockRejectedValueOnce(error).mockResolvedValue('current-account');
    const update = vi.fn().mockResolvedValue(undefined);
    const repo = { listAccounts: vi.fn().mockResolvedValue([{ id: 'current-account', isActive: true }]) };
    const coordinator = new WorkbenchRefreshCoordinator({ workspaceState: { get: () => undefined, update } } as never, repo as never, {} as never);
    await expect(coordinator.initializeObservedAuthIdentity()).resolves.toBeUndefined();
    expect(getCurrentWindowRuntimeAccountId()).toBe('old-account');
    expect(update).not.toHaveBeenCalled();
    await coordinator.initializeObservedAuthIdentity();
    expect(getCurrentWindowRuntimeAccountId()).toBe('current-account');
    expect(vscode.window.showErrorMessage).not.toHaveBeenCalled();
  });

  it("preserves non-contention startup identity errors", async () => {
    const error = new Error('Credential storage unavailable');
    vi.mocked(readCurrentAuthAccountStorageId).mockRejectedValueOnce(error);
    const coordinator = new WorkbenchRefreshCoordinator({} as never, {} as never, {} as never);
    await expect(coordinator.initializeObservedAuthIdentity()).rejects.toBe(error);
  });

  it("does not reload again when startup already matches the account in auth.json", async () => {
    vi.mocked(readCurrentAuthAccountStorageId).mockResolvedValue("current-account");
    const accounts = [
      { id: "current-account", email: "current@example.com", isActive: true, createdAt: 1, updatedAt: 1 }
    ];
    const repo = {
      syncActiveAccountFromAuthFile: vi.fn(async () => undefined),
      listAccounts: vi.fn(async () => accounts)
    };
    const stored = new Map<string, unknown>();
    const context = {
      workspaceState: {
        get: (key: string) => stored.get(key),
        update: vi.fn(async (key: string, value: unknown) => {
          stored.set(key, value);
        })
      }
    } as unknown as vscode.ExtensionContext;
    const coordinator = new WorkbenchRefreshCoordinator(context, repo as never, {} as never) as unknown as
      ExternalChangeSync & WorkbenchRefreshCoordinator;
    await coordinator.initializeObservedAuthIdentity();

    await coordinator.syncActiveAccountFromExternalChange(
      { refresh: vi.fn(), markObservedAuthIdentity: vi.fn() },
      vi.fn(),
      vi.fn(),
      () => false
    );

    expect(autoReloadWindowForAccount).not.toHaveBeenCalled();
  });

  it("reloads a window changed by another window without showing a notification", async () => {
    vi.mocked(readCurrentAuthAccountStorageId).mockResolvedValue("new-account");
    vi.mocked(autoReloadWindowForAccount).mockResolvedValue(true);

    const accounts = [
      { id: "old-account", email: "old@example.com", isActive: false, createdAt: 1, updatedAt: 1 },
      { id: "new-account", email: "new@example.com", isActive: true, createdAt: 1, updatedAt: 2 }
    ];
    const repo = {
      syncActiveAccountFromAuthFile: vi.fn(async () => undefined),
      listAccounts: vi.fn(async () => accounts)
    };
    const coordinator = new WorkbenchRefreshCoordinator(
      {} as vscode.ExtensionContext,
      repo as never,
      {} as never
    ) as unknown as ExternalChangeSync & { lastObservedAuthIdentity?: string };
    coordinator.lastObservedAuthIdentity = "old-account";

    const view = { refresh: vi.fn(), markObservedAuthIdentity: vi.fn() };
    const markVisible = vi.fn();
    const markHidden = vi.fn();
    await coordinator.syncActiveAccountFromExternalChange(view, markVisible, markHidden, () => false);

    expect(repo.syncActiveAccountFromAuthFile).toHaveBeenCalledTimes(1);
    expect(view.refresh).toHaveBeenCalledTimes(1);
    expect(autoReloadWindowForAccount).toHaveBeenCalledWith("new-account");
    expect(markVisible).toHaveBeenCalledTimes(1);
    expect(markHidden).toHaveBeenCalledTimes(1);
    expect(promptWindowReloadForAccount).not.toHaveBeenCalled();
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
  });

  it("shows a recoverable error when the automatic reload fails", async () => {
    vi.mocked(readCurrentAuthAccountStorageId).mockResolvedValue("new-account");
    vi.mocked(autoReloadWindowForAccount).mockRejectedValue(new Error("restart unavailable"));

    const repo = {
      syncActiveAccountFromAuthFile: vi.fn(async () => undefined),
      listAccounts: vi.fn(async () => [
        { id: "old-account", email: "old@example.com", isActive: false, createdAt: 1, updatedAt: 1 },
        { id: "new-account", email: "new@example.com", isActive: true, createdAt: 1, updatedAt: 2 }
      ])
    };
    const coordinator = new WorkbenchRefreshCoordinator(
      {} as vscode.ExtensionContext,
      repo as never,
      {} as never
    ) as unknown as ExternalChangeSync & { lastObservedAuthIdentity?: string };
    coordinator.lastObservedAuthIdentity = "old-account";

    await coordinator.syncActiveAccountFromExternalChange(
      { refresh: vi.fn(), markObservedAuthIdentity: vi.fn() },
      vi.fn(),
      vi.fn(),
      () => false
    );

    expect(vscode.window.showErrorMessage).not.toHaveBeenCalledWith(expect.stringContaining("restart unavailable"));
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
  });
  it('always binds the valid Codex login, retries failures, and restores a missing saved account', async () => {
    vi.mocked(readCurrentAuthAccountStorageId).mockResolvedValue('external');
    let auth = { tokens: { id_token: 'external-id', access_token: 'external-access', refresh_token: 'first' } };
    vi.mocked(readAuthFile).mockImplementation(async () => auth as never);
    vi.mocked(refreshImportedAccountQuota).mockResolvedValue({ error: undefined } as never);
    const account = { id: 'external', email: 'test@example.test', isActive: true };
    let accounts: typeof account[] = [];
    const repo = { listAccounts: vi.fn(async () => accounts), syncActiveAccountFromAuthFile: vi.fn(async () => undefined),
      importCurrentAuth: vi.fn(async () => { accounts = [account]; return account; }) };
    repo.importCurrentAuth.mockRejectedValueOnce(new Error('Credential storage is temporarily busy.'));
    const coordinator = new WorkbenchRefreshCoordinator({} as never, repo as never, {} as never) as unknown as ExternalChangeSync;
    const view = { refresh: vi.fn(), markObservedAuthIdentity: vi.fn() };
    const reconcile = () => coordinator.syncActiveAccountFromExternalChange(view, vi.fn(), vi.fn(), () => false);
    await reconcile(); expect(repo.importCurrentAuth).toHaveBeenCalledTimes(1);
    await reconcile(); expect(repo.importCurrentAuth).toHaveBeenCalledTimes(2);
    await reconcile(); expect(repo.importCurrentAuth).toHaveBeenCalledTimes(2);
    accounts = [];
    await reconcile(); expect(repo.importCurrentAuth).toHaveBeenCalledTimes(3);
    accounts = [];
    auth = { tokens: { ...auth.tokens, refresh_token: 'reauthorized' } };
    await reconcile(); expect(repo.importCurrentAuth).toHaveBeenCalledTimes(4);
    expect(autoReloadWindowForAccount).not.toHaveBeenCalled();
  });

  it('retries a failed startup import and ignores incomplete auth files', async () => {
    vi.mocked(readCurrentAuthAccountStorageId).mockResolvedValue('external');
    vi.mocked(readAuthFile).mockResolvedValue({ tokens: { id_token: 'id', access_token: 'access' } } as never);
    vi.mocked(refreshImportedAccountQuota).mockResolvedValue({ error: undefined } as never);
    const account = { id: 'external', email: 'test@example.test', isActive: true };
    const repo = { listAccounts: vi.fn(async () => []), syncActiveAccountFromAuthFile: vi.fn(async () => undefined), importCurrentAuth: vi.fn(async () => account) };
    repo.importCurrentAuth.mockRejectedValueOnce(new Error('Storage unavailable'));
    const coordinator = new WorkbenchRefreshCoordinator({} as never, repo as never, {} as never) as unknown as WorkbenchRefreshCoordinator & ExternalChangeSync;
    const view = { refresh: vi.fn(), markObservedAuthIdentity: vi.fn() };
    await coordinator.autoImportCurrentAccountIfNeeded(view);
    await coordinator.syncActiveAccountFromExternalChange(view, vi.fn(), vi.fn(), () => false);
    expect(repo.importCurrentAuth).toHaveBeenCalledTimes(2);
    vi.mocked(readAuthFile).mockResolvedValue({ tokens: { id_token: 'partial' } } as never);
    await coordinator.syncActiveAccountFromExternalChange(view, vi.fn(), vi.fn(), () => false);
    expect(repo.importCurrentAuth).toHaveBeenCalledTimes(2);
  });

});
