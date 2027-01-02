import assert from "node:assert/strict";
import path from "node:path";

export async function checkSessionRequestsUi(page, width, height, output, threadId, otherId) {
  const panel = page.locator(".codex-session-request");
  const inject = async request => {
    await page.evaluate(request => {
      window.__uiCodexRequests = [...(window.__uiCodexRequests || []).filter(item => item.id !== request.id), request];
      window.dispatchEvent(new MessageEvent("message", { data: { type: "dashboard:codex-request", request } }));
    }, request);
    await panel.waitFor();
    const bounds = await panel.boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= height, "Session requests fit the viewport");
    assert.equal(await page.locator(".codex-request-backdrop").count(), 0, "Browser requests stay inside the session");
  };
  const question = { id: "question-ui", threadId, kind: "question", title: "Choose how to continue", createdAt: Date.now() - 600_000, questions: [
    { id: "layout", header: "Layout", question: "Which layout?", isSecret: false, options: [{ label: "Compact", description: "Use less space" }, { label: "Comfortable", description: "More space" }] },
    { id: "secret", header: "Secret", question: "Enter the secret value", isSecret: true },
    { id: "notes", header: "Notes", question: "Add instructions", isSecret: false }
  ] };
  await inject({ id: 'mcp-approval-ui', threadId, kind: 'mcp', title: 'Request from codex-manager', detail: 'Allow the codex-manager MCP server to run manager_schema?', mcp: { mode: 'form' }, questions: [] });
  await panel.getByText('Allow the codex-manager MCP server to run manager_schema?', { exact: true }).waitFor();
  assert.equal(await panel.getByRole('button', { name: 'Approve once', exact: true }).isEnabled(), true);
  await page.screenshot({ path: path.join(output, 'mcp-approval-' + width + '.png') });
  await panel.getByRole('button', { name: 'Approve once', exact: true }).click();
  await panel.waitFor({ state: 'hidden' });
  const mcpApproved = await page.evaluate(() => window.__uiActions.filter(item => item.action === 'respondCodexServerRequest').at(-1));
  assert.equal(mcpApproved.payload.codexRequestId, 'mcp-approval-ui');
  assert.equal(mcpApproved.payload.codexDecision, 'approve');

  await inject({ id: 'mcp-form-ui', threadId, kind: 'mcp', title: 'MCP form', mcp: { mode: 'form' }, questions: [
    { id: 'count', header: 'Count', question: 'Choose a count from 1 to 3', isSecret: false, field: { type: 'integer', required: true, minimum: 1, maximum: 3 } },
    { id: 'enabled', header: 'Enabled', question: 'Enable the option?', isSecret: false, field: { type: 'boolean', required: true }, options: [{ label: 'true', description: 'Yes' }, { label: 'false', description: 'No' }] },
    { id: 'choices', header: 'Choices', question: 'Choose items', isSecret: false, field: { type: 'array', required: true, enum: ['a', 'b'], minItems: 1 }, options: [{ label: 'a', description: 'Alpha' }, { label: 'b', description: 'Beta' }] }
  ] });
  const mcpSend = panel.getByRole('button', { name: 'Send answer', exact: true });
  assert.equal(await mcpSend.isDisabled(), true);
  await panel.locator('input[name="answer-0"]').fill('4');
  await panel.locator('select[name="choice-1"]').selectOption('false');
  await panel.locator('select[name="choice-2"]').selectOption(['a', 'b']);
  assert.equal(await mcpSend.isDisabled(), true, 'MCP constraints prevent invalid submissions');
  await panel.locator('input[name="answer-0"]').fill('2');
  await page.screenshot({ path: path.join(output, 'mcp-form-' + width + '.png') });
  await mcpSend.click();
  await panel.waitFor({ state: 'hidden' });
  const mcpForm = await page.evaluate(() => window.__uiActions.filter(item => item.action === 'respondCodexServerRequest').at(-1));
  assert.deepEqual(mcpForm.payload.codexAnswers, { count: '2', enabled: 'false', choices: '["a","b"]' });

  await inject({ id: 'mcp-url-ui', threadId, kind: 'mcp', title: 'Complete external step', mcp: { mode: 'url', url: 'https://example.com/verify' } });
  const link = panel.getByRole('link', { name: 'Open request link', exact: true });
  assert.equal(await link.getAttribute('href'), 'https://example.com/verify');
  assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
  await panel.getByRole('button', { name: 'Decline', exact: true }).click();
  await panel.waitFor({ state: 'hidden' });
  await inject({ id: 'mcp-external-ui', threadId, kind: 'mcp', title: 'Device verification', mcp: { mode: 'external', warning: 'Complete device verification in the owning Codex window.' } });
  await panel.getByRole('alert').filter({ hasText: 'Complete device verification' }).waitFor();
  assert.equal(await panel.getByRole('button', { name: 'Approve once', exact: true }).count(), 0);
  await panel.getByRole('button', { name: 'Decline', exact: true }).click();
  await panel.waitFor({ state: 'hidden' });
  await inject({ id: "permission-ui", threadId, kind: "permissions", title: "Allow requested permissions?", detail: 'Network access requested for this turn\n{"network":{"enabled":true}}', cwd: "D:/demo" });
  assert.ok((await panel.getByRole("button", { name: "Approve once", exact: true }).boundingBox()).height >= (width <= 760 ? 44 : 34));
  const approvalsBefore = await page.evaluate(() => window.__uiActions.filter(item => item.action === "respondCodexServerRequest").length);
  assert.equal(approvalsBefore, 4, "Only the four explicitly reviewed MCP requests have responses");
  await panel.getByRole("button", { name: "Decline", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
  const declined = await page.evaluate(() => window.__uiActions.filter(item => item.action === "respondCodexServerRequest").at(-1));
  assert.equal(declined.payload.codexDecision, "decline");
  assert.equal(declined.payload.codexRequestId, "permission-ui");

  await inject(question);
  const banner = page.locator('.dashboard-notice[data-kind="session-request"]');
  await banner.waitFor();
  await page.evaluate(() => { history.pushState({}, '', '/'); dispatchEvent(new PopStateEvent('popstate')); });
  await page.locator('.hero').waitFor();
  assert.equal(await banner.count(), 0, 'Question banners never appear in Dashboard');
  await page.evaluate(id => { history.pushState({}, '', '/workspace/' + id); dispatchEvent(new PopStateEvent('popstate')); }, threadId);
  await banner.waitFor();
  await page.reload();
  await banner.waitFor();
  assert.equal(await banner.getByText('Enter the secret value', { exact: true }).count(), 0, 'Persistent banners never expose secret question text');
  await inject(question);
  const send = panel.getByRole("button", { name: "Send answer", exact: true });
  assert.equal(await send.isDisabled(), true);
  const choice = panel.locator('select[name="choice-0"]');
  const custom = panel.locator('textarea[name="answer-0"]');
  await choice.selectOption("Compact");
  assert.equal(await custom.inputValue(), "", "A selected suggestion is not duplicated in the custom answer");
  await custom.fill("Custom compact answer");
  assert.equal(await choice.inputValue(), "", "Custom answers do not leave a different suggestion selected");
  const secret = panel.locator('input[name="answer-1"]');
  assert.equal(await secret.getAttribute("type"), "password");
  assert.equal(await secret.getAttribute("autocomplete"), "off");
  await secret.fill("  private fixture value  ");
  await panel.locator('textarea[name="answer-2"]').fill("Keep icons clear\nKeep quota inline");
  assert.equal(await send.isEnabled(), true);

  await page.evaluate(otherId => { history.pushState({}, "", "/workspace/" + otherId); dispatchEvent(new PopStateEvent("popstate")); }, otherId);
  await banner.getByText('Question in another chat', { exact: true }).waitFor();
  if (width <= 760) {
    await page.getByRole('button',{name:'Show sessions sidebar',exact:true}).click();
    await page.locator('.dashboard-notice[data-kind="session-request"]').waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Show projects and sessions',exact:true}).click();
    await page.getByRole('button',{name:'Hide sessions sidebar',exact:true}).click();
    await page.locator('.dashboard-notice[data-kind="session-request"]').waitFor({state:'visible'});
  }
  await page.getByRole('button',{name:'Dismiss notification',exact:true}).click();
  await page.locator('.dashboard-notice[data-kind="session-request"]').waitFor({state:'hidden'});
  await page.evaluate(()=>dispatchEvent(new MessageEvent('message',{data:{type:'dashboard:codex-requests',requests:window.__uiCodexRequests}})));
  assert.equal(await page.locator('.dashboard-notice[data-kind="session-request"]').count(),0,'A reconnect snapshot does not restore a dismissed banner');
  await page.goBack();
  await panel.waitFor();
  assert.equal(await custom.inputValue(), "Custom compact answer", "Navigating between sessions retains the answer draft");
  assert.equal(await secret.inputValue(), "  private fixture value  ");
  await page.evaluate(() => { window.__failNextCodexReply = true; });
  await send.click();
  await panel.getByRole("alert").filter({ hasText: "Simulated response connection failure" }).waitFor();
  assert.equal(await custom.inputValue(), "Custom compact answer");
  assert.equal(await secret.inputValue(), "  private fixture value  ");
  assert.equal(await send.isEnabled(), true, "An explicit failure permits a reviewed retry");

  await page.evaluate(() => {
    window.dispatchEvent(new MessageEvent("message", { data: { type: "dashboard:connection", connected: false } }));
    window.dispatchEvent(new MessageEvent("message", { data: { type: "dashboard:host-status", stage: "reconnecting" } }));
  });
  await page.getByText("The owning system is offline. Your answer is kept; reconnect before sending.", { exact: true }).waitFor();
  assert.equal(await send.isDisabled(), true);
  assert.equal(await custom.inputValue(), "Custom compact answer", 'Offline recovery preserves the answer draft');
  const beforeReconnect = await page.evaluate(() => window.__uiActions.filter(item => item.action === "respondCodexServerRequest").length);
  await page.evaluate(() => {
    window.dispatchEvent(new MessageEvent("message", { data: { type: "dashboard:connection", connected: true } }));
    window.dispatchEvent(new MessageEvent("message", { data: { type: "dashboard:host-status", stage: "live" } }));
    window.dispatchEvent(new MessageEvent("message", { data: { type: "dashboard:codex-requests", requests: window.__uiCodexRequests } }));
  });
  await send.waitFor();
  assert.equal(await custom.inputValue(), "Custom compact answer");
  assert.equal(await page.evaluate(() => window.__uiActions.filter(item => item.action === "respondCodexServerRequest").length), beforeReconnect, "Reconnect never sends an answer automatically");
  await custom.fill('Edited after reconnect');
  await page.screenshot({ path: path.join(output, "session-questions-" + width + ".png") });
  await send.click();
  await panel.waitFor({ state: "hidden" });
  const response = await page.evaluate(() => window.__uiActions.filter(item => item.action === "respondCodexServerRequest").at(-1));
  assert.deepEqual(response.payload.codexAnswers, { layout: "Edited after reconnect", secret: "  private fixture value  ", notes: "Keep icons clear\nKeep quota inline" });
  assert.equal(response.payload.codexDecision, "approve");
  await page.evaluate(request => window.dispatchEvent(new MessageEvent("message", { data: { type: "dashboard:codex-request", request } })), question);
  assert.equal(await panel.count(), 0, "A late duplicate cannot reopen a resolved question");

  await inject({ id: "command-ui", threadId, kind: "command", title: "Approve command?", detail: "echo fixture", cwd: "D:/demo" });
  await panel.getByRole("button", { name: "Approve once", exact: true }).click();
  await panel.waitFor({ state: "hidden" });
  const approved = await page.evaluate(() => window.__uiActions.filter(item => item.action === "respondCodexServerRequest").at(-1));
  assert.equal(approved.payload.codexDecision, "approve");
  assert.equal(approved.payload.codexAnswers, undefined, "Command approval carries no question answers or persistent permission choice");

  const crossChat = { id: 'cross-chat-permission', threadId: otherId, kind: 'file-change', title: 'Approve file changes?' };
  const emitRequest = request => page.evaluate(request => {
    window.__uiCodexRequests = [...(window.__uiCodexRequests || []), request];
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'dashboard:codex-request', request } }));
  }, request);
  await emitRequest(crossChat);
  await banner.getByText('Approval needed in another chat', { exact: true }).waitFor();
  await page.getByRole('button',{name:'Dismiss notification',exact:true}).click();
  await page.evaluate(requestId => {
    window.__uiCodexRequests = (window.__uiCodexRequests || []).filter(request => request.id !== requestId);
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'dashboard:codex-request-resolved', requestId } }));
  }, crossChat.id);
  const delegated = { ...crossChat, id: 'delegated-permission', title: 'Approve delegated edit?', mcpDelegated: true };
  await emitRequest(delegated);
  await banner.waitFor({ state: 'hidden' });
  await page.evaluate(id => { history.pushState({}, '', '/workspace/' + id); dispatchEvent(new PopStateEvent('popstate')); }, otherId);
  await panel.getByText('Approve delegated edit?', { exact: true }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'dashboard:notice', level: 'warning', message: 'Session is stale. Refresh to verify it.' }
  })));
  assert.equal(await page.getByText('Session is stale. Refresh to verify it.', { exact: true }).count(), 0);
}
