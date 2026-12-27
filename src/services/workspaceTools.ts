import { runCrossWindowExclusive, sharedPathKey } from "../utils/crossWindowOperations";
import { spawn, type ChildProcessWithoutNullStreams } from "child_process";
import * as crypto from "crypto";
import { promises as fs } from "fs";
import * as fsSync from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { parseWorkspaceGitStatus } from '../domain/workspaceGitStatus';
import { readSafeFileSnapshot, SafeFileReadTimeoutError } from "../utils/safeFileReads";
import type {
  DashboardWorkspaceEnvironment,
  DashboardWorkspaceGitRequest,
  DashboardWorkspaceFile,
  DashboardWorkspaceFileEntry,
  WorkspaceFileDownload,
  DashboardWorkspaceTerminalInfo,
  DashboardWorkspaceTerminalOutput,
  DashboardWorkspaceTerminalResult
} from "../domain/dashboard/types";
import { publishDashboardRealtime } from "./dashboardRealtime";
import { runWithConcurrencyLimit, waitWithin } from "../utils/concurrency";
import { shouldSuppressDashboardNotifications } from "../utils/notificationPolicy";
import { normalizeNativePath } from "../utils/nativePaths";
import { getCodexManagerConfiguration, normalizeWorkspaceTextFileLimitMb } from '../infrastructure/config/extensionSettings';
import { sharedTerminalInfo, findSharedTerminal, disposeSharedTerminals, workspaceTerminal } from './workspaceTerminalPty';

const MAX_COMMAND_CHARS = 8_000;
const MAX_OUTPUT_BYTES = 256 * 1024;
const COMMAND_TIMEOUT_MS = 120_000;
const GIT_TIMEOUT_MS = 30_000;
const MAX_PREVIEW_BYTES = 8 * 1024 * 1024;
const MAX_TREE_ENTRIES = 5_000;
const WORKSPACE_READ_TIMEOUT_MS = 5_000;
const HIDDEN_TREE_DIRECTORIES = new Set([".git", "node_modules", ".workspace-history", ".workspace-trash"]);
const activeTerminalCommands = new Map<string, ChildProcessWithoutNullStreams>();
const activeTerminalCancels = new Map<string, () => void>();
const nativeTerminalIds = new WeakMap<vscode.Terminal, string>();
const knownIdleTerminals = new WeakSet<vscode.Terminal>();
const uncertainTerminals = new WeakSet<vscode.Terminal>();
const startingTerminals = new Set<string>();
function nativeTerminalId(terminal: vscode.Terminal): string {
  let id = nativeTerminalIds.get(terminal);
  if (!id) { id = `native-terminal:${crypto.randomUUID()}`; nativeTerminalIds.set(terminal, id); }
  return id;
}
function findNativeTerminal(id: string | undefined): vscode.Terminal | undefined {
  const shared = findSharedTerminal(id); if (shared) return shared;
  const terminals = vscode.window.terminals ?? [];
  return terminals.find((terminal) => nativeTerminalId(terminal) === id)
    ?? terminals.find((terminal) => terminal.name === id);
}
const dashboardTerminalExecutions = new WeakSet<vscode.TerminalShellExecution>();
const startingDashboardCommands = new Set<string>();
const observedTerminalExecutions = new Map<vscode.TerminalShellExecution, {
  terminal: vscode.Terminal;
  id: string;
  terminalId: string;
  command: string;
  cwd: string;
  startedAt: number;
  output: string;
  emit: ReturnType<typeof createTerminalOutputEmitter>;
  reading: Promise<void>;
  cancelled: boolean;
  cancelTimeout?: ReturnType<typeof setTimeout>;
}>();
const cancelledTerminalCommands = new Set<string>();
const environmentReads = new Map<string, Promise<DashboardWorkspaceEnvironment>>();
export function invalidateWorkspaceEnvironment(cwd: string): void { environmentReads.delete(cwd); }
let resolvedWindowsPowerShell: Promise<string> | undefined;

type ProcessResult = {
  stdout: string;
  stderr: string;
  exitCode?: number;
  durationMs: number;
  cancelled: boolean;
  timedOut: boolean;
};

export class WorkspaceTerminalCommandError extends Error {
  constructor(
    message: string,
    readonly result: DashboardWorkspaceTerminalResult
  ) {
    super(message);
    this.name = "WorkspaceTerminalCommandError";
  }
}

export function resolveWorkspaceProjectPath(projectPath: string | undefined): string {
  const selected = normalizeNativePath(projectPath?.trim() ?? "");
  if (!selected || !path.isAbsolute(selected)) throw new Error("Select this session's project folder before using workspace actions.");
  const requested = path.resolve(selected);
  const allowed = (vscode.workspace.workspaceFolders ?? []).map((folder) => path.resolve(normalizeNativePath(folder.uri.fsPath)));
  if (
    allowed.some((root) => path.relative(root, requested) === "" || isPathInside(root, requested))
  ) {
    return requested;
  }
  // Codex sessions may run in a project that is not opened as a VS Code
  // folder. Keep the same canonical path and safety checks for that existing
  // directory so environment, files, and terminals remain usable.
  try {
    if (fsSync.statSync(requested).isDirectory()) return requested;
  } catch {
    // Fall through to the actionable validation error below.
  }
  throw new Error("The selected project is not an open workspace folder.");
}

export async function resolveWorkspaceProjectPathAsync(projectPath: string | undefined): Promise<string> {
  const selected = normalizeNativePath(projectPath?.trim() ?? "");
  if (!selected || !path.isAbsolute(selected)) throw new Error("Select this session's project folder before using workspace actions.");
  const requested = path.resolve(selected);
  const allowed = (vscode.workspace.workspaceFolders ?? []).map((folder) => path.resolve(normalizeNativePath(folder.uri.fsPath)));
  if (allowed.some((root) => path.relative(root, requested) === "" || isPathInside(root, requested))) return requested;
  try {
    if ((await waitWithin(fs.stat(requested), WORKSPACE_READ_TIMEOUT_MS, "The project folder did not respond. Reconnect it and retry.")).isDirectory()) return requested;
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error;
    // Fall through to the actionable validation error below.
  }
  throw new Error("The selected project is not an open workspace folder.");
}

export async function readWorkspaceGitHistory(projectPath: string, request: DashboardWorkspaceGitRequest = {}): Promise<Pick<DashboardWorkspaceEnvironment, 'gitHistory' | 'gitCommit'>> {
  const hashPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
  // shortcut: preview the first 10,050 project commits; use native Git for deeper history.
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
    request.ref !== undefined && (typeof request.ref !== 'string' || !hashPattern.test(request.ref)) ||
    request.commit !== undefined && (typeof request.commit !== 'string' || !hashPattern.test(request.commit)) ||
    request.offset !== undefined && (!Number.isSafeInteger(request.offset) || request.offset < 0 || request.offset > 10000)) throw new Error('Choose a valid Git history page or commit.');
  const cwd = await resolveWorkspaceProjectPathAsync(projectPath);
  if (request.commit) {
    const result = await runProcess('git', ['show', '--format=', '--patch', '--root', '--diff-merges=first-parent', '--no-ext-diff', '--no-textconv', '--no-color', '--relative', `${request.commit}^{commit}`, '--', '.'], cwd, GIT_TIMEOUT_MS);
    if (result.timedOut || result.exitCode !== 0) throw new Error(result.stderr.trim() || 'This commit is unavailable. Refresh history and select it again.');
    return { gitCommit: { hash: request.commit, diff: result.stdout, truncated: Buffer.byteLength(result.stdout, 'utf8') >= MAX_OUTPUT_BYTES } };
  }
  const offset = request.offset ?? 0;
  const head = await runProcess('git', ['rev-parse', '--verify', '--quiet', `${request.ref ?? 'HEAD'}^{commit}`], cwd, GIT_TIMEOUT_MS);
  if (head.timedOut) throw new Error('Git history timed out. Refresh history to retry.');
  if (head.exitCode !== 0) {
    if (!request.ref && head.exitCode === 1) return { gitHistory: { offset: 0, hasMore: false, commits: [] } };
    throw new Error(head.stderr.trim() || 'This history reference is unavailable. Refresh history to retry.');
  }
  const ref = head.stdout.trim();
  if (!hashPattern.test(ref)) throw new Error('The Git history reference could not be verified.');
  const result = await runProcess('git', ['log', '-51', `--skip=${offset}`, '--format=%H%x00%an%x00%aI%x00%s%x00', '--no-show-signature', ref, '--', '.'], cwd, GIT_TIMEOUT_MS);
  if (result.timedOut || result.exitCode !== 0) throw new Error(result.stderr.trim() || 'Git history could not be read.');
  const fields = result.stdout.split('\0'), commits: NonNullable<DashboardWorkspaceEnvironment['gitHistory']>['commits'] = [];
  for (let index = 0; index + 4 < fields.length; index += 4) {
    const hash = fields[index]!.trim();
    if (!hashPattern.test(hash)) throw new Error('Git returned an invalid history record. Refresh history to retry.');
    commits.push({ hash, author: fields[index + 1]!.slice(0, 512), date: fields[index + 2]!.slice(0, 128), subject: fields[index + 3]!.slice(0, 4096) });
  }
  return { gitHistory: { ref, offset, hasMore: commits.length > 50 || commits.length > 0 && Buffer.byteLength(result.stdout, 'utf8') >= MAX_OUTPUT_BYTES, commits: commits.slice(0, 50) } };
}

