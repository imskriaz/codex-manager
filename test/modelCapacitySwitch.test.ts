import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as vscode from 'vscode';
import * as operations from '../src/utils/crossWindowOperations';
import type { AccountsRepository } from '../src/storage';
import type { DashboardCodexSessionLiveState } from '../src/domain/dashboard/types';
const mocks = vi.hoisted(() => ({ records: new Map<string, unknown>(), config: {} as Record<string, unknown>, account: 'active', home: 'D:/home', failStorage: false, failTagLedger: false, running: vi.fn(), live: vi.fn(), switch: vi.fn(), inspect: vi.fn(), recent: vi.fn(), observe: vi.fn() }));
vi.mock('../src/storage/sqliteState', () => ({ isSqliteBusy: (error: { errcode?: number }) => error?.errcode === 5, getSqliteStateStore: () => ({ get: (n: string, k: string) => mocks.records.get(n + k), keys: (n: string) => [...mocks.records.keys()].filter(key => key.startsWith(n + '[')).map(key => key.slice(n.length)), set: (n: string, k: string, value: unknown) => { if (mocks.failStorage || mocks.failTagLedger && n === 'model-capacity-tags') throw Error('Storage full'); mocks.records.set(n + k, structuredClone(value)); } }) }));
vi.mock('../src/infrastructure/config/extensionSettings', async original => ({ ...await original<typeof import('../src/infrastructure/config/extensionSettings')>(), getCodexManagerConfiguration: () => ({ get: (key: string, fallback: unknown) => mocks.config[key] ?? fallback }) }));
const recordedAccount = vi.hoisted(() => vi.fn<() => string | undefined>());
vi.mock('../src/storage/sqliteCapacityHistory', () => ({ pruneCapacityHistory: vi.fn(), recordCapacityFailure: vi.fn() }));
import { recordCapacityFailure } from '../src/storage/sqliteCapacityHistory';
vi.mock('../src/services/sessionRecording', () => ({ captureSessionAccount: () => mocks.account, readRecordedSessionAccount: recordedAccount }));
vi.mock('../src/services/codexSessionResume', () => ({ resolveCodexHome: () => mocks.home, readRunningCodexSessionIds: mocks.running, onDidInspectRunningCodexSessions: mocks.inspect, readRecentRunningCodexSessionIds: mocks.recent, observeRunningCodexSession: mocks.observe }));
vi.mock('../src/services/codexSessionLive', () => ({ listCodexSessionLiveStates: mocks.live }));
vi.mock('../src/application/accounts/quota', () => ({ maybeAutoSwitchForActiveQuota: mocks.switch }));
import { CAPACITY_TAG_TTL_MS, clearModelCapacityTags, countModelCapacityOutcome, isCapacityTagExpired, registerModelCapacitySwitch } from '../src/services/modelCapacitySwitch';
import { fireSqliteConfigurationChanges } from '../src/storage/configurationEvents';
import { publishDashboardRealtime, subscribeDashboardRealtime } from '../src/services/dashboardRealtime';

