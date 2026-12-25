import assert from 'node:assert/strict';
import path from 'node:path';

export async function checkConnectionBannerUi(page, { origin, parentId, width, output }) {
  const started = performance.now();
  await page.goto(origin);
  await page.locator('.accounts-grid').waitFor();
  const notice = page.getByRole('region', { name: 'Connection status' });
  for (const [stage, title, detail, shortDetail] of [
    ['unreachable', 'Host unreachable', 'The dashboard returned HTTP 502.', 'HTTP 502 · Retrying'],
    ['offline', 'Offline', undefined, 'Retrying automatically']
  ]) {
    await page.evaluate(({ stage, detail }) => window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'dashboard:host-status', stage, detail }
    })), { stage, detail });
    await notice.getByRole('heading', { name: title, exact: true }).waitFor();
    await notice.getByText(shortDetail, { exact: true }).waitFor();
    assert.ok(await notice.getByRole('button', { name: 'Reload dashboard' }).isEnabled());
    const bounds = await notice.boundingBox();
    assert.ok(bounds.width <= (width <= 760 ? 212 : 255) && bounds.height <= 46, `Floating notice stays compact (${bounds.width}×${bounds.height})`);
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, 'Notice fits the viewport');
    assert.ok(Math.abs(page.viewportSize().height - bounds.y - bounds.height - 30) <= 1, 'Notice has three times the prior bottom gap');
    await notice.screenshot({ path: path.join(output, `account-connection-${stage}-${width}.png`) });
  }
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'dashboard:host-status', stage: 'live' }
  })));
  await notice.waitFor({ state: 'hidden' });
  await page.goto(`${origin}/workspace/${parentId}`);
  await page.getByRole('textbox', { name: 'Message Codex', exact: true }).waitFor();
  const menu = page.getByRole('button', { name: 'Session actions', exact: true });
  const reload = page.getByRole('menuitem', { name: 'Reload conversation', exact: true });
  for (const stage of ['unreachable', 'offline']) {
    await page.evaluate(stage => window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'dashboard:host-status', stage }
    })), stage);
    await notice.getByRole('heading', { name: stage === 'offline' ? 'Offline' : 'Host unreachable', exact: true }).waitFor();
    assert.equal(await notice.count(), 1, 'Workspace shows one connection notice');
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
  await notice.waitFor({ state: 'hidden' });
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'dashboard:host-reload', phase: 'reloading', startedAt: Date.now() }
  })));
  await notice.getByRole('heading', { name: 'Reloading VS Code' }).waitFor();
  await menu.waitFor();
  await page.screenshot({ path: path.join(output, `connection-reloading-${width}.png`) });
  console.log(JSON.stringify({ width, connectionCheckMs: Math.round(performance.now() - started) }));
}
