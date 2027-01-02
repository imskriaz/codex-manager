import * as startupCheck from '../src/services/systemStartupCheck';
import * as proxyMapping from "../src/services/aiProxyModelMapping";
import * as fallbackCatalog from '../src/services/codexFallbackCatalog';
import * as runtimeSetup from '../src/services/workspaceRuntimes';
import * as teamSettingsRequest from "../src/services/teamSettingsRequest";
import { AlwaysOnlineServer } from '../src/services/alwaysOnlineServer';
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";
import type { DashboardActionContext } from "../src/presentation/dashboard/actionHandlers";
import * as usageHistory from "../src/services/dashboardUsageHistory";
import * as diagnostics from "../src/utils/persistentLog";
import * as encryptedSync from "../src/services/encryptedSync";
import type { CodexManagerAccountRecord } from "../src/core/types";
import * as sessionEditors from "../src/services/codexSessionResume";
import * as sessionRecovery from "../src/services/codexSessionRecovery";
import { readNativeCodexSessionRunning } from '../src/services/codexNativeSessionStatus';
import * as workspaceTools from "../src/services/workspaceTools";
import * as workspaceProjects from "../src/services/workspaceProjects";
import * as autoResume from "../src/services/codexSessionAutoResume";
import * as apiTokens from '../src/services/dashboardApiToken';
import { readApiProxyHistory, startApiProxyLog } from '../src/services/aiProxyHistory';
import * as capacityHistory from '../src/storage/sqliteCapacityHistory';
import * as sqliteState from '../src/storage/sqliteState';

const { consumeResetCreditMock, fetchResetCreditsMock, refreshQuotaMock } = vi.hoisted(() => ({
  consumeResetCreditMock: vi.fn().mockResolvedValue(undefined),
  fetchResetCreditsMock: vi.fn(),
  refreshQuotaMock: vi.fn()
}));
const { unloadAuthFileMock } = vi.hoisted(() => ({
  unloadAuthFileMock: vi.fn()
}));
const { archiveSessionMock } = vi.hoisted(() => ({ archiveSessionMock: vi.fn() }));
const { readCodexCliSessionsMock, readCodexCliSessionSummaryMock, readCodexCliSessionMessagesMock, sendCodexCliSessionMessageMock, steerCodexCliSessionTurnMock } = vi.hoisted(
  () => ({
    readCodexCliSessionsMock: vi.fn(),
    readCodexCliSessionSummaryMock: vi.fn(),
    readCodexCliSessionMessagesMock: vi.fn(),
    sendCodexCliSessionMessageMock: vi.fn(),
    steerCodexCliSessionTurnMock: vi.fn()
  })
);

vi.mock("../src/services/quota", async () => {
  const actual = await vi.importActual<typeof import("../src/services/quota")>("../src/services/quota");
  return {
    ...actual,
    consumeResetCredit: consumeResetCreditMock,
    fetchResetCredits: fetchResetCreditsMock,
    refreshQuota: refreshQuotaMock
  };
});

vi.mock("../src/codex", async () => {
  const actual = await vi.importActual<typeof import("../src/codex")>("../src/codex");
  return {
    ...actual,
    unloadAuthFile: unloadAuthFileMock
  };
});

vi.mock("../src/services/codexSessionResume", async () => {
  const actual = await vi.importActual<typeof import("../src/services/codexSessionResume")>(
    "../src/services/codexSessionResume"
  );
  return {
    ...actual,
    archiveCodexCliSession: archiveSessionMock,
    readCodexArchiveMaintenanceState: async (id: string) => { const session = await readCodexCliSessionSummaryMock(id); return session ? { archived: session.archived === true, status: session.status } : undefined; },
    readCodexCliSessions: readCodexCliSessionsMock,
    readCodexCliSessionSummary: readCodexCliSessionSummaryMock,
    readCodexCliSessionMessages: readCodexCliSessionMessagesMock,
    sendCodexCliSessionMessage: sendCodexCliSessionMessageMock,
    steerCodexCliSessionTurn: steerCodexCliSessionTurnMock
  };
});

import { executeDashboardActionMessage, isSafeExternalUrl, upsertCliSessionInList } from "../src/presentation/dashboard/actionHandlers";
import {
  CrossWindowOperationBusyError,
  CrossWindowOperationCoordinator,
  configureCrossWindowOperationCoordinator
} from "../src/utils/crossWindowOperations";
import { removeTestDirectory } from "./testFilesystem";
import { setCurrentWindowRuntimeAccountId } from "../src/presentation/workbench/windowRuntimeAccount";
import { APIError } from "../src/core/errors";

let operationDirectory: string;

beforeAll(async () => {
  operationDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "dashboard-actions-"));
  await configureCrossWindowOperationCoordinator(operationDirectory);
});

beforeEach(() => {
  vi.mocked(vscode.extensions.getExtension).mockReturnValue({ extensionPath: '/codex', isActive: true } as never);
  consumeResetCreditMock.mockReset().mockResolvedValue(undefined);
  fetchResetCreditsMock.mockReset();
  refreshQuotaMock.mockReset();
  unloadAuthFileMock.mockReset().mockResolvedValue(undefined);
  sendCodexCliSessionMessageMock.mockReset().mockImplementation(async options => { options.onStarted?.(); });
  steerCodexCliSessionTurnMock.mockReset().mockResolvedValue(undefined);
});

afterEach(() => { vi.restoreAllMocks(); });

it.each(['browser', 'webview'] as const)('returns runtime setup and installation failures to the initiating %s', async hostKind => {
  const setup = vi.spyOn(runtimeSetup, 'manageWorkspaceRuntime').mockResolvedValue({ provider: 'claude', available: true, enabled: true, message: 'Claude module enabled.' });
  const ctx = { ...createContext(), hostKind, authenticatedMasterAccess: true };
  const request = { type: 'dashboard:action', action: 'manageWorkspaceRuntime', requestId: 'runtime-setup', payload: { runtimeRequest: { provider: 'claude', operation: 'enable' } } } as const;
  expect(await executeDashboardActionMessage(ctx, request)).toMatchObject({ status: 'completed', payload: { workspaceRuntime: { enabled: true } } });
  expect(setup).toHaveBeenCalledWith('claude', 'enable');
  setup.mockRejectedValue(new Error('No disk space for Claude'));
  expect(await executeDashboardActionMessage(ctx, { ...request, requestId: 'retry-runtime' })).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('No disk space for Claude') });
});

it('does not let a browser session without master access install host runtimes', async () => {
  const setup = vi.spyOn(runtimeSetup, 'manageWorkspaceRuntime');
  expect(await executeDashboardActionMessage({ ...createContext(), hostKind: 'browser' }, { type: 'dashboard:action', action: 'manageWorkspaceRuntime', requestId: 'unauthorized-runtime', payload: { runtimeRequest: { provider: 'codex', operation: 'enable' } } })).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('master account') });
  expect(setup).not.toHaveBeenCalled();
});

it.each(['browser', 'webview'] as const)('returns fallback edits and model test failures to the initiating %s', async hostKind => {
  vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) => key === 'cliIntegrationEnabled' ? true : fallback } as never);
  const save = vi.spyOn(fallbackCatalog, 'saveCodexFallbackCatalog').mockResolvedValue('custom-model');
  const ctx = { ...createContext(), hostKind };
  const result = await executeDashboardActionMessage(ctx, { type: 'dashboard:action', action: 'manageCodexModels', requestId: 'save-fallback', payload: { codexModelRequest: { operation: 'save', ids: 'custom-model', expected: '' } } });
  expect(save).toHaveBeenCalledWith('custom-model', '');
  expect(result).toMatchObject({ status: 'completed', payload: { codexModels: { ids: 'custom-model' } } });
  vi.spyOn(sessionEditors, 'loadCodexModels').mockResolvedValue({ ids: 'custom-model\nnew-model', message: 'Loaded 1 model.' });
  const loaded = await executeDashboardActionMessage(ctx, { type: 'dashboard:action', action: 'manageCodexModels', requestId: 'load-fallback', payload: { codexModelRequest: { operation: 'load' } } });
  expect(loaded).toMatchObject({ status: 'completed', payload: { codexModels: { ids: 'custom-model\nnew-model' } } });
  vi.spyOn(sessionEditors, 'testCodexModel').mockRejectedValue(new Error('This account cannot use custom-model'));
  const failed = await executeDashboardActionMessage(ctx, { type: 'dashboard:action', action: 'manageCodexModels', requestId: 'test-fallback', payload: { codexModelRequest: { operation: 'test', model: 'custom-model' } } });
  expect(failed).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('This account cannot use custom-model') });
});

it.each(['browser', 'webview'] as const)('returns folder creation and its original failure to the initiating %s', async hostKind => {
  const create = vi.spyOn(workspaceProjects, 'createWorkspaceFolder').mockResolvedValue(path.join(operationDirectory, 'New folder'));
  const ctx = { ...createContext(), hostKind };
  const request = { type: 'dashboard:action', action: 'createWorkspaceFolder', requestId: 'new-folder', payload: { folderName: 'New folder', parentFolder: operationDirectory, automatic: true } } as const;
  expect(await executeDashboardActionMessage(ctx, request)).toMatchObject({ status: 'completed', payload: { workspaceFolder: path.join(operationDirectory, 'New folder') } });
  expect(create).toHaveBeenCalledWith('New folder', operationDirectory);
  create.mockRejectedValueOnce(new Error('EACCES: permission denied'));
  expect(await executeDashboardActionMessage(ctx, { ...request, requestId: 'folder-failure' })).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('EACCES: permission denied') });
});

it('reports startup verification success or the original error without waiting for account saves', async () => {
  const ctx = createContext();
  const flush = vi.fn(() => new Promise<void>(() => undefined));
  ctx.repo = { flush } as never;
  const enable = vi.spyOn(AlwaysOnlineServer.prototype, 'enableSystemStartup').mockResolvedValue(undefined);
  const request = { type: 'dashboard:action', action: 'enableSystemStartup', requestId: 'verify-startup' } as const;
  expect(await executeDashboardActionMessage(ctx, request)).toMatchObject({status:'completed',payload:{notice:{message:'System startup registration verified and enabled.'}}});
  expect(ctx.schedulePublishState).toHaveBeenCalled();
  enable.mockRejectedValueOnce(new Error('Access is denied'));
  expect(await executeDashboardActionMessage(ctx, {...request,requestId:'verify-denied'})).toMatchObject({status:'failed',errorMessage:expect.stringContaining('Access is denied')});
  expect(flush).not.toHaveBeenCalled();
});

afterAll(async () => {
  await removeTestDirectory(operationDirectory);
});

describe('proxy Codex model discovery', () => {
  it('clears proxy records immediately without model discovery or account flushes', async () => {
    startApiProxyLog('POST', '/v1/messages', 'clear-fixture');
    const discovery = vi.spyOn(sessionEditors, 'readCodexCliComposerConfig').mockImplementation(() => new Promise(() => undefined));
    const ctx = createContext();
    const flush = vi.fn(() => new Promise<void>(() => undefined));
    ctx.repo = { flush } as never;
    expect(await executeDashboardActionMessage(ctx, { type: 'dashboard:action', action: 'clearApiProxyLogs', requestId: 'clear-proxy-records' })).toMatchObject({ status: 'completed', payload: { apiProxy: { requests: [] }, notice: { message: 'Proxy request logs cleared.' } } });
    expect(readApiProxyHistory().requests).toEqual([]);
    expect(discovery).not.toHaveBeenCalled();
    expect(flush).not.toHaveBeenCalled();
  });
  it('saves mappings through the shared host action and returns confirmed routes', async () => {
    const mapping = { opus: 'gpt-test', sonnet: 'gpt-test', haiku: 'gpt-test', fable: 'gpt-test' };
    vi.spyOn(apiTokens, 'listDashboardApiTokens').mockResolvedValue([]);
    vi.spyOn(sessionEditors, 'readCodexCliComposerConfig').mockResolvedValue({ models: [{ id: 'gpt-test', label: 'GPT Test' }] } as never);
    const save = vi.spyOn(proxyMapping, 'saveClaudeProxyMapping').mockResolvedValue(mapping);
    const result = await executeDashboardActionMessage(createContext(), { type: 'dashboard:action', action: 'saveApiProxyModelMapping', requestId: 'save-mapping', payload: { claudeMapping: mapping } });
    expect(save).toHaveBeenCalledWith(expect.anything(), mapping, undefined, [], undefined, undefined, undefined);
    expect(result).toMatchObject({ status: 'completed', payload: { apiProxy: { claudeMapping: mapping } } });
    save.mockRejectedValueOnce(new Error('Mapping storage unavailable'));
    const failed = await executeDashboardActionMessage(createContext(), { type: 'dashboard:action', action: 'saveApiProxyModelMapping', requestId: 'failed-mapping', payload: { claudeMapping: mapping } });
    expect(failed).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('Mapping storage unavailable') });
  });
  it('saves a custom mapping before stalled optional discovery and reports its warning', async () => {
    vi.useFakeTimers();
    const mapping = { opus: 'custom-model', sonnet: 'custom-model', haiku: 'custom-model', fable: 'custom-model' };
    vi.spyOn(apiTokens, 'listDashboardApiTokens').mockResolvedValue([]);
    vi.spyOn(sessionEditors, 'readCodexCliComposerConfig').mockImplementation(() => new Promise(() => undefined));
    const save = vi.spyOn(proxyMapping, 'saveClaudeProxyMapping').mockResolvedValue(mapping);
    const pending = executeDashboardActionMessage(createContext(), { type: 'dashboard:action', action: 'saveApiProxyModelMapping', requestId: 'custom-mapping', payload: { claudeMapping: mapping } });
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledWith(expect.anything(), mapping, undefined, [], undefined, undefined, undefined);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await pending).toMatchObject({ status: 'completed', payload: { apiProxy: { claudeMapping: mapping, modelDiscoveryWarning: expect.stringContaining('Mapping saved') } } });
    vi.useRealTimers();
  });
  it('bounds a stalled catalogue read and returns a visible retry warning', async () => {
    vi.spyOn(apiTokens, 'listDashboardApiTokens').mockResolvedValue([]);
    const discovery = vi.spyOn(sessionEditors, 'readCodexCliComposerConfig').mockImplementation(() => new Promise(() => undefined));
    vi.useFakeTimers();
    try {
      const result = executeDashboardActionMessage(createContext(), { type: 'dashboard:action', action: 'listApiTokens', requestId: 'stalled-models' });
      await vi.waitFor(() => expect(discovery).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(8_001);
      expect(await result).toMatchObject({ status: 'completed', payload: {
        apiTokens: [], apiProxy: { models: [], modelDiscoveryWarning: 'Codex model discovery timed out. Refresh models to retry.' }
      } });
    } finally { vi.useRealTimers(); }
  });

  it('loads the session catalogue for existing keys without reading their secrets', async () => {
    vi.spyOn(apiTokens, 'listDashboardApiTokens').mockResolvedValue([{ id: 'existing', name: 'Existing key', permissions: ['aiProxy'], createdAt: 1 }]);
    const copy = vi.spyOn(apiTokens, 'copyDashboardApiToken');
    const config = vi.spyOn(sessionEditors, 'readCodexCliComposerConfig').mockResolvedValue({
      models: [{ id: 'gpt-test', label: 'GPT Test', reasoningEfforts: [] }], defaultSandboxMode: 'danger-full-access',
      modelDiscoveryWarning: 'Showing the saved catalog.'
    });
    const result = await executeDashboardActionMessage(createContext(), { type: 'dashboard:action', action: 'listApiTokens', requestId: 'existing-key-models' });
    expect(config).toHaveBeenCalledOnce();
    expect(config).toHaveBeenCalledWith(undefined, false, true);
    expect(copy).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'completed', payload: {
      apiTokens: [{ id: 'existing' }],
      apiProxy: { models: [{ id: 'gpt-test', name: 'GPT Test' }], modelDiscoveryWarning: 'Showing the saved catalog.' }
    } });
  });

  it('retains key access and exposes discovery errors for retry', async () => {
    vi.spyOn(apiTokens, 'listDashboardApiTokens').mockResolvedValue([]);
    vi.spyOn(sessionEditors, 'readCodexCliComposerConfig').mockRejectedValue(new Error('Codex is unavailable.'));
    const result = await executeDashboardActionMessage(createContext(), { type: 'dashboard:action', action: 'listApiTokens', requestId: 'failed-models' });
    expect(result).toMatchObject({ status: 'completed', payload: {
      apiTokens: [], apiProxy: { models: [], modelDiscoveryWarning: 'Codex is unavailable.' }
    } });
  });
});

describe("Team settings webview bridge", () => {
  it("skips email requests when Web Dashboard is off", async () => {
    const request = vi.spyOn(teamSettingsRequest, "requestLocalTeamSettings");
    const startLocalWebDashboard = vi.fn();
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind: "webview", startLocalWebDashboard }, {
      type: "dashboard:action", action: "teamSettingsRequest", requestId: "email-dashboard-off",
      payload: { teamSettingsRequest: { path: "/api/email/preferences", method: "GET" } }
    });
    expect(result).toMatchObject({ status: "failed", errorMessage: "Enable Web Dashboard in Modules settings first." });
    expect(startLocalWebDashboard).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it("waits for dashboard startup before sending a settings request", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback: unknown) => key === "webDashboardEnabled" ? true : fallback
    } as never);
    let finishStartup!: () => void;
    const started = new Promise<void>(resolve => { finishStartup = resolve; });
    const startLocalWebDashboard = vi.fn(() => started);
    const request = vi.spyOn(teamSettingsRequest, "requestLocalTeamSettings").mockResolvedValue({ available: false });
    const result = executeDashboardActionMessage({ ...createContext(), hostKind: "webview", startLocalWebDashboard }, {
      type: "dashboard:action", action: "teamSettingsRequest", requestId: "email-dashboard-start",
      payload: { teamSettingsRequest: { path: "/api/email/preferences", method: "GET" } }
    });
    await vi.waitFor(() => expect(startLocalWebDashboard).toHaveBeenCalledOnce());
    expect(request).not.toHaveBeenCalled();
    finishStartup();
    await expect(result).resolves.toMatchObject({ status: "completed", payload: { teamSettingsResponse: { available: false } } });
    expect(request).toHaveBeenCalledOnce();
  });

  it.each(["browser", "remote"])("denies %s callers before using local administrator access", async caller => {
    const request = vi.spyOn(teamSettingsRequest, "requestLocalTeamSettings");
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind: caller === "browser" ? "browser" : "webview" }, {
      type: "dashboard:action", action: "teamSettingsRequest", requestId: "team-settings-denied", payload: {
        ...(caller === "remote" ? { targetDeviceId: "other-system" } : {}),
        teamSettingsRequest: { path: "/api/office/users", method: "GET" }
      }
    });
    expect(result.status).toBe("failed");
    expect(request).not.toHaveBeenCalled();
  });
});

