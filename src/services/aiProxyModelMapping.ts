import type * as vscode from 'vscode';
import { CLAUDE_PROXY_MODELS, type ClaudeProxyMapping } from '../domain/dashboard/apiProxy';
import { runCrossWindowExclusive } from '../utils/crossWindowOperations';

const KEY = 'aiProxy.claudeModelMapping';
const roles = Object.keys(CLAUDE_PROXY_MODELS) as Array<keyof ClaudeProxyMapping>;

function validate(value: unknown): ClaudeProxyMapping {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Choose a Codex model for each Claude model.');
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some(key => !roles.includes(key as keyof ClaudeProxyMapping) && key !== 'adaptiveEffort') || roles.some(role => typeof record[role] !== 'string' || !/^[a-z0-9][a-z0-9._:/-]{0,127}$/i.test(record[role] as string))) {
    throw new Error('Choose a Codex model for each Claude model.');
  }
  return Object.fromEntries(roles.map(role => [role, record[role]])) as ClaudeProxyMapping;
}

export function readClaudeProxyMapping(context: vscode.ExtensionContext): ClaudeProxyMapping | undefined {
  const saved = context.globalState?.get<unknown>(KEY);
  return saved === undefined ? undefined : validate(saved);
}

export function readClaudeAdaptiveEffort(context: vscode.ExtensionContext): string {
  const value = context.globalState?.get<{ adaptiveEffort?: unknown }>(KEY)?.adaptiveEffort;
  return typeof value === 'string' && ['low', 'medium', 'high', 'xhigh', 'max'].includes(value) ? value : 'high';
}

export async function saveClaudeProxyMapping(context: vscode.ExtensionContext, value: unknown, expected: unknown, _available: string[], adaptiveEffort?: string, expectedAdaptiveEffort?: string): Promise<ClaudeProxyMapping> {
  const next = validate(value);
  if (adaptiveEffort !== undefined && !['low', 'medium', 'high', 'xhigh', 'max'].includes(adaptiveEffort)) throw new Error('Choose a valid adaptive thinking effort.');
  return runCrossWindowExclusive('state:claude-proxy-model-mapping', 'Claude model mapping', async () => {
    const current = readClaudeProxyMapping(context);
    const previous = expected === undefined ? undefined : validate(expected);
    if (roles.some(role => current?.[role] !== previous?.[role])) throw new Error('Claude model mapping changed in another window. Refresh before saving.');
    if (adaptiveEffort !== undefined && expectedAdaptiveEffort !== readClaudeAdaptiveEffort(context)) throw new Error('Adaptive effort changed in another window. Refresh before saving.');
    await context.globalState.update(KEY, { ...next, adaptiveEffort: adaptiveEffort ?? readClaudeAdaptiveEffort(context) });
    return next;
  }, { waitMs: 500 });
}
