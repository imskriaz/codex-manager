import { expect, it, vi } from 'vitest';
import { providerDashboardAccounts } from '../src/application/dashboard/providerAccounts';

const mocks = vi.hoisted(() => ({
  store: {},
  read: vi.fn(),
  list: vi.fn(),
  keep: vi.fn(async () => undefined),
  refresh: vi.fn()
}));

vi.mock('../src/infrastructure/config/extensionSettings', () => ({
  isRuntimeModuleEnabled: (provider: string) => provider === 'antigravity'
}));
vi.mock('../src/storage/sqliteState', () => ({ getSqliteStateStore: () => mocks.store }));
vi.mock('../src/storage/sqliteProviderAccounts', () => ({ listProviderAccounts: mocks.list }));
vi.mock('../src/services/apiAccounts', () => ({ activeApiAccount: () => undefined }));
vi.mock('../src/services/nativeLogins', () => ({ nativeProviderLabels: { claude: 'Claude', antigravity: 'Antigravity' } }));
vi.mock('../src/services/providerAccounts', () => ({
  nativeProviders: ['claude', 'antigravity'],
  readProviderAccounts: mocks.read,
  keepCurrentProviderLogin: mocks.keep,
  refreshDueProviderQuotas: mocks.refresh,
  providerAccountHasLogin: () => true,
  providerQuotaExhausted: () => false
}));

it('keeps current and saved Antigravity cards through a slow login check', async () => {
  const account = (id: string) => ({
    id, email: `${id}@example.test`, enabled: true, queuePriority: false, createdAt: 1, updatedAt: 1
  });
  const current = account('active');
  const backup = account('backup');
  const removed = account('removed');
  mocks.read.mockResolvedValueOnce({ accounts: [current, backup, removed], currentId: current.id });
  expect((await providerDashboardAccounts()).accounts.map(card => card.id)).toEqual(['active', 'backup', 'removed']);

  vi.useFakeTimers();
  try {
    mocks.read.mockReturnValueOnce(new Promise(() => {}));
    mocks.list.mockReturnValueOnce([current, backup]);
    const snapshot = providerDashboardAccounts();
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await snapshot).accounts.map(({ id, isActive }) => [id, isActive])).toEqual([['active', true], ['backup', false]]);
    expect(mocks.refresh).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
