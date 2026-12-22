import { afterEach, describe, expect, it, vi } from "vitest";
import { CodexSessionLiveReducer, combineCliLiveMessages, dedupeAdjacentCliSessionMessages, isCodexSessionLiveState, isNewerCodexSessionLiveState, MAX_CODEX_LIVE_STATE_BYTES } from "../src/domain/codexSessionLive";
import { parseCodexAppServerThreadItems } from "../src/services/codexSessionResume";
import { availableCodexSessionLiveSlots, onDidReleaseCodexSessionLiveSlot, getCodexSessionLiveState, listCodexSessionLiveStates, reserveCodexSessionLive } from "../src/services/codexSessionLive";
import { subscribeDashboardRealtime } from "../src/services/dashboardRealtime";
import type { CodexAppServerRpc } from "../src/services/codexAppServerRpc";

const sessionId = "01a04882-d037-7a42-ad24-9afb61901199";
const streamId = "01a04882-d037-7a42-ad24-9afb61901200";
const reducer = () => new CodexSessionLiveReducer(sessionId, streamId, parseCodexAppServerThreadItems);
const params = (values: Record<string, unknown>) => ({ threadId: sessionId, turnId: "turn-1", ...values });
afterEach(() => vi.useRealTimers());

describe("Codex live current turn", () => {
  it("removes adjacent assistant echoes while retaining repeated answers from separate turns", () => {
    const first = { id: "first", role: "assistant" as const, text: "Checking startup.", turnId: "turn-1" };
    const replay = { ...first, id: "replayed" };
    const later = { ...first, id: "later", turnId: "turn-2" };
    expect(dedupeAdjacentCliSessionMessages([first, replay, later])).toEqual([first, later]);
  });
  it.each([false, true])('retains recorded model changes when live messages replace current-turn history (mirror %s)', mirror => {
    const change = { id: 'context-model-1', kind: 'model-change' as const, turnId: 'turn-1', text: 'Model changed from fast to quality.', status: 'completed' as const };
    const reply = { id: 'live-reply', role: 'assistant' as const, turnId: 'turn-1', text: 'Working' };
    const live = { ...reducer().snapshot(), turnId: 'turn-1', status: 'running' as const, messages: [...(mirror ? [{ ...change, id: 'model-route-1' }] : []), reply] };
    const combined = combineCliLiveMessages([change], live);
    expect(combined.filter(item => item.kind === 'model-change')).toEqual([change]);
    expect(combineCliLiveMessages(combined, live)).toEqual(combined);
    expect(combined.at(-1)).toEqual(reply);
  });
  it('does not relabel stream 429 reconnection as a previous capacity rejection', () => {
    const live = reducer(); live.started('turn-1');
    live.accept('error', params({ willRetry: true, error: { message: 'Selected model is at capacity' } }));
    live.accept('error', params({ willRetry: true, error: { message: 'Reconnecting... 1/5', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 429 } }, additionalDetails: 'exceeded retry limit, last status: 429 Too Many Requests' } }));
    const state = live.snapshot();
    expect(state.status).toBe('running'); expect(state.error).toBeUndefined();
    expect(state.messages.find(message => message.kind === 'error')).toMatchObject({ text: 'Reconnecting... 1/5', status: 'inProgress' });
    expect(state.messages.some(message => message.title === 'Model at capacity')).toBe(false);
  });
  it('retains model changes in valid live snapshots through turn completion', () => {
    const live = reducer(); live.started('turn-1');
    live.accept('model/rerouted', params({ fromModel: 'fast', toModel: 'quality' }));
    live.accept('item/completed', params({ item: { id: 'model-change-item', type: 'modelChanged', fromModel: 'quality', toModel: 'fast' } }));
    live.accept('turn/completed', params({ turn: { id: 'turn-1', status: 'completed' } }));
    const state = live.snapshot();
    expect(state.messages.filter(message => message.kind === 'model-change').map(message => message.text)).toEqual([
      'Model changed from fast to quality.', 'Model changed from quality to fast.'
    ]);
    expect(isCodexSessionLiveState(state)).toBe(true);
    expect(isCodexSessionLiveState({ ...state, messages: [{ id: 'bad', kind: 'unknown-kind', text: 'Invalid' }] })).toBe(false);
  });
  it('updates one native checklist and keeps it in the transcript after the turn finishes',()=>{
    const live=reducer();live.started('turn-1');
    live.accept('turn/plan/updated',params({plan:[{step:'Read',status:'inProgress'},{step:'Write',status:'pending'}]}));
    live.accept('turn/plan/updated',params({plan:[{step:'Read',status:'completed'},{step:'Write',status:'completed'}]}));
    live.accept('turn/completed',params({turn:{id:'turn-1',status:'completed'}}));
    const plans=live.snapshot().messages.filter(message=>message.kind==='plan');
    expect(plans).toHaveLength(1);expect(plans[0]).toMatchObject({id:'plan-turn-1',turnId:'turn-1',status:'completed'});expect(plans[0].text).toBe('[x] Read\n[x] Write');
  });
  it('retains scoped hook, routing, response-check and warning activities with honest outcomes', () => {
    const live = reducer(); live.started('turn-1');
    expect(live.accept('hook/started', params({run:{id:'check',name:'Before action'}}))).toBe(true);
    expect(live.snapshot().messages.find(message=>message.id==='hook-check')?.status).toBe('inProgress');
    live.accept('hook/completed',params({run:{id:'check',name:'Before action',status:'failed',success:false}}));
    live.accept('model/rerouted',params({fromModel:'fast',toModel:'quality',reason:'Capacity'}));
    live.accept('model/safetyBuffering/updated',params({showBufferingUi:true}));
    live.accept('model/safetyBuffering/updated',params({showBufferingUi:false}));
    live.accept('warning',params({message:'This action needs attention.'}));
    live.accept('model/verification',params({verifications:[]}));
    expect(live.accept('warning',{threadId:'another-session',message:'Private warning'})).toBe(false);
    expect(live.accept('warning',{message:'Unscoped warning'})).toBe(false);
    const state=live.snapshot();expect(state.messages.find(message=>message.id==='hook-check')?.status).toBe('failed');
    expect(state.messages.some(message=>message.text.includes('quality'))).toBe(true);expect(state.messages.find(message=>message.id.startsWith('response-check-'))?.status).toBe('completed');
    expect(state.messages.some(message=>message.text.includes('needs attention'))).toBe(true);expect(state.messages.some(message=>message.status==='unknown')).toBe(true);expect(JSON.stringify(state)).not.toContain('Private warning');expect(isCodexSessionLiveState(state)).toBe(true);
  });
  it('keeps real parser output valid without freezing the remaining live messages', () => {
    const live = reducer(); live.started('turn-1');
    live.accept('item/completed', params({ item: { id: 'tool', type: 'mcpToolCall', server: 'local', tool: 'inspect', arguments: { payload: '\\"'.repeat(6000) }, result: { content: [{ type: 'text', text: 'done' }] } } }));
    live.accept('item/completed', params({ item: { id: 'reasoning', type: 'reasoning', summary: ['x'.repeat(8000), 'y'.repeat(8000)] } }));
    live.accept('item/completed', params({ item: { id: 'reply', type: 'agentMessage', text: 'Still updating' } }));
    const state = live.snapshot();
    expect(state.messages.some(message => message.id === 'tool')).toBe(true);
    expect(state.messages.at(-1)?.text).toBe('Still updating');
    expect(isCodexSessionLiveState(state)).toBe(true);
  });
  it('omits oversized hydrated images and malformed items while retaining valid content and attachments', () => {
    const live = new CodexSessionLiveReducer(sessionId, streamId, () => [
      { id: 'invalid', text: 'Unsafe', questions: [{ title: 'Choose', options: Array.from({ length: 21 }, () => 'option') }] },
      { id: 'image', text: 'x'.repeat(20000), arguments: 'x'.repeat(16000), images: [{ src: 'data:image/png;base64,' + 'A'.repeat(16000) }, { src: '/small.png' }], textAttachments: [{ name: 'brief.txt', text: '界'.repeat(5000) }] },
      { id: 'reply', text: 'Current text' }
    ]);
    const state = live.snapshot();
    expect(state.messages.map(message => message.id)).toEqual(['image', 'reply']);
    expect(state.messages[0]?.images).toEqual([{ src: '/small.png' }]);
    expect(state.messages[0]?.text).toHaveLength(12000);
    expect(state.messages[0]?.arguments).toHaveLength(12000);
    expect(state.messages[0]?.textAttachments?.[0]?.text).toHaveLength(5000);
    expect(state.truncated).toBe(true);
    expect(isCodexSessionLiveState(state)).toBe(true);
  });
  it.each(['compaction', 'image'] as const)('merges rollout and live %s mirrors once without losing repeated events', kind => {
    const activity = { id: kind === 'compaction' ? 'compacted-2' : '2-image', kind, text: 'Activity', status: 'completed' as const, turnId: 'turn-1', ...(kind === 'image' ? { images: [{ src: 'data:image/png;base64,AA==' }] } : {}) };
    const reply = { id: 'reply', role: 'assistant' as const, text: 'Working', turnId: 'turn-1' };
    const earlier = { ...activity, id: 'earlier', turnId: 'earlier-turn' };
    const state = { ...reducer().snapshot(), turnId: 'turn-1', messages: [{ ...activity, id: 'protocol-item' }, reply] };
    for (const truncated of [false, true]) {
      const merged = combineCliLiveMessages([earlier, activity, reply], { ...state, truncated });
      expect(merged.map(item => item.id)).toEqual(['earlier', activity.id, 'reply']);
      expect(combineCliLiveMessages(merged, { ...state, truncated })).toEqual(merged);
      const repeated = combineCliLiveMessages([earlier, activity, reply], { ...state, truncated, messages: [state.messages[0]!, { ...state.messages[0]!, id: 'second-item' }, reply] });
      expect(repeated.filter(item => item.kind === kind)).toHaveLength(3);
    }
  });
  it.each([false, true])('merges assistant commentary with generated rollout IDs once (truncated %s)', truncated => {
    const text = "I’ll verify the startup logs before continuing.";
    const saved = { id: '17-2026-12-22T02:30:00Z', turnId: 'turn-1', role: 'assistant' as const, text };
    const earlier = { ...saved, id: '4-2026-12-22T02:29:00Z', turnId: 'earlier-turn' };
    const command = { id: 'tool', turnId: 'turn-1', kind: 'command' as const, text: 'Check logs' };
    const distinct = { ...saved, id: 'another-provider-item' };
    const state = { ...reducer().snapshot(), turnId: 'turn-1', truncated, messages: [{ ...saved, id: 'provider-item' }, command, distinct] };
    const history = [earlier, saved, command, distinct];
    expect(combineCliLiveMessages(history, state)).toEqual(history);
    expect(combineCliLiveMessages(combineCliLiveMessages(history, state), state)).toEqual(history);
  });
  it.each([false, true])("merges image mirrors with different IDs and missing previews (truncated %s)", truncated => {
    const images = [{ src: 'data:image/png;base64,AA==', alt: 'Attached image' }];
    const prompt = { id: 'saved-image', role: 'user' as const, text: 'Review this', turnId: 'turn-1', images };
    const earlier = { ...prompt, id: 'earlier-image', turnId: 'earlier-turn' };
    const reply = { id: 'reply', role: 'assistant' as const, text: 'Working', turnId: 'turn-1' };
    const state = { ...reducer().snapshot(), turnId: 'turn-1', truncated, messages: [{ ...prompt, id: 'live-image', text: 'Review this\n\n[Image unavailable]', images: [] }, reply] };
    for (const history of [[earlier, prompt], [earlier, prompt, reply]]) {
      const merged = combineCliLiveMessages(history, state);
      expect(merged.filter(message => message.role === 'user')).toEqual([earlier, { ...prompt, id: truncated || history.includes(reply) ? prompt.id : 'live-image' }]);
      expect(combineCliLiveMessages(merged, state)).toEqual(merged);
    }
    expect(combineCliLiveMessages([earlier], state).filter(message => message.role === 'user')).toHaveLength(2);
    const distinct = { ...prompt, id: 'different-image', images: [{ src: 'data:image/png;base64,AQ==' }] };
    expect(combineCliLiveMessages([prompt, reply], { ...state, messages: [distinct, reply] }).filter(message => message.role === 'user')).toHaveLength(2);
  });
  it("hydrates interleaved accepted steering echoes from a truncated snapshot without repeating user messages", () => {
    const turnId = 'active-turn';
    const image = [{ src: 'data:image/png;base64,AA==', alt: 'Attached image' }];
    const question = { id: 'msg_saved-question', role: 'user' as const, kind: 'message' as const, text: 'Rename this conversation', turnId };
    const upload = { ...question, id: 'msg_saved-upload', text: 'Please review the attached image files.', images: image };
    const secondUpload = { ...upload, id: 'msg_saved-second-upload', text: 'Another screenshot', images: [{ src: 'data:image/png;base64,AQ==' }] };
    const command = { id: 'command', kind: 'command' as const, text: 'Inspect state', turnId };
    const reply = { id: 'reply', role: 'assistant' as const, text: 'Reviewing', turnId };
    const nextCommand = { ...command, id: 'next-command' };
    const history = [question, command, upload, reply, nextCommand, secondUpload];
    const state = { ...reducer().snapshot(), turnId, truncated: true, messages: [
      { ...question, id: 'live-question' }, command,
      { ...upload, id: 'live-upload', text: `${upload.text}\n\n[Image unavailable]`, images: [] }, reply, nextCommand,
      { ...secondUpload, id: 'live-second-upload', text: `${secondUpload.text}\n\n[Image unavailable]`, images: [] },
    ] };
    const merged = combineCliLiveMessages(history, state);
    expect(merged).toEqual(history);
    expect(combineCliLiveMessages(merged, state)).toEqual(merged);
  });
  it.each([false, true])('keeps repeated image uploads when a truncated suffix omits earlier user echoes (anchor %s)', anchored => {
    const prompt = { id: 'saved-first', role: 'user' as const, kind: 'message' as const, text: 'Review this', turnId: 'turn-1', images: [{ src: 'data:image/png;base64,AA==' }] };
    const second = { ...prompt, id: 'saved-second', images: [{ src: 'data:image/png;base64,AQ==' }] };
    const third = { ...second, id: 'saved-third' };
    const reply = { id: 'reply', role: 'assistant' as const, text: 'Working', turnId: 'turn-1' };
    const history = [prompt, second, third, ...(anchored ? [reply] : [])];
    const state = { ...reducer().snapshot(), turnId: 'turn-1', truncated: true, messages: [
      { ...second, id: 'live-second', text: 'Review this\n\n[Image unavailable]', images: [] },
      { ...third, id: 'live-third', text: 'Review this\n\n[Image unavailable]', images: [] },
      ...(anchored ? [reply] : []),
    ] };
    const merged = combineCliLiveMessages(history, state);
    expect(merged).toEqual(history);
    expect(combineCliLiveMessages(merged, state)).toEqual(merged);
    expect(combineCliLiveMessages(history, { ...state, messages: state.messages.slice(1) })).toEqual(history);
  });
  it("removes a previously merged retry from task history after recovery or stream replacement", () => {
    const live = reducer(); live.started("turn-1");
    live.accept("error", params({ error: { message: "Reconnecting... 1/5" }, willRetry: true }));
    const history = combineCliLiveMessages([], live.snapshot());
    expect(history).toHaveLength(1);
    expect(combineCliLiveMessages(history, undefined)).toEqual(history);
    live.finish("completed");
    expect(combineCliLiveMessages(history, live.snapshot())).toEqual([]);
    expect(combineCliLiveMessages(history, new CodexSessionLiveReducer(sessionId, sessionId, parseCodexAppServerThreadItems).snapshot())).toEqual([]);
  });
  it("shows terminal errors immediately and matches saved turn error IDs without duplicates", () => {
    const live = reducer(); live.started("turn-1");
    const error = { message: "Service unavailable", codexErrorInfo: "serverOverloaded", additionalDetails: "Keep diagnostics" };
    live.accept("error", params({ error, willRetry: false }));
    const first = live.snapshot();
    expect(first.messages[0]).toMatchObject({ id: "turn-1-error", status: "failed", text: error.message });
    expect(first.messages[0]?.debug).toContain("serverOverloaded");
    live.accept("turn/completed", params({ turn: { id: "turn-1", status: "failed", error } }));
    const saved = parseCodexAppServerThreadItems({ thread: { turns: [{ id: "turn-1", status: "failed", error, items: [] }] } });
    expect(combineCliLiveMessages(saved, live.snapshot())).toHaveLength(1);
    expect(saved[0]?.debug).toContain("Keep diagnostics");
  });

  it("promotes structured model-capacity turn errors into live recovery state", () => {
    const live = reducer(); live.started("turn-1");
    const error = { codex_error_info: "model_at_capacity", request_id: "keep-me" };
    expect(live.accept("turn/completed", params({ turn: { id: "turn-1", status: "failed", error } }))).toBe(true);
    expect(live.snapshot()).toMatchObject({ status: "failed", error: "Selected model is at capacity. Please try a different model.", messages: [{ kind: "error", status: "failed", text: "Codex reported an error." }] });
  });

  it("updates one native retry notice without failing the turn and removes it on recovery", () => {
    const live = reducer(); live.started("turn-1");
    for (const attempt of [1, 2, 2]) {
      expect(live.accept("error", params({ error: { message: `Reconnecting... ${attempt}/5` }, willRetry: true }))).toBe(true);
      const state = live.snapshot();
      expect(state.status).toBe("running"); expect(state.error).toBeUndefined();
      expect(state.messages).toHaveLength(1);
      expect(state.messages[0]).toMatchObject({ text: `Reconnecting... ${attempt}/5`, status: "inProgress" });
      expect(isCodexSessionLiveState(state)).toBe(true);
    }
    expect(live.accept("error", params({ turnId: "old", error: { message: "unrelated" }, willRetry: true }))).toBe(false);
    expect(live.accept("error", params({ error: { message: " " }, willRetry: true }))).toBe(false);
    live.accept("thread/tokenUsage/updated", { threadId: sessionId, tokenUsage: { total: { totalTokens: 10 } } });
    expect(live.snapshot().messages).toHaveLength(1);
    live.accept("item/started", params({ item: { id: "reply", type: "agentMessage", text: "Resumed" } }));
    expect(live.snapshot().messages.map(item => item.id)).toEqual(["reply"]);
  });
  it("shows the native capacity cause during generic app server reconnects", () => {
    const live = reducer(); live.started("turn-1");
    live.accept("error", params({ error: { message: "Reconnecting... 1/5" }, willRetry: true }));
    live.noteCapacityRetry();
    expect(live.snapshot()).toMatchObject({ status: "running", messages: [{ title: "Retry attempt", text: expect.stringContaining("Selected model is at capacity"), status: "inProgress" }] });
    live.accept("error", params({ error: { message: "Reconnecting... 2/5" }, willRetry: true }));
    expect(live.snapshot().messages[0]?.text).toContain("Selected model is at capacity");
    live.accept("item/started", params({ item: { id: "reply", type: "agentMessage", text: "Resumed" } }));
    expect(live.snapshot().messages.map(item => item.id)).toEqual(["reply"]);
  });
  it("presents capacity transport warnings as active retries", () => {
    const live = reducer(); live.started("turn-1");
    live.accept('warning', { threadId: sessionId, message: 'Falling back from WebSockets to HTTPS transport. Selected model is at capacity. Please try a different model.' });
    expect(live.snapshot()).toMatchObject({ status: 'running', messages: [{ kind: 'error', title: 'Retry attempt', status: 'inProgress', text: expect.stringContaining('model is at capacity') }] });
  });
  it.each(["completed", "cancelled", "failed", "disconnected"] as const)("clears retry notices on %s and ignores late errors", status => {
    const live = reducer(); live.started("turn-1");
    live.accept("error", params({ error: { message: "Selected model is at capacity." }, willRetry: true }));
    live.finish(status, status === "failed" ? "Final failure" : undefined);
    expect(live.snapshot().messages).toHaveLength(status === "failed" ? 1 : 0);
    expect(live.accept("error", params({ error: { message: "Retry in 2s" }, willRetry: true }))).toBe(false);
    expect(live.snapshot().status).toBe(status);
  });
  it("ends retries on terminal notifications and preserves the final error", () => {
    const live = reducer(); live.started("turn-1");
    const error = { message: "Selected model is at capacity." };
    live.accept("error", params({ error, willRetry: true }));
    live.accept("error", params({ error, willRetry: false }));
    expect(live.snapshot()).toMatchObject({ error: error.message, messages: [{ id: "turn-1-error", text: error.message, status: "failed" }] });
    live.accept("error", params({ error, willRetry: true }));
    live.accept("turn/completed", params({ turn: { id: "turn-1", status: "failed", error } }));
    expect(live.snapshot()).toMatchObject({ status: "failed", error: error.message, messages: [{ id: "turn-1-error", text: error.message, status: "failed" }] });
  });
  it("keeps a retry notice within item and byte limits even when the turn is full", () => {
    const live = reducer(); live.started("turn-1");
    for (let i = 0; i < 200; i++) live.accept("item/completed", params({ item: { id: String(i), type: "agentMessage", text: "Done" } }));
    live.accept("error", params({ error: { message: "Retrying", additionalDetails: "x".repeat(20000) }, willRetry: true }));
    const state = live.snapshot();
    expect(state.messages).toHaveLength(200); expect(state.messages.at(-1)?.status).toBe("inProgress");
    expect(state.truncated).toBe(true); expect(isCodexSessionLiveState(state)).toBe(true);
  });

  it('retains bounded text uploads while keeping message text and total live-state limits', () => {
    const live = reducer(), text = 'x'.repeat(20000); live.started('turn-1');
    live.accept('item/completed', params({ item: { id: 'upload', type: 'userMessage', content: [{ type: 'text', text: '<attached_file name="brief.txt">\n' + text + '\n</attached_file>' }] } }));
    const state = live.snapshot();
    expect(state.messages[0]?.text).toBe("");
    expect(state.truncated).toBe(true);
    expect(state.messages[0]?.textAttachments).toEqual([{ name: 'brief.txt', text }]);
    expect(isCodexSessionLiveState(state)).toBe(true); expect(Buffer.byteLength(JSON.stringify(state))).toBeLessThanOrEqual(MAX_CODEX_LIVE_STATE_BYTES);
    expect(isCodexSessionLiveState({ ...state, messages: [{ ...state.messages[0], textAttachments: [{ name: '../escape', text }] }] })).toBe(false);
  });
  it('keeps saved attachment hydration when a matching live item omits it without copying it to another turn', () => {
    const saved = { id: 'user', role: 'user' as const, text: 'Review', turnId: 'turn-1', textAttachments: [{ name: 'brief.txt', text: 'Snapshot' }], images: [{ src: 'data:image/png;base64,iVBORw0KGgo=' }] };
    const state = { ...reducer().snapshot(), turnId: 'turn-1', messages: [{ id: 'user', role: 'user' as const, text: 'Review', turnId: 'turn-1' }] };
    for (const truncated of [false, true]) expect(combineCliLiveMessages([saved], { ...state, truncated })[0]).toMatchObject({ textAttachments: saved.textAttachments, images: saved.images });
    expect(combineCliLiveMessages([saved], { ...state, messages: [{ ...state.messages[0]!, turnId: 'other' }] })[0]?.textAttachments).toBeUndefined();
  });
  it("keeps active command output moving after its text and item limits", () => {
    const live = reducer(); live.started("turn-1");
    live.accept("item/started", params({ item: { id: "active", type: "commandExecution", command: "long task" } }));
    for (let index = 0; index < 220; index++) live.accept("item/completed", params({ item: { id: `done-${index}`, type: "agentMessage", text: "done" } }));
    live.accept("item/commandExecution/outputDelta", params({ itemId: "active", delta: "x".repeat(15000) }));
    live.accept("item/commandExecution/outputDelta", params({ itemId: "active", delta: "LATEST OUTPUT" }));
    expect(live.snapshot().messages.find(item => item.id === "active")?.output).toMatch(/LATEST OUTPUT$/);
    expect(live.snapshot().truncated).toBe(true);
    expect(isCodexSessionLiveState(live.snapshot())).toBe(true);
  });
  it("reuses unchanged snapshots without exposing mutable cached state", () => {
    const parse = vi.fn(parseCodexAppServerThreadItems);
    const live = new CodexSessionLiveReducer(sessionId, streamId, parse);
    live.started("turn-1");
    live.accept("item/started", params({ item: { id: "reply", type: "agentMessage", text: "Hello" } }));
    const snapshot = live.snapshot();
    snapshot.messages[0]!.text = "caller mutation";
    expect(live.snapshot().messages[0]?.text).toBe("Hello");
    expect(parse).toHaveBeenCalledOnce();
    live.accept("item/agentMessage/delta", params({ itemId: "reply", delta: " world" }));
    expect(live.snapshot().messages[0]?.text).toBe("Hello world");
    expect(parse).toHaveBeenCalledTimes(2);
    live.finish("completed");
    expect(live.snapshot().status).toBe("completed");
    expect(parse).toHaveBeenCalledTimes(3);
  });

  it("bounds multibyte snapshots after replacements and many evictions", () => {
    const parse = () => Array.from({ length: 200 }, (_, index) => ({ id: String(index), text: "界".repeat(12_000) }));
    const live = new CodexSessionLiveReducer(sessionId, streamId, parse);
    live.started("turn-1");
    for (let index = 0; index < 300; index++) live.accept("item/started", params({ item: { id: `item-${index}`, type: "agentMessage", text: "界".repeat(12_000) } }));
    live.accept("item/completed", params({ item: { id: "item-299", type: "agentMessage", text: "short" } }));
    const state = live.snapshot();
    expect(Buffer.byteLength(JSON.stringify(state))).toBeLessThanOrEqual(MAX_CODEX_LIVE_STATE_BYTES);
    expect(state.truncated).toBe(true);
    expect(state.messages.at(-1)?.id).toBe("199");
  });

  it("streams items, readable reasoning, command output and authoritative completions", () => {
    const live = reducer();
    live.started("turn-1");
    live.accept("item/started", params({ item: { id: "reply", type: "agentMessage", text: "" } }));
    live.accept("item/agentMessage/delta", params({ itemId: "reply", delta: "Hello " }));
    live.accept("item/agentMessage/delta", params({ itemId: "reply", delta: "world" }));
    expect(live.snapshot().messages[0]).toMatchObject({ id: "reply", text: "Hello world", turnId: "turn-1" });
    live.accept("item/completed", params({ item: { id: "reply", type: "agentMessage", text: "Authoritative final" } }));
    expect(live.accept("item/agentMessage/delta", params({ itemId: "reply", delta: "late" }))).toBe(false);
    expect(live.accept("item/started", params({ item: { id: "reply", type: "agentMessage", text: "duplicate" } }))).toBe(false);
    live.accept("item/started", params({ item: { id: "reason", type: "reasoning", summary: [] } }));
    live.accept("item/reasoning/summaryTextDelta", params({ itemId: "reason", summaryIndex: 0, delta: "First" }));
    live.accept("item/reasoning/summaryTextDelta", params({ itemId: "reason", summaryIndex: 1, delta: "Second" }));
    live.accept("item/started", params({ item: { id: "cmd", type: "commandExecution", command: "echo hi" } }));
    live.accept("item/commandExecution/outputDelta", params({ itemId: "cmd", delta: "hi\n" }));
    expect(live.snapshot().messages).toEqual(expect.arrayContaining([expect.objectContaining({ text: "First\n\nSecond" }), expect.objectContaining({ output: "hi\n", status: "inProgress" })]));
    live.accept("turn/completed", params({ turn: { id: "turn-1", status: "completed" } }));
    expect(live.accept("item/started", params({ item: { id: "late", type: "agentMessage", text: "late" } }))).toBe(false);
    expect(live.snapshot().status).toBe("completed");
    expect(isCodexSessionLiveState(live.snapshot())).toBe(true);
  });

  it("rejects unrelated threads/turns and reconciles matching early completion only", () => {
    const live = reducer();
    live.accept("turn/completed", { threadId: sessionId, turn: { id: "old-turn", status: "completed" } });
    live.accept("turn/completed", { threadId: sessionId, turn: { id: "turn-1", status: "interrupted" } });
    expect(live.snapshot().status).toBe("starting");
    live.started("turn-1");
    expect(live.snapshot().status).toBe("cancelled");
    const current = reducer();
    current.started("turn-1");
    expect(current.accept("item/started", params({ threadId: streamId, item: { id: "wrong", type: "agentMessage", text: "wrong" } }))).toBe(false);
    expect(current.accept("item/started", params({ turnId: "other-turn", item: { id: "wrong", type: "agentMessage", text: "wrong" } }))).toBe(false);
  });

  it("retains plan/diff/context/rate snapshots within encoded-byte limits", () => {
    const live = reducer();
    live.started("turn-1");
    live.accept("turn/plan/updated", params({ explanation: "Approach", plan: [{ step: "Read", status: "completed" }, { step: "Implement", status: "inProgress" }] }));
    live.accept("turn/diff/updated", params({ diff: "+change" }));
    live.accept("thread/tokenUsage/updated", { threadId: sessionId, tokenUsage: { last: { totalTokens: 100, inputTokens: 80, cachedInputTokens: 20, outputTokens: 20 }, modelContextWindow: 200_000 } });
    live.accept("account/rateLimits/updated", { rateLimits: { primary: { usedPercent: 25, resetsAt: 200_000 } } });
    expect(live.snapshot()).toMatchObject({ diff: "+change", plan: { steps: [{ step: "Read", status: "completed" }, { step: "Implement", status: "inProgress" }] }, tokenUsage: { total: 100, contextWindow: 200_000 }, rateLimits: { primary: { usedPercent: 25 } } });
    for (let index = 0; index < 210; index++) live.accept("item/started", params({ item: { id: `msg-${index}`, type: "agentMessage", text: "界".repeat(15_000) } }));
    const state = live.snapshot();
    expect(state.truncated).toBe(true);
    expect(new TextEncoder().encode(JSON.stringify(state)).length).toBeLessThanOrEqual(MAX_CODEX_LIVE_STATE_BYTES);
    expect(isCodexSessionLiveState(state)).toBe(true);
  });

  it("validates nested peer state and never revives a terminal stream", () => {
    const live = reducer();
    live.started("turn-1");
    const state = live.snapshot();
    for (const override of [{ sequence: -1 }, { messages: [{ id: "x", text: "x", images: [{ src: 12 }] }] }, { tokenUsage: { input: -1 } }, { rateLimits: { primary: { usedPercent: 101 } } }, { unknown: true }]) expect(isCodexSessionLiveState({ ...state, ...override })).toBe(false);
    expect(isNewerCodexSessionLiveState({ ...state, sequence: state.sequence + 1 }, state)).toBe(true);
    expect(isNewerCodexSessionLiveState({ ...state, streamId: sessionId }, state)).toBe(false);
    expect(isNewerCodexSessionLiveState({ ...state, sequence: state.sequence + 1 }, { ...state, status: "completed" })).toBe(false);
    const next = new CodexSessionLiveReducer(sessionId, sessionId, parseCodexAppServerThreadItems, state.updatedAt);
    expect(isNewerCodexSessionLiveState(next.snapshot(), state)).toBe(true);
  });
});