let repo: { listAccounts: ReturnType<typeof vi.fn>; setAccountTags: ReturnType<typeof vi.fn> }, registration: ReturnType<typeof registerModelCapacitySwitch>;
let tags: string[], notices: string[], stopNotices: () => void;
const snapshot = (id: string, patch: Partial<DashboardCodexSessionLiveState> = {}): DashboardCodexSessionLiveState => ({ sessionId: id, streamId: id, turnId: id, updatedAt: Date.now(), sequence: 1, status: 'failed', error: 'Selected model is at capacity', messages: [], ...patch });
const emit = (state: DashboardCodexSessionLiveState) => publishDashboardRealtime({ type: 'dashboard:codex-session-live', state });
const flush = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };
const ledger = () => mocks.records.get('model-capacity' + JSON.stringify([mocks.home, mocks.account])) as { count: number } | undefined;
beforeEach(() => {
  vi.mocked(recordCapacityFailure).mockClear();
  recordedAccount.mockReset();
  mocks.records.clear(); mocks.config = {}; mocks.account = 'active'; mocks.home = 'D:/home'; mocks.failStorage = false; mocks.failTagLedger = false;
  mocks.running.mockReset().mockResolvedValue([]); mocks.live.mockReset().mockReturnValue([]); mocks.switch.mockReset().mockResolvedValue(true);
  tags = ['Work']; notices = [];
  mocks.inspect.mockReset().mockReturnValue({ dispose: vi.fn() }); mocks.recent.mockReset().mockReturnValue([]); mocks.observe.mockReset();
  repo = { listAccounts: vi.fn(async () => [{ id: mocks.account, tags: [...tags] }]), setAccountTags: vi.fn(async (_id, next) => { tags = next; }) };
  registration = registerModelCapacitySwitch(repo as unknown as AccountsRepository, { refresh: vi.fn() }, () => true);
  stopNotices = subscribeDashboardRealtime(message => { if (message.type === 'dashboard:notice') notices.push(message.message); });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { registration.dispose(); stopNotices(); vi.restoreAllMocks(); vi.useRealTimers(); });

it('clears capacity tags and counters, keeps other tags and fences old retry events', async () => {
  emit(snapshot('before-clear')); await flush();
  tags.push('Capacity', 'C9', 'Customer');
  const result = await clearModelCapacityTags(repo as unknown as AccountsRepository);
  expect(result).toEqual({ cleared: 1, failed: 0, errors: [] });
  expect(tags).toEqual(['Work', 'Customer']);
  expect(ledger()?.count).toBe(0);
  emit(snapshot('before-clear')); await flush();
  expect(tags).toEqual(['Work', 'Customer']);
  expect(vi.mocked(recordCapacityFailure)).toHaveBeenCalled();
});
it('reports partial clear failures without clearing failed account counters', async () => {
  emit(snapshot('before-clear')); await flush();
  repo.setAccountTags.mockRejectedValue(new Error('Tags changed'));
  expect(await clearModelCapacityTags(repo as unknown as AccountsRepository)).toMatchObject({ cleared: 0, failed: 1, errors: ['Tags changed'] });
  expect(ledger()?.count).toBe(1); expect(tags).toContain('C1');
});
it('reports full storage instead of claiming capacity was cleared', async () => {
  mocks.failStorage = true;
  expect(await clearModelCapacityTags(repo as unknown as AccountsRepository)).toMatchObject({ cleared: 0, failed: 1, errors: ['Storage full'] });
});
it('records reconnect attempts without allowing them to trigger a switch', async () => {
  for (const attempt of [1, 2, 3]) { emit(snapshot('reconnect', { status: 'running', messages: [{ id: `retry-${attempt}`, kind: 'error', text: `model at capacity · Reconnecting ${attempt}/5`, status: 'inProgress' }] })); await flush(); }
  expect(vi.mocked(recordCapacityFailure)).toHaveBeenCalledTimes(3);
  expect(tags).toEqual(['Work']); expect(mocks.switch).not.toHaveBeenCalled();
});

it('counts consecutive failures across sessions once, preserves tags, and switches at the threshold', async () => {
  emit(snapshot('one')); await flush(); emit(snapshot('one', { streamId: 'mirrored-stream' })); await flush(); emit(snapshot('two')); await flush();
  expect(ledger()?.count).toBe(2); expect(mocks.switch).not.toHaveBeenCalled();
  emit(snapshot('three')); await flush();
  expect(ledger()?.count).toBe(3); expect(mocks.switch).toHaveBeenCalledOnce();
  expect(mocks.switch.mock.calls[0]?.[2]).toMatchObject({ modelCapacityAccountId: 'active' });
  expect(tags).toEqual(['Work', 'C3']); expect(repo.setAccountTags).toHaveBeenCalledTimes(3);
});
it('observes discovered native turns independently of Auto Resume and ignores another home', () => {
  mocks.config.autoResumeEnabled = false;
  mocks.recent.mockReturnValue(['native']);
  const inspect = mocks.inspect.mock.calls[0]![0];
  inspect('another-home'); expect(mocks.observe).not.toHaveBeenCalled();
  inspect(mocks.home); expect(mocks.observe).toHaveBeenCalledExactlyOnceWith({ id: 'native', title: 'native', status: 'running' });
});
it('uses structured capacity details when the top-level failure is generic', async () => {
  mocks.config.modelCapacityFailureCount = 1;
  emit(snapshot('structured', { error: 'Service unavailable', messages: [{ id: 'error', kind: 'error', text: 'Service unavailable', debug: '{"codexErrorInfo":"serverOverloaded"}', status: 'failed' }] }));
  await flush();
  expect(ledger()?.count).toBe(1);
  expect(mocks.switch).toHaveBeenCalledOnce();
  expect(tags).toContain('C1');
});
it('adds the existing Capacity tag for Codex revised capacity wording', async () => {
  mocks.config.modelCapacityFailureCount = 1;
  emit(snapshot('revised', { error: 'Selected model is at capacity. Please try a different model.' }));
  await flush();
  expect(tags).toContain('C1');
  expect(mocks.switch).toHaveBeenCalledOnce();
});
it('clears a managed Capacity tag after a successful turn and preserves a manual tag', async () => {
  mocks.config.modelCapacityFailureCount = 1;
  emit(snapshot('overloaded')); await flush();
  expect(tags).toEqual(['Work', 'C1']);
  emit(snapshot('success', { status: 'completed', error: undefined })); await flush();
  expect(tags).toEqual(['Work']);

  tags.push('Capacity');
  emit(snapshot('manual-tag')); await flush();
  emit(snapshot('another-success', { status: 'completed', error: undefined })); await flush();
  expect(tags).toEqual(['Work', 'Capacity']);
});
it('uses the recorded turn account and keeps quota rejections out of capacity recovery', async () => {
  mocks.config.modelCapacityFailureCount = 1;
  recordedAccount.mockReturnValueOnce('previous-account');
  emit(snapshot('old-account')); await flush();
  emit(snapshot('quota', { error: 'Usage limit reached', messages: [{ id: 'earlier-capacity', kind: 'error', text: 'Selected model is at capacity', status: 'inProgress' }] })); await flush();
  expect(mocks.switch).not.toHaveBeenCalled();
  expect(tags).toEqual(['Work']);
  expect(recordCapacityFailure).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'previous-account', JSON.stringify(['old-account','old-account']), expect.any(Number), 'Selected model is at capacity');
});
it('resets on success and other failures, and honors a configurable threshold', async () => {
  mocks.config.modelCapacityFailureCount = 2;
  emit(snapshot('one')); await flush(); emit(snapshot('ok', { status: 'completed', error: undefined })); await flush();
  expect(ledger()?.count).toBe(0);
  emit(snapshot('two')); await flush(); emit(snapshot('network', { error: 'Connection interrupted' })); await flush();
  expect(ledger()?.count).toBe(0);
  emit(snapshot('three')); await flush(); expect(mocks.switch).not.toHaveBeenCalled();
  emit(snapshot('four')); await flush(); expect(mocks.switch).toHaveBeenCalledOnce();
});
it('counts capacity failures even while another session is running', async () => {
  emit(snapshot('one')); await flush();
  mocks.running.mockResolvedValue(['other']); emit(snapshot('ignored')); await flush();
  expect(ledger()?.count).toBe(2); expect(tags).toContain('C2');
  emit(snapshot('ignored')); await flush(); expect(ledger()?.count).toBe(2);
  mocks.live.mockReturnValue([snapshot('other', { status: 'running' })]); emit(snapshot('also-ignored')); await flush();
  expect(ledger()?.count).toBe(3); expect(mocks.switch).toHaveBeenCalledOnce();
});
it.each(['autoSwitchEnabled', 'modelCapacityAutoSwitchEnabled'])('tags without switching with %s off', async key => {
  mocks.config[key] = false;
  for (const id of ['one', 'two', 'three']) { emit(snapshot(id)); await flush(); }
  expect(ledger()?.count).toBe(3); expect(mocks.switch).not.toHaveBeenCalled(); expect(tags).toEqual(['Work', 'C3']);
  expect(recordCapacityFailure).toHaveBeenCalledTimes(3);
});
it.each([true, false])('keeps history and applies the independent switch policy (%s) when tags are off', async switchEnabled => {
  mocks.config.modelCapacityTagsEnabled = false;
  mocks.config.modelCapacityAutoSwitchEnabled = switchEnabled;
  mocks.config.modelCapacityFailureCount = 1;
  emit(snapshot('without-tags')); await flush();
  expect(tags).toEqual(['Work']);
  expect(ledger()?.count).toBe(switchEnabled ? 1 : 0);
  expect(mocks.switch).toHaveBeenCalledTimes(switchEnabled ? 1 : 0);
  expect(recordCapacityFailure).toHaveBeenCalledOnce();
});
it('retries a busy history write for the original account without changing switch policy', async () => {
  vi.useFakeTimers();
  mocks.config.modelCapacityAutoSwitchEnabled = false;
  vi.mocked(recordCapacityFailure).mockImplementationOnce(() => { throw Object.assign(new Error('SQLite busy'), { errcode: 5 }); });
  emit(snapshot('busy'));
  mocks.account = 'new';
  await vi.advanceTimersByTimeAsync(250);
  expect(vi.mocked(recordCapacityFailure).mock.calls.map(call => call[1])).toEqual(['active', 'active']);
  expect(mocks.switch).not.toHaveBeenCalled();
});
it('recovers counts across restart without counting replayed terminal events', async () => {
  emit(snapshot('one')); await flush(); emit(snapshot('two')); await flush(); registration.dispose();
  registration = registerModelCapacitySwitch(repo as unknown as AccountsRepository, { refresh: vi.fn() }, () => true);
  emit(snapshot('two')); await flush(); expect(ledger()?.count).toBe(2);
  emit(snapshot('three')); await flush(); expect(mocks.switch).toHaveBeenCalledOnce();
});
it('rejects stale, remote, and old-account streams and resets on account changes', async () => {
  emit(snapshot('stale', { updatedAt: 1 })); emit(snapshot('remote', { deviceId: 'remote' }));
  emit(snapshot('old-stream', { status: 'running' })); mocks.account = 'new'; emit(snapshot('old-stream')); await flush();
  expect(ledger()).toBeUndefined();
  emit(snapshot('new')); await flush(); expect(ledger()?.count).toBe(1); expect(mocks.switch).not.toHaveBeenCalled();
});
it('retries a failed counter write without relying on optional session inspection', async () => {
  mocks.failStorage = true; emit(snapshot('disk')); await flush();
  mocks.failStorage = false; emit(snapshot('disk')); await flush();
  expect(ledger()?.count).toBe(1); expect(mocks.switch).not.toHaveBeenCalled();
  mocks.running.mockRejectedValueOnce(Error('Owner offline')); emit(snapshot('offline')); await flush();
  expect(ledger()?.count).toBe(2); expect(mocks.switch).not.toHaveBeenCalled(); expect(notices.length).toBe(1);
});
it('does not lose user tags on a conflict and reports a full tag list separately', async () => {
  mocks.config.modelCapacityFailureCount = 1;
  tags = Array.from({ length: 10 }, (_, i) => 'Tag' + i); repo.setAccountTags.mockRejectedValueOnce(Error('Use at most 10 tags'));
  emit(snapshot('full')); await flush(); expect(tags).toHaveLength(10); expect(notices.some(message => message.includes('Existing tags were kept'))).toBe(true);
});
it('retries a Capacity tag conflict without dropping a concurrent user tag', async () => {
  mocks.config.modelCapacityFailureCount = 1;
  repo.setAccountTags.mockImplementationOnce(async () => { tags.push('New'); throw Error('Tags changed in another window'); });
  emit(snapshot('race')); await flush(); expect(tags).toEqual(['Work', 'New', 'C1']);
});
it('keeps the Capacity flag when normal switch guards defer switching', async () => {
  mocks.config.modelCapacityFailureCount = 1; mocks.switch.mockResolvedValue(false);
  emit(snapshot('blocked')); await flush();
  expect(tags).toEqual(['Work','C1']); expect(mocks.switch).toHaveBeenCalledOnce();
  expect(notices.some(message=>message.includes('Automatic switching was deferred'))).toBe(true);
});
it('expires only auto-managed Capacity tags after one hour', () => {
  const now = 10_000_000;
  expect(isCapacityTagExpired(now - CAPACITY_TAG_TTL_MS, now)).toBe(true);
  expect(isCapacityTagExpired(now - CAPACITY_TAG_TTL_MS + 1, now)).toBe(false);
});
it('cancels the switch guard if another session starts during recovery', async () => {
  mocks.config.modelCapacityFailureCount = 1;
  emit(snapshot('failed')); await flush(); const guard = mocks.switch.mock.calls[0]?.[2].capacityStillNeeded;
  expect(guard()).toBe(true); emit(snapshot('another', { status: 'running' })); expect(guard()).toBe(false);
});
it('preserves the streak for ignored outcomes and rejects malformed persisted counters', () => {
  const state = countModelCapacityOutcome(undefined, 'a', 'one', true);
  expect(countModelCapacityOutcome(state, 'a', 'one', true)).toBe(state);
  expect(countModelCapacityOutcome(state, 'a', 'ignored', undefined).count).toBe(1);
  expect(countModelCapacityOutcome(state, 'b', 'new', true).count).toBe(1);
  expect(countModelCapacityOutcome({ accountId: 'a', count: NaN, seen: [] }, 'a', 'new', true).count).toBe(1);
});

