import { afterEach, expect, it, vi } from 'vitest';
import { reviewCodexHookTrust } from '../src/services/codexHookTrust';
import { clearNativeCodexPrompts, listPendingCodexAppServerPrompts, respondCodexAppServerPrompt, syncNativeCodexPrompts } from '../src/services/codexAppServerPrompts';
import type { CodexAppServerRpc } from '../src/services/codexAppServerRpc';

afterEach(() => vi.useRealTimers());

it.each(['approve', 'decline'] as const)('requires explicit %s for an untrusted hook and verifies trust readback', async decision => {
  let trusted = false;
  const hook = { key: 'project.hook', currentHash: 'hash', sourcePath: 'D:/project/hooks.json', enabled: true, eventName: 'PreToolUse', handlerType: 'command', command: 'echo checked' };
  const request = vi.fn(async (method: string) => {
    if (method === 'config/batchWrite') { trusted = true; return {}; }
    return { data: [{ hooks: [{ ...hook, trustStatus: trusted ? 'trusted' : 'untrusted' }] }] };
  });
  const work = reviewCodexHookTrust({ request, ownsPrivateProcess: true } as unknown as CodexAppServerRpc, 'hook-review');
  await vi.waitFor(() => expect(listPendingCodexAppServerPrompts().some(prompt => prompt.threadId === 'hook-review')).toBe(true));
  const prompt = listPendingCodexAppServerPrompts().find(item => item.threadId === 'hook-review')!;
  expect(prompt.detail).toContain('echo checked');
  expect(trusted).toBe(false);
  await respondCodexAppServerPrompt(prompt.id, decision);
  await work;
  expect(trusted).toBe(decision === 'approve');
  if (trusted) expect(request).toHaveBeenCalledWith('config/batchWrite', {
    edits: [{ keyPath: 'hooks.state."project.hook".trusted_hash', value: 'hash', mergeStrategy: 'upsert' }], reloadUserConfig: true
  }, 10_000);
  expect(listPendingCodexAppServerPrompts().filter(item => item.threadId === 'hook-review')).toEqual([]);
});

const untrustedHook = { key: 'pending', currentHash: 'hash', sourcePath: 'hooks.json', enabled: true, trustStatus: 'untrusted', eventName: 'PreToolUse', handlerType: 'command', command: 'echo review' };

it('approves exact enabled hooks together for an unloaded project when Auto approve is on', async () => {
  let trusted = false;
  const request = vi.fn(async (method: string, _params: unknown) => {
    if (method === 'config/batchWrite') { trusted = true; return {}; }
    return { data: [{ hooks: [untrustedHook, { ...untrustedHook, key: 'second', currentHash: 'other', trustStatus: 'modified' },
      { ...untrustedHook, key: 'disabled', enabled: false }].map(hook => ({ ...hook, trustStatus: trusted ? 'trusted' : hook.trustStatus })) }] };
  });
  await reviewCodexHookTrust({ request, ownsPrivateProcess: true } as unknown as CodexAppServerRpc, 'goal', undefined, () => true, 'D:/project');
  expect(request.mock.calls.map(([method]) => method)).toEqual(['hooks/list', 'hooks/list', 'config/batchWrite', 'hooks/list']);
  expect(request).toHaveBeenCalledWith('hooks/list', { cwds: ['D:/project'] }, 10_000);
  expect(request).toHaveBeenCalledWith('config/batchWrite', { reloadUserConfig: true, edits: [
    { keyPath: 'hooks.state."pending".trusted_hash', value: 'hash', mergeStrategy: 'upsert' },
    { keyPath: 'hooks.state."second".trusted_hash', value: 'other', mergeStrategy: 'upsert' }
  ] }, 10_000);
  expect(listPendingCodexAppServerPrompts().some(item => item.threadId === 'goal')).toBe(false);
});

it.each(['disabled', 'changed', 'cancelled'])('preserves the trust boundary when Auto approve is %s during verification', async outcome => {
  const controller = new AbortController();
  let autoApprove = true;
  let reads = 0;
  const request = vi.fn(async (method: string) => {
    expect(method).toBe('hooks/list');
    if (++reads === 2) {
      if (outcome === 'disabled') autoApprove = false;
      if (outcome === 'cancelled') controller.abort(new Error('cancelled'));
    }
    return { data: [{ hooks: [{ ...untrustedHook, currentHash: reads === 2 && outcome === 'changed' ? 'changed' : 'hash' }] }] };
  });
  const work = reviewCodexHookTrust({ request, ownsPrivateProcess: true } as unknown as CodexAppServerRpc, 'policy-change', controller.signal, () => autoApprove);
  if (outcome !== 'disabled') {
    await expect(work).rejects.toThrow(outcome);
  } else {
    await vi.waitFor(() => expect(listPendingCodexAppServerPrompts().find(item => item.threadId === 'policy-change')).toBeDefined());
    await respondCodexAppServerPrompt(listPendingCodexAppServerPrompts().find(item => item.threadId === 'policy-change')!.id, 'decline');
    await work;
  }
  expect(request.mock.calls.map(([method]) => method)).toEqual(['hooks/list', 'hooks/list']);
});

