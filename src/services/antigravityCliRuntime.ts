import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { access, link, mkdir, stat, unlink } from 'node:fs/promises';
import { constants, createWriteStream } from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { DashboardCliModelOption } from '../domain/dashboard/types';
import { antigravityModelPrefix } from '../domain/dashboard/workspaceSessionProviders';
import { isRuntimeModuleEnabled } from '../infrastructure/config/extensionSettings';
import { getCodexManagerStorageRoot } from '../utils/storageRoot';

const runFile = promisify(execFile);
const modelSlug = /^[a-z0-9][a-z0-9._:/-]{0,127}$/i;
const reasoningLevels = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export const antigravityInstallUrl = 'https://antigravity.google/docs/getting-started/?tab=cli';
const managedAntigravityCli = () => path.join(getCodexManagerStorageRoot(), 'runtime', 'antigravity-cli', 'agy.exe');

export async function readAntigravityRelease(signal: AbortSignal = AbortSignal.timeout(8_000)) {
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const arch = process.arch === 'x64' ? 'amd64' : process.arch;
  if (!['windows', 'darwin', 'linux'].includes(platform) || !['amd64', 'arm64'].includes(arch))
    throw new Error('Antigravity does not publish a CLI for this platform.');
  const response = await fetch(`https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/${platform}_${arch}.json`, {
    redirect: 'error', signal
  });
  if (!response.ok) throw new Error(`Antigravity release lookup failed (HTTP ${response.status}).`);
  const release = await response.json() as { version: string; url: string; sha512: string };
  if (typeof release.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(release.version))
    throw new Error('The Antigravity release manifest did not report a valid version.');
  return release;
}

export async function updateAntigravityCli(executable: string, signal: AbortSignal): Promise<void> {
  await runFile(executable, ['update'], { signal, timeout: 240_000, windowsHide: true, maxBuffer: 128 * 1024 });
}

export async function installManagedAntigravityCli(signal: AbortSignal): Promise<string> {
  if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch))
    throw new Error(`Install Antigravity from its official CLI instructions, then retry. ${antigravityInstallUrl}`);
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(240_000)]);
  const { url, sha512 } = await readAntigravityRelease(deadline);
  const asset = new URL(url);
  if (asset.origin !== 'https://storage.googleapis.com' || asset.username || asset.password ||
      !/^\/antigravity-public\/antigravity-cli\/[^/]+\/windows-(?:x64|arm64)\/(?=[^/]+\.exe$)/.test(asset.pathname) ||
      !/^[a-f0-9]{128}$/i.test(sha512))
    throw new Error('The Antigravity release manifest did not identify a verified Windows binary.');
  const executable = managedAntigravityCli();
  await mkdir(path.dirname(executable), { recursive: true });
  const staged = path.join(path.dirname(executable), `agy-${randomUUID()}.exe`);
  try {
    const download = await fetch(asset, { redirect: 'error', signal: deadline });
    if (!download.ok || !download.body) throw new Error(`Antigravity download failed (HTTP ${download.status}).`);
    const checksum = createHash('sha512');
    let bytes = 0;
    const reader = download.body.getReader();
    const verify = async function* () {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          bytes += value.length;
          if (bytes > 512 * 1024 * 1024) throw new Error('The Antigravity download exceeded 512 MB.');
          checksum.update(value);
          yield value;
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
    };
    await pipeline(verify(), createWriteStream(staged, { flags: 'wx' }), { signal: deadline });
    if (checksum.digest('hex') !== sha512.toLowerCase()) throw new Error('Antigravity download checksum verification failed.');
    const { stdout } = await runFile(staged, ['--version'], { timeout: 15_000, signal: deadline, windowsHide: true });
    if (!/\b\d+\.\d+\.\d+\b/.test(stdout)) throw new Error('The downloaded Antigravity CLI did not report a version.');
    deadline.throwIfAborted();
    await link(staged, executable);
    return executable;
  } finally {
    await unlink(staged).catch(() => undefined);
  }
}

export async function resolveAntigravityCli(): Promise<string | undefined> {
  const windows = process.platform === 'win32';
  const executable = windows ? 'agy.exe' : 'agy';
  const override = process.env['ANTIGRAVITY_CLI_PATH']?.trim();
  const candidates = override ? [path.resolve(override)] : [
    ...(process.env['PATH'] ?? '').split(path.delimiter).map(dir => dir.trim().replace(/^"|"$/g, ''))
      .filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, executable)),
    windows ? path.join(process.env['LOCALAPPDATA'] ?? path.join(homedir(), 'AppData', 'Local'), 'agy', 'bin', executable)
      : path.join(homedir(), '.local', 'bin', executable),
    ...(windows ? [managedAntigravityCli()] : []),
  ];
  for (const candidate of new Set(candidates)) {
    if (windows && !candidate.toLowerCase().endsWith('.exe')) continue;
    if (await stat(candidate).then(file => file.isFile(), () => false) &&
        await access(candidate, constants.X_OK).then(() => true, () => false)) return candidate;
  }
  if (override) throw new Error('ANTIGRAVITY_CLI_PATH must point to the Antigravity CLI executable on this host.');
  return undefined;
}

