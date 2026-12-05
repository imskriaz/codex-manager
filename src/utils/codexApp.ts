import { sqliteConfiguration } from "../storage/sqliteContext";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { execFile, spawn } from "child_process";
import { promisify } from "util";
import { setTimeout as delay } from "timers/promises";
import * as vscode from "vscode";

const execFileAsync = promisify(execFile);

const LOCAL_APP_DATA = process.env["LOCALAPPDATA"] ?? "";
const PROGRAM_FILES = process.env["ProgramFiles"] ?? "";
const PROGRAM_FILES_X86 = process.env["ProgramFiles(x86)"] ?? "";

const WINDOWS_APP_CANDIDATES = [
  path.join(LOCAL_APP_DATA, "Programs", "Codex", "Codex.exe"),
  path.join(LOCAL_APP_DATA, "Programs", "OpenAI Codex", "Codex.exe"),
  path.join(PROGRAM_FILES, "Codex", "Codex.exe"),
  path.join(PROGRAM_FILES, "OpenAI Codex", "Codex.exe"),
  path.join(PROGRAM_FILES_X86, "Codex", "Codex.exe"),
  path.join(PROGRAM_FILES_X86, "OpenAI Codex", "Codex.exe")
].filter(Boolean);

const LINUX_APP_CANDIDATES = [
  "/usr/bin/codex",
  "/usr/local/bin/codex",
  "/opt/Codex/codex",
  "/opt/OpenAI Codex/codex",
  path.join(os.homedir(), ".local", "bin", "codex")
];

const WINDOWS_APP_SHELL_PREFIX = "shell:AppsFolder\\";
const CODEX_APP_PATH_CACHE_TTL_MS = 30_000;

let launchPathCache:
  | {
      key: string;
      value?: string;
      checkedAt: number;
    }
  | undefined;

let desktopRestart: Promise<boolean> | undefined;

export function pendingCodexAppRestart(): Promise<boolean> | undefined {
  return desktopRestart;
}

export function restartCodexAppIfInstalled(): Promise<boolean> {
  desktopRestart ??= restartRunningCodexApp().finally(() => { desktopRestart = undefined; });
  return desktopRestart;
}

async function restartRunningCodexApp(): Promise<boolean> {
  const state = await getCodexAppState();
  if (!state.installed || !state.running || !state.launcherPath) {
    return false;
  }

  await forceStopCodexProcesses(state.launcherPath);
  await delay(800);
  await launchCodexApp(state.launcherPath);
  if (process.platform === "win32") {
    const deadline = Date.now() + 5_000;
    do {
      if (await isCodexAppRunning(state.launcherPath)) return true;
      await delay(250);
    } while (Date.now() < deadline);
    throw new Error("Windows did not confirm that the ChatGPT or Codex desktop app relaunched.");
  }
  return true;
}

export async function getCodexAppState(): Promise<{
  installed: boolean;
  running: boolean;
  launcherPath?: string;
}> {
  const launcherPath = await resolveCodexAppLaunchPath();
  if (!launcherPath) {
    return { installed: false, running: false };
  }

  const running = await isCodexAppRunning(launcherPath);
  return { installed: true, running, launcherPath };
}

export async function resolveCodexAppLaunchPath(customPathInput?: string): Promise<string | undefined> {
  const customPath =
    customPathInput?.trim() ?? sqliteConfiguration(vscode.workspace.getConfiguration("codexManager")).get<string>("codexAppPath")?.trim();
  const cacheKey = `${process.platform}:${customPath ?? ""}`;
  if (launchPathCache?.key === cacheKey && Date.now() - launchPathCache.checkedAt < CODEX_APP_PATH_CACHE_TTL_MS) {
    return launchPathCache.value;
  }

  const remember = (value: string | undefined): string | undefined => {
    launchPathCache = {
      key: cacheKey,
      value,
      checkedAt: Date.now()
    };
    return value;
  };

  if (customPath) {
    try {
      await fs.access(customPath);
      return remember(customPath);
    } catch {
      // Fall back to built-in detection when the custom path is invalid.
    }
  }

  const candidates = getCodexAppCandidates();
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return remember(candidate);
    } catch {
      // Keep checking remaining candidates.
    }
  }
  if (process.platform === "win32") {
    const appFamily = await findChatGptWindowsAppFamily();
    if (appFamily) return remember(`${WINDOWS_APP_SHELL_PREFIX}${appFamily}!App`);
  }
  return remember(undefined);
}

export function getCodexAppCandidates(
  platform: NodeJS.Platform = process.platform,
  homeDirectory = os.homedir()
): string[] {
  switch (platform) {
    case "darwin":
      return [
        "/Applications/ChatGPT.app",
        path.posix.join(homeDirectory.replace(/\\/g, "/"), "Applications", "ChatGPT.app"),
        "/Applications/Codex.app",
        "/Applications/OpenAI Codex.app",
        path.posix.join(homeDirectory.replace(/\\/g, "/"), "Applications", "Codex.app"),
        path.posix.join(homeDirectory.replace(/\\/g, "/"), "Applications", "OpenAI Codex.app")
      ];
    case "win32":
      return WINDOWS_APP_CANDIDATES;
    case "linux":
      return LINUX_APP_CANDIDATES;
    default:
      return [];
  }
}

