/* Runs Manager actions end to end through the MCP server, on a disposable host with its own storage and port.
 * It uses invented logins in a disposable Claude profile and starts no model turn. */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

const repository = path.resolve(import.meta.dirname, '..');
for (const key of Object.keys(process.env)) if (key.startsWith('CODEX_MANAGER_')) delete process.env[key];
const root = await mkdtemp(path.join(tmpdir(), 'manager-mcp-actions-')), project = path.join(root, 'project');
await mkdir(project);
const git = (...args) => execFileSync('git', args, { cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
git('init', '--initial-branch=main'); git('config', 'user.name', 'MCP Check'); git('config', 'user.email', 'mcp-check@example.invalid'); git('config', 'core.autocrlf', 'false');
await writeFile(path.join(project, 'note.txt'), 'first\n'); git('add', '--all'); git('commit', '-m', 'Initial');

process.env.CODEX_MANAGER_STORAGE_ROOT = root;
process.env.NODE_PATH = path.join(repository, 'tools', 'node-vscode-shim');
const require = createRequire(import.meta.url); require('node:module').Module._initPaths();
const { SqliteStateStore } = require('../out/storage/sqliteState.js');
const store = await SqliteStateStore.open(path.join(root, 'manager.sqlite'));
for (const [key, value] of Object.entries({ webDashboardEnabled: true, cliIntegrationEnabled: true, webSocketServerEnabled: false, autoResumeEnabled: false, autoSwitchEnabled: false, autoResetEnabled: false, autoRefreshMinutes: 0, codexModuleEnabled: true, claudeModuleEnabled: true, antigravityModuleEnabled: false })) store.set('settings-overrides:global', key, value);
// Two invented Claude logins: one saved, one active in a disposable profile. This PC's own login is never read.
const profile = path.join(root, 'claude-profile'); await mkdir(profile);
const login = email => ({ claudeAiOauth: { accessToken: `invented-${email}`, refreshToken: `invented-${email}`, expiresAt: Date.now() + 86_400_000, scopes: ['user:inference'], subscriptionType: 'max' } });
const identity = email => ({ accountUuid: email, emailAddress: email });
const accountId = email => 'claude:' + createHash('sha256').update(JSON.stringify([email, ''])).digest('hex');
const [saved, active] = ['saved@example.test', 'active@example.test'];
await writeFile(path.join(profile, '.credentials.json'), JSON.stringify({ ...login(active), mcpOAuth: { keep: true } }));
await writeFile(path.join(profile, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, keep: true, oauthAccount: identity(active) }));
// Stand-in CLIs keep native discovery from opening a provider connection or writing to the fixtures.
const claudeCli = path.join(root, 'claude.js'); await writeFile(claudeCli, 'process.exit(1);');
const codexCli = path.join(root, 'codex.js');
await writeFile(codexCli, `
  if (process.argv.includes('--version')) { console.log('codex-cli 0.0.1'); process.exit(0); }
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const request = JSON.parse(line);
    if (request.id === undefined) return;
    const result = request.method === 'skills/list' ? { data: request.params.cwds.map(cwd => ({ cwd, skills: [] })) } : { data: [] };
    console.log(JSON.stringify({ id: request.id, result }));
  });
`);
const { updateProviderAccount, saveProviderAccountSecret } = require('../out/storage/sqliteProviderAccounts.js');
updateProviderAccount(store, 'claude', accountId(saved), () => ({ email: saved, enabled: true, queuePriority: false, createdAt: 1, updatedAt: 1 }));
saveProviderAccountSecret(store, { provider: 'claude', id: accountId(saved) }, JSON.stringify({ claudeAiOauth: login(saved).claudeAiOauth, oauthAccount: identity(saved) }));
const quotaSessionId = randomUUID(), quotaModel = 'test-model';
const rolloutRecord = (type, payload) => JSON.stringify({ timestamp: new Date().toISOString(), type, payload }) + '\n';
const turnEvent = (type, turn_id, extra) => rolloutRecord('event_msg', { type, turn_id, ...extra });
const turnMessage = (role, text) => rolloutRecord('response_item', { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] });
await mkdir(path.join(root, 'sessions'));
const quotaFile = path.join(root, 'sessions', `rollout-${quotaSessionId}.jsonl`);
await writeFile(path.join(root, 'session_index.jsonl'), JSON.stringify({ id: quotaSessionId, thread_name: 'Quota check', updated_at: new Date().toISOString() }) + '\n');
await writeFile(quotaFile, rolloutRecord('session_meta', { id: quotaSessionId, cwd: project, source: 'vscode' }) +
  turnEvent('task_started', 'quota') + rolloutRecord('turn_context', { model: quotaModel }) + turnMessage('user', 'Complete the work') +
  turnEvent('task_failed', 'quota', { error: { codex_error_info: 'usage_limit_reached', message: 'Provider refused the turn' } }));
