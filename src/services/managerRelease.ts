import { createHash } from 'node:crypto';

const repository = 'imskriaz/codex-manager';
const releases = 'https://github.com/' + repository + '/releases';
const stable = /^v(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;

export type ManagerRelease = {
  version: string;
  notes: string;
  name: string;
  digest?: string;
  size?: number;
};

export function newerRelease(latest: string, current: string): boolean {
  if (!stable.test('v' + latest) || !stable.test('v' + current.split('-')[0])) {throw new Error('Unrecognized Manager version.');}
  const installed = current.split('-')[0]!.split('.').map(Number);
  for (const [index, component] of latest.split('.').entries()) {
    if (Number(component) !== installed[index]) {return Number(component) > installed[index]!;}
  }
  return current.includes('-');
}

async function readBytes(response: Response, limit: number): Promise<Buffer> {
  if (!response.ok || !response.body) {throw new Error('GitHub request failed (HTTP ' + response.status + ').');}
  const chunks: Buffer[] = [];
  let length = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {break;}
      length += value.length;
      if (length > limit) {throw new Error('The GitHub response exceeds the size limit.');}
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => undefined); }
  return Buffer.concat(chunks);
}

function assetName(tag: string, kind: 'vsix' | 'standalone'): string {
  if (!stable.test(tag)) {throw new Error('GitHub did not return a stable Manager release.');}
  return 'codex-manager-' + tag.slice(1) + (kind === 'vsix' ? '.vsix' : '.tgz');
}

// The public API can be rate limited on shared networks. Read the same tag
// and GitHub-generated asset digest from its public page without credentials.
async function publicRelease(kind: 'vsix' | 'standalone', signal: AbortSignal): Promise<ManagerRelease> {
  const redirect = await fetch(releases + '/latest', { redirect: 'manual', signal });
  const target = redirect.headers.get('location') ?? '';
  await redirect.body?.cancel();
  if (!target.startsWith(releases + '/tag/')) {throw new Error('Could not confirm the latest GitHub release. Retry later.');}
  const tag = target.slice((releases + '/tag/').length);
  const name = assetName(tag, kind);
  const [html, assets] = await Promise.all([target, releases + '/expanded_assets/' + tag].map(async url =>
    (await readBytes(await fetch(url, { redirect: 'error', signal }), 2_000_000)).toString()));
  const body = html?.match(/data-test-selector="body-content"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';
  const notes = body.replace(/<\/(?:p|li|h[1-6])>|<br\s*\/?>/gi, '\n').replace(/<li>/gi, '• ')
    .replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').trim();
  const entry = assets?.split('<li ').find(row => row.includes('href="/' + repository + '/releases/download/' + tag + '/' + name + '"'));
  const digest = entry?.match(/>sha256:([0-9a-f]{64})</)?.[1];
  return { version: tag.slice(1), name, notes: notes.slice(0, 20000), digest };
}

export async function latestManagerRelease(kind: 'vsix' | 'standalone'): Promise<ManagerRelease> {
  const signal = AbortSignal.timeout(18000);
  const response = await fetch('https://api.github.com/repos/' + repository + '/releases/latest', {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'codex-manager' }, signal, redirect: 'error'
  });
  if ([403, 429].includes(response.status)) {
    await response.body?.cancel();
    return publicRelease(kind, signal);
  }
  const release = JSON.parse((await readBytes(response, 1000000)).toString()) as {
    tag_name: string; draft: boolean; prerelease: boolean; body?: string;
    assets?: { name: string; state: string; digest?: string; size: number }[];
  };
  if (release.draft || release.prerelease) {throw new Error('GitHub release is not stable.');}
  const name = assetName(release.tag_name, kind);
  const asset = release.assets?.find(item => item.name === name && item.state === 'uploaded');
  return { version: release.tag_name.slice(1), name, notes: release.body?.slice(0, 20000) ?? '',
    digest: asset?.digest?.match(/^sha256:([a-f0-9]{64})$/)?.[1], size: asset?.size };
}

export async function downloadManagerRelease(release: ManagerRelease): Promise<Buffer> {
  if (!release.digest) {throw new Error('GitHub has no verified package for this installation yet.');}
  const url = releases + '/download/v' + release.version + '/' + release.name;
  const signal = AbortSignal.timeout(120000);
  let response = await fetch(url, { redirect: 'manual', signal });
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const target = new URL(response.headers.get('location') ?? '', url);
    await response.body?.cancel();
    if (target.origin !== 'https://release-assets.githubusercontent.com') {throw new Error('Unexpected GitHub asset redirect.');}
    response = await fetch(target, { redirect: 'error', signal });
  }
  const bytes = await readBytes(response, 128 * 1024 * 1024);
  if (!bytes.length || (release.size !== undefined && bytes.length !== release.size) ||
    createHash('sha256').update(bytes).digest('hex') !== release.digest) {throw new Error('GitHub package verification failed.');}
  return bytes;
}