export async function readWorkspaceEnvironment(projectPath: string | undefined, includeBranchDiff = false, gitHistory?: DashboardWorkspaceGitRequest): Promise<DashboardWorkspaceEnvironment> {
  const selected = normalizeNativePath(projectPath?.trim() ?? '');
  if (selected && path.isAbsolute(selected)) {
    const recorded = path.resolve(selected);
    try {
      const folder = await waitWithin(fs.stat(recorded), WORKSPACE_READ_TIMEOUT_MS, 'The recorded project folder did not respond.');
      if (!folder.isDirectory()) throw Object.assign(new Error('The project path is not a folder.'), { code: 'ENOTDIR' });
    } catch (error) {
      if (includeBranchDiff || gitHistory !== undefined) throw error;
      const code = (error as NodeJS.ErrnoException).code;
      const missing = code === 'ENOENT' || code === 'ENOTDIR';
      return { projectPath: recorded, projectName: path.basename(recorded), availability: missing ? 'missing' : 'unavailable',
        warning: missing ? 'This session’s recorded folder no longer exists on this system. Conversation history is still available. Restore the folder to use files, Git or terminals.'
          : 'This session’s recorded folder cannot be read on this system. Conversation history is still available. Check access or reconnect the drive, then refresh.',
        isGitRepository: false, changes: 0, additions: 0, deletions: 0, ahead: 0, behind: 0, hasRemote: false };
    }
  }
  const cwd = await resolveWorkspaceProjectPathAsync(projectPath);
  let read = environmentReads.get(cwd);
  if (!read) {
    read = readWorkspaceEnvironmentInternal(cwd).finally(() => {
      if (environmentReads.get(cwd) === read) environmentReads.delete(cwd);
    });
    environmentReads.set(cwd, read);
  }
  const environment = await read;
  if (gitHistory !== undefined) {
    if (!environment.isGitRepository) throw new Error('This project is not a Git repository.');
    return { ...environment, ...await readWorkspaceGitHistory(cwd, gitHistory) };
  }
  if (!includeBranchDiff) return environment;
  if (!environment.isGitRepository) throw new Error("This project is not a Git repository. Select a Git project before comparing branches.");
  const upstream = await runProcess("git", ["rev-parse", "--verify", "@{upstream}"], cwd, GIT_TIMEOUT_MS);
  if (upstream.timedOut) throw new Error("Git comparison timed out. Refresh the comparison to try again.");
  let reference = upstream.exitCode === 0 ? "@{upstream}" : "HEAD";
  if (upstream.exitCode !== 0) {
    const head = await runProcess("git", ["rev-parse", "--verify", "HEAD"], cwd, GIT_TIMEOUT_MS);
    if (head.timedOut) throw new Error("Git comparison timed out. Refresh the comparison to try again.");
    if (head.exitCode !== 0) reference = "";
  }
  const diff = await runProcess("git", ["diff", "--no-ext-diff", "--no-color", "--relative", ...(reference ? [reference] : ["--cached"]), "--", "."], cwd, GIT_TIMEOUT_MS);
  if (diff.timedOut) throw new Error("Git comparison timed out. Refresh the comparison to try again.");
  if (diff.exitCode !== 0) throw new Error(diff.stderr.trim() || "Git comparison failed. Refresh to try again.");
  return { ...environment, branchDiff: diff.stdout, branchDiffBase: reference === "@{upstream}" ? environment.upstream ?? reference : reference || "empty tree", branchDiffTruncated: Buffer.byteLength(diff.stdout, "utf8") >= MAX_OUTPUT_BYTES };
}