it('keeps standalone capacity feedback quiet while tagging and switching normally', async () => {
  Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
  try {
    mocks.config.modelCapacityFailureCount = 1; mocks.switch.mockResolvedValue(false);
    emit(snapshot('node-capacity')); await flush();
    expect(tags).toEqual(['Work', 'C1']); expect(mocks.switch).toHaveBeenCalledOnce();
    expect(notices).toEqual([]);
  } finally { Reflect.deleteProperty(vscode.env, 'appHost'); }
});
it('does not add a permanent automatic Capacity tag when its expiry cannot be saved', async () => {
  mocks.config.modelCapacityFailureCount = 1; mocks.failTagLedger = true;
  emit(snapshot('full-expiry')); await flush();
  expect(tags).toEqual(['Work']); expect(repo.setAccountTags).not.toHaveBeenCalled();
  expect(mocks.switch).toHaveBeenCalledOnce();
});
it('defers expiry for a foreign account and removes only Capacity after ownership returns', async () => {
  registration.dispose(); tags = ['Work', 'Capacity'];
  const key = 'model-capacity-tags' + JSON.stringify([mocks.home]);
  mocks.records.set(key, { active: Date.now() - CAPACITY_TAG_TTL_MS });
  registration = registerModelCapacitySwitch(repo as unknown as AccountsRepository, { refresh: vi.fn() }, () => false);
  await flush(); expect(tags).toEqual(['Work', 'Capacity']); expect(mocks.records.get(key)).toHaveProperty('active');
  registration.dispose();
  registration = registerModelCapacitySwitch(repo as unknown as AccountsRepository, { refresh: vi.fn() }, () => true);
  await flush(); expect(tags).toEqual(['Work']); expect(mocks.records.get(key)).toEqual({});
});
it('does not count or tag an old account when activation changes before queued work', async () => {
  emit(snapshot('old-account')); mocks.account = 'new'; await flush();
  expect(ledger()).toBeUndefined(); expect(repo.setAccountTags).not.toHaveBeenCalled(); expect(mocks.switch).not.toHaveBeenCalled();
});