it.each(['abort', 'disconnect', 'timeout'] as const)('cleans up pending hook trust on %s without granting trust', async event => {
  vi.useFakeTimers();
  const controller = new AbortController();
  let disconnected!: (error: Error) => void;
  const off = vi.fn();
  const request = vi.fn(async () => ({ data: [{ hooks: [untrustedHook] }] }));
  const work = reviewCodexHookTrust({ request, ownsPrivateProcess: true, onDisconnect: (listener: typeof disconnected) => { disconnected = listener; return off; } } as unknown as CodexAppServerRpc, event, controller.signal);
  await vi.advanceTimersByTimeAsync(0);
  expect(listPendingCodexAppServerPrompts().some(item => item.threadId === event)).toBe(true);
  const rejected = expect(work).rejects.toThrow();
  if (event === 'abort') controller.abort(new Error('cancelled'));
  if (event === 'disconnect') disconnected(new Error('disconnected'));
  if (event === 'timeout') await vi.advanceTimersByTimeAsync(300_000);
  await rejected;
  expect(off).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledOnce();
  expect(listPendingCodexAppServerPrompts().some(item => item.threadId === event)).toBe(false);
});

it.each(['storage full', 'unconfirmed'] as const)('reports a failed trust write or readback: %s', async failure => {
  const request = vi.fn(async (method: string) => {
    if (method === 'config/batchWrite' && failure === 'storage full') throw new Error('storage full');
    return { data: [{ hooks: [untrustedHook] }] };
  });
  const work = reviewCodexHookTrust({ request, ownsPrivateProcess: true } as unknown as CodexAppServerRpc, failure);
  await vi.waitFor(() => expect(listPendingCodexAppServerPrompts().some(item => item.threadId === failure)).toBe(true));
  const prompt = listPendingCodexAppServerPrompts().find(item => item.threadId === failure)!;
  const failed = expect(work).rejects.toThrow();
  await expect(respondCodexAppServerPrompt(prompt.id, 'approve')).rejects.toThrow();
  await failed;
  expect(listPendingCodexAppServerPrompts().some(item => item.threadId === failure)).toBe(false);
});

it('leaves hook review to a connected official owner', async () => {
  const request = vi.fn();
  await reviewCodexHookTrust({ request, ownsPrivateProcess: false } as unknown as CodexAppServerRpc, 'official');
  expect(request).not.toHaveBeenCalled();
});

it('allows an older runtime without hooks/list, but preserves connection failures', async () => {
  const request = vi.fn().mockRejectedValueOnce(new Error('Method not found')).mockRejectedValueOnce(new Error('offline'));
  const rpc = { request, ownsPrivateProcess: true } as unknown as CodexAppServerRpc;
  await reviewCodexHookTrust(rpc, 'old-runtime');
  await expect(reviewCodexHookTrust(rpc, 'offline')).rejects.toThrow('offline');
});

it('refuses an incomplete hook list', async () => {
  const rpc = { request: vi.fn(async () => ({ data: [{ errors: ['bad config'] }] })), ownsPrivateProcess: true } as unknown as CodexAppServerRpc;
  await expect(reviewCodexHookTrust(rpc, 'incomplete')).rejects.toThrow('list hooks safely');
});

it('reports a full prompt queue immediately without removing other prompts', async () => {
  const source = {};
  syncNativeCodexPrompts(source, 'other', Array.from({ length: 30 }, (_, id) => ({
    id, method: 'item/commandExecution/requestApproval', params: { threadId: 'other', command: 'echo other' }
  })), async () => undefined);
  try {
    const rpc = { request: vi.fn(async () => ({ data: [{ hooks: [untrustedHook] }] })), ownsPrivateProcess: true } as unknown as CodexAppServerRpc;
    await expect(reviewCodexHookTrust(rpc, 'queue-full')).rejects.toThrow('queue is full');
    expect(listPendingCodexAppServerPrompts()).toHaveLength(30);
  } finally { clearNativeCodexPrompts(source); }
});

it('refuses a changed hook without writing trust', async () => {
  let checks = 0;
  const request = vi.fn(async (_method: string) => ({ data: [{ hooks: [{ key: 'hook', currentHash: ++checks === 1 ? 'first' : 'changed', sourcePath: 'hooks.json', enabled: true, trustStatus: 'untrusted', eventName: 'PreToolUse', handlerType: 'command', command: 'echo check' }] }] }));
  const work = reviewCodexHookTrust({ request, ownsPrivateProcess: true } as unknown as CodexAppServerRpc, 'changed-hook');
  await vi.waitFor(() => expect(listPendingCodexAppServerPrompts().some(item => item.threadId === 'changed-hook')).toBe(true));
  const prompt = listPendingCodexAppServerPrompts().find(item => item.threadId === 'changed-hook')!;
  const refused = expect(work).rejects.toThrow('changed');
  await expect(respondCodexAppServerPrompt(prompt.id, 'approve')).rejects.toThrow('changed');
  await refused;
  expect(request.mock.calls.every(call => call[0] !== 'config/batchWrite')).toBe(true);
  expect(listPendingCodexAppServerPrompts().filter(item => item.threadId === 'changed-hook')).toEqual([]);
});
