import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { useWorkspaceDashboardAssets } from './workspace-dashboard-assets.mjs';

const origin = 'http://127.0.0.1:39875';
const output = path.resolve('output/playwright/log-clearing');
await mkdir(output, { recursive: true });
const css = await readFile('media/webview/shared.css', 'utf8') + '\n' + await readFile('media/webview/quotaSummary.css', 'utf8');
const bundle = await build({
  stdin: {
    resolveDir: process.cwd(), loader: 'tsx', contents: `
      import { render } from 'preact';
      import { TeamActivity } from './webview-src/dashboard/teamActivity';
      render(<main class="settings-master-modal"><TeamActivity view={window.__view} open /></main>, document.getElementById('app'));
    `
  },
  bundle: true, write: false, format: 'esm', jsx: 'automatic', jsxImportSource: 'preact'
});
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const host of process.argv.includes('--system-only') ? [] : ['browser', 'vscode']) for (const width of [1440, 390]) for (const view of ['logs', 'proxy']) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(({ host, view }) => {
      window.__view = view;
      window.__mode = 'success';
      window.__requests = [];
      window.__rows = view === 'logs'
        ? [{ id: 'audit', at: Date.now(), actor: { id: 'master', name: 'Master' }, action: 'manageCodexModels', status: 'completed' }]
        : [{ id: 'proxy', startedAt: Date.now(), method: 'POST', path: '/v1/messages', status: 'completed' }];
      window.__respond = method => {
        window.__requests.push(method);
        if (method === 'DELETE') {
          if (window.__mode === 'error') throw new Error('Storage unavailable');
          if (window.__mode === 'invalid') return {};
          window.__rows = [];
        }
        return { [view === 'logs' ? 'entries' : 'requests']: window.__rows, message: 'Logs cleared.' };
      };
      window.acquireVsCodeApi = () => ({ postMessage(message) {
        const method = message.payload.teamSettingsRequest.method;
        if (window.__mode === 'hold') { window.__requests.push(method); return; }
        setTimeout(() => {
          let payload, error;
          try { payload = { teamSettingsResponse: window.__respond(method) }; }
          catch (value) { error = value.message; }
          dispatchEvent(new MessageEvent('message', { data: { type: 'dashboard:action-result', action: message.action, requestId: message.requestId, status: error ? 'failed' : 'completed', payload, error } }));
        }, 20);
      } });
      if (host === 'browser') window.fetch = async (_url, options) => {
        if (window.__mode === 'hold') {
          window.__requests.push(options.method);
          return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted'))));
        }
        try { return new Response(JSON.stringify(window.__respond(options.method))); }
        catch (error) { return new Response(JSON.stringify({ error: error.message }), { status: 503 }); }
      };
    }, { host, view });
    await page.route(origin + '/?log-clearing-check', route => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html data-dashboard-host="${host}" data-theme="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}\nbody{margin:0;padding:16px;box-sizing:border-box;background:var(--bg-base);color:var(--text);font-family:var(--font-family)}main.settings-master-modal{display:block;width:100%;max-width:800px;height:auto;max-height:none;margin:auto}</style></head><body><div id="app"></div><script type="module">${bundle.outputFiles[0].text}</script></body></html>`
    }));
    await page.goto(origin + '/?log-clearing-check');
    await page.locator('.team-activity-note').filter({ hasText: /\b1 record$/ }).waitFor();
    const clear = page.getByRole('button', { name: view === 'logs' ? 'Clear all user audit logs' : 'Clear all proxy logs', exact: true });
    const confirm = page.getByRole('dialog');
    const anchor = await clear.boundingBox();
    const stable = async () => { const current = await clear.boundingBox(); assert.ok(Math.abs(anchor.x-current.x)<1 && Math.abs(anchor.y-current.y)<1, 'Feedback never shifts the clear control'); };
    await clear.click();
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('status').filter({ hasText: 'Log clearing cancelled.' }).waitFor();
    assert.equal(await page.evaluate(() => window.__requests.filter(method => method === 'DELETE').length), 0);
    await stable();
    await page.evaluate(() => window.__mode = 'error');
    await clear.click();
    await confirm.getByRole('button', { name: 'Clear all', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Storage unavailable' }).waitFor();
    assert.equal(await page.locator('tbody tr').count(), 1, 'Failed clearing keeps displayed entries');
    await stable();
    await page.evaluate(() => window.__mode = 'invalid');
    await clear.click();
    await confirm.getByRole('button', { name: 'Clear all', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'did not confirm the log contents' }).waitFor();
    assert.equal(await page.locator('tbody tr').count(), 1, 'Incomplete responses keep displayed entries');
    await page.evaluate(() => window.__mode = 'hold');
    await page.clock.install();
    await clear.click();
    await confirm.getByRole('button', { name: 'Clear all', exact: true }).click();
    assert.ok(await clear.isDisabled(), 'Pending clearing prevents duplicate submissions');
    await page.clock.fastForward(15_100);
    await page.getByRole('alert').filter({ hasText: 'result could not be confirmed' }).waitFor();
    assert.equal(await page.locator('tbody tr').count(), 1, 'Timed-out clearing keeps displayed entries');
    await page.evaluate(() => window.__mode = 'success');
    await clear.click();
    await confirm.getByRole('button', { name: 'Clear all', exact: true }).click();
    await page.clock.runFor(100);
    await page.getByRole('status').filter({ hasText: 'Logs cleared.' }).waitFor();
    assert.equal(await page.locator('tbody tr').count(), 0);
    assert.ok(await clear.isDisabled(), 'An empty log cannot be cleared again');
    await stable();
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.clock.runFor(100);
    await page.locator('.team-activity-note').filter({ hasText: /\b0 records$/ }).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2));
    assert.deepEqual(errors, []);
    await page.screenshot({ path: path.join(output, `${host}-${view}-${width}.png`) });
    console.log(JSON.stringify({ host, view, width, cancellation: 'passed', failure: 'passed', timeout: 'passed', clearAndRefresh: 'passed' }));
    await context.close();
  }
  // Exercise the System Log action through the complete dashboard. Host actions are fixture-only.
  const raw = await (await fetch(origin + '/api/state')).json();
  const state = { ...raw, onboardingCompleted: true, accounts: [], connectedPeers: [{ id: 'local', name: 'This PC', sessionCount: 0, connected: true, local: true }], peerAccounts: {}, settings: { ...raw.settings, teamWorkspaceEnabled: false, persistentLoggingEnabled: true } };
  for (const host of ['browser', 'vscode']) for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await useWorkspaceDashboardAssets(page, origin, context);
    if (host === 'vscode') await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.dataset.dashboardHost = 'vscode'; }));
    const fixture = `
      const state = ${JSON.stringify(state)};
      const dispatch = data => dispatchEvent(new MessageEvent('message', { data }));
      window.__mode = 'success';
      window.__clears = 0;
      let records = [{ timestamp: new Date().toISOString(), level: 'info', scope: 'fixture', message: 'Fixture diagnostic entry' }];
      window.acquireVsCodeApi = () => ({ getState() { return {}; }, setState() {}, postMessage(message) {
        setTimeout(() => {
          if (message.type === 'dashboard:ready' || message.type === 'dashboard:workspace-presence') {
            dispatch({ type: 'dashboard:snapshot', state });
            dispatch({ type: 'dashboard:connection', connected: true });
          } else if (message.type === 'dashboard:action') {
            let payload = {}, error;
            if (message.action === 'viewLogs') payload = { logDownload: { filename: 'logs.json', text: JSON.stringify({ records }) } };
            if (message.action === 'clearLogs') {
              window.__clears++;
              if (window.__mode === 'hold') return;
              if (window.__mode === 'error') error = 'System log storage unavailable';
              else { records = []; payload = { notice: { level: 'info', message: 'System log cleared.' } }; }
            }
            if (message.action === 'listCodexCliSessions') payload = { cliSessions: [], cliComposerConfig: { models: [], projects: [], defaultSandboxMode: 'workspace-write' } };
            dispatch({ type: 'dashboard:action-result', requestId: message.requestId, action: message.action, status: error ? 'failed' : 'completed', payload, error });
          }
        }, 10);
      } });
    `;
    await context.route('**/assets/browserHost.js*', route => route.fulfill({ contentType: 'text/javascript', body: fixture }));
    await page.goto(origin + '/?settings=system-log', {waitUntil:'domcontentloaded',timeout:30_000});
    await page.getByRole('button', { name: 'Show log', exact: true }).click();
    const logs = page.getByRole('dialog', { name: 'System log', exact: true });
    await logs.getByText('Fixture diagnostic entry', { exact: true }).waitFor();
    const clear = logs.getByRole('button', { name: 'Clear all system logs', exact: true });
    const confirm = page.getByRole('dialog', { name: 'Clear all system logs?', exact: true });
    await clear.click();
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal(await page.evaluate(() => window.__clears), 0);
    await page.evaluate(() => window.__mode = 'error');
    await clear.click();
    await confirm.getByRole('button', { name: 'Clear all', exact: true }).click();
    await logs.getByRole('alert').filter({ hasText: 'System log storage unavailable' }).waitFor();
    assert.ok(await logs.getByText('Fixture diagnostic entry', { exact: true }).isVisible());
    await page.clock.install();
    await page.evaluate(() => window.__mode = 'hold');
    await clear.click();
    await confirm.getByRole('button', { name: 'Clear all', exact: true }).click();
    await page.clock.runFor(100);
    await page.clock.fastForward(30_100);
    await logs.getByRole('alert').filter({ hasText: 'Log clear unconfirmed. Refresh before retrying.' }).waitFor();
    await page.evaluate(() => window.__mode = 'success');
    await clear.click();
    await confirm.getByRole('button', { name: 'Clear all', exact: true }).click();
    await page.clock.runFor(100);
    await logs.getByRole('status').filter({ hasText: 'System log cleared.' }).waitFor();
    await logs.getByText('No saved logs.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__clears), 3);
    assert.deepEqual(errors, []);
    await page.screenshot({ path: path.join(output, `system-${host}-${width}.png`) });
    console.log(JSON.stringify({ host, width, systemLog: 'dashboard clear, cancel, failure, timeout, and feedback passed' }));
    await context.unrouteAll({behavior:'ignoreErrors'});
    await context.close();
  }
} finally { await browser.close(); }