export async function listWorkspaceFiles(projectPath: string | undefined): Promise<{ files: DashboardWorkspaceFileEntry[]; warning?: string }> {
  const root = await resolveWorkspaceProjectPathAsync(projectPath);
  const folders = new Map<string, DashboardWorkspaceFileEntry[]>();
  const pending: Array<{ directory: string; depth: number }> = [];
  const deadline = Date.now() + WORKSPACE_READ_TIMEOUT_MS;
  let count = 0, incomplete = false, limited = false;
  let firstFailure: string | undefined;
  const visit = async ({ directory, depth }: { directory: string; depth: number }): Promise<void> => {
    if (count >= MAX_TREE_ENTRIES) { limited = true; return; }
    if (Date.now() >= deadline && directory !== root) { incomplete = true; return; }
    let children;
    try {
      children = await workspaceReadBeforeDeadline(fs.readdir(directory, { withFileTypes: true }), deadline,
        "The project folder did not respond. Check access or reconnect the drive, then refresh files.");
    } catch (error) {
      if (directory === root) throw error;
      incomplete = true;
      firstFailure ??= `${path.relative(root, directory)}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300);
      return;
    }
    children.sort((left, right) => {
      if (left.isDirectory() !== right.isDirectory()) return left.isDirectory() ? -1 : 1;
      return left.name.localeCompare(right.name, undefined, { sensitivity: "base" });
    });
    const entries: DashboardWorkspaceFileEntry[] = [];
    folders.set(directory, entries);
    for (const child of children) {
      if (child.isSymbolicLink() || (child.isDirectory() && HIDDEN_TREE_DIRECTORIES.has(child.name))) continue;
      if (!child.isDirectory() && !child.isFile()) continue;
      if (count >= MAX_TREE_ENTRIES) { limited = true; break; }
      const absolute = path.join(directory, child.name);
      const relative = path.relative(root, absolute).replace(/\\/g, "/");
      count++;
      if (child.isDirectory()) {
        entries.push({ path: relative, name: child.name, type: "directory", depth });
        pending.push({ directory: absolute, depth: depth + 1 });
      } else if (child.isFile()) {
        entries.push({ path: relative, name: child.name, type: "file", depth });
      }
    }
  };
  await visit({ directory: root, depth: 0 });
  // Read sibling folders together so a large or busy subtree cannot hide the root files.
  await runWithConcurrencyLimit(pending, 8, visit);
  const files: DashboardWorkspaceFileEntry[] = [], stack = [...(folders.get(root) ?? [])].reverse();
  while (stack.length) {
    const entry = stack.pop()!;
    files.push(entry);
    if (entry.type === "directory") {
      const children = folders.get(path.join(root, entry.path)) ?? [];
      for (let index = children.length - 1; index >= 0; index--) stack.push(children[index]!);
    }
  }
  return { files, ...(limited || incomplete ? { warning: limited
    ? "Showing the first 5,000 project entries. Open the project in VS Code to browse the full tree."
    : `Some folders could not be read in time or are unavailable. Readable files are shown; refresh to retry.${firstFailure ? ` ${firstFailure}` : ""}` } : {}) };
}

export async function readWorkspaceFile(
  projectPath: string | undefined,
  filePath: string | undefined
): Promise<DashboardWorkspaceFile> {
  const { relative, absolute } = await resolveReadableWorkspaceFile(projectPath, filePath);
  const preview = previewTypeForFile(relative);
  const textLimitMb = normalizeWorkspaceTextFileLimitMb(getCodexManagerConfiguration().get<number>('workspaceTextFileLimitMb', 10));
  let snapshot;
  try {
    snapshot = await readSafeFileSnapshot(absolute, {
      maxBytes: preview ? MAX_PREVIEW_BYTES : textLimitMb * 1024 * 1024,
      rejectIfLarger: true,
      timeoutMs: WORKSPACE_READ_TIMEOUT_MS
    });
  } catch (error) {
    if (error instanceof SafeFileReadTimeoutError) throw error;
    if ((error as Error)?.name === "SafeFileReadLimitError") {
      const stat = await waitWithin(fs.stat(absolute), WORKSPACE_READ_TIMEOUT_MS, "File details did not respond.");
      return { path: relative, content: "", language: "binary", kind: "binary", mimeType: "application/octet-stream", size: stat.size, revision: "" };
    }
    throw error;
  }
  if (preview) {
    const buffer = snapshot.buffer;
    const revision = workspaceFileRevision(buffer);
    if (preview.kind === "document") {
      try {
        const { renderOfficePreview } = await import('./officeRendering');
        const content = await renderOfficePreview(relative, buffer, new AbortController().signal);
        return { path: relative, content, language: "html", kind: "document", mimeType: preview.mimeType, size: snapshot.size, revision };
      } catch (error) {
        console.warn('[codexManager] File page preview unavailable', error);
        return { path: relative, content: '', language: 'binary', kind: 'binary', mimeType: preview.mimeType, size: snapshot.size, revision, previewWarning: 'A visual preview is unavailable. Download the original file to view it.' };
      }
    }
    return { path: relative, content: "", language: preview.kind, kind: preview.kind, mimeType: preview.mimeType, size: snapshot.size, revision, dataUrl: `data:${preview.mimeType};base64,${buffer.toString("base64")}` };
  }
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(snapshot.buffer);
  } catch {
    return { path: relative, content: "", language: "binary", kind: "binary", mimeType: "application/octet-stream", size: snapshot.size, revision: workspaceFileRevision(snapshot.buffer) };
  }
  if (content.includes("\0")) return { path: relative, content: "", language: "binary", kind: "binary", mimeType: "application/octet-stream", size: snapshot.size, revision: workspaceFileRevision(snapshot.buffer) };
  return { path: relative, content, language: languageForFile(relative), kind: "text", mimeType: textMimeTypeForFile(relative), size: snapshot.size, revision: workspaceFileRevision(snapshot.buffer) };
}

export async function readWorkspaceFileRevision(projectPath: string | undefined, filePath: string | undefined): Promise<string> {
  const { absolute } = await resolveReadableWorkspaceFile(projectPath, filePath);
  return hashWorkspaceFile(absolute);
}

/** Read original bytes in bounded chunks, fencing every chunk to the same file version. */
export async function readWorkspaceFileDownload(projectPath: string | undefined, filePath: string | undefined, offset: number, expectedRevision?: string): Promise<WorkspaceFileDownload> {
  const { relative, absolute } = await resolveReadableWorkspaceFile(projectPath, filePath);
  const download = await readFileDownload(absolute, relative, offset, expectedRevision);
  const preview = previewTypeForFile(relative);
  return preview?.kind === 'image' ? { ...download, mimeType: preview.mimeType } : download;
}

export async function readFileDownload(absolute: string, relative: string, offset: number, expectedRevision?: string): Promise<WorkspaceFileDownload> {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 0 && !expectedRevision || expectedRevision !== undefined && (typeof expectedRevision !== 'string' || expectedRevision.length > 128)) throw new Error('Choose a valid file download offset and revision.');
  const before = await waitWithin(fs.stat(absolute), WORKSPACE_READ_TIMEOUT_MS, 'File download inspection timed out.');
  if (!before.isFile() || offset > before.size) throw new Error('Choose a regular project file.');
  const revisionOf = (stat: fsSync.Stats) => crypto.createHash('sha256').update(JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs])).digest('base64url');
  const revision = revisionOf(before);
  if (expectedRevision && expectedRevision !== revision) throw new Error('The file changed during download. Start the download again.');
  const snapshot = await readSafeFileSnapshot(absolute, { maxBytes: 512 * 1024, startOffset: offset, timeoutMs: WORKSPACE_READ_TIMEOUT_MS });
  const after = await waitWithin(fs.stat(absolute), WORKSPACE_READ_TIMEOUT_MS, 'File download verification timed out.');
  if (revisionOf(after) !== revision || snapshot.size !== before.size || snapshot.mtimeMs !== before.mtimeMs || snapshot.bytesRead !== Math.min(512 * 1024, before.size - offset)) throw new Error('The file changed during download. Start the download again.');
  return { path: relative, revision, offset, size: before.size, data: snapshot.buffer.toString('base64') };
}

export async function saveWorkspaceFileDownload(projectPath: string | undefined, filePath: string | undefined): Promise<string> {
  const { relative, absolute } = await resolveReadableWorkspaceFile(projectPath, filePath);
  const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(path.dirname(absolute), `download-${path.basename(relative)}`)), saveLabel: 'Download file' });
  if (!target) return 'File download cancelled.';
  if (target.scheme !== 'file' || path.resolve(target.fsPath) === path.resolve(absolute)) throw new Error('Choose a different local destination for this download.');
  const temporary = `${target.fsPath}.${crypto.randomUUID()}.download.tmp`;
  const handle = await fs.open(temporary, 'wx');
  try {
    let offset = 0, revision: string | undefined;
    for (;;) {
      const chunk = await readWorkspaceFileDownload(projectPath, filePath, offset, revision);
      const bytes = Buffer.from(chunk.data, 'base64');
      await handle.writeFile(bytes);
      offset += bytes.length;
      revision = chunk.revision;
      if (offset === chunk.size) break;
    }
    await handle.close();
    await fs.rename(temporary, target.fsPath);
    return 'File downloaded.';
  } finally {
    await handle.close().catch(() => undefined);
    await fs.unlink(temporary).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[codexManager] download cleanup failed', error); });
  }
}

async function hashWorkspaceFile(absolute: string): Promise<string> {
  const deadline = Date.now() + WORKSPACE_READ_TIMEOUT_MS;
  const before = await workspaceReadBeforeDeadline(fs.stat(absolute), deadline, 'The file took too long to inspect.');
  if (!before.isFile()) throw new Error('Only files can be deleted from the project tree.');
  const hash = crypto.createHash('sha256');
  for (let offset = 0; offset < before.size;) {
    const snapshot = await readSafeFileSnapshot(absolute, { maxBytes: Math.min(1024 * 1024, before.size - offset), startOffset: offset, timeoutMs: Math.max(1, deadline - Date.now()) });
    if (!snapshot.bytesRead || snapshot.size !== before.size || snapshot.mtimeMs !== before.mtimeMs) throw new Error('This file changed while it was being checked. Refresh it before deleting.');
    hash.update(snapshot.buffer);
    offset += snapshot.bytesRead;
    if (Date.now() >= deadline) throw new Error('The file took too long to inspect. Retry deletion after storage responds.');
  }
  const after = await workspaceReadBeforeDeadline(fs.stat(absolute), deadline, 'The file took too long to inspect.');
  if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size || after.mtimeMs !== before.mtimeMs || after.ctimeMs !== before.ctimeMs)
    throw new Error('This file changed while it was being checked. Refresh it before deleting.');
  return hash.digest('base64url');
}

export async function deleteWorkspaceFile(
  projectPath: string | undefined,
  filePath: string | undefined,
  expectedRevision?: string
): Promise<string> {
  const { relative, absolute } = await resolveReadableWorkspaceFile(projectPath, filePath);
  return runCrossWindowExclusive(sharedPathKey("workspace-file", absolute), "Workspace file change", async () => {
  const stat = await fs.stat(absolute);
  if (!stat.isFile()) throw new Error("Only files can be deleted from the project tree.");
  if (expectedRevision) {
    if (await hashWorkspaceFile(absolute) !== expectedRevision)
      throw new Error("This file changed after it was opened. Refresh it before deleting.");
  }
  await fs.unlink(absolute);
  return relative;
  });
}

function terminalInfo(terminal: vscode.Terminal): DashboardWorkspaceTerminalInfo {
  const shared = sharedTerminalInfo(terminal); if (shared) return shared;
  const terminals = vscode.window.terminals ?? [];
  const sameNames = terminals.filter((item) => item.name === terminal.name);
  return {
    id: nativeTerminalId(terminal),
    name: sameNames.length > 1 ? `${terminal.name} (${sameNames.indexOf(terminal) + 1})` : terminal.name,
    state: activeTerminalCancels.has(nativeTerminalId(terminal)) || [...observedTerminalExecutions.values()].some((record) => record.terminal === terminal) ? "running" : knownIdleTerminals.has(terminal) || terminal.exitStatus ? "idle" : "unknown",
    isActive: vscode.window.activeTerminal === terminal
  };
}

export function listWorkspaceTerminals(): DashboardWorkspaceTerminalInfo[] {
  return (vscode.window.terminals ?? []).map(terminalInfo);
}

export async function createWorkspaceTerminal(
  projectPath: string | undefined,
  profile: "default" | "powershell" | "cmd" | "bash" = "default",
  name?: string
): Promise<DashboardWorkspaceTerminalInfo> {
  const cwd = await resolveWorkspaceProjectPathAsync(projectPath);
  const folder = await waitWithin(fs.stat(cwd), WORKSPACE_READ_TIMEOUT_MS, "The project folder did not respond. Retry after it becomes available.");
  if (!folder.isDirectory()) throw new Error("The selected project path is not a folder.");
  if (vscode.env.appHost === 'node') {
    return (await workspaceTerminal(cwd, undefined, { operation: 'create', clientId: 'manager-terminal', operationId: crypto.randomUUID() }, profile, name)).workspaceTerminal;
  }
  const shellPath = profile === "powershell"
    ? await resolveWindowsPowerShell()
    : profile === "cmd"
      ? (process.env["ComSpec"] || "cmd.exe")
      : profile === "bash" ? "bash" : undefined;
  const baseName = name?.trim() || `Codex · ${path.basename(cwd) || "Workspace"}`;
  let terminalName = baseName;
  let ordinal = 2;
  while (vscode.window.terminals.some((terminal) => terminal.name === terminalName)) terminalName = `${baseName} (${ordinal++})`;
  const terminal = vscode.window.createTerminal({
    name: terminalName,
    cwd: vscode.Uri.file(cwd),
    ...(shellPath ? { shellPath } : {})
  });
  knownIdleTerminals.add(terminal);
  terminal.show(true);
  return terminalInfo(terminal);
}

export function focusWorkspaceTerminal(terminalId: string | undefined): DashboardWorkspaceTerminalInfo {
  const wanted = terminalId?.trim();
  const terminal = findNativeTerminal(wanted);
  if (!terminal) throw new Error("That VS Code terminal is no longer open. Refresh the terminal list.");
  terminal.show(true);
  return terminalInfo(terminal);
}

export function closeWorkspaceTerminal(terminalId: string | undefined): boolean {
  const terminal = findNativeTerminal(terminalId);
  if (!terminal) return false;
  activeTerminalCancels.get(nativeTerminalId(terminal))?.();
  terminal.dispose();
  return true;
}

/** Mirror commands typed directly into VS Code terminals when shell integration
 * exposes their stream. VS Code does not provide a raw scrollback API for
 * terminals without shell integration. */
export function registerWorkspaceTerminalMonitoring(context: vscode.ExtensionContext): void {
  context.subscriptions.push({ dispose: disposeSharedTerminals });
  const onStart = vscode.window.onDidStartTerminalShellExecution;
  const onEnd = vscode.window.onDidEndTerminalShellExecution;
  if (typeof onStart !== "function" || typeof onEnd !== "function") return;
  context.subscriptions.push(onStart(({ terminal, execution }) => {
    if (sharedTerminalInfo(terminal)) return;
    if (dashboardTerminalExecutions.has(execution) || startingDashboardCommands.has(`${nativeTerminalId(terminal)}\0${execution.commandLine.value.trim()}`)) return;
    const command = execution.commandLine.value.trim();
    if (!command) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const cwd = execution.cwd?.fsPath ?? "";
    const record = {
      id, terminal, terminalId: nativeTerminalId(terminal), command, cwd, startedAt: Date.now(), output: "",
      emit: createTerminalOutputEmitter({ id, terminalId: nativeTerminalId(terminal), command, cwd }),
      reading: Promise.resolve(), cancelled: false
    };
    observedTerminalExecutions.set(execution, record);
    knownIdleTerminals.delete(terminal);
    record.emit("terminal", "Command started in the VS Code terminal.\n");
    record.reading = (async () => {
      try {
        for await (const raw of execution.read()) {
          if (!observedTerminalExecutions.has(execution)) break;
          const chunk = cleanTerminalOutput(raw);
          record.output = appendBoundedOutput(record.output, chunk);
          record.emit("terminal", chunk);
        }
      } catch (error) {
        completeObservedTerminal(execution, "failed", undefined, "The terminal output stream ended unexpectedly. Check the VS Code terminal.");
        console.warn("[codexManager] VS Code terminal stream ended unexpectedly", error);
      }
    })();
  }));
  context.subscriptions.push(onEnd(({ terminal, execution, exitCode }) => {
    knownIdleTerminals.add(terminal);
    uncertainTerminals.delete(terminal);
    const record = observedTerminalExecutions.get(execution);
    if (!record) return;
    knownIdleTerminals.add(record.terminal);
    const status: DashboardWorkspaceTerminalResult["status"] = record.cancelled ? "cancelled" : exitCode === 0 ? "completed" : exitCode === undefined ? "untracked" : "failed";
    const timeout = setTimeout(() => completeObservedTerminal(execution, status, exitCode, "The output stream did not finish; only captured output is shown."), 1_000);
    void record.reading.finally(() => { clearTimeout(timeout); completeObservedTerminal(execution, status, exitCode, exitCode === undefined ? "Command ended, but VS Code did not report an exit code. Check the terminal." : undefined); });
  }));
  if (typeof vscode.window.onDidCloseTerminal === "function") context.subscriptions.push(vscode.window.onDidCloseTerminal((terminal) => {
    for (const [execution, record] of observedTerminalExecutions) {
      if (record.terminal === terminal) completeObservedTerminal(execution, "cancelled", undefined, "The terminal was closed before completion was confirmed.");
    }
  }));
}

function completeObservedTerminal(execution: vscode.TerminalShellExecution, status: DashboardWorkspaceTerminalResult["status"], exitCode?: number, detail?: string): void {
  const record = observedTerminalExecutions.get(execution);
  if (!record) return;
  observedTerminalExecutions.delete(execution);
  if (!knownIdleTerminals.has(record.terminal)) uncertainTerminals.add(record.terminal);
  clearTimeout(record.cancelTimeout);
  publishDashboardRealtime({ type: "dashboard:terminal-complete", result: {
    id: record.id, terminalId: record.terminalId, command: record.command, cwd: record.cwd,
    output: [record.output, detail].filter(Boolean).join("\n") || "No terminal output was captured.", exitCode,
    durationMs: Date.now() - record.startedAt, status, finishedAt: new Date().toISOString()
  } });
}

export async function saveWorkspaceFile(
  projectPath: string | undefined,
  filePath: string | undefined,
  content: string | undefined,
  expectedRevision: string | undefined
): Promise<DashboardWorkspaceFile> {
  if (typeof content !== "string") throw new Error("The editor content is missing. Reload the file and try again.");
  const textLimitMb = normalizeWorkspaceTextFileLimitMb(getCodexManagerConfiguration().get<number>('workspaceTextFileLimitMb', 10));
  const maxFileBytes = textLimitMb * 1024 * 1024;
  if (Buffer.byteLength(content, "utf8") > maxFileBytes) throw new Error(`Keep edited files within the ${textLimitMb} MB editor limit, or increase Text file limit in Settings.`);
  if (!expectedRevision) return createWorkspaceFile(projectPath, filePath, content);
  const { relative, absolute } = await resolveReadableWorkspaceFile(projectPath, filePath);
  return runCrossWindowExclusive(sharedPathKey("workspace-file", absolute), "Workspace file change", async () => {
  const stat = await fs.stat(absolute);
  if (!stat.isFile()) throw new Error("Choose a file from the project tree.");
  const currentSnapshot = await readSafeFileSnapshot(absolute, {
    maxBytes: maxFileBytes,
    rejectIfLarger: true,
    timeoutMs: WORKSPACE_READ_TIMEOUT_MS
  });
  if (workspaceFileRevision(currentSnapshot.buffer) !== expectedRevision) {
    throw new Error("The file changed after it was opened. Your draft was kept; reload the file and review the newer version before saving.");
  }
  // Write beside the original and replace it in one rename. A direct writeFile
  // truncates first, so a competing editor or interrupted process can leave a
  // zero-byte/partially written workspace file. The destination is untouched
  // if the other app has changed it while the editor was open.
  const temporaryPath = `${absolute}.${crypto.randomUUID()}.codex-manager.tmp`;
  try {
    await fs.writeFile(temporaryPath, content, { encoding: "utf8", flag: "wx" });
    await fs.chmod(temporaryPath, stat.mode).catch(() => undefined);
    const current = await fs.stat(absolute);
    if (current.size !== stat.size || current.mtimeMs !== stat.mtimeMs) {
      throw new Error("The file changed in another app while it was open. Reload it before saving.");
    }
    const latestSnapshot = await readSafeFileSnapshot(absolute, {
      maxBytes: maxFileBytes,
      rejectIfLarger: true,
      timeoutMs: WORKSPACE_READ_TIMEOUT_MS
    });
    if (workspaceFileRevision(latestSnapshot.buffer) !== expectedRevision) {
      throw new Error("The file changed in another app while it was open. Reload it before saving.");
    }
    await fs.rename(temporaryPath, absolute);
  } finally {
    await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
  const contentBuffer = Buffer.from(content, "utf8");
  return { path: relative, content, language: languageForFile(relative), kind: "text", mimeType: textMimeTypeForFile(relative), size: contentBuffer.byteLength, revision: workspaceFileRevision(contentBuffer) };
  });
}

/** Saving without a revision only ever creates: an existing file is never replaced unread. */
async function createWorkspaceFile(projectPath: string | undefined, filePath: string | undefined, content: string): Promise<DashboardWorkspaceFile> {
  const root = await resolveWorkspaceProjectPathAsync(projectPath);
  const requested = normalizeNativePath(filePath?.trim() ?? "").replace(/\\/g, "/");
  if (!requested || requested.endsWith("/") || /[\0\r\n]/.test(requested)) throw new Error("Choose a valid project file.");
  const absolute = path.resolve(root, requested);
  if (!isPathInside(root, absolute)) throw new Error("The selected file is outside the project.");
  const relative = path.relative(root, absolute).replace(/\\/g, "/");
  if (relative.split("/").some(part => part.toLowerCase() === ".git")) throw new Error("Files inside .git are managed by Git.");
  const realRoot = await fs.realpath(root);
  // A linked folder must not lead a new file, or a folder made for it, out of the project.
  let existing = path.dirname(absolute);
  while (existing !== root && !await fs.stat(existing).then(() => true, () => false)) existing = path.dirname(existing);
  const realParent = await fs.realpath(existing);
  if (path.relative(realRoot, realParent) !== "" && !isPathInside(realRoot, realParent)) throw new Error("The selected file resolves outside the project.");
  return runCrossWindowExclusive(sharedPathKey("workspace-file", absolute), "Workspace file change", async () => {
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    try { await fs.writeFile(absolute, content, { encoding: "utf8", flag: "wx" }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("This file already exists. Read it first, then save with its revision.");
      throw error;
    }
    const buffer = Buffer.from(content, "utf8");
    return { path: relative, content, language: languageForFile(relative), kind: "text", mimeType: textMimeTypeForFile(relative), size: buffer.byteLength, revision: workspaceFileRevision(buffer) };
  });
}

function workspaceFileRevision(content: Buffer): string {
  return crypto.createHash("sha256").update(content).digest("base64url");
}

function previewTypeForFile(filePath: string): { kind: "image" | "audio" | "video" | "pdf" | "document"; mimeType: string } | undefined {
  const extension = path.extname(filePath).slice(1).toLowerCase();
  const imageMimeTypes: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    bmp: "image/bmp", ico: "image/x-icon", svg: "image/svg+xml", avif: "image/avif"
  };
  if (imageMimeTypes[extension]) return { kind: "image", mimeType: imageMimeTypes[extension] };
  const audioMimeTypes: Record<string, string> = {
    mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", wav: "audio/wav", ogg: "audio/ogg", oga: "audio/ogg", flac: "audio/flac"
  };
  if (audioMimeTypes[extension]) return { kind: "audio", mimeType: audioMimeTypes[extension] };
  const videoMimeTypes: Record<string, string> = {
    mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", ogv: "video/ogg", mov: "video/quicktime"
  };
  if (videoMimeTypes[extension]) return { kind: "video", mimeType: videoMimeTypes[extension] };
  if (extension === "pdf") return { kind: "pdf", mimeType: "application/pdf" };
  if (extension === "docx") return { kind: "document", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
  if (extension === "xlsx") return { kind: "document", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  if (extension === "pptx") return { kind: "document", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" };
  return undefined;
}

function textMimeTypeForFile(filePath: string): string {
  const extension = path.extname(filePath).slice(1).toLowerCase();
  return ({ html: "text/html", htm: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript", cjs: "text/javascript", json: "application/json", md: "text/markdown", xml: "application/xml", yaml: "application/yaml", yml: "application/yaml" } as Record<string, string>)[extension] ?? "text/plain";
}

function languageForFile(filePath: string): string {
  const extension = path.extname(filePath).slice(1).toLowerCase();
  return ({ tsx: "typescriptreact", jsx: "javascriptreact", md: "markdown", yml: "yaml", ps1: "powershell" } as Record<string, string>)[extension]
    ?? extension
    ?? "plaintext";
}

async function readWorkspaceEnvironmentInternal(cwd: string): Promise<DashboardWorkspaceEnvironment> {
  const projectName = path.basename(cwd) || cwd;
  const results = await Promise.allSettled([
    runProcess("git", ["--no-optional-locks", "status", "--porcelain=v1", "--branch", "-z", "--", "."], cwd, GIT_TIMEOUT_MS),
    runProcess("git", ["diff", "--numstat", "--relative", "HEAD", "--", "."], cwd, GIT_TIMEOUT_MS),
    runProcess("git", ["remote"], cwd, GIT_TIMEOUT_MS),
    runProcess("git", ["rev-parse", "--show-prefix"], cwd, GIT_TIMEOUT_MS)
  ]);
  const [status, diff, remotes, prefixResult] = results.map(result => { if (result.status === 'rejected') throw result.reason; return result.value; }) as [ProcessResult, ProcessResult, ProcessResult, ProcessResult];
  if (status.timedOut) throw new Error("Git status timed out. Refresh the workspace to try again.");
  if (status.exitCode !== 0) {
    if (!/not a git repository/i.test(status.stderr)) throw new Error(status.stderr.trim() || 'Git status could not be verified. Refresh Git before retrying.');
    return {
      projectPath: cwd,
      projectName,
      isGitRepository: false,
      changes: 0,
      additions: 0,
      deletions: 0,
      ahead: 0,
      behind: 0,
      hasRemote: false
    };
  }

  const gitStatus = parseWorkspaceGitStatus(status.stdout);
  if (prefixResult.timedOut || prefixResult.exitCode !== 0) throw new Error('Git project paths could not be verified. Refresh Git before retrying.');
  if (remotes.timedOut || remotes.exitCode !== 0) throw new Error('Git remotes could not be verified. Refresh Git before retrying.');
  if (diff.timedOut) throw new Error('Git change totals timed out. Refresh Git before retrying.');
  const unborn = /^## (?:No commits yet on|Initial commit on) /.test(status.stdout);
  if (diff.exitCode !== 0 && !unborn) throw new Error(diff.stderr.trim() || 'Git change totals could not be verified. Refresh Git before retrying.');
  const prefix = prefixResult.stdout.replace(/\r?\n$/, '');
  const changedFiles = gitStatus.changedFiles.filter(file => file.path.startsWith(prefix)).map(file => ({ ...file, path: file.path.slice(prefix.length), originalPath: file.originalPath?.startsWith(prefix) ? file.originalPath.slice(prefix.length) : undefined }));
  let additions = 0;
  let deletions = 0;
  if (diff.exitCode === 0) {
    for (const line of diff.stdout.split(/\r?\n/)) {
      const [added, removed] = line.split(/\s+/, 3);
      if (added && added !== "-") additions += Number(added) || 0;
      if (removed && removed !== "-") deletions += Number(removed) || 0;
    }
  }
  return {
    projectPath: cwd,
    projectName,
    isGitRepository: true,
    ...gitStatus,
    changedFiles,
    changedFilesTruncated: gitStatus.changedFilesTruncated || Buffer.byteLength(status.stdout, 'utf8') >= MAX_OUTPUT_BYTES,
    additions,
    deletions,
    hasRemote: Boolean(remotes.stdout.trim()),
    hasOriginRemote: remotes.stdout.split(/\r?\n/).includes('origin'),
    ...(unborn && diff.exitCode !== 0 ? { warning: 'Git change totals are unavailable until the first commit.' } : {})
  };
}

export async function runWorkspaceTerminalCommand(options: {
  projectPath?: string;
  command?: string;
  terminalId?: string;
}): Promise<DashboardWorkspaceTerminalResult> {
  const command = options.command?.trim() ?? "";
  if (!command) throw new Error("Enter a command before running it.");
  if (command.length > MAX_COMMAND_CHARS) {
    throw new Error(`Keep terminal commands under ${MAX_COMMAND_CHARS.toLocaleString()} characters.`);
  }
  if (vscode.env.appHost === 'node') {
    const cwd = await resolveWorkspaceProjectPathAsync(options.projectPath);
    const clientId = 'manager-command-client';
    const target = options.terminalId ? findSharedTerminal(options.terminalId) : undefined;
    if (options.terminalId && !target) throw new Error('This native terminal is no longer open. Refresh the terminal list.');
    const created = target ? undefined : await workspaceTerminal(cwd, undefined, { operation: 'create', clientId, operationId: crypto.randomUUID() });
    const terminalId = options.terminalId ?? created!.workspaceTerminal.id;
    const snapshot = (created ?? await workspaceTerminal(cwd, terminalId, { operation: 'claim', clientId })).terminalSnapshot;
    await workspaceTerminal(cwd, terminalId, { operation: 'input', clientId, epoch: snapshot.epoch, sequence: snapshot.inputSequence + 1, data: `${command}\r` });
    return { id: crypto.randomUUID(), terminalId, command, cwd, status: 'untracked', output: 'Command sent to the native terminal. Output streams in its screen; command completion is not inferred from the prompt. Read the terminal screen before retrying.', durationMs: 0, finishedAt: new Date().toISOString() };
  }
  const terminalId = normalizeTerminalId(options.terminalId);
  const requestedTerminalName = options.terminalId?.trim();
  const selectedTerminal = findNativeTerminal(requestedTerminalName);
  if (requestedTerminalName?.startsWith("native-terminal:") && !selectedTerminal) throw new Error("That VS Code terminal is no longer open. Refresh the terminal list.");
  const selectedId = selectedTerminal ? nativeTerminalId(selectedTerminal) : requestedTerminalName;
  if (selectedTerminal && uncertainTerminals.has(selectedTerminal)) throw new Error("The previous command has not confirmed completion. Check the VS Code terminal before starting another command.");
  if (activeTerminalCommands.has(terminalId) || startingTerminals.has(terminalId) || (selectedId && (activeTerminalCancels.has(selectedId) || startingTerminals.has(selectedId))) || (selectedTerminal && [...observedTerminalExecutions.values()].some((record) => record.terminal === selectedTerminal))) {
    throw new Error("A command is already running in this terminal. Stop it or wait for it to finish.");
  }
  // Reserve an already selected native terminal before async project validation
  // so a second request cannot slip through while a closed project is checked.
  let cancelledBeforeStart = false;
  const selectedReservationId = selectedTerminal ? nativeTerminalId(selectedTerminal) : terminalId;
  const selectedReservationCancel = selectedReservationId ? () => { cancelledBeforeStart = true; } : undefined;
  if (selectedReservationId && selectedReservationCancel) {
    startingTerminals.add(selectedReservationId);
    activeTerminalCancels.set(selectedReservationId, selectedReservationCancel);
  }
  try {
  const cwd = await resolveWorkspaceProjectPathAsync(options.projectPath);
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const cancelled = () => {
    const result: DashboardWorkspaceTerminalResult = { id, terminalId: selectedId ?? terminalId, command, cwd, output: "Command cancelled before it started.", durationMs: 0, status: "cancelled", finishedAt: new Date().toISOString() };
    publishDashboardRealtime({ type: "dashboard:terminal-complete", result });
    return new WorkspaceTerminalCommandError(result.output, result);
  };
  // Use the selected real VS Code terminal for dashboard input whenever the
  // host provides one. The detached runner below remains a compatibility path
  // for older/test hosts without a terminal API.
  if (typeof vscode.window.createTerminal === "function") {
    let verifiedTerminal = selectedTerminal;
    let terminalNotice = '';
    if (verifiedTerminal) {
      const terminalCwd = verifiedTerminal.shellIntegration?.cwd?.fsPath;
      const verified = terminalCwd && await waitWithin(Promise.all([fs.realpath(cwd), fs.realpath(normalizeNativePath(terminalCwd))]), 1000, 'Terminal folder inspection timed out.').then(([project, folder]) => path.relative(project, folder) === '', () => false);
      if (!verified) {
        verifiedTerminal = undefined;
        terminalNotice = 'Opened a new terminal in the session project because the selected terminal folder differed or could not be verified. ';
      }
    }
    if (cancelledBeforeStart) throw cancelled();
    if (!verifiedTerminal) {
      const folder = await waitWithin(fs.stat(cwd), WORKSPACE_READ_TIMEOUT_MS, 'The session project folder is unavailable. Restore it before running commands.');
      if (!folder.isDirectory()) throw new Error('The session project path is not a folder.');
      if (cancelledBeforeStart) throw cancelled();
    }
    const terminal: vscode.Terminal = verifiedTerminal
      ?? vscode.window.createTerminal({
        name: `Codex · ${path.basename(cwd) || "Workspace"}`,
        cwd: vscode.Uri.file(cwd)
      });
    if (!terminal) throw new Error('VS Code could not open a terminal for this project. Retry after the terminal service is available.');
    const actualId = nativeTerminalId(terminal);
    const previouslyIdle = knownIdleTerminals.has(terminal) || !verifiedTerminal;
    startingTerminals.add(actualId);
    const cancelPreparation = selectedReservationCancel ?? (() => { cancelledBeforeStart = true; });
    activeTerminalCancels.set(actualId, cancelPreparation);
    knownIdleTerminals.delete(terminal);
    try {
      terminal.show(true);
      const startedAt = Date.now();
      const terminalContext = { id, terminalId: actualId, command, cwd };
      const emit = createTerminalOutputEmitter(terminalContext);
      if (!terminal.shellIntegration && typeof vscode.window.onDidChangeTerminalShellIntegration === "function") {
        await new Promise<void>((resolve) => {
          const subscription = vscode.window.onDidChangeTerminalShellIntegration((event) => {
            if (event.terminal !== terminal) return;
            clearTimeout(timeout);
            subscription.dispose();
            resolve();
          });
          const timeout = setTimeout(() => { subscription.dispose(); resolve(); }, 2_000);
        });
      }
      if (cancelledBeforeStart) {
        if (previouslyIdle) knownIdleTerminals.add(terminal);
        const result: DashboardWorkspaceTerminalResult = { ...terminalContext, output: "Command cancelled before it started.", durationMs: Date.now() - startedAt, status: "cancelled", finishedAt: new Date().toISOString() };
        publishDashboardRealtime({ type: "dashboard:terminal-complete", result });
        throw new WorkspaceTerminalCommandError(result.output, result);
      }
      if ([...observedTerminalExecutions.values()].some((record) => record.terminal === terminal)) throw new Error("This terminal started another command. Wait for it to finish before retrying.");
      // Shell integration gives us the real terminal stream without replacing
      // the user's VS Code terminal. Read immediately so no output is missed.
      if (terminal.shellIntegration) {
        const startKey = `${actualId}\0${command}`;
        startingDashboardCommands.add(startKey);
        let execution: vscode.TerminalShellExecution;
        try {
          execution = terminal.shellIntegration.executeCommand(command);
        } catch (error) {
          startingDashboardCommands.delete(startKey);
          throw error;
        }
        dashboardTerminalExecutions.add(execution);
        terminalContext.cwd = execution.cwd?.fsPath ?? terminalContext.cwd;
        queueMicrotask(() => startingDashboardCommands.delete(startKey));
        let capturedOutput = "";
        let cancelled = false;
        let ended = false;
        let finished = false;
        let cancelTimeout: ReturnType<typeof setTimeout> | undefined;
        const subscriptions: vscode.Disposable[] = [];
        const finish = (status: DashboardWorkspaceTerminalResult["status"], exitCode?: number, detail?: string): void => {
        if (finished) return;
        finished = true;
        if (!ended) uncertainTerminals.add(terminal);
          clearTimeout(timeout);
          clearTimeout(cancelTimeout);
          subscriptions.forEach((subscription) => { subscription.dispose(); });
          if (activeTerminalCancels.get(actualId) === cancelNativeCommand) activeTerminalCancels.delete(actualId);
          publishDashboardRealtime({
            type: "dashboard:terminal-complete",
            result: {
              ...terminalContext,
              output: [capturedOutput, detail].filter(Boolean).join("\n") || (status === "completed" ? "Command completed without output." : "No command output was captured."),
              exitCode, durationMs: Date.now() - startedAt, status, finishedAt: new Date().toISOString()
            }
          });
        };
        const timeout = setTimeout(() => {
          try { terminal.sendText("\u0003", false); }
          catch { /* Completion below also explains that the shell must be checked. */ }
          finally { finish("timedOut", undefined, "Command timed out after 2 minutes; an interrupt was requested. Check the VS Code terminal before retrying."); }
        }, COMMAND_TIMEOUT_MS);
      const cancelNativeCommand = () => {
          if (ended) throw new Error("This command already finished. Its remaining output is being collected.");
          if (cancelled) return;
          cancelled = true;
          try { terminal.sendText("\u0003", false); }
          finally {
            cancelTimeout = setTimeout(() => finish("untracked", undefined, "Stop requested; the shell did not confirm completion. Check the VS Code terminal before retrying."), 5_000);
          }
        };
        activeTerminalCancels.set(actualId, cancelNativeCommand);
        let reading: Promise<void> = Promise.resolve();
        subscriptions.push(vscode.window.onDidEndTerminalShellExecution((event) => {
        if (event.execution !== execution) return;
        ended = true;
        uncertainTerminals.delete(terminal);
          knownIdleTerminals.add(terminal);
          // Drain buffered output, but a broken stream must not hold completion open.
          const status = cancelled ? "cancelled" : event.exitCode === 0 ? "completed" : event.exitCode === undefined ? "untracked" : "failed";
          const drainTimeout = setTimeout(() => finish(status, event.exitCode, "The output stream did not finish; only captured output is shown."), 1_000);
          void reading.finally(() => {
            clearTimeout(drainTimeout);
            finish(status, event.exitCode, event.exitCode === undefined && !cancelled ? "Command ended, but VS Code did not report an exit code. Check the terminal." : undefined);
          });
        }));
        if (typeof vscode.window.onDidCloseTerminal === "function") subscriptions.push(vscode.window.onDidCloseTerminal((closed) => {
        if (closed === terminal) { ended = true; finish("cancelled", undefined, "The terminal was closed before command completion was confirmed."); }
        }));
        emit("terminal", `${terminalNotice}Command started in the VS Code terminal.\n`);
        reading = (async () => {
          try {
            for await (const chunk of execution.read()) {
              if (finished) break;
              const text = cleanTerminalOutput(chunk);
              capturedOutput = appendBoundedOutput(capturedOutput, text);
              emit("terminal", text);
            }
          } catch (error) {
            finish(cancelled ? "cancelled" : "failed", undefined, error instanceof Error ? error.message : String(error));
          }
        })();
        return {
          ...terminalContext,
          output: `${terminalNotice}Command started in the real VS Code terminal.`,
          durationMs: 0, status: "running", finishedAt: new Date().toISOString()
        };
      }
      // Shell integration is not available for some remote/legacy terminals.
      // Keep the command in the real VS Code terminal and make that limitation
      // explicit in the dashboard rather than rendering an empty log.
      const fallback = `${terminalNotice}Command sent to the real VS Code terminal. Shell integration is unavailable, so VS Code does not expose its output to the dashboard; view the terminal tab for live output.`;
      emit("terminal", `${fallback}\n`);
      try { terminal.sendText(command, true); }
      catch (error) {
        const message = error instanceof Error ? error.message : "The command could not be sent to VS Code.";
        const result: DashboardWorkspaceTerminalResult = { ...terminalContext, output: message, durationMs: 0, status: "failed", finishedAt: new Date().toISOString() };
        publishDashboardRealtime({ type: "dashboard:terminal-complete", result });
        throw new WorkspaceTerminalCommandError(message, result);
      }
      uncertainTerminals.add(terminal);
      const result: DashboardWorkspaceTerminalResult = { ...terminalContext, output: fallback, durationMs: 0, status: "untracked", finishedAt: new Date().toISOString() };
      publishDashboardRealtime({ type: "dashboard:terminal-complete", result });
      return result;
    } finally {
      startingTerminals.delete(actualId);
      if (activeTerminalCancels.get(actualId) === cancelPreparation) activeTerminalCancels.delete(actualId);
    }
  }
  const shell = process.platform === "win32"
    ? await resolveWindowsShell(command)
    : { command: "/bin/sh", args: ["-lc", command] };
  if (cancelledBeforeStart) {
    const result: DashboardWorkspaceTerminalResult = { id, terminalId, command, cwd, output: 'Command cancelled before it started.', durationMs: 0, status: 'cancelled', finishedAt: new Date().toISOString() };
    publishDashboardRealtime({ type: 'dashboard:terminal-complete', result });
    throw new WorkspaceTerminalCommandError(result.output, result);
  }
  if (activeTerminalCancels.get(selectedReservationId) === selectedReservationCancel) activeTerminalCancels.delete(selectedReservationId);
  const processResult = await runProcess(shell.command, shell.args, cwd, COMMAND_TIMEOUT_MS, terminalId, createTerminalOutputEmitter({ id, terminalId, command, cwd }));
  const status: DashboardWorkspaceTerminalResult["status"] = processResult.cancelled
    ? "cancelled"
    : processResult.timedOut
      ? "timedOut"
      : processResult.exitCode === 0
        ? "completed"
        : "failed";
  const output = [processResult.stdout, processResult.stderr]
    .filter(Boolean)
    .join(processResult.stdout && processResult.stderr ? "\n" : "");
  const result: DashboardWorkspaceTerminalResult = {
    id,
    terminalId,
    command,
    cwd,
    output: output || (status === "completed" ? "Command completed without output." : "No command output was captured."),
    exitCode: processResult.exitCode,
    durationMs: processResult.durationMs,
    status,
    finishedAt: new Date().toISOString()
  };
  publishDashboardRealtime({ type: "dashboard:terminal-complete", result });
  if (status !== "completed") {
    const message = status === "cancelled"
      ? "Terminal command cancelled."
      : status === "timedOut"
        ? "Terminal command timed out after 2 minutes."
        : `Terminal command failed with exit code ${processResult.exitCode ?? "unknown"}.`;
    throw new WorkspaceTerminalCommandError(message, result);
  }
  return result;
  } finally {
    startingTerminals.delete(selectedReservationId);
    if (activeTerminalCancels.get(selectedReservationId) === selectedReservationCancel) activeTerminalCancels.delete(selectedReservationId);
  }
}

export function cancelWorkspaceTerminalCommand(terminalId: string | undefined): boolean {
  if (vscode.env.appHost === 'node') {
    const terminal = findSharedTerminal(terminalId);
    if (!terminal) return false;
    terminal.sendText('\u0003', false);
    return true;
  }
  const actualName = terminalId?.trim();
  const terminal = findNativeTerminal(actualName);
  const actualId = terminal ? nativeTerminalId(terminal) : actualName;
  const cancelRealTerminal = actualId ? activeTerminalCancels.get(actualId) : undefined;
  if (cancelRealTerminal) {
    cancelRealTerminal();
    return true;
  }
  const normalized = normalizeTerminalId(terminalId);
  for (const [execution, record] of observedTerminalExecutions) {
    if (record.terminal !== terminal || knownIdleTerminals.has(record.terminal)) continue;
    if (record.cancelled) return true;
    record.terminal.sendText("\u0003", false);
    record.cancelled = true;
    record.cancelTimeout = setTimeout(() => completeObservedTerminal(execution, "untracked", undefined, "Stop requested; the shell did not confirm completion. Check the VS Code terminal before retrying."), 5_000);
    return true;
  }
  const child = activeTerminalCommands.get(normalized);
  if (child) {
    cancelledTerminalCommands.add(normalized);
    terminateChildProcess(child);
    return true;
  }
  return false;
}

export async function commitWorkspaceChanges(
  projectPath: string | undefined,
  commitMessage: string | undefined,
  confirmed: boolean | undefined
): Promise<DashboardWorkspaceEnvironment | undefined> {
  if (confirmed !== true) throw new Error("Confirm committing all workspace changes, then try again.");
  const message = commitMessage?.trim() ?? "";
  if (!message) throw new Error("Enter a commit message before committing changes.");
  if (message.length > 200) throw new Error("Keep the commit message under 200 characters.");
  const cwd = await resolveWorkspaceProjectPathAsync(projectPath);
  const repository = await runProcess("git", ["rev-parse", "--git-common-dir"], cwd, GIT_TIMEOUT_MS);
  if (repository.exitCode !== 0 || repository.timedOut) throw new Error("Git repository could not be verified. Retry after Git responds.");
  const canonical = await fs.realpath(path.resolve(cwd, repository.stdout.trim()));
  return runCrossWindowExclusive(sharedPathKey("workspace-git", canonical), "Git repository change", async () => {
  await requireSuccessfulGit(["add", "--all", "--", "."], cwd, "Workspace changes could not be staged.");
  await requireSuccessfulGit(["commit", "-m", message, "--only", "--", "."], cwd, "Git could not create the commit.");
  environmentReads.delete(cwd);
  return readEnvironmentAfterGitMutation(cwd);
  });
}

export async function pushWorkspaceBranch(
  projectPath: string | undefined,
  confirmed: boolean | undefined
): Promise<DashboardWorkspaceEnvironment | undefined> {
  if (confirmed !== true) throw new Error("Confirm pushing the current branch, then try again.");
  const cwd = await resolveWorkspaceProjectPathAsync(projectPath);
  const repository = await runProcess("git", ["rev-parse", "--git-common-dir"], cwd, GIT_TIMEOUT_MS);
  if (repository.exitCode !== 0 || repository.timedOut) throw new Error("Git repository could not be verified. Retry after Git responds.");
  const canonical = await fs.realpath(path.resolve(cwd, repository.stdout.trim()));
  return runCrossWindowExclusive(sharedPathKey("workspace-git", canonical), "Git repository change", async () => {
  await requireSuccessfulGit(["push"], cwd, "Git could not push the current branch.", COMMAND_TIMEOUT_MS);
  environmentReads.delete(cwd);
  return readEnvironmentAfterGitMutation(cwd);
  });
}

async function readEnvironmentAfterGitMutation(cwd: string): Promise<DashboardWorkspaceEnvironment | undefined> {
  try {
    return await waitWithin(readWorkspaceEnvironment(cwd), 500, "Workspace status is still loading");
  } catch (error) {
    const message = `The Git action completed, but workspace status could not refresh: ${error instanceof Error ? error.message : String(error)}. Refresh the workspace; do not repeat the Git action.`;
    publishDashboardRealtime({ type: "dashboard:notice", level: "warning", message });
    if (!shouldSuppressDashboardNotifications()) void vscode.window.showWarningMessage(message);
    return undefined;
  }
}

async function requireSuccessfulGit(args: string[], cwd: string, fallback: string, timeoutMs = GIT_TIMEOUT_MS): Promise<void> {
  const result = await runProcess("git", args, cwd, timeoutMs);
  if (result.exitCode !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || fallback);
}

function normalizeTerminalId(value: string | undefined): string {
  const normalized = value?.trim() || "workspace-terminal";
  return /^[a-zA-Z0-9._:-]{1,120}$/.test(normalized) ? normalized : "workspace-terminal";
}

async function resolveWindowsShell(command: string): Promise<{ command: string; args: string[] }> {
  // Most workspace commands are shell-neutral (`git`, `npm`, `dir`, etc.).
  // cmd.exe starts much faster than Windows PowerShell, while retaining
  // PowerShell for scripts that clearly depend on its cmdlets or syntax.
  const needsPowerShell = /\b(?:Write-Output|Write-Error|Start-Sleep|Get-[A-Za-z]|Set-[A-Za-z]|New-[A-Za-z]|Remove-[A-Za-z]|Where-Object|ForEach-Object)\b|\$env:|`/.test(command);
  return needsPowerShell
    ? { command: await resolveWindowsPowerShell(), args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command] }
    : { command: process.env["ComSpec"] || "cmd.exe", args: ["/d", "/s", "/c", command] };
}

async function resolveReadableWorkspaceFile(
  projectPath: string | undefined,
  filePath: string | undefined
): Promise<{ relative: string; absolute: string }> {
  const root = await resolveWorkspaceProjectPathAsync(projectPath);
  const requested = normalizeNativePath(filePath?.trim() ?? '').replace(/\\/g, "/");
  if (!requested || /[\0\r\n]/.test(requested)) throw new Error("Choose a valid project file.");
  const absolute = path.resolve(root, requested);
  if (!isPathInside(root, absolute)) throw new Error("The selected file is outside the project.");
  const relative = path.relative(root, absolute).replace(/\\/g, "/");
  const deadline = Date.now() + WORKSPACE_READ_TIMEOUT_MS;
  const [realRoot, realFile] = await Promise.all([
    workspaceReadBeforeDeadline(fs.realpath(root), deadline, "The workspace path took too long to inspect."),
    workspaceReadBeforeDeadline(fs.realpath(absolute), deadline, "The workspace file took too long to inspect.")
  ]);
  if (!isPathInside(realRoot, realFile)) throw new Error("The selected file resolves outside the project.");
  return { relative, absolute: realFile };
}

function isPathInside(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function workspaceReadBeforeDeadline<T>(operation: Promise<T>, deadline: number, message: string): Promise<T> {
  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) {
    void operation.catch(() => undefined);
    throw new Error(message);
  }
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => {
      void operation.catch(() => undefined);
      reject(new Error(message));
    }, remainingMs);
    operation.then(
      (value) => { clearTimeout(timeout); resolve(value); },
      (error) => { clearTimeout(timeout); reject(error instanceof Error ? error : new Error(String(error))); }
    );
  });
}

