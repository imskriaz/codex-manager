/** The CLI names the two independent pools Gemini and Claude/GPT (3p). */
export function antigravityPool(value?: string): 'gemini' | '3p' | undefined {
  if (/gemini/i.test(value ?? '')) return 'gemini';
  if (/claude|gpt|3p/i.test(value ?? '')) return '3p';
  return undefined;
}

export function matchesQuotaScope(limit: { scope?: string }, model?: string): boolean {
  if (!limit.scope) return true;
  const pool = antigravityPool(limit.scope);
  return pool ? pool === antigravityPool(model) : limit.scope === model;
}
