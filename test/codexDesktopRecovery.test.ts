import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ execute: vi.fn(), get: vi.fn(), set: vi.fn(), readTurn: vi.fn(), publish: vi.fn(), desktopCli: vi.fn(), storage: true }));
vi.mock('node:child_process', () => {
  Object.assign(mocks.execute, { [Symbol.for('nodejs.util.promisify.custom')]: (...args: unknown[]) => new Promise((resolve, reject) => {
    mocks.execute(...args, (error: Error | null, stdout: string, stderr: string) => error ? reject(error) : resolve({ stdout, stderr }));
  }) });
  return { execFile: mocks.execute };
});
vi.mock('../src/storage/sqliteState', () => ({ getSqliteStateStore: () => mocks.storage ? { get: mocks.get, set: mocks.set, transaction: (run: () => void) => run() } : undefined }));
vi.mock('../src/services/codexSessionResume', () => ({ readDesktopRecoveryTurn: mocks.readTurn, resolveCodexHome: () => 'C:\\home', toSessionLogRef: () => 'session-ref' }));
vi.mock('../src/services/dashboardRealtime', () => ({ publishDashboardRealtime: mocks.publish }));
vi.mock('node:timers/promises', () => ({ setTimeout: (ms: number) => new Promise(resolve => setTimeout(resolve, ms)) }));
vi.mock('../src/utils/persistentLog', () => ({ recordPersistentEvent: vi.fn() }));
vi.mock('../src/services/codexCliRuntime', () => ({ discoverWindowsDesktopCodexCli: mocks.desktopCli }));
vi.mock('../src/utils/crossWindowOperations', () => ({ runCrossWindowExclusive: (_key: string, _label: string, run: (signal: AbortSignal) => Promise<void>) => run(new AbortController().signal) }));
import { reconcileDesktopRecoveryDispatch, resumeDesktopConversation } from '../src/services/codexDesktopRecovery';

beforeEach(() => {
  vi.resetAllMocks(); mocks.storage = true;
  mocks.desktopCli.mockResolvedValue([]);
  mocks.execute.mockImplementation((_file, args, _options, callback) => {
    const stdout = args.includes('-Command') ? 'C:\\Program Files\\WindowsApps\\OpenAI.Codex' : args.includes('--help') ? '--resume' : 'Queued message for thread';
    callback(null, stdout, '');
  });
  const state = new Map();
  mocks.get.mockImplementation((_namespace, id) => state.get(id));
  mocks.set.mockImplementation((_namespace, id, value) => state.set(id, value));
  mocks.readTurn.mockResolvedValue({ turnId: 'turn', status: 'completed', messages: [] });
});

it.skipIf(process.platform !== 'win32')('checks interruption again just before queueing through the extracted Desktop CLI', async () => {
  const executable = 'C:\\Users\\fixture\\AppData\\Local\\OpenAI\\Codex\\bin\\version\\codex.exe';
  mocks.desktopCli.mockResolvedValue([executable]);
  const beforeDispatch = vi.fn(async () => 'running' as const);
  await expect(resumeDesktopConversation('C:\\home', 'session', 'Continue', undefined, beforeDispatch)).resolves.toBe('running');
  expect(mocks.execute).toHaveBeenCalledExactlyOnceWith(executable, ['queue', '--help'], expect.anything(), expect.any(Function));
  expect(beforeDispatch).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(mocks.set).not.toHaveBeenCalled();
});

it.skipIf(process.platform !== 'win32')('uses the desktop CLI and confirms the queued turn in its own journal', async () => {
  await resumeDesktopConversation('C:\\home', 'session', 'Continue');
  expect(mocks.execute).toHaveBeenLastCalledWith(expect.stringContaining('codex.exe'), ['queue', '--thread', 'session', '--message', 'Continue', '--resume'], expect.objectContaining({ env: expect.objectContaining({ CODEX_HOME: 'C:\\home' }) }), expect.any(Function));
  expect(mocks.set.mock.invocationCallOrder[0]).toBeLessThan(mocks.execute.mock.invocationCallOrder[2]!);
  await vi.waitFor(() => expect(mocks.set).toHaveBeenLastCalledWith('desktop-resume-dispatch', expect.any(String), undefined));
});