function resolveWindowsPowerShell(): Promise<string> {
  if (process.platform !== 'win32') return Promise.resolve('pwsh');
  resolvedWindowsPowerShell ??= new Promise(resolve => {
    const child = spawn('where.exe', ['pwsh.exe'], { windowsHide: true, stdio: 'ignore' });
    const timeout = setTimeout(() => { child.kill(); resolve('powershell.exe'); }, 1000);
    child.once('error', () => { clearTimeout(timeout); resolve('powershell.exe'); });
    child.once('close', code => { clearTimeout(timeout); resolve(code === 0 ? 'pwsh.exe' : 'powershell.exe'); });
  });
  return resolvedWindowsPowerShell;
}

export function runProcess(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  terminalId?: string,
  emitOutput?: (stream: "stdout" | "stderr", chunk: string) => void
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const child = spawn(command, args, { cwd, env: command === 'git' ? { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } : process.env, windowsHide: true });
    if (terminalId) activeTerminalCommands.set(terminalId, child);
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;
    let killDeadline: ReturnType<typeof setTimeout> | undefined;
    const append = (current: string, chunk: Buffer): string => {
      if (Buffer.byteLength(current, "utf8") >= MAX_OUTPUT_BYTES) return current;
      return `${current}${chunk.toString("utf8")}`.slice(0, MAX_OUTPUT_BYTES);
    };
    child.stdout.on("data", (chunk: Buffer) => { stdout = append(stdout, chunk); emitOutput?.("stdout", chunk.toString("utf8")); });
    child.stderr.on("data", (chunk: Buffer) => { stderr = append(stderr, chunk); emitOutput?.("stderr", chunk.toString("utf8")); });
    const timeout = setTimeout(() => {
      timedOut = true;
      terminateChildProcess(child);
      killDeadline = setTimeout(() => finish(() => resolve({ stdout, stderr, durationMs: Date.now() - startedAt, cancelled: false, timedOut: true })), 1000);
    }, timeoutMs);
    const finish = (callback: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(killDeadline);
      if (terminalId && activeTerminalCommands.get(terminalId) === child) activeTerminalCommands.delete(terminalId);
      if (terminalId && child.exitCode === null && child.killed === false) cancelledTerminalCommands.delete(terminalId);
      callback();
    };
    child.once("error", (error) => finish(() => reject(error)));
    child.once("close", (code, signal) => finish(() => {
      const explicitlyCancelled = terminalId ? cancelledTerminalCommands.delete(terminalId) : false;
      resolve({
        stdout,
        stderr,
        exitCode: code ?? undefined,
        durationMs: Date.now() - startedAt,
        cancelled: !timedOut && (explicitlyCancelled || signal !== null),
        timedOut
      });
    }));
  });
}

