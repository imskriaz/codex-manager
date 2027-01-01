import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { DashboardCliSandboxMode, DashboardCliSessionMessage } from '../domain/dashboard/types';
import { redactDebugText } from '../utils/debug';
import { waitWithin } from '../utils/concurrency';
import { clearNativeCodexPrompts, listPendingCodexAppServerPrompts, syncNativeCodexPrompts } from './codexAppServerPrompts';
import { providerConversation } from './sessionProviders';
import { readSessionPlan, sessionPlanMessage } from '../domain/sessionPlan';

export const antigravityObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export const antigravityString = (value: unknown): string => typeof value === 'string' ? value : '';
export function antigravityDetails(value: unknown, max = 12_000): string {
  return redactDebugText(typeof value === 'string' ? value : JSON.stringify(value) ?? '').slice(0, max);
}

type AcpTurn = {
  child: ChildProcessWithoutNullStreams;
  signal: AbortSignal;
  threadId: string;
  nativeId?: string;
  cwd: string;
  model: string;
  mode: DashboardCliSandboxMode;
  text: string;
  ready: (nativeId: string) => void;
  update: (update: Record<string, unknown>) => void;
};

export async function runAntigravityAcpTurn(options: AcpTurn): Promise<Record<string, unknown>> {
  const { child, signal, cwd, threadId } = options;
  const source = {};
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map<number, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();
  const prompts = new Map<string | number, { id: string | number; method: string; params: Record<string, unknown>;
    reply: (value: Record<string, unknown>) => Record<string, unknown>; timer: NodeJS.Timeout }>();
  let sequence = 0;
  let nativeId = options.nativeId;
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
      });
  };
  const cancelPrompt = (id: string | number) => {
    const prompt = prompts.get(id);
    if (prompt) clearTimeout(prompt.timer);
    prompts.delete(id);
    syncPrompts();
  };
  const receiveRequest = async (id: string | number, method: string, params: Record<string, unknown>) => {
    if (!prompting || params['sessionId'] !== nativeId || !['session/request_permission', 'elicitation/create'].includes(method)) {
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
    // Plan mode cannot authorize edit or execution through an approval prompt.
    if (method === 'session/request_permission' && (options.mode === 'read-only' && !['read', 'search'].includes(toolKind) || !allow)) {
      await write({ id, result: cancelled });
      return;
    }
    const locations = Array.isArray(tool['locations']) ? tool['locations'].slice(0, 20).map(value => antigravityObject(value)['path']) : [];
    const detail = [antigravityDetails(tool['title']), antigravityDetails(tool['rawInput'] ?? tool['content']), locations.join('\n')].filter(Boolean).join('\n\n').slice(0, 7500);
    const timer = setTimeout(() => {
      cancelPrompt(id);
      void write({ id, result: cancelled }).catch(() => undefined);
    }, 5 * 60_000);
    const managerMethod = method === 'elicitation/create' ? 'mcpServer/elicitation/request' : 'item/commandExecution/requestApproval';
    prompts.set(id, { id, method: managerMethod, timer,
      params: method === 'elicitation/create' ? {
        threadId, provider: 'antigravity', serverName: 'Antigravity', message: params['message'], mode: params['mode'],
        url: params['url'], requestedSchema: params['requestedSchema']
      } : { threadId, provider: 'antigravity', command: detail || 'Review the requested tool in Antigravity.', cwd, availableDecisions: ['accept', 'decline'] },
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
          options.update(antigravityObject(params['update']));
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
    return await request('session/prompt', { sessionId: nativeId, prompt: [{ type: 'text', text: options.text }] });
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
  const content = antigravityObject(update['content']);
  const command = antigravityString(antigravityObject(update['rawInput'])['command'] ?? antigravityObject(update['rawInput'])['CommandLine']);
  const status = update['status'] === 'failed' ? 'failed' : ['pending', 'in_progress'].includes(String(update['status'])) ? 'inProgress' : 'completed';
  const title = antigravityString(update['title']) || type.replace(/_/g, ' ') || 'Antigravity update';
  const items = Array.isArray(update['content']) ? update['content'].map(antigravityObject) : [];
  const changes = items.filter(item => item['type'] === 'diff' && typeof item['path'] === 'string').slice(0, 50).map(item => ({
    path: antigravityDetails(item['path'], 1000), kind: item['oldText'] == null ? 'add' : 'update',
    ...(typeof item['newText'] === 'string' ? { diff: antigravityDetails(item['newText']) } : {})
  }));
  const output = antigravityDetails(update['rawOutput'] ?? (items.length ? items.map(item => antigravityObject(item['content'])['text'] ?? item) : undefined));
  return { id, turnId, title: title.slice(0, 160), status,
    kind: changes.length || ['edit', 'delete', 'move'].includes(kind) ? 'file-change' : kind === 'execute' || command ? 'command' :
      kind === 'search' || kind === 'fetch' ? 'web-search' : type.includes('subagent') ? 'collaboration' : type.includes('compaction') ? 'compaction' :
      type.includes('plan') ? 'plan' : type === 'agent_thought_chunk' ? 'reasoning' : 'tool-call',
    text: antigravityDetails(content['text'] ?? update['message'] ?? update['title'] ?? title),
    ...(changes.length ? { changes } : {}), ...(command ? { command } : {}),
    ...(update['rawInput'] !== undefined ? { arguments: antigravityDetails(update['rawInput']) } : {}),
    ...(output ? { output } : {}), debug: antigravityDetails(update)
  };
}
