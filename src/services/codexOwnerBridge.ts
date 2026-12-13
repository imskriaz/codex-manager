import * as fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { MAX_CHAT_WIRE_BYTES } from '../domain/chatAttachments';
import * as net from 'node:net';
import * as path from 'node:path';
import { getCodexManagerStorageRoot } from '../utils/storageRoot';
import { waitWithin } from '../utils/concurrency';

type Owner = { endpoint: string; token: string; home: string; pid: number; manager?: boolean; launchId?: string };
export type OwnerThread = { id: string; path?: string; cwd?: string; status?: { type?: string }; turns?: Array<{ id: string; status: string }>; latestThreadSettings?: unknown };
type Reply = { owned?: boolean; thread?: OwnerThread; result?: unknown; error?: string; ownerSurface?: 'vscode' | 'desktop' };
type Observation = { owner: Owner; thread: OwnerThread; checkedAt: number };
const observations = new Map<string, Observation>();
const key = (home: string, id: string) => JSON.stringify([path.resolve(home), id]);
export const ownerBridgeDirectory = () => path.join(getCodexManagerStorageRoot(), 'runtime', 'native-owner');

function call(owner: Owner, id: string, method: string, params?: unknown, signal?: AbortSignal): Promise<Reply> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(owner.endpoint);
    socket.setEncoding('utf8');
    let buffer = '', sent = false;
    const cleanup = () => { signal?.removeEventListener('abort', abort); socket.destroy(); };
    const fail = (error: Error) => { cleanup(); reject(sent ? new Error(`${error.message} The Codex owner outcome is unconfirmed; do not resend automatically.`) : error); };
    const abort = () => fail(new Error('Codex owner control cancelled.'));
    signal?.addEventListener('abort', abort, { once: true });
    socket.setTimeout(20_000, () => fail(new Error('Codex owner confirmation timed out.')));
    socket.once('error', fail);
    socket.once('connect', () => { sent = true; socket.write(JSON.stringify({ token: owner.token, threadId: id, method, params }) + '\n'); });
    socket.on('data', (data: string) => {
      buffer += data;
      if (Buffer.byteLength(buffer) > 32 * 1024 * 1024) { fail(new Error('Codex owner response exceeds the limit.')); return; }
      if (!buffer.includes('\n')) return;
      try { const reply = JSON.parse(buffer.slice(0, buffer.indexOf('\n'))) as Reply; cleanup(); if (reply.error) reject(new Error(reply.error)); else resolve(reply); }
      catch (error) { fail(error instanceof Error ? error : new Error(String(error))); }
    });
    socket.once('end', () => { if (!buffer.includes('\n')) fail(new Error('Codex owner disconnected.')); });
  });
}

export function getOwnerBridgeState(home: string, id: string): Observation | undefined {
  const entry = observations.get(key(home, id));
  return entry && Date.now() - entry.checkedAt < 15_000 ? entry : undefined;
}
export function clearOwnerBridgeState(): void { observations.clear(); }
export function ownerBridgeRunning(thread: OwnerThread): boolean | undefined {
  if (thread.status?.type === 'active' || thread.turns?.at(-1)?.status === 'inProgress') return true;
  return thread.status?.type === 'idle' ? false : undefined;
}
export function ownerBridgeTurnId(thread: OwnerThread): string | undefined {
  const turn = thread.turns?.at(-1);
  return turn?.status === 'inProgress' ? turn.id : undefined;
}
export async function readOwnerBridgeState(home: string, id: string, signal?: AbortSignal): Promise<Observation | undefined> {
  const directory = ownerBridgeDirectory();
  const names = await fs.readdir(directory).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return []; throw error; });
  const records = names.filter(name => /^\d+\.json$/.test(name) || name.startsWith('manager-' + id + '-') && name.endsWith('.json'));
  if (!records.length) {
    observations.delete(key(home, id));
    return undefined;
  }
  const canonicalHome = await fs.realpath(home);
  const inspect = async (name: string) => {
    try {
      const owner = JSON.parse(await fs.readFile(path.join(directory, name), 'utf8')) as Owner;
      if (owner.manager && owner.pid === process.pid) return undefined;
      if (path.relative(canonicalHome, path.resolve(owner.home)) !== '' || typeof owner.token !== 'string' ||
        !(process.platform === 'win32' ? /^\\\\\.\\pipe\\codex-manager-owner-[0-9a-f-]+$/i.test(owner.endpoint) : path.dirname(owner.endpoint) === directory && owner.endpoint.endsWith('.sock'))) return undefined;
      // A crashed launcher can leave its record behind. Never let it crowd out a live owner.
      if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0) return undefined;
      try { process.kill(owner.pid, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') return undefined; }
      const checking = new AbortController();
      try {
        const reply = await waitWithin(call(owner, id, 'status', undefined, signal ? AbortSignal.any([signal, checking.signal]) : checking.signal), 1500, 'Codex owner discovery timed out.', signal);
        return reply.owned && reply.thread?.id === id ? { owner, thread: reply.thread, checkedAt: Date.now() } : undefined;
      } finally { checking.abort(); }
    } catch (error) { signal?.throwIfAborted(); return undefined; }
  };
  const matches: Observation[] = [];
  const deadline = Date.now() + 2000;
  for (let i = 0; i < records.length; i += 32) {
    signal?.throwIfAborted();
    if (Date.now() >= deadline) throw new Error('Owner discovery timed out. Your message was not sent.');
    const batch = await Promise.all(records.slice(i, i + 32).map(inspect));
    for (const entry of batch) if (entry) matches.push(entry);
    if (matches.length > 1) break;
  }
  if (matches.length > 1) {
    observations.delete(key(home, id));
    throw new Error('More than one Codex process claims this conversation. No control was sent.');
  }
  const found = matches[0];
  if (found) {
    if (observations.size >= 256) observations.delete(observations.keys().next().value!);
    observations.set(key(home, id), found);
  } else observations.delete(key(home, id));
  return found;
}

