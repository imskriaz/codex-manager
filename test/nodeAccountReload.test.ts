import { expect, it, vi } from "vitest";
import * as vscode from "vscode";
import { needsWindowReloadForAccount, setCurrentWindowRuntimeAccountId } from "../src/presentation/workbench/windowRuntimeAccount";
it("needs no editor reload in Node when the selected account changes", () => {
  setCurrentWindowRuntimeAccountId("old-account");
  vi.mocked(vscode.extensions.getExtension).mockReturnValue({ isActive: true } as never);
  expect(needsWindowReloadForAccount("new-account")).toBe(true);
  Object.defineProperty(vscode.env, "appHost", { configurable: true, value: "node" });
  try { expect(needsWindowReloadForAccount("new-account")).toBe(false); }
  finally { Reflect.deleteProperty(vscode.env, "appHost"); setCurrentWindowRuntimeAccountId(undefined); }
});

it('needs no VS Code reload for a standalone Manager sidebar', () => {
  setCurrentWindowRuntimeAccountId('old-account');
  vi.mocked(vscode.extensions.getExtension).mockReturnValue(undefined);
  try { expect(needsWindowReloadForAccount('new-account')).toBe(false); }
  finally { setCurrentWindowRuntimeAccountId(undefined); }
});

it('does not reload an installed Codex extension until it is running', () => {
  setCurrentWindowRuntimeAccountId('old-account');
  vi.mocked(vscode.extensions.getExtension).mockReturnValue({ isActive: false } as never);
  try { expect(needsWindowReloadForAccount('new-account')).toBe(false); }
  finally { setCurrentWindowRuntimeAccountId(undefined); }
});