it('counts a terminal capacity failure once after any number of reconnects', async () => {
  mocks.config.modelCapacityFailureCount = 2;
  const retry = (id: string) => snapshot('turn', { status: 'running', error: undefined, messages: [{ id, kind: 'error', text: 'Model at capacity · Retrying...', status: 'inProgress' }] });
  emit(retry('retry-1')); await flush();
  expect(tags).toEqual(['Work']); expect(mocks.switch).not.toHaveBeenCalled();
  emit(retry('retry-1')); await flush(); expect(ledger()).toBeUndefined();
  emit(retry('retry-2')); await flush();
  expect(tags).toEqual(['Work']); expect(mocks.switch).not.toHaveBeenCalled();
  emit(snapshot('turn', { status: 'disconnected' })); await flush();
  emit(snapshot('turn')); await flush(); expect(ledger()?.count).toBe(1);
  emit(snapshot('second')); await flush(); expect(mocks.switch).toHaveBeenCalledOnce();
});

it('keeps a recovered reconnect out of terminal capacity tags', async () => {
  emit(snapshot('turn', { status: 'running', error: undefined, messages: [{ id: 'retry', kind: 'error', text: 'Model at capacity', status: 'inProgress' }] })); await flush();
  expect(tags).toEqual(['Work']);
  emit(snapshot('turn', { status: 'completed', error: undefined })); await flush();
  expect(tags).toEqual(['Work']); expect(ledger()?.count).toBe(0);
});

