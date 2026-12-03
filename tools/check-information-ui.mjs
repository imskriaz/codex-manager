import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Only the fixture page is fulfilled; no actions reach the running host.
const origin = 'http://127.0.0.1:39875';
const output = path.join(os.tmpdir(), 'codex-manager-information-ui');
await mkdir(output, { recursive: true });
const css = await readFile('media/webview/shared.css', 'utf8') + await readFile('media/webview/quotaSummary.css', 'utf8');
const bundle = await build({ stdin: { resolveDir: process.cwd(), sourcefile: 'information-ui.tsx', loader: 'tsx', contents: `
import { render } from 'preact'; import { useState } from 'preact/hooks';
import { WorkspaceEnvironmentView, QueuedMessages } from './webview-src/dashboard/cliSessionsModal';
function App() {
  const [patch,setPatch]=useState({}); window.__information=setPatch;
  const now=Date.now();
  return <main><WorkspaceEnvironmentView systemName="Workstation" connected loading={false} autoResumeEnabled
    projectPath="D:/Projects/codex-manager" standalone terminals={[]} agents={[]} editedFiles={0} dirtyFiles={0}
    environment={{isGitRepository:true,branch:'main',upstream:'origin/main',changes:13,ahead:0,behind:0}}
    session={{id:'fixture',status:'running',model:'gpt-6.1-sol',reasoningEffort:'high',updatedAt:new Date(now).toISOString()}}
    systemStatus={{observedAt:now,battery:{percent:100,charging:false},networkConnected:true,cpuPercent:29,memoryUsed:47,memoryTotal:100,diskFree:237*1024**3,uptimeSeconds:4*86400+7*3600}}
    onRefresh={()=>{}} onOpen={()=>{}} {...patch}/>
    <QueuedMessages queue={{ready:true,connected:true,items:[{id:'queued',state:'queued',steerRequested:true,draft:{text:'Continue',attachments:[]}}],queueForLater:()=>window.__queued=true}} onRefresh={()=>{}}/>
  </main>;
}render(<App/>,document.getElementById('app'));
` }, bundle: true, write: false, format: 'esm', jsx: 'automatic', jsxImportSource: 'preact', loader: { '.css': 'empty' } });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  for (const host of ['browser', 'vscode']) for (const width of [850, 390, 320, 220]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, serviceWorkers: 'block' });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.route(origin + '/?information-check', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><html data-dashboard-host="${host}" data-theme="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}body{margin:0;min-width:0}main{min-width:0}.cli-inspector-view{height:auto!important}</style></head><body><div id="app"></div><script type="module">${bundle.outputFiles[0].text}</script></body></html>` }));
    const start = performance.now(); await page.goto(origin + '/?information-check');
    const summary = page.locator('.cli-information-summary'); await summary.waitFor();
    const groups = summary.locator('details');
    assert.deepEqual(await groups.locator('summary h3').allTextContents(), ['System', 'Session', 'Repository']);
    assert.equal(await groups.evaluateAll(nodes => nodes.filter(node => node.open).length), 3, 'All groups start expanded without a saved preference');
    for (const group of await groups.all()) await group.locator('summary').click();
    await page.screenshot({ path: path.join(output, `information-collapsed-${host}-${width}.png`) });
    for (const group of await groups.all()) {
      const toggle = group.locator('summary');
      await toggle.focus(); await page.keyboard.press('Enter');
      assert.equal(await group.evaluate(node => node.open), true);
      await page.keyboard.press('Space');
      assert.equal(await group.evaluate(node => node.open), false);
      await toggle.click();
    }
    assert.equal(await summary.locator('dl > div').count(), 16);
    assert.equal(await summary.locator('dl > div .cli-information-icon svg').count(), 16);
    assert.equal(await summary.locator('dt.sr-only').count(), 16, 'All icon fields retain accessible names');
    const columns = await summary.locator('dl').first().evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length);
    assert.ok(width >= 320 ? columns >= 2 : columns === 1, 'Columns adapt to panel width');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const queue = page.getByRole('button', { name: 'Queue', exact: true });
    assert.equal(await queue.locator('svg').count(), 0, 'Queue has no icon');
    await queue.click(); assert.equal(await page.evaluate(() => window.__queued), true);
    await page.screenshot({ path: path.join(output, `information-${host}-${width}.png`) });
    await page.reload(); await summary.waitFor();
    assert.equal(await groups.evaluateAll(nodes => nodes.filter(node => node.open).length), 3, 'Open groups survive reload');
    await groups.nth(1).locator('summary').click();
    await page.reload(); await summary.waitFor();
    assert.deepEqual(await groups.evaluateAll(nodes => nodes.map(node => node.open)), [true, false, true], 'Each group remembers its own state');
    await page.evaluate(() => localStorage.setItem('codexManager.environmentSection.v1::System', 'invalid'));
    await page.reload(); await summary.waitFor();
    assert.deepEqual(await groups.evaluateAll(nodes => nodes.map(node => node.open)), [true, false, true], 'Invalid storage falls back to expanded without losing valid collapsed preferences');
    await groups.nth(1).locator('summary').click();
    await page.evaluate(() => window.__information({ connected: false, projectPath: 'D:/' + 'very-long-folder/'.repeat(30), environment: { availability: 'missing', isGitRepository: true, branch: 'stale-branch' }, session: undefined }));
    await summary.getByText('Offline · saved view', { exact: true }).waitFor();
    assert.equal(await summary.getByText('stale-branch', { exact: true }).count(), 0, 'Unavailable folders hide unverified repository details');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Long paths fit narrow panels');
    await page.evaluate(() => window.__information({ systemStatus: undefined, environment: undefined, session: undefined, projectPath: undefined }));
    await summary.getByText('No session selected', { exact: true }).waitFor();
    assert.equal(await summary.locator('.system-status-rows').count(), 0, 'Missing telemetry does not fabricate readings');
    await page.evaluate(() => Object.defineProperty(Storage.prototype, 'setItem', { configurable: true, value() { throw new Error('Storage full'); } }));
    await groups.first().locator('summary').click();
    await summary.getByRole('status').filter({ hasText: 'System preference could not be saved' }).waitFor();
    assert.equal(await groups.first().evaluate(node => node.open), false, 'Unavailable storage does not block toggling a group');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ host, width, loadMs: Math.round(performance.now() - start), columns, checks: 'icon fields, collapse, persistence, storage failure, responsive columns, Queue action, offline, missing, stale repository, long paths, partial telemetry', errors: 0 }));
    await context.close();
  }
} finally { await browser.close(); }
console.log('Screenshots: ' + output);