const { saveSessionLive } = require('../out/storage/sqliteSessions.js');
const resetsAt = Math.floor(Date.now() / 1000) + 3600;
saveSessionLive(store, root, { sessionId: quotaSessionId, streamId: randomUUID(), sequence: 1, turnId: 'quota', status: 'failed', updatedAt: Date.now(),
  messages: [], error: 'Usage limit reached', rateLimits: { primary: { usedPercent: 100, resetsAt } } });
const archiveSessionId = randomUUID();
const archiveScope = 'antigravity-sessions:' + createHash('sha256').update(root).digest('hex');
const archiveReply = 'Saved reply before archiving';
const mcpActor = { id: 'local-mcp', name: 'Local Codex Manager MCP' };
store.set('master-session-actors', archiveSessionId, { startedBy: mcpActor, lastRunBy: mcpActor });
store.set(archiveScope, archiveSessionId, {
  summary: { id: archiveSessionId, title: 'MCP archive check', provider: 'antigravity', status: 'idle', projectPath: project },
  firstPrompt: 'Keep this transcript', turns: 1
});
store.set(`${archiveScope}:${archiveSessionId}`, '1', [
  { id: 'archive-user', role: 'user', text: 'Keep this transcript' },
  { id: 'archive-assistant', role: 'assistant', text: archiveReply }
]);
store.close?.();
const reservation = createServer(); await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
const port = reservation.address().port; await new Promise(resolve => reservation.close(resolve));
const environment = { ...process.env, CODEX_HOME: root, CODEX_CLI_PATH: codexCli, CLAUDE_CONFIG_DIR: profile, CLAUDE_CLI_PATH: claudeCli,
  CODEX_MANAGER_PORT: String(port), CODEX_MANAGER_WORKSPACE_STORAGE: root };
