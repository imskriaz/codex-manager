import type { IncomingMessage, ServerResponse } from "node:http";
import { once } from "node:events";
import { randomUUID, createHash } from "node:crypto";
import type * as vscode from "vscode";
import { fetch as upstreamFetch } from "undici";
import type { AccountsRepository } from "../storage";
import { needsTokenRefresh } from "../auth/oauth";
import { CODEX_API_BASE, CODEX_MANAGER_CLIENT_NAME } from "../infrastructure/config/apiEndpoints";
import { getCodexProxyDispatcher } from "../infrastructure/config/proxyEnvironment";
import { readDashboardApiToken, hasApiPermission } from "./dashboardApiToken";
import { apiTokenProjects } from "../domain/dashboard/apiActions";
import {officeReasoning} from '../domain/officeModels';
import { startApiProxyLog, saveOfficeProxyLog, recordApiProxyKeyUsage } from "./aiProxyHistory";
import { recordOfficeAudit } from "./officeAudit";
import { readClaudeAdaptiveEffort, readClaudeProxyMapping } from './aiProxyModelMapping';
import { readOfficeProxySettings, officeProxyModels, claimOfficeProxyGeneration, type OfficeProxyAccess } from './officeProxy';
import { OfficeEntitlementError } from './officeUsers';
import { OfficeQuotaError, recordOfficeTokens, type OfficeTokenClaim } from './officeQuota';
import { CLAUDE_PROXY_MODELS, claudeProxyModelName, type ClaudeProxyMapping } from '../domain/dashboard/apiProxy';
import type { ApiProxyRequestLog } from "../domain/dashboard/apiProxy";
import { maybeAutoSwitchForActiveQuota, refreshSingleQuota } from "../application/accounts/quota";
import { createSharedInspection, waitWithin } from "../utils/concurrency";
import {
  AiProxyError,
  AiStream,
  completedAiResponse,
  normalizeAiRequest,
  object,
  type AiProtocol
} from "./aiProxyProtocol";

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
// shortcut: advertise the supported Codex wire version; raise this when adopting newer wire features.
const CODEX_WIRE_VERSION = "0.160.0";
type Json = Record<string, unknown>;
type Model = { id: string; name: string; claudeId?: string; reasoningEfforts?:string[]; defaultReasoningEffort?:string };
export const isAiProxyPath = (path: string): boolean => path === "/v1" || path.startsWith("/v1/");

const contextLimitCode = 'context_length_exceeded';

function isContextLimit(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const { code, message } = value as Json;
  return code === contextLimitCode || (typeof message === 'string' &&
    /^(?:your input exceeds the context window|prompt is too long\b|this model's maximum context length is\b)/i.test(message));
}

function contextLimitError(protocol: AiProtocol): AiProxyError {
  const message = protocol === 'claude'
    ? 'Prompt is too long for the mapped model. Use /rewind to return to an earlier message and then /compact, or start a new session with a short handoff.'
    : 'The input exceeds the context window of the selected model. Shorten or compact the input before retrying.';
  return new AiProxyError(400, message, contextLimitCode);
}

async function readBackendError(body: ReadableStream<Uint8Array> | null, signal: AbortSignal): Promise<unknown> {
  if (!body) return undefined;
  const reader = body.getReader(), decoder = new TextDecoder();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(2_000)]);
  let text = '', bytes = 0;
  try {
    while (true) {
      const part = await waitWithin(reader.read(), 2_000, 'Backend error details timed out.', deadline);
      if (part.done) return (JSON.parse(text + decoder.decode()) as Json | null)?.['error'];
      bytes += part.value.byteLength;
      if (bytes > 16 * 1024) return undefined;
      text += decoder.decode(part.value, { stream: true });
    }
  } catch {
    signal.throwIfAborted();
    return undefined;
  } finally {
    void reader.cancel().catch(() => undefined);
  }
}

function countClaudeValue(value: unknown): number {
  let total = 0;
  const pending: unknown[] = [value];
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === "string") total += item.length;
    else if (typeof item === "number" || typeof item === "boolean") total += String(item).length;
    else if (Array.isArray(item)) for (const child of item as unknown[]) pending.push(child);
    else if (item && typeof item === "object")
      for (const [key, child] of Object.entries(item)) {
        total += key.length;
        pending.push(child);
      }
  }
  return total;
}

/** Anthropic's count endpoint is local because the saved-account backend has no equivalent route. */
function estimateClaudeInputTokens(request: Json): number {
  const chars = countClaudeValue(request["system"]) + countClaudeValue(request["tools"]);
  const messages = request["messages"];
  return Math.max(1, Math.ceil((chars + countClaudeValue(messages)) / 4));
}

function claudeRole(value: string): "opus" | "sonnet" | "haiku" | "fable" | undefined {
  const match = value.toLowerCase().match(/(?:^|[^a-z])(opus|sonnet|haiku|fable)(?:[^a-z]|$)/);
  return match?.[1] as "opus" | "sonnet" | "haiku" | "fable" | undefined;
}