/** Once dispatched to a verified owner, a lost reply must never trigger a private replay. */
export async function requestOwnerBridge(home: string, id: string, method: string, params: unknown, signal?: AbortSignal): Promise<Reply | undefined> {
  const entry = await readOwnerBridgeState(home, id, signal);
  if (!entry) return undefined;
  const reply = await call(entry.owner, id, method, params, signal);
  if (!reply.owned) throw new Error('The Codex owner changed before dispatch. Your message was not sent.');
  observations.delete(key(home, id));
  return { ...reply, ownerSurface: entry.owner.launchId ? 'desktop' : 'vscode' };
}

/** Other local Manager hosts can steer this turn without acquiring its writer lease. */
export async function shareManagerTurn(home: string, id: string, turnId: string,
  current: () => boolean, steer: (input: unknown[]) => Promise<unknown>): Promise<() => void> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !turnId || turnId.length > 256) throw new Error('Invalid Manager turn identity.');
  const directory = ownerBridgeDirectory();
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const nonce = randomUUID(), token = randomUUID();
  const endpoint = process.platform === 'win32' ? `\\\\.\\pipe\\codex-manager-owner-${nonce}` : path.join(directory, nonce + '.sock');
  const record = path.join(directory, `manager-${id}-${nonce}.json`);
  const owner = { manager: true, endpoint, token, home: await fs.realpath(home), pid: process.pid };
  let closed = false;
  const server = net.createServer(socket => {
    socket.on('error', () => socket.destroy());
    socket.setTimeout(20_000, () => socket.destroy());
    socket.setEncoding('utf8');
    let buffer = '', received = false, bytes = 0;
    socket.on('data', (chunk: string) => {
      if (received) return;
      bytes += Buffer.byteLength(chunk);
      if (bytes > MAX_CHAT_WIRE_BYTES) { socket.destroy(); return; }
      buffer += chunk;
      if (!buffer.includes('\n')) return;
      received = true;
      const respond = (reply: Reply) => socket.end(JSON.stringify(reply) + '\n');
      const dispatch = async (): Promise<Reply> => {
        const request = JSON.parse(buffer.slice(0, buffer.indexOf('\n'))) as {
          token?: unknown; threadId?: unknown; method?: unknown;
          params?: { threadId?: unknown; expectedTurnId?: unknown; input?: unknown };
        } | null;
        if (socket.destroyed || request?.token !== token || request.threadId !== id || closed || !current()) return { owned: false };
        if (request.method === 'status') return { owned: true, thread: { id, status: { type: 'active' }, turns: [{ id: turnId, status: 'inProgress' }] } };
        if (request.method !== 'turn/steer') return { error: 'Use the original Manager window for this operation.' };
        const params = request.params;
        if (params?.threadId !== id || params.expectedTurnId !== turnId || !Array.isArray(params.input)) return { owned: false };
        try { return { owned: true, result: await steer(params.input) }; }
        catch (error) { return { error: String(error) + ' The Codex owner outcome is unconfirmed. Check the conversation before retrying.' }; }
      };
      void dispatch().then(respond, () => socket.destroy());
    });
  });
  server.maxConnections = 32;
  const close = () => {
    if (closed) return;
    closed = true;
    if (server.listening) server.close();
    void fs.unlink(record).catch(() => undefined);
  };
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(endpoint, resolve); });
    server.unref();
    server.on('error', close);
    await fs.writeFile(record, JSON.stringify(owner), { mode: 0o600, flag: 'wx' });
    if (!current()) close();
    return close;
  } catch (error) { close(); throw error; }
}
