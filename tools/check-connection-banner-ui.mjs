import assert from 'node:assert/strict';
import path from 'node:path';

export async function checkConnectionBannerUi(page, { origin, parentId, width, output }) {
  const started = performance.now();
  await page.goto(origin);
  await page.locator('.hero').waitFor();
  const notice = page.locator('.dashboard-notice');
  const hostStatus = (stage, detail) => page.evaluate(({ stage, detail }) => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'dashboard:host-status', stage, detail }
  })), { stage, detail });
  await page.clock.install();
  for (const [stage, title, detail] of [
    ['unreachable', 'Host unreachable', 'The dashboard returned HTTP 530.'],
    ['offline', 'Offline · Retrying', undefined]
  ]) {
    await hostStatus(stage, detail);
    await page.clock.runFor(1_500);
    assert.equal(await notice.count(), 0, 'A brief outage does not show a notice');
    await hostStatus('live');
    await page.clock.runFor(2_000);
    assert.equal(await notice.count(), 0, 'Recovery cancels the pending notice');
    await hostStatus(stage, detail);
    await page.clock.runFor(3_050);
    await notice.getByText(title, { exact: true }).waitFor();
    assert.ok(await notice.getByRole('button', { name: 'Reload dashboard' }).isEnabled());
    assert.ok(await notice.locator('span').evaluate(text => {
      const range = document.createRange();
      range.selectNodeContents(text);
      return range.getClientRects().length === 1 && text.scrollWidth <= text.clientWidth;
    }), 'The full connection message fits on one line');
    const bounds = await notice.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width, 'Notice fits the viewport');
    assert.ok(bounds.y <= 20, 'Connection feedback uses the top toast');
    assert.equal(await notice.count(), 1);
    assert.equal(await page.locator('.dashboard-connection-recovery, .dashboard-connection-banner, .browser-notification-offer').count(), 0);
    await notice.screenshot({ path: path.join(output, `account-connection-${stage}-${width}.png`) });
    await hostStatus('live');
    await notice.waitFor({ state: 'hidden' });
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
  let failEmailRead = true;
  const emailRoute = '**/api/email/preferences';
  const emailResponse = route => route.request().method() === 'POST' || failEmailRead
    ? route.fulfill({ status: 502, body: 'Bad gateway' })
    : route.fulfill({ json: { preferences: { address: '', revision: 'fixture', enabled: false, ready: true, needsAnswer: false, failed: false, includeResult: false }, watches: [], available: true } });
  await page.route(emailRoute, emailResponse);
  const emailRead = page.waitForResponse(response => response.url().endsWith('/api/email/preferences') && response.status() === 502);
  await menu.click();
  await emailRead;
  await page.clock.runFor(100);
  const email = page.getByRole('menuitemcheckbox', { name: 'Email me when ready', exact: true });
  assert.equal(await email.isDisabled(), true);
  assert.equal(await page.getByText(/HTTP 502/).count(), 0, 'A background email check never shows a duplicate notice');
  await menu.click();
  failEmailRead = false;
  await menu.click();
  await page.waitForFunction(() => !document.querySelector('[role="menuitemcheckbox"]:disabled') && !!document.querySelector('[role="menuitemcheckbox"]'));
  await email.click();
  await notice.getByText(/HTTP 502/).waitFor();
  assert.equal(await page.getByRole('alert').filter({ hasText: 'HTTP 502' }).count(), 1, 'An explicit change gets one shared error');
  await notice.getByRole('button', { name: 'Dismiss notification' }).click();
  await page.unroute(emailRoute, emailResponse);
  const longWarning = 'Automatic quota recovery paused after 3 attempts. Saved work was kept. Review the conversation before resuming. Running Codex session metadata is missing or incomplete.';
  await page.evaluate(message => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'dashboard:notice', level: 'warning', message }
  })), longWarning);
  const compactText = notice.locator('span');
  await compactText.getByText('Quota recovery paused (3 tries). Review chat.', { exact: true }).waitFor();
  assert.equal(await compactText.getAttribute('title'), longWarning);
  await notice.getByRole('button', { name: 'Dismiss notification' }).click();
  for (const stage of ['unreachable', 'offline']) {
    await page.evaluate(stage => window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'dashboard:host-status', stage }
    })), stage);
    await notice.getByText(stage === 'offline' ? /Offline/ : /Host unreachable/).waitFor();
    assert.equal(await notice.count(), 1, 'Workspace shows one connection notice');
    assert.equal(await page.locator('.cli-conversation-actions > button[aria-label="Reload conversation"]').count(), 0);
    await menu.press('Enter');
    assert.equal(await reload.count(), 0, 'Session actions has no conversation reload');
    assert.ok(await page.getByRole('menuitem', { name: 'Copy link', exact: true }).isVisible(), 'Other session actions remain available');
    await menu.press('Enter');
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