describe("bounded live registry", () => {
  it("discards an abandoned provider stream without publishing a second completion or retaining its slot", () => {
    const rpc = { onNotification: () => vi.fn(), onDisconnect: () => vi.fn() } as unknown as CodexAppServerRpc;
    const events = vi.fn(); const off = subscribeDashboardRealtime(events);
    const live = reserveCodexSessionLive();
    try {
      live.attach(sessionId, rpc, parseCodexAppServerThreadItems);
      events.mockClear(); live.dispose(true); live.finish("completed"); live.dispose();
      expect(events).not.toHaveBeenCalled(); expect(getCodexSessionLiveState(sessionId)).toBeUndefined();
    } finally { off(); live.dispose(true); }
  });
  it("coalesces updates, flushes terminal state immediately, and replays it until expiry", () => {
    vi.useFakeTimers();
    let notify!: (method: string, params: unknown) => void;
    const rpc = { onNotification: (listener: typeof notify) => { notify = listener; return vi.fn(); }, onDisconnect: () => vi.fn() } as unknown as CodexAppServerRpc;
    const events: unknown[] = [];
    const off = subscribeDashboardRealtime((event) => { if (event.type === "dashboard:codex-session-live") events.push(event); });
    const live = reserveCodexSessionLive();
    try {
      live.attach(sessionId, rpc, parseCodexAppServerThreadItems);
      live.started("turn-1");
      const before = events.length;
      notify("item/started", params({ item: { id: "reply", type: "agentMessage", text: "" } }));
      for (const delta of ["one", "two", "three"]) notify("item/agentMessage/delta", params({ itemId: "reply", delta }));
      expect(events).toHaveLength(before);
      vi.advanceTimersByTime(100);
      expect(events).toHaveLength(before + 1);
      notify("turn/completed", params({ turn: { id: "turn-1", status: "completed" } }));
      expect(getCodexSessionLiveState(sessionId)?.status).toBe("completed");
      expect(listCodexSessionLiveStates()).toEqual(expect.arrayContaining([expect.objectContaining({ sessionId })]));
      vi.advanceTimersByTime(5 * 60_000);
      expect(getCodexSessionLiveState(sessionId)).toBeUndefined();
    } finally { live.dispose(); off(); }
  });

  it('reports reusable capacity once per disposal and isolates release listeners', () => {
    const released=vi.fn(), failed=vi.fn(()=>{throw new Error('Listener unavailable');});
    const warn=vi.spyOn(console,'warn').mockImplementation(()=>undefined);
    const offFailure=onDidReleaseCodexSessionLiveSlot(failed),off=onDidReleaseCodexSessionLiveSlot(released);
    try {
      expect(availableCodexSessionLiveSlots()).toBe(30);
      const reservation=reserveCodexSessionLive();expect(availableCodexSessionLiveSlots()).toBe(29);
      reservation.dispose();reservation.dispose();
      expect(availableCodexSessionLiveSlots()).toBe(30);expect(released).toHaveBeenCalledOnce();expect(failed).toHaveBeenCalledOnce();
      off();offFailure();reserveCodexSessionLive().dispose();expect(released).toHaveBeenCalledOnce();
    } finally {off();offFailure();warn.mockRestore();}
  });
  it("refuses a full registry before provider mutation and releases capacity on failure", () => {
    const reservations = Array.from({ length: 30 }, () => reserveCodexSessionLive());
    try { expect(() => reserveCodexSessionLive()).toThrow(/30 turns/); }
    finally { reservations.forEach((reservation) => reservation.dispose()); }
    const reservation = reserveCodexSessionLive();
    reservation.dispose();
    reservation.dispose();
  });
});