function createTerminalOutputEmitter(context: Omit<DashboardWorkspaceTerminalOutput, "chunk" | "stream" | "sequence">): (stream: DashboardWorkspaceTerminalOutput["stream"], chunk: string) => void {
  let sequence = 0;
  let sentBytes = 0;
  return (stream, chunk) => {
    if (!chunk) return;
    const remaining = MAX_OUTPUT_BYTES - sentBytes;
    if (remaining <= 0) return;
    const bounded = Buffer.from(chunk, "utf8").subarray(0, remaining);
    sentBytes += bounded.byteLength;
    publishDashboardRealtime({
      type: "dashboard:terminal-output",
      output: { ...context, chunk: bounded.toString("utf8"), stream, sequence: sequence++ }
    });
  };
}

function cleanTerminalOutput(raw: string): string {
  return raw.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "").replace(/\r(?!\n)/g, "\n");
}

function appendBoundedOutput(current: string, chunk: string): string {
  if (Buffer.byteLength(current, "utf8") >= MAX_OUTPUT_BYTES) return current;
  return `${current}${chunk}`.slice(0, MAX_OUTPUT_BYTES);
}

function terminateChildProcess(child: ChildProcessWithoutNullStreams): void {
  if (child.killed) return;
  child.kill();
  // PowerShell can leave a command child alive after the shell receives the
  // signal. Kill the process tree as a best-effort follow-up so cancellation
  // and timeout reach a terminal state promptly on Windows.
  if (process.platform === "win32" && child.pid) {
    const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true });
    killer.on("error", () => undefined);
    killer.stdout.resume();
    killer.stderr.resume();
  }
}
