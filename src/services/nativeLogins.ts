import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';

/**
 * Reads and replaces the one login each native CLI keeps on this PC.
 * A `secret` holds credentials: it goes only to Manager's database or back to the CLI's own store,
 * never to a log, an error message or a command line.
 */
export type NativeProvider = 'claude' | 'antigravity';
export type NativeIdentity = { key: string; email: string; organization?: string; subscriptionType?: string };
export type NativeLogin = { identity: NativeIdentity; secret: string };
export const nativeProviderLabels: Record<NativeProvider, string> = { claude: 'Claude', antigravity: 'Antigravity' };

type JsonObject = Record<string, unknown>;
const object = (value: unknown): JsonObject | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined;
const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined;

export type ClaudeLoginFiles = { credentials: string; config: string };
/** Claude keeps `.claude.json` beside its folder by default and inside a folder chosen with CLAUDE_CONFIG_DIR. */
export function claudeLoginFiles(profile = process.env['CLAUDE_CONFIG_DIR']): ClaudeLoginFiles {
  const folder = path.resolve(profile || path.join(homedir(), '.claude'));
  return { credentials: path.join(folder, '.credentials.json'), config: profile ? path.join(folder, '.claude.json') : path.join(homedir(), '.claude.json') };
}

async function readJson(file: string): Promise<JsonObject> {
  let raw: string;
  try { raw = await fs.readFile(file, 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw error; }
  if (!raw.trim()) return {};
  try { const value = object(JSON.parse(raw)); if (value) return value; } catch { /* Reported below without the contents. */ }
  throw new Error(`${path.basename(file)} is not valid JSON. Nothing was changed.`);
}

async function replaceJson(file: string, value: JsonObject): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    for (let attempt = 0; ; attempt++) {
      try { await fs.rename(temporary, file); break; }
      catch (error) {
        // Windows refuses the swap while another process has the file open.
        if (attempt >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(String((error as NodeJS.ErrnoException).code))) throw error;
        await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)));
      }
    }
  } finally { await fs.unlink(temporary).catch(() => undefined); }
}

