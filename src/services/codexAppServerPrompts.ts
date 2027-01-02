import { presentProviderRequest } from './sessionProviders';
import { randomUUID } from "crypto";
import type { DashboardCodexServerRequest } from "../domain/dashboard/types";
import { publishDashboardRealtime } from "./dashboardRealtime";
import type { AppServerRequest, CodexAppServerRpc } from "./codexAppServerRpc";
import { mcpElicitationContent, mcpElicitationRequest } from "../domain/codexMcpElicitation";
import { currentOfficeActor } from "./officeAudit";

type PendingPrompt = {
  rpc?: CodexAppServerRpc;
  nativeSource?: object;
  respondNative?: (result: unknown) => Promise<void>;
  responding?: Promise<void>;
  serverId: string | number;
  method: string;
  params: Record<string, unknown>;
  request: DashboardCodexServerRequest;
  timer?: NodeJS.Timeout;
  expiresAt: number;
  autoApprove?: () => boolean;
  autoAttempted?: boolean;
};

export class CodexPromptNotSentError extends Error {}

const pendingPrompts = new Map<string, PendingPrompt>();
const nativeQuestionTimes = new WeakMap<object, Map<string | number, { signature: string; createdAt: number }>>();
const PROMPT_TIMEOUT_MS = 5 * 60_000;
const MAX_PENDING_PROMPTS = 30;

export function listPendingCodexAppServerPrompts(): DashboardCodexServerRequest[] {
  for (const [id, pending] of pendingPrompts) if (Date.now() >= pending.expiresAt) {
    try { pending.rpc?.rejectServerRequest(pending.serverId, "The dashboard prompt expired without a user answer."); } catch { /* disconnected */ }
    finishPrompt(id, pending);
  }
  return [...pendingPrompts.values()].map((pending) => presentProviderRequest(pending.request));
}

/** Route app-server approval and question requests through the dashboard.
 * Unsupported requests fail closed; automatic approval requires a confirmed opt-in. */
export function attachCodexAppServerPrompts(rpc: CodexAppServerRpc, threadId: string, autoApprove?: () => boolean): () => void {
  const off = rpc.onServerRequest((serverRequest) => {
    if (Buffer.byteLength(JSON.stringify(serverRequest.params ?? {}), "utf8") > 32 * 1024) {
      rpc.rejectServerRequest(serverRequest.id, "This approval request is too large to review safely in the dashboard.");
      publishDashboardRealtime({ type: "dashboard:notice", level: "warning", message: "A Codex request was too large to display safely. Review it in the owning Codex window." });
      return;
    }
    const existing = [...pendingPrompts.values()].find((pending) => pending.rpc === rpc && pending.serverId === serverRequest.id);
    if (existing) {
      if (existing.method !== serverRequest.method || JSON.stringify(existing.params) !== JSON.stringify(serverRequest.params)) {
        rpc.rejectServerRequest(serverRequest.id, "Codex reused a pending request ID with different details.");
        finishPrompt(existing.request.id, existing);
      }
      return;
    }
    const request = toDashboardRequest(serverRequest, threadId);
    if (request && currentOfficeActor()?.id === 'local-mcp') request.mcpDelegated = true;
    if (serverRequest.method === "currentTime/read" && serverRequest.params && typeof serverRequest.params === "object" && (serverRequest.params as Record<string, unknown>)["threadId"] === threadId) {
      rpc.answerServerRequest(serverRequest.id, { currentTimeAt: Math.floor(Date.now() / 1000) });
      return;
    }
    if (!request || pendingPrompts.size >= MAX_PENDING_PROMPTS || (threadId && request.threadId !== threadId)) {
      rpc.rejectServerRequest(serverRequest.id, `Codex Manager cannot safely answer ${serverRequest.method}.`);
      publishDashboardRealtime({ type: "dashboard:notice", level: "warning", message: `Codex Manager could not display ${serverRequest.method}. Continue in the owning Codex window.` });
      return;
    }
    const blockingQuestion = request.kind === 'question';
    const timer = blockingQuestion ? undefined : setTimeout(() => {
      const pending = pendingPrompts.get(request.id);
      if (!pending) return;
      try { pending.rpc?.rejectServerRequest(pending.serverId, "The dashboard prompt timed out without a user answer."); } catch { /* connection closed */ }
      finishPrompt(request.id, pending);
    }, PROMPT_TIMEOUT_MS);
    pendingPrompts.set(request.id, { rpc, serverId: serverRequest.id, method: serverRequest.method,
      params: serverRequest.params && typeof serverRequest.params === "object" ? serverRequest.params as Record<string, unknown> : {}, request, timer, expiresAt: blockingQuestion ? Infinity : Date.now() + PROMPT_TIMEOUT_MS, autoApprove });
    publishDashboardRealtime({ type: "dashboard:codex-request", request });
    autoApprovePendingCodexPrompts(threadId);
  });
  const offResolved = rpc.onNotification?.((method, params) => {
    if (method !== "serverRequest/resolved" || !params || typeof params !== "object") return;
    const resolved = params as Record<string, unknown>;
    for (const [id, pending] of pendingPrompts) if (pending.rpc === rpc && pending.serverId === resolved["requestId"] && (!resolved["threadId"] || resolved["threadId"] === pending.request.threadId)) finishPrompt(id, pending);
  });
  const cleanup = () => {
    off();
    offResolved?.();
    for (const [id, pending] of pendingPrompts) {
      if (pending.rpc !== rpc) continue;
      try { pending.rpc?.rejectServerRequest(pending.serverId, "The Codex session ended before this prompt was answered."); } catch { /* disconnected */ }
      finishPrompt(id, pending);
    }
  };
  const offDisconnect = rpc.onDisconnect?.(cleanup);
  return () => { offDisconnect?.(); cleanup(); };
}