async function launchCodexApp(appPath: string): Promise<void> {
  switch (process.platform) {
    case "darwin":
      await execFileAsync("open", [appPath]);
      return;
    case "win32":
      if (appPath.startsWith(WINDOWS_APP_SHELL_PREFIX)) {
        await runWindowsAppCommand("Start-Process -FilePath explorer.exe -ArgumentList $env:CODEX_MANAGER_DESKTOP_TARGET", appPath);
      } else {
        await new Promise<void>((resolve, reject) => {
          const child = spawn(appPath, [], { detached: true, stdio: "ignore" });
          child.once("error", reject);
          child.once("spawn", () => { child.unref(); resolve(); });
        });
      }
      return;
    case "linux":
      await execFileAsync(appPath, [], { env: process.env });
      return;
    default:
      return;
  }
}

async function findChatGptWindowsAppFamily(): Promise<string | undefined> {
  if (process.platform !== "win32") return undefined;
  try {
    const { stdout } = await execFileAsync("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-Command",
      "(Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty PackageFamilyName)"
    ], { windowsHide: true, timeout: 5_000, maxBuffer: 16 * 1024 });
    const family = stdout.trim();
    return /^OpenAI\.Codex_[a-z0-9]+$/i.test(family) ? family : undefined;
  } catch {
    return undefined;
  }
}

async function runWindowsAppCommand(command: string, appPath: string) {
  try {
    return await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; ${command}`],
      { windowsHide: true, timeout: 8_000, maxBuffer: 16 * 1024, env: { ...process.env, CODEX_MANAGER_DESKTOP_TARGET: appPath } });
  } catch (error) {
    const failure = error as { killed?: boolean; stderr?: string };
    const detail = failure.killed ? "Windows process inspection timed out." :
      failure.stderr?.includes("The ChatGPT desktop package is unavailable.") ? "Windows could not find the registered ChatGPT desktop package." :
      "Windows could not inspect or stop the ChatGPT desktop process.";
    throw new Error(detail, { cause: error });
  }
}

async function windowsAppProcesses(appPath: string, stop = false): Promise<boolean> {
  const command = [
    "$target = $env:CODEX_MANAGER_DESKTOP_TARGET",
    "if ($target.StartsWith('shell:AppsFolder\\')) {",
    "  $family = $target.Split('\\')[-1].Split('!')[0]",
    "  $package = Get-AppxPackage -Name 'OpenAI.Codex' | Where-Object PackageFamilyName -EQ $family | Select-Object -First 1",
    "  if (!$package) { throw 'The ChatGPT desktop package is unavailable.' }",
    "  $paths = @((Join-Path $package.InstallLocation 'app\\ChatGPT.exe'), (Join-Path $package.InstallLocation 'app\\Codex.exe'))",
    "} else { $paths = @($target) }",
    "$names = $paths | ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_) }",
    "$session = (Get-Process -Id $PID).SessionId",
    "$apps = @(Get-Process -Name $names -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $session -and $_.Path -in $paths })",
    stop ? "$apps | Stop-Process -Force -PassThru | Wait-Process -Timeout 5" : "$apps.Count"
  ].join("\n");
  const { stdout } = await runWindowsAppCommand(command, appPath);
  return Number(stdout.trim()) > 0;
}

async function forceStopCodexProcesses(launcherPath: string): Promise<void> {
  if (process.platform === "win32") {
    await windowsAppProcesses(launcherPath, true);
    return;
  }
  if (process.platform === "darwin") {
    const executablePath = await resolveMacAppExecutablePath(launcherPath);
    const processIds = await listMacAppProcessIds(executablePath);
    if (processIds.length > 0) {
      await execFileAsync("kill", ["-TERM", ...processIds.map(String)]);
    }
    return;
  }

  if (process.platform === "linux") await execFileAsync("pkill", ["-x", "codex"]);
}

async function isCodexAppRunning(launcherPath: string): Promise<boolean> {
  if (process.platform === "win32") return windowsAppProcesses(launcherPath);
  if (process.platform === "darwin") {
    const executablePath = await resolveMacAppExecutablePath(launcherPath);
    return (await listMacAppProcessIds(executablePath)).length > 0;
  }

  if (process.platform !== "linux") return false;
  return execFileAsync("pgrep", ["-x", "codex"]).then(() => true, () => false);
}

async function resolveMacAppExecutablePath(appPath: string): Promise<string> {
  const infoPlistPath = path.join(appPath, "Contents", "Info.plist");
  try {
    const { stdout } = await execFileAsync("/usr/libexec/PlistBuddy", [
      "-c",
      "Print :CFBundleExecutable",
      infoPlistPath
    ]);
    const executableName = stdout.trim();
    if (executableName) {
      return path.join(appPath, "Contents", "MacOS", executableName);
    }
  } catch {
    // Fall back to the bundle name for custom or non-standard app bundles.
  }
  return path.join(appPath, "Contents", "MacOS", path.basename(appPath, ".app"));
}

async function listMacAppProcessIds(executablePath: string): Promise<number[]> {
  const { stdout } = await execFileAsync("ps", ["-axo", "pid=,command="]);
  return findMacAppProcessIds(stdout, executablePath);
}

export function findMacAppProcessIds(processList: string, executablePath: string): number[] {
  const escapedExecutablePath = executablePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matcher = new RegExp(`^\\s*(\\d+)\\s+${escapedExecutablePath}(?:\\s|$)`);
  return processList.split(/\r?\n/).flatMap((line) => {
    const match = matcher.exec(line);
    if (!match?.[1]) {
      return [];
    }
    const processId = Number(match[1]);
    return Number.isInteger(processId) && processId > 0 ? [processId] : [];
  });
}
