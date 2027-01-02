import { describe, expect, it } from 'vitest';
import { isAntigravityModel, normalizeWorkspaceModel, providerForWorkspaceModel } from '../src/domain/dashboard/workspaceSessionProviders';

describe('workspace model provider routing', () => {
  it.each(['gemini-helium', 'gemini-helium-high', 'gemini-4-neon', 'gemini-pro-orchestrator-neon'])('recognizes an unqualified Antigravity slug %s', model => {
    expect(isAntigravityModel(model)).toBe(true);
    expect(providerForWorkspaceModel(model)).toBe('antigravity');
    expect(normalizeWorkspaceModel(model)).toBe(`antigravity/${model}`);
  });

  it('keeps explicit provider prefixes and ordinary Codex or Claude IDs unchanged', () => {
    expect(normalizeWorkspaceModel('antigravity/gemini-helium')).toBe('antigravity/gemini-helium');
    expect(providerForWorkspaceModel('claude-code/sonnet')).toBe('claude');
    expect(normalizeWorkspaceModel('gpt-6.3-astra')).toBe('gpt-6.3-astra');
    expect(providerForWorkspaceModel('gpt-6.3-astra')).toBe('codex');
  });
});
