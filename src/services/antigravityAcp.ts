import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { DashboardCliSandboxMode, DashboardCliSessionMessage } from '../domain/dashboard/types';
import { redactDebugText } from '../utils/debug';
import { waitWithin } from '../utils/concurrency';
import { clearNativeCodexPrompts, listPendingCodexAppServerPrompts, syncNativeCodexPrompts } from './codexAppServerPrompts';
import { providerConversation } from './sessionProviders';
import { readSessionPlan, sessionPlanMessage } from '../domain/sessionPlan';
import type { ChatAttachment } from '../domain/chatAttachments';

export const antigravityObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const antigravityString = (value: unknown): string => typeof value === 'string' ? value : '';
export function antigravityDetails(value: unknown, max = 12_000): string {
  return redactDebugText(typeof value === 'string' ? value : JSON.stringify(value) ?? '').slice(0, max);
}

type AcpConnection = {
  child: ChildProcessWithoutNullStreams;
  signal: AbortSignal;
  cwd: string;
};
type AcpTurn = AcpConnection & {
  threadId: string;
  nativeId?: string;
  model: string;
  mode: DashboardCliSandboxMode;
  autoApprove: () => boolean;
  text: string;
  images?: ChatAttachment[];
  ready: (nativeId: string) => void;
  update: (update: Record<string, unknown>) => void;
};