it.each(['pending', 'storage'])('does not dispatch when %s prevents durable deduplication', async scenario => {
  mocks.storage = scenario !== 'storage'; mocks.get.mockReturnValue(scenario === 'pending' ? {} : undefined);
  await expect(resumeDesktopConversation('C:\\home', 'session', 'Continue')).rejects.toThrow();
  expect(mocks.execute).not.toHaveBeenCalled();
});

it.skipIf(process.platform !== 'win32').each(['timeout', 'old-cli', 'storage-full'])('retains a dispatch or refuses to send after %s', async scenario => {
  if (scenario === 'storage-full') mocks.set.mockImplementation(() => { throw new Error('Storage full'); });
  mocks.execute.mockImplementation((_file, args, _options, callback) => {
    if (args.includes('-Command')) return callback(null, 'C:\\Program Files\\WindowsApps\\OpenAI.Codex', '');
    if (args.includes('--help')) return callback(null, scenario === 'old-cli' ? 'queue' : '--resume', '');
    if (scenario === 'timeout') return callback(new Error('Timeout'));
    callback(null, 'Queued', '');
  });
  await expect(resumeDesktopConversation('C:\\home', 'session', 'Continue')).rejects.toThrow();
  expect(mocks.set).not.toHaveBeenCalledWith('desktop-resume-dispatch', expect.any(String), undefined);
  if (['old-cli', 'storage-full'].includes(scenario)) expect(mocks.execute).toHaveBeenCalledTimes(2);
});

it('reconciles an existing completed dispatch without sending another prompt', async () => {
  mocks.get.mockReturnValue({ dispatchedAt: 123, prompt: 'Continue' });
  expect(await reconcileDesktopRecoveryDispatch('C:\\home', 'previous', undefined)).toBe('idle');
  expect(mocks.readTurn).toHaveBeenCalledWith('C:\\home', 'previous', 123, 'Continue');
  expect(mocks.set).toHaveBeenCalledWith('desktop-resume-dispatch', expect.any(String), undefined);
  expect(mocks.execute).not.toHaveBeenCalled();
});

it('clears a delivered dispatch superseded by a later turn and allows recovery to reassess', async () => {
  mocks.get.mockReturnValue({ dispatchedAt: 123, prompt: 'Continue' });
  mocks.readTurn.mockResolvedValue({ status: 'superseded' });
  expect(await reconcileDesktopRecoveryDispatch('C:\\home', 'previous')).toBe('superseded');
  expect(mocks.set).toHaveBeenCalledWith('desktop-resume-dispatch', expect.any(String), undefined);
  expect(mocks.execute).not.toHaveBeenCalled();
});

it('observes a verified desktop turn beyond the first confirmation deadline', async () => {
  vi.useFakeTimers();
  try {
    const identity = JSON.stringify([(await import('node:path')).resolve('C:\\home'), 'long-running']);
    mocks.set('desktop-resume-dispatch', identity, { dispatchedAt: 123, prompt: 'Continue' });
    mocks.readTurn.mockResolvedValue({ turnId: 'accepted', status: 'running', messages: [] });
    expect(await reconcileDesktopRecoveryDispatch('C:\\home', 'long-running')).toBe('running');
    expect(mocks.get('desktop-resume-dispatch', identity)).toMatchObject({ turnId: 'accepted' });
    await vi.advanceTimersByTimeAsync(121_000);
    const statuses = () => mocks.publish.mock.calls.map(([message]) => message.state?.status ?? message.type);
    expect(statuses()).toEqual(['running']);
    mocks.readTurn.mockResolvedValue({ turnId: 'accepted', status: 'completed', messages: [] });
    await vi.advanceTimersByTimeAsync(1_001);
    expect(statuses()).toEqual(['running', 'completed']);
    expect(mocks.get('desktop-resume-dispatch', identity)).toBeUndefined();
  } finally { vi.useRealTimers(); }
});

it.skipIf(process.platform !== 'win32')('retains an acknowledged queue request when the desktop turn has not started', async () => {
  mocks.readTurn.mockResolvedValue(undefined);
  await expect(resumeDesktopConversation('C:\\home', 'queued', 'Continue')).rejects.toThrow('start is unconfirmed');
  await expect(resumeDesktopConversation('C:\\home', 'queued', 'Continue')).rejects.toThrow('start is unconfirmed');
  expect(mocks.execute.mock.calls.filter(([, args]) => args.includes('--thread'))).toHaveLength(1);
  expect(mocks.set).not.toHaveBeenCalledWith('desktop-resume-dispatch', expect.any(String), undefined);
});
