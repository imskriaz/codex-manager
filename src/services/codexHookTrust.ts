import type { CodexAppServerRpc } from './codexAppServerRpc';
import { clearNativeCodexPrompts, listPendingCodexAppServerPrompts, syncNativeCodexPrompts } from './codexAppServerPrompts';

type Hook = {
  key: string; currentHash: string; trustStatus: string; enabled: boolean;
  eventName: string; sourcePath: string; handlerType: string;
  command?: string; server?: string; tool?: string;
};
const HOOK_LIST_TIMEOUT_MS = 10_000;

export async function reviewCodexHookTrust(rpc: CodexAppServerRpc, threadId: string, signal?: AbortSignal, autoApprove?: () => boolean, cwd?: string): Promise<void> {
  // The official owner reviews its own hooks; only private writers need this bridge.
  if (!rpc.ownsPrivateProcess) return;
  signal?.throwIfAborted();
  type HookList = { data?: Array<{ hooks?: Hook[]; errors?: unknown[] }> };
  const readHooks = async (): Promise<Hook[]> => {
    const result = await rpc.request<HookList>('hooks/list', cwd ? { cwds: [cwd] } : { threadId }, HOOK_LIST_TIMEOUT_MS);
    if (!Array.isArray(result?.data) || result.data.some(entry => !Array.isArray(entry.hooks) || entry.errors?.length))
      throw new Error('Codex could not list hooks safely. Review hook configuration before retrying.');
    return result.data.flatMap(entry => entry.hooks!);
  };
  let hooks: Hook[];
  try { hooks = await readHooks(); }
  catch (error) {
    if (/method not found|unknown (?:request|method)|unsupported method/i.test(String(error))) return;
    throw error;
  }
  const byKey = new Map<string, Hook>();
  for (const hook of hooks.filter(item => item.enabled && ['untrusted', 'modified'].includes(item.trustStatus))) {
    if ([hook.key, hook.currentHash, hook.sourcePath].some(value => typeof value !== 'string' || !value))
      throw new Error('Hook trust details are incomplete. Review hooks in Codex before continuing.');
    const previous = byKey.get(hook.key);
    if (previous && (previous.currentHash !== hook.currentHash || previous.sourcePath !== hook.sourcePath))
      throw new Error('Codex returned conflicting hook identities. Review hook configuration before retrying.');
    byKey.set(hook.key, hook);
  }
  const pending = [...byKey.values()];
  const sameHook = (expected: Hook, actual: Hook) => actual.key === expected.key && actual.enabled &&
    actual.currentHash === expected.currentHash && actual.sourcePath === expected.sourcePath;
  const saveTrust = async (selected: Hook[], canSave: () => boolean): Promise<boolean> => {
    signal?.throwIfAborted();
    const latest = await readHooks();
    if (!selected.every(hook => latest.some(current => sameHook(hook, current))))
      throw new Error('The hook changed during review. Refresh before approving it.');
    signal?.throwIfAborted();
    if (!canSave()) return false;
    await rpc.request('config/batchWrite', {
      edits: selected.map(hook => ({ keyPath: `hooks.state.${JSON.stringify(hook.key)}.trusted_hash`, value: hook.currentHash, mergeStrategy: 'upsert' })),
      reloadUserConfig: true
    }, 10_000);
    const confirmed = await readHooks();
    if (!selected.every(hook => confirmed.some(current => sameHook(hook, current) && current.trustStatus === 'trusted')))
      throw new Error('Hook trust was saved but activation could not be confirmed. Refresh before continuing.');
    return true;
  };
  if (pending.length && autoApprove?.() && await saveTrust(pending, autoApprove)) return;
  for (const hook of pending) {
    if (JSON.stringify(hook).length > 6_000) throw new Error('Hook details are too large to review safely. Review hooks in Codex before continuing.');
    signal?.throwIfAborted();
    const source = {};
    let finish!: () => void;
    let fail!: (error: unknown) => void;
    let settled = false;
    const answered = new Promise<void>((resolve, reject) => {
      finish = () => { settled = true; resolve(); };
      fail = error => { settled = true; reject(error instanceof Error ? error : new Error(String(error))); };
    });
    const abort = () => fail(signal?.reason ?? new Error('Hook review cancelled.'));
    const timer = setTimeout(() => fail(new Error('Hook approval is still pending. Review the hook before retrying.')), 5 * 60_000);
    const disconnect = rpc.onDisconnect?.(fail);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const existing = new Set(listPendingCodexAppServerPrompts().map(item => item.id));
      syncNativeCodexPrompts(source, threadId, [{
        id: hook.key, method: 'item/commandExecution/requestApproval',
        params: {
          threadId, kind: 'humanCommand',
          command: hook.command ?? ([hook.server, hook.tool].filter(Boolean).join(' / ') || hook.handlerType),
          reason: `Review hook trust for ${hook.eventName}. Source: ${hook.sourcePath}\nHash: ${hook.currentHash}\nApproval trusts this exact hook for future runs. SessionStart hooks apply when the session next starts.`,
          availableDecisions: ['accept', 'decline']
        }
      }], async (_request, result) => {
        try {
          if ((result as { decision?: string }).decision === 'accept') {
            if (!await saveTrust([hook], () => !settled))
              throw new Error('Hook review ended before approval could be saved. Retry the review.');
          }
          finish();
        } catch (error) { fail(error); throw error; }
      });
      if (!listPendingCodexAppServerPrompts().some(item => item.threadId === threadId && !existing.has(item.id)))
        fail(new Error('The approval queue is full. Resolve pending requests and retry hook review.'));
      await answered;
    } finally {
      clearTimeout(timer);
      disconnect?.();
      signal?.removeEventListener('abort', abort);
      clearNativeCodexPrompts(source);
    }
  }
}