describe("manual Codex navigation and recovery", () => {
  it('refreshes standalone state on Reload without scheduling an editor restart', async () => {
    Object.defineProperty(vscode.env, 'appHost', { configurable: true, value: 'node' });
    try {
      const ctx = createContext();
      const syncActive = vi.fn().mockResolvedValue(undefined);
      ctx.repo = { syncActiveAccountFromAuthFile: syncActive, flush: vi.fn() } as never;
      const result = await executeDashboardActionMessage(ctx, { type: 'dashboard:action', action: 'reloadPrompt', requestId: 'node-reload', payload: { forceReload: true } });
      expect(syncActive).toHaveBeenCalledOnce();
      expect(ctx.publishState).toHaveBeenCalledWith(true);
      expect(result).toMatchObject({ status: 'completed', payload: { reloadScheduled: false, notice: { message: expect.stringContaining('Standalone') } } });
      expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith('workbench.action.reloadWindow');
    } finally { Reflect.deleteProperty(vscode.env, 'appHost'); }
  });
  it.each([true, false])('bulk saves the account reset permission and retains partial failures (%s)', async allowed => {
    const records = [{ id: 'one' }, { id: 'two' }];
    const save = vi.fn(async (id: string) => { if (id === 'two') throw new Error('Storage full'); });
    const ctx = { ...createContext(), repo: { getAccount: vi.fn(async id => records.find(record => record.id === id)), setAccountAutoResetAllowed: save } as never };
    const result = await executeDashboardActionMessage(ctx, { type: 'dashboard:action', action: 'batchSetAccountAutoResetAllowed', requestId: `bulk-reset-${allowed}`, payload: { accountIds: ['one', 'one', 'two', 'missing'], autoResetAllowed: allowed } });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenCalledWith('one', allowed);
    expect(result).toMatchObject({ status: 'completed', payload: { batchResult: { successCount: 1, failedCount: 2 }, notice: { level: 'warning', message: expect.stringContaining('Storage full') } } });
    expect((await executeDashboardActionMessage(ctx, { type: 'dashboard:action', action: 'batchSetAccountAutoResetAllowed', requestId: 'empty-reset', payload: { accountIds: [], autoResetAllowed: allowed } })).status).toBe('failed');
  });
  const id = "01a04882-d037-7a42-ad24-9afb61901181";
  const enableSessions = () => vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === "cliIntegrationEnabled" ? true : fallback } as never);
  it.each(['browser', 'webview'] as const)('acknowledges concurrent %s starts without waiting for optional discovery and deduplicates retries', async hostKind => {
    enableSessions();
    const summaries = new Map<string, { id: string; title: string; status: 'running'; projectPath: string }>();
    let release!: (value: string) => void;
    const first = new Promise<string>(resolve => { release = resolve; });
    const start = vi.spyOn(sessionEditors, 'startCodexCliSession').mockImplementation(async options => {
      const createdId = options.text === 'First' ? await first : 'second-created';
      summaries.set(createdId, { id: createdId, title: options.text, status: 'running', projectPath: 'D:/project' });
      return createdId;
    });
    vi.spyOn(sessionEditors, 'readNewCodexCliSessionSummary').mockImplementation(id => summaries.get(id));
    readCodexCliSessionMessagesMock.mockReset().mockImplementation(() => new Promise(() => undefined));
    readCodexCliSessionsMock.mockReset().mockImplementation(() => new Promise(() => undefined));
    const ctx = { ...createContext(), hostKind };
    const request = { type: 'dashboard:action' as const, action: 'startCodexCliSession' as const, requestId: 'first-start', payload: { text: 'First', projectPath: 'D:/project' } };
    const pending = executeDashboardActionMessage(ctx, request);
    const duplicate = executeDashboardActionMessage(ctx, request);
    try {
      const result = await executeDashboardActionMessage(ctx, { ...request, requestId: 'second-start', payload: { ...request.payload, text: 'Second' } });
      expect(result).toMatchObject({ status: 'completed', payload: { cliSession: { id: 'second-created' }, cliSessionMessages: [{ role: 'user', text: 'Second' }] } });
      expect(start).toHaveBeenCalledTimes(2);
      expect(readCodexCliSessionMessagesMock).not.toHaveBeenCalled();
      expect(readCodexCliSessionsMock).not.toHaveBeenCalled();
    } finally { release('first-created'); }
    expect((await pending).status).toBe('completed');
    expect((await duplicate).status).toBe('completed');
    expect(start).toHaveBeenCalledTimes(2);
  });
  it("opens the official Codex panel from the More action", async () => {
    enableSessions();
    const open = vi.spyOn(sessionEditors, "openNewCodexWebview").mockResolvedValue(undefined);
    const result = await executeDashboardActionMessage(createContext(), { type: "dashboard:action", requestId: "more-codex", action: "openNewCodexWebview" });
    expect(result.status).toBe("completed");
    expect(open).toHaveBeenCalledOnce();
  });
  it('deletes a confirmed idle goal, keeps its conversation and reports failures', async () => {
    enableSessions();
    readCodexCliSessionSummaryMock.mockResolvedValue({ id, title: 'Goal task', status: 'idle', goal: { objective: 'Finish work', status: 'active' } });
    const clear = vi.spyOn(sessionEditors, 'clearCodexSessionGoal').mockResolvedValue(undefined);
    const request = { type: 'dashboard:action' as const, requestId: 'clear-goal', action: 'setCodexSessionGoalStatus' as const, payload: { sessionId: id, goalStatus: 'clear' as const, confirmed: true } };
    expect(await executeDashboardActionMessage(createContext(), { ...request, requestId: 'unconfirmed', payload: { ...request.payload, confirmed: false } })).toMatchObject({status:'failed'});
    expect(clear).not.toHaveBeenCalled();
    expect(await executeDashboardActionMessage(createContext(), request)).toMatchObject({status:'completed',payload:{cliSession:{id,goal:null},notice:{message:'Goal deleted. Conversation kept.'}}});
    expect(clear).toHaveBeenCalledWith(id);
    clear.mockRejectedValueOnce(new Error('Goal storage unavailable'));
    expect(await executeDashboardActionMessage(createContext(), {...request,requestId:'failed-clear'})).toMatchObject({status:'failed',errorMessage:expect.stringContaining('Goal storage unavailable')});
    readCodexCliSessionSummaryMock.mockResolvedValue({ id, title:'Running',status:'running',goal:{objective:'Work',status:'active'} });
    expect(await executeDashboardActionMessage(createContext(), {...request,requestId:'running-clear'})).toMatchObject({status:'failed',errorMessage:expect.stringContaining('Stop')});
  });
  it("pauses a running goal from the browser and keeps the explicit result visible", async () => {
    enableSessions();
    readCodexCliSessionSummaryMock.mockResolvedValue({ id, title: "Goal task", status: "running", goal: { objective: "Finish work", status: "active" } });
    readCodexCliSessionsMock.mockReset().mockImplementation(() => new Promise(() => undefined));
    const update = vi.spyOn(sessionEditors, "setCodexSessionGoalStatus").mockResolvedValue(undefined);
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind: "browser" }, { type: "dashboard:action", requestId: "pause-goal", action: "setCodexSessionGoalStatus", payload: { sessionId: id, goalStatus: "paused" } });
    expect(update).toHaveBeenCalledWith(id, "paused");
    expect(result.status).toBe("completed"); expect(result.payload?.cliSession?.goal?.status).toBe("paused");
    expect(result.payload?.notice?.message).toContain("Goal paused");
    expect(readCodexCliSessionsMock).not.toHaveBeenCalled();
    update.mockRejectedValueOnce(new Error("Goal storage unavailable"));
    const failed = await executeDashboardActionMessage(createContext(), { type: "dashboard:action", requestId: "pause-goal-fail", action: "setCodexSessionGoalStatus", payload: { sessionId: id, goalStatus: "paused" } });
    expect(failed.status).toBe("failed"); expect(failed.errorMessage).toContain("Goal storage unavailable");
  });
  it("opens a running conversation in VS Code when requested by the browser", async () => {
    enableSessions();
    readCodexCliSessionSummaryMock.mockResolvedValue({ id, title: "Running", status: "running" });
    const cancel = vi.spyOn(autoResume, "cancelCodexSessionAutoResume");
    const open = vi.spyOn(sessionEditors, "openCodexSessionInVsCode").mockImplementation(async () => { expect(cancel).toHaveBeenCalledOnce(); });
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind: "browser" }, { type: "dashboard:action", requestId: "view-editor", action: "openCodexCliSession", payload: { sessionId: id, openInVsCode: true } });
    expect(result.status).toBe("completed");
    expect(open).toHaveBeenCalledWith(id, undefined, true);
    expect(result.payload?.cliSessionMessages).toBeUndefined();
  });
  it.each(['paused', 'blocked'])("explicitly resumes a %s goal without using the non-goal recovery path", async initialStatus => {
    enableSessions();
    const goal = { objective: "Finish work", status: initialStatus };
    readCodexCliSessionSummaryMock.mockImplementation(async () => ({ id, title: "Goal task", status: "idle", goal }));
    readCodexCliSessionsMock.mockReset().mockImplementation(() => new Promise(() => undefined));
    vi.spyOn(sessionEditors, "setCodexSessionGoalStatus").mockImplementation(async (_id, status) => { goal.status = status; });
    const open = vi.spyOn(sessionEditors, "openCodexSessionInVsCode").mockResolvedValue(undefined);
    const resume = vi.spyOn(sessionEditors, "resumeCodexSessionGoal").mockResolvedValue("started");
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind: "browser" }, { type: "dashboard:action", requestId: "explicit-resume-goal", action: "setCodexSessionGoalStatus", payload: { sessionId: id, goalStatus: "active" } });
    expect(result.status).toBe("completed"); expect(result.payload?.cliSession?.goal?.status).toBe("active");
    expect(open).toHaveBeenCalledOnce(); expect(resume).toHaveBeenCalledOnce();
    expect(resume).toHaveBeenCalledWith(expect.objectContaining({ id, goal: expect.objectContaining({ status: "active" }) }), expect.any(AbortSignal), "user");
    expect(sendCodexCliSessionMessageMock).not.toHaveBeenCalled();
    expect(result.payload?.notice).toMatchObject({ level: "info", message: expect.stringContaining("Goal resumed") });
    expect(readCodexCliSessionsMock).not.toHaveBeenCalled();
  });
  it("resumes standalone goals privately without requiring the official extension",async()=>{
    enableSessions();Object.defineProperty(vscode.env,'appHost',{configurable:true,value:'node'});
    readCodexCliSessionSummaryMock.mockResolvedValue({id,title:'Goal',status:'idle',goal:{objective:'Finish',status:'paused'}});
    const update=vi.spyOn(sessionEditors,'setCodexSessionGoalStatus').mockResolvedValue(undefined);
    const open=vi.spyOn(sessionEditors,'openCodexSessionInVsCode').mockRejectedValue(new Error('Official extension unavailable'));
    const resume=vi.spyOn(sessionEditors,'resumeCodexSessionGoal').mockResolvedValue('started');
    try {const result=await executeDashboardActionMessage({...createContext(),hostKind:'browser'},{type:'dashboard:action',requestId:'node-goal',action:'setCodexSessionGoalStatus',payload:{sessionId:id,goalStatus:'active'}});expect(result.payload?.notice?.level).toBe('info');expect(open).not.toHaveBeenCalled();expect(update).not.toHaveBeenCalled();expect(resume).toHaveBeenCalledWith(expect.objectContaining({id,goal:expect.objectContaining({status:'paused'})}),expect.any(AbortSignal),'user',true);}
    finally {Reflect.deleteProperty(vscode.env,'appHost');}
  });
  it("reports a confirmed goal activation separately when continuation is unavailable", async () => {
    enableSessions();
    readCodexCliSessionSummaryMock.mockResolvedValue({ id, title: "Stopped goal", status: "idle", goal: { objective: "Finish", status: "paused" } });
    vi.spyOn(sessionEditors, "setCodexSessionGoalStatus").mockResolvedValue(undefined);
    vi.spyOn(sessionEditors, "openCodexSessionInVsCode").mockResolvedValue(undefined);
    vi.spyOn(sessionEditors, "resumeCodexSessionGoal").mockRejectedValue(new Error("Owner disconnected"));
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind: "browser" }, { type: "dashboard:action", requestId: "goal-partial", action: "setCodexSessionGoalStatus", payload: { sessionId: id, goalStatus: "active" } });
    expect(result).toMatchObject({ status: "completed", payload: { cliSession: { goal: { status: "active" } }, notice: { level: "warning", message: expect.stringContaining("Owner disconnected") } } });
    expect(sendCodexCliSessionMessageMock).not.toHaveBeenCalled();
  });
  it.each(["started", "idle"] as const)("lets an active stopped goal resume and reports %s accurately", async outcome => {
    enableSessions();
    const goal = { objective: "Finish", status: "active" };
    readCodexCliSessionSummaryMock.mockResolvedValue({ id, title: "Stopped goal", status: "idle", stopped: true, interrupted: true, goal });
    const update = vi.spyOn(sessionEditors, "setCodexSessionGoalStatus").mockResolvedValue(undefined);
    vi.spyOn(sessionEditors, "openCodexSessionInVsCode").mockResolvedValue(undefined);
    const resume = vi.spyOn(sessionEditors, "resumeCodexSessionGoal").mockResolvedValue(outcome);
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind: "browser" }, {
      type: "dashboard:action", requestId: "resume-active-goal", action: "setCodexSessionGoalStatus", payload: { sessionId: id, goalStatus: "active" }
    });
    expect(update).not.toHaveBeenCalled();
    expect(resume).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ status: "completed", payload: {
      cliSession: { goal, stopped: outcome === "idle" },
      notice: { level: outcome === "started" ? "info" : "warning" }
    } });
  });
  it("reopens running and interrupted parents without closing existing tabs and acknowledges duplicate requests", async () => {
    enableSessions();
    const open = vi.spyOn(sessionEditors, "openCodexSessionInVsCode").mockResolvedValue(undefined);
    const close = vi.spyOn(sessionEditors, "closeOpenCodexSessionTabs").mockResolvedValue(undefined);
    readCodexCliSessionSummaryMock.mockImplementation(async (sessionId: string) => ({ id: sessionId, title: sessionId, status: sessionId === id ? "running" : "idle", interrupted: sessionId !== id, goal: null }));
    readCodexCliSessionsMock.mockResolvedValue([{ id, title: "Running", status: "running" }, { id: "interrupted", title: "Interrupted", status: "idle", interrupted: true }, { id: "completed", title: "Done", status: "idle", interrupted: false }, { id: "child", title: "Agent", status: "running", parentSessionId: id }, { id: "archived", title: "Archive", status: "running", archived: true }]);
    const ctx = createContext();
    const request = { type: "dashboard:action" as const, requestId: "resume-all", action: "resumeCodexSessions" as const };
    expect((await executeDashboardActionMessage(ctx, request)).payload?.notice?.message).toContain("2 conversations opened");
    expect((await executeDashboardActionMessage(ctx, request)).status).toBe("completed");
    expect(open).toHaveBeenCalledTimes(2);
    expect(close).not.toHaveBeenCalled();
  });
  it.each(['node', 'desktop'])("recovers Play requests privately without a Codex extension on %s", async host => {
    enableSessions();
    Object.defineProperty(vscode.env, "appHost", { configurable: true, value: host });
    vi.mocked(vscode.extensions.getExtension).mockReturnValue(undefined);
    const open = vi.spyOn(sessionEditors, "openCodexSessionInVsCode").mockRejectedValue(new Error("VS Code is unavailable"));
    const resume = vi.spyOn(sessionRecovery, "resumeCodexSessionWork").mockResolvedValue("continued");
    readCodexCliSessionsMock.mockResolvedValue([{ id, title: "Interrupted", status: "idle", interrupted: true, goal: null }]);
    try {
      const result = await executeDashboardActionMessage(createContext(), { type: "dashboard:action", requestId: "standalone-play", action: "resumeCodexSessions" });
      expect(result).toMatchObject({ status: "completed", payload: { notice: { level: "info", message: expect.stringContaining("recovered in the background") } } });
      expect(open).not.toHaveBeenCalled();
      expect(resume).toHaveBeenCalledWith(id, expect.any(AbortSignal), "user", "private");
    } finally { Reflect.deleteProperty(vscode.env, "appHost"); }
  });
  it("keeps standalone session opens in the dashboard even when an editor-open flag is sent", async () => {
    enableSessions();
    Object.defineProperty(vscode.env, "appHost", { configurable: true, value: "node" });
    const open = vi.spyOn(sessionEditors, "openCodexSessionInVsCode").mockRejectedValue(new Error("VS Code is unavailable"));
    readCodexCliSessionSummaryMock.mockResolvedValue({ id, title: "Session", status: "idle", goal: null });
    readCodexCliSessionMessagesMock.mockResolvedValue([]);
    try {
      const result = await executeDashboardActionMessage(createContext(), { type: "dashboard:action", requestId: "standalone-open", action: "openCodexCliSession", payload: { sessionId: id, openInVsCode: true } });
      expect(result).toMatchObject({ status: "completed", payload: { notice: { message: "Opened the session in the standalone dashboard." } } });
      expect(open).not.toHaveBeenCalled();
    } finally { Reflect.deleteProperty(vscode.env, "appHost"); }
  });
  it("preserves uncertain sessions and reports partial opens and missing sessions", async () => {
    enableSessions();
    readCodexCliSessionsMock.mockResolvedValue([{ id, title: "Unverified", status: "unknown", interrupted: true }, { id: "failed", title: "Interrupted", status: "idle", interrupted: true }]);
    const open = vi.spyOn(sessionEditors, "openCodexSessionInVsCode").mockRejectedValue(new Error("Editor unavailable"));
    const result = await executeDashboardActionMessage(createContext(), { type: "dashboard:action", requestId: "resume-failed", action: "resumeCodexSessions" });
    expect(result.payload?.notice).toMatchObject({ level: "warning", message: expect.stringContaining("recovery was kept") });
    expect(open).toHaveBeenCalledTimes(1);
    readCodexCliSessionSummaryMock.mockResolvedValue(undefined);
    expect((await executeDashboardActionMessage(createContext(), { type: "dashboard:action", requestId: "resume-missing", action: "resumeCodexSessions", payload: { sessionId: id } })).status).toBe("failed");
  });
  it("sends Continue if not completed to an explicitly resumed non-goal session independently of the goal filter", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === "cliIntegrationEnabled" ? true : key === "autoResumeGoalOnlyEnabled" ? true : fallback } as never);
    const open = vi.spyOn(sessionEditors, "openCodexSessionInVsCode").mockResolvedValue(undefined);
    readCodexCliSessionsMock.mockResolvedValue([{ id, title: "Interrupted", status: "idle", interrupted: true, goal: null }]);
    readCodexCliSessionSummaryMock.mockResolvedValue({ id, title: "Interrupted", status: "idle", interrupted: true, goal: null });
    const result = await executeDashboardActionMessage(createContext(), { type: "dashboard:action", requestId: "resume-with-prompt", action: "resumeCodexSessions" });
    await vi.waitFor(() => expect(sendCodexCliSessionMessageMock).toHaveBeenCalledWith(expect.objectContaining({ sessionId: id, text: "Continue if not completed" })));
    expect(open).toHaveBeenCalledOnce();
    expect(result.payload?.notice?.message).toContain("continuation prompt was sent");
  });
  it("does not report a continuation when completion wins before provider acceptance", async () => {
    enableSessions();
    vi.spyOn(sessionEditors, "openCodexSessionInVsCode").mockResolvedValue(undefined);
    readCodexCliSessionSummaryMock.mockResolvedValue({ id, title: "Finished while opening", status: "idle", interrupted: true, goal: null });
    sendCodexCliSessionMessageMock.mockResolvedValueOnce(undefined);
    const result = await executeDashboardActionMessage(createContext(), { type: "dashboard:action", requestId: "completed-before-send", action: "resumeCodexSessions", payload: { sessionId: id } });
    expect(result.status).toBe("completed");
    expect(result.payload?.notice).toMatchObject({ level: "info", message: "1 conversation opened in VS Code." });
    expect(sendCodexCliSessionMessageMock).toHaveBeenCalledWith(expect.objectContaining({ interruptedOnly: true }));
  });
  it("continues a cold manual opener after thirty seconds without sending duplicate prompts", async () => {
    enableSessions();
    readCodexCliSessionSummaryMock.mockResolvedValue({ id, title: "Cold project", status: "idle", interrupted: true, goal: null });
    vi.useFakeTimers();
    try {
      vi.spyOn(sessionEditors, "openCodexSessionInVsCode").mockImplementation(() => new Promise(resolve => setTimeout(resolve, 30_000)));
      const work = executeDashboardActionMessage(createContext(), { type: "dashboard:action", action: "resumeCodexSessions", requestId: "cold-native-resume", payload: { sessionId: id } });
      await vi.advanceTimersByTimeAsync(30_001);
      expect((await work).payload?.notice?.level).toBe("info");
      expect(sendCodexCliSessionMessageMock).toHaveBeenCalledOnce();
      expect(sendCodexCliSessionMessageMock).toHaveBeenCalledWith(expect.objectContaining({ text: "Continue if not completed" }));
    } finally { vi.useRealTimers(); }
  });
  it("bounds an editor timeout, aborts its late open and keeps recovery for retry", async () => {
    enableSessions();
    readCodexCliSessionSummaryMock.mockResolvedValue({ id, title: "Interrupted", status: "idle", interrupted: true });
    const open = vi.spyOn(sessionEditors, "openCodexSessionInVsCode").mockImplementation(() => new Promise(() => undefined));
    vi.useFakeTimers();
    try {
      const result = executeDashboardActionMessage(createContext(), { type: "dashboard:action", requestId: "resume-timeout", action: "resumeCodexSessions", payload: { sessionId: id } });
      await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(45_001);
      expect((await result).payload?.notice).toMatchObject({ level: "warning", message: expect.stringContaining("timed out") });
      expect(open.mock.calls[0]?.[1]?.aborted).toBe(true);
    } finally { vi.useRealTimers(); }
  });
});

