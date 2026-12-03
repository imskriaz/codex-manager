import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ execute: vi.fn(), get: vi.fn(), set: vi.fn(), running: vi.fn(), readTurn: vi.fn(), publish: vi.fn(), storage: true }));
vi.mock('node:child_process', () => {
  Object.assign(mocks.execute, { [Symbol.for('nodejs.util.promisify.custom')]: (...args: unknown[]) => new Promise((resolve, reject) => {
    mocks.execute(...args, (error: Error | null, stdout: string, stderr: string) => error ? reject(error) : resolve({ stdout, stderr }));
  }) });
  return { execFile: mocks.execute };
});
vi.mock('../src/storage/sqliteState', () => ({ getSqliteStateStore: () => mocks.storage ? { get: mocks.get, set: mocks.set } : undefined }));
vi.mock('../src/services/codexNativeSessionStatus', () => ({ readNativeCodexSessionRunning: mocks.running }));
vi.mock('../src/services/codexSessionResume', () => ({ readDesktopRecoveryTurn: mocks.readTurn, resolveCodexHome: () => 'C:\\home' }));
vi.mock('../src/services/dashboardRealtime', () => ({ publishDashboardRealtime: mocks.publish }));
vi.mock('../src/utils/crossWindowOperations', () => ({ runCrossWindowExclusive: (_key: string, _label: string, run: (signal: AbortSignal) => Promise<void>) => run(new AbortController().signal) }));
import { resumeDesktopConversation } from '../src/services/codexDesktopRecovery';

beforeEach(() => {
  vi.resetAllMocks(); mocks.storage = true;
  mocks.execute.mockImplementation((_file, args, _options, callback) => {
    const stdout = args.includes('-Command') ? 'C:\\Program Files\\WindowsApps\\OpenAI.Codex' : args.includes('--help') ? '--resume' : 'Queued message for thread';
    callback(null, stdout, '');
  });
  mocks.running.mockResolvedValue(true);
  mocks.readTurn.mockResolvedValue({ turnId: 'turn', status: 'completed', messages: [] });
});

it.skipIf(process.platform !== 'win32')('uses the desktop CLI and confirms the same owner without starting a private writer', async () => {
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
  mocks.running.mockResolvedValue(false);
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
