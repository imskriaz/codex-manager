import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AccountsRepository } from "../src/storage";
import { removeTestDirectory } from "./testFilesystem";

const { profile } = vi.hoisted(() => ({ profile: vi.fn() }));
vi.mock("../src/services/profile", () => ({ fetchRemoteAccountProfile: profile }));
const folders: string[] = [];
const repositories: AccountsRepository[] = [];
afterEach(async () => {
  for (const repo of repositories.splice(0)) repo.dispose();
  vi.restoreAllMocks();
  vi.useRealTimers();
  profile.mockReset();
  for (const folder of folders.splice(0)) await removeTestDirectory(folder);
});

function tokens(email: string) {
  const payload = { email, "https://api.openai.com/auth": { chatgpt_account_id: email } };
  const jwt = `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
  return { idToken: jwt, accessToken: jwt, refreshToken: "refresh", accountId: email };
}

async function repository() {
  const folder = await mkdtemp(join(tmpdir(), "manual-profile-"));
  folders.push(folder);
  const secrets = new Map<string, string>();
  const repo = new AccountsRepository({ secrets: {
    get: async (key: string) => secrets.get(key),
    store: async (key: string, value: string) => { secrets.set(key, value); },
    delete: async (key: string) => { secrets.delete(key); }
  } } as never, join(folder, "accounts-index.json"));
  await writeFile(repo.accountsIndexPath, JSON.stringify({ accounts: [] }));
  repositories.push(repo);
  return repo;
}

it("saves credentials and the index before making an optional profile request", async () => {
  const repo = await repository();
  let savedBeforeRequest: Promise<unknown> | undefined;
  profile.mockImplementation(() => {
    savedBeforeRequest = readFile(repo.accountsIndexPath, "utf8").then(raw => JSON.parse(raw).accounts);
    return new Promise(() => undefined);
  });
  const saved = await repo.upsertFromTokens(tokens("first@example.test"));
  await repo.flush();
  expect(saved.email).toBe("first@example.test");
  expect(profile.mock.calls[0]?.[1].signal.aborted).toBe(false);
  expect(await repo.getTokens(saved.id)).toMatchObject({ refreshToken: "refresh" });
  expect(await savedBeforeRequest).toEqual([expect.objectContaining({ id: saved.id })]);
  expect(JSON.parse(await readFile(repo.accountsIndexPath, "utf8")).accounts).toHaveLength(1);
});

it('keeps tags and favorites through account reauthorization', async () => {
  const repo = await repository(); profile.mockResolvedValue(undefined);
  const saved = await repo.upsertFromTokens(tokens('tagged@example.test'));
  await repo.setAccountTags(saved.id, ['Work']);
  await repo.setAccountQueuePriority(saved.id, true);
  await repo.upsertFromTokens(tokens(saved.email));
  await repo.flush();
  expect(await repo.getAccount(saved.id)).toMatchObject({ tags: ['Work'], queuePriority: true });
});

it("preserves account edits and additions made during a slow profile refresh", async () => {
  const repo = await repository();
  profile.mockResolvedValue(undefined);
  const first = await repo.upsertFromTokens(tokens("first@example.test"));
  await repo.flush();
  let finish!: (value: object) => void;
  profile.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const refresh = repo.refreshAccountProfileMetadata(first.id);
  await vi.waitFor(() => expect(profile).toHaveBeenCalledTimes(2));
  await repo.setAccountQueuePriority(first.id, true);
  await repo.upsertFromTokens(tokens("second@example.test"));
  await repo.flush();
  finish({ accountName: "Workspace", accountId: first.accountId });
  await refresh;
  await repo.flush();
  expect(await repo.listAccounts()).toHaveLength(2);
  expect(await repo.getAccount(first.id)).toMatchObject({ queuePriority: true });
});

it("rejects a delayed profile result after the account credentials change", async () => {
  const repo = await repository();
  profile.mockResolvedValue(undefined);
  const first = await repo.upsertFromTokens(tokens("first@example.test"));
  await repo.flush();
  let finish!: (value: object) => void;
  profile.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const refresh = repo.refreshAccountProfileMetadata(first.id);
  const checked = expect(refresh).rejects.toThrow("account changed");
  await vi.waitFor(() => expect(profile).toHaveBeenCalledTimes(2));
  await repo.updateTokens(first.id, { ...tokens(first.email), refreshToken: "replacement" });
  finish({ accountName: "Outdated", accountId: first.accountId });
  await checked;
  await repo.flush();
  expect((await repo.getAccount(first.id))?.accountName).not.toBe("Outdated");
});

it("saves quota before optional profile work and preserves newer quota and account edits", async () => {
  const repo = await repository();
  profile.mockResolvedValue(undefined);
  const first = await repo.upsertFromTokens(tokens("first@example.test"));
  await repo.flush();
  let finish!: (value: object) => void;
  profile.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const refresh = repo.updateQuota(first.id, { hourlyPercentage: 75, hourlyWindowPresent: true, hourlyWindowMinutes: 300,
    hourlyResetTime: Math.floor(Date.now() / 1000) + 300 });
  await refresh;
  expect(await repo.getAccount(first.id)).toMatchObject({ quotaSummary: { hourlyPercentage: 75 } });
  await vi.waitFor(() => expect(profile).toHaveBeenCalledTimes(2));
  await repo.setAccountQueuePriority(first.id, true);
  await repo.upsertFromTokens(tokens("second@example.test"));
  await repo.flush();
  finish({ accountName: "Workspace", accountId: first.accountId, planType: "free" });
  await vi.waitFor(async () => expect(await repo.getAccount(first.id)).toMatchObject({ accountName: "Workspace" }));
  expect(await repo.listAccounts()).toHaveLength(2);
  expect(await repo.getAccount(first.id)).toMatchObject({ queuePriority: true, quotaSummary: { hourlyPercentage: 75 } });
});

it('finishes a slow optional profile in the background without warning or losing account edits', async () => {
  const repo = await repository();
  let finish!: (value: object) => void;
  profile.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const saved = await repo.upsertFromTokens(tokens('slow@example.test'));
  expect(profile.mock.calls[0][1].signal.aborted).toBe(false);
  await repo.setAccountQueuePriority(saved.id, true);
  finish({ accountName: 'Late workspace', accountId: saved.accountId });
  await vi.waitFor(async () => expect(await repo.getAccount(saved.id)).toMatchObject({ accountName: 'Late workspace', queuePriority: true }));
});

it.each(['credentials', 'removed', 'newer profile', 'disposed'])('discards deferred profile after %s changes', async change => {
  const repo = await repository();
  let finish!: (value: object) => void;
  profile.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const saved = await repo.upsertFromTokens(tokens('late@example.test'));
  if (change === 'credentials') await repo.updateTokens(saved.id, { ...tokens(saved.email), refreshToken: 'replacement' });
  if (change === 'removed') await repo.removeAccount(saved.id);
  if (change === 'newer profile') {
    profile.mockResolvedValueOnce({ accountName: 'Newest workspace', accountId: saved.accountId, requestStartedAt: Date.now() + 1000 });
    await repo.refreshAccountProfileMetadata(saved.id);
  }
  if (change === 'disposed') repo.dispose();
  finish({ accountName: 'Stale workspace', accountId: saved.accountId });
  await new Promise(resolve => setTimeout(resolve, 50));
  if (change !== 'disposed') expect((await repo.getAccount(saved.id))?.accountName).not.toBe('Stale workspace');
  expect(profile.mock.calls[0][1].signal.aborted).toBe(true);
});

it('bounds stalled optional requests and preserves the saved account on timeout', async () => {
  const repo = await repository();
  profile.mockResolvedValueOnce(undefined);
  const saved = await repo.upsertFromTokens(tokens('timeout@example.test'));
  await repo.flush();
  profile.mockReturnValueOnce(new Promise(() => undefined));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.useFakeTimers();
  const work = (repo as unknown as { readOptionalAccountProfile(value: ReturnType<typeof tokens>): Promise<unknown> })
    .readOptionalAccountProfile({ ...tokens(saved.email), refreshToken: "independent-request" });
  await vi.advanceTimersByTimeAsync(0);
  expect(profile.mock.calls[1][1].signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(30_000);
  await expect(work).resolves.toBeUndefined();
  expect(profile.mock.calls[1][1].signal.aborted).toBe(true);
  expect(warn).toHaveBeenCalledOnce();
  vi.useRealTimers();
  expect(await repo.getAccount(saved.id)).toMatchObject({ email: saved.email });
});

it('retains local saves on an optional network failure without a dashboard warning', async () => {
  const { subscribeDashboardRealtime } = await import('../src/services/dashboardRealtime');
  const notices: unknown[] = [];
  const off = subscribeDashboardRealtime(message => { if (message.type === 'dashboard:notice') notices.push(message); });
  const repo = await repository();
  profile.mockRejectedValueOnce(new Error('offline'));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    const saved = await repo.upsertFromTokens(tokens('offline@example.test'));
    expect(await repo.getTokens(saved.id)).toBeDefined();
    expect(notices).toEqual([]);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
  } finally { off(); }
});
