import type { WorkspaceSessionProvider } from './types';
import { isClaudeModel } from './claudeModels';

export const workspaceSessionProviders = ['codex', 'claude', 'antigravity'] as const;
export const workspaceSessionProviderLabels: Record<WorkspaceSessionProvider, string> = {
  codex: 'Codex',
  claude: 'Claude',
  antigravity: 'Antigravity'
};

export const antigravityModelPrefix = 'antigravity/';

export function providerForWorkspaceModel(model?: string): WorkspaceSessionProvider {
  if (model?.startsWith(antigravityModelPrefix)) return 'antigravity';
  if (isClaudeModel(model)) return 'claude';
  return 'codex';
}

export function isCodexSessionProvider(provider?: WorkspaceSessionProvider): boolean {
  return !provider || provider === 'codex';
}
