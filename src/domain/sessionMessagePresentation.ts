import type { DashboardCliSessionMessage } from './dashboard/types';
import { presentAgentName } from './sessionSource';

/** Decode multiline string previews only; preserve paths, literals and original clipboard data. */
export function formatActivityArguments(text: string): string {
  const formatted = formatActivityCode(text);
  if (formatted.length > 64_000) return formatted;
  return formatted.replace(/"(?:\\.|[^"\\])*"/g, token => {
    if (/^"(?:[a-z]:[\\/]|\\\\)/i.test(token)) return token;
    try {
      const value: unknown = JSON.parse(token);
      return typeof value === 'string' && /[\r\n]/.test(value) ? `"${value}"` : token;
    } catch { return token; }
  });
}

export function formatActivityCode(text: string): string {
  const content = text.replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/g, '');
  if (!/^\s*[\[{]/.test(content) || content.length > 64_000) return content;
  try { JSON.parse(content); } catch { return content; }
  // Preserve numeric precision and escaped strings; copying still uses the original.
  const tokens = content.match(/"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+/g) ?? [];
  let formatted = '', depth = 0;
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    if (token === '{' || token === '[') {
      formatted += token;
      if (tokens[index + 1] === (token === '{' ? '}' : ']')) formatted += tokens[++index];
      else { if (++depth > 32) return content; formatted += '\n' + '  '.repeat(depth); }
    } else if (token === '}' || token === ']') formatted += '\n' + '  '.repeat(--depth) + token;
    else if (token === ',') formatted += ',\n' + '  '.repeat(depth);
    else formatted += token === ':' ? ': ' : token;
    if (formatted.length > 64_000) return content;
  }
  return formatted;
}

const agentTool = /(?:spawn_agent|send_message|send_input|wait_agent|close_agent|resume_agent|followup_task|interrupt_agent|list_agents)/i;

export function isAgentActivity(message: DashboardCliSessionMessage): boolean {
  return message.kind === 'collaboration' || (message.kind === 'tool-call' &&
    agentTool.test([message.title, message.subtitle].join(' ')));
}

/** Only protocol recipient fields become links; arbitrary IDs in prose stay text. */
export function messageAgentIds(message: DashboardCliSessionMessage): string[] {
  if (!isAgentActivity(message) && !(message.kind === 'tool-call' && agentTool.test(message.debug ?? ''))) return [];
  const ids = new Set<string>();
  const add = (value: unknown) => { if (typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value) && ids.size < 32) ids.add(value); };
  const read = (value: unknown, depth = 0): void => {
    if (depth > 6 || !value || typeof value !== 'object') return;
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
      if (['agent_id', 'agentId', 'agentThreadId', 'agent_thread_id', 'receiverThreadId', 'receiver_thread_id', 'target'].includes(key)) add(item);
      if (['receiverThreadIds', 'receiver_thread_ids', 'ids'].includes(key) && Array.isArray(item)) item.slice(0, 32).forEach(add);
      if (key === 'agentsStates' || key === 'status') { if (item && typeof item === 'object') Object.keys(item).slice(0, 32).forEach(add); }
      if (typeof item === 'string' && ['text', 'output', 'result', 'input', 'arguments'].includes(key) && item.length <= 64_000) { try { read(JSON.parse(item), depth + 1); } catch { /* Prose is not a protocol payload. */ } }
      else read(item, depth + 1);
    }
  };
  for (const raw of [message.debug, message.arguments, message.result]) if (raw && raw.length <= 64_000) {
    try {
      const value: unknown = JSON.parse(raw); read(value);
      if (raw === message.arguments && /(?:send_input|close_agent|resume_agent)/i.test([message.title, message.subtitle].join(' ')) && value && typeof value === 'object' && 'id' in value) add(value.id);
    } catch { /* Partial output remains readable. */ }
  }
  return [...ids];
}

export function agentActivityLabel(message: DashboardCliSessionMessage, names: Record<string, string>): string | undefined {
  if (!isAgentActivity(message)) return;
  const ids = messageAgentIds(message);
  if (ids.length > 1) return;
  let name = ids.length === 1 ? names[ids[0]!] : undefined;
  if (!name) {
    const readName = (value: unknown, keys: RegExp, depth = 0): string | undefined => {
      if (depth > 5 || !value || typeof value !== 'object') return undefined;
      const entries = Object.entries(value as Record<string, unknown>);
      for (const [key, item] of entries) {
        if (keys.test(key) && typeof item === 'string' && item.trim()) return item.trim();
      }
      for (const [, item] of entries) {
        const nested = readName(item, keys, depth + 1);
        if (nested) return nested;
      }
      return undefined;
    };
    const payloads: unknown[] = [];
    for (const raw of [message.debug, message.arguments, message.result]) {
      if (!raw || raw.length > 64_000) continue;
      try { payloads.push(JSON.parse(raw)); } catch { /* Partial payloads keep their activity label. */ }
    }
    for (const keys of [/^agent_?nickname$/i, /^agent_?name$/i, /^(?:agent_?path|agent_?role|name|task_name)$/i]) {
      name = payloads.map(payload => readName(payload, keys)).find(Boolean);
      if (name) break;
    }
  }
  if (!name && ids.length === 0) return;
  name = name ? presentAgentName(name) : 'agent';
  if (/send[_-]?(?:input|message)/i.test([message.subtitle, message.title].join(' '))) {
    if (message.status === 'failed') return `Message to ${name} failed`;
    if (message.status === 'inProgress') return `Sending message to ${name}`;
    if (message.status === 'completed') return `Sent message to ${name}`;
    return;
  }
  if (/\b(?:finished|completed)\b/i.test(message.title ?? '') && message.status === 'completed') return `Completed ${name}`;
  if (/wait[_-]?agent/i.test([message.subtitle, message.title].join(' ')) && message.status === 'completed' && message.result && message.result.length <= 64_000) {
    try {
      const result = JSON.parse(message.result) as { status?: Record<string, unknown>; agentsStates?: Record<string, unknown> };
      const state = (result.status ?? result.agentsStates)?.[ids[0]!];
      if (state === 'completed' || state && typeof state === 'object' && ('completed' in state || 'status' in state && state.status === 'completed')) return `Completed ${name}`;
    } catch { /* A completed wait is not proof that the agent finished. */ }
  }
  if (message.kind === 'collaboration' && name !== 'agent') return `${name} · ${message.status === 'inProgress' ? 'Working' : message.status === 'failed' ? 'Failed' : /started working/i.test(message.title ?? '') ? 'Started working' : 'Agent activity'}`;
  return undefined;
}
