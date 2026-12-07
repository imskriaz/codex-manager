import * as vscode from "vscode";
import { waitWithin } from "../../utils/concurrency";
import { publishDashboardRealtime } from "../../services/dashboardRealtime";
import { AutomaticReloadCancelledError, reloadExtensionHostWithSessionCapture } from "../../utils/extensionHostReload";

const reloadExtensionHostWithWindowFallback = (autoResume: boolean, automatic = false): Promise<void> =>
  reloadExtensionHostWithSessionCapture(autoResume, true, automatic);
import type { CodexManagerAccountRecord } from "../../core/types";
import {
  getCurrentWindowRuntimeAccountId,
  clearQueuedAccountSwitch,
  needsWindowReloadForAccount,
  queueAccountSwitch
} from "../../presentation/workbench/windowRuntimeAccount";
import { restartCodexAppIfInstalled } from "../../utils";
import { shouldSuppressDashboardNotifications } from "../../utils/notificationPolicy";
import { recordPersistentEvent } from "../../utils/persistentLog";

let scheduledExtensionHostReload: NodeJS.Timeout | undefined;
const reloadFailureListeners = new Set<(message: string) => void>();
let scheduledAutoResume = false;
let scheduledReloadIsAutomatic = true;

export function scheduleExtensionHostReload(
  onError?: (message: string) => void,
  delayMs = 150,
  changeDescription = "Codex credentials changed",
  autoResume = false,
  automatic = false
): NodeJS.Timeout {
  if (onError) reloadFailureListeners.add(onError);
  scheduledAutoResume ||= autoResume;
  scheduledReloadIsAutomatic &&= automatic;
  if (scheduledExtensionHostReload) {
    return scheduledExtensionHostReload;
  }
  scheduledExtensionHostReload = setTimeout(() => {
    scheduledExtensionHostReload = undefined;
    const preserveSessions = scheduledAutoResume;
    scheduledAutoResume = false;
    const automaticOnly = scheduledReloadIsAutomatic;
    scheduledReloadIsAutomatic = true;
    const failureListeners = [...reloadFailureListeners];
    reloadFailureListeners.clear();
    void reloadExtensionHostWithWindowFallback(preserveSessions, automaticOnly)
      .then(() => {
        clearQueuedAccountSwitch();
      })
      .catch((error: unknown) => {
        if (error instanceof AutomaticReloadCancelledError) {
          if (!automaticOnly) void vscode.window.showInformationMessage(error.message);
          for (const listener of failureListeners) {
            try {
              listener(error.message);
            } catch (callbackError) {
              console.warn("[codexManager] reload cancellation callback failed", callbackError);
            }
          }
          return;
        }
        const detail = error instanceof Error ? error.message : String(error);
        const message = `${changeDescription}, but VS Code could not reload: ${detail}. Run Developer: Reload Window and try again.`;
        console.error("[codexManager] unable to reload after Codex credentials changed", error);
        if (!automaticOnly) void vscode.window.showErrorMessage(message);
        for (const listener of failureListeners) {
          try {
            listener(message);
          } catch (listenerError) {
            console.warn("[codexManager] reload failure callback failed", listenerError);
          }
        }
      });
  }, delayMs);
  return scheduledExtensionHostReload;
}

export async function handleCodexAppRestartPreference(_options?: { allowManualPrompt?: boolean }): Promise<void> {
  try {
    const restarted = await waitWithin(restartCodexAppIfInstalled(), 40_000, "Desktop app restart is still pending. Check the app before restarting it manually.");
    recordPersistentEvent('info', 'desktop-restart', restarted ? 'Desktop app restarted after account change' : 'No running desktop app required restart');
  } catch (error) {
    recordPersistentEvent('warning', 'desktop-restart', 'Desktop app restart could not be confirmed', undefined, error);
    const message = `The account changed, but desktop app restart could not be confirmed: ${error instanceof Error ? error.message : String(error)}`;
    publishDashboardRealtime({ type: "dashboard:notice", level: "warning", message });
    if (!shouldSuppressDashboardNotifications()) void vscode.window.showWarningMessage(message);
  }
}

export function promptWindowReloadForAccount(
  account: Pick<CodexManagerAccountRecord, "id" | "email">,
  _options?: { message?: string }
): Promise<boolean> {
  if (!needsWindowReloadForAccount(account.id)) {
    clearQueuedAccountSwitch();
    return Promise.resolve(false);
  }
  queueAccountChangeForReload(account.id);
  scheduleExtensionHostReload(undefined, 0, "Codex account changed", true, true);
  return Promise.resolve(true);
}

export async function autoReloadWindowForAccount(accountId?: string, automatic = true): Promise<boolean> {
  if (!needsWindowReloadForAccount(accountId)) {
    clearQueuedAccountSwitch();
    return false;
  }

  if (accountId) queueAccountChangeForReload(accountId);

  try {
    await reloadExtensionHostWithWindowFallback(true, automatic);
    clearQueuedAccountSwitch();
    return true;
  } catch (error) {
    if (error instanceof AutomaticReloadCancelledError) {
      if (!automatic) console.info("[codexManager] automatic reload skipped", error.message);
      return false;
    }
    throw error;
  }
}

/** Reload the current VS Code window regardless of the queued-account marker. */
export async function reloadWindowNow(automatic = false): Promise<boolean> {
  await reloadExtensionHostWithWindowFallback(true, automatic);
  clearQueuedAccountSwitch();
  return true;
}

/** Record a browser-dashboard switch that the current window has not reloaded for yet. */
export function deferWindowReloadForAccount(accountId: string): boolean {
  if (!needsWindowReloadForAccount(accountId)) {
    clearQueuedAccountSwitch();
    return false;
  }
  queueAccountChangeForReload(accountId);
  return true;
}

function queueAccountChangeForReload(accountId: string): void {
  const currentWindowAccountId = getCurrentWindowRuntimeAccountId();
  if (currentWindowAccountId !== accountId) {
    queueAccountSwitch(accountId, currentWindowAccountId);
  }
}
