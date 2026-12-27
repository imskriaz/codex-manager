import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { useWorkspaceDashboardAssets } from './workspace-dashboard-assets.mjs';

const origin = process.env.CODEX_MANAGER_UI_URL || 'http://127.0.0.1:39875';
const artifactsOnly = process.argv.includes('--artifacts-only');
const fileTimeout = 'The file did not respond within 3 seconds. Try again after the other app finishes writing it.';
const output = path.join(tmpdir(), 'codex-manager-compact-session-ui');
await mkdir(output, { recursive: true });
const response = await fetch(`${origin}/api/state`);
assert.equal(response.status, 200);
const snapshot = await response.json();
const state = structuredClone(snapshot);
Object.assign(state.settings, { cliIntegrationEnabled: true, taskBoardEnabled: true, autoResumeEnabled: true, privacyMode: false });
state.connectedPeers = [{ id: 'fixture-local', name: 'This PC', local: true, connected: true }];
state.peerAccounts = {};
state.accounts = state.accounts.slice(0, 1).map(account => ({ ...account, enabled: true, runningDeviceName: undefined, hasQuotaError: false, hasPendingResetCreditAttempt: false, metrics: [{ key: 'hourly', label: '5h', visible: true, percentage: 0, resetAt: Math.floor(Date.now() / 1000) + 3600 }, { key: 'weekly', label: 'Monthly', period: 'monthly', visible: true, percentage: 0, resetAt: Math.floor(Date.now() / 1000) + 90060 }] }));
const session = { id: '01a04882-d037-7a42-ad24-9afb61901188', title: 'Compact session', status: 'idle', interrupted: true, autoResumeEnabled: true, projectPath: 'D:/demo', model: 'gpt-5', updatedAt: new Date().toISOString() };
const agent = { ...session, id: '68bba366-8393-4a9c-895a-38c53e17fd84', title: 'Finish games', agentName: 'Arendt', subAgent: true, parentSessionId: session.id };
const messages = [
  { id: 'user', kind: 'message', role: 'user', text: 'Check compact notices.' },
  { id: 'model-change', kind: 'model-change', title: 'Model changed', text: 'Model changed from GPT-6.2 Sol to GPT-6.1 Sol.', status: 'completed' },
  { id: 'agent-activity', kind: 'collaboration', title: '/root/finishgames started working', text: 'spawn', subtitle: 'spawn', status: 'completed', debug: JSON.stringify({ type: 'SubAgentActivity', agent_thread_id: agent.id, agent_path: '/root/finishgames' }) },
  { id: 'capacity', kind: 'error', text: 'Selected model is at capacity. Please try a different model.', debug: 'Capacity diagnostics preserved', status: 'failed' },
  { id: 'retry', kind: 'error', title: 'Retry attempt', text: 'Retrying in 2 seconds.', debug: 'Retry diagnostics preserved', status: 'interrupted' },
  { id: 'failure', kind: 'error', text: 'Authentication failed.\nOriginal provider detail.', debug: 'Failure diagnostics preserved', status: 'failed' },
  { id: 'quota', kind: 'error', text: 'You have hit your usage limit. Retry tomorrow.', debug: 'Quota diagnostics preserved', status: 'failed' }
];
const fixtureHost = `(() => {
  const state = ${JSON.stringify(state)}, session = ${JSON.stringify(session)}, agent = ${JSON.stringify(agent)}, messages = ${JSON.stringify(messages)};
  const config = { standalone:true, models: [{id:'gpt-5',label:'GPT-5',reasoningEfforts:['medium','high']}], projects: [{id:'demo',path:'D:/demo',label:'demo'}], defaultModel:'gpt-5', defaultSandboxMode:'danger-full-access' };
  const task = {id:'session:'+session.id,title:session.title,prompt:'Check compact notices',stage:'planned',revision:1,createdAt:1,updatedAt:1,sessionId:session.id};
  const dispatch = data => window.dispatchEvent(new MessageEvent('message',{data}));
  let links = [{id:'existing',kind:'file',title:'Release notes and install ZIP',url:'https://example.invalid/artifacts/release-notes',expiresAt:Date.now()+3600000}];
  let failList = true, failCreate = true, failRead = ${artifactsOnly};
  window.__artifactActions = [];
  window.acquireVsCodeApi = () => ({ getState(){}, setState(){}, postMessage(message) {
    setTimeout(() => {
      if(message.type === 'dashboard:ready') {dispatch({type:'dashboard:snapshot',state});dispatch({type:'dashboard:connection',connected:true});}
      if(message.type !== 'dashboard:action') return;
      let payload = {}, error;
      if(message.action === 'listCodexCliSessions') payload = {cliSessions:[session,agent],cliComposerConfig:config};
      if(message.action === 'getCodexCliSessionMessages') {
        if(failRead) { failRead = false; error = ${JSON.stringify(fileTimeout)}; }
        else payload = {cliSession:session,cliSessionMessages:messages};
      }
      if(message.action === 'getProjectBoard') payload = {projectBoard:{projectPath:'D:/demo',homeKey:'fixture',revision:1,tasks:[task],comments:[],sessions:[session],updatedAt:Date.now()}};
      if(message.action === 'getProjectTaskDetails') payload = {projectTaskDetails:{taskId:task.id,initialPrompt:task.prompt,messages,files:[],warnings:[]}};
      if(message.action === 'getWorkspaceEnvironment') payload = {workspaceEnvironment:{projectPath:'D:/demo',projectName:'demo',branch:'main',isGitRepository:true,changes:0}};
      if(message.action === 'listWorkspaceFiles') payload = {workspaceFiles:[]};
      if(message.action === 'listWorkspaceTerminals') payload = {workspaceTerminals:[]};
      if(message.action === 'sessionArtifact') {
        const request = message.payload.artifactRequest;
        window.__artifactActions.push(message.payload);
        if(request.operation === 'list' && failList) { failList = false; error = 'Share links are temporarily unavailable.'; }
        if(request.operation === 'create') {
          if(failCreate) { failCreate = false; error = 'Could not save this link. Please retry.'; }
          else links = [{id:'new',kind:request.kind,title:request.title,url:'https://example.invalid/artifacts/new',expiresAt:0},...links];
        }
        if(request.operation === 'revoke') links = links.filter(item => item.id !== request.id);
        payload = {sessionArtifacts: links};
      }
      dispatch({type:'dashboard:action-result',action:message.action,requestId:message.requestId,status:error ? 'failed' : 'completed',payload,error});
    },0);
  }});
})();`;
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const results = [];
try {
  for (const width of [1440, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(10_000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await useWorkspaceDashboardAssets(page, origin, context);
    // Fixture host intercepts every action; only navigation and assets reach the local host.
    await context.route('**/api/**', route => route.fulfill({ contentType: 'application/json', body: '{}' }));
    const theme = width === 1440 ? 'light' : 'dark';
    const themedHost = fixtureHost.replace(JSON.stringify(state), JSON.stringify({ ...state, settings: { ...state.settings, dashboardTheme: theme } }));
    await context.route('**/assets/browserHost.js*', route => route.fulfill({ contentType: 'text/javascript', body: themedHost }));
    const start = Date.now();
    await page.goto(`${origin}/workspace/${session.id}`, { waitUntil: 'domcontentloaded' });
    if (artifactsOnly) {
      const toast = page.getByRole('alert').filter({ hasText: 'File read timed out.' });
      const copy = toast.locator('.dashboard-notice-message');
      await copy.waitFor();
      assert.equal(await copy.getAttribute('title'), fileTimeout);
      assert.ok(await copy.evaluate(element => {
        const style = getComputedStyle(element);
        return style.whiteSpace === 'nowrap' && element.getBoundingClientRect().height <= parseFloat(style.lineHeight) + 1;
      }), 'The file timeout and Refresh button fit on one row');
      const refresh = toast.getByRole('button', { name: 'Refresh conversation' });
      assert.equal(await refresh.innerText(), 'Refresh');
      await refresh.click();
    }
    await page.locator('.dashboard-notice.is-error').filter({ hasText: messages.at(-1).text }).waitFor();
    assert.equal(await page.locator('.cli-conversation .cli-error-notice').count(), 0, 'General errors use initiating UI feedback');
    const loadMs = Date.now() - start;
    let noticeCount = 0;
    if (!artifactsOnly) {
      const recovery = page.locator('.cli-conversation .cli-capacity-notice').filter({ hasText: /Temporarily unavailable\. Expected back at/ });
      await recovery.waitFor();
      assert.match(await recovery.innerText(), /1d 1h(?: 0m)? left/);
      assert.equal(await page.getByText('Account usage limit · saved for recovery', { exact: true }).count(), 0);
      assert.equal(await page.locator('.cli-conversation .cli-quota-recovery-detail').count(), 0);
      const geometry = await page.locator('.cli-conversation .cli-capacity-notice, .cli-conversation .cli-error-notice').evaluateAll(elements => elements.map(element => {
        const style = getComputedStyle(element), label = element.querySelector(':scope > span');
        return { height: element.getBoundingClientRect().height, labelHeight: label.getBoundingClientRect().height, lineHeight: parseFloat(style.lineHeight), diagnosticsHeight: element.querySelector('.cli-debug-details')?.getBoundingClientRect().height ?? 0, border: style.borderBottomWidth, width: element.clientWidth, scroll: element.scrollWidth };
      }));
      assert.equal(geometry.length, 3, 'Capacity, retry and one quota recovery notice remain inline');
      noticeCount = geometry.length;
      assert.ok(geometry.every(item => item.height <= Math.max(22, item.lineHeight) + item.diagnosticsHeight + 1 && item.labelHeight <= item.lineHeight + 1 && item.border === '0px' && item.scroll <= item.width + 1), JSON.stringify(geometry));
      const diagnostics = recovery.locator('summary');
      await diagnostics.click();
      await recovery.getByText('Quota diagnostics preserved', { exact: false }).waitFor();
      await diagnostics.click();
      await page.screenshot({ path: path.join(output, `notices-${width}.png`) });
      const agentActivity = page.locator('.cli-agent-activity-link').filter({ hasText: 'Arendt · Started working' });
      await page.locator('.cli-model-change').filter({ hasText: 'Model changed from GPT-6.2 Sol to GPT-6.1 Sol.' }).waitFor();
      await agentActivity.waitFor();
      assert.match(await agentActivity.getAttribute('title'), /Open Arendt conversation/);
      assert.doesNotMatch(await agentActivity.innerText(), /\/root\//);
    }

    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    await page.getByRole('button', { name: 'Session actions', exact: true }).click();
    assert.equal(await page.getByRole('menuitem', { name: /artifact/i }).count(), 0);
    await page.keyboard.press('Escape');
    const showSidebar = page.getByRole('button', { name: 'Show sessions sidebar', exact: true });
    if (await showSidebar.isVisible()) await showSidebar.click();
    const menuTrigger = page.getByRole('button', { name: 'Account menu', exact: true });
    await menuTrigger.click();
    await page.getByRole('menuitem', { name: 'Tools', exact: true }).click();
    const tools = page.getByRole('dialog', { name: 'Tools', exact: true });
    await tools.getByRole('button', { name: /Queue status/ }).waitFor();
    await tools.getByRole('button', { name: /Artifact Manager/ }).click();
    const artifacts = page.getByRole('dialog', { name: 'Artifact Manager', exact: true });
    await artifacts.getByRole('alert').filter({ hasText: 'Share links are temporarily unavailable.' }).waitFor();
    await artifacts.getByRole('button', { name: 'Refresh', exact: true }).click();
    const existing = artifacts.getByRole('listitem').filter({ hasText: 'Release notes and install ZIP' });
    await existing.waitFor();
    assert.equal(await artifacts.locator('form').count(), 0, 'Active links open without the share form');
    assert.ok(await artifacts.evaluate(dialog => {
      const bounds = dialog.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= innerWidth && dialog.querySelector('.dashboard-modal-body').scrollWidth <= dialog.clientWidth;
    }), 'Artifacts dialog fits the viewport');
    await artifacts.screenshot({ path: path.join(output, `artifacts-${width}.png`) });
    await artifacts.getByRole('button', { name: 'New link', exact: true }).click();
    assert.equal(await artifacts.getByRole('radio', { name: 'File', exact: true }).isChecked(), true);
    assert.equal(await artifacts.getByRole('list').count(), 0, 'New link form has no stacked list');
    await artifacts.screenshot({ path: path.join(output, `artifact-create-${width}.png`) });
    const allow = artifacts.getByRole('checkbox', { name: /Allow public access/ });
    const create = artifacts.getByRole('button', { name: 'Create link', exact: true });
    await artifacts.getByRole('textbox', { name: 'Link title' }).fill('Test preview');
    await artifacts.getByLabel('Choose file', { exact: true }).setInputFiles({ name:'report.html', mimeType:'text/html', buffer:Buffer.from('<p>report</p>') });
    assert.equal(await create.isDisabled(), true, 'Public access requires confirmation');
    await allow.check();
    await artifacts.getByRole('radio', { name: 'Running app' }).check();
    assert.equal(await allow.isChecked(), false);
    await artifacts.getByRole('textbox', { name: 'Local HTTP URL or port' }).fill('3000');
    await artifacts.getByRole('radio', { name: 'Existing URL' }).check();
    const source = artifacts.getByRole('textbox', { name: 'Public URL' });
    assert.equal(await source.inputValue(), '', 'Switching the source clears the previous input');
    await source.fill('https://example.invalid/preview');
    await allow.check();
    await create.click();
    await artifacts.getByRole('alert').filter({ hasText: 'Could not save this link.' }).waitFor();
    assert.equal(await source.inputValue(), 'https://example.invalid/preview', 'A failed request preserves the draft');
    await artifacts.locator('form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
    const newLink = artifacts.getByRole('listitem').filter({ hasText: 'Test preview' });
    await newLink.waitFor();
    await newLink.getByText('No expiry', { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.__artifactActions.filter(action => action.artifactRequest.operation === 'create').map(action => [action.artifactRequest.kind, action.confirmed, action.targetDeviceId ?? null, action.sessionId ?? null])), [['link', true, null, null], ['link', true, null, null]]);
    await newLink.getByRole('button', { name: 'Copy shared link' }).click();
    await artifacts.getByRole('status').filter({ hasText: 'Shared link copied.' }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'https://example.invalid/artifacts/new');
    assert.equal(await newLink.getByRole('link', { name: 'Open Test preview' }).getAttribute('href'), 'https://example.invalid/artifacts/new');
    await newLink.getByRole('button', { name: 'Revoke Test preview' }).click();
    await newLink.waitFor({ state: 'detached' });
    await artifacts.getByRole('status').filter({ hasText: 'Link revoked.' }).waitFor();
    await artifacts.getByRole('button', { name: 'New link', exact: true }).click();
    await artifacts.getByRole('radio', { name: 'File', exact: true }).check();
    await artifacts.getByRole('textbox', { name: 'Link title' }).fill('File upload');
    await artifacts.getByLabel('Choose file', { exact: true }).setInputFiles({ name:'report.html', mimeType:'text/html', buffer:Buffer.from('<p>report</p>') });
    await allow.check();
    await create.click();
    await artifacts.getByRole('link', { name: 'Open File upload' }).waitFor();
    assert.deepEqual(await page.evaluate(() => {
      const { artifactRequest, sessionId, projectPath } = window.__artifactActions.findLast(action => action.artifactRequest.operation === 'create');
      return [artifactRequest.upload, sessionId ?? null, projectPath ?? null];
    }), [{name:'report.html',base64:Buffer.from('<p>report</p>').toString('base64')}, null, null]);
    await artifacts.getByRole('button', { name: 'Back to Tools' }).click();
    await artifacts.waitFor({ state: 'detached' });
    await tools.getByRole('button', { name: /Artifact Manager/ }).waitFor();
    await page.keyboard.press('Escape');
    await tools.waitFor({ state: 'detached' });
    if (artifactsOnly) {
      assert.deepEqual(errors, []);
      results.push({ width, theme, loadMs, artifacts: 'layout, retry, create, copy and revoke passed' });
      await context.close();
      continue;
    }

    if (await showSidebar.isVisible()) await showSidebar.click();
    await menuTrigger.click();
    const menu = page.getByRole('menu', { name: 'Account menu', exact: true });
    for (const name of ['Dashboard', 'Open account center', 'Settings', 'Sign out']) await menu.getByRole('menuitem', { name, exact: true }).waitFor();
    assert.equal(await page.locator('.cli-account-footer .cli-account-avatar').count(), 0);
    await page.screenshot({ path: path.join(output, `menu-${width}.png`) });
    await page.keyboard.press('Escape');
    assert.equal(await menuTrigger.evaluate(element => document.activeElement === element), true);
    await page.locator('.cli-task-nav').click();
    const hideSidebar = page.getByRole('button', { name: 'Hide sessions sidebar', exact: true });
    if (width <= 760 && await hideSidebar.isVisible()) await hideSidebar.click();
    await page.locator('.task-board-card').filter({ hasText: session.title }).click();
    const task = page.locator('.task-detail-panel');
    await task.waitFor();
    const open = task.getByRole('button', { name: 'Open conversation', exact: true });
    assert.equal(await open.locator('svg').count(), 1);
    assert.equal((await open.innerText()).trim(), '');
    assert.equal(await task.locator('.task-detail-hero').count(), 0);
    assert.equal(await task.locator('.settings-modal-head .task-open-conversation').count(), 1);
    const header = await task.locator('.settings-modal-head').evaluate(element => {
      const bounds = element.getBoundingClientRect();
      return { top: bounds.top, bottom: bounds.bottom, left: bounds.left, right: bounds.right, children: [...element.children].map(child => child.getBoundingClientRect().toJSON()) };
    });
    assert.ok(header.children.every(child => child.top >= header.top && child.bottom <= header.bottom && child.left >= header.left && child.right <= header.right), `Title, conversation icon and close button fit the header: ${JSON.stringify(header)}`);
    assert.equal(await task.getByRole('button', { name: 'Close task details', exact: true }).isVisible(), true);
    assert.ok(await task.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
    await page.screenshot({ path: path.join(output, `task-${width}.png`) });
    assert.deepEqual(errors, []);
    results.push({ width, theme, loadMs, notices: noticeCount, artifacts: 'layout, retry, create, copy and revoke passed', consoleErrors: errors.length });
    await context.close();
  }
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await useWorkspaceDashboardAssets(page, origin, context);
  const start = Date.now();
  await page.goto(origin + '/workspace', { waitUntil: 'domcontentloaded' });
  await page.locator('.cli-workspace').waitFor();
  await page.getByRole('button', { name: 'Account menu', exact: true }).click();
  await page.getByRole('menu', { name: 'Account menu', exact: true }).waitFor();
  assert.deepEqual(errors, []);
  results.push({ live: true, width: 1440, loadMs: Date.now() - start, consoleErrors: errors.length });
  await page.screenshot({ path: path.join(output, 'live-menu-1440.png') });
  await context.close();
  await writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ output, results }));
} finally { await browser.close(); }
