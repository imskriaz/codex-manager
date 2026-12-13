import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CliQueuedMessage } from '../webview-src/dashboard/cliMessageQueue';

const harness = vi.hoisted(() => ({ slots: [] as any[], cursor: 0, effects: [] as Array<() => void>, dirty: false, records: new Map<string, unknown>(), writes: vi.fn(), read: vi.fn() }));
vi.mock('preact/hooks', () => ({
  useState(initial: unknown) {
    const index = harness.cursor++;
    harness.slots[index] ??= { value: typeof initial === 'function' ? initial() : initial };
    return [harness.slots[index].value, (next: unknown) => { const value = typeof next === 'function' ? next(harness.slots[index].value) : next; if (!Object.is(value, harness.slots[index].value)) { harness.slots[index].value = value; harness.dirty = true; } }];
  },
  useRef(initial: unknown) { const index = harness.cursor++; return harness.slots[index] ??= { current: initial }; },
  useEffect(setup: () => void | (() => void), dependencies: unknown[]) {
    const index = harness.cursor++, previous = harness.slots[index];
    if (previous && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return;
    const slot = { dependencies, cleanup: undefined as void | (() => void) };
    harness.slots[index] = slot;
    harness.effects.push(() => { previous?.cleanup?.(); slot.cleanup = setup(); });
  }
}));
vi.mock('../webview-src/dashboard/cliSessionCache', () => ({ readBrowserCache: harness.read, writeBrowserCache: harness.writes, listBrowserMessageQueues: async () => [...harness.records].filter(([key]) => key.startsWith('message-queue:')).map(([key, value]) => ({scope:key.slice(14),value})) }));
import { normalizeCliMessageQueue, queuedMessageEchoes, queuedMessageView, withAcceptedQueuedMessages, useCliMessageQueue, readCliQueueStatuses, maintainCliQueues } from '../webview-src/dashboard/cliMessageQueue';
import { canRestoreCliComposerDraft } from '../webview-src/dashboard/cliSessionComposerState';
import { cliComposerDraftKey } from '../webview-src/dashboard/cliSessionComposerState';
import { sessionQuestionReply } from '../src/domain/sessionQuestions';

const draft = (text = 'First') => ({ text, attachments: [] });
const entry = (patch: Partial<CliQueuedMessage> = {}): CliQueuedMessage => ({ id: 'one', draft: draft(), state: 'sending', createdAt: Date.now(), seenIds: ['old'], ...patch });
let options: Parameters<typeof useCliMessageQueue>[0], queue: ReturnType<typeof useCliMessageQueue>;
const send = vi.fn(), steer = vi.fn(), restore = vi.fn(), feedback = vi.fn(), locks = vi.fn();
const pageVisibility = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
const pageFocus = new EventTarget();
let hasPageFocus = true;
function render(patch: Partial<typeof options> = {}) {
  options = { ...options, ...patch }; harness.cursor = 0; harness.dirty = false;
  queue = useCliMessageQueue(options); harness.effects.splice(0).forEach(effect => effect()); return queue;
}
async function flush() { for (let i = 0; i < 40; i++) { await Promise.resolve(); if (harness.dirty) render(); } }
beforeEach(() => {
  vi.useFakeTimers(); harness.slots = []; harness.cursor = 0; harness.effects = []; harness.dirty = false; harness.records.clear();
  send.mockReset().mockImplementation(() => 'request-' + send.mock.calls.length); steer.mockReset().mockImplementation(() => 'steer-' + steer.mock.calls.length); restore.mockReset().mockReturnValue(true); feedback.mockReset();
  harness.read.mockReset().mockImplementation(async key => structuredClone(harness.records.get(key)));
  harness.writes.mockReset().mockImplementation(async (key, value) => { harness.records.set(key, structuredClone(value)); return true; });
  locks.mockReset().mockImplementation(async (name, optionsOrWork, maybeWork) => (typeof optionsOrWork === 'function' ? optionsOrWork : maybeWork)({ name }));
  pageVisibility.visibilityState = 'visible'; hasPageFocus = true;
  Object.assign(pageVisibility, { hasFocus: () => hasPageFocus });
  vi.stubGlobal('document', pageVisibility); vi.stubGlobal('navigator', { locks: { request: locks } }); vi.stubGlobal('window', pageFocus);
  options = { scope: 'pc:session', messages: [], results: [], canDispatch: false, send, restore, feedback };
});
afterEach(() => { for (const slot of harness.slots) slot?.cleanup?.(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('keeps pending messages visible and dispatches after a turn finishes in the background', async () => {
  render(); await flush(); queue.enqueue(draft()); await flush();
  pageVisibility.visibilityState = 'hidden'; pageVisibility.dispatchEvent(new Event('visibilitychange')); await flush();
  expect(queue.ready).toBe(true); expect(queue.items[0]?.draft.text).toBe('First');
  render({ canDispatch: true }); await flush(); expect(send).toHaveBeenCalledOnce();
  render({ results: [{ requestId: 'request-1', status: 'completed' }], messages: [{ id: 'echo', role: 'user', text: 'First' }] }); await flush();
  expect(queue.items).toEqual([]); expect(queue.ready).toBe(false);
});

it('waits for a changed model until the active turn is idle, then dispatches the captured draft', async () => {
  render({ canDispatch: true, canDispatchDraft: draft => draft.model !== 'changed' }); await flush();
  const id = queue.enqueue({ ...draft('Use the next model'), model: 'changed', reasoningEffort: 'high' }); await flush();
  expect(id).toBeTruthy(); expect(send).not.toHaveBeenCalled(); expect(queue.items[0]?.state).toBe('queued');
  render({ canDispatch: true, canDispatchDraft: () => true }); await flush();
  expect(send).toHaveBeenCalledExactlyOnceWith({ ...draft('Use the next model'), model: 'changed', reasoningEffort: 'high' });
});

it('never removes an unsent storage failure because an old message has the same text', async () => {
  const old = { id: 'old', role: 'user' as const, text: 'First' };
  expect(queuedMessageEchoes([entry({ state: 'failed', durable: false })], [old]).items).toHaveLength(1);
});

it('recovers an unsent storage failure quietly when persistence becomes available', async () => {
  harness.writes.mockResolvedValue(false);
  render({ canDispatch: true }); await flush(); queue.enqueue(draft()); await flush();
  expect(send).not.toHaveBeenCalled(); expect(queue.items[0]?.state).toBe('failed');
  harness.writes.mockResolvedValue(true);
  await vi.advanceTimersByTimeAsync(2_001); await flush();
  expect(send).toHaveBeenCalledExactlyOnceWith(draft()); expect(feedback).not.toHaveBeenCalled();
});

it('retries a verified unreachable owner in the background without retrying ambiguous delivery', async () => {
  render({ canDispatch: true }); await flush(); queue.enqueue(draft()); await flush();
  render({ results: [{ requestId: 'request-1', status: 'failed', message: 'The session has a live writer, but its Codex owner could not be reached. Your message was kept; open the original Codex window and retry.' }] }); await flush();
  expect(queue.items[0]?.retryAt).toBeGreaterThan(Date.now());
  await vi.advanceTimersByTimeAsync(2_001); await flush(); expect(send).toHaveBeenCalledTimes(2);
  render({ results: [{ requestId: 'request-2', status: 'failed', message: 'Confirmation lost; the message may have been accepted.' }] }); await flush();
  await vi.advanceTimersByTimeAsync(65_000); await flush(); expect(send).toHaveBeenCalledTimes(2);
  expect(queue.items[0]?.state).toBe('failed'); expect(feedback).not.toHaveBeenCalled();
});

it.each([
  'This session has an active writer in Codex. The active turn cannot accept a follow-up yet.',
  'The active ChatGPT desktop turn could not be reached. Your follow-up was not sent.',
  'Session running state could not be verified. Refresh before retrying.',
  'The Codex request or owner changed. Refresh before responding.',
  'The Codex owner request queue is full. Wait before retrying.',
  'The session request queue is full. Wait for active requests to finish before retrying.',
  'This window does not own an active Codex turn to steer. Refresh the session.',
  'The active Codex turn changed or is stopping. Refresh before sending guidance.',
  'The active Codex turn changed. Refresh before sending guidance.',
  'The Claude turn changed. Your follow-up was not sent.',
  'Answer Codex question is still in progress. The new request was not started; retry after the current operation finishes.'
])('retains unsent guidance and sends once after the active turn ends: %s', async message => {
  render({ canDispatch: false, canSteer: true, turnId: 'native-turn', steer }); await flush();
  queue.enqueue(draft()); await flush(); queue.steerNow(queue.items[0]!.id); await flush();
  expect(steer).toHaveBeenCalledOnce();
  render({ results: [{ requestId: 'steer-1', status: 'failed', message }], canSteer: false }); await flush();
  await vi.advanceTimersByTimeAsync(2_001); await flush();
  expect(steer).toHaveBeenCalledOnce(); expect(send).not.toHaveBeenCalled();
  render({ canDispatch: true, turnId: undefined }); await flush();
  expect(send).toHaveBeenCalledExactlyOnceWith(draft());
  expect(queue.items[0]?.state).toBe('sending');
});

it('converts a rejected steer to a saved follow-up even in Steer mode', async () => {
  render({ canDispatch: true, canSteer: true, turnId: 'active', turnRunning: true, steer }); await flush();
  const id = queue.enqueue(draft(), true)!; await flush();
  expect(steer).toHaveBeenCalledOnce();
  const failure = 'The active Codex turn changed. Refresh before sending guidance.';
  render({ results: [{ requestId: 'steer-1', status: 'failed', message: failure }] }); await flush();
  expect(queue.items[0]).toMatchObject({ id, state: 'queued', steerRequested: true, error: failure });
  await queue.queueForLater(id);
  await vi.advanceTimersByTimeAsync(65_000); await flush();
  const saved = harness.records.get('message-queue:pc:session');
  expect(normalizeCliMessageQueue(saved)).toMatchObject([{ id, draft: draft(), state: 'queued', waitForIdle: true }]);
  expect(feedback).toHaveBeenCalledWith('Message queued for after the active turn.', 'info');
  expect(send).not.toHaveBeenCalled();
  expect(steer).toHaveBeenCalledOnce();
  render({ scope: 'another-session' }); await flush();
  render({ scope: 'pc:session' }); await flush();
  expect(send).not.toHaveBeenCalled();
  render({ turnRunning: false, turnId: undefined }); await flush();
  expect(send).toHaveBeenCalledExactlyOnceWith(draft());
});

it('persists the order of waiting messages and restores it if a later reorder fails', async () => {
  render(); await flush();
  const first = queue.enqueue(draft('First'))!;
  const second = queue.enqueue(draft('Second'))!;
  const third = queue.enqueue(draft('Third'))!;
  await flush();
  await queue.reorder(third, first); await flush();
  expect(normalizeCliMessageQueue(harness.records.get('message-queue:pc:session')).map(item => item.id)).toEqual([third, first, second]);
  harness.writes.mockResolvedValueOnce(false);
  await queue.reorder(first, second); await flush();
  expect(queue.items.map(item => item.id)).toEqual([third, first, second]);
  expect(feedback).toHaveBeenLastCalledWith(expect.stringContaining('Could not save the new order'));
  render({ canDispatch: true }); await flush();
  expect(send).toHaveBeenCalledExactlyOnceWith(draft('Third'));
});

it('retains a question steer with unknown delivery without retrying it', async () => {
  render({ canDispatch: false, canSteer: true, turnId: 'active', steer }); await flush();
  queue.enqueue(draft(), true); await flush();
  const failure = 'The active Codex turn changed. Refresh before sending guidance. The answer was not confirmed; check the conversation before retrying.';
  render({ results: [{ requestId: 'steer-1', status: 'failed', message: failure }] }); await flush();
  expect(queue.items[0]).toMatchObject({ state: 'uncertain', error: failure });
  await vi.advanceTimersByTimeAsync(65_000); await flush();
  expect(steer).toHaveBeenCalledOnce();
});

it('lists active queues and clears waiting messages while preserving in-flight delivery', async () => {
  render({ canDispatch: true }); await flush(); queue.enqueue(draft()); await flush();
  expect(queue.items[0]?.state).toBe('sending');
  queue.enqueue(draft('Later')); await flush();
  const statuses = await readCliQueueStatuses();
  expect(statuses.find(status => status.scope === 'pc:session')?.items).toHaveLength(2);
  harness.records.set('message-queue:other', [entry({ state: 'queued' })]);
  const clearing = maintainCliQueues(true, 'pc:session'); await flush();
  expect(await clearing).toEqual({ updated: 1, skipped: 0 });
  expect(harness.records.get('message-queue:other')).toHaveLength(1);
  expect(queue.items.map(item => item.draft.text)).toEqual(['First']); expect(send).toHaveBeenCalledOnce();
});

it('deletes only the selected saved queue under its storage lock', async () => {
  harness.records.set('message-queue:first', [entry({ state: 'queued' })]);
  harness.records.set('message-queue:second', [entry({ state: 'queued' })]);
  expect(await maintainCliQueues(true, 'first')).toEqual({ updated: 1, skipped: 0 });
  expect(harness.records.get('message-queue:first')).toEqual([]);
  expect(harness.records.get('message-queue:second')).toHaveLength(1);
  expect(locks).toHaveBeenCalledExactlyOnceWith('codex-message-queue:first', { ifAvailable: true }, expect.any(Function));
});

it('repairs only known unsent failures and preserves ambiguous delivery', async () => {
  harness.records.set('message-queue:pc:session', [entry({ state: 'uncertain', requestId: 'pending' }), entry({ id: 'two', state: 'failed', draft: draft('Later') })]);
  render(); await flush();
  const repair = maintainCliQueues(false); await flush(); expect(await repair).toEqual({ updated: 1, skipped: 0 });
  expect(queue.items.map(item => item.state)).toEqual(['uncertain', 'queued']); expect(send).not.toHaveBeenCalled();
});

it('does not maintain a saved queue owned by another tab', async () => {
  harness.records.set('message-queue:other', [entry({ state: 'queued' })]);
  locks.mockImplementation(async (_name, options, work) => { expect(options.ifAvailable).toBe(true); return work(null); });
  expect(await maintainCliQueues(true)).toEqual({ updated: 0, skipped: 1 });
  expect(harness.records.get('message-queue:other')).toHaveLength(1);
});

it('clears a corrupt queue and makes the open view usable again', async () => {
  harness.records.set('message-queue:pc:session', 'broken');
  render(); await flush(); expect(queue.ready).toBe(false);
  const clearing = maintainCliQueues(true); await flush();
  expect(await clearing).toEqual({ updated: 1, skipped: 0 });
  await flush(); expect(queue.ready).toBe(true); expect(queue.items).toEqual([]);
});

it('keeps the original queue intact while the floating workspace dispatches its own queue', async () => {
  const original = cliComposerDraftKey('pc', 'session'), floating = cliComposerDraftKey('pc', 'session', undefined, true);
  render({ scope: original }); await flush(); queue.enqueue(draft('Original queued work')); await flush();
  render({ scope: floating }); await flush(); queue.enqueue(draft('Floating queued work')); await flush();
  render({ webview: true, canDispatch: true }); await flush();
  expect(send).toHaveBeenCalledExactlyOnceWith(draft('Floating queued work'));
  expect((harness.records.get(`message-queue:${original}`) as CliQueuedMessage[])[0]?.draft.text).toBe('Original queued work');
  render({ scope: original, canDispatch: false }); await flush();
  expect(queue.items[0]?.draft.text).toBe('Original queued work');
  expect(send).toHaveBeenCalledTimes(1);
});

it('owns and dispatches the queue in a VS Code webview without navigator.locks', async () => {
  vi.stubGlobal('navigator', {});
  render({ webview: true, canDispatch: true }); await flush();
  expect(queue.ready).toBe(true);
  queue.enqueue(draft('VS Code queue')); await flush();
  expect(send).toHaveBeenCalledExactlyOnceWith(draft('VS Code queue'));
});

it('queues an answer once immediately while offline and keeps the fence through failure and resend', async () => {
  render(); await flush();
  const ask = { id: 'ask', text: '', questions: [{ title: 'Continue?' }] };
  const reply = draft(sessionQuestionReply(ask, { '0': 'Yes' }));
  const id = queue.enqueue(reply);
  expect(queue.enqueue(draft(sessionQuestionReply(ask, { '0': 'Different answer' })))).toBe(id);
  await flush(); expect(queue.items).toHaveLength(1); expect(send).not.toHaveBeenCalled();
  render({ canDispatch: true }); await flush();
  render({ results: [{ requestId: 'request-1', status: 'failed', message: 'Offline' }] }); await flush();
  expect(queue.enqueue(reply)).toBe(id); expect(queue.items).toHaveLength(1);
  queue.resend(id!); await flush(); expect(send).toHaveBeenCalledTimes(2);
});

it('rejects replies to questions already answered in the transcript', async () => {
  const text = sessionQuestionReply({ id: 'ask', text: '', questions: [{ title: 'Continue?' }] }, { '0': 'Yes' });
  render({ messages: [{ id: 'sent', role: 'user', text }] }); await flush();
  expect(queue.enqueue(draft(text))).toBeUndefined(); expect(feedback).toHaveBeenCalledWith(expect.stringContaining('already answered'));
});

it('sends a question answer to the running turn ahead of queued follow-ups', async () => {
  render({ canSteer: true, turnId: 'waiting-turn', steer }); await flush();
  const followUp = queue.enqueue(draft('Work on this after the turn'));
  const answer = draft(sessionQuestionReply({ id: 'ask', text: '', questions: [{ title: 'Continue?' }] }, { '0': 'Yes' }));
  const id = queue.enqueue(answer);
  expect(queue.enqueue(answer)).toBe(id);
  await flush();
  expect(steer).toHaveBeenCalledExactlyOnceWith(answer);
  expect(send).not.toHaveBeenCalled();
  expect(queue.items.find(item => item.id === followUp)?.state).toBe('queued');
  expect(queue.items.find(item => item.id === id)).toMatchObject({ state: 'sending', requestId: 'steer-1', turnId: 'waiting-turn' });
  render({ results: [{ requestId: 'steer-1', status: 'completed' }] }); await flush();
  expect(steer).toHaveBeenCalledOnce();
  expect(queue.items.find(item => item.id === followUp)?.state).toBe('queued');
});

it.each(['offline', 'unverified-owner', 'access-change', 'storage-full', 'timeout'] as const)('keeps a running question answer safe after %s', async failure => {
  render({ canSteer: true, turnId: 'waiting-turn', steer }); await flush();
  let finish!: (saved: boolean) => void;
  harness.writes.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const answer = draft(sessionQuestionReply({ id: 'ask', text: '', questions: [{ title: 'Continue?' }] }, { '0': 'Yes' }));
  queue.enqueue(answer); await flush();
  if (failure === 'offline') render({ connected: false });
  if (failure === 'unverified-owner') render({ turnId: undefined });
  if (failure === 'access-change') render({ canSteer: false });
  finish(failure !== 'storage-full'); await flush();
  if (failure === 'timeout') {
    expect(steer).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(65_001); await flush();
    expect(queue.items[0]).toMatchObject({ state: 'uncertain', error: expect.stringContaining('not be sent again automatically') });
    render({ turnId: 'next-turn' }); await flush();
    expect(steer).toHaveBeenCalledOnce();
  } else {
    expect(steer).not.toHaveBeenCalled();
    expect(queue.items[0]?.draft).toEqual(answer);
    expect(queue.items[0]?.state).toBe(failure === 'storage-full' ? 'failed' : 'queued');
  }
  expect(send).not.toHaveBeenCalled();
});

it('removes the exact queued message without a recovery toast or later dispatch', async () => {
  render({ dispatchReason: 'Reconnecting' }); await flush();
  const id = queue.enqueue(draft('Old queued work'))!; await flush();
  queue.steerNow(id);
  expect(feedback).not.toHaveBeenCalled();
  const cancelling = queue.remove(id); await flush();
  expect(await cancelling).toBe(true);
  expect(queue.items).toEqual([]);
  expect(harness.records.get('message-queue:pc:session')).toEqual([]);
  render({ canDispatch: true }); await flush(); expect(send).not.toHaveBeenCalled();
});

it('returns the existing item when the same draft is submitted twice before confirmation', async () => {
  render(); await flush();
  const first = queue.enqueue(draft('Double tap')); const second = queue.enqueue(draft('Double tap'));
  expect(second).toBe(first);
  await flush();
  expect(queue.items).toHaveLength(1);
  expect(feedback).toHaveBeenCalledWith(expect.stringContaining('already queued'));
});

it('retains a failed removal without a notification', async () => {
  render(); await flush(); const id = queue.enqueue(draft())!; await flush();
  harness.writes.mockResolvedValue(false);
  const removing = queue.remove(id); await flush();
  expect(await removing).toBe(false); expect(queue.items[0]?.error).toContain('could not be removed');
  expect(feedback).not.toHaveBeenCalled();
});

it('saves multiple offline messages immediately, fences each send, and drains in FIFO order after confirmation', async () => {
  render(); await flush(); expect(queue.ready).toBe(true);
  queue.enqueue(draft()); queue.enqueue(draft('Second')); await flush();
  expect(queue.items.map(item => queuedMessageView(item).text)).toEqual(['First','Second']); expect(send).not.toHaveBeenCalled();
  send.mockImplementation(value => { expect((harness.records.get('message-queue:pc:session') as CliQueuedMessage[]).find(item => item.draft.text === value.text)?.state).toBe('sending'); return 'request-' + send.mock.calls.length; });
  render({ canDispatch: true }); await flush(); expect(send).toHaveBeenCalledExactlyOnceWith(draft());
  render({ results: [{ requestId: 'request-1', status: 'completed' }] }); await flush();
  expect(send.mock.calls.map(call => call[0].text)).toEqual(['First','Second']);
  expect((harness.records.get('message-queue:pc:session') as CliQueuedMessage[]).some(item => item.draft.text === 'First')).toBe(false);
  render({ messages: [{ id: 'echo-1', role: 'user', text: 'First' }, { id: 'echo-2', role: 'user', text: 'Second' }] }); await flush();
  expect(queue.items).toEqual([]);
});

it('keeps failed sends in the conversation and resends in place without changing the composer', async () => {
  render({ canDispatch: true }); await flush(); queue.enqueue(draft()); queue.enqueue(draft('Later')); await flush();
  render({ results: [{ requestId: 'request-1', status: 'failed', message: 'Disconnected' }] }); await flush();
  expect(restore).not.toHaveBeenCalled(); expect(queue.items[0]?.state).toBe('failed'); expect(send).toHaveBeenCalledOnce();
  queue.resend(queue.items[0]!.id); queue.resend(queue.items[0]!.id); await flush();
  expect(send).toHaveBeenCalledTimes(2); expect(queue.items.map(item => item.draft.text)).toEqual(['First','Later']);
});

it('does not send on full storage and preserves the message in the conversation', async () => {
  harness.writes.mockResolvedValue(false); render({ canDispatch: true }); await flush(); queue.enqueue(draft()); await flush();
  expect(send).not.toHaveBeenCalled(); expect(restore).not.toHaveBeenCalled(); expect(queue.items[0]?.state).toBe('failed'); expect(feedback).not.toHaveBeenCalled(); expect(queue.items[0]?.error).toContain('storage');
});

it('does not dispatch when the durable send fence fails', async () => {
  render({ canDispatch: true }); await flush();
  harness.writes.mockImplementation(async (key, value) => { if (value.some((item: CliQueuedMessage) => item.state === 'sending')) return false; harness.records.set(key, structuredClone(value)); return true; });
  queue.enqueue(draft()); await flush(); expect(send).not.toHaveBeenCalled(); expect(queue.items[0]?.state).toBe('failed');
});

it('pauses uncertain messages after timeout and reboot without replay and reconciles a late echo', async () => {
  harness.records.set('message-queue:pc:session', [entry({ state: 'sent', requestId: 'old-request' }), entry({ id: 'two', draft: draft('Later'), state: 'queued' })]);
  render({ canDispatch: true }); await flush(); expect(queue.items[0]?.state).toBe('uncertain'); expect(send).not.toHaveBeenCalled();
  render({ messages: [{ id: 'echo', role: 'user', text: 'First' }] }); await flush(); expect(send).toHaveBeenCalledExactlyOnceWith(draft('Later'));
  await vi.advanceTimersByTimeAsync(65_000); await flush(); expect(queue.items[0]?.state).toBe('uncertain'); expect(send).toHaveBeenCalledOnce(); expect(restore).not.toHaveBeenCalled();
  queue.resend(queue.items[0]!.id); await flush(); expect(send).toHaveBeenCalledTimes(2);
});

it('rejects queue overflow, isolates another session, and refuses a second tab owner', async () => {
  render(); await flush();
  for (let i = 0; i < 20; i++) expect(queue.enqueue(draft(String(i)))).toBeTypeOf('string');
  expect(queue.enqueue(draft('overflow'))).toBeUndefined(); await flush(); expect(queue.items).toHaveLength(20);
  locks.mockImplementationOnce(async (_name, _options, work) => work(null)); render({ scope: 'other-pc:other-session', canDispatch: true }); await flush();
  expect(queue.ready).toBe(false); expect(queue.enqueue(draft())).toBeUndefined(); expect(send).not.toHaveBeenCalled(); expect(harness.records.has('message-queue:pc:session')).toBe(true);
});

it('keeps queue ownership and messages when focus moves away', async () => {
  render(); await flush(); expect(queue.ready).toBe(true);
  queue.enqueue(draft()); await flush();
  hasPageFocus = false; pageFocus.dispatchEvent(new Event('blur')); await flush();
  expect(queue.ready).toBe(true); expect(queue.items[0]?.draft.text).toBe('First');
  hasPageFocus = true; pageFocus.dispatchEvent(new Event('focus')); await flush();
  expect(queue.ready).toBe(true); expect(locks).toHaveBeenCalledTimes(1);
});

it('keeps a background send tracked through acknowledgement and echo', async () => {
  render({ canDispatch: true }); await flush(); queue.enqueue(draft()); await flush();
  expect(send).toHaveBeenCalledOnce();
  hasPageFocus = false; pageFocus.dispatchEvent(new Event('blur')); await flush();
  expect(queue.ready).toBe(true);
  render({ results: [{ requestId: 'request-1', status: 'completed' }] }); await flush();
  expect(queue.ready).toBe(true);
  render({ messages: [{ id: 'echo', role: 'user', text: 'First' }] }); await flush();
  hasPageFocus = true; pageFocus.dispatchEvent(new Event('focus')); await flush();
  expect(queue.ready).toBe(true); expect(queue.items).toEqual([]);
});

it('keeps a failed message when a newer composer draft prevents restoration', async () => {
  harness.records.set('message-queue:pc:session', [entry({ state: 'failed' })]); render(); await flush();
  restore.mockReturnValue(false); queue.remove('one', true); await flush(); expect(queue.items).toHaveLength(1);
  expect(canRestoreCliComposerDraft(draft('Newer'), draft())).toBe(false);
  expect(canRestoreCliComposerDraft(draft(''), draft())).toBe(true);
});

it('shows accepted guidance immediately before subsequent output and replaces each transcript echo once', () => {
  const old = { id: 'old', role: 'assistant' as const, text: 'Earlier output' };
  const later = { id: 'later', role: 'assistant' as const, text: 'Later output' };
  const first = entry({ state: 'sent', turnId: 'turn' });
  const second = entry({ state: 'sent', id: 'two', turnId: 'turn' });
  expect(withAcceptedQueuedMessages([old, later], [first, second]).map(message => message.id)).toEqual(['old', 'pending-one', 'pending-two', 'later']);
  const echo = { id: 'echo', role: 'user' as const, turnId: 'turn', text: 'First' };
  expect(withAcceptedQueuedMessages([old, echo, later], [first, second]).filter(message => message.role === 'user')).toHaveLength(2);
  expect(withAcceptedQueuedMessages([old, echo, later], [first, second]).map(message => message.id)).toEqual(['old', 'echo', 'pending-two', 'later']);
  expect(withAcceptedQueuedMessages([old, later], [entry({ state: 'uncertain' }), entry({ id: 'failed', state: 'failed' })])).toEqual([old, later]);
  expect(withAcceptedQueuedMessages([], [first])[0]?.text).toBe('First');
  expect(withAcceptedQueuedMessages([old, echo, later], [first])).toEqual([old, echo, later]);
  expect(withAcceptedQueuedMessages([{ ...echo, turnId: 'native-next-turn' }], [first])).toEqual([{ ...echo, turnId: 'native-next-turn' }]);
  const image = entry({ state: 'sent', draft: { text: 'First', attachments: [{ id: 'image', kind: 'image', name: 'one.png', mimeType: 'image/png', data: 'data:image/png;base64,AA==', size: 1 }] } });
  const imageEcho = { id: 'image-echo', role: 'user' as const, text: 'First\n\n[Image unavailable]', images: [{ src: 'saved-image' }] };
  expect(withAcceptedQueuedMessages([imageEcho], [image])).toEqual([imageEcho]);
});

it('shows a steering message in the transcript while the request is still in flight', () => {
  const steering = entry({ state: 'sending', turnId: 'turn' });
  expect(withAcceptedQueuedMessages([], [steering])).toMatchObject([
    { id: 'pending-one', role: 'user', text: 'First', turnId: 'turn' }
  ]);
  const echo = { id: 'echo', role: 'user' as const, turnId: 'turn', text: 'First' };
  expect(withAcceptedQueuedMessages([echo], [steering])).toEqual([echo]);
});

it('steers a queued message immediately and keeps its row in the sending state', async () => {
  render({ canDispatch: false, steer }); await flush();
  const id = queue.enqueue(draft('Steer this now'))!; await flush();
  options.canDispatch = true;
  queue.steerNow(id);
  await flush();
  expect(queue.items[0]?.state).toBe('sending');
  expect(steer).toHaveBeenCalledExactlyOnceWith(draft('Steer this now'));
  expect(send).not.toHaveBeenCalled();
  expect(queue.items[0]).toMatchObject({ id, state: 'sending', requestId: 'steer-1' });
});

it('steers explicitly in queue mode and shows processing before a slow storage fence completes', async () => {
  render({ canDispatch: false, canSteer: true, turnId: 'active', steer }); await flush();
  const id = queue.enqueue(draft('Send now'))!; await flush();
  let finish!: (value: boolean) => void;
  harness.writes.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
  queue.steerNow(id); queue.steerNow(id); await flush();
  expect(queue.items[0]?.state).toBe('queued'); expect(steer).not.toHaveBeenCalled();
  finish(true); await flush();
  expect(steer).toHaveBeenCalledExactlyOnceWith(draft('Send now')); expect(send).not.toHaveBeenCalled();
  expect(options.canDispatch).toBe(false);
});

it.each(['offline', 'access-change', 'session-change', 'storage-full'] as const)('keeps a waiting steer unsent after %s', async failure => {
  render({ canDispatch: false, canSteer: true, turnId: 'active', steer }); await flush();
  const id = queue.enqueue(draft())!; await flush();
  let finish!: (value: boolean) => void;
  harness.writes.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
  queue.steerNow(id); await flush(); expect(queue.items[0]?.state).toBe('queued');
  if (failure === 'offline') render({ connected: false });
  if (failure === 'access-change') render({ canSteer: false });
  if (failure === 'session-change') { render({ scope: 'other' }); await flush(); }
  finish(failure !== 'storage-full'); await flush();
  expect(steer).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
  if (failure !== 'session-change') expect(queue.items[0]?.state).toBe(failure === 'storage-full' ? 'failed' : 'queued');
});

it.each(['new-turn', undefined])('sends explicit Steer to the current session state (%s) after saving', async turnId => {
  render({ canDispatch: false, canSteer: true, turnId: 'previous-turn', steer }); await flush();
  const id = queue.enqueue(draft())!; await flush();
  let finish!: (value: boolean) => void;
  harness.writes.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
  queue.steerNow(id); await flush();
  render({ turnId, steer: turnId ? steer : undefined, canDispatch: !turnId });
  finish(true); await flush();
  expect(turnId ? steer : send).toHaveBeenCalledExactlyOnceWith(draft());
  expect(queue.items[0]?.turnId).toBe(turnId);
});

it('does not send another explicit steer while the previous one awaits confirmation', async () => {
  render({ canDispatch: false, canSteer: true, steer }); await flush();
  const first = queue.enqueue(draft())!, second = queue.enqueue(draft('Later'))!; await flush();
  queue.steerNow(first); await flush(); queue.steerNow(second); await flush();
  expect(steer).toHaveBeenCalledOnce(); expect(queue.items[1]?.state).toBe('queued');
  expect(feedback).not.toHaveBeenCalled();
  render({ results: [{ requestId: 'steer-1', status: 'completed' }] }); await flush();
  expect(steer).toHaveBeenCalledTimes(2);
});

it('matches repeated submissions to distinct new user echoes and never consumes old or different-turn messages', () => {
  const first = entry({ turnId: 'turn' }), second = entry({ id: 'two', turnId: 'turn' });
  const once = queuedMessageEchoes([first,second], [{ id: 'old', role: 'user', text: 'First' }, { id: 'wrong', role: 'user', text: 'First', turnId: 'other' }, { id: 'echo', role: 'user', text: 'First', turnId: 'turn' }]);
  expect(once.matched).toEqual(new Set(['one'])); expect(once.items).toHaveLength(1);
  expect(queuedMessageEchoes(once.items, [{ id: 'echo', role: 'user', text: 'First', turnId: 'turn' }]).matched.size).toBe(0);
  expect(queuedMessageEchoes(once.items, [{ id: 'echo-2', role: 'user', text: 'First', turnId: 'turn' }]).matched).toEqual(new Set(['two']));
  expect(() => normalizeCliMessageQueue([entry(),entry()])).toThrow();
  expect(() => normalizeCliMessageQueue([{ ...entry(), draft: { text: 'bad', attachments: [{ kind: 'binary' }] } }])).toThrow();
});


it('retains quoted message whitespace through dispatch and the inline Resend button', async () => {
  const quoted = draft('> Review this\n\n');
  render({ canDispatch: true }); await flush(); queue.enqueue(quoted); await flush();
  render({ results: [{ requestId: 'request-1', status: 'failed' }] }); await flush();
  expect(restore).not.toHaveBeenCalled(); expect(queuedMessageView(queue.items[0]!).text).toBe(quoted.text);
  queue.resend(queue.items[0]!.id); await flush(); expect(send.mock.calls.map(call => call[0])).toEqual([quoted, quoted]);
});

it('keeps a large document send pending through slow upload and exposes timeout without replay', async () => {
  const document = { id: 'doc', name: 'report.pdf', kind: 'file' as const, mimeType: 'application/pdf', size: 3 * 1024 * 1024, data: 'data:application/pdf;base64,' + 'A'.repeat(4 * 1024 * 1024) };
  render({ canDispatch: true }); await flush(); queue.enqueue({ text: 'Read this', attachments: [document] }); await flush();
  expect(queuedMessageView(queue.items[0]!).textAttachments?.[0]?.name).toBe('report.pdf');
  await vi.advanceTimersByTimeAsync(65001); await flush(); expect(queue.items[0]?.state).toBe('sending');
  await vi.advanceTimersByTimeAsync(235000); await flush(); expect(queue.items[0]?.state).toBe('uncertain'); expect(send).toHaveBeenCalledOnce(); expect(restore).not.toHaveBeenCalled();
});
it('keeps an unreadable saved queue untouched and blocks dispatch with visible feedback', async () => {
  harness.read.mockRejectedValue(new Error('Saved queue could not be read'));
  render({ canDispatch: true }); await flush(); expect(queue.ready).toBe(false);
  expect(queue.enqueue(draft())).toBeUndefined(); expect(send).not.toHaveBeenCalled(); expect(harness.writes).not.toHaveBeenCalled(); expect(feedback).toHaveBeenCalledExactlyOnceWith('The saved message queue is not ready. Your composer draft is kept.');
  expect(queue.error).toContain('could not be read'); harness.read.mockResolvedValue([]); queue.retryLoad(); await flush(); expect(queue.ready).toBe(true); expect(queue.error).toBeUndefined(); expect(send).not.toHaveBeenCalled();
});

it('keeps offline records and hides retry controls through the shared connection state', async () => {
  render({ connected: false }); await flush(); queue.enqueue(draft()); await flush();
  expect(queue.connected).toBe(false);
  expect((harness.records.get('message-queue:pc:session') as CliQueuedMessage[])[0]?.state).toBe('queued');
  expect(send).not.toHaveBeenCalled();
  render({ connected: true, canDispatch: true }); await flush();
  render({ results: [{ requestId: 'request-1', status: 'completed' }] }); await flush();
  expect(harness.records.get('message-queue:pc:session')).toEqual([]);
  expect(queue.items[0]?.state).toBe('sent');
});

it('recovers a failed queue load without replaying an in-flight message or losing the offline backlog', async () => {
  const saved = [entry({ requestId: 'before-restart' }), entry({ id: 'two', draft: draft('Later'), state: 'queued' })];
  harness.records.set('message-queue:pc:session', saved);
  harness.read.mockRejectedValueOnce(new DOMException('The database connection is closing', 'InvalidStateError'));
  render({ canDispatch: true }); await flush();
  expect(queue.ready).toBe(false); expect(queue.error).toContain('connection is closing');
  expect(harness.writes).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
  queue.retryLoad(); await flush();
  expect(queue.ready).toBe(true); expect(queue.error).toBeUndefined();
  expect(queue.items.map(item => item.state)).toEqual(['uncertain', 'queued']);
  expect(send).not.toHaveBeenCalled();
  render({ messages: [{ id: 'late-echo', role: 'user', text: 'First' }] }); await flush();
  expect(send).toHaveBeenCalledExactlyOnceWith(draft('Later'));
});

it('settles a send when confirmation arrived before the request id was recorded', async () => {
  render({ canDispatch: true, results: [{ requestId: 'request-1', status: 'completed' }] }); await flush();
  queue.enqueue(draft()); await flush();
  expect(send).toHaveBeenCalledOnce();
  expect(queue.items[0]?.state).toBe('sent');
});

it('clears a failed local record when a late acknowledgement confirms delivery', async () => {
  render({ canDispatch: true }); await flush(); queue.enqueue(draft()); await flush();
  render({ results: [{requestId:'request-1',status:'failed',message:'Connection lost'}], connected:false, canDispatch:false }); await flush();
  expect(queue.items[0]?.state).toBe('failed');
  render({ results: [{requestId:'request-1',status:'completed'}] }); await flush();
  expect(queue.items[0]?.state).toBe('sent');
  expect(harness.records.get('message-queue:pc:session')).toEqual([]);
  expect(send).toHaveBeenCalledOnce();
});

it('rolls back an unconfirmed removal inline without a storage toast or automatic resend',async()=>{
  render();await flush();queue.enqueue(draft());await flush();const id=queue.items[0]!.id;
  harness.writes.mockResolvedValue(false);feedback.mockClear();queue.remove(id);await flush();
  expect(queue.items[0]).toMatchObject({id,state:'failed',error:expect.stringContaining('could not be removed')});expect(feedback).not.toHaveBeenCalled();expect(send).not.toHaveBeenCalled();
  harness.writes.mockResolvedValue(true);queue.remove(id);await flush();expect(queue.items).toEqual([]);
});

it('moves a waiting message to the front offline, saves the order, and sends it first after reconnect', async () => {
  render({ connected: false }); await flush();
  queue.enqueue(draft('First')); queue.enqueue(draft('Second')); const urgent = queue.enqueue(draft('Urgent'))!; await flush();
  queue.sendNow(urgent); queue.sendNow(urgent); await flush();
  expect(queue.items.map(item => item.draft.text)).toEqual(['Urgent', 'First', 'Second']);
  expect(queue.notice).toContain('Waiting for connection'); expect(send).not.toHaveBeenCalled();
  const saved = harness.records.get('message-queue:pc:session');
  expect(normalizeCliMessageQueue(saved).map(item => item.draft.text)).toEqual(['Urgent', 'First', 'Second']);
  queue.retryLoad(); await flush();
  render({ connected: true, canDispatch: true }); await flush();
  expect(send).toHaveBeenCalledExactlyOnceWith(draft('Urgent'));
  render({ results: [{ requestId: 'request-1', status: 'completed' }] }); await flush();
  expect(send.mock.calls.map(call => call[0].text)).toEqual(['Urgent', 'First']);
});

it.each(['sending', 'uncertain', 'failed'] as const)('keeps an earlier %s message ahead of a newly prioritized message', async state => {
  render({ canDispatch: true }); await flush();
  queue.enqueue(draft('Active')); queue.enqueue(draft('Later')); const urgent = queue.enqueue(draft('Urgent'))!; await flush();
  if (state === 'uncertain') { await vi.advanceTimersByTimeAsync(65_000); await flush(); }
  if (state === 'failed') { render({ results: [{ requestId: 'request-1', status: 'failed', message: 'Disconnected' }] }); await flush(); }
  queue.sendNow(urgent); await flush();
  expect(queue.items.map(item => item.draft.text)).toEqual(['Active', 'Urgent', 'Later']);
  expect(queue.items[0]?.state).toBe(state); expect(send).toHaveBeenCalledOnce();
  render({ results: [{ requestId: 'request-1', status: 'completed' }] }); await flush();
  expect(send.mock.calls.map(call => call[0].text)).toEqual(['Active', 'Urgent']);
});

it.each([false, 'reject'])('keeps a priority change unsent when storage returns %s', async failure => {
  render(); await flush(); queue.enqueue(draft('First')); const urgent = queue.enqueue(draft('Urgent'))!; await flush();
  if (failure === 'reject') harness.writes.mockRejectedValueOnce(new Error('Storage failed'));
  else harness.writes.mockResolvedValueOnce(false);
  queue.sendNow(urgent); await flush();
  render({ canDispatch: true }); await flush();
  expect(send).not.toHaveBeenCalled();
  expect(queue.items[0]).toMatchObject({ id: urgent, state: 'failed', error: expect.stringContaining('priority could not be saved') });
  expect(queue.notice).toContain('not sent');
  queue.resend(urgent); await flush(); expect(send).toHaveBeenCalledExactlyOnceWith(draft('Urgent'));
});

it('waits for priority storage and ignores its completion after changing sessions', async () => {
  render(); await flush(); queue.enqueue(draft('First')); const urgent = queue.enqueue(draft('Urgent'))!; await flush();
  let finish!: (saved: boolean) => void;
  harness.writes.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
  queue.sendNow(urgent); render({ canDispatch: true }); await flush();
  expect(send).not.toHaveBeenCalled(); expect(queue.items[0]?.durable).toBe(false);
  render({ scope: 'another-session', canDispatch: false }); await flush();
  finish(true); await flush();
  expect(queue.items).toEqual([]); expect(queue.notice).toBeUndefined(); expect(send).not.toHaveBeenCalled();
});

it('reports stale or non-owned priority actions and can reorder a full queue without adding messages', async () => {
  queue = render(); queue.sendNow('missing'); await flush(); expect(queue.notice).toContain('not ready');
  for (let index = 0; index < 20; index++) queue.enqueue(draft(String(index)));
  await flush(); const urgent = queue.items.at(-1)!.id;
  queue.sendNow(urgent); await flush(); expect(queue.items).toHaveLength(20); expect(queue.items[0]?.id).toBe(urgent);
  queue.sendNow('missing'); await flush(); expect(queue.items).toHaveLength(20); expect(queue.notice).toContain('not ready');
  locks.mockImplementationOnce(async (_name, optionsOrWork, maybeWork) => (typeof optionsOrWork === 'function' ? optionsOrWork : maybeWork)(null));
  render({ scope: 'another-session' }); await flush(); queue.sendNow(urgent); await flush();
  expect(queue.notice).toContain('not ready'); expect(send).not.toHaveBeenCalled();
});

it('always steers question answers ahead of ordinary Queue messages when the active turn is verified',async()=>{
 render({canDispatch:false,canSteer:true,steer,turnId:'verified'});await flush();const ordinary=queue.enqueue(draft('Later work'));await flush();
 const answer=draft(sessionQuestionReply({id:'ask',text:'',questions:[{title:'Which profile?'}]},{'0':'Auto'}));queue.enqueue(answer);await flush();
 expect(steer).toHaveBeenCalledExactlyOnceWith(answer);expect(send).not.toHaveBeenCalled();expect(queue.items.find(item=>item.id===ordinary)?.state).toBe('queued');
});

it('recheck next-turn settings after the asynchronous storage fence', async()=>{
  render({canDispatch:false,canDispatchDraft:()=>true}); await flush();
  queue.enqueue({...draft('Next settings'),model:'next'}); await flush();
  let finishWrite!: (value:boolean)=>void;
  harness.writes.mockImplementationOnce(()=>new Promise<boolean>(resolve=>{finishWrite=resolve;}));
  render({canDispatch:true}); await flush();
  expect(queue.items[0]?.state).toBe('sending');
  render({canDispatchDraft:()=>false,turnId:'new-active-turn'}); await flush();
  finishWrite(true); await flush();
  expect(send).not.toHaveBeenCalled();
});
it('explains a blocked manual steer instead of silently waiting on changed settings',async()=>{
 render({canDispatch:false,canSteer:true,canDispatchDraft:()=>false,steer});await flush();const id=queue.enqueue(draft('Six slides'));await flush();queue.steerNow(id);await flush();
 expect(feedback).toHaveBeenCalledWith(expect.stringContaining('changes active task settings'));expect(steer).not.toHaveBeenCalled();expect(queue.items[0]?.steerRequested).toBeFalsy();
});


it.each(['model', 'reasoningEffort', 'sandboxMode', 'autoApprove', 'followUpMode'] as const)('keeps different %s settings as distinct submissions', async key => {
  render(); await flush();
  const values = { model: 'another-model', reasoningEffort: 'high', sandboxMode: 'read-only', autoApprove: false, followUpMode: 'steer' };
  const first = queue.enqueue(draft('Same text'));
  const changed = { ...draft('Same text'), [key]: values[key] };
  const second = queue.enqueue(changed as Parameters<typeof queue.enqueue>[0]);
  expect(second).not.toBe(first); await flush();
  expect(queue.items).toHaveLength(2);
  expect(queue.items[1].draft[key]).toBe(values[key]);
});

it('reports queue contention immediately and retries ownership explicitly', async () => {
  locks.mockImplementationOnce(async (_name, options, work) => { expect(options.ifAvailable).toBe(true); return work(null); });
  render(); await flush();
  expect(queue.ready).toBe(false); expect(queue.error).toContain('already open');
  queue.retryLoad(); await flush(); expect(queue.ready).toBe(true);
});

it.each([true, false])('preserves concurrent enqueues after failed maintenance (clear: %s)', async clear => {
  harness.records.set('message-queue:pc:session', [entry({ state: 'failed', requestId: undefined })]);
  render(); await flush();
  let finish!: (saved: boolean) => void;
  harness.writes.mockImplementationOnce(() => new Promise<boolean>(resolve => { finish = resolve; }));
  const maintenance = maintainCliQueues(clear); await flush();
  const id = queue.enqueue(draft('Concurrent new work')); await flush();
  expect(id).toBeTruthy(); finish(false); await flush();
  expect(await maintenance).toEqual({ updated: 0, skipped: 1 });
  expect(queue.items.map(item => item.draft.text)).toEqual(['First', 'Concurrent new work']);
  expect((harness.records.get('message-queue:pc:session') as CliQueuedMessage[]).map(item => item.draft.text)).toEqual(['First', 'Concurrent new work']);
});

it('matches long histories without consuming old or wrong-turn echoes', () => {
  const seenIds = Array.from({ length: 3000 }, (_, index) => `old-${index}`);
  const messages = seenIds.map(id => ({ id, role: 'user' as const, text: 'First', turnId: 'turn' }));
  messages.push({ id: 'fresh', role: 'user', text: 'First', turnId: 'turn' });
  expect(queuedMessageEchoes([entry({ seenIds, turnId: 'turn' })], messages).matched).toEqual(new Set(['one']));
});


it('does not mark a concurrent enqueue durable when only maintenance has been saved', async () => {
  render(); await flush(); queue.enqueue(draft()); await flush();
  let finishMaintenance!: (saved: boolean) => void, finishEnqueue!: (saved: boolean) => void;
  harness.writes.mockImplementationOnce(() => new Promise<boolean>(resolve => { finishMaintenance = resolve; }))
    .mockImplementationOnce(() => new Promise<boolean>(resolve => { finishEnqueue = resolve; }));
  const maintenance = maintainCliQueues(true); await flush();
  const id = queue.enqueue(draft('Later unsaved work')); await flush();
  finishMaintenance(true); await flush(); expect(await maintenance).toEqual({ updated: 1, skipped: 0 });
  expect(queue.items.find(item => item.id === id)?.durable).not.toBe(true);
  finishEnqueue(false); await flush();
  expect(queue.items.find(item => item.id === id)?.state).toBe('failed');
});

it('preserves concurrent work when a maintenance write rejects', async () => {
  render(); await flush(); queue.enqueue(draft()); await flush();
  let fail!: (error: Error) => void;
  harness.writes.mockImplementationOnce(() => new Promise<boolean>((_resolve, reject) => { fail = reject; }));
  const maintenance = maintainCliQueues(true); await flush(); queue.enqueue(draft('New work')); await flush();
  fail(new Error('Storage disconnected')); await flush();
  expect(await maintenance).toEqual({ updated: 0, skipped: 1 });
  expect(queue.items.map(item => item.draft.text)).toEqual(['First', 'New work']);
  expect((harness.records.get('message-queue:pc:session') as CliQueuedMessage[]).map(item => item.draft.text)).toEqual(['First', 'New work']);
});

it.each([true, false])('lets a fresh steer pass a retry delay with canDispatch=%s', async canDispatch => {
  render({ canDispatch: false, canSteer: true, turnId: 'active', steer }); await flush();
  const first = queue.enqueue(draft())!;
  const second = queue.enqueue(draft('Immediate'))!;
  await flush();
  queue.steerNow(first); await flush();
  const message = 'The Codex owner request queue is full. Wait before retrying.';
  render({ results: [{ requestId: 'steer-1', status: 'failed', message }] }); await flush();
  queue.steerNow(second);
  render({ canDispatch }); await flush();
  queue.steerNow(second); await flush();
  expect(steer).toHaveBeenCalledTimes(2);
  expect(steer).toHaveBeenLastCalledWith(draft('Immediate'));
  expect(queue.items[0]?.retryAt).toBeGreaterThan(Date.now());
  expect(send).not.toHaveBeenCalled();
});

it('explains an unconfirmed blocker without replaying it or sending past it', async () => {
  harness.records.set('message-queue:pc:session', [entry({ state: 'sending', requestId: 'pending' })]);
  render({ canSteer: true, turnId: 'active', steer }); await flush();
  const id = queue.enqueue(draft('Later'))!; await flush();
  queue.steerNow(id); await flush();
  expect(feedback).toHaveBeenCalledWith(expect.stringContaining('unconfirmed'));
  expect(steer).not.toHaveBeenCalled();
  render({ results: [{ requestId: 'pending', status: 'completed' }] }); await flush();
  expect(steer).toHaveBeenCalledExactlyOnceWith(draft('Later'));
});

it('steers once as soon as the live writer becomes reachable during backoff', async () => {
  render({ canSteer: true, turnRunning: true, steer }); await flush();
  queue.enqueue(draft(), true); await flush();
  const message = 'The session has a live writer, but its Codex owner could not be reached. Your message was kept; open the original Codex window and retry.';
  render({ results: [{ requestId: 'steer-1', status: 'failed', message }] }); await flush();
  expect(queue.items[0]?.retryAt).toBeGreaterThan(Date.now());
  render({ turnId: 'reconnected' }); await flush();
  expect(steer).toHaveBeenCalledTimes(2);
  expect(queue.items[0]).toMatchObject({ state: 'sending', turnId: 'reconnected', requestId: 'steer-2' });
  await vi.advanceTimersByTimeAsync(3000); await flush();
  expect(steer).toHaveBeenCalledTimes(2);
  expect(send).not.toHaveBeenCalled();
});
