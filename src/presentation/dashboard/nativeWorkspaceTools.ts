import * as path from "path";
import * as vscode from "vscode";
import type { DashboardClientMessage } from "../../domain/dashboard/types";
import { readWorkspaceFile, resolveWorkspaceProjectPathAsync } from "../../services/workspaceTools";

export async function openNativeWorkspaceTool(message: Extract<DashboardClientMessage, { type: "dashboard:native-tool" }>): Promise<string> {
  if (message.tool === "browser") {
    if (!message.url) throw new Error("Choose a link from the conversation to open in your browser.");
    const url = new URL(message.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Choose an HTTP or HTTPS link.");
    if (!await vscode.env.openExternal(vscode.Uri.parse(url.href))) throw new Error("The browser did not open. Retry the link.");
    return "Opened the link in your browser.";
  }
  const commands = { files: "workbench.view.explorer", env: "workbench.view.explorer", git: "workbench.view.scm", reviews: "workbench.view.scm", terminal: "workbench.action.terminal.focus" };
  if (!Object.hasOwn(commands, message.tool)) throw new Error("Choose a supported VS Code workspace tool.");
  if (message.filePath) {
    const root = await resolveWorkspaceProjectPathAsync(message.projectPath);
    const file = await readWorkspaceFile(root, message.filePath);
    await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(path.resolve(root, file.path)), { preview: true });
    return "Opened the file in VS Code.";
  }
  await vscode.commands.executeCommand(commands[message.tool]);
  return "Opened the workspace tool in VS Code.";
}
