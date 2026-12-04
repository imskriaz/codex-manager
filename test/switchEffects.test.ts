import * as vscode from "vscode";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  autoReloadWindowForAccount,
  deferWindowReloadForAccount,
  reloadWindowNow,
  promptWindowReloadForAccount,
  scheduleExtensionHostReload
} from "../src/application/accounts/switchEffects";
import {
  clearQueuedAccountSwitch,
  getQueuedAccountSwitch,
  setCurrentWindowRuntimeAccountId
} from "../src/presentation/workbench/windowRuntimeAccount";

describe("account switch reload effects", () => {
  it("joins concurrent Reload actions in one capture and restart", async () => {
    let release: (() => void) | undefined;
    vi.mocked(vscode.commands.executeCommand).mockImplementation(async (command) => {
      if (command === "codexManager.prepareDashboardForExtensionHostRestart")
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      return undefined;
    });
    const first = reloadWindowNow();
    const second = reloadWindowNow();
    release?.();
    await Promise.all([first, second]);
    expect(
      vi
        .mocked(vscode.commands.executeCommand)
        .mock.calls.filter(([command]) => command === "workbench.action.reloadWindow")
    ).toHaveLength(1);
  });

  it("continues reload with a visible warning when capture fails", async () => {
    vi.mocked(vscode.commands.executeCommand).mockRejectedValueOnce(new Error("storage full"));
    await expect(reloadWindowNow()).resolves.toBe(true);
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining("storage full"));
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("workbench.action.reloadWindow");
  });

  it("upgrades preservation when a later scheduled request needs it", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(vscode.commands.executeCommand).mockResolvedValue(undefined);
      scheduleExtensionHostReload(undefined, 10, "first", false);
      scheduleExtensionHostReload(undefined, 10, "second", true);
      await vi.advanceTimersByTimeAsync(10);
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith(
        "codexManager.prepareDashboardForExtensionHostRestart",
        expect.objectContaining({ autoResume: true })
      );
    } finally {
      vi.useRealTimers();
    }
  });
  beforeEach(() => {
    vi.mocked(vscode.extensions.getExtension).mockReturnValue({ isActive: true } as never);
    vi.mocked(vscode.commands.executeCommand).mockReset();
    vi.mocked(vscode.window.showInformationMessage).mockReset();
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) =>
        key === "crossWindowAccountModeEnabled" || key === "autoSwitchReloadWindowEnabled" ? true : ["autoResumeEnabled", "autoSwitchEnabled"].includes(key) ? false : fallback
    } as vscode.WorkspaceConfiguration);
    setCurrentWindowRuntimeAccountId("current-account");
    clearQueuedAccountSwitch();
  });

  it("schedules automatic reload without a second prompt for shared-account windows", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
        get: (key: string, fallback?: unknown) => (key === "autoSwitchReloadWindowEnabled" ? true : fallback)
      } as vscode.WorkspaceConfiguration);
      vi.mocked(vscode.commands.executeCommand).mockResolvedValue(undefined);
      await expect(promptWindowReloadForAccount({ id: "shared-next", email: "next@example.com" })).resolves.toBe(true);
      expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(300);
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith(
        "codexManager.prepareDashboardForExtensionHostRestart",
        expect.objectContaining({ autoResume: true })
      );
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith("workbench.action.reloadWindow");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reloads the window when the official Codex extension owns the runtime", async () => {
    vi.mocked(vscode.commands.executeCommand).mockResolvedValue(undefined);

    await expect(autoReloadWindowForAccount("next-account")).resolves.toBe(true);

    expect(vscode.commands.executeCommand).toHaveBeenNthCalledWith(
      1,
      "codexManager.prepareDashboardForExtensionHostRestart",
      expect.objectContaining({ autoResume: true })
    );
    expect(vscode.commands.executeCommand).toHaveBeenNthCalledWith(2, "notifications.clearAll");
    expect(vscode.commands.executeCommand).toHaveBeenNthCalledWith(4, "workbench.action.reloadWindow");
    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith("workbench.action.restartExtensionHost");
  });

  it("reloads a running Codex extension despite retired Off settings", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (_key: string, fallback?: unknown) => fallback === true ? false : fallback } as never);
    await expect(autoReloadWindowForAccount("next-account")).resolves.toBe(true);
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("workbench.action.reloadWindow");
  });

  it.each([undefined, { isActive: false }])("keeps a Manager sidebar running without an active Codex extension", async extension => {
    vi.mocked(vscode.extensions.getExtension).mockReturnValue(extension as never);
    await expect(autoReloadWindowForAccount("next-account")).resolves.toBe(false);
    expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
  });

  it("cancels automatic reload if Codex stops during session capture", async () => {
    let finishCapture!: () => void;
    vi.mocked(vscode.commands.executeCommand).mockImplementation(async command => {
      if (command === "codexManager.prepareDashboardForExtensionHostRestart") await new Promise<void>(resolve => { finishCapture = resolve; });
    });
    const automatic = autoReloadWindowForAccount("next-account");
    vi.mocked(vscode.extensions.getExtension).mockReturnValue({ isActive: false } as never);
    finishCapture();
    await expect(automatic).resolves.toBe(false);
    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith("workbench.action.reloadWindow");
    expect(getQueuedAccountSwitch()?.toAccountId).toBe("next-account");
  });

  it("preserves an explicit scheduled reload coalesced with an automatic request", async () => {
    vi.useFakeTimers();
    try {
      scheduleExtensionHostReload(undefined, 10, "automatic", true, true);
      scheduleExtensionHostReload(undefined, 10, "manual", true);
      vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
        get: (key: string, fallback?: unknown) => ["autoSwitchReloadWindowEnabled", "autoResumeEnabled", "autoSwitchEnabled"].includes(key) ? false : fallback
      } as vscode.WorkspaceConfiguration);
      await vi.advanceTimersByTimeAsync(10);
      expect(vscode.commands.executeCommand).toHaveBeenCalledWith("workbench.action.reloadWindow");
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to a full window reload when the extension host restart fails", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => ["autoSwitchReloadWindowEnabled", "autoResumeEnabled", "autoSwitchEnabled"].includes(key) ? false : fallback
    } as vscode.WorkspaceConfiguration);
    vi.mocked(vscode.extensions.getExtension).mockReturnValueOnce({ isActive: true } as never).mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(vscode.window.showInformationMessage).mockResolvedValue("Reload Now" as never);
    vi.mocked(vscode.commands.executeCommand).mockImplementation(async (command: string) => {
      if (command === "workbench.action.restartExtensionHost") {
        throw new Error("Command unavailable");
      }
      return undefined;
    });

    await expect(autoReloadWindowForAccount("next-account", false)).resolves.toBe(true);

    expect(vscode.commands.executeCommand).toHaveBeenNthCalledWith(
      1,
      "codexManager.prepareDashboardForExtensionHostRestart",
      expect.objectContaining({ autoResume: true })
    );
    expect(vscode.commands.executeCommand).toHaveBeenNthCalledWith(2, "notifications.clearAll");
    expect(vscode.commands.executeCommand).toHaveBeenNthCalledWith(4, "workbench.action.restartExtensionHost");
    expect(vscode.commands.executeCommand).toHaveBeenNthCalledWith(5, "workbench.action.reloadWindow");
  });

  it("captures goal-filtered sessions for the manual Reload button", async () => {
    vi.mocked(vscode.commands.executeCommand).mockResolvedValue(undefined);
    await expect(reloadWindowNow()).resolves.toBe(true);
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith(
      "codexManager.prepareDashboardForExtensionHostRestart",
      expect.objectContaining({ autoResume: true })
    );
  });

  it("continues a requested reload if clearing stale notifications fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(vscode.commands.executeCommand).mockImplementation(async (command: string) => {
      if (command === "notifications.clearAll") throw new Error("Clear unavailable");
      return undefined;
    });

    await expect(autoReloadWindowForAccount("next-account")).resolves.toBe(true);

    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("notifications.clearAll");
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("workbench.action.reloadWindow");
  });

  it("reports a delayed unload reload failure to both its host callback and VS Code", async () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const secondHostError = vi.fn();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(vscode.commands.executeCommand).mockImplementation(async (command: string) => {
      if (command === "workbench.action.reloadWindow" || command === "workbench.action.reloadWindow") {
        throw new Error("Reload unavailable");
      }
      return undefined;
    });

    scheduleExtensionHostReload(onError, 10);
    scheduleExtensionHostReload(secondHostError, 10);
    expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10);

    expect(vscode.commands.executeCommand).toHaveBeenCalledWith(
      "codexManager.prepareDashboardForExtensionHostRestart",
      expect.objectContaining({ autoResume: false })
    );
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("Reload unavailable"));
    expect(secondHostError).toHaveBeenCalledWith(expect.stringContaining("Reload unavailable"));
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(expect.stringContaining("Reload unavailable"));
    vi.useRealTimers();
  });

  it("coalesces duplicate delayed reload requests into one host restart", async () => {
    vi.useFakeTimers();
    vi.mocked(vscode.commands.executeCommand).mockResolvedValue(undefined);

    const first = scheduleExtensionHostReload(undefined, 10);
    const second = scheduleExtensionHostReload(undefined, 10);
    expect(second).toBe(first);
    await vi.advanceTimersByTimeAsync(10);

    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("workbench.action.reloadWindow");
    expect(
      vi
        .mocked(vscode.commands.executeCommand)
        .mock.calls.filter(([command]) => command === "workbench.action.reloadWindow")
    ).toHaveLength(1);
    vi.useRealTimers();
  });
});
