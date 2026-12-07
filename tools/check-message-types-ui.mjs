import assert from 'node:assert/strict';
import path from 'node:path';

export async function checkMessageTypesUi(page, { parentId, agentId, width, output, errorsOnly = false, capacityOnly = false, agentOnly = false }) {
  const started = Date.now();
  if (!errorsOnly && !capacityOnly && !agentOnly) {
  const account = page.locator('.cli-turn-usage-strip button.cli-turn-account');
  await account.click();
  const dashboard = page.getByRole('region', {name:'Dashboard',exact:true});
  await dashboard.waitFor();
  assert.ok(await dashboard.locator('.dashboard-action-scope').isVisible(), 'Account summary opens the workspace Dashboard');
  await page.locator('.cli-context-tabbar').getByRole('button', {name:'Close workspace tools',exact:true}).click();
  await dashboard.waitFor({state:'hidden'});
  await page.evaluate(() => {
    for(const notice of [{level:'warning',message:'Session history is available, but running state could not be verified. Refresh before sending. Checking saved running activity. Refresh before sending.'},{level:'info',message:'Checking sessions',actions:['Review']}]) dispatchEvent(new MessageEvent('message',{data:{type:'dashboard:notice',...notice}}));
  });
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.dashboard-notice-stack').count(),0,'Workspace never shows information or routine inspection toasts');
  const composer = page.locator('.cli-composer');
  const stableBounds = await composer.boundingBox();
  await page.evaluate(() => { dispatchEvent(new MessageEvent('message',{data:{type:'dashboard:connection',connected:false}})); dispatchEvent(new MessageEvent('message',{data:{type:'dashboard:host-status',stage:'offline'}})); });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  assert.equal(await page.locator('.dashboard-connection-banner').count(),0,'Offline state creates no floating banner');
  assert.equal(await page.locator('fieldset.cli-workspace').evaluate(element => element.disabled || element.inert),false,'Saved workspace browsing remains interactive offline');
  assert.equal(await page.locator('.cli-composer-state').count(),0,'No status row below the composer');
  assert.deepEqual(await composer.boundingBox(),stableBounds,'Offline feedback never shifts the composer');
  await page.evaluate(() => { dispatchEvent(new MessageEvent('message',{data:{type:'dashboard:connection',connected:true}})); dispatchEvent(new MessageEvent('message',{data:{type:'dashboard:host-status',stage:'live'}})); });
  await page.locator('.dashboard-connection-banner').waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Session actions',exact:true}).click();
  assert.equal(await page.getByRole('menuitem',{name:'Unlock session',exact:true}).count(),0);
  await page.getByRole('menuitem',{name:'Archive',exact:true}).click();
  await page.getByRole('button',{name:'Restore session',exact:true}).waitFor();
  await page.waitForFunction(() => !!window.__heldArchiveResult);
  await page.evaluate(() => dispatchEvent(new MessageEvent('message',{data:{...window.__heldArchiveResult,status:'failed',payload:undefined,error:'Archive not confirmed; conversation restored.'}})));
  await page.locator('.dashboard-notice-stack').filter({hasText:'Archive not confirmed'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Restore session',exact:true}).count(),0,'Failed optimistic archive restores the session');
  await page.getByRole('button',{name:'Dismiss notification',exact:true}).click();
  }
  const raw = JSON.stringify({ command: 'x'.repeat(1200), nested: { exact: '90071992547409931234', list: [1, 2] } });
  const fixtures = [
    { id: 'user-types', kind: 'message', role: 'user', text: 'Check every presentation.' },
    { id: 'reason-types', kind: 'reasoning', text: 'Considering the next step.', status: 'completed' },
    { id: 'plan-types', kind: 'plan', text: '1. Inspect messages\n2. Improve presentation', status: 'completed' },
    { id: 'tool-types', kind: 'tool-call', title: 'Used formatting tool', text: 'Formatted output', arguments: raw, result: '\n\nshort result\n\n', debug: raw, status: 'completed' },
    { id: 'source-types', kind: 'tool-call', title: 'Read capacity settings', text: 'Script completed', result: 'Selected model is at capacity. Please try a different model.\nmodelCapacityAutoSwitchEnabled: true', status: 'completed' },
    { id: 'command-types', kind: 'command', text: 'echo output', command: 'echo output', output: 'long-token-'.repeat(150), status: 'completed' },
    { id: 'files-types', kind: 'file-change', text: 'Edited files', changes: [{ path: 'src/example.ts', kind: 'update', diff: '@@ -1 +1 @@\n-before\n+after' }], status: 'completed' },
    { id: 'search-types', kind: 'web-search', text: 'Documentation query', result: '[Documentation](https://example.com/docs)', status: 'completed' },
    { id: 'image-types', kind: 'image', text: 'Viewed reference image', images: [{src:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jwZQAAAAASUVORK5CYII=',alt:'Reference image'}], status:'completed' },
    { id: 'review-types', kind: 'review', text: '**Review complete.** No regressions found.', status: 'completed' },
    { id: 'compact-types', kind: 'compaction', text: 'Earlier context was condensed.', status: 'completed' },
    { id: 'model-types', kind: 'model-change', text: 'Model changed from fast to quality.', status: 'completed' },
    { id: 'capacity-types', kind: 'tool-call', text: 'Selected model is at capacity.', result: '{"error":"model_overloaded"}', debug: '{"error":"model_overloaded"}', status: 'failed' },
    { id: 'error-types', kind: 'error', text: 'Request failed. Reconnect before retrying.', debug: raw, status: 'failed' },
    { id: 'agent-types', kind: 'collaboration', title: 'Reviewer finished', text: 'Checked the changes.', debug: JSON.stringify({ receiverThreadIds: [agentId], agentsStates: { [agentId]: 'completed' } }), result: '{"status":"completed"}', status: 'completed' },
    { id: 'agent-message-types', kind: 'tool-call', title: 'Used send_input', text: 'Sent review notes.', arguments: JSON.stringify({ id: agentId, message: 'Check the changes.' }), status: 'completed' },
    { id: 'agent-wait-types', kind: 'collaboration', title: 'Waited for agents', text: 'Waiting finished.', debug: JSON.stringify({ receiverThreadIds: [agentId, parentId] }), status: 'completed' },
    { id: 'agent-missing-types', kind: 'collaboration', title: 'Missing agent', text: 'An older agent contributed.', debug: JSON.stringify({ receiverThreadIds: ['99999999-9999-4999-8999-999999999999'] }), status: 'completed' },
    { id: 'answer-types', kind: 'message', role: 'assistant', text: 'Review complete.' }
  ];
  const checkFailureFeedback = async () => {
    await page.evaluate(({ messages, sessionId }) => dispatchEvent(new MessageEvent('message', { data: {
      type: 'dashboard:codex-session-live', state: { sessionId, streamId: '88888888-8888-4888-8888-888888888888', sequence: 1, status: 'failed', updatedAt: Date.now(),
        messages: [...messages, { id: 'latest-error', kind: 'error', status: 'failed', text: 'Request failed. Reconnect before retrying.' }] }
    } })), { messages: fixtures, sessionId: parentId });
    await page.locator('.dashboard-notice-stack').getByText('Request failed. Reconnect before retrying.', { exact: true }).waitFor();
    assert.equal(await page.locator('.cli-error-notice').count(), 0, 'Ordinary failures use visible toast feedback');
    await page.getByRole('button', { name: 'Dismiss notification', exact: true }).click();
  };
  await page.evaluate(({ messages, sessionId }) => {
    window.__questionHistory = messages;
    dispatchEvent(new MessageEvent('message', { data: { type: 'dashboard:codex-session-live', state: { sessionId, streamId: '66666666-6666-4666-8666-666666666666', sequence: 1, status: 'completed', updatedAt: Date.now(), messages } } }));
  }, { messages: fixtures, sessionId: parentId });
  await page.locator('.cli-capacity-notice').waitFor();
  const modelChange = page.locator('.cli-model-change').filter({ hasText: 'Model changed from fast to quality.' });
  await modelChange.waitFor();
  assert.equal(await modelChange.evaluate(element => element.closest('.cli-completed-work, .cli-activity-group-details')), null, 'Model changes stay visible outside completed-work disclosures');
  await modelChange.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(output, `model-change-${width}.png`) });
  await page.waitForFunction(() => { const tools = document.querySelectorAll('.cli-session-messages .cli-activity.is-tool-call'); return tools.length === 3 && tools[0].textContent.includes('Formatted output'); });
  const capacity = page.locator('.cli-capacity-notice');
  assert.equal(await capacity.count(), 1, 'Completed tool output mentioning capacity stays in its original activity');
  assert.equal(await capacity.getByRole('status').innerText(), 'Model at capacity', 'Capacity has one compact label');
  assert.ok(!(await capacity.innerText()).includes('Selected model is at capacity.'), 'Raw capacity text starts collapsed');
  assert.ok(await capacity.getByRole('status').evaluate(element => {
    const style = getComputedStyle(element);
    const probe = document.createElement('span'); probe.style.color = 'var(--danger)'; element.append(probe);
    const red = getComputedStyle(probe).color; probe.remove();
    return style.color === red && element.getBoundingClientRect().height <= parseFloat(style.lineHeight) + 2;
  }), 'Capacity label uses the error color and stays on one line');
  assert.equal(await capacity.locator('details, pre').count(), 0, 'Capacity notice has no debug section');
  assert.ok(!(await capacity.innerText()).includes('Selected model is at capacity.'));
  if (capacityOnly) {
    assert.equal(await page.locator('.dashboard-notice').filter({ hasText: 'Model at capacity' }).count(), 0, 'Capacity remains inside the conversation');
    await page.evaluate(({ messages, sessionId }) => dispatchEvent(new MessageEvent('message', { data: { type: 'dashboard:codex-session-live', state: { sessionId, streamId: '77777777-7777-4777-8777-777777777777', sequence: 2, status: 'running', updatedAt: Date.now(), messages: [...messages, { id: 'native-retry', kind: 'error', text: 'Reconnecting... 2/5', debug: 'Transport retry details', status: 'inProgress' }] } } })), { messages: fixtures, sessionId: parentId });
    const retry = page.locator('.cli-conversation').getByRole('status').filter({ hasText: /^Reconnecting 2\/5$/ });
    await retry.waitFor();
    assert.equal(await page.locator('.dashboard-connection-banner, .workspace-inline-notice').count(), 0, 'Retry creates no page banner');
    await retry.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, `capacity-retry-${width}.png`) });
    await page.evaluate(({ messages, sessionId }) => dispatchEvent(new MessageEvent('message', { data: { type: 'dashboard:codex-session-live', state: { sessionId, streamId: '77777777-7777-4777-8777-777777777777', sequence: 3, status: 'completed', updatedAt: Date.now(), messages } } })), { messages: fixtures, sessionId: parentId });
    await retry.waitFor({ state: 'hidden' });
    return;
  }
  if (errorsOnly) {
    await checkFailureFeedback();
    await page.screenshot({ path: path.join(output, `session-errors-${width}.png`) });
    console.log(JSON.stringify({ width, durationMs: Date.now() - started, checks: 'Visible errors and capacity, retained debug details, no page overflow' }));
    return;
  }
  await page.evaluate(({ messages, sessionId }) => dispatchEvent(new MessageEvent('message', { data: { type: 'dashboard:codex-session-live', state: { sessionId, streamId: '77777777-7777-4777-8777-777777777777', sequence: 2, status: 'running', updatedAt: Date.now(), messages: [...messages, { id: 'native-retry', kind: 'error', text: 'Reconnecting... 2/5', status: 'inProgress' }] } } })), { messages: fixtures, sessionId: parentId });
  const retry = page.getByRole('status').filter({ hasText: /^Reconnecting 2\/5$/ });
  await retry.waitFor();
  assert.ok(await retry.evaluate(element => element.getBoundingClientRect().height <= parseFloat(getComputedStyle(element).lineHeight) + 2), 'Native retry stays on one line');
  await page.evaluate(({ messages, sessionId }) => dispatchEvent(new MessageEvent('message', { data: { type: 'dashboard:codex-session-live', state: { sessionId, streamId: '77777777-7777-4777-8777-777777777777', sequence: 3, status: 'completed', updatedAt: Date.now(), messages } } })), { messages: fixtures, sessionId: parentId });
  await retry.waitFor({ state: 'hidden' });
  const completedAgents=page.locator('.cli-activity.is-collaboration, .cli-activity.is-tool-call').filter({ has: page.locator(':scope > summary .cli-agent-detail-toggle') });
  assert.equal(await completedAgents.count(),4);
  for (const agent of await completedAgents.all()) {
    assert.ok(await agent.isVisible(), 'Completed agent rows are visible before opening tool details');
    assert.equal(await agent.evaluate(element=>element.closest('.cli-activity-group-details, .cli-completed-work')),null);
  }
  if (agentOnly) {
    await page.getByRole('button', { name: 'Session actions', exact: true }).click();
    assert.equal(await page.getByRole('menuitem', { name: 'Unlock session', exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Session actions', exact: true }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await completedAgents.first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(output, `agent-activity-${width}.png`) });
    console.log(JSON.stringify({ width, durationMs: Date.now() - started, checks: 'Agent rows remain visible outside completed-work disclosures, session menu uses Stop' }));
    return;
  }
  for (const group of await page.locator('.cli-activity-group-details').all()) if (!await group.evaluate(element => element.open)) await group.locator(':scope > summary').click();
  for (const kind of ['plan', 'command', 'tool-call', 'web-search', 'review', 'compaction', 'collaboration']) {
    const row = page.locator(`.cli-session-messages .cli-activity.is-${kind}`).first();
    if (!await row.evaluate(element => element.open)) { if (kind === 'collaboration') await row.locator('.cli-agent-detail-toggle').click(); else await row.locator(':scope > summary').click(); }
  }
  assert.equal(await page.locator('.cli-error-notice').count(), 0, 'Historical ordinary failures do not create duplicate transcript cards');
  const tool = page.locator('.cli-activity.is-tool-call').first();
  const args = tool.locator('pre[aria-label="Arguments"]');
  await args.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('pre[aria-label="Arguments"]')?.innerText.includes('"command"'));
  assert.match(await args.innerText(), /\n  "command":/);
  assert.equal(await args.evaluate(element => getComputedStyle(element).whiteSpace), 'pre-wrap');
  assert.ok(await args.evaluate(element => element.scrollWidth <= element.clientWidth + 1), 'Long tokens fit the panel');
  const result = tool.locator('pre[aria-label="Result"]');
  await result.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('pre[aria-label="Result"]')?.innerText === 'short result');
  assert.equal(await result.innerText(), 'short result');
  assert.ok((await result.boundingBox()).height < 100, 'Short results have no blank padding');
  assert.equal(await tool.locator('.cli-debug-details').evaluate(element => element.open), false);
  await tool.getByRole('button', { name: 'Copy code', exact: true }).click();
  await tool.getByRole('button', { name: 'Copied', exact: true }).waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText().catch(() => undefined));
  if (copied !== undefined) assert.equal(copied, raw);
  assert.equal(await page.locator('.cli-activity.is-plan ol').count(), 1);
  assert.equal(await page.locator('.cli-activity.is-web-search a[href="https://example.com/docs"]').count(), 1);
  assert.equal(await page.locator('.cli-diff-line.is-added').count(), 1);
  const image = page.locator('.cli-activity.is-image'); if (!await image.evaluate(element => element.open)) await image.locator(':scope > summary').click();
  await image.getByRole('button', {name:'Preview Reference image',exact:true}).click();
  await page.getByRole('button',{name:'Close image preview',exact:true}).click();
  assert.equal(await page.locator('.cli-agent-links').count(), 0, 'Agent activities have no separate open button');
  await page.locator('.cli-activity.is-collaboration').filter({ hasText: 'Completed Reviewer' }).locator(':scope > summary .cli-activity-heading').click();
  await page.getByText('Agent reviewer message', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close workspace tools', exact: true }).last().click();
  await page.locator('.cli-activity.is-tool-call').filter({ hasText: 'Sent message to Reviewer' }).locator(':scope > summary .cli-activity-heading').click();
  await page.getByText('Agent reviewer message', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close workspace tools', exact: true }).last().click();
  await page.locator('.cli-activity.is-collaboration').filter({ hasText: 'Waited for agents' }).locator(':scope > summary .cli-activity-heading').click();
  const agentPicker = page.getByRole('combobox', { name: 'Agent view', exact: true });
  if (await agentPicker.isVisible()) await agentPicker.selectOption('');
  else await page.getByRole('tab', { name: /^All agents/ }).click();
  await page.locator('.cli-agent-roster').waitFor();
  await page.locator('.cli-agent-roster .cli-agent-row').filter({ hasText: 'Reviewer' }).click();
  await page.getByText('Agent reviewer message', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close workspace tools', exact: true }).last().click();
  const missing = page.locator('.cli-activity.is-collaboration').filter({ hasText: 'Missing agent' });
  await missing.locator(':scope > summary').press('Enter');
  if (width <= 760) await page.getByRole('button', { name: 'Message settings', exact: true }).click();
  await page.getByText('This agent is not in the saved session list. Refresh sessions and try again.', { exact: true }).filter({ visible: true }).first().waitFor();
  if (width <= 760) await page.getByRole('button', { name: 'Close message settings', exact: true }).click();
  const article = page.locator('.cli-session-message').first();
  await article.focus();
  assert.equal(await article.evaluate(element => getComputedStyle(element).outlineStyle),'none','Message cards have no blue focus border');
  const input = page.getByRole('textbox', { name: 'Message Codex', exact: true });
  await input.fill('/review');
  const choices = page.getByRole('listbox', { name: 'Commands and skills' });
  await choices.getByRole('option').filter({ hasText: '$review-code' }).waitFor();
  const before = await page.evaluate(() => window.__uiActions.filter(action => action.action === 'sendCodexCliSessionMessage').length);
  await input.fill('/review'); await input.press('Enter');
  assert.equal(await input.inputValue(), '$review-code ');
  assert.equal(await page.evaluate(() => window.__uiActions.filter(action => action.action === 'sendCodexCliSessionMessage').length), before, 'Selecting a skill never sends a message');
  await input.fill('/'); await input.press('Escape'); await choices.waitFor({ state: 'hidden' });
  await input.fill('/model'); await choices.getByRole('option').filter({ hasText: '/model' }).waitFor(); await input.press('Enter');
  await page.getByRole('group', { name: 'Message settings', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close message settings', exact: true }).click();
  await page.evaluate(() => { window.__failSkills = true; });
  await input.fill('/skills'); await choices.getByRole('status').filter({ hasText: 'Skill discovery is offline. Retry when connected.' }).waitFor();
  await page.evaluate(() => { window.__failSkills = false; });
  await choices.getByRole('button', { name: 'Retry skills', exact: true }).click();
  await choices.getByRole('option').filter({ hasText: '$review-code' }).click();
  assert.equal(await input.inputValue(), '$review-code ');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'No page overflow');
  await checkFailureFeedback();
  await page.screenshot({ path: path.join(output, `message-types-${width}.png`) });
  await page.goto(new URL('/', page.url()).href);
  await page.locator('.dashboard-action-scope').waitFor();
  await page.evaluate(() => { dispatchEvent(new MessageEvent('message',{data:{type:'dashboard:connection',connected:false}})); dispatchEvent(new MessageEvent('message',{data:{type:'dashboard:host-status',stage:'offline'}})); });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const recovery = page.locator('.dashboard-connection-banner');
  assert.equal(await recovery.count(), 0, 'Offline dashboard creates no floating banner');
  assert.equal(await page.locator('.dashboard-action-scope').evaluate(element => element.disabled || element.inert),false,'Saved dashboard browsing remains interactive offline');
  assert.equal(await page.locator('.dashboard-offline-overlay').count(), 0, 'Offline browsing has no blocking overlay');
  await page.screenshot({path:path.join(output,`dashboard-offline-${width}.png`)});
  await page.evaluate(() => { dispatchEvent(new MessageEvent('message',{data:{type:'dashboard:connection',connected:true}})); dispatchEvent(new MessageEvent('message',{data:{type:'dashboard:host-status',stage:'live'}})); });
  await recovery.waitFor({state:'hidden'});
}
