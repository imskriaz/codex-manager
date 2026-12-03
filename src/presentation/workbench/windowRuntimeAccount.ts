import { getCodexHomeStateKey } from "../../codex";
import * as vscode from "vscode";

let currentWindowRuntimeAccountId: string | undefined;
let queuedAccountSwitch: { fromAccountId?: string; toAccountId: string; queuedAt: number } | undefined;

export function getCurrentWindowRuntimeAccountId(): string | undefined {
  return currentWindowRuntimeAccountId;
}

export function setCurrentWindowRuntimeAccountId(accountId?: string): void {
  currentWindowRuntimeAccountId = accountId;
  if (accountId && queuedAccountSwitch?.toAccountId === accountId) {
    queuedAccountSwitch = undefined;
  }
}

export function needsWindowReloadForAccount(accountId?: string): boolean {
  if (vscode.env.appHost === "node") return false;
  // Manager's private runtime reads credentials when it starts each turn.
  if (typeof vscode.extensions?.getExtension === 'function' && !vscode.extensions.getExtension('openai.chatgpt')) return false;
  return Boolean(accountId) && currentWindowRuntimeAccountId !== accountId;
}

export function queueAccountSwitch(toAccountId: string, fromAccountId?: string): void {
  queuedAccountSwitch = { fromAccountId, toAccountId, queuedAt: Date.now() };
}

export function getQueuedAccountSwitch():
  { fromAccountId?: string; toAccountId: string; queuedAt: number } | undefined {
  return queuedAccountSwitch;
}

export function clearQueuedAccountSwitch(): void {
  queuedAccountSwitch = undefined;
}

/** Workspace-state key used to remember the account loaded by this extension host. */
export const CURRENT_WINDOW_RUNTIME_ACCOUNT_KEY = "codexManager.currentWindowRuntimeAccountId";

/** CODEX_HOME-scoped workspace-state key; the unscoped constant remains a read-only migration source. */
export function getCurrentWindowRuntimeAccountKey(): string {
  return `${CURRENT_WINDOW_RUNTIME_ACCOUNT_KEY}.${getCodexHomeStateKey()}`;
}
