import { expect, it, vi } from 'vitest';
import { nativeAntigravityModel, parseAntigravityModels, resolveAntigravityTurnModel } from '../src/services/antigravityCliRuntime';

vi.mock('../src/infrastructure/config/extensionSettings', () => ({ isRuntimeModuleEnabled: () => true }));
vi.mock('node:child_process', () => ({
  execFile: (_file: string, _args: string[], _options: object, callback: (error: null, result: { stdout: string }) => void) => {
    callback(null, { stdout: [
      'gemini-pro-orchestrator-neon\tOrchestrator (Neon)',
      'gemini-4-hydrogen-medium\tGemini Hydrogen (Medium)',
      'gemini-4-hydrogen-high\tGemini Hydrogen (High)'
    ].join('\n') });
  }
}));

it('discovers the tab-separated models returned by agy on Windows', () => {
  const result = parseAntigravityModels([
    'Fetching available models...',
    'gemini-helium-high\tGemini Helium (High)',
    'gemini-4-hydrogen-medium\tGemini Hydrogen (Medium)'
  ].join('\r\n'));
  expect(result.map(option => [nativeAntigravityModel(option.id), option.label, option.provider])).toEqual([
    ['gemini-helium-high', 'Gemini Helium (High)', 'antigravity'],
    ['gemini-4-hydrogen-medium', 'Gemini Hydrogen (Medium)', 'antigravity']
  ]);
});

it('uses only advertised Antigravity effort variants when starting a turn', async () => {
  vi.stubEnv('ANTIGRAVITY_CLI_PATH', process.execPath);
  try {
    await expect(resolveAntigravityTurnModel('antigravity/gemini-4-hydrogen')).resolves.toBe('gemini-4-hydrogen-medium');
    await expect(resolveAntigravityTurnModel('antigravity/gemini-pro-orchestrator-neon', 'high')).resolves.toBe('gemini-pro-orchestrator-neon');
    await expect(resolveAntigravityTurnModel('antigravity/gemini-4-hydrogen', 'high')).resolves.toBe('gemini-4-hydrogen-high');
    await expect(resolveAntigravityTurnModel('antigravity/gemini-4-hydrogen', 'max')).resolves.toBe('gemini-4-hydrogen-medium');
    await expect(resolveAntigravityTurnModel('antigravity/gemini-4-hydrogen-high', 'medium')).resolves.toBe('gemini-4-hydrogen-high');
  } finally {
    vi.unstubAllEnvs();
  }
});
