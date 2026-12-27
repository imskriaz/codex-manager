import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import * as http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import type { SessionArtifactRequest } from '../src/domain/sessionArtifacts';
import { SqliteStateStore, configureSqliteStateStore } from '../src/storage/sqliteState';
import { artifactAppSource, handleSessionArtifact, manageSessionArtifacts, upgradeSessionArtifact } from '../src/services/sessionArtifacts';

let folder: string;
let store: SqliteStateStore;
const servers: http.Server[] = [];
const options = {
  dashboardOrigin: 'https://example.test',
  confirmed: true,
  resolveProject: async () => folder
};
const manage = (request: SessionArtifactRequest, session = 'session-one') => manageSessionArtifacts(session, request, options);

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'manager-artifacts-'));
  store = await SqliteStateStore.open(join(folder, 'test.sqlite'));
  configureSqliteStateStore(store);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('No public tunnel in the test')));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
  configureSqliteStateStore(undefined);
  store.close();
  await rm(folder, { recursive: true, force: true });
});

async function listen(server: http.Server): Promise<number> {
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test server did not bind a port.');
  return address.port;
}

function gateway() {
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (!handleSessionArtifact(request, response, pathname)) response.end('dashboard');
  });
  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (!upgradeSessionArtifact(request, socket, head, pathname)) socket.destroy();
  });
  return listen(server);
}

function get(port: number, url: string, host?: string, method = 'GET', headers: http.OutgoingHttpHeaders = {}) {
  const address = new URL(url);
  return new Promise<{ status?: number; body: string; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    http.request({ hostname: '127.0.0.1', port, path: address.pathname + address.search, method, headers: { host: host ?? address.host, ...headers } }, response => {
      response.setEncoding('utf8');
      let body = '';
      response.on('data', chunk => body += chunk);
      response.on('end', () => resolve({ status: response.statusCode, body, headers: response.headers }));
      response.on('error', reject);
    }).on('error', reject).end();
  });
}

it('issues a distinct redirect for every share and revokes only the matching session artifact', async () => {
  const request = { operation: 'create', kind: 'link', source: 'https://example.org/page#details', title: 'Demo' } as const;
  const port = await gateway();
  const first = await manage(request);
  const second = await manage(request);
  expect(first.warning).toBe('Link saved. Public access unverified.');
  expect(first.artifact?.url).not.toBe(second.artifact?.url);
  expect(first.artifact?.url).toMatch(/^https:\/\/example\.test\/artifacts\/demo-[a-f0-9]{32}$/);
  expect((await manage({ operation: 'list' }, 'session-two')).sessionArtifacts).toEqual([]);
  await expect(manage({ operation: 'revoke', id: first.artifact!.id }, 'session-two')).rejects.toThrow(/expired or been revoked/);
  expect((await get(port, first.artifact!.url)).headers.location).toBe(request.source);
  await manage({ operation: 'revoke', id: first.artifact!.id });
  expect((await get(port, first.artifact!.url)).status).toBe(404);
  expect((await get(port, second.artifact!.url)).status).toBe(302);
  expect((await get(port, second.artifact!.url, 'different.example.test')).status).toBe(404);
});

it('manages links across sessions and keeps new links active after 24 hours and a database reopen', async () => {
  const request = { operation: 'create', kind: 'link', source: 'https://example.org/page', title: 'Permanent link' } as const;
  const port = await gateway();
  const { artifact } = await manageSessionArtifacts(undefined, request, options);
  expect(artifact!.expiresAt).toBe(0);
  const scoped = (await manage(request)).artifact!;
  const expiry = Date.now() + 86_400_000;
  const old = store.get<object>('session-artifacts', scoped.id)!;
  store.set('session-artifacts', scoped.id, { ...old, expiresAt: expiry });
  expect((await manageSessionArtifacts(undefined, { operation: 'list' }, options)).sessionArtifacts).toHaveLength(2);
  store.close();
  store = await SqliteStateStore.open(join(folder, 'test.sqlite'));
  configureSqliteStateStore(store);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(expiry + 1);
  try {
    expect((await get(port, artifact!.url)).status).toBe(302);
    expect((await get(port, scoped.url)).status).toBe(404);
    expect((await manageSessionArtifacts(undefined, { operation: 'list' }, options)).sessionArtifacts).toEqual([artifact]);
    await manageSessionArtifacts(undefined, { operation: 'revoke', id: artifact!.id }, options);
    expect((await get(port, artifact!.url)).status).toBe(404);
  } finally { clock.mockRestore(); }
});

it('serves a sandboxed HTML snapshot under its slug and blocks other paths', async () => {
  await writeFile(join(folder, 'demo.html'), '<h1>first version</h1>');
  const request = { operation: 'create', kind: 'file', title: 'Demo', source: 'demo.html' } as const;
  const { artifact } = await manage(request);
  await writeFile(join(folder, 'demo.html'), '<h1>changed</h1>');
  await expect(manage({ ...request, source: '../demo.html' })).rejects.toThrow(/inside this session/);
  const url = new URL(artifact!.url);
  const port = await gateway();
  const result = await get(port, url.href);
  expect(result.body).toBe('<h1>first version</h1>');
  expect(result.headers['content-type']).toContain('text/html');
  expect(result.headers['cache-control']).toBe('no-store');
  expect(result.headers['content-security-policy']).toContain('sandbox allow-scripts allow-forms');
  expect(result.headers['content-security-policy']).not.toContain('allow-same-origin');
  expect((await get(port, url.href + '/other')).status).toBe(404);
  expect((await get(port, url.href.replace('/demo-', '/wrong-'))).status).toBe(404);
  expect((await get(port, new URL('/api/state', url).href)).body).toBe('dashboard');
  expect((await get(port, url.href, 'cm-preview-invalid.example.test')).status).toBe(404);
});

