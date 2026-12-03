import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { requestWorkspaceRuntime } from '../webview-src/dashboard/workspaceRuntimeSettings';

let target: EventTarget;
const send = vi.fn(() => 'request');
beforeEach(() => { vi.useFakeTimers(); target = new EventTarget(); vi.stubGlobal('window', target); send.mockClear(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const reply = (status: string, runtime?: unknown, error?: string, requestId = 'request') => {
  const event = new Event('message'); Object.assign(event, { data: { type: 'dashboard:action-result', action: 'manageWorkspaceRuntime', requestId, status, payload: { workspaceRuntime: runtime }, error } }); target.dispatchEvent(event);
};

it('matches request IDs and returns confirmed setup', async () => {
  const result = requestWorkspaceRuntime(send, { provider: 'claude', operation: 'enable' });
  reply('completed', { provider: 'claude', enabled: true }, undefined, 'another');
  reply('completed', { provider: 'claude', available: true, enabled: true });
  expect(await result).toMatchObject({ provider: 'claude', enabled: true });
  expect(send).toHaveBeenCalledWith('manageWorkspaceRuntime', undefined, { runtimeRequest: { provider: 'claude', operation: 'enable' } });
  expect(vi.getTimerCount()).toBe(0);
});
it.each(['failed', 'cancelled'])('preserves a %s result from setup', async status => {
  const result = requestWorkspaceRuntime(send, { provider: 'codex', operation: 'enable' });
  const check = expect(result).rejects.toThrow('Install failed: disk full'); reply(status, undefined, 'Install failed: disk full'); await check;
  expect(vi.getTimerCount()).toBe(0);
});
it('reports an unconfirmed timeout without replaying the installation', async () => {
  const result = requestWorkspaceRuntime(send, { provider: 'codex', operation: 'enable' });
  const check = expect(result).rejects.toThrow('outcome is unconfirmed'); await vi.advanceTimersByTimeAsync(120_000); await check;
  reply('completed', { provider: 'codex', enabled: true }); expect(send).toHaveBeenCalledOnce();
});
it('cleans up a waiter when its view closes', async () => {
  const controller = new AbortController(); const result = requestWorkspaceRuntime(send, { provider: 'claude', operation: 'check' }, controller.signal);
  const check = expect(result).rejects.toThrow('Stopped waiting'); controller.abort(); await check; expect(vi.getTimerCount()).toBe(0);
});

it('returns confirmed update availability and keeps failed checks inconclusive', async () => {
  const checked = requestWorkspaceRuntime(send, { provider: 'codex', operation: 'checkUpdate' });
  reply('completed', { provider: 'codex', version: '1.0.0', latestVersion: '1.0.1', updateAvailable: true });
  expect(await checked).toMatchObject({ latestVersion: '1.0.1', updateAvailable: true });
  const failed = requestWorkspaceRuntime(send, { provider: 'codex', operation: 'checkUpdate' });
  const assertion = expect(failed).rejects.toThrow('Network unavailable'); reply('failed', undefined, 'Network unavailable'); await assertion;
});

it('bounds an update check without replaying it', async () => {
  const result = requestWorkspaceRuntime(send, { provider: 'claude', operation: 'checkUpdate' });
  const assertion = expect(result).rejects.toThrow('outcome is unconfirmed');
  await vi.advanceTimersByTimeAsync(20_000); await assertion;
  expect(send).toHaveBeenCalledOnce(); expect(vi.getTimerCount()).toBe(0);
});

it('fails immediately when disconnected instead of waiting for an unsent request', async () => {
  const disconnected = vi.fn(() => '');
  await expect(requestWorkspaceRuntime(disconnected, { provider: 'codex', operation: 'update' })).rejects.toThrow('not sent');
  expect(vi.getTimerCount()).toBe(0);
});

it('does not send an already cancelled request', async () => {
  const controller = new AbortController(); controller.abort();
  await expect(requestWorkspaceRuntime(send, { provider: 'codex', operation: 'update' }, controller.signal)).rejects.toThrow('Stopped waiting');
  expect(send).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0);
});
