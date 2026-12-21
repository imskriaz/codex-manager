import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ summary: vi.fn(), messages: vi.fn() }));
vi.mock('../src/services/codexSessionResume', async importActual => ({
  ...await importActual<typeof import('../src/services/codexSessionResume')>(),
  resolveCodexHome: () => 'question-fixture',
  readCodexCliSessionSummary: mocks.summary,
  readCodexCliSessionMessages: mocks.messages
}));
import { WebDashboardServer } from '../src/services/webDashboardServer';
import { CodexSessionTranscriptMissingError } from '../src/services/codexSessionResume';

const busy = '11111111-1111-4111-8111-111111111111';
const healthy = '22222222-2222-4222-8222-222222222222';
type QuestionHost = {
  scheduleQuestionPush(filename: string): void;
  questionPushTimer?: NodeJS.Timeout;
  questionPushSessions: Set<string>;
  questionPushRetry: Map<string, { attempts: number; at: number }>;
  peerStopped: boolean;
  notifyAsyncQuestions: ReturnType<typeof vi.fn>;
};
let host: QuestionHost;
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks();
  mocks.summary.mockResolvedValue(undefined);
  mocks.messages.mockResolvedValue([]);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  host = Object.assign(Object.create(WebDashboardServer.prototype), {
    pushWatching: true, emailWatching: false, peerStopped: false,
    questionPushDueAt: 0, questionPushRunning: false,
    questionPushSessions: new Set<string>(), questionPushRetry: new Map(), questionHistoryReads: new Map(),
    notifyAsyncQuestions: vi.fn()
  }) as QuestionHost;
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('stops retrying a missing transcript until a new filesystem event and uses only local history', async () => {
  mocks.messages.mockRejectedValue(new CodexSessionTranscriptMissingError());
  host.scheduleQuestionPush(`${busy}.jsonl`);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(mocks.messages).toHaveBeenCalledTimes(3);
  expect(mocks.messages).toHaveBeenCalledWith(busy, 'question-fixture', true);
  expect(host.questionPushSessions.size).toBe(0);
  expect(console.warn).not.toHaveBeenCalled();
  mocks.messages.mockResolvedValue([]);
  host.scheduleQuestionPush(`${busy}.jsonl`);
  await vi.advanceTimersByTimeAsync(1500);
  expect(host.notifyAsyncQuestions).toHaveBeenCalledWith(busy, []);
});

it('backs off unreadable question history and recovers without another filesystem event', async () => {
  mocks.messages.mockRejectedValueOnce(new Error('File is busy')).mockResolvedValueOnce([]);
  host.scheduleQuestionPush(`${busy}.jsonl`);
  await vi.advanceTimersByTimeAsync(1500);
  expect(mocks.messages).toHaveBeenCalledTimes(1);
  expect(host.questionPushRetry.get(busy)?.attempts).toBe(1);
  host.scheduleQuestionPush(`${busy}.jsonl`);
  await vi.advanceTimersByTimeAsync(2999);
  expect(mocks.messages).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(mocks.messages).toHaveBeenCalledTimes(2);
  expect(host.notifyAsyncQuestions).toHaveBeenCalledWith(busy, []);
  expect(host.questionPushRetry.size).toBe(0);
  expect(host.questionPushSessions.size).toBe(0);
});

it('reuses a slow history read when the notification check retries', async () => {
  let finish!: (messages: []) => void;
  mocks.messages.mockReturnValueOnce(new Promise<[]>(resolve => { finish = resolve; }));
  host.scheduleQuestionPush(`${busy}.jsonl`);
  await vi.advanceTimersByTimeAsync(1500 + 5000 + 3000);
  expect(mocks.messages).toHaveBeenCalledOnce();
  expect(host.questionPushRetry.get(busy)?.attempts).toBe(1);
  finish([]);
  await vi.advanceTimersByTimeAsync(0);
  expect(host.notifyAsyncQuestions).toHaveBeenCalledWith(busy, []);
  expect(host.questionPushRetry.size).toBe(0);
});

it('checks another session promptly while a busy transcript is backing off', async () => {
  mocks.messages.mockImplementation(async id => { if (id === busy) throw new Error('File is busy'); return []; });
  host.scheduleQuestionPush(`${busy}.jsonl`);
  await vi.advanceTimersByTimeAsync(1500 + 3000 + 6000);
  expect(host.questionPushRetry.get(busy)?.attempts).toBe(3);
  host.scheduleQuestionPush(`${healthy}.jsonl`);
  await vi.advanceTimersByTimeAsync(1500);
  expect(host.notifyAsyncQuestions).toHaveBeenCalledWith(healthy, []);
  expect(mocks.messages.mock.calls.filter(([id]) => id === busy)).toHaveLength(3);
});

it('does not starve a check when the same transcript changes continuously', async () => {
  host.scheduleQuestionPush(`${healthy}.jsonl`);
  await vi.advanceTimersByTimeAsync(1000);
  host.scheduleQuestionPush(`${healthy}.jsonl`);
  await vi.advanceTimersByTimeAsync(500);
  expect(host.notifyAsyncQuestions).toHaveBeenCalledOnce();
});

it('does not restart reads after the host stops', async () => {
  mocks.messages.mockRejectedValue(new Error('File is busy'));
  host.scheduleQuestionPush(`${busy}.jsonl`);
  await vi.advanceTimersByTimeAsync(1500);
  host.peerStopped = true;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.messages).toHaveBeenCalledTimes(1);
});

it('caps repeated read failures at a one-minute cooldown', async () => {
  mocks.messages.mockRejectedValue(new Error('File is busy'));
  host.scheduleQuestionPush(`${busy}.jsonl`);
  for (const delay of [1500, 3000, 6000, 12000, 24000, 48000, 60000]) await vi.advanceTimersByTimeAsync(delay);
  expect(mocks.messages).toHaveBeenCalledTimes(7);
  expect(host.questionPushRetry.get(busy)).toEqual({ attempts: 6, at: Date.now() + 60_000 });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocks.messages).toHaveBeenCalledTimes(8);
});

it('keeps the background queue bounded while retaining retries already in the queue', async () => {
  mocks.messages.mockRejectedValue(new Error('File is busy'));
  for (let index = 0; index < 140; index++) host.scheduleQuestionPush(`11111111-1111-4111-8111-${index.toString(16).padStart(12, '0')}.jsonl`);
  expect(host.questionPushSessions.size).toBe(128);
  await vi.advanceTimersByTimeAsync(1500);
  expect(mocks.messages).toHaveBeenCalledTimes(8);
  expect(host.questionPushSessions.size).toBe(128);
  expect(host.questionPushRetry.size).toBe(8);
});