describe("isSafeExternalUrl", () => {
  it("does not open a browser link on the VS Code host", async () => {
    const open = vi.mocked(vscode.env.openExternal).mockClear();
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind: "browser" }, { type: "dashboard:action", requestId: "browser-link", action: "openExternalUrl", payload: { url: "https://example.com/help" } });
    expect(result.status).toBe("failed");
    expect(open).not.toHaveBeenCalled();
  });
  it("allows ordinary HTTP(S) URLs and rejects executable or credential-bearing schemes", () => {
    expect(isSafeExternalUrl("https://openai.com/research")).toBe(true);
    expect(isSafeExternalUrl("http://localhost:3000/help")).toBe(true);
    expect(isSafeExternalUrl("http://example.com/help")).toBe(true);
    expect(isSafeExternalUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeExternalUrl("file:///tmp/auth.json")).toBe(false);
    expect(isSafeExternalUrl("https://user:password@example.com/private")).toBe(false);
  });
});

describe("CLI session list freshness", () => {
  it("inserts a newly created session when the Codex index is one read behind", () => {
    const existing = { id: "old", title: "Older", status: "idle" as const, updatedAt: "2026-09-23T10:00:00Z" };
    const created = { id: "new", title: "New chat", status: "idle" as const, updatedAt: "2026-09-23T11:00:00Z" };
    expect(upsertCliSessionInList([existing], created)).toEqual([created, existing]);
  });

  it("replaces a stale session entry without duplicating it", () => {
    const stale = { id: "same", title: "Old title", status: "idle" as const };
    const fresh = { id: "same", title: "Fresh title", status: "running" as const };
    expect(upsertCliSessionInList([stale], fresh)).toEqual([fresh]);
  });
});