it('does not authorize a switch from older counts that mixed retries with failures', async () => {
  mocks.config.modelCapacityFailureCount = 2;
  const key = 'model-capacity' + JSON.stringify([mocks.home, mocks.account]);
  mocks.records.set(key, { accountId: 'active', count: 3, failures: [Date.now(), Date.now(), Date.now()], seen: ['legacy', JSON.stringify(['turn', 'turn'])], retrying: [JSON.stringify(['turn', 'turn'])] });
  fireSqliteConfigurationChanges(['modelCapacityFailureCount']); await flush();
  expect(mocks.switch).not.toHaveBeenCalled();
  emit(snapshot('turn')); await flush();
  expect(ledger()?.count).toBe(1); expect(mocks.switch).not.toHaveBeenCalled();
  emit(snapshot('new-terminal')); await flush();
  expect(ledger()?.count).toBe(2); expect(mocks.switch).toHaveBeenCalledOnce();
});

it('applies a shortened cooldown to persisted tags immediately', async () => {
  emit(snapshot('one')); await flush();
  vi.useFakeTimers(); vi.setSystemTime(Date.now() + 10 * 60_000);
  mocks.config.modelCapacityCooldownMinutes = 5;
  fireSqliteConfigurationChanges(['modelCapacityCooldownMinutes']); await flush();
  expect(tags).toEqual(['Work']); expect(ledger()?.count).toBe(0);
});
it('leaves expiry untouched while the capacity operation lease is busy', async () => {
  registration.dispose(); tags = ['Work', 'Capacity'];
  const key = 'model-capacity-tags' + JSON.stringify([mocks.home]);
  const saved = { active: Date.now() - CAPACITY_TAG_TTL_MS };
  mocks.records.set(key, saved);
  const lease = vi.spyOn(operations, 'runCrossWindowExclusive').mockRejectedValueOnce(new Error('Capacity selection owns the lease'));
  registration = registerModelCapacitySwitch(repo as unknown as AccountsRepository, { refresh: vi.fn() }, () => true);
  await flush();
  expect(lease).toHaveBeenCalledWith(`model-capacity:${mocks.home}`, 'Expire Capacity tags', expect.any(Function), { background: true });
  expect(tags).toEqual(['Work', 'Capacity']); expect(mocks.records.get(key)).toEqual(saved);
  expect(repo.setAccountTags).not.toHaveBeenCalled();
});