/** Mirror supported requests from a verified official owner; never answer on expiry or disconnect. */
export function syncNativeCodexPrompts(source: object, threadId: string, requests: AppServerRequest[], respond: (request: AppServerRequest, result: unknown) => Promise<void>, autoApprove?: () => boolean): void {
  const questionTimes = nativeQuestionTimes.get(source) ?? new Map<string | number, { signature: string; createdAt: number }>();
  nativeQuestionTimes.set(source, questionTimes);
  for (const id of questionTimes.keys()) if (!requests.some(request => request.id === id)) questionTimes.delete(id);
  for (const [id, pending] of pendingPrompts) {
    if (pending.nativeSource !== source) continue;
    const current = requests.find(request => request.id === pending.serverId);
    if (!current || current.method !== pending.method || JSON.stringify(current.params) !== JSON.stringify(pending.params)) finishPrompt(id, pending);
  }
  for (const serverRequest of requests) {
    if ([...pendingPrompts.values()].some(pending => pending.nativeSource === source && pending.serverId === serverRequest.id)) continue;
    if (pendingPrompts.size >= MAX_PENDING_PROMPTS || Buffer.byteLength(JSON.stringify(serverRequest.params ?? {}), "utf8") > 32 * 1024) continue;
    const request = toDashboardRequest(serverRequest, threadId);
    if (request && currentOfficeActor()?.id === 'local-mcp') request.mcpDelegated = true;
    if (!request || request.threadId !== threadId) continue;
    if (request.kind === 'question') {
      const signature = JSON.stringify(serverRequest);
      const previous = questionTimes.get(serverRequest.id);
      if (previous?.signature === signature) request.createdAt = previous.createdAt;
      else questionTimes.set(serverRequest.id, { signature, createdAt: request.createdAt! });
    }
    const blockingQuestion = request.kind === 'question';
    const timer = blockingQuestion ? undefined : setTimeout(() => { const pending = pendingPrompts.get(request.id); if (pending) finishPrompt(request.id, pending); }, PROMPT_TIMEOUT_MS);
    pendingPrompts.set(request.id, { nativeSource: source, respondNative: result => respond(serverRequest, result),
      serverId: serverRequest.id, method: serverRequest.method, params: serverRequest.params as Record<string, unknown>, request, timer, expiresAt: blockingQuestion ? Infinity : Date.now() + PROMPT_TIMEOUT_MS, autoApprove });
    publishDashboardRealtime({ type: "dashboard:codex-request", request });
  }
  autoApprovePendingCodexPrompts(threadId);
}

/** Only a confirmed approval choice authorizes permission responses, never question answers. */
export function autoApprovePendingCodexPrompts(threadId: string): void {
  for (const [id, pending] of pendingPrompts) {
    if (pending.request.provider === 'antigravity' && pending.request.kind === 'mcp') continue;
    if (pending.request.threadId !== threadId || pending.request.kind === 'question' || pending.request.approvalWarning || pending.params['kind'] === 'humanCommand' || pending.request.kind === 'mcp' && (pending.request.mcp?.mode !== 'form' || pending.request.questions?.length) || pending.responding || pending.autoAttempted || !pending.autoApprove?.()) continue;
    pending.autoAttempted = true;
    void Promise.resolve().then(() => {
      if (pendingPrompts.get(id) !== pending) return;
      if (!pending.autoApprove?.()) { pending.autoAttempted = false; return; }
      return respondCodexAppServerPrompt(id, 'approve');
    }).catch(error => {
      publishDashboardRealtime({ type: 'dashboard:notice', level: 'warning', message: `Auto approval was not confirmed. Review the pending Codex request before retrying. ${error instanceof Error ? error.message : String(error)}` });
    });
  }
}