describe("executeDashboardActionMessage", () => {
  it.each(['browser', 'webview'] as const)('reports a raced send as guidance in the initiating %s without marking the turn complete', async hostKind => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) => key === 'cliIntegrationEnabled' ? true : fallback } as never);
    const session = { id: '01a04882-d037-7a42-ad24-9afb61901188', title: 'Chat', status: 'idle', archived: false };
    readCodexCliSessionSummaryMock.mockResolvedValueOnce(session);
    sendCodexCliSessionMessageMock.mockResolvedValueOnce('steered');
    readCodexCliSessionMessagesMock.mockClear();
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind }, { type: 'dashboard:action', action: 'sendCodexCliSessionMessage', requestId: `raced-guidance-${hostKind}`, payload: { sessionId: session.id, text: 'Follow up' } });
    expect(result).toMatchObject({ status: 'completed', payload: { cliSession: { status: 'running', locked: true }, notice: { level: 'info', message: 'Follow-up sent to the active Codex turn.' } } });
    expect(readCodexCliSessionMessagesMock).not.toHaveBeenCalled();
  });
  it.each(['browser', 'webview'] as const)('recovers stale native running state before the %s send guard', async hostKind => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) => key === 'cliIntegrationEnabled' ? true : fallback } as never);
    const home = await fs.mkdtemp(path.join(operationDirectory, 'stale-send-'));
    const previousHome = process.env['CODEX_HOME'];
    process.env['CODEX_HOME'] = home;
    const sessionId = '01a04882-d037-7a42-ad24-9afb61901188';
    try {
      await fs.writeFile(path.join(home, 'session_index.jsonl'), JSON.stringify({ id: sessionId, thread_name: 'Stale chat' }) + '\n');
      const actual = await vi.importActual<typeof import('../src/services/codexSessionResume')>('../src/services/codexSessionResume');
      readCodexCliSessionSummaryMock.mockImplementationOnce(actual.readCodexCliSessionSummary);
      vi.mocked(readNativeCodexSessionRunning).mockImplementation(async (_home, _id, _signal, fresh) => fresh ? false : true);
      readCodexCliSessionMessagesMock.mockResolvedValueOnce([]);
      const result = await executeDashboardActionMessage({ ...createContext(), hostKind }, { type: 'dashboard:action', action: 'sendCodexCliSessionMessage', requestId: `stale-send-${hostKind}`, payload: { sessionId, text: 'Continue' } });
      expect(result).toMatchObject({ status: 'completed', payload: { notice: { level: 'info' }, cliSession: { status: 'idle', locked: false } } });
      expect(sendCodexCliSessionMessageMock).toHaveBeenCalledOnce();
      expect(steerCodexCliSessionTurnMock).not.toHaveBeenCalled();
    } finally {
      if (previousHome === undefined) delete process.env['CODEX_HOME']; else process.env['CODEX_HOME'] = previousHome;
      vi.mocked(readNativeCodexSessionRunning).mockReset().mockResolvedValue(undefined);
    }
  });
  it.each(["browser", "webview"] as const)("returns partial file lists and their warning to the initiating %s", async hostKind => {
    const files = [{ path: "root.txt", name: "root.txt", type: "file" as const, depth: 0 }];
    vi.spyOn(workspaceTools, "listWorkspaceFiles").mockResolvedValue({ files, warning: "Some folders are unavailable. Refresh to retry." });
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind }, { type: "dashboard:action", action: "listWorkspaceFiles", requestId: `partial-files-${hostKind}`, payload: { projectPath: process.cwd() } });
    expect(result).toMatchObject({ status: "completed", payload: { workspaceFiles: files, workspaceFilesWarning: expect.stringContaining("Some folders"), notice: { level: "warning" } } });
  });
  it("keeps deletion confirmed when refreshing the project tree fails", async () => {
    vi.spyOn(workspaceTools, "deleteWorkspaceFile").mockResolvedValue("removed.txt");
    vi.spyOn(workspaceTools, "listWorkspaceFiles").mockRejectedValue(new Error("Drive disconnected"));
    const result = await executeDashboardActionMessage(createContext(), { type: "dashboard:action", action: "deleteWorkspaceFile", requestId: "delete-refresh-failure", payload: { projectPath: process.cwd(), filePath: "removed.txt", fileRevision: "revision" } });
    expect(result).toMatchObject({ status: "completed", payload: { deletedWorkspaceFilePath: "removed.txt", notice: { level: "warning", message: expect.stringContaining("Deleted removed.txt") } } });
    expect(result.payload?.workspaceFiles).toBeUndefined();
  });
  it("captures a tree file revision before deleting when it was not opened", async () => {
    const editor = vi.spyOn(workspaceTools, 'readWorkspaceFile');
    vi.spyOn(workspaceTools, 'readWorkspaceFileRevision').mockResolvedValue('fresh-revision');
    const deleted = vi.spyOn(workspaceTools, "deleteWorkspaceFile").mockResolvedValue("tree-only.txt");
    const result = await executeDashboardActionMessage(createContext(), { type: "dashboard:action", action: "deleteWorkspaceFile", requestId: "delete-tree-only", payload: { projectPath: process.cwd(), filePath: "tree-only.txt" } });
    expect(result.status).toBe("completed");
    expect(deleted).toHaveBeenCalledWith(expect.any(String), "tree-only.txt", "fresh-revision");
    expect(editor).not.toHaveBeenCalled();
  });
  it("returns browser downloads to their initiating browser without a VS Code save dialog", async () => {
    const dialog = vi.fn(); Object.assign(vscode.window, { showSaveDialog: dialog });
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind: "browser" }, { type: "dashboard:action", action: "downloadJsonFile", requestId: "browser-download", payload: { filename: "backup.json", text: "{}" } });
    expect(result).toMatchObject({ status: "completed", payload: { fileDownload: { filename: "backup.json", text: "{}" } } });
    expect(dialog).not.toHaveBeenCalled();
  });
  it("resolves a recorded project in the background when the browser did not send a folder", async () => {
    const project = path.resolve(operationDirectory, "closed-project");
    const resolve = vi.spyOn(sessionEditors, "resolveRecordedSessionProject").mockResolvedValue(project);
    const environment = vi.spyOn(workspaceTools, "readWorkspaceEnvironment").mockResolvedValue({ projectPath: project, projectName: "closed-project", isGitRepository: false, changes: 0, additions: 0, deletions: 0, ahead: 0, behind: 0, hasRemote: false });
    const id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const result = await executeDashboardActionMessage(createContext(), { type: "dashboard:action", action: "getWorkspaceEnvironment", requestId: "dashboard-auto-project", payload: { sessionId: id, automatic: true } });
    expect(result.status).toBe("completed"); expect(resolve).toHaveBeenCalledWith(id, undefined, false); expect(environment).toHaveBeenCalledWith(project, false, undefined);
  });
  it.each(["browser", "webview"] as const)("keeps %s history readable and allows an unverified send attempt", async (hostKind) => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) => key === "cliIntegrationEnabled" ? true : fallback } as never);
    const session = { id: "01a04882-d037-7a42-ad24-9afb61901188", title: "Chat", status: "unknown", statusError: "Session inspection timed out.", archived: false };
    const context = { ...createContext(), hostKind };
    readCodexCliSessionSummaryMock.mockResolvedValueOnce(session);
    readCodexCliSessionMessagesMock.mockResolvedValueOnce([{ id: "message", role: "assistant", text: "Saved answer" }]);
    const history = await executeDashboardActionMessage(context, { type: "dashboard:action", action: "getCodexCliSessionMessages", requestId: "unknown-history", payload: { sessionId: session.id } });
    expect(history).toMatchObject({ status: "completed", payload: { cliSession: session, cliSessionMessages: [{ text: "Saved answer" }], notice: { level: "warning", message: expect.stringContaining(session.statusError) } } });
    readCodexCliSessionSummaryMock.mockResolvedValueOnce(session);
    const sent = await executeDashboardActionMessage(context, { type: "dashboard:action", action: "sendCodexCliSessionMessage", requestId: "unknown-send", payload: { sessionId: session.id, text: "Follow up" } });
    expect(sent.status).toBe("completed");
    expect(sendCodexCliSessionMessageMock).toHaveBeenCalledOnce();
  });

  it("returns session mutation success without waiting for full discovery", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) => key === "cliIntegrationEnabled" ? true : fallback } as never);
    readCodexCliSessionsMock.mockClear();
    const session = { id: "01a04882-d037-7a42-ad24-9afb61901188", title: "Chat", status: "idle", archived: false };
    readCodexCliSessionSummaryMock.mockResolvedValueOnce(session);
    archiveSessionMock.mockResolvedValueOnce(undefined);
    const result = await executeDashboardActionMessage(createContext(), { type: "dashboard:action", action: "archiveCodexCliSession", requestId: "archive-discovery-failure", payload: { sessionId: session.id } });
    expect(result).toMatchObject({ status: "completed", payload: { notice: { level: "info", message: "Session moved to Archive." } } });
    expect(archiveSessionMock).toHaveBeenCalledWith(session.id);
    expect(readCodexCliSessionsMock).not.toHaveBeenCalled();
  });
  it("returns a failed quota action when the command returns a provider error", async () => {
    const ctx = createContext();
    ctx.repo = { getAccount: vi.fn(async () => ({ id: "one" })) } as never;
    vi.mocked(vscode.commands.executeCommand).mockResolvedValueOnce({ error: { message: "Provider offline" } });
    const result = await executeDashboardActionMessage(ctx, { type: "dashboard:action", action: "refresh", accountId: "one", requestId: "quota-provider-error" });
    expect(result).toMatchObject({ status: "failed", errorMessage: "Provider offline" });
  });

  it("counts returned provider errors in a quota batch and refreshes duplicate IDs once", async () => {
    const { context, account } = createResetContext();
    refreshQuotaMock.mockResolvedValue({ error: { message: "Provider unavailable", timestamp: Date.now() } });
    const result = await executeDashboardActionMessage(context, { type: "dashboard:action", action: "batchRefresh", requestId: "batch-provider-error", payload: { accountIds: [account.id, account.id] } });
    expect(result.payload?.batchResult).toMatchObject({ successCount: 0, failedCount: 1, failures: [{ accountId: account.id, message: "Provider unavailable" }] });
    expect(refreshQuotaMock).toHaveBeenCalledOnce();
  });

  it("finishes a sent turn without scanning unrelated sessions and warns if transcript loading fails", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) => key === "cliIntegrationEnabled" ? true : fallback } as never);
    const session = { id: "01a04882-d037-7a42-ad24-9afb61901188", title: "Chat", status: "idle", archived: false };
    readCodexCliSessionSummaryMock.mockResolvedValueOnce(session);
    readCodexCliSessionMessagesMock.mockRejectedValueOnce(new Error("history unavailable"));
    readCodexCliSessionsMock.mockClear().mockReturnValue(new Promise(() => undefined));
    const result = await executeDashboardActionMessage(createContext(), { type: "dashboard:action", action: "sendCodexCliSessionMessage", requestId: "turn-history-failure", payload: { sessionId: session.id, text: "Continue" } });
    expect(result).toMatchObject({ status: "completed", payload: { cliSession: { id: session.id }, notice: { level: "warning", message: "Turn complete. Refresh the chat to see the reply." } } });
    expect(readCodexCliSessionsMock).not.toHaveBeenCalled();
    expect(result.payload?.cliSessionMessages).toBeUndefined();
    readCodexCliSessionsMock.mockReset();
  });
  it("continues admitting requests after 128 settled failures", async () => {
    const ctx = createContext();
    const request = { type: "dashboard:action" as const, action: "steerCodexCliSessionTurn" as const,
      requestId: "queue-overflow", payload: { sessionId: "invalid", text: "Follow up" } };
    for (let index = 0; index < 128; index++)
      expect((await executeDashboardActionMessage(ctx, { ...request, requestId: `bounded-${index}`, payload: { ...request.payload, text: `Follow up ${index}` } })).status).toBe("failed");
    expect((await executeDashboardActionMessage(ctx, request)).errorMessage).not.toMatch(/queue is full/i);
    expect(steerCodexCliSessionTurnMock).not.toHaveBeenCalled();
  });

  it('bounds active requests and reopens admission when they settle', async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) => key === 'cliIntegrationEnabled' ? true : fallback } as never);
    const ctx = createContext();
    const sessionId = '01a04882-d037-7a42-ad24-9afb61901188';
    let finish!: (value: undefined) => void;
    readCodexCliSessionSummaryMock.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const request = { type: 'dashboard:action' as const, action: 'steerCodexCliSessionTurn' as const,
      requestId: 'overflow', payload: { sessionId, expectedTurnId: 'expected-turn', text: 'Follow up' } };
    const active = Array.from({ length: 128 }, (_, index) => executeDashboardActionMessage(ctx, {
      ...request, requestId: `active-${index}`, payload: { ...request.payload, text: `Follow up ${index}` }
    }));
    expect((await executeDashboardActionMessage(ctx, request)).errorMessage).toMatch(/queue is full/i);
    finish(undefined);
    await Promise.all(active);
    expect((await executeDashboardActionMessage(ctx, request)).errorMessage).not.toMatch(/queue is full/i);
  });

  it("joins duplicate session sends and rejects reusing their request ID with a different payload", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (_key: string, fallback?: unknown) => fallback === false ? true : fallback } as never);
    const session = { id: "01a04882-d037-7a42-ad24-9afb61901188", title: "Session", status: "idle", archived: false };
    readCodexCliSessionSummaryMock.mockResolvedValue(session);
    readCodexCliSessionsMock.mockResolvedValue([session]);
    readCodexCliSessionMessagesMock.mockResolvedValue([]);
    let finish!: () => void;
    sendCodexCliSessionMessageMock.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    const ctx = createContext();
    const request = { type: "dashboard:action" as const, action: "sendCodexCliSessionMessage" as const,
      requestId: "duplicate-session-send", payload: { sessionId: session.id, text: "Continue" } };
    const first = executeDashboardActionMessage(ctx, request);
    const duplicate = executeDashboardActionMessage(ctx, request);
    const duplicateRequest = executeDashboardActionMessage(ctx, { ...request, requestId: "duplicate-session-send-second-window" });
    expect((await executeDashboardActionMessage(ctx, { ...request, payload: { ...request.payload, text: "Changed" } })).status).toBe("failed");
    expect((await executeDashboardActionMessage(ctx, { ...request, requestId: 'duplicate-session-send-second-window', payload: { ...request.payload, text: 'Changed' } })).errorMessage).toMatch(/identifier was already used/);
    finish();
    expect((await first).status).toBe("completed");
    expect((await duplicate).status).toBe("completed");
    expect((await duplicateRequest).status).toBe("completed");
    expect((await executeDashboardActionMessage(ctx, request)).status).toBe("completed");
    expect(sendCodexCliSessionMessageMock).toHaveBeenCalledOnce();
  });

  it('keeps an unrelated download independent of failed account persistence', async () => {
    const ctx = { ...createContext(), hostKind: 'browser' as const };
    const flush = vi.fn().mockRejectedValue(new Error('Account save failed'));
    ctx.repo = { flush } as never;
    const result = await executeDashboardActionMessage(ctx, { type: 'dashboard:action', action: 'downloadJsonFile', requestId: 'independent-download', payload: { text: '{}' } });
    expect(result).toMatchObject({ status: 'completed', payload: { fileDownload: { text: '{}' } } });
    expect(flush).not.toHaveBeenCalled();
  });

  it("requires a turn fence and preserves steering project ownership", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (_key: string, fallback?: unknown) => fallback === false ? true : fallback } as never);
    const sessionId = "01a04882-d037-7a42-ad24-9afb61901188";
    readCodexCliSessionSummaryMock.mockResolvedValue({ id: sessionId, title: "Session", status: "running", archived: false, projectPath: "D:/project", steerTurnId: "fresh-turn" });
    const ctx = createContext();
    expect((await executeDashboardActionMessage(ctx, { type: "dashboard:action", action: "steerCodexCliSessionTurn", requestId: "missing-fence", payload: { sessionId, text: "Follow up" } })).status).toBe("failed");
    const mismatch = await executeDashboardActionMessage(ctx, { type: "dashboard:action", action: "steerCodexCliSessionTurn", requestId: "wrong-project-steer", payload: { sessionId, text: "Follow up", expectedTurnId: "turn-1", projectPath: "D:/other" } });
    expect(mismatch.errorMessage).toContain("different project");
    expect(steerCodexCliSessionTurnMock).not.toHaveBeenCalled();
    const valid = await executeDashboardActionMessage(ctx, { type: "dashboard:action", action: "steerCodexCliSessionTurn", requestId: "valid-steer", payload: { sessionId, model: "composer-default", reasoningEffort: "medium", text: "Follow up", expectedTurnId: "stale-turn" } });
    expect(valid.status).toBe("completed");
    expect(steerCodexCliSessionTurnMock).toHaveBeenCalledWith({ sessionId, text: "Follow up", expectedTurnId: "fresh-turn", attachments: undefined, projectPath: "D:/project" });
  });
  it.each([true, false])("saves cross-PC sync as %s and reports completion", async (enabled) => {
    const update = vi.fn().mockResolvedValue(undefined);
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: vi.fn(),
      update,
      inspect: vi.fn()
    } as never);
    const context = createContext();
    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "setCrossPcSyncEnabled",
      requestId: "sync-toggle",
      payload: { enabled }
    });
    expect(update).toHaveBeenCalledWith("encryptedSyncEnabled", enabled, vscode.ConfigurationTarget.Global);
    expect(context.schedulePublishState).toHaveBeenCalledOnce();
    expect(result.status).toBe("completed");
    expect(result.payload?.notice?.message).toContain(`Sync and Claim ${enabled ? "enabled" : "disabled"}`);
  });

  it("returns cross-PC sync save failures to the initiating dashboard", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: vi.fn(),
      update: vi.fn().mockRejectedValue(new Error("Settings are read-only")),
      inspect: vi.fn()
    } as never);
    const context = createContext();
    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "setCrossPcSyncEnabled",
      requestId: "sync-toggle-failed",
      payload: { enabled: false }
    });
    expect(result.status).toBe("failed");
    expect(result.errorMessage).toContain("Settings are read-only");
    expect(context.schedulePublishState).not.toHaveBeenCalled();
  });

  it("rejects an invalid cross-PC sync toggle", async () => {
    const result = await executeDashboardActionMessage(createContext(), {
      type: "dashboard:action",
      action: "setCrossPcSyncEnabled",
      requestId: "sync-toggle-invalid"
    });
    expect(result.status).toBe("failed");
    expect(result.errorMessage).toContain("request is invalid");
  });
  it("updates shared privacy mode and returns visible completion feedback", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: vi.fn(),
      update,
      inspect: vi.fn()
    } as never);
    const context = createContext();

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "setPrivacyMode",
      requestId: "req-privacy-on",
      payload: { privacyMode: true }
    });

    expect(update).toHaveBeenCalledWith("privacyMode", true, vscode.ConfigurationTarget.Global);
    expect(context.schedulePublishState).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      status: "completed",
      payload: { notice: { level: "info", message: "Privacy mode enabled across Codex Manager." } }
    });
  });

  it("returns a visible failure when shared privacy mode cannot be saved", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: vi.fn(),
      update: vi.fn().mockRejectedValue(new Error("settings are read-only")),
      inspect: vi.fn()
    } as never);
    const context = createContext();

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "setPrivacyMode",
      requestId: "req-privacy-failed",
      payload: { privacyMode: true }
    });

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toContain("settings are read-only");
    expect(context.schedulePublishState).not.toHaveBeenCalled();
  });

  it("unloads live auth, clears runtime state, and returns visible reload feedback", async () => {
    const workspaceUpdate = vi.fn().mockResolvedValue(undefined);
    const syncActiveAccountFromAuthFile = vi.fn().mockResolvedValue(undefined);
    const context = {
      ...createContext(),
      context: { workspaceState: { update: workspaceUpdate } } as unknown as DashboardActionContext["context"],
      repo: {
        listAccounts: vi
          .fn()
          .mockResolvedValue([{ id: "active-account", email: "active@example.com", isActive: true, enabled: true }]),
        setAccountEnabled: vi.fn().mockResolvedValue(undefined),
        syncActiveAccountFromAuthFile,
        flush: vi.fn().mockResolvedValue(undefined)
      } as unknown as DashboardActionContext["repo"]
    };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "unloadAuth",
      requestId: "req-unload-auth"
    });

    expect(unloadAuthFileMock).toHaveBeenCalledOnce();
    expect(context.repo.setAccountEnabled).toHaveBeenCalledWith("active-account", false);
    expect(syncActiveAccountFromAuthFile).toHaveBeenCalledOnce();
    expect(workspaceUpdate).toHaveBeenCalledWith(
      expect.stringMatching(/^codexManager\.currentWindowRuntimeAccountId\./),
      undefined
    );
    expect(context.schedulePublishState).toHaveBeenCalledOnce();
    expect(result.status).toBe("completed");
    expect(result.payload?.notice).toEqual({
      level: "info",
      message: "Codex auth unloaded and the account was disabled on this PC. Its sync release is queued; reloading now."
    });
  });

  it("returns a visible failure when live auth cannot be unloaded", async () => {
    unloadAuthFileMock.mockRejectedValueOnce(new Error("auth.json is locked"));
    const context = {
      ...createContext(),
      context: { workspaceState: { update: vi.fn() } } as unknown as DashboardActionContext["context"],
      repo: {
        listAccounts: vi.fn().mockResolvedValue([]),
        setAccountEnabled: vi.fn(),
        syncActiveAccountFromAuthFile: vi.fn(),
        flush: vi.fn().mockResolvedValue(undefined)
      } as unknown as DashboardActionContext["repo"]
    };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "unloadAuth",
      requestId: "req-unload-auth-failed"
    });

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toContain("auth.json is locked");
    expect(context.repo.syncActiveAccountFromAuthFile).not.toHaveBeenCalled();
    expect(context.schedulePublishState).not.toHaveBeenCalled();
  });

  it("opens the canonical Web Dashboard route with visible completion feedback", async () => {
    vi.mocked(vscode.commands.executeCommand).mockReset().mockResolvedValueOnce("opened");

    const result = await executeDashboardActionMessage(createContext(), {
      type: "dashboard:action",
      action: "openWebDashboard",
      requestId: "req-open-cli-sessions",
      payload: { path: "/" }
    });

    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("codexManager.openWebDashboard", { pathname: "/" });
    expect(result.status).toBe("completed");
    expect(result.payload?.notice).toEqual({ level: "info", message: "Opened the Web Dashboard." });
  });
  it('copies a browser session URL through the local webview host and reports success', async () => {
    vi.mocked(vscode.commands.executeCommand).mockReset().mockResolvedValueOnce('copied');
    const result = await executeDashboardActionMessage(createContext(), {
      type: 'dashboard:action', action: 'openWebDashboard', requestId: 'copy-session',
      payload: { path: '/workspace/01a04882-d037-7a42-ad24-9afb61901199?device=another', copyDashboardLink: true }
    });
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith('codexManager.openWebDashboard', { pathname: '/workspace/01a04882-d037-7a42-ad24-9afb61901199?device=another', copy: true });
    expect(result.status).toBe('completed');
    expect(result.payload?.notice).toEqual({ level: 'info', message: 'Session browser link copied.' });
  });
  it('does not allow a remote browser action to overwrite the host clipboard', async () => {
    vi.mocked(vscode.commands.executeCommand).mockReset();
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind: 'browser' }, {
      type: 'dashboard:action', action: 'openWebDashboard', requestId: 'remote-copy', payload: { path: '/', copyDashboardLink: true }
    });
    expect(result.status).toBe('failed'); expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
  });

  it("returns a visible failure and does not open an archived session", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: (key: string, fallback?: unknown) => (key === "cliIntegrationEnabled" ? true : fallback)
    } as unknown as vscode.WorkspaceConfiguration);
    readCodexCliSessionSummaryMock.mockResolvedValueOnce({
      id: "01a04882-d037-7a42-ad24-9afb61901188",
      title: "Archived demo",
      status: "idle",
      archived: true
    });
    readCodexCliSessionMessagesMock.mockClear();

    const result = await executeDashboardActionMessage(createContext(), {
      type: "dashboard:action",
      action: "getCodexCliSessionMessages",
      requestId: "req-archived-session",
      payload: { sessionId: "01a04882-d037-7a42-ad24-9afb61901188" }
    });

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toMatch(/archived sessions cannot be opened/i);
    expect(readCodexCliSessionMessagesMock).not.toHaveBeenCalled();
  });

  it("rejects a session opened through a different project without reading its messages", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: (key: string, fallback?: unknown) => (key === "cliIntegrationEnabled" ? true : fallback)
    } as unknown as vscode.WorkspaceConfiguration);
    const sessionProject = await fs.mkdtemp(path.join(os.tmpdir(), "codex-session-project-"));
    const requestedProject = await fs.mkdtemp(path.join(os.tmpdir(), "codex-request-project-"));
    readCodexCliSessionSummaryMock.mockResolvedValueOnce({
      id: "01a04882-d037-7a42-ad24-9afb61901189",
      title: "Project-scoped demo",
      status: "idle",
      archived: false,
      projectPath: sessionProject
    });
    readCodexCliSessionMessagesMock.mockClear();

    try {
      const result = await executeDashboardActionMessage(createContext(), {
        type: "dashboard:action",
        action: "getCodexCliSessionMessages",
        requestId: "req-wrong-project",
        payload: {
          sessionId: "01a04882-d037-7a42-ad24-9afb61901189",
          projectPath: requestedProject
        }
      });

      expect(result.status).toBe("failed");
      expect(result.errorMessage).toMatch(/different project/i);
      expect(readCodexCliSessionMessagesMock).not.toHaveBeenCalled();
    } finally {
      await Promise.all([removeTestDirectory(sessionProject), removeTestDirectory(requestedProject)]);
    }
  });

  it("sends a reply from the session's actual project even if the composer has no project selected", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: (key: string, fallback?: unknown) => (key === "cliIntegrationEnabled" ? true : fallback)
    } as unknown as vscode.WorkspaceConfiguration);
    const projectPath = await fs.mkdtemp(path.join(os.tmpdir(), "codex-send-project-"));
    const session = {
      id: "01a04882-d037-7a42-ad24-9afb61901188",
      title: "Project session",
      status: "idle",
      archived: false,
      projectPath
    };
    readCodexCliSessionSummaryMock.mockResolvedValueOnce(session);
    readCodexCliSessionsMock.mockResolvedValueOnce([{ ...session, projectPath: undefined }]);
    readCodexCliSessionMessagesMock.mockResolvedValueOnce([]);
    try {
      const result = await executeDashboardActionMessage(createContext(), {
        type: "dashboard:action",
        action: "sendCodexCliSessionMessage",
        requestId: "req-send-project",
        payload: { sessionId: session.id, text: "Continue" }
      });
      expect(result.status).toBe("completed");
      expect(sendCodexCliSessionMessageMock).toHaveBeenCalledWith(expect.objectContaining({
        sessionId: session.id,
        projectPath
      }));
      expect(result.payload?.cliSession?.projectPath).toBe(projectPath);
    } finally {
      await removeTestDirectory(projectPath);
    }
  });

  it("refreshes native status before sending from the workspace composer", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: (key: string, fallback?: unknown) => (key === "cliIntegrationEnabled" ? true : fallback)
    } as unknown as vscode.WorkspaceConfiguration);
    const sessionId = "01a04882-d037-7a42-ad24-9afb61901188";
    const session = { id: sessionId, title: "Idle after stale cache", status: "idle", locked: false, archived: false };
    readCodexCliSessionSummaryMock.mockResolvedValueOnce(session);
    readCodexCliSessionMessagesMock.mockResolvedValueOnce([]);
    const result = await executeDashboardActionMessage(createContext(), {
      type: "dashboard:action", action: "sendCodexCliSessionMessage", requestId: "fresh-send", payload: { sessionId, text: "Continue" }
    });
    expect(result.status).toBe("completed");
    expect(readCodexCliSessionSummaryMock).toHaveBeenCalledWith(sessionId, undefined, true);
    expect(sendCodexCliSessionMessageMock).toHaveBeenCalledOnce();
  });

  it.each(['completed', 'failed'] as const)('accepts a follow-up while the matching %s Manager turn releases its writer', async status => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({ get: (key: string, fallback?: unknown) => key === 'cliIntegrationEnabled' ? true : fallback } as unknown as vscode.WorkspaceConfiguration);
    const sessionId = '01a04882-d037-7a42-ad24-9afb61901188';
    const session = { id: sessionId, title: 'Finishing', status: 'running', locked: true, runningBy: 'Codex Manager', steerTurnId: 'turn-1', archived: false };
    readCodexCliSessionSummaryMock.mockResolvedValueOnce(session);
    readCodexCliSessionsMock.mockResolvedValueOnce([session]);
    readCodexCliSessionMessagesMock.mockResolvedValueOnce([]);
    const service = await import('../src/services/codexSessionLive');
    vi.spyOn(service, 'getCodexSessionLiveState').mockReturnValue({ sessionId, streamId: sessionId, turnId: 'turn-1', status, sequence: 1, updatedAt: Date.now(), messages: [] });
    const result = await executeDashboardActionMessage(createContext(), { type: 'dashboard:action', action: 'sendCodexCliSessionMessage', requestId: `settling-${status}`, payload: { sessionId, text: 'Continue' } });
    expect(result.status).toBe('completed');
    expect(sendCodexCliSessionMessageMock).toHaveBeenCalledOnce();
  });

  it("rejects a reply while another writer owns the session", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: (key: string, fallback?: unknown) => (key === "cliIntegrationEnabled" ? true : fallback)
    } as unknown as vscode.WorkspaceConfiguration);
    const sessionId = "01a04882-d037-7a42-ad24-9afb61901188";
    readCodexCliSessionSummaryMock.mockResolvedValueOnce({
      id: sessionId,
      title: "Busy session",
      status: "running",
      locked: true,
      runningBy: "another Codex process",
      archived: false
    });

    const result = await executeDashboardActionMessage(createContext(), {
      type: "dashboard:action",
      action: "sendCodexCliSessionMessage",
      requestId: "req-send-active-writer",
      payload: { sessionId, text: "Continue" }
    });

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toMatch(/active writer.*another Codex process/i);
    expect(sendCodexCliSessionMessageMock).not.toHaveBeenCalled();
  });

  it.each(['sendCodexCliSessionMessage', 'steerCodexCliSessionTurn'] as const)('rejects a provider/model change through %s while a turn is active', async action => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === 'cliIntegrationEnabled' ? true : fallback } as unknown as vscode.WorkspaceConfiguration);
    const sessionId = '11111111-1111-4111-8111-111111111111';
    readCodexCliSessionSummaryMock.mockResolvedValue({ id: sessionId, title: 'Running native turn', model: 'gpt-6.1-sol', status: 'running', locked: true, steerTurnId: 'turn-1', archived: false });
    const result = await executeDashboardActionMessage(createContext(), { type: 'dashboard:action', action, requestId: `provider-lock-${action}`, payload: { sessionId, text: 'Keep this draft', model: 'claude-code/opus', expectedTurnId: 'turn-1' } });
    expect(result).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('Stop the active turn before changing model or provider') });
    expect(sendCodexCliSessionMessageMock).not.toHaveBeenCalled(); expect(steerCodexCliSessionTurnMock).not.toHaveBeenCalled();
  });
  it.each(['sendCodexCliSessionMessage', 'steerCodexCliSessionTurn'] as const)('accepts a native Gemini alias through %s on the same running turn', async action => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === 'cliIntegrationEnabled' ? true : fallback } as unknown as vscode.WorkspaceConfiguration);
    const sessionId = '11111111-1111-4111-8111-111111111111';
    readCodexCliSessionSummaryMock.mockResolvedValue({ id: sessionId, title: 'Active', provider: 'antigravity', model: 'antigravity/gemini-helium', status: 'running', locked: true, steerTurnId: 'turn-1', archived: false });
    const result = await executeDashboardActionMessage(createContext(), { type: 'dashboard:action', action, requestId: 'gemini-' + action, payload: { sessionId, text: 'Continue', model: 'gemini-helium', expectedTurnId: 'turn-1' } });
    expect(result.status).toBe('completed');
    expect(steerCodexCliSessionTurnMock).toHaveBeenCalledWith(expect.objectContaining({sessionId, expectedTurnId: 'turn-1'}));
    expect(sendCodexCliSessionMessageMock).not.toHaveBeenCalled();
  });
  it('hands an interrupted legacy Gemini session to Antigravity on an explicit model-less MCP follow-up', async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === 'cliIntegrationEnabled' ? true : fallback } as unknown as vscode.WorkspaceConfiguration);
    const sessionId = '11111111-1111-4111-8111-111111111111';
    const session = { id: sessionId, title: 'Legacy', model: 'gemini-helium', status: 'idle', interrupted: true, startedBy: {id: 'local-mcp', name: 'MCP'} };
    readCodexCliSessionSummaryMock.mockResolvedValueOnce(session).mockResolvedValueOnce({ ...session, provider: 'antigravity', model: 'antigravity/gemini-helium', status: 'running', interrupted: false });
    const result = await executeDashboardActionMessage(createContext(), { type: 'dashboard:action', action: 'sendCodexCliSessionMessage', requestId: 'legacy-gemini', payload: { sessionId, text: 'Continue' } });
    expect(sendCodexCliSessionMessageMock).toHaveBeenCalledWith(expect.objectContaining({ sessionId, model: 'antigravity/gemini-helium' }));
    expect(result.payload?.cliSession).toMatchObject({id: sessionId, provider: 'antigravity', status: 'running', interrupted: false});
  });
  it("routes a send from a truly running session to steer", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: (key: string, fallback?: unknown) => (key === "cliIntegrationEnabled" ? true : fallback)
    } as unknown as vscode.WorkspaceConfiguration);
    const sessionId = "01a04882-d037-7a42-ad24-9afb61901188";
    readCodexCliSessionSummaryMock.mockResolvedValueOnce({ id: sessionId, title: "Running", status: "running", locked: true, runningBy: "another Codex process", steerTurnId: "turn-1", archived: false });
    const result = await executeDashboardActionMessage(createContext(), {
      type: "dashboard:action", action: "sendCodexCliSessionMessage", requestId: "route-steer", payload: { sessionId, text: "Follow up" }
    });
    expect(result.status).toBe("completed");
    expect(steerCodexCliSessionTurnMock).toHaveBeenCalledWith(expect.objectContaining({ sessionId, expectedTurnId: "turn-1", text: "Follow up" }));
    expect(sendCodexCliSessionMessageMock).not.toHaveBeenCalled();
  });

  it("allows workspace sends when native status is unknown", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: (key: string, fallback?: unknown) => (key === "cliIntegrationEnabled" ? true : fallback)
    } as unknown as vscode.WorkspaceConfiguration);
    const sessionId = "01a04882-d037-7a42-ad24-9afb61901188";
    readCodexCliSessionSummaryMock.mockResolvedValueOnce({ id: sessionId, title: "Unverified", status: "unknown", locked: true, archived: false, statusError: "Native runtime unavailable" });
    const result = await executeDashboardActionMessage(createContext(), {
      type: "dashboard:action", action: "sendCodexCliSessionMessage", requestId: "unknown-send", payload: { sessionId, text: "Continue" }
    });
    expect(result.status).toBe("completed");
    expect(sendCodexCliSessionMessageMock).toHaveBeenCalledOnce();
  });

  it("rejects a reply routed to a different project and leaves the session untouched", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: (key: string, fallback?: unknown) => (key === "cliIntegrationEnabled" ? true : fallback)
    } as unknown as vscode.WorkspaceConfiguration);
    const sessionProject = await fs.mkdtemp(path.join(os.tmpdir(), "codex-send-session-"));
    const otherProject = await fs.mkdtemp(path.join(os.tmpdir(), "codex-send-other-"));
    readCodexCliSessionSummaryMock.mockResolvedValueOnce({
      id: "01a04882-d037-7a42-ad24-9afb61901188",
      title: "Project session",
      status: "idle",
      archived: false,
      projectPath: sessionProject
    });
    try {
      const result = await executeDashboardActionMessage(createContext(), {
        type: "dashboard:action",
        action: "sendCodexCliSessionMessage",
        requestId: "req-send-wrong-project",
        payload: { sessionId: "01a04882-d037-7a42-ad24-9afb61901188", text: "Continue", projectPath: otherProject }
      });
      expect(result.status).toBe("failed");
      expect(result.errorMessage).toMatch(/different project/i);
      expect(sendCodexCliSessionMessageMock).not.toHaveBeenCalled();
    } finally {
      await Promise.all([removeTestDirectory(sessionProject), removeTestDirectory(otherProject)]);
    }
  });

  it("acknowledges a closed terminal even before the native terminal list updates", async () => {
    const close = vi.spyOn(workspaceTools, "closeWorkspaceTerminal").mockReturnValue(true);
    vi.spyOn(workspaceTools, "listWorkspaceTerminals").mockReturnValue([
      { id: "closed", name: "Closed", state: "idle", isActive: true },
      { id: "remaining", name: "Remaining", state: "idle", isActive: false }
    ]);
    const result = await executeDashboardActionMessage(createContext(), {
      type: "dashboard:action", action: "closeWorkspaceTerminal", requestId: "close-terminal",
      payload: { terminalId: "closed" }
    });
    expect(close).toHaveBeenCalledWith("closed");
    expect(result.status).toBe("completed");
    expect(result.payload?.workspaceTerminals?.map(terminal => terminal.id)).toEqual(["remaining"]);
    expect(result.payload?.notice?.message).toBe("VS Code terminal closed.");
    close.mockReturnValueOnce(false);
    const missing = await executeDashboardActionMessage(createContext(), {
      type: "dashboard:action", action: "closeWorkspaceTerminal", requestId: "close-missing-terminal",
      payload: { terminalId: "closed" }
    });
    expect(missing.status).toBe("failed");
    expect(missing.errorMessage).toMatch(/no longer open/);
  });

  it("returns captured output and success feedback for a workspace terminal command", async () => {
    const command =
      process.platform === "win32" ? "Write-Output dashboard-terminal-success" : "printf dashboard-terminal-success";
    const result = await executeDashboardActionMessage(createContext(), {
      type: "dashboard:action",
      action: "runWorkspaceTerminalCommand",
      requestId: "req-terminal-success",
      payload: { command, projectPath: process.cwd(), terminalId: "dashboard-terminal-success" }
    });

    expect(result.status).toBe("completed");
    expect(result.payload?.terminalResult).toMatchObject({ status: "completed", exitCode: 0 });
    expect(result.payload?.terminalResult?.output).toContain("dashboard-terminal-success");
    expect(result.payload?.notice?.message).toBe("Terminal command completed.");
  });

  it("keeps terminal output while returning a truthful failed action state", async () => {
    const command =
      process.platform === "win32"
        ? "Write-Error dashboard-terminal-failed; exit 9"
        : "printf dashboard-terminal-failed >&2; exit 9";
    const result = await executeDashboardActionMessage(createContext(), {
      type: "dashboard:action",
      action: "runWorkspaceTerminalCommand",
      requestId: "req-terminal-failure",
      payload: { command, projectPath: process.cwd(), terminalId: "dashboard-terminal-failure" }
    });

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toContain("exit code 9");
    expect(result.payload?.terminalResult).toMatchObject({ status: "failed", exitCode: 9 });
    expect(result.payload?.terminalResult?.output).toContain("dashboard-terminal-failed");
  });

  it("returns visible completion feedback when the overview lock is set or removed", async () => {
    const account = { id: "lock-account", email: "lock@example.com" };
    const context = {
      ...createContext(),
      repo: { getAccount: vi.fn().mockResolvedValue(account) } as unknown as DashboardActionContext["repo"]
    };

    const locked = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "setAutoSwitchLock",
      requestId: "req-lock",
      accountId: account.id,
      payload: { lockMinutes: 15 }
    });
    const unlocked = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "setAutoSwitchLock",
      requestId: "req-unlock",
      accountId: account.id,
      payload: { lockMinutes: 0 }
    });

    expect(locked.status).toBe("completed");
    expect(locked.payload?.notice).toEqual({ level: "info", message: "Auto-switch locked for 15 minutes." });
    expect(unlocked.status).toBe("completed");
    expect(unlocked.payload?.notice).toEqual({ level: "info", message: "Auto-switch lock removed." });
    expect(context.schedulePublishState).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid lock durations instead of silently unlocking", async () => {
    const account = { id: "lock-validation-account", email: "lock-validation@example.com" };
    const context = {
      ...createContext(),
      repo: { getAccount: vi.fn().mockResolvedValue(account) } as unknown as DashboardActionContext["repo"]
    };
    for (const lockMinutes of [-1, 0.5, 121, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = await executeDashboardActionMessage(context, {
        type: "dashboard:action",
        action: "setAutoSwitchLock",
        requestId: `req-invalid-lock-${String(lockMinutes)}`,
        accountId: account.id,
        payload: { lockMinutes }
      });
      expect(result.status).toBe("failed");
      expect(result.errorMessage).toContain("whole lock duration");
    }
    expect(context.schedulePublishState).not.toHaveBeenCalled();
  });

  it("opens the VS Code account picker when overview Switch has no preset target", async () => {
    vi.mocked(vscode.commands.executeCommand).mockReset().mockResolvedValue({ status: "cancelled" });
    const context = { ...createContext(), hostKind: "webview" as const };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "switch",
      requestId: "req-switch-picker"
    });

    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("codexManager.switchAccount", undefined);
    expect(result.status).toBe("completed");
    expect(result.payload?.notice).toEqual({ level: "warning", message: "Account switch cancelled." });
    expect(context.schedulePublishState).toHaveBeenCalled();
  });

  it("requires the browser account picker to supply a switch target", async () => {
    const result = await executeDashboardActionMessage(
      { ...createContext(), hostKind: "browser" },
      {
        type: "dashboard:action",
        action: "switch",
        requestId: "req-browser-switch-missing"
      }
    );

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toMatch(/choose an account/i);
  });

  it("returns a visible reload outcome when the Codex extension is not running", async () => {
    vi.mocked(vscode.extensions.getExtension).mockReturnValue(undefined);
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback?: unknown) => key === "crossWindowAccountModeEnabled" ? true : key === "autoSwitchReloadWindowEnabled" ? false : fallback } as vscode.WorkspaceConfiguration);
    setCurrentWindowRuntimeAccountId("account-before-reload");
    vi.mocked(vscode.window.showInformationMessage)
      .mockReset()
      .mockResolvedValue("Later" as never);
    const account = { id: "account-next", email: "next@example.com" };
    const context = {
      ...createContext(),
      hostKind: "webview" as const,
      repo: { getAccount: vi.fn().mockResolvedValue(account) } as unknown as DashboardActionContext["repo"]
    };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "reloadPrompt",
      requestId: "req-reload-later",
      accountId: account.id
    });

    expect(result.status).toBe("completed");
    expect(result.payload?.notice?.level).toBe("warning");
    expect(result.payload?.notice?.message).toMatch(/not started|postponed/i);
  });

  it("starts a browser reload without an extra confirmation", async () => {
    setCurrentWindowRuntimeAccountId("account-before-reload");
    vi.mocked(vscode.commands.executeCommand).mockClear();
    const account = { id: "account-next", email: "next@example.com" };
    const context = {
      ...createContext(),
      hostKind: "browser" as const,
      repo: { getAccount: vi.fn().mockResolvedValue(account) } as unknown as DashboardActionContext["repo"]
    };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "reloadPrompt",
      requestId: "req-browser-reload",
      accountId: account.id
    });

    expect(result.status).toBe("completed");
    expect(result.payload?.reloadScheduled).toBe(true);
    expect(result.payload?.notice?.message).toMatch(/reloading/i);
    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith("workbench.action.restartExtensionHost");
  });

  it("delivers the action result before restarting when the dashboard Reload button is clicked", async () => {
    vi.mocked(vscode.commands.executeCommand).mockReset().mockResolvedValue(undefined);
    const account = { id: "account-next", email: "next@example.com" };
    const context = {
      ...createContext(),
      hostKind: "webview" as const,
      repo: { getAccount: vi.fn().mockResolvedValue(account) } as unknown as DashboardActionContext["repo"]
    };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "reloadPrompt",
      requestId: "req-reload-force",
      accountId: account.id,
      payload: { forceReload: true }
    });

    expect(result.status).toBe("completed");
    expect(result.payload?.notice?.message).toMatch(/reloading/i);
    expect(result.payload?.reloadScheduled).toBe(true);
    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith("workbench.action.restartExtensionHost");
  });

  it("reloads manually when no saved account is selected", async () => {
    vi.mocked(vscode.commands.executeCommand).mockReset().mockResolvedValue(undefined);
    const result = await executeDashboardActionMessage({ ...createContext(), hostKind: "webview" }, {
      type: "dashboard:action",
      action: "reloadPrompt",
      requestId: "req-reload-no-account",
      payload: { forceReload: true }
    });
    expect(result.status).toBe("completed");
    expect(result.payload?.notice?.message).toMatch(/reloading/i);
    expect(result.payload?.reloadScheduled).toBe(true);
    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith("workbench.action.restartExtensionHost");
  });

  it("switches directly for the port dashboard and schedules reload after its response", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: (key: string, fallback?: unknown) => key === "autoSwitchReloadWindowEnabled" ? true : fallback
    } as vscode.WorkspaceConfiguration);
    setCurrentWindowRuntimeAccountId("current-window-account");
    vi.mocked(vscode.commands.executeCommand).mockClear();
    const account = {
      id: "browser-target",
      email: "browser@example.com",
      isActive: false,
      tokenRefreshEnabled: false
    };
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      switchAccount: vi.fn().mockResolvedValue({ ...account, isActive: true }),
      flush: vi.fn().mockResolvedValue(undefined)
    } as unknown as DashboardActionContext["repo"];
    const context = { ...createContext(), repo, hostKind: "browser" as const };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "switch",
      requestId: "req-browser-switch",
      accountId: account.id
    });

    expect(result.status).toBe("completed");
    expect(repo.switchAccount).toHaveBeenCalledWith(account.id, { forceTokenRefresh: false });
    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith("codexManager.switchAccount", expect.anything());
    expect(result.payload).toMatchObject({
      reloadScheduled: true,
      notice: { level: "info", message: `Switched to ${account.email}. Reloading Codex…` }
    });
    expect(result.payload?.reloadRequired).toBeUndefined();
    setCurrentWindowRuntimeAccountId(undefined);
  });

  it("password-enables Rescue before manually switching a claimed account", async () => {
    setCurrentWindowRuntimeAccountId("current-window-account");
    const account = {
      id: "claimed-target",
      email: "claimed@example.com",
      isActive: false,
      tokenRefreshEnabled: false
    };
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      switchAccount: vi.fn().mockResolvedValue({ ...account, isActive: true }),
      flush: vi.fn().mockResolvedValue(undefined)
    } as unknown as DashboardActionContext["repo"];
    const setEncryptedSyncRegistryOverride = vi.fn().mockResolvedValue(true);
    const context = {
      ...createContext(),
      repo,
      hostKind: "browser" as const,
      setEncryptedSyncRegistryOverride
    };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "switch",
      requestId: "req-claimed-switch",
      accountId: account.id,
      payload: { passphrase: "shared-password" }
    });

    expect(result.status).toBe("completed");
    expect(setEncryptedSyncRegistryOverride).toHaveBeenCalledWith(true, "shared-password");
    expect(repo.switchAccount).toHaveBeenCalledWith(account.id, { forceTokenRefresh: false });
    expect(result.payload?.notice?.message).toContain("Rescue enabled. Automation resumed.");
    setCurrentWindowRuntimeAccountId(undefined);
  });

  it("does not switch a claimed account when Rescue password verification fails", async () => {
    const account = { id: "claimed-target", email: "claimed@example.com", isActive: false };
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      switchAccount: vi.fn()
    } as unknown as DashboardActionContext["repo"];
    const context = {
      ...createContext(),
      repo,
      hostKind: "browser" as const,
      setEncryptedSyncRegistryOverride: vi.fn().mockResolvedValue(false)
    };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "switch",
      requestId: "req-claimed-switch-wrong-password",
      accountId: account.id,
      payload: { passphrase: "wrong-password" }
    });

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toMatch(/not switched.*password/i);
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("revalidates a browser switch target and avoids switching an account that became active", async () => {
    const stale = {
      id: "browser-race-target",
      email: "race@example.com",
      isActive: false,
      tokenRefreshEnabled: false
    };
    const current = { ...stale, isActive: true };
    const repo = {
      getAccount: vi.fn().mockResolvedValueOnce(stale).mockResolvedValueOnce(current),
      lockAutoSwitchForManualSelection: vi.fn(async () => undefined),
      switchAccount: vi.fn(),
      flush: vi.fn().mockResolvedValue(undefined)
    } as unknown as DashboardActionContext["repo"];
    const context = { ...createContext(), repo, hostKind: "browser" as const };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "switch",
      requestId: "req-browser-switch-race",
      accountId: stale.id
    });

    expect(result.status).toBe("completed");
    expect(repo.switchAccount).not.toHaveBeenCalled();
    expect(result.payload?.notice?.message).toContain("race@example.com is already active.");
    expect(repo.lockAutoSwitchForManualSelection).toHaveBeenCalledWith(stale.id);
    expect(result.payload?.notice?.message).not.toContain("Auto Switch is paused");
  });

  it("keeps the VS Code webview switch on the registered VS Code command", async () => {
    vi.mocked(vscode.commands.executeCommand).mockReset().mockResolvedValue(undefined);
    const account = { id: "webview-target", email: "webview@example.com", isActive: false };
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      switchAccount: vi.fn(),
      flush: vi.fn().mockResolvedValue(undefined)
    } as unknown as DashboardActionContext["repo"];

    const result = await executeDashboardActionMessage(
      { ...createContext(), repo, hostKind: "webview" },
      {
        type: "dashboard:action",
        action: "switch",
        requestId: "req-webview-switch",
        accountId: account.id
      }
    );

    expect(result.status).toBe("completed");
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("codexManager.switchAccount", account);
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("requires browser confirmation and removes directly after it is supplied", async () => {
    vi.mocked(vscode.window.showWarningMessage).mockClear();
    const account = { id: "remove-target", email: "remove@example.com" };
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      removeAccount: vi.fn().mockResolvedValue(undefined),
      flush: vi.fn().mockResolvedValue(undefined)
    } as unknown as DashboardActionContext["repo"];
    const context = { ...createContext(), repo, hostKind: "browser" as const };

    const unconfirmed = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "remove",
      requestId: "req-browser-remove-unconfirmed",
      accountId: account.id
    });
    const confirmed = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "remove",
      requestId: "req-browser-remove-confirmed",
      accountId: account.id,
      payload: { confirmed: true }
    });

    expect(unconfirmed.status).toBe("failed");
    expect(confirmed.status).toBe("completed");
    expect(repo.removeAccount).toHaveBeenCalledTimes(1);
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
    expect(confirmed.payload?.notice?.message).toContain("remove@example.com");
  });

  it("accepts a confirmed remove from the VS Code dashboard popover without opening a native prompt", async () => {
    const account = { id: "webview-remove-target", email: "webview-remove@example.com" };
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      removeAccount: vi.fn().mockResolvedValue(undefined),
      flush: vi.fn().mockResolvedValue(undefined)
    } as unknown as DashboardActionContext["repo"];
    const context = { ...createContext(), repo, hostKind: "webview" as const };
    vi.mocked(vscode.window.showWarningMessage).mockClear();

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "remove",
      requestId: "req-webview-remove-confirmed",
      accountId: account.id,
      payload: { confirmed: true }
    });

    expect(result.status).toBe("completed");
    expect(repo.removeAccount).toHaveBeenCalledWith(account.id);
    expect(vscode.window.showWarningMessage).not.toHaveBeenCalled();
  });

  it("uses the port host encrypted-sync callbacks instead of VS Code prompts", async () => {
    vi.mocked(vscode.commands.executeCommand).mockClear();
    const configureEncryptedSync = vi.fn().mockResolvedValue(true);
    const context = {
      ...createContext(),
      hostKind: "browser" as const,
      configureEncryptedSync
    };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "configureEncryptedSync",
      requestId: "req-browser-configure-sync",
      payload: { passphrase: "secret-passphrase", passphraseConfirmation: "secret-passphrase" }
    });

    expect(result.status).toBe("completed");
    expect(configureEncryptedSync).toHaveBeenCalledWith("secret-passphrase", "secret-passphrase", undefined);
    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith("codexManager.configureEncryptedSync");
    expect(result.payload?.notice?.message).toMatch(/password saved/i);
  });

  it("imports backup accounts without applying settings or switching accounts in ordinary import mode", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: vi.fn(),
      update,
      inspect: vi.fn()
    } as never);
    const repo = {
      importSharedAccountsWithSummary: vi.fn().mockResolvedValue({
        total: 1,
        successCount: 1,
        overwriteCount: 0,
        failedCount: 0,
        importedEmails: ["account@example.com"],
        failures: []
      }),
      restoreAccountsFromSharedJson: vi.fn(),
      getAccount: vi.fn(),
      switchAccount: vi.fn()
    } as unknown as DashboardActionContext["repo"];
    const backup = {
      format: "codex-manager-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      accounts: [{ email: "account@example.com" }],
      activeAccountId: "account-1",
      settings: { dashboardTheme: "dark" },
      logs: []
    };

    const result = await executeDashboardActionMessage(
      { ...createContext(), repo },
      {
        type: "dashboard:action",
        action: "importSharedJson",
        requestId: "req-safe-backup-import",
        payload: { jsonText: JSON.stringify(backup) }
      }
    );

    expect(result.status).toBe("completed");
    expect(repo.importSharedAccountsWithSummary).toHaveBeenCalledWith([{ email: "account@example.com" }]);
    expect(repo.restoreAccountsFromSharedJson).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("reports a direct JSON import with no valid accounts as a failure and notification", async () => {
    const repo = {
      importSharedAccountsWithSummary: vi.fn().mockResolvedValue({
        total: 1,
        successCount: 0,
        overwriteCount: 0,
        failedCount: 1,
        importedEmails: [],
        failures: [{ index: 0, message: "Shared account JSON does not include valid tokens" }]
      })
    } as unknown as DashboardActionContext["repo"];

    const result = await executeDashboardActionMessage(
      { ...createContext(), repo },
      {
        type: "dashboard:action",
        action: "importSharedJson",
        requestId: "req-invalid-direct-import",
        payload: { jsonText: JSON.stringify({ email: "account@example.com" }) }
      }
    );

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toContain("does not include valid tokens");
    expect(vscode.window.showErrorMessage).toHaveBeenCalledWith(
      expect.stringContaining("does not include valid tokens")
    );
  });

  it("reports partial JSON import as a warning while preserving the successful result", async () => {
    const repo = {
      importSharedAccountsWithSummary: vi.fn().mockResolvedValue({
        total: 2,
        successCount: 1,
        overwriteCount: 0,
        failedCount: 1,
        importedEmails: ["account@example.com"],
        failures: [{ index: 1, message: "Missing tokens" }]
      })
    } as unknown as DashboardActionContext["repo"];

    const result = await executeDashboardActionMessage(
      { ...createContext(), repo },
      {
        type: "dashboard:action",
        action: "importSharedJson",
        requestId: "req-partial-direct-import",
        payload: { jsonText: JSON.stringify([{ email: "account@example.com" }, {}]) }
      }
    );

    expect(result.status).toBe("completed");
    expect(result.payload?.importResult?.successCount).toBe(1);
    expect(result.payload?.notice?.level).toBe("warning");
    expect(vscode.window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining("Missing tokens"));
  });

  it("applies backup settings and the active account only in explicit recovery mode", async () => {
    const update = vi.fn().mockResolvedValue(undefined);
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({
      get: vi.fn(),
      update,
      inspect: vi.fn()
    } as never);
    const repo = {
      importSharedAccountsWithSummary: vi.fn(),
      restoreAccountsFromSharedJson: vi
        .fn()
        .mockResolvedValue({ restoredCount: 1, restoredEmails: ["account@example.com"] }),
      getAccount: vi.fn().mockResolvedValue({ id: "account-1" }),
      switchAccount: vi.fn().mockResolvedValue(undefined)
    } as unknown as DashboardActionContext["repo"];
    const backup = {
      format: "codex-manager-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      accounts: [{ email: "account@example.com" }],
      activeAccountId: "account-1",
      settings: { dashboardTheme: "dark" },
      logs: []
    };

    const result = await executeDashboardActionMessage(
      { ...createContext(), repo },
      {
        type: "dashboard:action",
        action: "importSharedJson",
        requestId: "req-recovery-import",
        payload: { jsonText: JSON.stringify(backup), recoveryMode: true }
      }
    );

    expect(result.status).toBe("completed");
    expect(repo.restoreAccountsFromSharedJson).toHaveBeenCalledWith([{ email: "account@example.com" }]);
    expect(repo.importSharedAccountsWithSummary).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith("dashboardTheme", "dark", vscode.ConfigurationTarget.Global);
    expect(repo.switchAccount).toHaveBeenCalledWith("account-1");
  });

  it("does not block a reload prompt when another window already has the same action in flight", async () => {
    const blocker = new CrossWindowOperationCoordinator(operationDirectory);
    let releaseBlocker!: () => void;
    let blockerStarted!: () => void;
    const blocked = new Promise<void>((resolve) => {
      releaseBlocker = resolve;
    });
    const started = new Promise<void>((resolve) => {
      blockerStarted = resolve;
    });
    const heldAction = blocker.runExclusive("dashboard:reloadPrompt:account-1", "Reload prompt", async () => {
      blockerStarted();
      await blocked;
    });
    await started;

    setCurrentWindowRuntimeAccountId("account-before-reload");
    vi.mocked(vscode.window.showInformationMessage).mockResolvedValue("Later" as never);
    const account = { id: "account-1", email: "dev@example.com" };
    const context = {
      ...createContext(),
      repo: {
        getAccount: vi.fn().mockResolvedValue(account)
      } as unknown as DashboardActionContext["repo"]
    };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "reloadPrompt",
      requestId: "req-reload-unblocked",
      accountId: account.id
    });

    expect(result.status).toBe("completed");
    expect(vscode.window.showInformationMessage).toHaveBeenCalled();
    releaseBlocker();
    await heldAction;
  });

  it("forces a panel state publish for refreshView", async () => {
    const publishState = vi.fn().mockResolvedValue(undefined);
    const result = await executeDashboardActionMessage(
      {
        context: {} as DashboardActionContext["context"],
        repo: {} as DashboardActionContext["repo"],
        resolveLanguage: () => "en",
        schedulePublishState: vi.fn(),
        publishState,
        oauth: {} as DashboardActionContext["oauth"],
      },
      {
        type: "dashboard:action",
        action: "refreshView",
        requestId: "req-1"
      }
    );

    expect(publishState).toHaveBeenCalledWith(true);
    expect(result.status).toBe("completed");
  });

  it("waits for verified quota before reporting reset completion", async () => {
    const { context, repo, account } = createResetContext();
    vi.mocked(vscode.window.showInformationMessage).mockClear();
    let releaseRefresh!: () => void;
    const refreshed = new Promise<void>((resolve) => { releaseRefresh = resolve; });
    refreshQuotaMock.mockImplementationOnce(async () => {
      const requestStartedAt = Date.now();
      await refreshed;
      return { quota: usableResetQuota(), requestStartedAt };
    });
    consumeResetCreditMock.mockImplementationOnce(async () => {
      expect(repo.beginResetCreditAttempt).toHaveBeenCalledOnce();
      expect(repo.flush).toHaveBeenCalledTimes(2);
    });
    const pending = executeDashboardActionMessage(context, {
      type: "dashboard:action", action: "consumeResetCredit", requestId: "reset-verify-wait",
      accountId: account.id, payload: { confirmed: true }
    });
    await vi.waitFor(() => expect(refreshQuotaMock).toHaveBeenCalledOnce());
    expect(vscode.window.showInformationMessage).not.toHaveBeenCalled();
    expect(account.resetCreditAttempt).toBeDefined();
    releaseRefresh();
    const result = await pending;
    expect(result.status).toBe("completed");
    expect(result.payload?.notice?.message).toContain("Rate limit has been reset");
    expect(consumeResetCreditMock).toHaveBeenCalledWith("access-token", "acct-1", expect.stringMatching(/^cr-/));
    expect(repo.completeResetCreditAttempt).toHaveBeenCalledOnce();
    expect(account.resetCreditAttempt).toBeUndefined();
    expect(account.quotaSummary!.weeklyPercentage).toBe(90);
  });

  it("fences an ineligible reset credit by ID and publishes the updated count", async () => {
    const { context, repo, account } = createResetContext();
    consumeResetCreditMock.mockRejectedValueOnce(new APIError("Consume reset credit returned 403: rate_limit_reset_ineligible", {
      statusCode: 403, context: { errorCode: "rate_limit_reset_ineligible" }
    }));
    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action", action: "consumeResetCredit", requestId: "reset-ineligible",
      accountId: account.id, payload: { confirmed: true }
    });
    expect(repo.excludeResetCredit).toHaveBeenCalledWith(account.id, "old-credit");
    expect(account.quotaSummary!.resetCreditsAvailable).toBe(1);
    expect(account.quotaSummary!.resetCreditsExcludedIds).toEqual(["old-credit"]);
    expect(repo.completeResetCreditAttempt).toHaveBeenCalledOnce();
    expect(context.schedulePublishState).toHaveBeenCalled();
    expect(result.status).toBe("failed");
  });

  it("reports reset cancellation without redeeming a credit", async () => {
    const { context, account } = createResetContext();
    vi.mocked(vscode.window.showWarningMessage).mockResolvedValueOnce(undefined);
    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action", action: "consumeResetCredit", requestId: "reset-cancel",
      accountId: account.id
    });
    expect(result.status).toBe("completed");
    expect(result.payload?.notice?.message).toContain("cancelled");
    expect(fetchResetCreditsMock).not.toHaveBeenCalled();
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
  });

  it("reports an unavailable reset reserve without issuing a POST", async () => {
    const { context, account } = createResetContext();
    fetchResetCreditsMock.mockReset().mockResolvedValue({ availableCount: 0, credits: [] });
    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action", action: "consumeResetCredit", requestId: "reset-no-reserve",
      accountId: account.id, payload: { confirmed: true }
    });
    expect(result.status).toBe("failed");
    expect(result.errorMessage).toContain("No usable reset credits");
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
  });

  it("returns an uncertain POST failure and prevents a second redemption on retry", async () => {
    const { context, repo, account } = createResetContext();
    consumeResetCreditMock.mockRejectedValueOnce(new Error("connection closed after POST"));
    const message = { type: "dashboard:action" as const, action: "consumeResetCredit" as const,
      accountId: account.id, payload: { confirmed: true } };
    const first = await executeDashboardActionMessage(context, { ...message, requestId: "reset-uncertain-first" });
    const retry = await executeDashboardActionMessage(context, { ...message, requestId: "reset-uncertain-retry" });
    expect(first.status).toBe("failed");
    expect(first.errorMessage).toContain("connection closed");
    expect(retry.status).toBe("failed");
    expect(retry.errorMessage).toContain("unverified outcome");
    expect(consumeResetCreditMock).toHaveBeenCalledOnce();
    expect(account.resetCreditAttempt).toBeDefined();
    expect(repo.completeResetCreditAttempt).not.toHaveBeenCalled();
  });

  it("keeps the attempt fenced and returns a visible failure if quota verification is offline", async () => {
    const { context, repo, account } = createResetContext();
    refreshQuotaMock.mockRejectedValueOnce(new Error("quota verification offline"));
    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action", action: "consumeResetCredit", requestId: "reset-verification-offline",
      accountId: account.id, payload: { confirmed: true }
    });
    expect(result.status).toBe("failed");
    expect(result.errorMessage).toContain("quota verification offline");
    expect(account.resetCreditAttempt).toBeDefined();
    expect(repo.completeResetCreditAttempt).not.toHaveBeenCalled();
  });

  it("does not redeem a credit if its durable attempt cannot be saved", async () => {
    const { context, repo, account } = createResetContext();
    repo.beginResetCreditAttempt.mockRejectedValueOnce(new Error("attempt storage full"));
    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action", action: "consumeResetCredit", requestId: "reset-storage-full",
      accountId: account.id, payload: { confirmed: true }
    });
    expect(result.status).toBe("failed");
    expect(result.errorMessage).toContain("storage full");
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
  });

  it("does not claim success when the reserve expires during its durable fence write", async () => {
    const { context, repo, account } = createResetContext();
    const startedAt = Date.now();
    const now = vi.spyOn(Date, "now").mockReturnValue(startedAt);
    fetchResetCreditsMock.mockReset().mockResolvedValue({ availableCount: 1,
      credits: [{ id: "expiring-credit", status: "available" }], nextExpiresAt: startedAt / 1000 + 0.5 });
    repo.beginResetCreditAttempt.mockImplementationOnce(async (_id, requestId, availableBefore) => {
      account.resetCreditAttempt = { requestId, attemptedAt: startedAt, availableBefore };
      now.mockReturnValue(startedAt + 1000);
    });
    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action", action: "consumeResetCredit", requestId: "reset-expired-during-write",
      accountId: account.id, payload: { confirmed: true }
    });
    expect(result.status).toBe("failed");
    expect(result.errorMessage).toMatch(/cancelled|expired|no usable/i);
    expect(consumeResetCreditMock).not.toHaveBeenCalled();
    expect(account.resetCreditAttempt).toBeUndefined();
  });

  it("keeps dashboard refresh separate from encrypted sync when enabled", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValueOnce({
      get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" ? true : fallback)
    } as unknown as vscode.WorkspaceConfiguration);
    const context = createContext();

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "refreshView",
      requestId: "req-global-refresh"
    });

    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith("codexManager.syncNow");
    expect(context.publishState).toHaveBeenCalledWith(true);
    expect(result.status).toBe("completed");
    expect(result.payload?.notice).toBeUndefined();
  });

  it("uses the refreshed dashboard state as quota refresh feedback", async () => {
    const context = createContext();
    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "refreshAll",
      requestId: "req-quota-refresh"
    });

    expect(result.status).toBe("completed");
    expect(result.payload?.notice).toBeUndefined();
  });

  it("reports an inconclusive manual encrypted sync as a failed action", async () => {
    vi.mocked(vscode.commands.executeCommand).mockResolvedValue(false);
    const context = createContext();

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "syncNow",
      requestId: "req-sync"
    });

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toMatch(/no authenticated connection/i);
    expect(result.errorMessage).toContain("Accounts > Turn on Settings Sync");
    expect(result.errorMessage).toContain("Settings > General");
    expect(context.schedulePublishState).toHaveBeenCalled();
  });

  it.each(["browser", "webview"] as const)("returns Settings Sync suspension guidance to the %s dashboard", async (hostKind) => {
    const message = "VS Code Settings Sync is suspended. Restart Visual Studio Code to resume.";
    vi.spyOn(encryptedSync, "getEncryptedSyncSettingsFailure").mockReturnValue(message);
    vi.mocked(vscode.commands.executeCommand).mockResolvedValue(false);
    const context = createContext();
    context.hostKind = hostKind;
    context.syncEncryptedAccounts = vi.fn(async () => false);
    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action", action: "syncNow", requestId: "req-sync-suspended"
    });
    expect(result.status).toBe("failed");
    expect(result.errorMessage).toBe(message);
    vi.mocked(encryptedSync.getEncryptedSyncSettingsFailure).mockRestore();
  });

  it("requires the dashboard password modal instead of opening a native prompt", async () => {
    vi.mocked(vscode.commands.executeCommand).mockClear();
    vi.mocked(vscode.window.showInputBox).mockClear();
    const context = createContext();

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "configureEncryptedSync",
      requestId: "req-configure-sync"
    });

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toMatch(/dashboard/i);
    expect(vscode.window.showInputBox).not.toHaveBeenCalled();
    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith("codexManager.configureEncryptedSync");
    expect(context.schedulePublishState).toHaveBeenCalled();
  });

  it("reports stale and missing account targets instead of completing silently", async () => {
    const repo = {
      getAccount: vi.fn().mockResolvedValue(undefined)
    } as unknown as DashboardActionContext["repo"];

    const missingTarget = await executeDashboardActionMessage(
      { ...createContext(), repo },
      {
        type: "dashboard:action",
        action: "refresh",
        requestId: "req-missing-target"
      }
    );
    const staleTarget = await executeDashboardActionMessage(
      { ...createContext(), repo },
      {
        type: "dashboard:action",
        action: "refresh",
        requestId: "req-stale-target",
        accountId: "deleted-account"
      }
    );

    expect(missingTarget.status).toBe("failed");
    expect(missingTarget.errorMessage).toMatch(/requires an account/i);
    expect(staleTarget.status).toBe("failed");
    expect(staleTarget.errorMessage).toMatch(/no longer exists/i);
  });

  it("reports invalid action input instead of completing silently", async () => {
    const result = await executeDashboardActionMessage(createContext(), {
      type: "dashboard:action",
      action: "copyText",
      requestId: "req-copy"
    });

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toMatch(/no text/i);
  });

  it("updates account claim enablement and republishes dashboard state", async () => {
    vi.mocked(vscode.workspace.getConfiguration)
      .mockReset()
      .mockReturnValue({
        get: (_key: string, fallback?: unknown) => fallback
      } as unknown as vscode.WorkspaceConfiguration);
    vi.mocked(vscode.commands.executeCommand).mockReset().mockResolvedValue(undefined);
    const account = { id: "account-1", email: "dev@example.com", enabled: false };
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      setAccountEnabled: vi.fn().mockResolvedValue({ ...account, enabled: true })
    } as unknown as DashboardActionContext["repo"];
    const context = { ...createContext(), repo };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "toggleAccountEnabled",
      requestId: "req-enable",
      accountId: account.id
    });

    expect(repo.setAccountEnabled).toHaveBeenCalledWith(account.id, true);
    expect(context.schedulePublishState).toHaveBeenCalled();
    expect(result.status).toBe("completed");
    expect(result.payload?.notice?.message).toContain("enabled on this PC");
  });

  it("honors an explicit enable request when synchronized account state is stale", async () => {
    const account = { id: "account-rescue", email: "rescue@example.com", enabled: true };
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      setAccountEnabled: vi.fn().mockResolvedValue(account)
    } as unknown as DashboardActionContext["repo"];
    const context = { ...createContext(), repo };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "toggleAccountEnabled",
      requestId: "req-explicit-rescue-enable",
      accountId: account.id,
      payload: { enabled: true }
    });

    expect(repo.setAccountEnabled).toHaveBeenCalledWith(account.id, true);
    expect(context.schedulePublishState).toHaveBeenCalled();
    expect(result.status).toBe("completed");
  });

  it("completes an account toggle without waiting for encrypted sync", async () => {
    vi.mocked(vscode.workspace.getConfiguration)
      .mockReset()
      .mockReturnValue({
        get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" ? true : fallback)
      } as unknown as vscode.WorkspaceConfiguration);
    vi.mocked(vscode.commands.executeCommand).mockReset().mockResolvedValue(true);
    const account = { id: "account-1", email: "dev@example.com", enabled: true };
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      setAccountEnabled: vi.fn().mockResolvedValue({ ...account, enabled: false })
    } as unknown as DashboardActionContext["repo"];
    const context = { ...createContext(), repo };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "toggleAccountEnabled",
      requestId: "req-disable-sync",
      accountId: account.id
    });

    expect(vscode.commands.executeCommand).not.toHaveBeenCalledWith("codexManager.syncNow", expect.anything());
    expect(result.status).toBe("completed");
    expect(result.payload?.notice?.message).toContain("disabled on this PC");
  });

  it.each(["browser", "vscode"] as const)("keeps disabled current authentication loaded in the %s dashboard", async (hostKind) => {
    const account = {
      id: "current-account",
      email: "current@example.com",
      enabled: true,
      isActive: true
    };
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      setAccountEnabled: vi.fn().mockResolvedValue({ ...account, enabled: false })
    } as unknown as DashboardActionContext["repo"];

    const result = await executeDashboardActionMessage(
      { ...createContext(), repo, hostKind },
      {
        type: "dashboard:action",
        action: "toggleAccountEnabled",
        requestId: "req-disable-current",
        accountId: account.id,
        payload: { enabled: false }
      }
    );

    expect(result.status).toBe("completed");
    expect(result.payload?.notice?.message).toContain("stays loaded until you manually choose Unload");
    expect(result.payload?.actionPrompts).toBeUndefined();
    expect(unloadAuthFileMock).not.toHaveBeenCalled();

  });

  it("does not block an account toggle while a background account task is running", async () => {
    const blocker = new CrossWindowOperationCoordinator(operationDirectory);
    const account = { id: "account-toggle", email: "toggle@example.com", enabled: true };
    let release!: () => void;
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    const held = blocker.runExclusive(`background:quota-refresh:${account.id}`, "Quota refresh", async () => {
      started();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    await startedPromise;
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      setAccountEnabled: vi.fn().mockResolvedValue({ ...account, enabled: false })
    } as unknown as DashboardActionContext["repo"];

    const result = await executeDashboardActionMessage(
      { ...createContext(), repo },
      {
        type: "dashboard:action",
        action: "toggleAccountEnabled",
        requestId: "req-toggle-background-busy",
        accountId: account.id
      }
    );

    expect(result.status).toBe("completed");
    expect(repo.setAccountEnabled).toHaveBeenCalledWith(account.id, false);
    release();
    await held;
  });

  it("completes an account toggle locally when another window already owns sync", async () => {
    vi.mocked(vscode.workspace.getConfiguration)
      .mockReset()
      .mockReturnValue({
        get: (key: string, fallback?: unknown) => (key === "encryptedSyncEnabled" ? true : fallback)
      } as unknown as vscode.WorkspaceConfiguration);
    vi.mocked(vscode.commands.executeCommand)
      .mockReset()
      .mockRejectedValue(new CrossWindowOperationBusyError("Encrypted account sync"));
    const account = { id: "account-1", email: "dev@example.com", enabled: true };
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      setAccountEnabled: vi.fn().mockResolvedValue({ ...account, enabled: false })
    } as unknown as DashboardActionContext["repo"];
    const context = { ...createContext(), repo };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "toggleAccountEnabled",
      requestId: "req-disable-sync-busy",
      accountId: account.id
    });

    expect(repo.setAccountEnabled).toHaveBeenCalledWith(account.id, false);
    expect(context.schedulePublishState).toHaveBeenCalled();
    expect(result.status).toBe("completed");
    expect(result.payload?.notice?.message).toContain("disabled on this PC");
  });

  it("returns account claim enablement failures to the dashboard", async () => {
    const account = { id: "account-1", email: "dev@example.com", enabled: true };
    const repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      setAccountEnabled: vi.fn().mockRejectedValue(new Error("local index is read-only"))
    } as unknown as DashboardActionContext["repo"];
    const context = { ...createContext(), repo };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "toggleAccountEnabled",
      requestId: "req-disable",
      accountId: account.id
    });

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toMatch(/read-only/i);
    expect(context.schedulePublishState).toHaveBeenCalled();
  });

  it("defers the onboarding network sync after saving its passphrase", async () => {
    vi.mocked(vscode.commands.executeCommand).mockResolvedValue(true);
    const context = createContext();

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "configureEncryptedSync",
      requestId: "req-configure-sync-deferred",
      payload: {
        passphrase: "secret-passphrase",
        passphraseConfirmation: "secret-passphrase",
        deferSync: true
      }
    });

    expect(result.status).toBe("completed");
    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("codexManager.configureEncryptedSync", {
      passphrase: "secret-passphrase",
      confirmation: "secret-passphrase",
      deferSync: true
    });
    expect(result.payload?.notice?.message).toMatch(/continuing in the background/i);
  });

  it("persists onboarding completion and returns visible terminal feedback", async () => {
    const context = createContext();
    const update = vi.fn().mockResolvedValue(undefined);
    context.context = { globalState: { update } } as unknown as DashboardActionContext["context"];

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "completeOnboarding",
      requestId: "req-complete-onboarding"
    });

    expect(result.status).toBe("completed");
    expect(result.payload?.notice?.message).toMatch(/stay dismissed after extension updates/i);
    expect(update).toHaveBeenCalledWith("codexManager.onboarding.v1.completed", true);
    expect(context.schedulePublishState).toHaveBeenCalled();
  });

  it("disables every saved account and reports the completed bulk action", async () => {
    const accounts = [
      { id: "account-enabled", email: "enabled@example.com", enabled: true },
      { id: "account-disabled", email: "disabled@example.com", enabled: false }
    ];
    const repo = {
      listAccounts: vi.fn().mockResolvedValue(accounts),
      setAccountEnabled: vi.fn().mockResolvedValue(undefined)
    } as unknown as DashboardActionContext["repo"];
    const context = { ...createContext(), repo };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "disableAll",
      requestId: "req-disable-all"
    });

    expect(repo.setAccountEnabled).toHaveBeenCalledTimes(1);
    expect(repo.setAccountEnabled).toHaveBeenCalledWith("account-enabled", false);
    expect(context.schedulePublishState).toHaveBeenCalled();
    expect(result.status).toBe("completed");
    expect(result.payload?.batchResult).toMatchObject({
      kind: "disable_all",
      successCount: 2,
      failedCount: 0,
      failures: []
    });
    expect(result.payload?.notice?.message).toBe("Disabled 2 accounts.");
  });

  it("enables every valid account while skipping accounts that need reauthorization", async () => {
    const accounts = [
      { id: "valid-disabled", email: "valid@example.com", enabled: false },
      { id: "valid-enabled", email: "already@example.com", enabled: true },
      {
        id: "invalid-auth",
        email: "invalid@example.com",
        enabled: false,
        quotaError: { code: "unauthorized", message: "401 unauthorized", timestamp: Date.now() }
      },
      { id: "missing-credentials", email: "missing@example.com", enabled: false }
    ];
    const repo = {
      listAccounts: vi.fn().mockResolvedValue(accounts),
      getTokens: vi.fn(async (id: string) =>
        id === "missing-credentials" ? undefined : { accessToken: "access", idToken: "id", refreshToken: "refresh" }
      ),
      setAccountEnabled: vi.fn().mockResolvedValue(undefined)
    } as unknown as DashboardActionContext["repo"];
    const context = { ...createContext(), repo };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "enableAllValid",
      requestId: "req-enable-all-valid"
    });

    expect(repo.getTokens).toHaveBeenCalledTimes(4);
    expect(repo.setAccountEnabled).toHaveBeenCalledTimes(1);
    expect(repo.setAccountEnabled).toHaveBeenCalledWith("valid-disabled", true);
    expect(context.schedulePublishState).toHaveBeenCalled();
    expect(result.status).toBe("completed");
    expect(result.payload?.batchResult).toMatchObject({
      kind: "enable_all_valid",
      successCount: 2,
      failedCount: 0,
      failures: []
    });
    expect(result.payload?.notice).toEqual({
      level: "info",
      message: "Enabled 2 valid accounts; skipped 2 invalid accounts."
    });
  });

  it("schedules a browser account change for the running Codex extension despite a retired Off setting", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) => key === "autoSwitchReloadWindowEnabled" ? false : fallback } as never);
    setCurrentWindowRuntimeAccountId("previous");
    vi.mocked(vscode.commands.executeCommand).mockReset();
    const account = { id: "reload-off-target", email: "target@example.test", isActive: false };
    const repo = { getAccount: async () => account, switchAccount: vi.fn(async () => account), flush: async () => undefined };
    const result = await executeDashboardActionMessage({ ...createContext(), repo: repo as never, hostKind: "browser" }, {
      type: "dashboard:action", action: "switch", requestId: "reload-off-switch", accountId: account.id
    });
    expect(result).toMatchObject({ status: "completed", payload: { reloadScheduled: true,
      notice: { message: expect.stringContaining("Reloading Codex") } } });
    expect(vscode.commands.executeCommand).not.toHaveBeenCalled();
  });

  it("retries a browser reload for the already-active isolated account without another auth write", async () => {
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) =>
      ["autoSwitchReloadWindowEnabled", "crossWindowAccountModeEnabled"].includes(key) ? true : fallback } as never);
    setCurrentWindowRuntimeAccountId(undefined);
    const account = { id: "isolated-retry", email: "target@example.test", isActive: true };
    const repo = { getAccount: async () => account, switchAccount: vi.fn(), flush: async () => undefined };
    const result = await executeDashboardActionMessage({ ...createContext(), repo: repo as never, hostKind: "browser" }, {
      type: "dashboard:action", action: "switch", requestId: "isolated-retry-switch", accountId: account.id
    });
    expect(result.payload?.reloadScheduled).toBe(true);
    expect(repo.switchAccount).not.toHaveBeenCalled();
  });

  it("reports accounts that encrypted sync prevents Enable All from claiming", async () => {
    const account = { id: "foreign-claim", email: "claimed@example.com", enabled: false };
    const repo = {
      listAccounts: vi.fn().mockResolvedValue([account]),
      getTokens: vi.fn().mockResolvedValue({ accessToken: "access", idToken: "id", refreshToken: "refresh" }),
      setAccountEnabled: vi.fn().mockRejectedValue(new Error("Account is claimed by another PC."))
    } as unknown as DashboardActionContext["repo"];

    const result = await executeDashboardActionMessage(
      { ...createContext(), repo },
      {
        type: "dashboard:action",
        action: "enableAllValid",
        requestId: "req-enable-all-valid-partial"
      }
    );

    expect(result.status).toBe("completed");
    expect(result.payload?.batchResult).toMatchObject({
      kind: "enable_all_valid",
      successCount: 0,
      failedCount: 1,
      failures: [{ accountId: "foreign-claim", message: "Account is claimed by another PC." }]
    });
    expect(result.payload?.notice).toEqual({
      level: "warning",
      message:
        "Enabled 0 valid accounts; skipped 0 invalid accounts. 1 account failed. First error: Account is claimed by another PC."
    });
  });

  it("keeps Disable All completed but warns when one account cannot be disabled", async () => {
    const accounts = [
      { id: "account-good", email: "good@example.com", enabled: true },
      { id: "account-bad", email: "bad@example.com", enabled: true }
    ];
    const repo = {
      listAccounts: vi.fn().mockResolvedValue(accounts),
      setAccountEnabled: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("local index is read-only"))
    } as unknown as DashboardActionContext["repo"];
    const context = { ...createContext(), repo };

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "disableAll",
      requestId: "req-disable-all-partial"
    });

    expect(result.status).toBe("completed");
    expect(result.payload?.notice).toBeUndefined();
    expect(result.payload?.batchResult).toMatchObject({
      kind: "disable_all",
      successCount: 1,
      failedCount: 1,
      failures: [{ accountId: "account-bad", email: "bad@example.com", message: "local index is read-only" }]
    });
    expect(context.schedulePublishState).toHaveBeenCalled();
  });

  it("returns password-gated claim bypass outcomes to the dashboard", async () => {
    const context = createContext();
    vi.mocked(vscode.commands.executeCommand).mockResolvedValueOnce(true);

    const enabled = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "setEncryptedSyncRegistryOverride",
      requestId: "req-bypass-on",
      payload: { enabled: true, passphrase: "dashboard password" }
    });

    expect(vscode.commands.executeCommand).toHaveBeenCalledWith("codexManager.setEncryptedSyncRegistryOverride", true, {
      passphrase: "dashboard password"
    });
    expect(enabled.status).toBe("completed");
    expect(enabled.payload?.notice).toBeUndefined();
    expect(context.schedulePublishState).toHaveBeenCalled();

    vi.mocked(vscode.commands.executeCommand).mockResolvedValueOnce(true);
    const disabled = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "setEncryptedSyncRegistryOverride",
      requestId: "req-bypass-off",
      payload: { enabled: false }
    });

    expect(vscode.commands.executeCommand).toHaveBeenCalledWith(
      "codexManager.setEncryptedSyncRegistryOverride",
      false,
      { passphrase: undefined }
    );
    expect(disabled.status).toBe("completed");
    expect(disabled.payload?.notice).toBeUndefined();

    vi.mocked(vscode.commands.executeCommand).mockResolvedValueOnce(false);
    const rejected = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "setEncryptedSyncRegistryOverride",
      requestId: "req-bypass-rejected",
      payload: { enabled: true }
    });

    expect(rejected.status).toBe("failed");
    expect(rejected.errorMessage).toMatch(/not enabled/i);
  });

  it("allows duplicate refresh-view requests while another window is refreshing", async () => {
    const context = createContext();
    context.publishState = vi.fn().mockResolvedValue(undefined);

    const first = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "refreshView",
      requestId: "req-refresh-first"
    });
    const duplicate = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "refreshView",
      requestId: "req-refresh-duplicate"
    });

    expect(first.status).toBe("completed");
    expect(duplicate.status).toBe("completed");
    expect(context.publishState).toHaveBeenCalledTimes(2);
  });

  it("loads daily usage only for an explicit account action and caps the requested window", async () => {
    const context = createContext();
    context.context = {
      globalState: {
        get: vi.fn(),
        update: vi.fn().mockResolvedValue(undefined)
      }
    } as unknown as DashboardActionContext["context"];
    const account = { id: "usage-account", email: "usage@example.com" };
    context.repo = {
      getAccount: vi.fn().mockResolvedValue(account),
      getTokens: vi.fn().mockResolvedValue({
        accessToken: "eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.",
        idToken: "eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0."
      })
    } as unknown as DashboardActionContext["repo"];
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ days: 30, daily_usage: [{ date: new Date().toISOString().slice(0, 10), total_tokens: 42, clients: [{ client_id: 'codex_ide_vscode', text_total_tokens: 42 }] }] }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "getDailyUsage",
      accountId: account.id,
      requestId: "req-daily-usage",
      payload: { days: 365 }
    });

    expect(result.status).toBe("completed");
    expect(result.payload?.dailyUsage?.points[0]?.totalTokens).toBe(42);
    const request = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(Date.parse(request.searchParams.get("end_date")!) - Date.parse(request.searchParams.get("start_date")!)).toBe(30 * 86_400_000);
    expect(request.searchParams.get("workspace_user")).toBe("true");
    vi.unstubAllGlobals();
  });

  it('clears quota history through the standard action path and reports a failed save without false success', async () => {
    const ctx=createContext();const clear=vi.spyOn(usageHistory,'saveDashboardUsageHistory').mockResolvedValue();
    const request={type:'dashboard:action' as const,action:'clearUsageHistory' as const,requestId:'clear-quota'};
    await expect(executeDashboardActionMessage(ctx,request)).resolves.toMatchObject({status:'completed',payload:{notice:{level:'info',message:expect.stringContaining('continue recording')}}});
    expect(clear).toHaveBeenCalledWith(ctx.context,[]);expect(ctx.schedulePublishState).toHaveBeenCalledOnce();
    vi.mocked(ctx.schedulePublishState).mockClear();clear.mockRejectedValueOnce(new Error('Quota storage full'));
    await expect(executeDashboardActionMessage(ctx,{...request,requestId:'clear-quota-failed'})).resolves.toMatchObject({status:'failed',errorMessage:expect.stringContaining('Quota storage full')});
    expect(ctx.schedulePublishState).not.toHaveBeenCalled();
  });

  it.each(['browser', 'webview'] as const)('requires confirmation and reports capacity log storage errors to the initiating %s', async hostKind => {
    const ctx = { ...createContext(), hostKind };
    const clear = vi.spyOn(capacityHistory, 'clearCapacityHistory').mockResolvedValue();
    const storage = vi.spyOn(sqliteState, 'getSqliteStateStore').mockReturnValue(undefined);
    const run = (requestId: string, confirmed: boolean) => executeDashboardActionMessage(ctx, {
      type: 'dashboard:action', action: 'clearCapacityHistory', requestId, payload: { confirmed }
    });
    await expect(run('capacity-confirmation', false)).resolves.toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('Confirm clearing') });
    await expect(run('capacity-offline', true)).resolves.toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('storage is unavailable') });
    expect(clear).not.toHaveBeenCalled();
    storage.mockReturnValue({} as sqliteState.SqliteStateStore);
    clear.mockRejectedValueOnce(new Error('Capacity storage full'));
    await expect(run('capacity-storage-full', true)).resolves.toMatchObject({ status: 'failed', errorMessage: 'Capacity storage full' });
    expect(ctx.schedulePublishState).not.toHaveBeenCalled();
    await expect(run('capacity-cleared', true)).resolves.toMatchObject({ status: 'completed', payload: { notice: { message: expect.stringContaining('Capacity log cleared') } } });
    expect(ctx.schedulePublishState).toHaveBeenCalledOnce();
  });

  it("returns a visible failure when daily usage has no access token", async () => {
    const context = createContext();
    context.context = { globalState: { get: vi.fn(), update: vi.fn().mockResolvedValue(undefined) } } as never;
    context.repo = {
      getAccount: vi.fn().mockResolvedValue({ id: "usage-account", email: "usage@example.com" }),
      getTokens: vi.fn().mockResolvedValue(undefined)
    } as unknown as DashboardActionContext["repo"];

    const result = await executeDashboardActionMessage(context, {
      type: "dashboard:action",
      action: "getDailyUsage",
      accountId: "usage-account",
      requestId: "req-daily-usage-missing-token"
    });

    expect(result.status).toBe("failed");
    expect(result.errorMessage).toMatch(/access token/i);
  });

  it.each([false])("does not collect automatic usage with enabled=%s", async enabled => {
    const context = createContext();
    context.repo = { getAccount: vi.fn().mockResolvedValue({ id: "a" }), getTokens: vi.fn() } as never;
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) => key === "dailyTokenUsageEnabled" ? enabled ?? fallback : fallback } as never);
    const result = await executeDashboardActionMessage(context, { type: "dashboard:action", action: "getDailyUsage", accountId: "a", requestId: "disabled-usage", payload: { automatic: true } });
    expect(result.status).toBe("completed");
    expect(result.payload?.notice?.message).toMatch(/disabled/);
    expect(context.repo.getTokens).not.toHaveBeenCalled();
  });

  it("preserves credential failures when automatic token history is explicitly enabled", async () => {
    const context = createContext();
    context.context = { globalState: { get: vi.fn(), update: vi.fn().mockResolvedValue(undefined) } } as never;
    context.repo = { getAccount: vi.fn().mockResolvedValue({ id: "default-history" }), getTokens: vi.fn().mockResolvedValue(undefined) } as never;
    vi.mocked(vscode.workspace.getConfiguration).mockReturnValue({ get: (key: string, fallback: unknown) => key === "dailyTokenUsageEnabled" ? true : fallback } as never);
    const result = await executeDashboardActionMessage(context, { type: "dashboard:action", action: "getDailyUsage", accountId: "default-history", requestId: "default-automatic-history", payload: { automatic: true } });
    expect(context.repo.getTokens).toHaveBeenCalledOnce();
    expect(result.status).toBe("failed"); expect(result.errorMessage).toMatch(/access token/i);
  });

  it("rejects usage credentials for a different account before making a request", async () => {
    const context = createContext();
    context.context = { globalState: { get: vi.fn(), update: vi.fn().mockResolvedValue(undefined) } } as never;
    context.repo = { getAccount: vi.fn().mockResolvedValue({ id: "a", accountId: "expected" }),
      getTokens: vi.fn().mockResolvedValue({ accessToken: "token", accountId: "different" }) } as never;
    const result = await executeDashboardActionMessage(context, { type: "dashboard:action", action: "getDailyUsage", accountId: "a", requestId: "wrong-usage-account" });
    expect(result.status).toBe("failed");
    expect(result.errorMessage).toMatch(/different account/);
  });
});