let hostLog = '';
const host = spawn(process.execPath, [path.join(repository, 'tools', 'start-node.cjs')], { cwd: project, env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
for (const stream of [host.stdout, host.stderr]) stream.on('data', chunk => { hostLog = (hostLog + chunk).slice(-8000); });
const stopped = new Promise(resolve => host.once('exit', resolve));

const client = spawn(process.execPath, [path.join(repository, 'tools', 'codex-manager-mcp.mjs')], { env: { ...environment, CODEX_MANAGER_TRANSPORT: 'local' }, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
const pending = new Map(); let sequence = 0;
createInterface({ input: client.stdout }).on('line', line => { const message = JSON.parse(line); pending.get(message.id)?.(message); pending.delete(message.id); });
const rpc = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++sequence, timer = setTimeout(() => reject(new Error(`${method} timed out`)), 60_000);
  pending.set(id, message => { clearTimeout(timer); message.error ? reject(new Error(message.error.message)) : resolve(message.result); });
  client.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
});
const call = async (name, args = {}) => {
  const result = await rpc('tools/call', { name, arguments: args }), text = result.content[0].text;
  if (result.isError) { let message = text; try { message = JSON.parse(text).error ?? text; } catch { /* Plain text. */ } throw new Error(message); }
  return JSON.parse(text);
};
const act = async (action, payload, accountId) => (await call('manager_action', { action, ...(accountId ? { accountId } : {}), ...(payload ? { payload } : {}) })).payload ?? {};
const inProject = value => ({ projectPath: project, ...value });
const results = [];
const check = async (name, work) => {
  const started = performance.now();
  try { await work(); results.push({ name, ok: true }); console.log(`PASS ${name} (${Math.round(performance.now() - started)} ms)`); }
  catch (error) { results.push({ name, ok: false }); console.log(`FAIL ${name}: ${error.stack.split('\n').find(line => line.includes('check-mcp-actions'))?.trim() ?? ''} ${error.message.replace(/\s+/g, ' ').slice(0, 400)}${error.actual ? ` ${String(error.actual).slice(0, 300)}` : ''}`); }
};
/** The action must be refused with a message a person can act on. */
const refuses = (work, pattern) => assert.rejects(work, error => { assert.match(error.message, pattern); assert.doesNotMatch(error.message, /undefined|\[object|Cannot read/); return true; });

try {
  await rpc('initialize');
  for (const deadline = Date.now() + 40_000; ;) {
    try { await call('manager_schema', { action: 'refreshView' }); break; }
    catch (error) { if (host.exitCode !== null || Date.now() > deadline) throw new Error(`The disposable host did not start: ${error.message}\n${hostLog}`); await new Promise(resolve => setTimeout(resolve, 250)); }
  }
  await call('manager_setting', { key: 'persistentLoggingEnabled', value: true });
  await check('schema, state and settings', async () => {
    const overview = await call('manager_schema');
    assert.equal(overview.other, undefined, 'Every host action is described');
    const state = await call('manager_state');
    assert.ok(state.settings);
    await call('manager_setting', { key: 'quotaWarningThreshold', value: 15 });
    assert.equal((await call('manager_state')).settings.quotaWarningThreshold, 15);
    await refuses(call('manager_setting', { key: 'quotaWarningThreshold', value: 'high' }), /./);
  });
  await check('files: list, create, read, conflict, delete', async () => {
    await act('saveWorkspaceFile', inProject({ filePath: 'new.txt', fileContent: 'one\n' }));
    const file = (await act('readWorkspaceFile', inProject({ filePath: 'new.txt' }))).workspaceFile;
    assert.equal(file.content, 'one\n');
    assert.match(JSON.stringify(await act('listWorkspaceFiles', inProject())), /new\.txt/);
    await act('saveWorkspaceFile', inProject({ filePath: 'new.txt', fileContent: 'two\n', fileRevision: file.revision }));
    await refuses(act('saveWorkspaceFile', inProject({ filePath: 'new.txt', fileContent: 'three\n', fileRevision: file.revision })), /chang|revision|reload|refresh/i);
    assert.equal(await readFile(path.join(project, 'new.txt'), 'utf8'), 'two\n');
    await refuses(act('saveWorkspaceFile', inProject({ filePath: 'new.txt', fileContent: 'blind\n' })), /already exists/);
    await refuses(act('saveWorkspaceFile', inProject({ filePath: '../escape.txt', fileContent: 'x' })), /outside/);
    const latest = (await act('readWorkspaceFile', inProject({ filePath: 'new.txt' }))).workspaceFile;
    await act('deleteWorkspaceFile', inProject({ filePath: 'new.txt', fileRevision: latest.revision }));
    await refuses(act('readWorkspaceFile', inProject({ filePath: '../manager.sqlite' })), /project|outside|inside/i);
  });
  await check('git: read, diff, stage, commit, branch, stash', async () => {
    const change = async (operation, extra = {}, confirmed = true) => {
      const { revision } = (await act('workspaceGit', inProject({ gitRequest: { operation: 'read' } }))).workspaceGit;
      return (await act('workspaceGit', inProject({ gitRequest: { operation, operationId: randomUUID(), revision, ...extra }, confirmed }))).workspaceGit;
    };
    await writeFile(path.join(project, 'note.txt'), 'second\n');
    assert.match((await act('workspaceGit', inProject({ gitRequest: { operation: 'diff', path: 'note.txt' } }))).workspaceGit.diff, /\+second/);
    await change('stage', { path: 'note.txt' });
    await change('commit', { message: 'Second' });
    assert.equal(git('log', '-1', '--format=%s'), 'Second');
    await change('createBranch', { name: 'feature' });
    assert.equal(git('branch', '--show-current'), 'feature');
    await writeFile(path.join(project, 'note.txt'), 'third\n');
    await change('stash', { message: 'Later' });
    assert.equal(git('status', '--porcelain'), '');
    await change('switch', { ref: 'main' });
    await refuses(act('workspaceGit', inProject({ gitRequest: { operation: 'status' } })), /supported Git operation/);
    await refuses(act('workspaceGit', inProject({ gitRequest: { operation: 'commit', operationId: randomUUID(), revision: 'old', message: 'No' }, confirmed: true })), /changed|refresh|stale|review/i);
    assert.ok((await act('getWorkspaceEnvironment', inProject())).workspaceEnvironment);
  });
  await check('terminal: create, type, read, close', async () => {
    const clientId = randomUUID();
    const opened = await act('workspaceTerminal', inProject({ terminalRequest: { operation: 'create', clientId, operationId: randomUUID() }, terminalProfile: 'cmd', terminalName: 'MCP' }));
    const terminalId = opened.workspaceTerminal.id;
    const snapshot = opened.terminalSnapshot;
    await act('workspaceTerminal', inProject({ terminalId, terminalRequest: { operation: 'input', clientId, epoch: snapshot.epoch, sequence: snapshot.inputSequence + 1, data: 'echo mcp-%RANDOM:~0,0%ok\r' } }));
    for (const deadline = Date.now() + 15_000; ;) {
      if (/mcp-ok/.test(JSON.stringify(await act('workspaceTerminal', inProject({ terminalId, terminalRequest: { operation: 'read', clientId } }))))) break;
      assert.ok(Date.now() < deadline, 'Terminal output was not returned'); await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.match(JSON.stringify(await act('listWorkspaceTerminals')), new RegExp(terminalId));
    await act('closeWorkspaceTerminal', { terminalId });
  });
  await check('tasks: create, move, comment, details, delete', async () => {
    const id = randomUUID();
    const board = async () => (await act('getProjectBoard', inProject())).projectBoard;
    const row = async () => (await board()).tasks.find(task => task.id === id);
    await act('saveProjectTask', inProject({ task: { id, title: 'Check MCP', prompt: 'Nothing', stage: 'idea', expectedRevision: 0 } }));
    await act('moveProjectTask', inProject({ taskId: id, taskRevision: (await row()).revision, taskStage: 'planned' }));
    assert.equal((await row()).stage, 'planned');
    await act('addProjectComment', inProject({ comment: { id: randomUUID(), taskId: id, text: 'Seen' } }));
    assert.ok(await act('getProjectTaskDetails', inProject({ taskId: id, taskView: 'overview' })));
    await act('deleteProjectTask', inProject({ taskId: id, taskRevision: (await row()).revision }));
    assert.equal(await row(), undefined);
  });
  await check('projects: folder, create, rename, remove', async () => {
    await act('createWorkspaceFolder', { parentFolder: root, folderName: 'made' });
    assert.match(JSON.stringify(await act('browseWorkspaceFolders', { parentFolder: root })), /made/);
    await act('createWorkspaceProject', { parentFolder: root, projectName: 'Second project' });
    const created = path.join(root, 'Second project');
    await act('renameWorkspaceProject', { projectPath: created, projectName: 'Renamed' });
    await act('removeWorkspaceProject', { projectPath: created, confirmed: true });
  });
  await check('sessions: models, list and clear refusals', async () => {
    const id = randomUUID();
    assert.ok(Array.isArray((await call('manager_session', { operation: 'models' })).models));
    assert.deepEqual((await call('manager_session', { operation: 'list' })).sessions.filter(row => row.provider === 'codex').map(row => row.id), [quotaSessionId]);
    for (const operation of ['read', 'stop', 'fork', 'archive']) await refuses(call('manager_session', { operation, sessionId: id }), /session|conversation|turn|saved messages/i);
    await refuses(call('manager_session', { operation: 'start', projectPath: path.join(root, 'missing'), text: 'Hi', sandboxMode: 'read-only' }), /project|folder/i);
    await refuses(call('delegate_to_codex', { projectPath: project, prompt: 'Hi', reasoningEffort: 'extreme' }), /effort|reasoning/i);
    await refuses(act('respondCodexServerRequest', { codexRequestId: id, codexDecision: 'approve' }), /request|prompt|answer/i);
  });
  await check('sessions: archive from MCP, read preserved history, restore', async () => {
    const sessionAction = (operation, options = {}) => call('manager_session', { operation, sessionId: archiveSessionId, ...options });
    const listed = async archived => (await call('manager_session', { operation: 'list', archived })).sessions.find(row => row.id === archiveSessionId);
    const dashboardRow = async () => (await act('listCodexCliSessions')).cliSessions.find(row => row.id === archiveSessionId);
    assert.ok(await listed(false));
    assert.equal(await listed(true), undefined);
    const before = await sessionAction('read', { messages: 10 });
    assert.equal(before.messages.find(message => message.role === 'assistant')?.text, archiveReply);
    assert.equal((await sessionAction('archive')).message, 'Session moved to Archive.');
    assert.equal((await sessionAction('archive')).message, 'Session is already in Archive.');
    assert.equal((await listed(true)).archived, true);
    assert.equal(await listed(false), undefined);
    assert.deepEqual(await dashboardRow().then(row => [row.archived, row.startedBy.id]), [true, mcpActor.id]);
    await refuses(sessionAction('read', { messages: 10 }), /archived|restore/i);
    assert.equal((await sessionAction('unarchive')).message, 'Session restored.');
    assert.equal(await listed(true), undefined);
    assert.ok(await listed(false));
    assert.deepEqual(await dashboardRow().then(row => [row.archived, row.startedBy.id]), [false, mcpActor.id]);
    assert.deepEqual((await sessionAction('read', { messages: 10 })).messages, before.messages);
  });
  await check('sessions: saved quota pause and resumed work through MCP', async () => {
    const checkSession = operation => call('manager_session', { operation, sessionId: quotaSessionId, ...(operation === 'wait' ? { waitSeconds: 0 } : {}) });
    for (const operation of ['read', 'wait']) {
      const state = await checkSession(operation);
      assert.deepEqual(state.quotaLimit, { sessionId: quotaSessionId, provider: 'codex', model: quotaModel,
        recoveryStatus: 'unreported', availability: { status: 'checking' } });
      assert.equal(state.finished, false);
      assert.match(state.next, /Let the user decide/);
    }
    await appendFile(quotaFile, turnEvent('task_started', 'resume') + turnMessage('user', 'Continue the work') +
      turnMessage('assistant', 'Work completed') + turnEvent('task_complete', 'resume'));
    const resumed = await checkSession('wait');
    assert.equal(resumed.quotaLimit, undefined);
    assert.equal(resumed.error, undefined);
    assert.equal(resumed.finished, true);
    assert.equal(resumed.result, 'Work completed');
  });
  await check('coordination, workspace, browser and artifacts', async () => {
    for (const [tool, args] of [['manager_coordination', { request: { operation: 'list' } }], ['manager_workspace', { request: { operation: 'list' } }], ['manager_browser', { request: { operation: 'list' } }]]) await call(tool, inProject(args));
    await refuses(call('manager_session_artifact', { sessionId: randomUUID(), operation: 'create', kind: 'file', title: 'Note', source: 'note.txt', confirmed: true }), /public HTTPS|session/i);
  });
  await check('Claude accounts: list, star, tag, disable, switch, remove', async () => {
    const accounts = async () => (await call('manager_state')).accounts.filter(account => account.provider === 'claude');
    const account = async email => (await accounts()).find(item => item.email === email);
    assert.equal((await accounts()).length, 2);
    assert.equal((await account(active)).isActive, true);
    await act('toggleAccountEnabled', { enabled: false }, accountId(active));
    assert.match((await act('importCurrent')).notice.message, /Imported active@example\.test \(Claude\)\./);
    assert.equal((await account(active)).enabled, true);
    await act('setAccountQueuePriority', { queuePriority: true }, accountId(saved));
    await act('setAccountTags', { tags: ['work'] }, accountId(saved));
    assert.deepEqual([(await account(saved)).queuePriority, (await account(saved)).tags], [true, ['work']]);
    await act('toggleAccountEnabled', { enabled: false }, accountId(saved));
    await act('unloadAuth', {}, accountId(active));
    assert.deepEqual([(await account(active)).isActive, (await account(active)).enabled], [false, false]);
    await act('switch', {}, accountId(active));
    await act('switch', {}, accountId(saved));
    assert.equal((await account(saved)).enabled, true, 'Choosing a disabled account by hand enables it');
    assert.equal(JSON.parse(await readFile(path.join(profile, '.claude.json'), 'utf8')).oauthAccount.emailAddress, saved);
    assert.equal(JSON.parse(await readFile(path.join(profile, '.credentials.json'), 'utf8')).mcpOAuth.keep, true);
    assert.equal((await account(saved)).isActive, true);
    await refuses(act('remove', { confirmed: true }, accountId(saved)), /active Claude login/);
    await refuses(act('remove', {}, accountId(active)), /[Cc]onfirm/);
    await act('disableAll', { confirmed: true });
    assert.deepEqual((await accounts()).map(item => item.enabled), [false, false]);
    assert.ok(!(await call('manager_session', { operation: 'models' })).models.some(model => model.provider === 'claude'), 'Disabled accounts hide their models');
    await act('enableAllValid', { confirmed: true });
    assert.deepEqual((await accounts()).map(item => item.enabled), [true, true]);
    await act('batchRemove', { accountIds: [accountId(active)], confirmed: true });
    assert.equal((await accounts()).length, 1);
    const text = JSON.stringify(await call('manager_state'));
    assert.ok(!text.includes('invented-'), 'No credential reaches the dashboard state');
  });
  await check('accounts: safe actions for missing accounts', async () => {
    await act('refreshView');
    await act('refreshAll');
    await refuses(act('refresh'), /requires an account/);
    await refuses(act('switch', {}, 'missing'), /no longer exists/);
    await act('batchRemove', { accountIds: [] });
    await refuses(act('manageProviderAccount', { providerAccountRequest: { provider: 'claude', operation: 'signIn' } }), /signed-in master/);
    await act('manageProviderAccount', { providerAccountRequest: { provider: 'claude', operation: 'status' } });
    await refuses(act('manageProviderAccount', { providerAccountRequest: { provider: 'other', operation: 'status' } }), /Claude or Antigravity/);
  });
  await check('usage, logs, maintenance, runtime and tokens', async () => {
    const now = Date.now();
    await act('getUsageGraph', { usageGraph: { mode: 'quota', from: now - 86_400_000, to: now } });
    await act('viewLogs').catch(error => assert.match(error.message, /No saved logs yet/));
    for (const maintenanceInspection of ['storage', 'projects', 'large-sessions']) await act('inspectMaintenanceStorage', { maintenanceInspection });
    assert.ok((await act('previewMaintenance', { maintenanceTool: 'archives' })).maintenancePreview);
    await act('checkSystemStartup');
    assert.ok(await act('manageWorkspaceRuntime', { runtimeRequest: { provider: 'codex', operation: 'check' } }));
    await act('listApiTokens');
    // The disposable CLI only supplies the session protocol needed by this check.
    // Skill discovery is covered by the live Codex runtime checks.
  });
  await check('system log: record findings, clear prior entries and keep logging enabled', async () => {
    const readLogs = async () => JSON.parse((await act('viewLogs')).logDownload.text).records;
    const records = await readLogs();
    assert.ok(records.length > 0, 'The disposable host recorded diagnostics');
    const relevant = records.filter(record => /session|quota/i.test(`${record.scope} ${record.message}`));
    console.log(`System log before clear: ${records.length} entries, ${relevant.length} related to sessions or quota.`);
    assert.equal((await act('clearLogs')).notice.message, 'System log cleared.');
    const previous = new Set(records.map(({ timestamp, scope, message }) => JSON.stringify([timestamp, scope, message])));
    assert.ok((await readLogs()).every(({ timestamp, scope, message }) => !previous.has(JSON.stringify([timestamp, scope, message]))));
    assert.equal((await call('manager_state')).settings.persistentLoggingEnabled, true);
  });
} finally {
  client.kill();
  host.kill();
  await Promise.race([stopped, new Promise(resolve => setTimeout(resolve, 8_000))]);
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(error => console.warn(`Disposable files remain in ${root}: ${error.code}`));
}
const failed = results.filter(result => !result.ok).length;
console.log(`${results.length - failed} of ${results.length} groups passed.`);
process.exit(failed ? 1 : 0);