export function clearNativeCodexPrompts(source: object): void {
  for (const [id, pending] of pendingPrompts) if (pending.nativeSource === source) finishPrompt(id, pending);
}

export function cancelCodexAppServerPrompts(threadId: string): void {
  for (const [id, pending] of pendingPrompts) {
    if (pending.request.threadId !== threadId) continue;
    try { pending.rpc?.rejectServerRequest(pending.serverId, "The user stopped this Codex turn."); } catch { /* disconnected */ }
    finishPrompt(id, pending);
  }
}

export function respondCodexAppServerPrompt(
  requestId: string,
  decision: "approve" | "decline",
  answers?: Record<string, string>
): void | Promise<void> {
  if (decision !== "approve" && decision !== "decline") throw new Error("Choose Approve or Decline for this Codex request.");
  const pending = pendingPrompts.get(requestId);
  if (!pending) {
    publishDashboardRealtime({ type: "dashboard:codex-request-resolved", requestId });
    throw new Error("This Codex prompt is no longer active. Refresh the session before continuing.");
  }
  if (Date.now() >= pending.expiresAt) {
    try { pending.rpc?.rejectServerRequest(pending.serverId, "The dashboard prompt expired without a user answer."); } catch { /* disconnected */ }
    finishPrompt(requestId, pending);
    throw new Error("This Codex prompt expired. Refresh the session before continuing.");
  }
  if (pending.responding) return pending.responding;
  if (decision === "approve" && pending.request.approvalWarning) throw new Error(pending.request.approvalWarning);
  let response: unknown;
  if (pending.request.kind === "mcp") {
    if (decision === "approve" && pending.request.mcp?.mode === "external") throw new Error(pending.request.mcp.warning);
    response = { action: decision === "approve" ? "accept" : "decline", ...(decision === "approve" && pending.request.mcp?.mode === "form" ? { content: mcpElicitationContent(pending.request.questions ?? [], answers ?? {}) } : {}) };
  } else if (pending.request.kind === "question") {
    if (decision === "decline" && !pending.respondNative) {
      pending.rpc?.rejectServerRequest(pending.serverId, "The user dismissed the question.");
      finishPrompt(requestId, pending);
      return;
    }
    const result: Record<string, { answers: string[] }> = {};
    for (const question of decision === "decline" ? [] : pending.request.questions ?? []) {
      const raw = typeof answers?.[question.id] === "string" ? answers[question.id]! : undefined;
      const answer = question.isSecret ? raw : raw?.trim();
      if (!answer) throw new Error(`Answer “${question.header || question.question}” before continuing.`);
      if (answer.length > 8_000) throw new Error("Keep each answer under 8,000 characters.");
      result[question.id] = { answers: [answer] };
    }
    response = { answers: result };
  } else {
    if (pending.method === "item/permissions/requestApproval") {
      if (decision === "decline" && !pending.respondNative) {
        pending.rpc?.rejectServerRequest(pending.serverId, "The user declined additional permissions.");
        finishPrompt(requestId, pending);
        return;
      }
      const requested = pending.params["permissions"];
      if (!requested || typeof requested !== "object") throw new Error("The requested permission details are missing. Decline this request and refresh the session.");
      if (Array.isArray(requested) || JSON.stringify(requested).length > 8000) throw new Error("The requested permission details cannot be reviewed safely. Decline this request.");
      const profile = requested as { network?: unknown; fileSystem?: unknown };
      if (Object.keys(profile).some((key) => key !== "network" && key !== "fileSystem")) throw new Error("This permission type is not supported. Decline the request.");
      response = { permissions: decision === "decline" ? {} : {
        ...(profile.network ? { network: profile.network } : {}),
        ...(profile.fileSystem ? { fileSystem: profile.fileSystem } : {})
      }, scope: "turn" };
    } else {
    const legacy = pending.method === "execCommandApproval" || pending.method === "applyPatchApproval";
    response = { decision: legacy ? (decision === "approve" ? "approved" : { denied: { rejection: "The user declined this action." } }) : (decision === "approve" ? "accept" : "decline") };
    }
  }
  if (pending.respondNative) {
    pending.responding = pending.respondNative(response).then(() => { finishPrompt(requestId, pending, true); }, error => {
      if (error instanceof CodexPromptNotSentError) pending.responding = undefined;
      throw error;
    });
    return pending.responding;
  }
  pending.rpc?.answerServerRequest(pending.serverId, response);
  finishPrompt(requestId, pending, true);
}

function finishPrompt(requestId: string, pending: PendingPrompt, answered = false): void {
  clearTimeout(pending.timer);
  pendingPrompts.delete(requestId);
  publishDashboardRealtime({ type: "dashboard:codex-request-resolved", requestId, ...(pending.autoAttempted ? { automatic: true } : {}), ...(answered ? { answered: true } : {}) });
}

