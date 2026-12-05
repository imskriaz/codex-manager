import assert from 'node:assert/strict';
import path from 'node:path';

export async function checkConnectionBannerUi(page, { origin, parentId, width, output }) {
  const started = performance.now();
  await page.goto(`${origin}/workspace/${parentId}`);
  await page.getByRole('textbox', { name: 'Message Codex', exact: true }).waitFor();
  const menu = page.getByRole('button', { name: 'Session actions', exact: true });
  const reload = page.getByRole('menuitem', { name: 'Reload conversation', exact: true });
  for (const stage of ['unreachable', 'offline']) {
    await page.evaluate(stage => window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'dashboard:host-status', stage }
    })), stage);
    assert.equal(await page.locator('.dashboard-connection-banner, .dashboard-notice-stack').count(), 0, 'Connection state creates no floating toast');
    assert.equal(await page.locator('.cli-conversation-actions > button[aria-label="Reload conversation"]').count(), 0);
    await menu.click();
    assert.equal(await reload.count(), 0, 'Session actions has no conversation reload');
    assert.ok(await page.getByRole('menuitem', { name: 'Copy link', exact: true }).isVisible(), 'Other session actions remain available');
    await menu.click();
    await page.screenshot({ path: path.join(output, `connection-${stage}-${width}.png`) });
  }
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'dashboard:host-status', stage: 'live' }
  })));
  await page.locator('.dashboard-connection-banner').waitFor({ state: 'hidden' });
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'dashboard:host-reload', phase: 'reloading', startedAt: Date.now() }
  })));
  assert.equal(await page.locator('.dashboard-connection-banner, .dashboard-notice-stack').count(), 0, 'Host reload creates no floating interruption toast');
  await menu.waitFor();
  await page.screenshot({ path: path.join(output, `connection-reloading-${width}.png`) });
  console.log(JSON.stringify({ width, connectionCheckMs: Math.round(performance.now() - started) }));
}