export function nativeAntigravityModel(id?: string, reasoningEffort?: string): string {
  const slug = id?.startsWith(antigravityModelPrefix) ? id.slice(antigravityModelPrefix.length) : '';
  if (!modelSlug.test(slug)) throw new Error('Choose a discovered Antigravity model.');
  const effort = reasoningEffort?.toLowerCase();
  if (!effort || !reasoningLevels.includes(effort as typeof reasoningLevels[number])) return slug;
  if (new RegExp(`-(?:${reasoningLevels.join('|')})$`, 'i').test(slug)) return slug;
  const resolved = `${slug}-${effort}`;
  return modelSlug.test(resolved) ? resolved : slug;
}

export function parseAntigravityModels(output: string): DashboardCliModelOption[] {
  const models = new Map<string, DashboardCliModelOption>();
  for (const line of output.split(/\r?\n/)) {
    const [, slug, label] = line.trim().match(/^(\S+)(?:\t+| {2,})(.+)$/) ?? [];
    if (!slug || !label || !modelSlug.test(slug) || slug === 'ID' || slug === 'Model') continue;
    const id = antigravityModelPrefix + slug;
    models.set(id, { id, label: label.trim().slice(0, 160), provider: 'antigravity', reasoningEfforts: [] });
  }
  return [...models.values()];
}

function groupAntigravityModels(models: DashboardCliModelOption[]): DashboardCliModelOption[] {
  const grouped = new Map<string, DashboardCliModelOption>();
  for (const model of models) {
    const slug = model.id.slice(antigravityModelPrefix.length);
    const variant = slug.match(/^(.*?)-(low|medium|high|xhigh|max)$/i);
    const baseSlug = variant?.[1] || slug;
    const effort = variant?.[2]?.toLowerCase();
    const id = antigravityModelPrefix + baseSlug;
    const current = grouped.get(id);
    const reasoningEfforts = effort && reasoningLevels.includes(effort as typeof reasoningLevels[number])
      ? [...new Set([...(current?.reasoningEfforts ?? []), effort])] : current?.reasoningEfforts ?? [];
    const label = model.label.replace(/\s*\((?:low|medium|high|xhigh|max)\)\s*$/i, '').slice(0, 160);
    grouped.set(id, { id, label: current?.label ?? label, provider: 'antigravity', reasoningEfforts,
      ...(reasoningEfforts.includes('medium') ? { defaultReasoningEffort: 'medium' } : reasoningEfforts[0] ? { defaultReasoningEffort: reasoningEfforts[0] } : {}) });
  }
  return [...grouped.values()];
}

type Discovery = { models: DashboardCliModelOption[]; warning?: string };
type AntigravityConnection = { email?: string; signedOut?: boolean; warning?: string };
export type AntigravityQuota = { checkedAt: number; accountKey?: string; limits: Array<{ kind: string; status: string; usedPercent?: number; resetsAt?: number; scope?: string }> };
let discovery: { executable: string; until: number; result: Promise<Discovery> } | undefined;
let accountCache: { executable: string; until: number; result: Promise<AntigravityConnection> } | undefined;
let quotaCache: { executable: string; accountKey: string; until: number; result: Promise<AntigravityQuota | undefined> } | undefined;