it('expires individual failures from the one-hour window while preserving duplicate protection', () => {
  vi.useFakeTimers(); vi.setSystemTime(10_000_000);
  const first = countModelCapacityOutcome(undefined, 'a', 'one', true);
  vi.advanceTimersByTime(30 * 60_000);
  const second = countModelCapacityOutcome(first, 'a', 'two', true);
  expect(second.count).toBe(2);
  vi.advanceTimersByTime(30 * 60_000);
  const third = countModelCapacityOutcome(second, 'a', 'three', true);
  expect(third.count).toBe(2);
  expect(countModelCapacityOutcome(third, 'a', 'one', true)).toBe(third);
  vi.advanceTimersByTime(CAPACITY_TAG_TTL_MS);
  expect(countModelCapacityOutcome(third, 'a', 'ignored', undefined).count).toBe(0);
});
it('clears the persisted counter and numbered tag after an hour across restart', async () => {
  emit(snapshot('one')); await flush();
  expect(tags).toEqual(['Work', 'C1']);
  registration.dispose();
  const now = Date.now(); vi.useFakeTimers(); vi.setSystemTime(now + CAPACITY_TAG_TTL_MS);
  registration = registerModelCapacitySwitch(repo as unknown as AccountsRepository, { refresh: vi.fn() }, () => true);
  await flush();
  expect(tags).toEqual(['Work']); expect(ledger()?.count).toBe(0);
});
it('switches when the saved count exceeds a lowered threshold', async () => {
  mocks.config.modelCapacityFailureCount = 10;
  emit(snapshot('one')); await flush(); emit(snapshot('two')); await flush();
  expect(tags).toEqual(['Work', 'C2']); expect(mocks.switch).not.toHaveBeenCalled();
  mocks.config.modelCapacityFailureCount = 1;
  fireSqliteConfigurationChanges(['modelCapacityFailureCount']); await flush();
  expect(tags).toEqual(['Work', 'C2']); expect(mocks.switch).toHaveBeenCalledOnce();
});