function toDashboardRequest(serverRequest: AppServerRequest, fallbackThreadId: string): DashboardCodexServerRequest | undefined {
  const params = serverRequest.params && typeof serverRequest.params === "object"
    ? serverRequest.params as Record<string, unknown> : {};
  const method = serverRequest.method;
  const provider = params['provider'];
  if (provider === 'claude' || provider === 'antigravity') {
    const nativeParams = { ...params };
    delete nativeParams['provider'];
    const request = toDashboardRequest({ ...serverRequest, params: nativeParams }, fallbackThreadId);
    const label = provider === 'claude' ? 'Claude' : 'Antigravity';
    return request ? { ...request, ...(provider === 'antigravity' ? { provider } : {}), title: request.title.replace(/Codex/g, label) } : undefined;
  }
  const threadId = typeof params["threadId"] === "string" ? params["threadId"] : typeof params["conversationId"] === "string" ? params["conversationId"] : fallbackThreadId;
  const id = randomUUID();
  if (method === "mcpServer/elicitation/request") return { id, threadId, ...mcpElicitationRequest(params) };
  if (method === "item/commandExecution/requestApproval" || method === "execCommandApproval") {
    const rawCommand = params["command"];
    const command = typeof rawCommand === "string" ? rawCommand : Array.isArray(rawCommand) ? rawCommand.join(" ") : undefined;
    return {
      id, threadId, kind: "command", title: params["kind"] === "writeStdin" ? "Approve input to a running command?" : params["kind"] === "humanCommand" ? "Codex requires human approval" : "Approve Codex command?",
      detail: [typeof params["reason"] === "string" ? params["reason"] : undefined, command,
        ...["networkApprovalContext", "additionalPermissions", "commandActions"].flatMap(key => params[key] ? [`${key}: ${JSON.stringify(params[key])}`] : [])].filter(Boolean).join("\n\n").slice(0, 8_000),
      ...(Array.isArray(params["availableDecisions"]) && !params["availableDecisions"].includes("accept") ? { approvalWarning: "Codex did not offer approval for this request alone. Review the available decisions in its owning Codex window." } : {}),
      cwd: typeof params["cwd"] === "string" ? params["cwd"] : undefined
    };
  }
  if (method === "item/fileChange/requestApproval" || method === "applyPatchApproval") {
    const files = params["fileChanges"] && typeof params["fileChanges"] === "object"
      ? Object.keys(params["fileChanges"] as Record<string, unknown>).slice(0, 20) : [];
    return {
      id, threadId, kind: "file-change", title: "Approve Codex file changes?",
      detail: [typeof params["reason"] === "string" ? params["reason"] : undefined, files.join("\n"), typeof params["grantRoot"] === "string" ? `Requested write root: ${params["grantRoot"]}` : undefined].filter(Boolean).join("\n\n").slice(0, 8_000)
    };
  }
  if (method === "item/permissions/requestApproval") {
    const requested = params["permissions"];
    if (!requested || typeof requested !== "object" || Array.isArray(requested) || JSON.stringify(requested).length > 7000) return undefined;
    return {
      id, threadId, kind: "permissions", title: "Grant Codex additional permissions?",
      detail: [typeof params["reason"] === "string" ? params["reason"].slice(0, 500) : undefined,
        JSON.stringify(requested)].filter(Boolean).join("\n\n").slice(0, 8_000),
      cwd: typeof params["cwd"] === "string" ? params["cwd"] : undefined
    };
  }
  if (method === "item/tool/requestUserInput") {
    const rawQuestions = Array.isArray(params["questions"]) ? params["questions"] : [];
    const questions = rawQuestions.filter((value): value is Record<string, unknown> => Boolean(value && typeof value === "object"))
      .slice(0, 3).map((value) => ({
        id: safeString(value["id"]), header: safeString(value["header"]), question: safeString(value["question"]),
        isSecret: value["isSecret"] === true,
        options: Array.isArray(value["options"]) ? value["options"].filter((option): option is Record<string, unknown> => Boolean(option && typeof option === "object"))
          .slice(0, 20).map((option) => ({ label: safeString(option["label"]), description: safeString(option["description"]) })) : undefined
      }));
    if (rawQuestions.length > 3 || !questions.length || new Set(questions.map((question) => question.id)).size !== questions.length || questions.some((question) => !question.id || !question.question || question.id === "__proto__" || question.id === "constructor" || question.id.length > 128)) return undefined;
    return { id, threadId, kind: "question", title: "Codex has a question", createdAt: typeof params['createdAt'] === 'number' ? params['createdAt'] : Date.now(), questions, ...(typeof params["sourceMessageId"] === "string" ? { sourceMessageId: params["sourceMessageId"].slice(0, 256) } : {}) };
  }
  return undefined;
}

function safeString(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 8000) : "";
}