function withClaudeModelIds(models: Model[], saved?: ClaudeProxyMapping): Model[] {
  if (!models.length) return [];
  return (Object.keys(CLAUDE_PROXY_MODELS) as Array<keyof ClaudeProxyMapping>).flatMap(role => {
    const target = saved ? models.find(model => model.id === saved[role]) :
      models.find(model => claudeRole(`${model.id} ${model.name}`) === role) ?? models[0];
    return target ? [{ ...target, claudeId: CLAUDE_PROXY_MODELS[role] }] : [];
  });
}

/** Parse complete SSE records across arbitrary UTF-8/chunk boundaries. */
export async function* aiEvents(body: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<Json> {
  const reader = body.getReader(),
    decoder = new TextDecoder();
  let pending = "",
    bytes = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const next = await waitWithin(reader.read(), 90_000, "The AI backend stopped responding.", signal);
      if (!next.done) {
        bytes += next.value.byteLength;
        if (bytes > MAX_OUTPUT_BYTES)
          throw new AiProxyError(502, "The AI response exceeded the size limit.", "api_error");
      }
      pending += next.done ? decoder.decode() : decoder.decode(next.value, { stream: true });
      pending = pending.replace(/\r\n/g, "\n");
      let end: number;
      while ((end = pending.indexOf("\n\n")) >= 0) {
        const record = pending.slice(0, end);
        pending = pending.slice(end + 2);
        if (record.length > 1024 * 1024)
          throw new AiProxyError(502, "The AI backend returned an oversized stream record.", "api_error");
        const data = record
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).replace(/^ /, ""))
          .join("\n");
        if (data && data !== "[DONE]") {
          let event: unknown;
          try {
            event = JSON.parse(data);
          } catch {
            throw new AiProxyError(502, "The AI backend returned an invalid stream.", "api_error");
          }
          yield object(event, "backend event");
        }
      }
      if (pending.length > 1024 * 1024)
        throw new AiProxyError(502, "The AI backend returned an oversized stream record.", "api_error");
      if (next.done) {
        if (pending.trim() && !pending.trim().startsWith(":"))
          throw new AiProxyError(502, "The AI stream ended with a partial record.", "api_error");
        break;
      }
    }
  } finally {
    // A backend's cancellation callback must not hold the client response or capacity open.
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function readBody(request: IncomingMessage, signal: AbortSignal): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] ?? ""))
    throw new AiProxyError(415, "Use Content-Type: application/json.");
  if (request.headers["content-encoding"] && request.headers["content-encoding"] !== "identity")
    throw new AiProxyError(415, "Compressed request bodies are not supported.");
  if (Number(request.headers["content-length"]) > MAX_BYTES)
    throw new AiProxyError(413, "The AI request exceeds 8 MiB.");
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    const cleanup = () => {
      request.off("data", data);
      request.off("end", end);
      request.off("error", fail);
      signal.removeEventListener("abort", abort);
    };
    const fail = (error: unknown) => {
      cleanup();
      request.pause();
      reject(error instanceof Error ? error : new Error("The request body could not be read."));
    };
    const data = (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        fail(new AiProxyError(413, "The AI request exceeds 8 MiB."));
        return;
      }
      chunks.push(chunk);
    };
    const end = () => {
      cleanup();
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new AiProxyError(400, "The request body is not valid JSON."));
      }
    };
    const abort = () => fail(signal.reason);
    if (signal.aborted) {
      abort();
      return;
    }
    request.on("data", data);
    request.once("end", end);
    request.once("error", fail);
    signal.addEventListener("abort", abort, { once: true });
  });
}