it('preserves manual Capacity alongside managed numbered tags during updates and expiry', async () => {
  emit(snapshot('one')); await flush(); tags.push('Capacity');
  emit(snapshot('two')); await flush();
  expect(tags).toEqual(['Work', 'Capacity', 'C2']);
  registration.dispose(); vi.useFakeTimers(); vi.setSystemTime(Date.now() + CAPACITY_TAG_TTL_MS);
  registration = registerModelCapacitySwitch(repo as unknown as AccountsRepository, { refresh: vi.fn() }, () => true);
  await flush(); expect(tags).toEqual(['Work', 'Capacity']); expect(ledger()?.count).toBe(0);
});
it('expires a saved count even when automatic tag storage failed', async () => {
  mocks.failTagLedger = true; emit(snapshot('one')); await flush();
  expect(ledger()?.count).toBe(1); expect(tags).toEqual(['Work']);
  registration.dispose(); mocks.failTagLedger = false; vi.useFakeTimers(); vi.setSystemTime(Date.now() + CAPACITY_TAG_TTL_MS);
  registration = registerModelCapacitySwitch(repo as unknown as AccountsRepository, { refresh: vi.fn() }, () => true);
  await flush(); expect(ledger()?.count).toBe(0); expect(tags).toEqual(['Work']);
});

it.each(['C2', 'c2'])('does not claim an existing manual numbered target tag %s', async manual => {
  emit(snapshot('one')); await flush(); tags.push(manual);
  emit(snapshot('two')); await flush(); expect(tags).toEqual(['Work', manual]);
  registration.dispose(); vi.useFakeTimers(); vi.setSystemTime(Date.now() + CAPACITY_TAG_TTL_MS);
  registration = registerModelCapacitySwitch(repo as unknown as AccountsRepository, { refresh: vi.fn() }, () => true);
  await flush(); expect(tags).toEqual(['Work', manual]); expect(ledger()?.count).toBe(0);
});
it('preserves a manual numbered target when pruning a rolling count', async () => {
  vi.useFakeTimers(); const now = Date.now(); vi.setSystemTime(now);
  emit(snapshot('one')); await flush(); vi.setSystemTime(now + 30 * 60_000);
  emit(snapshot('two')); await flush(); tags.push('C1');
  registration.dispose(); vi.setSystemTime(now + CAPACITY_TAG_TTL_MS);
  registration = registerModelCapacitySwitch(repo as unknown as AccountsRepository, { refresh: vi.fn() }, () => true);
  await flush(); expect(tags).toEqual(['Work', 'C1']); expect(ledger()?.count).toBe(1);
});
