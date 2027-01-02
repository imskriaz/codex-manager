import type { WorkspaceSessionProvider } from './types';
import { isClaudeModel } from './claudeModels';

export const workspaceSessionProviders = ['codex', 'claude', 'antigravity'] as const;
export const workspaceSessionProviderLabels: Record<WorkspaceSessionProvider, string> = {
  codex: 'Codex',
  claude: 'Claude',
  antigravity: 'Antigravity'
};

export const antigravityModelPrefix = 'antigravity/';
// MCP clients sometimes send Antigravity's native slug without the catalogue
// prefix. Gemini slugs are owned by Antigravity in Manager's model catalogue.
const antigravityNativeModelPattern = /^gemini(?:[-/:][a-z0-9][a-z0-9._:/-]*)+$/i;

export function isAntigravityModel(model?: string): boolean {
  return !!model && (model.startsWith(antigravityModelPrefix) || antigravityNativeModelPattern.test(model));
}

export function normalizeWorkspaceModel(model?: string): string | undefined {
  if (!model || model.startsWith(antigravityModelPrefix) || !antigravityNativeModelPattern.test(model)) return model;
  return antigravityModelPrefix + model;
}

export function providerForWorkspaceModel(model?: string): WorkspaceSessionProvider {
  if (isAntigravityModel(model)) return 'antigravity';
  if (isClaudeModel(model)) return 'claude';
  return 'codex';
}

export function isCodexSessionProvider(provider?: WorkspaceSessionProvider): boolean {
  return !provider || provider === 'codex';
}
