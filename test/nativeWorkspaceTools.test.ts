import { beforeEach, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import * as path from "path";
const files = vi.hoisted(() => ({ root: vi.fn(), read: vi.fn() }));
vi.mock("../src/services/workspaceTools", () => ({ resolveWorkspaceProjectPathAsync: files.root, readWorkspaceFile: files.read }));
import { openNativeWorkspaceTool } from "../src/presentation/dashboard/nativeWorkspaceTools";

beforeEach(() => {
  vi.clearAllMocks();
  files.root.mockResolvedValue(path.resolve("project"));
  files.read.mockResolvedValue({ path: "src/app.ts" });
  Object.assign(vscode.Uri, { parse: vi.fn((value: string) => value) });
  vi.mocked(vscode.env.openExternal).mockResolvedValue(true);
});

it.each([
  ["files", "workbench.view.explorer"], ["env", "workbench.view.explorer"],
  ["git", "workbench.view.scm"], ["reviews", "workbench.view.scm"], ["terminal", "workbench.action.terminal.focus"]
] as const)("opens the native %s tool without creating embedded tools", async (tool, command) => {
  await expect(openNativeWorkspaceTool({ type: "dashboard:native-tool", tool })).resolves.toContain("VS Code");
  expect(vscode.commands.executeCommand).toHaveBeenCalledExactlyOnceWith(command);
});

it("checks the project and file before opening it, preserving an editor's unsaved content", async () => {
  await openNativeWorkspaceTool({ type: "dashboard:native-tool", tool: "files", projectPath: "project", filePath: "src/app.ts" });
  expect(files.read).toHaveBeenCalledWith(path.resolve("project"), "src/app.ts");
  expect(vscode.commands.executeCommand).toHaveBeenCalledWith("vscode.open", expect.objectContaining({ fsPath: path.resolve("project/src/app.ts") }), { preview: true });
});

it("preserves missing, outside-project, and unreadable file failures", async () => {
  files.read.mockRejectedValueOnce(new Error("File is outside the project"));
  await expect(openNativeWorkspaceTool({ type: "dashboard:native-tool", tool: "files", filePath: "../private.txt" })).rejects.toThrow("outside the project");
  expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
});

it("preserves a failed native command", async () => {
  vi.mocked(vscode.commands.executeCommand).mockRejectedValueOnce(new Error("View unavailable"));
  await expect(openNativeWorkspaceTool({ type: "dashboard:native-tool", tool: "git" })).rejects.toThrow("View unavailable");
});

it.each(["file:///private", "command:workbench.action.closeWindow", "https://user:secret@example.com", "invalid"])("rejects unsafe browser links: %s", async url => {
  await expect(openNativeWorkspaceTool({ type: "dashboard:native-tool", tool: "browser", url })).rejects.toThrow();
  expect(vscode.env.openExternal).not.toHaveBeenCalled();
});

it("reports browser success and refusal", async () => {
  const message = { type: "dashboard:native-tool", tool: "browser", url: "https://example.com" } as const;
  await expect(openNativeWorkspaceTool(message)).resolves.toContain("Opened");
  vi.mocked(vscode.env.openExternal).mockResolvedValueOnce(false);
  await expect(openNativeWorkspaceTool(message)).rejects.toThrow("did not open");
});