function createContext(): DashboardActionContext {
  return {
    context: {} as DashboardActionContext["context"],
    repo: {} as DashboardActionContext["repo"],
    resolveLanguage: () => "en",
    schedulePublishState: vi.fn(),
    publishState: vi.fn(),
    oauth: {} as DashboardActionContext["oauth"],
  };
}

it('returns durable tag acknowledgements and forwards optimistic conflict checks', async () => {
  const ctx = createContext();
  const setAccountTags = vi.fn(async () => ({ id: 'tagged', tags: ['Work'], updatedAt: 10 }));
  ctx.repo = { getAccount: vi.fn(async () => ({ id: 'tagged' })), setAccountTags, flush: vi.fn(async () => undefined) } as never;
  const result = await executeDashboardActionMessage(ctx, { type: 'dashboard:action', action: 'setAccountTags', requestId: 'tag-save', accountId: 'tagged', payload: { tags: ['Work'], expectedTags: [] } });
  expect(result).toMatchObject({ status: 'completed', payload: { accountTags: { accountId: 'tagged', tags: ['Work'], updatedAt: 10 } } });
  expect(setAccountTags).toHaveBeenCalledWith('tagged', ['Work'], []);
  setAccountTags.mockRejectedValueOnce(new Error('Tags changed in another window.'));
  expect(await executeDashboardActionMessage(ctx, { type: 'dashboard:action', action: 'setAccountTags', requestId: 'tag-conflict', accountId: 'tagged', payload: { tags: ['New'], expectedTags: [] } })).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('changed in another window') });
});