/** Claude guards `.claude.json` with a lock folder of this name. Wait for it briefly, then hold it for one edit. */
async function editClaudeConfig(file: string, edit: (value: JsonObject) => JsonObject): Promise<void> {
  const lock = `${file}.lock`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  const deadline = Date.now() + 5_000;
  for (;;) {
    try { await fs.mkdir(lock); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const modified = await fs.stat(lock).then(stat => stat.mtimeMs, () => Date.now());
      if (Date.now() - modified > 30_000) { await fs.rmdir(lock).catch(() => undefined); continue; }
      if (Date.now() >= deadline) throw new Error('Claude Code is updating its settings. Retry in a moment.');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  try { await replaceJson(file, edit(await readJson(file))); }
  finally { await fs.rmdir(lock).catch(() => undefined); }
}

function claudeIdentity(account: JsonObject | undefined): NativeIdentity | undefined {
  const email = text(account?.['emailAddress']);
  if (!account || !email) return undefined;
  return { key: JSON.stringify([text(account['accountUuid']) ?? email.toLowerCase(), text(account['organizationUuid']) ?? '']), email,
    organization: text(account['organizationName']) };
}

/** Use profile metadata to keep the same account ID when the CLI confirms the email. */
export async function readClaudeIdentity(email: string, files = claudeLoginFiles()): Promise<NativeIdentity> {
  const config = await readJson(files.config).catch(() => undefined);
  const identity = claudeIdentity(object(config?.['oauthAccount']));
  return identity?.email.toLowerCase() === email.toLowerCase() ? identity : { key: JSON.stringify([email.toLowerCase(), '']), email };
}

export async function readClaudeLogin(files = claudeLoginFiles()): Promise<NativeLogin | undefined> {
  const [credentials, config] = await Promise.all([readJson(files.credentials), readJson(files.config)]);
  const oauth = object(credentials['claudeAiOauth']), account = object(config['oauthAccount']);
  const identity = claudeIdentity(account);
  if (!oauth || !text(oauth['accessToken']) || !identity) return undefined;
  return {
    identity: { ...identity, subscriptionType: text(oauth['subscriptionType']) },
    secret: JSON.stringify({ claudeAiOauth: oauth, oauthAccount: account })
  };
}

/** Replaces only the sign-in. MCP logins and every other Claude setting stay as they are. */
export async function writeClaudeLogin(secret: string | undefined, files = claudeLoginFiles()): Promise<void> {
  const login = secret === undefined ? {} : JSON.parse(secret) as JsonObject;
  const assign = (value: JsonObject, key: string): JsonObject => {
    const { [key]: _previous, ...rest } = value;
    return login[key] === undefined ? rest : { ...rest, [key]: login[key] };
  };
  const credentials = await readJson(files.credentials);
  await editClaudeConfig(files.config, value => assign(value, 'oauthAccount'));
  await replaceJson(files.credentials, assign(credentials, 'claudeAiOauth'));
}

const ANTIGRAVITY_TARGET = 'gemini:antigravity-unified';
const CREDENTIAL_SCRIPT = `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition 'using System; using System.ComponentModel; using System.Runtime.InteropServices;
public static class ManagerCredential {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct Native { public int Flags; public int Type; public string Target; public string Comment; public long Written; public int Size; public IntPtr Blob; public int Persist; public int AttributeCount; public IntPtr Attributes; public string Alias; public string User; }
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredReadW(string target, int type, int flags, out IntPtr value);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredWriteW(ref Native value, int flags);
  [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool CredDeleteW(string target, int type, int flags);
  [DllImport("advapi32.dll")] static extern void CredFree(IntPtr value);
  static bool Missing() { int code = Marshal.GetLastWin32Error(); if (code == 1168) return true; throw new Win32Exception(code); }
  public static string[] Read(string target) {
    IntPtr value; if (!CredReadW(target, 1, 0, out value)) { Missing(); return null; }
    try { Native item = (Native)Marshal.PtrToStructure(value, typeof(Native)); byte[] blob = new byte[item.Size]; if (item.Size > 0) Marshal.Copy(item.Blob, blob, 0, item.Size);
      return new string[] { item.User, item.Persist.ToString(), Convert.ToBase64String(blob), item.Comment }; } finally { CredFree(value); }
  }
  public static void Write(string target, string user, int persist, string data, string comment) {
    byte[] blob = Convert.FromBase64String(data); IntPtr memory = Marshal.AllocHGlobal(Math.Max(1, blob.Length));
    try { Marshal.Copy(blob, 0, memory, blob.Length); Native item = new Native(); item.Type = 1; item.Target = target; item.User = user; item.Persist = persist; item.Comment = comment; item.Size = blob.Length; item.Blob = memory;
      if (!CredWriteW(ref item, 0)) throw new Win32Exception(Marshal.GetLastWin32Error()); } finally { Marshal.FreeHGlobal(memory); }
  }
  public static void Delete(string target) { if (!CredDeleteW(target, 1, 0)) Missing(); }
}'
$request=[Console]::In.ReadToEnd() | ConvertFrom-Json
if ($request.operation -eq 'read') { $value=[ManagerCredential]::Read($request.target); if ($null -ne $value) { @{user=$value[0];persist=[int]$value[1];blob=$value[2];comment=$value[3]} | ConvertTo-Json -Compress } }
elseif ($request.operation -eq 'write') { [ManagerCredential]::Write($request.target,$request.user,[int]$request.persist,$request.blob,$request.comment) }
elseif ($request.operation -eq 'delete') { [ManagerCredential]::Delete($request.target) }
else { throw 'Unknown operation' }`;

type StoredCredential = { user: string; persist: number; blob: string; comment?: string | null };
/** The request, which can carry a credential, travels over stdin so it never appears in a process list. */
export async function windowsCredential(operation: 'read' | 'write' | 'delete', target: string, value?: StoredCredential): Promise<StoredCredential | undefined> {
  if (process.platform !== 'win32') throw new Error('Saving more than one Antigravity account is supported on Windows only. Use `agy logout` and `agy login` on this host.');
  const executable = path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const output = await new Promise<string>((resolve, reject) => {
    const child = execFile(executable, ['-NoProfile', '-NonInteractive', '-Command', CREDENTIAL_SCRIPT], { windowsHide: true, timeout: 20_000, maxBuffer: 256 * 1024 },
      (error, stdout) => error ? reject(new Error(`Windows Credential Manager could not ${operation} the saved login. Retry, or restart the PC if it keeps failing.`)) : resolve(stdout));
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(JSON.stringify({ operation, target, ...value }));
  });
  return operation === 'read' && output.trim() ? JSON.parse(output) as StoredCredential : undefined;
}

const antigravityMarker = () => path.join(homedir(), '.gemini', 'antigravity-unified-session');
export async function readAntigravitySecret(): Promise<string | undefined> {
  const value = await windowsCredential('read', ANTIGRAVITY_TARGET);
  return value ? JSON.stringify(value) : undefined;
}
export async function writeAntigravitySecret(secret: string | undefined): Promise<void> {
  if (secret === undefined) { await windowsCredential('delete', ANTIGRAVITY_TARGET); return; }
  await windowsCredential('write', ANTIGRAVITY_TARGET, JSON.parse(secret) as StoredCredential);
  await fs.mkdir(path.dirname(antigravityMarker()), { recursive: true });
  await (await fs.open(antigravityMarker(), 'a')).close();
}
