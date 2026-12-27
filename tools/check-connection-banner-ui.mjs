import assert from 'node:assert/strict';
import path from 'node:path';

export async function checkConnectionBannerUi(page, { origin, parentId, width, output }) {
  const started = performance.now();
  await page.goto(origin);
  await page.locator('.hero').waitFor();
  const notice = page.locator('.dashboard-notice');
  for (const [stage, title, detail, expectedDetail] of [
    ['unreachable', 'Host unreachable', 'The dashboard returned HTTP 530.', 'HTTP 530'],
    ['offline', 'Offline', undefined, 'Retrying automatically']
  ]) {
    await page.evaluate(({ stage, detail }) => window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'dashboard:host-status', stage, detail }
    })), { stage, detail });
    await notice.getByText(new RegExp(`${title}.*${expectedDetail}`)).waitFor();
    assert.ok(await notice.getByRole('button', { name: 'Reload dashboard' }).isEnabled());
    const bounds = await notice.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, 'Notice fits the viewport');
    assert.ok(bounds.y <= 20, 'Connection feedback uses the top toast');
    assert.equal(await notice.count(), 1);
    assert.equal(await page.locator('.dashboard-connection-recovery, .dashboard-connection-banner, .browser-notification-offer').count(), 0);
    await notice.screenshot({ path: path.join(output, `account-connection-${stage}-${width}.png`) });
  }
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'dashboard:host-status', stage: 'live' }
  })));
  await notice.waitFor({ state: 'hidden' });
  await page.goto(`${origin}/api/keys`);
  const closeApiOnboarding = page.getByRole('button', { name: 'Close onboarding', exact: true });
  await page.getByRole('region', { name: 'API access', exact: true }).waitFor();
  if (await closeApiOnboarding.isVisible()) await closeApiOnboarding.click();
  await page.getByRole('button', { name: 'Create API key', exact: true }).click();
  await page.getByRole('dialog', { name: 'Create API key', exact: true }).press('Escape');
  await notice.getByText('Key creation cancelled.', { exact: true }).waitFor();
  assert.equal(await notice.count(), 1, 'API feedback uses the shared toast');
  await notice.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
  await notice.waitFor({ state: 'hidden' });
  await page.goto(`${origin}/workspace/${parentId}`);
  await page.getByRole('textbox', { name: 'Message Codex', exact: true }).waitFor();
  const closeOnboarding = page.getByRole('button', { name: 'Close onboarding', exact: true });
  if (await closeOnboarding.isVisible()) await closeOnboarding.click();
  await page.getByRole('button', { name: 'Message settings', exact: true }).click();
  const access = page.getByRole('combobox', { name: 'Access mode', exact: true });
  for (const mode of ['read-only', 'workspace-write', 'danger-full-access']) {
    await access.selectOption(mode);
    await page.waitForFunction(mode => {
      const select = document.querySelector('select[name="sandbox-mode"]');
      return select && !select.disabled && select.value === mode && window.__uiActions.filter(item => item.action === 'setCodexSessionAccess').at(-1)?.payload?.sandboxMode === mode;
    }, mode);
  }
  await page.keyboard.press('Escape');
  const menu = page.getByRole('button', { name: 'Session actions', exact: true });
  const reload = page.getByRole('menuitem', { name: 'Reload conversation', exact: true });
  for (const stage of ['unreachable', 'offline']) {
    await page.evaluate(stage => window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'dashboard:host-status', stage }
    })), stage);
    await notice.getByText(stage === 'offline' ? /Offline/ : /Host unreachable/).waitFor();
    assert.equal(await notice.count(), 1, 'Workspace shows one connection notice');
    assert.equal(await page.locator('.cli-conversation-actions > button[aria-label="Reload conversation"]').count(), 0);
    await menu.click();
    assert.equal(await reload.count(), 0, 'Session actions has no conversation reload');
    assert.ok(await page.getByRole('menuitem', { name: 'Copy link', exact: true }).isVisible(), 'Other session actions remain available');
    await menu.click();
    await page.screenshot({ path: path.join(output, `connection-${stage}-${width}.png`) });
  }
  await notice.getByRole('button', { name: 'Dismiss notification' }).click();
  await notice.waitFor({ state: 'hidden' });
  await page.evaluate(sessionId => window.dispatchEvent(new MessageEvent('message', { data: {
    type: 'dashboard:codex-session-live', state: {
      sessionId, streamId: '41293652-2953-4a5b-accc-24b8a8d9e946', sequence: 1, status: 'running', updatedAt: Date.now(),
      messages: [{ id: 'mcp-inspection', kind: 'tool-call', status: 'inProgress', title: 'Using inspect', text: 'Checking results', toolProgress: 'Checking results' }]
    }
  } })), parentId);
  const activity = page.locator('.cli-activity.is-tool-call').filter({ hasText: 'Using inspect' });
  await activity.locator('summary').getByText('Checking results', { exact: true }).waitFor();
  assert.equal(await activity.getAttribute('open'), null, 'Tool progress is visible while the activity is collapsed');
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'dashboard:host-status', stage: 'live' }
  })));
  await notice.waitFor({ state: 'hidden' });
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'dashboard:host-reload', phase: 'reloading', startedAt: Date.now() }
  })));
  await notice.getByText(/Reloading VS Code/).waitFor();
  await menu.waitFor();
  await page.screenshot({ path: path.join(output, `connection-reloading-${width}.png`) });
  console.log(JSON.stringify({ width, connectionCheckMs: Math.round(performance.now() - started) }));
}
