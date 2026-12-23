import { expect, it } from 'vitest';
import { nativeAntigravityModel, parseAntigravityModels } from '../src/services/antigravityCliRuntime';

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
