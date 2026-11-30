// Public gateway aliases; the upstream model is always the selected Codex target.
export const CLAUDE_PROXY_MODELS = {
  opus: 'claude-opus',
  sonnet: 'claude-sonnet',
  haiku: 'claude-haiku',
  fable: 'claude-fable'
} as const;
export const CLAUDE_PROXY_MODEL_OVERRIDES = {
  'claude-opus-5-5': CLAUDE_PROXY_MODELS.opus,
  'claude-sonnet-5-5': CLAUDE_PROXY_MODELS.sonnet,
  'claude-haiku-5-5': CLAUDE_PROXY_MODELS.haiku,
  'claude-fable-5-2': CLAUDE_PROXY_MODELS.fable
};
export type ClaudeProxyMapping = Record<keyof typeof CLAUDE_PROXY_MODELS, string>;
export type ClaudeProxyContextWindows = Partial<Record<keyof ClaudeProxyMapping, number>>;
export type SaveClaudeProxyMapping = (mapping?: ClaudeProxyMapping, adaptiveEffort?: string, contextWindows?: ClaudeProxyContextWindows) => void;
export const DEFAULT_CLAUDE_PROXY_CONTEXT_WINDOW = 200_000;
export const MIN_CLAUDE_PROXY_CONTEXT_WINDOW = 100_000;
export const MAX_CLAUDE_PROXY_CONTEXT_WINDOW = 1_000_000;

export function validateClaudeProxyContextWindows(value: unknown): ClaudeProxyContextWindows {
  const error = 'Enter a whole-number context window from 100,000 to 1,000,000 tokens for each Claude model.';
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(error);
  const windows: ClaudeProxyContextWindows = {};
  for (const [role, tokens] of Object.entries(value)) {
    if (!Object.hasOwn(CLAUDE_PROXY_MODELS, role) || typeof tokens !== 'number' || !Number.isSafeInteger(tokens) ||
      tokens < MIN_CLAUDE_PROXY_CONTEXT_WINDOW || tokens > MAX_CLAUDE_PROXY_CONTEXT_WINDOW) throw new Error(error);
    if (tokens !== DEFAULT_CLAUDE_PROXY_CONTEXT_WINDOW) windows[role as keyof ClaudeProxyMapping] = tokens;
  }
  return windows;
}

export function claudeProxyContextConfig(windows?: ClaudeProxyContextWindows) {
  const modelSettings: Record<string, { autoCompactWindow: number }> = {};
  for (const [model, alias] of Object.entries(CLAUDE_PROXY_MODEL_OVERRIDES)) {
    const role = alias.slice('claude-'.length) as keyof ClaudeProxyMapping;
    const tokens = windows?.[role] ?? DEFAULT_CLAUDE_PROXY_CONTEXT_WINDOW;
    modelSettings[model] = modelSettings[alias] = { autoCompactWindow: tokens };
  }
  return { autoCompactWindow: DEFAULT_CLAUDE_PROXY_CONTEXT_WINDOW, modelSettings };
}

export function claudeProxyModelName(role: keyof ClaudeProxyMapping, target: { id: string; name: string }): string {
  const name = target.name === target.id && /^gpt[-_]/i.test(target.id)
    ? target.id.replace(/^gpt[-_]/i, 'GPT ').replace(/[-_]/g, ' ') : target.name;
  return `${CLAUDE_PROXY_MODELS[role]} (${name})`;
}

export interface ApiProxyRequestLog {
  actor?: { id: string; name: string; email?: string };
  id: string;
  startedAt: number;
  method: string;
  path: string;
  model?: string;
  upstreamModel?: string;
  reasoningEffort?: string;
  apiKeyId?: string;
  apiKeyName?: string;
  accountId?: string;
  accountEmail?: string;
  status: 'running' | 'completed' | 'incomplete' | 'failed' | 'cancelled';
  httpStatus?: number;
  durationMs?: number;
  firstOutputMs?: number;
  inputTokens?: number;
  estimatedInputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  error?: string;
  errorDetail?: string;
  errorStatus?: number;
}

export interface ApiProxySnapshot {
  capturedAt: number;
  requests: ApiProxyRequestLog[];
  usageByKey?: Record<string, ApiKeyUsage>;
  models?: Array<{ id: string; name: string }>;
  modelDiscoveryWarning?: string;
  claudeMapping?: ClaudeProxyMapping;
  claudeContextWindows?: ClaudeProxyContextWindows;
  adaptiveEffort?: string;
}

export type ApiKeyUsage = { requests: number; input?: number; output?: number; cached?: number; errors: number; lastUsed?: number };

export function addApiKeyUsage(usage: ApiKeyUsage | undefined, request: ApiProxyRequestLog): ApiKeyUsage {
  const sum = (total: number | undefined, value: number | undefined) => value === undefined ? total : (total ?? 0) + value;
  return {
    requests: (usage?.requests ?? 0) + 1,
    input: sum(usage?.input, request.inputTokens),
    output: sum(usage?.output, request.outputTokens),
    cached: sum(usage?.cached, request.cachedInputTokens),
    errors: (usage?.errors ?? 0) + Number(request.status === 'failed' || request.status === 'incomplete'),
    lastUsed: Math.max(usage?.lastUsed ?? 0, request.startedAt)
  };
}

export function apiKeyUsage(snapshot: ApiProxySnapshot | undefined, id: string): ApiKeyUsage | undefined {
  if (!snapshot) return undefined;
  const usage = snapshot.usageByKey
    ? Object.hasOwn(snapshot.usageByKey, id) ? snapshot.usageByKey[id] : undefined
    : snapshot.requests.reduce<ApiKeyUsage | undefined>((total, request) => request.apiKeyId === id ? addApiKeyUsage(total, request) : total, undefined);
  return usage ?? { requests: 0, input: 0, output: 0, cached: 0, errors: 0 };
}
