export const MCP_OWNER: string;
export type McpClientName = 'claude' | 'codex' | 'antigravity';
export type McpSetupResult = { status: 'added' | 'updated' | 'unchanged' | 'preserved' | 'disabled'; message: string };
export function claudeConfigFile(env?: NodeJS.ProcessEnv): string;
export function antigravityConfigFile(): string;
export function setupMcpClient(name: McpClientName, options: {
  executable: string; node: string; script: string; storageRoot: string; configFile?: string;
  run?: (executable: string, node: string, args: string[], label: string) => Promise<string | void>;
}): Promise<McpSetupResult>;