export class AiProxy {
  private readonly running = new Set<AbortController>();
  private stopped = false;
  private models?: { key: string; at: number; data: Model[]; accountId?: string; accountEmail?: string };
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly repo: AccountsRepository,
    private readonly enabled: () => boolean,
    private readonly canUseAccount: (id: string) => boolean = () => true,
    private readonly refresh: () => void = () => undefined,
    private readonly internalTokenAllowed: (id: string) => boolean = () => false,
    private readonly internalToken: (candidate: string | undefined) => import('./dashboardApiToken').DashboardApiToken | undefined = () => undefined,
    private readonly userToken: (candidate: string | undefined) => Promise<OfficeProxyAccess | undefined> = () => Promise.resolve(undefined)
  ) {}
  stop(): void {
    this.stopped = true;
    for (const controller of this.running)
      controller.abort(new AiProxyError(503, "The host is restarting. Retry after reconnecting.", "host_restarting"));
    this.models = undefined;
  }

  async handle(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    const protocol: AiProtocol =
      url.pathname === "/v1/messages" || url.pathname === "/v1/messages/count_tokens"
        ? "claude"
        : url.pathname === "/v1/responses"
          ? "responses"
          : url.pathname.startsWith("/v1/models") &&
              (request.headers["anthropic-version"] || request.headers["x-api-key"])
            ? "claude"
            : "chat";
    const controller = new AbortController(),
      signal = controller.signal;
    const requestId = randomUUID();
    const log = startApiProxyLog(request.method ?? "", url.pathname, requestId);
    response.setHeader("x-request-id", requestId);
    response.setHeader("request-id", requestId);
    response.setHeader("Cache-Control", "no-store");
    let timer: ReturnType<typeof setTimeout> | undefined;
    let acceptedGeneration = false;
    let officeRequest = false;
    let userAccess: OfficeProxyAccess | undefined;
    let tokenClaim: OfficeTokenClaim | undefined;
    let officeSubmitted = false;
    const disconnect = () => {
      if (!response.writableEnded) controller.abort(new Error("The API client disconnected."));
    };
    request.once("aborted", disconnect);
    response.once("close", disconnect);
    try {
      if (this.stopped) throw new AiProxyError(503, "The host is restarting. Retry after reconnecting.", "host_restarting");
      const auth = request.headers.authorization;
      const bearer = auth?.match(/^Bearer (cm_[a-f0-9]{64})$/i)?.[1];
      const apiKey = typeof request.headers["x-api-key"] === "string" ? request.headers["x-api-key"] : undefined;
      if ((auth && !bearer) || (bearer && apiKey && bearer !== apiKey))
        throw new AiProxyError(401, "Supply one valid Manager API key.", "authentication_error");
      const candidate = bearer ?? apiKey;
      userAccess = await waitWithin(this.userToken(candidate), 5000, 'Workspace key verification timed out.', signal);
      const token = await waitWithin(
        Promise.resolve(userAccess ? { ...userAccess.key, permissions: ['aiProxy'] } : this.internalToken(candidate) ?? readDashboardApiToken(this.context, candidate)),
        5000,
        "API key verification timed out.",
        signal
      );
      signal.throwIfAborted();
      if (!token) throw new AiProxyError(401, "Invalid or revoked Manager API key.", "authentication_error");
      if (!this.enabled() && !this.internalTokenAllowed(token.id)) throw new AiProxyError(401, "Dashboard API access is disabled.", "authentication_error");
      log.apiKeyId = token.id;
      officeRequest = !!userAccess || this.internalTokenAllowed(token.id);
      log.apiKeyName = token.name;
      log.actor = { id: token.id, name: token.name, ...(token.name.startsWith("Team: ") ? { email: token.name.slice(6) } : {}) };
      if (userAccess) log.actor = { id: userAccess.user.id, name: userAccess.user.displayName || userAccess.user.username };
      if (officeRequest) saveOfficeProxyLog(log);
      response.once("finish", () => recordOfficeAudit(`proxy ${log.method} ${log.path}`, response.statusCode < 400 ? "completed" : "failed", log.actor));
      if (apiTokenProjects(token).length || !hasApiPermission(token, "aiProxy"))
        throw new AiProxyError(
          403,
          "This key needs host-wide aiProxy permission or all operations.",
          "permission_error"
        );
      if (this.stopped) throw new AiProxyError(503, "The host is restarting. Retry after reconnecting.", "host_restarting");
      if (this.running.size >= 8) {
        response.setHeader("Retry-After", "1");
        throw new AiProxyError(429, "The AI proxy is busy. Retry shortly.", "rate_limit_error");
      }
      this.running.add(controller);
      timer = setTimeout(
        () => controller.abort(new AiProxyError(504, "The AI request timed out.", "request_timeout")),
        180_000
      );
      const path = url.pathname;
      if (path === "/v1/models" || path.startsWith("/v1/models/")) {
        if (request.method !== "GET") {
          response.setHeader("Allow", "GET");
          throw new AiProxyError(405, "Use GET for model discovery.");
        }
        const saved = !userAccess && protocol === 'claude' ? readClaudeProxyMapping(this.context) : undefined;
        const catalogue = saved ? [...new Set(Object.values(saved))].map(id => ({ id, name: id })) : await this.listModels(signal, log);
        const models: Model[] = userAccess ? officeProxyModels(userAccess.user, catalogue.map(model => model.id), protocol === 'claude').map(model => ({ id: model.id, name: model.profile ?? model.model })) : protocol === 'claude' ? withClaudeModelIds(catalogue, saved) : catalogue;
        const publicModelId = (model: Model): string =>
          protocol === "claude" ? (model.claudeId ?? model.id) : model.id;
        const format = (model: Model): Json => {
          if (protocol !== "claude") return { id: model.id, object: "model", created: 0, owned_by: "openai", ...(model.reasoningEfforts?.length ? {supported_reasoning_efforts:model.reasoningEfforts,default_reasoning_effort:model.defaultReasoningEffort} : {}) };
          const publicId = model.claudeId ?? model.id;
          const role = claudeRole(publicId);
          return {
            id: publicId,
            type: "model",
            display_name: role ? claudeProxyModelName(role, model) : model.name,
            description: model.claudeId ? `Codex Manager backend model: ${model.id}` : model.name,
            created_at: "1970-01-01T00:00:00Z"
          };
        };
        if (path !== "/v1/models") {
          let modelId: string;
          try {
            modelId = decodeURIComponent(path.slice("/v1/models/".length));
          } catch {
            throw new AiProxyError(400, "Invalid model URL encoding.");
          }
          const model = models.find((item) => item.id === modelId || item.claudeId === modelId);
          if (!model) throw new AiProxyError(404, "Model not found. Use GET /v1/models.", "not_found_error");
          this.json(response, format(model));
        } else if (protocol === "claude") {
          const limit = Number(url.searchParams.get("limit") ?? 20),
            after = url.searchParams.get("after_id"),
            before = url.searchParams.get("before_id");
          if (!Number.isInteger(limit) || limit < 1 || limit > 1000 || (after && before))
            throw new AiProxyError(400, "Use limit=1..1000 and at most one model cursor.");
          const cursor = after ?? before,
            index = cursor ? models.findIndex((item) => publicModelId(item) === cursor || item.id === cursor) : -1;
          if (cursor && index < 0) throw new AiProxyError(400, "Unknown model cursor.");
          const available = after ? models.slice(index + 1) : before ? models.slice(0, index).reverse() : models;
          const page = available.slice(0, limit);
          this.json(response, {
            data: page.map(format),
            has_more: available.length > limit,
            first_id: page[0] ? publicModelId(page[0]) : null,
            last_id: page.at(-1) ? publicModelId(page.at(-1)!) : null
          });
        } else this.json(response, { object: "list", data: models.map(format) });
        return;
      }
      if (!["/v1/chat/completions", "/v1/responses", "/v1/messages", "/v1/messages/count_tokens"].includes(path))
        throw new AiProxyError(404, "Unknown AI endpoint.", "not_found_error");
      if (request.method !== "POST") {
        response.setHeader("Allow", "POST");
        throw new AiProxyError(405, "Use POST for generation.");
      }
      const body = await waitWithin(readBody(request, signal), 30_000, "The request body timed out.", signal).catch(
        (error) => {
          throw error instanceof AiProxyError || signal.aborted
            ? error
            : new AiProxyError(408, "The request body timed out.");
        }
      );
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        const model = (body as Json)['model'];
        if (typeof model === 'string' && /^[a-z0-9][a-z0-9._:/-]{0,127}$/i.test(model)) log.model = model;
      }
      if (path === "/v1/messages/count_tokens") {
        const countRequest = object(body, "request");
        const allowed = new Set(["model", "messages", "system", "tools", "tool_choice", "thinking", "output_config"]);
        for (const key of Object.keys(countRequest))
          if (!allowed.has(key)) throw new AiProxyError(400, `Unsupported parameter: ${key}.`, 'invalid_request_error', 'Unsupported token-count parameter.');
        const normalizedCount = normalizeAiRequest({ ...countRequest, max_tokens: 1_000_000 }, "claude");
        log.model = String(normalizedCount.body["model"]);
        log.estimatedInputTokens = estimateClaudeInputTokens(countRequest);
        response.setHeader("x-manager-token-count", "estimate");
        this.json(response, { input_tokens: log.estimatedInputTokens });
        return;
      }
      const generationProtocol: AiProtocol =
        path === "/v1/messages" ? "claude" : path === "/v1/responses" ? "responses" : "chat";
      const normalized = normalizeAiRequest(body, generationProtocol, readClaudeAdaptiveEffort(this.context));
      if (generationProtocol === 'claude' && typeof (body as Json)['max_tokens'] === 'number' && ((body as Json)['max_tokens'] as number) < 16)
        response.setHeader('x-manager-output-token-minimum', '16');
      const clientModel = String(normalized.body['model']);
      log.model = clientModel;
      const reasoning = normalized.body['reasoning'] as Json | undefined;
      log.reasoningEffort = typeof reasoning?.['effort'] === 'string' ? reasoning['effort'] : 'default';
      if (userAccess) {
        const currentAccess = await waitWithin(this.userToken(candidate), 5000, 'Workspace authorization timed out.', signal);
        if (!currentAccess || !this.enabled()) throw new AiProxyError(403, 'Workspace proxy access was revoked.', 'permission_error');
        userAccess = currentAccess;
        const alias = generationProtocol === 'claude' && claudeRole(clientModel) ? `claude-${claudeRole(clientModel)}` : clientModel.toLowerCase();
        const customTarget = officeProxyModels(userAccess.user, [], generationProtocol === 'claude').find(model => model.id === alias);
        if (!customTarget && readOfficeProxySettings(userAccess.user.id).customModels?.[alias as import('../domain/officeProxy').OfficeProxyAlias] !== undefined) throw new AiProxyError(403, 'This custom model is unavailable for your plan.', 'permission_error');
        const target = customTarget ?? officeProxyModels(userAccess.user, (await this.listModels(signal, log)).map(model => model.id), generationProtocol === 'claude').find(model => model.id === alias);
        if (!target) throw new AiProxyError(403, 'This model mapping is unavailable for your plan. Check Proxy settings or choose an available profile.', 'permission_error');
        normalized.body['model'] = target.model;
        tokenClaim = claimOfficeProxyGeneration(userAccess.user, Math.ceil(JSON.stringify(normalized.body).length / 4) + Number(normalized.body['max_output_tokens'] ?? 4096));
      } else if (generationProtocol === 'claude') normalized.body['model'] = await this.resolveClaudeModel(clientModel, signal, log);
      log.upstreamModel = String(normalized.body["model"]);
      signal.throwIfAborted();
      officeSubmitted = !!tokenClaim;
      const upstream = await this.fetchBackend("/responses", normalized.body, signal, log, generationProtocol);
      acceptedGeneration = true;
      const contentType = upstream.headers.get("content-type");
      if (!upstream.body || (contentType && !contentType.includes("text/event-stream"))) {
        await upstream.body?.cancel();
        throw new AiProxyError(502, "The AI backend did not return an event stream.", "api_error");
      }
      const stream = new AiStream(
        generationProtocol,
        generationProtocol === 'claude' || userAccess ? clientModel : String(normalized.body["model"]),
        normalized.includeUsage,
        normalized.omitThinking,
        normalized.stopSequences
      );
      let completed = false;
      for await (const upstreamEvent of aiEvents(upstream.body as unknown as ReadableStream<Uint8Array>, signal)) {
        const event = (generationProtocol === 'claude' || userAccess) && upstreamEvent['response'] && typeof upstreamEvent['response'] === 'object'
          ? { ...upstreamEvent, response: { ...object(upstreamEvent['response'], 'AI response'), model: clientModel } } : upstreamEvent;
        signal.throwIfAborted();
        const type = event["type"];
        const contentDelta = typeof event['delta'] === 'string' && event['delta'].length > 0 &&
          !(normalized.omitThinking && typeof type === 'string' && type.startsWith('response.reasoning'));
        const item = event['item'] as Json | undefined;
        const toolStart = type === 'response.output_item.added' && item?.['type'] === 'function_call';
        if (normalized.stream && log.firstOutputMs === undefined && (contentDelta || toolStart))
          log.firstOutputMs = Math.max(0, Date.now() - log.startedAt);
        if (type === "error" || type === "response.failed") {
          if (isContextLimit(event) || isContextLimit(event['error']) || isContextLimit((event['response'] as Json | undefined)?.['error']))
            throw contextLimitError(generationProtocol);
          throw new AiProxyError(
            502,
            "The AI backend could not complete the response. No retry was attempted.",
            "api_error"
          );
        }
        if (type === "response.completed" || type === "response.incomplete") {
          const usage = object(event["response"], "AI response")["usage"] as Record<string, unknown> | undefined;
          for (const [source, target] of [
            ["input_tokens", "inputTokens"],
            ["output_tokens", "outputTokens"]
          ] as const) {
            const value = usage?.[source];
            if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) log[target] = value;
          }
          const details = usage?.["input_tokens_details"];
          const cached =
            details && typeof details === "object" ? (details as Record<string, unknown>)["cached_tokens"] : undefined;
          if (
            typeof cached === "number" &&
            Number.isSafeInteger(cached) &&
            cached >= 0 &&
            log.inputTokens !== undefined
          )
            log.cachedInputTokens = Math.min(log.inputTokens, cached);
          // Some backends deliver content only in the final event, without deltas.
          if (log.firstOutputMs === undefined && log.outputTokens !== undefined && log.outputTokens > 0)
            log.firstOutputMs = Math.max(0, Date.now() - log.startedAt);
        }
        const final =
          !normalized.stream && (type === "response.completed" || type === "response.incomplete")
            ? completedAiResponse(
                object(event["response"], "AI response"),
                generationProtocol,
                generationProtocol === 'claude' || userAccess ? clientModel : String(normalized.body["model"]),
                normalized.omitThinking,
                normalized.stopSequences
              )
            : undefined;
        if (normalized.stream) {
          const wire = stream.event(event);
          if (wire) {
            if (!response.headersSent) {
              response.setHeader("Content-Type", "text/event-stream; charset=utf-8");
              response.setHeader("X-Accel-Buffering", "no");
            }
            if (!response.write(wire)) await once(response, "drain", { signal });
          }
        }
        if (type === "response.completed" || type === "response.incomplete") {
          if (type === "response.incomplete") {
            log.status = "incomplete";
            log.httpStatus = response.statusCode;
            log.error = "The backend returned an incomplete response.";
          }
          if (!normalized.stream) this.json(response, final);
          completed = true;
          break;
        }
      }
      if (!completed)
        throw new AiProxyError(
          502,
          "The AI connection ended before completion. No automatic retry was attempted.",
          "api_error"
        );
      if (!response.writableEnded) response.end();
    } catch (error) {
      log.status = response.destroyed ? "cancelled" : "failed";
      log.httpStatus = response.headersSent ? response.statusCode : undefined;
      log.error = response.destroyed ? "Client disconnected before completion." : "The proxy request did not complete.";
      if (!response.destroyed && !response.writableEnded) {
        const reason = signal.aborted && signal.reason instanceof AiProxyError ? signal.reason : error instanceof OfficeQuotaError ? new AiProxyError(429, error.message, 'rate_limit_error') : error instanceof OfficeEntitlementError ? new AiProxyError(403, error.message, 'permission_error') : error;
        const failure =
          reason instanceof AiProxyError && !(acceptedGeneration && reason.status === 400 && reason.code !== contextLimitCode)
            ? reason
            : new AiProxyError(
                502,
                "The AI backend is unavailable. Check the account and connection, then retry.",
                "api_error"
              );
        log.httpStatus = response.headersSent ? response.statusCode : failure.status;
        // Diagnostic messages exclude client-controlled field names and values.
        log.error = `Proxy request failed: ${failure.code} (${failure.status}). Check the API response for details.`;
        log.errorDetail = failure.diagnostic;
        log.errorStatus = failure.status;
        const envelope =
          protocol === "claude"
            ? { type: "error", error: { type: failure.code === contextLimitCode ? 'invalid_request_error' : failure.code, message: failure.message }, request_id: requestId }
            : { error: { message: failure.message, type: failure.code, code: failure.code, param: null } };
        if (response.headersSent) response.end(`event: error\ndata: ${JSON.stringify(envelope)}\n\n`);
        else {
          response.statusCode = failure.status;
          if(failure.retryAfter&&/^(?:\d+(?:\.\d+)?|[A-Za-z]{3}, [0-9]{2} [A-Za-z]{3} [0-9]{4} [0-9:]{8} GMT)$/.test(failure.retryAfter))response.setHeader('Retry-After',failure.retryAfter);
          this.json(response, envelope);
        }
      }
    } finally {
      if (userAccess && tokenClaim) {
        try { recordOfficeTokens(userAccess.user.id, !officeSubmitted ? 0 : log.inputTokens !== undefined && log.outputTokens !== undefined ? log.inputTokens + log.outputTokens : undefined, tokenClaim); }
        catch (error) { console.warn('[codexManager] Workspace proxy usage could not be finalized', error); }
      }
      if (log.status === "running") {
        log.status = "completed";
        log.httpStatus = response.statusCode;
      }
      log.durationMs = Math.max(0, Date.now() - log.startedAt);
      try { await recordApiProxyKeyUsage(log); }
      catch (error) { console.warn('[codexManager] API key usage could not be saved', error); }
      if (officeRequest) {
        try { saveOfficeProxyLog(log); } catch (error) { console.warn('[codexManager] Workspace request history could not be finalized', error); }
      }
      clearTimeout(timer);
      controller.abort();
      this.running.delete(controller);
      request.off("aborted", disconnect);
      response.off("close", disconnect);
      if (!request.complete) {
        response.shouldKeepAlive = false;
        request.resume();
      }
    }
  }

  private json(response: ServerResponse, value: unknown): void {
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify(value));
  }
  private async resolveClaudeModel(requested: string, signal: AbortSignal, log: ApiProxyRequestLog): Promise<string> {
    const role = claudeRole(requested);
    if (!role && !requested.startsWith('claude-')) return requested;
    const saved = readClaudeProxyMapping(this.context);
    // Saved routes are authoritative and do not wait on optional catalogue discovery.
    if (saved && role) return saved[role];
    const models = await this.listModels(signal, log);
    const mapped = models.find(model => model.id === requested) ??
      (role ? models.find(model => claudeRole(`${model.id} ${model.name}`) === role) ?? models[0] : undefined);
    if (!mapped) throw new AiProxyError(400, 'Unknown Claude model. Choose a model from GET /v1/models.');
    return mapped.id;
  }
  private async fetchBackend(
    path: string,
    body: Json | undefined,
    signal: AbortSignal,
    route?: Pick<ApiProxyRequestLog, "accountId" | "accountEmail">,
    protocol?: AiProtocol
  ): Promise<Awaited<ReturnType<typeof upstreamFetch>>> {
    const tried = new Set<string>();
    const view = { refresh: this.refresh, deferHostReload: true };
    for (let attempt = 0; attempt < 3; attempt++) {
      signal.throwIfAborted();
      const accounts = await waitWithin(this.repo.listAccounts(), 5000, "Accounts could not be read.", signal);
      const account = accounts.find((item) => item.isActive);
      if (!account || account.enabled === false || !this.canUseAccount(account.id))
        throw new AiProxyError(
          503,
          "Select an enabled account available on this device in Account Center.",
          "api_error"
        );
      if (tried.has(account.id))
        throw new AiProxyError(
          503,
          "The account switch is not confirmed yet. Retry after the active account updates.",
          "api_error"
        );
      let tokens = await waitWithin(
        this.repo.getTokens(account.id, { bypassCache: true }),
        5000,
        "Account credentials could not be read.",
        signal
      );
      if (!tokens)
        throw new AiProxyError(
          503,
          "The active account has no saved credentials. Reauthorize it in Account Center.",
          "api_error"
        );
      if (needsTokenRefresh(tokens) && account.tokenRefreshEnabled === true)
        tokens = await waitWithin(
          this.repo.refreshAccountTokens(account.id),
          15_000,
          "Account token renewal is still pending. Retry shortly.",
          signal
        );
      for (let renewal = 0; renewal < 2; renewal++) {
        signal.throwIfAborted();
        const latest = await waitWithin(
          this.repo.getAccount(account.id),
          5000,
          "The active account could not be verified.",
          signal
        );
        if (!latest?.isActive || latest.enabled === false || !this.canUseAccount(account.id))
          throw new AiProxyError(409, "The active account changed. Retry the request.", "api_error");
        if (route) {
          route.accountId = latest.id;
          route.accountEmail = latest.email?.slice(0, 254);
        }
        const dispatcher = getCodexProxyDispatcher();
        const result = await upstreamFetch(`${CODEX_API_BASE}/backend-api/codex${path}`, {
          method: body ? "POST" : "GET",
          headers: {
            Authorization: `Bearer ${tokens.accessToken}`,
            ...((tokens.accountId ?? account.accountId)
              ? { "ChatGPT-Account-Id": (tokens.accountId ?? account.accountId)! }
              : {}),
            "Content-Type": "application/json",
            Accept: body ? "text/event-stream" : "application/json",
            "User-Agent": CODEX_MANAGER_CLIENT_NAME,
            originator: CODEX_MANAGER_CLIENT_NAME
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal,
          ...(dispatcher ? { dispatcher } : {}),
          redirect: "error"
        });
        if (result.ok) return result;
        const status = result.status;
        const retryAfter=result.headers.get('retry-after');
        let backendError: unknown;
        if (status === 400 && protocol || status === 429) {
          backendError = await readBackendError(result.body as ReadableStream<Uint8Array> | null, signal);
        } else {
          await result.body?.cancel();
        }
        if (status === 400 && protocol && isContextLimit(backendError)) throw contextLimitError(protocol);
        const quotaRejected = status === 429 && retryAfter === null && backendError && typeof backendError === 'object' &&
          [(backendError as Json)['type'], (backendError as Json)['code']].some(code => code === 'usage_limit_reached' || code === 'insufficient_quota');
        if (status === 401 && renewal === 0 && account.tokenRefreshEnabled === true && tokens.refreshToken) {
          tokens = await waitWithin(
            this.repo.refreshAccountTokens(account.id, { force: true }),
            15_000,
            "Account token renewal is still pending. Retry shortly.",
            signal
          );
          continue;
        }
        if ((status === 401 || quotaRejected) && !tried.has(account.id) && attempt < 2) {
          tried.add(account.id);
          try {
            await waitWithin(
              refreshSingleQuota(this.repo, view, account.id, {
                forceRefresh: true,
                announce: false,
                warnQuota: false,
                allowTokenRefresh: false,
                canUseAccount: (id) => !signal.aborted && this.canUseAccount(id)
              }),
              15_000,
              "Quota verification is still pending. Retry shortly.",
              signal
            );
          } catch (error) {
            if (status !== 429 || signal.aborted) throw error;
            console.warn(
              "[codexManager] API quota refresh failed after a confirmed rejection; selecting a verified replacement."
            );
          }
          let switchScheduled = false;
          const switched = await waitWithin(
            maybeAutoSwitchForActiveQuota(this.repo, view, {
              source: "proxy-provider-quota",
              ...(quotaRejected ? { quotaRejectedAccountId: account.id } : {}),
              onSwitchScheduled: () => { switchScheduled = true; },
              canUseAccount: (id) => !signal.aborted && (id === account.id || !tried.has(id)) && this.canUseAccount(id)
            }),
            15_000,
            "Account selection is still pending. Retry shortly.",
            signal
          );
          if (
            switched ||
            (
              await waitWithin(
                this.repo.getAccount(account.id),
                5000,
                "The account switch could not be verified.",
                signal
              )
            )?.isActive === false
          )
            break;
          if (switchScheduled)
            throw new AiProxyError(status === 429 ? 429 : 503,
              "An automatic account switch is scheduled. Retry after the switch.",
              status === 429 ? "rate_limit_error" : "authentication_required");
        }
        if (status === 429)
          throw new AiProxyError(
            429,
            quotaRejected ? "The active account reached its usage limit. A replacement could not be verified."
              : "The provider rate limited this request. Wait before retrying.",
            "rate_limit_error",
            undefined,
            retryAfter ?? undefined
          );
        throw new AiProxyError(
          status === 400 || status === 404 ? status : status === 401 || status === 403 ? 503 : 502,
          status === 400
            ? "The Codex backend rejected this model or request parameter."
            : status === 404
              ? "The requested model or backend endpoint is unavailable."
              : status === 401 || status === 403
                ? "The saved account was rejected. Reauthorize it in Account Center."
                : "The Codex backend is unavailable. Retry later.",
          status === 400 ? "invalid_request_error" : status === 401 || status === 403 ? "authentication_required" : "api_error"
        );
      }
    }
    throw new AiProxyError(503, "No account could complete this request.", "api_error");
  }

  private async listModels(signal: AbortSignal, log: ApiProxyRequestLog): Promise<Model[]> {
    const account = (await waitWithin(this.repo.listAccounts(), 5000, "Accounts could not be read.", signal)).find(
      (item) => item.isActive
    );
    if (!account || account.enabled === false || !this.canUseAccount(account.id))
      throw new AiProxyError(503, "Select an enabled account available on this device in Account Center.", "api_error");
    const [tokens, latest] = await Promise.all([
      waitWithin(
        this.repo.getTokens(account.id, { bypassCache: true }),
        5000,
        "Account credentials could not be read.",
        signal
      ),
      waitWithin(this.repo.getAccount(account.id), 5000, "The active account could not be verified.", signal)
    ]);
    signal.throwIfAborted();
    if (!latest?.isActive || latest.enabled === false || !this.canUseAccount(account.id))
      throw new AiProxyError(409, "The active account changed. Retry model discovery.", "api_error");
    const key = `${account.id}:${createHash("sha256")
      .update(tokens?.accessToken ?? "")
      .digest("hex")}`;
    if (this.models?.key === key && Date.now() - this.models.at < 60_000) {
      Object.assign(log, { accountId: this.models.accountId, accountEmail: this.models.accountEmail });
      return this.models.data;
    }
    const result = await createSharedInspection(
      `ai-models:${key}`,
      async (discoverySignal) => {
        const route: Pick<ApiProxyRequestLog, "accountId" | "accountEmail"> = {};
        const response = await this.fetchBackend(
          `/models?client_version=${CODEX_WIRE_VERSION}`,
          undefined,
          discoverySignal,
          route
        );
        let text = "",
          bytes = 0;
        const decoder = new TextDecoder();
        if (!response.body) throw new AiProxyError(502, "The model catalogue could not be read.", "api_error");
        for await (const raw of response.body) {
          const chunk = raw as Uint8Array;
          discoverySignal.throwIfAborted();
          bytes += chunk.byteLength;
          if (bytes > MAX_BYTES)
            throw new AiProxyError(502, "The model catalogue exceeds the size limit.", "api_error");
          text += decoder.decode(chunk, { stream: true });
        }
        text += decoder.decode();
        let payload: Json;
        try {
          payload = object(JSON.parse(text));
        } catch {
          throw new AiProxyError(502, "The model catalogue could not be read.", "api_error");
        }
        const rows = payload["models"] ?? payload["data"];
        if (!Array.isArray(rows)) throw new AiProxyError(502, "The backend returned no model catalogue.", "api_error");
        const data: Model[] = [],
          seen = new Set<string>();
        for (const raw of rows.slice(0, 1000)) {
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
          const row = object(raw, "model"),
            id = row["slug"] ?? row["id"] ?? row["model"] ?? row["name"];
          if (row["hidden"] === true || row["visibility"] === "hide" || row["visibility"] === "hidden") continue;
          if (typeof id === "string" && /^[a-z0-9][a-z0-9._:/-]{0,127}$/i.test(id) && !seen.has(id)) {
            const displayName = [row["display_name"], row["displayName"], row["name"], row["label"]].find(
              (value): value is string => typeof value === "string" && value.trim().length > 0
            );
            const levels = row['supported_reasoning_levels'] ?? row['supportedReasoningEfforts'];
            const reasoningEfforts = Array.isArray(levels) ? [...new Set(levels.map((level:unknown)=>officeReasoning(typeof level==='string'?level:level&&typeof level==='object'?(level as Record<string,unknown>)['effort']??(level as Record<string,unknown>)['reasoningEffort']:undefined)).filter((level):level is string=>!!level))] : [];
            data.push({ id, name: displayName?.trim() ?? id, ...(reasoningEfforts.length?{reasoningEfforts,defaultReasoningEffort:officeReasoning(row['default_reasoning_level']??row['defaultReasoningEffort'])}: {}) });
            seen.add(id);
          }
        }
        if (!data.length)
          throw new AiProxyError(503, "No API models are available for the active account.", "api_error");
        const mapped = data;
        const current = (
          await waitWithin(this.repo.listAccounts(), 5000, "Accounts could not be verified.", discoverySignal)
        ).find((item) => item.isActive);
        if (!current || current.id !== route.accountId || current.enabled === false || !this.canUseAccount(current.id))
          throw new AiProxyError(409, "The active account changed. Retry model discovery.", "api_error");
        if (current?.id === account.id) this.models = { key, at: Date.now(), data: mapped, ...route };
        return { data: mapped, ...route };
      },
      signal,
      15_000
    );
    Object.assign(log, { accountId: result.accountId, accountEmail: result.accountEmail });
    return result.data;
  }
}