export async function runAntigravityAcpTurn(options: AcpTurn | (AcpConnection & { fork: string })): Promise<Record<string, unknown>> {
  const { child, signal, cwd } = options;
  const turn = 'fork' in options ? undefined : options;
  const threadId = turn?.threadId ?? '';
  const source = {};
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();
  const prompts = new Map<string | number, { id: string | number; method: string; params: Record<string, unknown>;
    reply: (value: Record<string, unknown>) => Record<string, unknown>; timer: NodeJS.Timeout }>();
  let sequence = 0;
  let nativeId = turn?.nativeId;
  let prompting = false;
  const write = (body: object) => new Promise<void>((resolve, reject) => {
    if (signal.aborted || child.stdin.destroyed || child.stdin.writableEnded) {
      reject(new Error('The Antigravity connection closed before the response could be sent.'));
      return;
    }
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...body }) + '\n', error => {
      if (error) reject(error); else resolve();
    });
  });
  const request = (method: string, params: object) => {
    const id = ++sequence;
    const response = new Promise<Record<string, unknown>>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      void write({ id, method, params }).catch(reject);
    }).finally(() => pending.delete(id));
    return waitWithin(response, method === 'session/prompt' ? 30 * 60_000 : 50_000, 'Antigravity did not answer ' + method + '.', signal);
  };
  const syncPrompts = () => {
    syncNativeCodexPrompts(source, threadId, [...prompts.values()].map(({ id, method, params }) => ({ id, method, params })),
      async (request, response) => {
        const prompt = prompts.get(request.id);
        if (!prompt) throw new Error('Antigravity no longer has this request open.');
        await write({ id: request.id, result: prompt.reply(antigravityObject(response)) });
        clearTimeout(prompt.timer);
        prompts.delete(request.id);
      }, turn?.mode === 'read-only' ? () => false : turn?.autoApprove);
  };
  const cancelPrompt = (id: string | number) => {
    const prompt = prompts.get(id);
    if (prompt) clearTimeout(prompt.timer);
    prompts.delete(id);
    syncPrompts();
  };
  const receiveRequest = async (id: string | number, method: string, params: Record<string, unknown>) => {
    if (!turn || !prompting || params['sessionId'] !== nativeId || !['session/request_permission', 'elicitation/create'].includes(method)) {
      await write({ id, error: { code: -32601, message: 'This Antigravity client request is unavailable.' } });
      return;
    }
    if (prompts.has(id)) return;
    const tool = antigravityObject(params['toolCall']);
    const toolKind = antigravityString(tool['kind']);
    const choices = Array.isArray(params['options']) ? params['options'].map(antigravityObject) : [];
    const allow = choices.find(choice => choice['kind'] === 'allow_once' && typeof choice['optionId'] === 'string');
    const reject = choices.find(choice => choice['kind'] === 'reject_once' && typeof choice['optionId'] === 'string');
    const cancelled = method === 'elicitation/create' ? { action: 'cancel' } : { outcome: { outcome: 'cancelled' } };
    // Never silently elevate a read-only command through the shared auto-approval path.
    if (method === 'session/request_permission' && (!allow || turn.mode === 'read-only' && ['edit', 'delete', 'move'].includes(toolKind))) {
      await write({ id, result: cancelled });
      return;
    }
    if (method === 'session/request_permission' && allow && turn.autoApprove() && !(turn.mode === 'read-only' && !['read', 'search'].includes(toolKind))) {
      await write({ id, result: { outcome: { outcome: 'selected', optionId: allow['optionId'] } } });
      return;
    }
    const input = antigravityObject(tool['rawInput'] ?? tool['args']);
    const locations = antigravityToolPaths(tool, input);
    const fileChange = ['edit', 'delete', 'move'].includes(toolKind);
    const command = antigravityString(input['command'] ?? input['CommandLine']);
    const title = antigravityDetails(tool['title'], 500);
    const edits = Array.isArray(input['Edits']) ? input['Edits'].map(antigravityObject) : [input];
    const patch = fileChange ? edits.slice(0, 20).map(edit => editPreview(edit['Target'], edit['Replacement'])).filter(Boolean).join('\n\n').slice(0, 6000) : undefined;
    const timer = setTimeout(() => {
      cancelPrompt(id);
      void write({ id, result: cancelled }).catch(() => undefined);
    }, 5 * 60_000);
    const managerMethod = method === 'elicitation/create' ? 'mcpServer/elicitation/request' :
      fileChange ? 'item/fileChange/requestApproval' : 'item/commandExecution/requestApproval';
    prompts.set(id, { id, method: managerMethod, timer,
      params: method === 'elicitation/create' ? {
        threadId, provider: 'antigravity', serverName: 'Antigravity', message: params['message'], mode: params['mode'],
        url: params['url'], requestedSchema: params['requestedSchema']
      } : fileChange ? { threadId, provider: 'antigravity', reason: patch || title, fileChanges: Object.fromEntries(locations.map(path => [path, true])) }
        : { threadId, provider: 'antigravity', command: command || title || 'Review the requested Antigravity tool.', cwd, availableDecisions: ['accept', 'decline'] },
      reply: value => {
        if (method === 'elicitation/create') return value;
        const choice = value['decision'] === 'accept' ? allow : reject;
        return choice ? { outcome: { outcome: 'selected', optionId: choice['optionId'] } } : cancelled;
      }
    });
    const existing = new Set(listPendingCodexAppServerPrompts().map(prompt => prompt.id));
    syncPrompts();
    const visibleId = providerConversation(threadId)?.id ?? threadId;
    if (!listPendingCodexAppServerPrompts().some(prompt => prompt.threadId === visibleId && !existing.has(prompt.id))) {
      cancelPrompt(id);
      await write({ id, result: cancelled });
    }
  };
  const closed = () => {
    for (const entry of pending.values()) entry.reject(new Error('Antigravity ACP disconnected before completing the request.'));
    pending.clear();
  };
  lines.on('close', closed);
  lines.on('line', line => {
    if (!line.trim()) return;
    try {
      if (line.length > 2_000_000) throw new Error('Antigravity returned an oversized ACP message.');
      const frame = antigravityObject(JSON.parse(line));
      const id = frame['id'];
      const method = frame['method'];
      const params = antigravityObject(frame['params']);
      if (typeof method === 'string') {
        if (typeof id === 'string' || typeof id === 'number') {
          void receiveRequest(id, method, params).catch(() => undefined);
        } else if (method === '$/cancel_request') {
          const cancelledId = params['requestId'];
          if (typeof cancelledId === 'number' || typeof cancelledId === 'string') cancelPrompt(cancelledId);
        } else if (prompting && method === 'session/update' && params['sessionId'] === nativeId) {
          turn?.update(antigravityObject(params['update']));
        }
      } else if (typeof id === 'number') {
        const entry = pending.get(id);
        if (frame['error']) entry?.reject(new Error(antigravityDetails(antigravityObject(frame['error'])['message'] ?? frame['error'], 2000)));
        else entry?.resolve(antigravityObject(frame['result']));
      }
    } catch (error) {
      for (const entry of pending.values()) entry.reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
  try {
    const initialized = await request('initialize', {
      protocolVersion: 1, clientInfo: { name: 'codex-manager', version: '1' },
      clientCapabilities: { elicitation: { form: {}, url: {} }, plan: {} }
    });
    if (initialized['protocolVersion'] !== 1) throw new Error('This Antigravity version does not support ACP version 1.');
    const setupParams = { cwd, mcpServers: [] };
    const capabilities = antigravityObject(initialized['agentCapabilities']);
    if ('fork' in options) {
      if (!('fork' in antigravityObject(capabilities['sessionCapabilities'] ?? capabilities['session_capabilities']))) {
        throw new Error('Update the Antigravity CLI to a version that supports session forking.');
      }
      return await request('session/fork', { ...setupParams, sessionId: options.fork });
    }
    if (options.images?.length && antigravityObject(capabilities['promptCapabilities'])['image'] !== true) {
      throw new Error('This Antigravity CLI version does not accept images. Update the CLI or remove the images.');
    }
    const setup = nativeId
      ? await request('session/resume', { ...setupParams, sessionId: nativeId })
      : await request('session/new', setupParams);
    nativeId ??= antigravityString(setup['sessionId']);
    if (!nativeId) throw new Error('Antigravity did not return a conversation ID.');
    await request('session/set_mode', { sessionId: nativeId, modeId: options.mode === 'read-only' ? 'plan' : 'default' });
    const configs = Array.isArray(setup['configOptions']) ? setup['configOptions'].map(antigravityObject) : [];
    if (configs.some(config => config['id'] === 'model')) {
      await request('session/set_config_option', { sessionId: nativeId, configId: 'model', value: options.model });
    } else {
      await request('session/set_model', { sessionId: nativeId, modelId: options.model });
    }
    options.ready(nativeId);
    prompting = true;
    const images = (options.images ?? []).map(file => {
      const comma = file.data.indexOf(',');
      const data = comma > 0 ? file.data.slice(comma + 1).trim() : '';
      if (!data || !/^data:[^,]+;base64,/.test(file.data)) throw new Error(`${file.name || 'Attachment'} contains empty or malformed image data. Remove it and attach the file again.`);
      return { type: 'image', mimeType: file.mimeType, data };
    });
    return await request('session/prompt', { sessionId: nativeId, prompt: [{ type: 'text', text: options.text }, ...images] });
  } finally {
    for (const prompt of prompts.values()) clearTimeout(prompt.timer);
    clearNativeCodexPrompts(source);
    lines.close();
    child.stdin.end();
  }
}

export function antigravityAcpActivity(id: string, turnId: string, update: Record<string, unknown>): DashboardCliSessionMessage {
  const type = antigravityString(update['sessionUpdate']);
  if ((type === 'plan' || type === 'plan_update') && Array.isArray(update['entries'])) {
    const plan = readSessionPlan({ steps: update['entries'].slice(0, 100).map(entry => {
      const row = antigravityObject(entry);
      return { step: antigravityDetails(row['content'], 1000), status: row['status'] };
    }) });
    if (plan) return { ...sessionPlanMessage(id, plan), turnId };
  }
  const kind = antigravityString(update['kind']);
  const name = antigravityString(update['name']);
  const input = antigravityObject(update['rawInput'] ?? update['args']);
  const content = antigravityObject(update['content']);
  const command = antigravityString(input['command'] ?? input['CommandLine']);
  const status = update['status'] === 'failed' ? 'failed' : ['pending', 'in_progress'].includes(String(update['status'])) ? 'inProgress' : 'completed';
  const title = antigravityString(update['title']) || type.replace(/_/g, ' ') || 'Antigravity update';
  const items = Array.isArray(update['content']) ? update['content'].map(antigravityObject) : [];
  const changes = items.filter(item => item['type'] === 'diff' && typeof item['path'] === 'string').slice(0, 50).map(item => ({
    path: antigravityFilePath(item['path']), kind: item['oldText'] == null ? 'add' : item['newText'] == null ? 'delete' : 'update',
    diff: editPreview(item['oldText'], item['newText'])
  }));
  const fileChange = ['edit', 'delete', 'move'].includes(kind);
  const paths = antigravityToolPaths(update, input);
  const edits = Array.isArray(input['Edits']) ? input['Edits'].map(antigravityObject) : [input];
  const diff = edits.slice(0, 20).map(edit => editPreview(edit['Target'], edit['Replacement'])).filter(Boolean).join('\n').slice(0, 12_000);
  if (fileChange && !changes.length) for (const path of paths) changes.push({ path, kind: kind === 'delete' ? 'delete' : 'update', diff: paths.length === 1 ? diff : '' });
  const output = antigravityDetails(antigravityString(update['rawOutput']) || items.map(item => antigravityString(antigravityObject(item['content'])['text'])).filter(Boolean).join('\n'));
  const activityTitle = kind === 'read' && paths[0] ? 'Read ' + paths[0].split(/[\\/]/).at(-1) : title;
  return { id, turnId, title: title.slice(0, 160), status,
    kind: changes.length ? 'file-change' : kind === 'execute' || command ? 'command' :
      /subagent/.test(type + ' ' + name) ? 'collaboration' : /compaction|compact_context/.test(type + ' ' + name) ? 'compaction' :
      kind === 'fetch' || kind === 'search' && /web|url/.test(name) ? 'web-search' :
      type.includes('plan') ? 'plan' : type === 'agent_thought_chunk' ? 'reasoning' : 'tool-call',
    text: antigravityDetails(content['text'] ?? update['message'] ?? activityTitle),
    ...(changes.length ? { changes } : {}), ...(command ? { command } : {}),
    ...(output ? { output } : {}), debug: antigravityDetails(update)
  };
}

function editPreview(before: unknown, after: unknown): string {
  const lines = (value: unknown, sign: string) => typeof value === 'string' && value.length
    ? value.slice(0, 6000).split('\n').map(line => sign + line).join('\n') : '';
  return [lines(before, '-'), lines(after, '+')].filter(Boolean).join('\n');
}

function antigravityFilePath(value: unknown): string {
  const raw = antigravityString(value);
  try { if (raw.startsWith('file:')) return fileURLToPath(raw).slice(0, 1000); } catch { return ''; }
  return raw.replace(/^\/(?=[a-z]:[/\\])/i, '').slice(0, 1000);
}

function antigravityToolPaths(tool: Record<string, unknown>, input: Record<string, unknown>): string[] {
  const locations = Array.isArray(tool['locations']) ? tool['locations'].slice(0, 20).map(value => antigravityObject(value)['path']) : [];
  return [...new Set([...locations, input['Path'] ?? input['path'] ?? input['TargetFile']].map(antigravityFilePath).filter(Boolean))];
}

export function antigravityUsage(update: Record<string, unknown>) {
  const native = antigravityObject(antigravityObject(update['_meta'])['antigravity']);
  const usage = antigravityObject(native['turnUsage'] ?? update['usage']);
  const counter = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
  const input = counter(usage['inputTokens'] ?? usage['input_tokens']);
  const cachedInput = counter(usage['cachedReadTokens'] ?? usage['cache_read_tokens']);
  return {
    input: input === undefined ? undefined : input + (cachedInput ?? 0),
    cachedInput, output: counter(usage['outputTokens'] ?? usage['output_tokens']),
    reasoningOutput: counter(usage['thoughtTokens'] ?? usage['thinking_tokens']),
    total: counter(usage['totalTokens'] ?? usage['total_tokens']),
    contextTokens: counter(update['used']), contextWindow: counter(update['size'])
  };
}