it('publishes uploaded bytes without a session or access to a project folder', async () => {
  const port = await gateway();
  const resolveProject = vi.fn(async () => { throw new Error('Project unavailable'); });
  const request = { operation: 'create', kind: 'file', title: 'Upload', upload: { name: 'demo.html', base64: Buffer.from('<p>uploaded</p>').toString('base64') } } as const;
  await expect(manageSessionArtifacts(undefined, request, { ...options, resolveProject, confirmed: false })).rejects.toThrow(/confirm/i);
  await expect(manageSessionArtifacts(undefined, { ...request, upload: { name: '../demo.html', base64: 'aA==' } }, options)).rejects.toThrow(/valid file/);
  await expect(manageSessionArtifacts(undefined, { ...request, upload: { name: 'demo.html', base64: 'a===' } }, options)).rejects.toThrow(/valid file/);
  const { artifact } = await manageSessionArtifacts(undefined, request, { ...options, resolveProject });
  expect(resolveProject).not.toHaveBeenCalled();
  expect(artifact).toMatchObject({ kind: 'file', expiresAt: 0 });
  const response = await get(port, artifact!.url);
  expect(response.body).toBe('<p>uploaded</p>');
  expect(response.headers['content-security-policy']).toContain('sandbox allow-scripts allow-forms');
});

it('proxies the selected loopback app, reports reachability, and supports its WebSocket', async () => {
  const app = http.createServer((request, response) => {
    response.setHeader('Set-Cookie', ['app=1; Domain=example.test; Path=/', 'codex_dashboard_session=drop']);
    response.setHeader('Content-Security-Policy', 'default-src *');
    if (request.url === '/redirect') {
      response.writeHead(302, { Location: '/demo' });
      response.end();
    } else response.end(JSON.stringify({ url: request.url, prefix: request.headers['x-forwarded-prefix'], cookie: request.headers.cookie }));
  });
  const webSocket = new WebSocketServer({ server: app });
  webSocket.on('connection', client => client.on('message', message => client.send(message)));
  const appPort = await listen(app);
  const secondApp = http.createServer((_request, response) => response.end('second app'));
  const secondAppPort = await listen(secondApp);
  const port = await gateway();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const probe = await get(port, url, undefined, 'HEAD', { 'x-codex-artifact-check': '1' });
    return new Response(null, { status: probe.status, headers: { 'x-codex-artifact-check': String(probe.headers['x-codex-artifact-check']) } });
  }));
  const { artifact, warning } = await manage({ operation: 'create', kind: 'app', title: 'App', source: `http://localhost:${appPort}/demo?q=works` });
  const second = await manage({ operation: 'create', kind: 'app', title: 'Second app', source: String(secondAppPort) });
  expect(warning).toBeUndefined();
  const firstUrl = new URL(artifact!.url);
  const secondUrl = new URL(second.artifact!.url);
  expect(firstUrl.origin).toBe(secondUrl.origin);
  expect(secondUrl.pathname).not.toBe(firstUrl.pathname);
  const firstEntry = (await get(port, firstUrl.href)).headers.location!;
  expect(firstEntry).toBe(firstUrl.pathname + '/demo?q=works');
  const secondEntry = new URL((await get(port, secondUrl.href)).headers.location!, secondUrl);
  expect((await get(port, secondEntry.href)).body).toBe('second app');
  const response = await get(port, new URL(firstEntry, firstUrl).href, undefined, 'GET', { cookie: 'codex_dashboard_session=private', origin: 'null' });
  expect(JSON.parse(response.body)).toEqual({ url: '/demo?q=works', prefix: firstUrl.pathname });
  expect(response.headers['set-cookie']).toBeUndefined();
  expect(response.headers['access-control-allow-origin']).toBe('null');
  expect(response.headers['content-security-policy']).toContain('sandbox allow-scripts allow-forms');
  expect((await get(port, firstUrl.href + '/redirect')).headers.location).toBe(firstUrl.href + '/demo');
  const client = new WebSocket(`ws://127.0.0.1:${port}${firstUrl.pathname}/socket`, { headers: { host: firstUrl.host } });
  try {
    await once(client, 'open');
    client.send('hello');
    expect(String((await once(client, 'message'))[0])).toBe('hello');
  } finally {
    client.close();
    await once(client, 'close');
    await new Promise<void>(resolve => webSocket.close(() => resolve()));
  }
  await manage({ operation: 'revoke', id: artifact!.id });
  expect((await get(port, artifact!.url)).status).toBe(404);
  expect((await get(port, secondEntry.href)).status).toBe(200);
  await new Promise<void>(resolve => secondApp.close(() => resolve()));
  expect(await get(port, secondEntry.href)).toMatchObject({ status: 503, body: 'App server offline.' });
  expect(() => artifactAppSource('http://192.168.1.10:3000')).toThrow(/loopback/);
  expect(() => artifactAppSource('39875')).toThrow(/loopback/);
});