describe('tag-level account actions', () => {
  function setup() {
    const accounts = [{ id: 'one', tags: ['Work', 'Keep'], enabled: true, updatedAt: 1 }, { id: 'two', tags: ['work'], enabled: false, updatedAt: 1 }, { id: 'other', tags: ['Personal'], enabled: true, updatedAt: 1 }];
    const repo = { listAccounts: vi.fn(async () => structuredClone(accounts)), getAccount: vi.fn(async (id: string) => structuredClone(accounts.find(account => account.id === id))),
      getTokens: vi.fn(async () => ({ accessToken: 'access', idToken: 'id', refreshToken: 'refresh' })), flush: vi.fn(async () => undefined), removeAccount: vi.fn(),
      setAccountTags: vi.fn(async (id: string, tags: string[]) => { const account = accounts.find(account => account.id === id)!; account.tags = [...new Set(tags)]; account.updatedAt++; return structuredClone(account); }),
      setAccountEnabled: vi.fn(async (id: string, enabled: boolean) => { const account = accounts.find(account => account.id === id)!; account.enabled = enabled; return structuredClone(account); }) };
    const ctx = { ...createContext(), repo: repo as never };
    const run = (patch = {}) => executeDashboardActionMessage(ctx, { type: 'dashboard:action', action: 'manageAccountTag', requestId: 'tag-group', payload: { tagName: 'Work', tagOperation: 'remove', confirmed: true, accountIds: ['one', 'two'], ...patch } });
    return { accounts, repo, run };
  }
  it('removes and renames labels while preserving accounts and other tags', async () => {
    const removed = setup();
    expect(await removed.run()).toMatchObject({ status: 'completed', payload: { tagResult: { successCount: 2, failedCount: 0 } } });
    expect(removed.accounts.map(account => account.tags)).toEqual([['Keep'], [], ['Personal']]);
    expect(removed.repo.removeAccount).not.toHaveBeenCalled();
    const renamed = setup();
    expect(await renamed.run({ tagOperation: 'rename', tagReplacement: 'Client' })).toMatchObject({ status: 'completed' });
    expect(renamed.accounts.map(account => account.tags)).toEqual([['Client', 'Keep'], ['Client'], ['Personal']]);
  });
  it('checks confirmation, names, membership, and duplicate IDs before writing', async () => {
    const { repo, run } = setup();
    for (const patch of [{ confirmed: false }, { tagName: '' }, { tagOperation: 'delete-account' }, { accountIds: ['one'] }, { accountIds: ['one', 'one'] }, { tagOperation: 'rename', tagReplacement: 'x'.repeat(25) }]) expect(await run(patch)).toMatchObject({ status: 'failed' });
    expect(repo.setAccountTags).not.toHaveBeenCalled(); expect(repo.setAccountEnabled).not.toHaveBeenCalled();
  });
  it('uses existing enablement checks and reports partial credential or ownership failures', async () => {
    const enabled = setup();
    expect(await enabled.run({ tagOperation: 'enable' })).toMatchObject({ status: 'completed', payload: { tagResult: { successCount: 2, failedCount: 0 } } });
    expect(enabled.repo.setAccountEnabled).toHaveBeenCalledWith('two', true);
    const partial = setup();
    partial.repo.setAccountEnabled.mockRejectedValueOnce(new Error('Claimed on another system'));
    expect(await partial.run({ tagOperation: 'disable' })).toMatchObject({ status: 'completed', payload: { tagResult: { successCount: 1, failedCount: 1, errors: ['Claimed on another system'] }, notice: { level: 'warning' } } });
    const missing = setup(); missing.repo.getTokens.mockResolvedValueOnce(undefined as never);
    expect(await missing.run({ tagOperation: 'enable' })).toMatchObject({ payload: { tagResult: { successCount: 1, failedCount: 1 } } });
  });
  it('bounds an unconfirmed mutation and does not begin other accounts or replay it', async () => {
    vi.useFakeTimers();
    const { repo, run } = setup(); repo.setAccountTags.mockReturnValueOnce(new Promise(() => undefined));
    try {
      const pending = run(); await vi.advanceTimersByTimeAsync(5_000);
      expect(await pending).toMatchObject({ status: 'completed', payload: { tagResult: { successCount: 0, failedCount: 2, errors: [expect.stringContaining('not confirmed')] } } });
      expect(repo.setAccountTags).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
  it('stops a slow bulk request within its overall deadline and leaves remaining accounts alone', async () => {
    vi.useFakeTimers();
    const { repo, run } = setup();
    const accounts = Array.from({ length: 20 }, (_, index) => ({ id: `account-${index}`, tags: ['Work'], updatedAt: 1 }));
    repo.listAccounts.mockResolvedValue(accounts as never);
    repo.setAccountTags.mockImplementation(async (id: string) => { vi.setSystemTime(Date.now() + 10_000); return { id, tags: [], enabled: false, updatedAt: Date.now() }; });
    try {
      expect(await run({ accountIds: accounts.map(account => account.id) })).toMatchObject({ payload: { tagResult: { successCount: 2, failedCount: 18 } } });
      expect(repo.setAccountTags).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
});

function usableResetQuota() {
  return { hourlyPercentage: 90, hourlyWindowMinutes: 300, hourlyWindowPresent: true,
    weeklyPercentage: 90, weeklyWindowMinutes: 10080, weeklyWindowPresent: true, codeReviewPercentage: 0 };
}

let resetFixtureId = 0;
function createResetContext() {
  const account: CodexManagerAccountRecord = {
    id: `dashboard-reset-${++resetFixtureId}`, email: "dev@example.com", accountId: "acct-1",
    isActive: false, createdAt: 1, updatedAt: 1, lastQuotaAt: Date.now(),
    quotaSummary: { ...usableResetQuota(), hourlyPercentage: 0, weeklyPercentage: 0,
      resetCreditsAvailable: 2, resetCreditsAvailableIds: ["old-credit", "new-credit"] }
  };
  fetchResetCreditsMock.mockResolvedValue({ availableCount: 0, credits: [] });
  fetchResetCreditsMock.mockResolvedValueOnce({ availableCount: 2,
    credits: [{ id: "old-credit", status: "available" }, { id: "new-credit", status: "available" }],
    nextExpiresAt: Date.now() / 1000 + 3600 });
  refreshQuotaMock.mockImplementation(async () => ({ quota: usableResetQuota(), requestStartedAt: Date.now() }));
  const flush = vi.fn(async () => undefined);
  const repo = {
    getAccount: vi.fn(async () => account),
    getTokens: vi.fn(async () => ({ idToken: "id-token", accessToken: "access-token" })),
    updateQuota: vi.fn(async (_id: string, quota: CodexManagerAccountRecord["quotaSummary"], error?: CodexManagerAccountRecord["quotaError"]) => {
      account.quotaSummary = quota;
      account.quotaError = error;
      account.lastQuotaAt = Date.now();
      return account;
    }),
    updateResetCreditsSnapshot: vi.fn(async (_id: string, count: number, expiry?: number, ids?: string[]) => {
      Object.assign(account.quotaSummary!, { resetCreditsAvailable: count, resetCreditsNextExpiresAt: expiry,
        resetCreditsAvailableIds: ids ?? [] });
    }),
    beginResetCreditAttempt: vi.fn(async (_id: string, requestId: string, availableBefore: number) => {
      account.resetCreditAttempt = { requestId, attemptedAt: Date.now(), availableBefore };
      await flush();
    }),
    completeResetCreditAttempt: vi.fn(async (_id: string, requestId: string) => {
      if (account.resetCreditAttempt?.requestId === requestId) delete account.resetCreditAttempt;
      await flush();
    }),
    excludeResetCredit: vi.fn(async (_id: string, creditId: string) => {
      const quota = account.quotaSummary!;
      quota.resetCreditsAvailableIds = quota.resetCreditsAvailableIds!.filter((id) => id !== creditId);
      quota.resetCreditsExcludedIds = [...(quota.resetCreditsExcludedIds ?? []), creditId];
      quota.resetCreditsAvailable = quota.resetCreditsAvailableIds.length;
    }),
    refreshSubscriptionState: vi.fn(async () => undefined),
    flush
  };
  const context = createContext();
  context.repo = repo as unknown as DashboardActionContext["repo"];
  return { context, repo, account };
}

describe("diagnostic downloads", () => {
  it("shows recent and retained logs to the browser console", async () => {
    vi.spyOn(diagnostics, "exportPersistentLogs").mockResolvedValue({ filename: "logs.json", text: '{"records":[{"message":"old"},{"message":"live"}]}', limited: false });
    const ctx = { ...createContext(), hostKind: "browser" as const };
    const result = await executeDashboardActionMessage(ctx, { type: "dashboard:action", action: "viewLogs", requestId: "logs-view" });
    expect(result).toMatchObject({ status: "completed", payload: { logDownload: { text: expect.stringContaining("old") }, notice: { message: "Logs refreshed." } } });
  });

  it("reports log console storage errors to either initiating dashboard", async () => {
    vi.spyOn(diagnostics, "exportPersistentLogs").mockRejectedValue(new Error("log store locked"));
    for (const hostKind of ["webview", "browser"] as const) {
      expect(await executeDashboardActionMessage({ ...createContext(), hostKind }, { type: "dashboard:action", action: "viewLogs", requestId: "logs-failed" })).toMatchObject({ status: "failed", errorMessage: "log store locked" });
    }
  });

  it("returns a browser download directly and keeps independent account mutations available", async () => {
    vi.spyOn(diagnostics, "exportPersistentLogs").mockResolvedValue({ filename: "logs.json", text: '{"records":[]}', limited: false });
    const ctx = { ...createContext(), hostKind: "browser" as const };
    const result = await executeDashboardActionMessage(ctx, { type: "dashboard:action", action: "downloadLogs", requestId: "logs-browser" });
    expect(result).toMatchObject({ status: "completed", payload: { logDownload: { filename: "logs.json", text: '{"records":[]}' }, notice: { level: "info" } } });
  });
  it("surfaces incomplete exports, storage failures, cancellation, and save errors in the initiating UI", async () => {
    vi.spyOn(diagnostics, "exportPersistentLogs").mockResolvedValue({ filename: "logs.json", text: '{"records":[]}', limited: true });
    const message = { type: "dashboard:action" as const, action: "downloadLogs" as const, requestId: "logs-result" };
    expect(await executeDashboardActionMessage({ ...createContext(), hostKind: "browser" }, message)).toMatchObject({ payload: { notice: { level: "warning" } } });
    Object.assign(vscode.window, { showSaveDialog: vi.fn().mockResolvedValue(undefined) });
    expect(await executeDashboardActionMessage(createContext(), message)).toMatchObject({ status: "completed", payload: { notice: { message: "Download cancelled." } } });
    const save = vi.fn().mockResolvedValue(undefined);
    Object.assign(vscode.workspace, { fs: { writeFile: save } });
    vi.mocked(vscode.window.showSaveDialog).mockResolvedValue({ fsPath: "/logs.json" } as never);
    expect(await executeDashboardActionMessage(createContext(), message)).toMatchObject({ status: "completed", payload: { notice: { level: "warning", message: expect.stringContaining("saved") } } });
    expect(save).toHaveBeenCalledOnce();
    save.mockRejectedValueOnce(new Error("disk full"));
    expect(await executeDashboardActionMessage(createContext(), message)).toMatchObject({ status: "failed", errorMessage: "disk full" });
    vi.mocked(diagnostics.exportPersistentLogs).mockRejectedValueOnce(new Error("log store locked"));
    expect(await executeDashboardActionMessage({ ...createContext(), hostKind: "browser" }, message)).toMatchObject({ status: "failed", errorMessage: "log store locked" });
  });
});


describe("routine dashboard logging exclusions", () => {
  it("does not log console polling, console clearing, downloads, or session reads even on failure", async () => {
    const audit = vi.spyOn(diagnostics, "runWithPersistentOperation");
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(diagnostics, "exportPersistentLogs").mockResolvedValue({ filename: "logs.json", text: '{"records":[]}', limited: false });
    vi.spyOn(diagnostics, "clearPersistentLogs").mockResolvedValue(undefined);
    readCodexCliSessionMessagesMock.mockRejectedValue(new Error("transcript unavailable"));
    for (const hostKind of ["browser", "webview"] as const) {
      for (const action of ["viewLogs", "clearLogs", "getCodexCliSessionMessages"] as const) {
        await executeDashboardActionMessage({ ...createContext(), hostKind }, { type: "dashboard:action", action, requestId: `quiet-${action}`, payload: { sessionId: "01a04882-d037-7a42-ad24-9afb61901181" } });
      }
      await executeDashboardActionMessage({ ...createContext(), hostKind: "browser" }, { type: "dashboard:action", action: "downloadLogs", requestId: "quiet-download" });
    }
    expect(audit).not.toHaveBeenCalled();
    vi.spyOn(diagnostics, "exportPersistentLogs").mockRejectedValue(new Error("log store locked"));
    errors.mockClear();
    expect(await executeDashboardActionMessage(createContext(), { type: "dashboard:action", action: "viewLogs", requestId: "quiet-failed" })).toMatchObject({ status: "failed", errorMessage: "log store locked" });
    expect(audit).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });
});

 it('returns an explicit token-refresh success only after renewal completes and preserves failures', async () => {
  const account = { id: 'token-feedback', email: 'test@example.test' };
  const repo = { getAccount: vi.fn(async () => account), getTokens: vi.fn(async () => ({ refreshToken: 'refresh' })), refreshAccountTokens: vi.fn(async () => undefined) };
  const ctx = { ...createContext(), repo: repo as never };
  const request = { type: 'dashboard:action' as const, action: 'refreshToken' as const, accountId: account.id, requestId: 'refresh-feedback' };
  expect(await executeDashboardActionMessage(ctx, request)).toMatchObject({ status: 'completed', payload: { notice: { level: 'info', message: 'Account token refreshed.' } } });
  expect(repo.getTokens).toHaveBeenCalledWith(account.id, { bypassCache: true });
  expect(repo.refreshAccountTokens).toHaveBeenCalledWith(account.id, { force: true });
  repo.refreshAccountTokens.mockRejectedValueOnce(new Error('Token was revoked. Reauthorize this account.'));
  expect(await executeDashboardActionMessage(ctx, { ...request, requestId: 'refresh-failure' })).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('revoked') });
 });

it.each(['browser', 'webview'] as const)('checks startup prerequisites on the initiating %s without enabling startup', async hostKind => {
  const result = { ready: false, platform: 'win32', host: 'vscode' as const, checks: [{ label: 'Node.js runtime', status: 'blocked' as const, detail: 'Missing runtime', instruction: 'Install Node.js.' }] };
  const check = vi.spyOn(startupCheck, 'checkSystemStartup').mockResolvedValue(result);
  const enable = vi.spyOn(AlwaysOnlineServer.prototype, 'enableSystemStartup').mockResolvedValue(undefined);
  const ctx = { ...createContext(), hostKind };
  const request = { type: 'dashboard:action', action: 'checkSystemStartup', requestId: 'startup-preflight' } as const;
  expect(await executeDashboardActionMessage(ctx, request)).toMatchObject({ status: 'completed', payload: { systemStartupCheck: result } });
  expect(enable).not.toHaveBeenCalled();
  check.mockRejectedValueOnce(new Error('Probe failed'));
  expect(await executeDashboardActionMessage(ctx, { ...request, requestId: 'startup-preflight-failed' })).toMatchObject({ status: 'failed', errorMessage: expect.stringContaining('Probe failed') });
});
