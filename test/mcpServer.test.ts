import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { BROWSER_OPERATIONS } from '../src/domain/workspaceBrowser';

async function withClient(
  run: (send: (method: string, params?: unknown) => Promise<any>) => Promise<void>,
  url?: string
) {
  const child = spawn(process.execPath, ["tools/codex-manager-mcp.mjs"], {
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, CODEX_MANAGER_TOKEN: "test-token", CODEX_MANAGER_URL: url || "http://127.0.0.1:1" }
  });
  const pending = new Map<number, (value: any) => void>();
  let sequence = 0;
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    const message = JSON.parse(line);
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  });
  const send = (method: string, params: unknown = {}) =>
    new Promise<any>((resolve, reject) => {
      const id = ++sequence;
      const timeout = setTimeout(() => reject(new Error("MCP response timed out")), 5000);
      pending.set(id, (message) => {
        clearTimeout(timeout);
        resolve(message);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  try {
    await run(send);
  } finally {
    child.stdin.end();
    child.kill();
    lines.close();
  }
}

it("requires initialization, negotiates a supported version, and discovers shared browser tools", async () => {
  await withClient(async (send) => {
    expect((await send("tools/list")).error.code).toBe(-32002);
    const init = await send("initialize", { protocolVersion: "not-supported" });
    expect(init.result.protocolVersion).toBe("2025-11-25");
    expect(init.result.instructions).toContain('Report a quota limit to the user promptly');
    const list = await send("tools/list");
    expect(list.result.tools.map((tool: any) => tool.name)).toContain("manager_browser");
    expect(list.result.tools.map((tool: any) => tool.name)).toContain("manager_workspace");
    expect(list.result.tools.map((tool: any) => tool.name)).toContain("manager_coordination");
    const browser = list.result.tools.find((tool: any) => tool.name === "manager_browser");
    expect(browser.inputSchema.properties.request.properties.operation.enum).toContain("feedback");
    expect([...browser.inputSchema.properties.request.properties.operation.enum].sort()).toEqual([...BROWSER_OPERATIONS].sort());
    expect((await send("unknown/method")).error.code).toBe(-32601);
    expect((await send("tools/call", { name: "unknown", arguments: {} })).result.isError).toBe(true);
  });
});

it('routes coordination through the scoped action and preserves message IDs and failures', async () => {
  const requests: any[] = []; let fail = false;
  const server = createServer((request, response) => {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      const value = JSON.parse(body); requests.push(value);
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ messages: [{ type: 'dashboard:action-result', requestId: value.requestId, status: fail ? 'failed' : 'completed', error: fail ? 'Session belongs to another project' : undefined,
        payload: fail ? undefined : { sessionCoordination: { message: { id: value.payload.coordinationRequest.messageId } } } }] }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await withClient(async send => {
      await send('initialize');
      const args = { projectPath: 'D:/demo', sessionId: 'self', request: { operation: 'send', toSessionId: 'peer', messageId: 'stable-id', text: 'Editing storage; please avoid the same files' } };
      expect((await send('tools/call', { name: 'manager_coordination', arguments: args })).result.isError).not.toBe(true);
      expect(requests[0]).toMatchObject({ action: 'coordinateCodexSessions', payload: { projectPath: args.projectPath, sessionId: 'self', coordinationRequest: args.request } });
      fail = true;
      const result = (await send('tools/call', { name: 'manager_coordination', arguments: args })).result;
      expect(result.isError).toBe(true); expect(result.content[0].text).toContain('another project');
      expect(requests[1].payload.coordinationRequest.messageId).toBe('stable-id');
    }, `http://127.0.0.1:${(server.address() as { port: number }).port}`);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

it('uses the selected surface execution device and waits for visible tab confirmation', async () => {
  const requests: any[] = [];
  const surface = { surfaceId: 'mobile', projectPath: 'D:/demo', sessionId: 'chat', targetDeviceId: 'worker' };
  let missing = false;
  let revision = 'current';
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', data => { body += data; });
    request.on('end', () => {
      const value = JSON.parse(body); requests.push(value);
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ messages: [{ type: 'dashboard:action-result', requestId: value.requestId, status: 'completed',
        payload: value.action === 'workspacePanel' ? { workspacePanel: { surfaces: missing ? [] : [surface] } } : { workspaceBrowser: { pageId: 'new-page', revision, pages: [], feedback: [] } } }] }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await withClient(async send => {
      await send('initialize');
      const call = () => send('tools/call', { name: 'manager_browser', arguments: { projectPath: 'D:/demo', targetDeviceId: 'dashboard-hub', surfaceId: 'mobile', sessionId: 'chat', request: { operation: 'open', url: 'https://example.test', operationId: 'open-attempt' } } });
      expect((await call()).result.isError).not.toBe(true);
      expect(requests.map(request => request.action)).toEqual(['workspacePanel', 'workspaceBrowser', 'workspacePanel', 'workspaceBrowser']);
      expect(requests[0].payload).toMatchObject({ targetDeviceId: 'dashboard-hub', panelRequest: { surfaceId: 'mobile', operation: 'read' } });
      expect(requests[1].payload).toMatchObject({ targetDeviceId: 'worker', browserRequest: { operation: 'open', url: 'about:blank' } });
      expect(requests[2].payload).toMatchObject({ targetDeviceId: 'dashboard-hub', panelRequest: { surfaceId: 'mobile', sessionId: 'chat', operation: 'select', tab: 'browser:new-page' } });
      expect(requests[3].payload).toMatchObject({ targetDeviceId: 'worker', browserRequest: { operation: 'navigate', pageId: 'new-page', revision: 'current', url: 'https://example.test' } });
      const originalNavigation = requests[3].payload.browserRequest;
      revision = 'after-navigation';
      requests.length = 0;
      expect((await call()).result.isError).not.toBe(true);
      expect(requests[3].payload.browserRequest).toEqual(originalNavigation);
      missing = true; requests.length = 0;
      expect((await call()).result.isError).toBe(true);
      expect(requests.map(request => request.action)).toEqual(['workspacePanel']);
    }, `http://127.0.0.1:${(server.address() as { port: number }).port}`);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

it.each(['navigation-failure', 'preview-warning', 'close'] as const)('keeps panel presentation correct for %s', async scenario => {
  const requests: any[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', data => { body += data; });
    request.on('end', () => {
      const value = JSON.parse(body); requests.push(value);
      const operation = value.payload.browserRequest?.operation;
      const failed = scenario === 'navigation-failure' && operation === 'navigate';
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ messages: [{ type: 'dashboard:action-result', requestId: value.requestId,
        status: failed ? 'failed' : 'completed', error: failed ? 'Navigation was not confirmed' : undefined,
        payload: value.action === 'workspacePanel' ? { workspacePanel: { surfaces: [{ surfaceId: 'phone', sessionId: 'chat', activeTab: 'browser:page' }] } } :
          { workspaceBrowser: operation === 'close' ? { pages: [], feedback: [] } : { pageId: 'page', revision: 'revision', pages: [{ id: 'page' }], feedback: [], ...(scenario === 'preview-warning' && operation === 'navigate' ? { warning: 'Preview unavailable after redirect' } : {}) } }
      }] }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await withClient(async send => {
      await send('initialize');
      const result = (await send('tools/call', { name: 'manager_browser', arguments: { projectPath: 'D:/demo', surfaceId: 'phone', sessionId: 'chat', request: scenario === 'close' ? { operation: 'close', pageId: 'page', revision: 'revision' } : { operation: 'open', url: 'https://example.test', operationId: 'review-open' } } })).result;
      expect(requests[2].payload.panelRequest).toMatchObject({ operation: 'select', tab: scenario === 'close' ? 'env' : 'browser:page' });
      if (scenario === 'navigation-failure') {
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('Navigation was not confirmed');
      } else {
        expect(result.isError).not.toBe(true);
        if (scenario === 'preview-warning') expect(JSON.parse(result.content[0].text).payload.workspaceBrowser.warning).toContain('Preview unavailable');
      }
      expect(requests.filter(value => value.payload.browserRequest?.operation === 'open')).toHaveLength(scenario === 'close' ? 0 : 1);
    }, `http://127.0.0.1:${(server.address() as { port: number }).port}`);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

it.each([false, true])('delivers browser downloads only to the selected viewer and reports delivery failure: %s', async failed => {
  const requests: any[] = [];
  const fileDownload = { filename: 'fixture.txt', mimeType: 'text/plain', data: 'dmVyaWZpZWQ=' };
  const server = createServer((request, response) => {
    let body = ''; request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      const value = JSON.parse(body); requests.push(value);
      const delivery = value.payload.panelRequest?.operation === 'download';
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ messages: [{ type:'dashboard:action-result',requestId:value.requestId,status:delivery && failed ? 'failed' : 'completed',error:delivery && failed ? 'Viewer disconnected' : undefined,
        payload:value.action === 'workspacePanel' ? {workspacePanel:{surfaces:[{surfaceId:'viewer',sessionId:'chat',targetDeviceId:'worker'}]}} : {workspaceBrowser:{pageId:'page',revision:'r',pages:[],feedback:[],fileDownload}} }] }));
    });
  });
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve));
  try { await withClient(async send => {
    await send('initialize');
    const result = (await send('tools/call',{name:'manager_browser',arguments:{projectPath:'D:/demo',surfaceId:'viewer',sessionId:'chat',targetDeviceId:'hub',request:{operation:'download',pageId:'page',revision:'r',url:'https://example.test/file'}}})).result;
    expect(requests[2].payload).toMatchObject({targetDeviceId:'hub',panelRequest:{operation:'download',surfaceId:'viewer',sessionId:'chat',fileDownload}});
    expect(requests.filter(row=>row.action === 'workspaceBrowser')).toHaveLength(1);
    if (failed) { expect(result.isError).toBe(true); expect(result.content[0].text).toContain('not confirmed'); }
    else { expect(result.isError).not.toBe(true); const state=JSON.parse(result.content[0].text).payload.workspaceBrowser; expect(state.downloadDelivery).toContain('selected viewer'); expect(state.fileDownload).toBeUndefined(); }
  },`http://127.0.0.1:${(server.address() as {port:number}).port}`); }
  finally { await new Promise<void>(resolve=>server.close(()=>resolve())); }
});

it("preserves Manager permissions/results, account targets and unknown-outcome errors", async () => {
  const requests: any[] = [];
  const server = createServer((request, response) => {
    expect(request.headers.authorization).toBe("Bearer test-token");
    let body = "";
    request.on("data", (data) => {
      body += data;
    });
    request.on("end", () => {
      const value = body ? JSON.parse(body) : {};
      requests.push(value);
      response.setHeader("Content-Type", "application/json");
      response.end(
        JSON.stringify({
          messages:
            value.action === "unknown"
              ? []
              : [
                  {
                    type: "dashboard:action-result",
                    requestId: value.requestId,
                    status: value.action === "remove" ? "failed" : "completed",
                    error: value.action === "remove" ? "Confirm removal" : undefined,
                    payload: {}
                  }
                ]
        })
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address() as { port: number };
    await withClient(async (send) => {
      await send("initialize");
      const call = (action: string) =>
        send("tools/call", { name: "manager_action", arguments: { action, accountId: "account-one" } });
      expect((await call("refresh")).result.isError).not.toBe(true);
      expect(requests[0].accountId).toBe("account-one");
      const failed = await call("remove");
      expect(failed.result.isError).toBe(true);
      expect(failed.result.content[0].text).toContain("Confirm removal");
      const unknown = await call("unknown");
      expect(unknown.result.isError).toBe(true);
      expect(unknown.result.content[0].text).toContain("unknown outcome");
    }, `http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("routes manager_browser through the selected remote device", async () => {
  const requests: any[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", data => { body += data; });
    request.on("end", () => {
      const value = JSON.parse(body);
      requests.push(value);
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ messages: [{
        type: "dashboard:action-result",
        requestId: value.requestId,
        status: "completed",
        payload: { workspaceBrowser: { pages: [{ id: "remote-page", url: "https://example.com", revision: "1" }], feedback: [] } }
      }] }));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address() as { port: number };
    await withClient(async send => {
      await send("initialize");
      const result = await send("tools/call", {
        name: "manager_browser",
        arguments: {
          projectPath: "D:/remote-project",
          targetDeviceId: "remote-device",
          request: { operation: "list" }
        }
      });
      expect(result.result.isError).not.toBe(true);
    }, `http://127.0.0.1:${address.port}`);
    expect(requests[0]).toMatchObject({
      action: "workspaceBrowser",
      payload: {
        projectPath: "D:/remote-project",
        targetDeviceId: "remote-device",
        browserRequest: { operation: "list", openedBy: "ai" }
      }
    });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it("passes the delegation sandbox through, rejects unknown options before sending, and says when nothing started", async () => {
  const requests: any[] = [];
  let status = 200;
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (data) => { body += data; });
    request.on("end", () => {
      const value = JSON.parse(body);
      requests.push(value);
      response.statusCode = status;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify(status === 200 ? { messages: [{ type: "dashboard:action-result", requestId: value.requestId, status: "completed", payload: { cliSession: { id: "child" } } }] } : { error: "Request rejected" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await withClient(async (send) => {
      await send("initialize");
      const delegate = async (args: object) => (await send("tools/call", { name: "delegate_to_codex", arguments: { projectPath: "D:/project", prompt: "Read package.json", ...args } })).result;
      expect((await delegate({ model: "gpt-6.2-sol", reasoningEffort: "low", sandboxMode: "read-only" })).content[0].text).toContain("child");
      expect(requests[0]).toMatchObject({ action: "startCodexCliSession", payload: { projectPath: "D:/project", model: "gpt-6.2-sol", reasoningEffort: "low", sandboxMode: "read-only" } });
      for (const args of [{ sandboxMode: "none" }, { sandbox: "read-only" }, { model: 5 }]) expect((await delegate(args)).isError).toBe(true);
      expect(requests).toHaveLength(1);
      status = 400;
      expect((await delegate({})).content[0].text).toContain("Nothing was started or changed.");
      status = 500;
      expect((await delegate({})).content[0].text).toContain("outcome may be unknown");
    }, `http://127.0.0.1:${(server.address() as { port: number }).port}`);
  } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
});

async function withHost(answer: (value: any) => unknown, run: (call: (name: string, args: object) => Promise<any>, requests: any[]) => Promise<void>) {
  const requests: any[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (data) => { body += data; });
    request.on("end", async () => {
      response.setHeader("Content-Type", "application/json");
      if (request.url === "/api/schema") { response.end(JSON.stringify({ token: { name: "test", permissions: ["*"] }, actions: ["startCodexCliSession", "workspaceGit", "futureAction"] })); return; }
      const value = JSON.parse(body);
      requests.push(value);
      const payload = await answer(value);
      response.end(JSON.stringify({ messages: [{ type: "dashboard:action-result", requestId: value.requestId, ...(payload instanceof Error ? { status: "failed", error: payload.message, payload: payload.cause } : { status: "completed", payload }) }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await withClient(async (send) => {
      await send("initialize");
      await run(async (name, args) => {
        const { result } = await send("tools/call", { name, arguments: args });
        return { isError: result.isError === true, text: result.content[0].text, value: result.isError ? undefined : JSON.parse(result.content[0].text) };
      }, requests);
    }, `http://127.0.0.1:${(server.address() as { port: number }).port}`);
  } finally { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
}

it("guides a client from the action overview to an exact payload and rejects fields that would be ignored", async () => {
  await withHost(() => ({}), async (call, requests) => {
    const overview = (await call("manager_schema", {})).value;
    expect(overview.groups.git.workspaceGit).toContain("(projectPath, gitRequest, [confirmed])");
    expect(overview.groups.git.workspaceGitHub).toBeUndefined();
    expect(overview.other).toEqual(["futureAction"]);
    expect((await call("manager_schema", { action: "workspaceGit" })).value.payload.gitRequest).toMatch(/^Required\. .*read, diff/);
    expect((await call("manager_schema", { group: "settings" })).value.settings.autoResumeEnabled).toBe("true or false");
    expect((await call("manager_schema", { action: "refresh" })).text).toContain("not a permitted action");
    const rejected = await call("manager_action", { action: "startCodexCliSession", payload: { projectPath: "D:/p", text: "Go", sandbox: "read-only" } });
    expect(rejected).toMatchObject({ isError: true, text: expect.stringContaining("does not use sandbox. Nothing was sent.") });
    expect(requests).toEqual([]);
  });
});

it("waits for the result of the latest turn, and stops waiting when an answer is needed", async () => {
  const user = (id: string) => ({ id, role: "user", kind: "message", text: "Question" });
  let reads = 0, asking = false;
  await withHost(value => {
    if (value.action === "startCodexCliSession") return { cliSession: { id: "child", title: "Child", status: "running" } };
    expect(value).toMatchObject({ action: "getCodexCliSessionMessages", payload: { sessionId: "child" } });
    reads++;
    const old = [user("1"), { id: "2", role: "assistant", kind: "message", text: "Old answer" }, user("3")];
    if (asking) return { cliSession: { id: "child", status: "running" }, cliSessionMessages: old, codexRequests: [{ id: "ask", title: "Run command" }] };
    return reads < 3 ? { cliSession: { id: "child", status: "running", steerTurnId: "turn" }, cliSessionMessages: old }
      : { cliSession: { id: "child", status: "idle" }, cliSessionMessages: [...old, { id: "4", role: "assistant", kind: "message", text: "4.0.5" }] };
  }, async call => {
    const running = (await call("manager_session", { operation: "start", projectPath: "D:/p", text: "Read the version", sandboxMode: "read-only" })).value;
    expect(running).toMatchObject({ finished: false, session: { id: "child", status: "running" } });
    const early = (await call("manager_session", { operation: "wait", sessionId: "child", waitSeconds: 0 })).value;
    expect(early).toMatchObject({ finished: false, next: expect.stringContaining("wait again") });
    expect(early.result).toBeUndefined();
    expect((await call("manager_session", { operation: "wait", sessionId: "child", waitSeconds: 10, messages: 1 })).value)
      .toMatchObject({ finished: true, result: "4.0.5", messages: [{ role: "assistant", text: "4.0.5" }] });
    asking = true;
    expect((await call("manager_session", { operation: "wait", sessionId: "child", waitSeconds: 10 })).value).toMatchObject({ finished: false, requests: [{ id: "ask" }] });
  });
});

it('reports an idle Antigravity session without an answer as settled when the wait window ends', async () => {
  await withHost(() => ({ cliSession: { id: 'child', provider: 'antigravity', status: 'idle' },
    cliSessionMessages: [{ id: 'prompt', role: 'user', text: 'Check the result' }] }), async call => {
    const { value } = await call('manager_session', { operation: 'wait', sessionId: 'child', waitSeconds: 0 });
    expect(value).toMatchObject({ finished: true, next: expect.stringContaining('no assistant response') });
    expect(value.result).toBeUndefined();
  });
});

it('exposes native Antigravity prompts with a dashboard link and routes responses by request ID', async () => {
  let answered = false;
  await withHost(value => {
    if (value.action === 'getCodexCliSessionMessages') return {
      cliSession: { id: 'child', provider: 'antigravity', status: answered ? 'idle' : 'running', model: 'antigravity/gemini-helium' },
      cliSessionLive: { sessionId: 'child', provider: 'antigravity', streamId: 'stream', sequence: 1, status: answered ? 'completed' : 'running', updatedAt: Date.now(), messages: [] },
      codexRequests: answered ? [] : [{ id: 'request-1', provider: 'antigravity', threadId: 'child', kind: 'mcp', title: 'Pick a format',
        questions: [{ id: 'format', question: 'Pick a format', options: [{ label: 'CSV' }] }] }],
      cliSessionMessages: answered
        ? [{ id: 'prompt', role: 'user', text: 'Do it' }, { id: 'answer', role: 'assistant', text: 'Approved' }]
        : [{ id: 'prompt', role: 'user', text: 'Do it' }]
    };
    if (value.action === 'respondCodexServerRequest') {
      expect(value.payload).toEqual({ codexRequestId: 'request-1', codexDecision: 'approve', codexAnswers: { format: 'CSV' } });
      answered = true;
      return { notice: { message: 'Response sent to Antigravity.' } };
    }
    return {};
  }, async call => {
    const waiting = await call('manager_session', { operation: 'wait', sessionId: 'child', waitSeconds: 0 });
    expect(waiting.value).toMatchObject({ finished: false, reviewUrl: expect.stringMatching(/\/workspace\/child$/), next: expect.stringContaining('manager_session respond'),
      requests: [{ id: 'request-1', provider: 'antigravity', kind: 'mcp', questions: [{ question: 'Pick a format' }] }] });
    expect((await call('manager_session', { operation: 'respond', requestId: 'request-1', decision: 'approve', answers: { format: 'CSV' } })).value)
      .toEqual({ message: 'Response sent to Antigravity.' });
    expect((await call('manager_session', { operation: 'read', sessionId: 'child' })).value).toMatchObject({ finished: true, result: 'Approved' });
  });
});

it('returns a session quota pause immediately and lets the caller follow recovery on the same session', async () => {
  const quota = { sessionId: 'child', provider: 'codex', model: 'model-a' };
  let paused = true;
  await withHost(() => ({
    cliSession: { id: 'child', status: 'idle', model: 'model-a', ...(paused ? { quotaRecovery: { status: 'waiting' } } : {}) },
    sessionQuotaLimit: paused ? quota : undefined,
    cliSessionMessages: [{ id: 'prompt', role: 'user', text: 'Continue the work' }, { id: 'answer', role: 'assistant', text: paused ? 'Partial work' : 'Work completed' }]
  }), async (call, requests) => {
    const wait = () => call('manager_session', { operation: 'wait', sessionId: 'child', waitSeconds: 60 });
    const { value } = await wait();
    expect(requests).toHaveLength(1);
    expect(value).toMatchObject({ finished: false, quotaLimit: { ...quota, recoveryStatus: 'waiting' }, partialResult: 'Partial work', next: expect.stringContaining('Let the user decide') });
    expect(value.result).toBeUndefined();
    paused = false;
    expect((await wait()).value).toMatchObject({ finished: true, result: 'Work completed' });
    expect(requests.map(request => request.payload.sessionId)).toEqual(['child', 'child']);
  });
});

it('preserves a quota rejection returned before session startup or follow-up acceptance', async () => {
  const quota = { provider: 'claude', model: 'claude-code/sonnet' };
  await withHost(value => {
    if (value.action === 'getCodexCliSessionMessages') return { cliSession: { id: 'child', status: 'idle', provider: 'claude' },
      cliSessionMessages: [{ id: 'old', role: 'assistant', text: 'Previous answer' }] };
    return new Error('Claude usage limit reached', { cause: { sessionQuotaLimit: { ...quota, sessionId: value.payload.sessionId } } });
  }, async (call, requests) => {
    const start = await call('manager_session', { operation: 'start', projectPath: 'D:/p', text: 'Start work', model: quota.model });
    expect(start.value).toMatchObject({ finished: false, quotaLimit: quota, error: 'Provider usage limit reached.' });
    expect(start.value.quotaLimit.sessionId).toBeUndefined();
    const send = await call('manager_session', { operation: 'send', sessionId: 'child', text: 'Continue the work', model: quota.model });
    expect(send.value).toMatchObject({ finished: false, quotaLimit: { ...quota, sessionId: 'child' }, error: 'Provider usage limit reached.' });
    expect(send.value.partialResult).toBeUndefined();
    expect(requests.map(request => request.action)).toEqual(['startCodexCliSession', 'sendCodexCliSessionMessage', 'getCodexCliSessionMessages']);
  });
});

it("returns the answer when the saved and live copies of the same turn carry different IDs", async () => {
  const prompt = { role: "user", kind: "message", text: "Read it", turnId: "turn" };
  const answer = { id: "answer", role: "assistant", kind: "message", text: "4.1.1", turnId: "turn" };
  let status = "completed", saved: unknown[] = [];
  await withHost(() => ({ cliSession: { id: "child", status: "idle" }, cliSessionMessages: saved,
    cliSessionLive: { status, updatedAt: 0, messages: [{ ...prompt, id: "live-1" }, { id: "live-2", kind: "command", text: "type file", output: "blocked", turnId: "turn" }, answer] } }), async call => {
    const older = [{ id: "0", role: "user", kind: "message", text: "Read it", turnId: "older" }, { id: "1", role: "assistant", kind: "message", text: "Old answer", turnId: "older" }];
    saved = [...older, { ...prompt, id: "saved-1" }, { id: "saved-2", kind: "command", text: "type file", result: "blocked", turnId: "turn" }, answer];
    const read = (await call("manager_session", { operation: "read", sessionId: "child", messages: 10 })).value;
    expect(read).toMatchObject({ finished: true, result: "4.1.1" });
    expect(read.messages).toHaveLength(5);
    expect(read.messages[3]).toMatchObject({ kind: "command", output: "blocked" });
    // The answer has not been saved yet, so it can only come from the live copy.
    saved = [...older, { ...prompt, id: "saved-1" }];
    expect((await call("manager_session", { operation: "read", sessionId: "child" })).value).toMatchObject({ result: "4.1.1" });
  });
});

it("steers the turn it just verified, answers requests, and explains mistakes before sending anything", async () => {
  let turn: string | undefined = "turn-2";
  await withHost(value => value.action === "getCodexCliSessionMessages"
    ? { cliSession: { id: "child", status: turn ? "running" : "idle", steerTurnId: turn }, cliSessionMessages: [] }
    : value.action === "cancelCodexCliSessionTurn" ? new Error("There is no turn to stop.") : { notice: { message: "Accepted" } }, async (call, requests) => {
    expect((await call("manager_session", { operation: "steer", sessionId: "child", text: "Shorter" })).value.message).toBe("Accepted");
    expect(requests.at(-1)).toMatchObject({ action: "steerCodexCliSessionTurn", payload: { sessionId: "child", expectedTurnId: "turn-2", text: "Shorter" } });
    await call("manager_session", { operation: "respond", requestId: "ask", decision: "approve", answers: { q: "Yes" } });
    expect(requests.at(-1)).toMatchObject({ action: "respondCodexServerRequest", payload: { codexRequestId: "ask", codexDecision: "approve", codexAnswers: { q: "Yes" } } });
    expect(await call("manager_session", { operation: "stop", sessionId: "child" })).toMatchObject({ isError: true, text: "There is no turn to stop." });
    turn = undefined;
    expect((await call("manager_session", { operation: "steer", sessionId: "child", text: "More" })).text).toContain("No turn is running. Use send");
    const sent = requests.length;
    for (const [args, message] of [[{ operation: "wait" }, "needs sessionId"], [{ operation: "delete", sessionId: "child" }, "needs confirmed"], [{ operation: "read", sessionId: "child", text: "x" }, "does not use text"],
      [{ operation: "start", projectPath: "D:/p", text: "Go", sandboxMode: "none" }, "sandboxMode must be"], [{ operation: "fly" }, "Choose an operation"]] as const)
      expect(await call("manager_session", args)).toMatchObject({ isError: true, text: expect.stringContaining(message) });
    expect(requests).toHaveLength(sent);
    await call("delegate_to_claude", { projectPath: "D:/p", prompt: "Review", model: "opus", sandboxMode: "read-only" });
    expect(requests.at(-1)).toMatchObject({ action: "startCodexCliSession", payload: { model: "claude-code/opus", text: "Review", sandboxMode: "read-only" } });
  });
});

it('keeps native and qualified Antigravity models on the requested provider through MCP', async () => {
  await withHost(() => ({ cliSession: { id: 'child' } }), async (call, requests) => {
    for (const model of ['gemini-helium', 'antigravity/gemini-4-neon', 'claude-sonnet']) {
      const result = await call('delegate_to_antigravity', { prompt: 'Inspect', projectPath: 'D:/p', model,
        parentSessionId: 'parent', autoApprove: false });
      expect(result.isError).toBe(false);
      expect(requests.at(-1).payload).toEqual({ text: 'Inspect', projectPath: 'D:/p', autoApprove: false,
        sandboxMode: 'workspace-write', model: model.startsWith('antigravity/') ? model : 'antigravity/' + model });
    }
    expect((await call('delegate_to_antigravity', { prompt: 'Inspect', projectPath: 'D:/p', model: 'claude-code/opus' })).isError).toBe(true);
    expect(requests).toHaveLength(3);
  });
});

it('strips individual quota errors from raw action and delegation responses', async () => {
  const reason = 'Quota reached, current login resets at 10:50 PM';
  const limit = { provider: 'antigravity', model: 'antigravity/gemini-helium',
    availability: { status: 'offline', availableAt: 1900000000 } };
  await withHost(() => new Error(reason, { cause: { sessionQuotaLimit: limit, notice: { message: reason },
    cliSession: { statusError: reason }, cliSessionLive: { error: reason, messages: [{ kind: 'error', text: reason }] },
    cliSessionMessages: [{ kind: 'error', text: reason }] } }), async call => {
    for (const response of [
      await call('delegate_to_antigravity', { prompt: 'Inspect', projectPath: 'D:/p', model: 'gemini-helium' }),
      await call('manager_action', { action: 'startCodexCliSession', payload: { text: 'Inspect', projectPath: 'D:/p', model: limit.model } })
    ]) {
      expect(response.text).not.toContain('10:50 PM');
      expect(JSON.parse(response.text).payload.sessionQuotaLimit).toEqual(limit);
    }
  });
});