export async function discoverAntigravityQuota(refresh = false): Promise<AntigravityQuota | undefined> {
  const executable = await resolveAntigravityCli();
  if (!executable) return undefined;
  const { email } = await discoverAntigravityAccount(refresh);
  if (!email) return undefined;
  const accountKey = createHash('sha256').update(email.toLowerCase()).digest('hex');
  if (!refresh && quotaCache?.executable === executable && quotaCache.accountKey === accountKey && quotaCache.until > Date.now()) return quotaCache.result;
  const result = runFile(executable, ['usage', '--json'], { timeout: 30_000, windowsHide: true, maxBuffer: 512 * 1024 }).then(({ stdout }) => {
    const raw = JSON.parse(stdout) as { command?: { data?: { groups?: Array<{ name?: string; id?: string; buckets?: Array<{ id?: string; name?: string; window?: string; remaining_fraction?: number; reset_time?: string }> }> } } };
    const limits = (raw.command?.data?.groups ?? []).flatMap(group =>
      (group.buckets ?? []).flatMap(bucket => {
        if (typeof bucket.remaining_fraction !== 'number' || !Number.isFinite(bucket.remaining_fraction)) return [];
        const kind = bucket.window === '5h' ? 'five_hour' : bucket.window === 'weekly' ? 'seven_day' : String(bucket.window || 'usage');
        const reset = bucket.reset_time ? Date.parse(bucket.reset_time) : NaN;
        const remaining = Math.max(0, Math.min(1, bucket.remaining_fraction));
        const scope = [group.name, group.id, bucket.id, bucket.name].filter(Boolean).join(' ').trim().slice(0, 160);
        return [{ kind, status: remaining <= 0 ? 'rejected' : remaining < 0.1 ? 'near_limit' : 'allowed', usedPercent: remaining > 0 ? Math.min(99, Math.round((1 - remaining) * 100)) : 100, ...(scope ? { scope } : {}), ...(Number.isFinite(reset) ? { resetsAt: Math.floor(reset / 1000) } : {}) }];
      })
    );
    return limits.length ? { checkedAt: Date.now(), accountKey, limits } : undefined;
  }).catch(() => undefined);
  quotaCache = { executable, accountKey, until: Date.now() + 60_000, result };
  return result;
}

export async function discoverAntigravityAccount(refresh = false): Promise<AntigravityConnection> {
  const executable = await resolveAntigravityCli();
  if (!executable) return { warning: 'Install the Antigravity CLI (agy) on this host.' };
  if (!refresh && accountCache?.executable === executable && accountCache.until > Date.now()) return accountCache.result;
  const result = runFile(executable, ['login', '--status'], { timeout: 8_000, windowsHide: true, maxBuffer: 128 * 1024 }).then(({ stdout, stderr }) => {
    const text = `${stdout}\n${stderr}`;
    const email = text.match(/signed\s+in\s+as\s+([^\s(]+@[^\s)]+)/i)?.[1]?.trim();
    return email ? { email } : {};
  }).catch((error: { code?: number | string }) => error.code === 1
    ? { signedOut: true, warning: 'Antigravity is signed out. Run `agy login` on this host.' }
    : { warning: 'Antigravity authentication could not be checked. Run `agy login --status` on this host.' });
  accountCache = { executable, until: Date.now() + 30_000, result };
  return result;
}

export async function discoverAntigravityModels(refresh = false): Promise<Discovery> {
  if (!isRuntimeModuleEnabled('antigravity')) return { models: [] };
  try {
    const executable = await resolveAntigravityCli();
    if (!executable) return { models: [], warning: 'Install the Antigravity CLI (agy) on this host, then refresh models.' };
    if (!refresh && discovery?.executable === executable && discovery.until > Date.now()) return discovery.result;
    const result = runFile(executable, ['models'], { timeout: 45_000, windowsHide: true, maxBuffer: 512 * 1024 })
      .then(({ stdout }) => {
        const models = groupAntigravityModels(parseAntigravityModels(stdout));
        return models.length ? { models } : { models, warning: 'Antigravity did not list any models. Run agy login on this host, then refresh models.' };
      }).catch(() => ({ models: [], warning: 'Antigravity models could not be loaded. Check agy login on this host, then refresh models.' }));
    discovery = { executable, until: Date.now() + 30_000, result };
    return result;
  } catch (error) {
    return { models: [], warning: error instanceof Error ? error.message : 'Antigravity CLI could not be found.' };
  }
}

export async function resolveAntigravityTurnModel(id?: string, reasoningEffort?: string): Promise<string> {
  const slug = nativeAntigravityModel(id);
  if (/-(?:low|medium|high|xhigh|max)$/i.test(slug)) return slug;

  const { models } = await discoverAntigravityModels();
  const model = models.find(option => option.id === id);
  const effort = reasoningEffort?.toLowerCase();
  // A saved or MCP-supplied effort can outlive a model change. Only use suffixes advertised for this model.
  return nativeAntigravityModel(id, effort && model?.reasoningEfforts.includes(effort) ? effort : model?.defaultReasoningEffort);
}

/** A shared CLI server keeps the login it started with. Restart a running one after the login changes. */
export async function restartAntigravityServer(): Promise<void> {
  const executable = await resolveAntigravityCli();
  if (!executable) return;
  const status = await runFile(executable, ['server', 'status'], { timeout: 8_000, windowsHide: true }).then(({ stdout }) => stdout, () => 'inactive');
  if (/status:\s*inactive/i.test(status) || !/status:/i.test(status)) return;
  await runFile(executable, ['server', 'restart'], { timeout: 20_000, windowsHide: true })
    .catch(() => console.warn('[codexManager] the shared Antigravity server did not restart; restart it to use the new login'));
}
