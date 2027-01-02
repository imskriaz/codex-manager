import { normalizeWorkspaceModel } from "../../src/domain/dashboard/workspaceSessionProviders";
import type { DashboardCliComposerConfig, DashboardCliSandboxMode, DashboardCliSessionSummary, DashboardCliSessionMessage, DashboardCodexSessionLiveState } from "../../src/domain/dashboard/types";
import { chatAttachmentPreviews, validateChatAttachments, type ChatAttachment } from "../../src/domain/chatAttachments";

export type CliComposerDraft = {
  text: string;
  attachments: ChatAttachment[];
  model?: string;
  reasoningEffort?: string;
  sandboxMode?: DashboardCliSandboxMode;
  autoApprove?: boolean;
  followUpMode?: 'queue' | 'steer';
};
export type CliSubmissionResult = { requestId: string; status: "completed" | "failed" | "cancelled"; message?: string; fileRevision?: string; messages?: DashboardCliSessionMessage[]; session?: { id: string; deviceId?: string } };

/** Captured execution settings are part of a queued submission's identity. */
export function sameCliComposerDraft(left: CliComposerDraft, right: CliComposerDraft): boolean {
  return left.text === right.text && JSON.stringify(left.attachments) === JSON.stringify(right.attachments)
    && left.model === right.model && left.reasoningEffort === right.reasoningEffort
    && left.sandboxMode === right.sandboxMode && left.autoApprove === right.autoApprove
    && left.followUpMode === right.followUpMode;
}

/** An existing running marker alone does not acknowledge a follow-up. */
export function isCliSubmissionEcho(message: DashboardCliSessionMessage, submitted: CliComposerDraft, seenIds: Set<string>, turnId?: string): boolean {
  if (seenIds.has(message.id) || message.role !== "user" || (message.kind && message.kind !== "message") || (turnId && message.turnId && message.turnId !== turnId)) return false;
  const imageCount = submitted.attachments.filter(file => file.kind === 'image').length;
  const text = (value: string) => imageCount && !submitted.text.trim() && value === 'Please review the attached image files.' ? '' : imageCount ? value.replace(/^[\t ]*\[Image unavailable\][\t ]*$/gm, '').trim() : value.trim();
  return text(message.text) === text(submitted.text)
    && JSON.stringify(message.textAttachments ?? []) === JSON.stringify(chatAttachmentPreviews(submitted.attachments))
    && (message.imageCount ?? message.images?.length ?? 0) === imageCount;
}

export function cliContextUsage(usage: DashboardCodexSessionLiveState["tokenUsage"]) {
  const used = usage?.contextTokens ?? usage?.total;
  if (typeof used !== "number" || !Number.isFinite(used) || used < 0 || typeof usage?.contextWindow !== "number" || !Number.isFinite(usage.contextWindow) || usage.contextWindow <= 0) return undefined;
  return { used, limit: usage.contextWindow, percent: Math.min(100, Math.round(used / usage.contextWindow * 100)) };
}

export function cliComposerDraftKey(deviceId: string | undefined, sessionId: string | undefined, projectPath?: string, floating = false): string {
  return JSON.stringify([deviceId ?? "local", sessionId ? "session" : "new", sessionId ?? projectPath?.trim() ?? "", ...(floating ? ['floating'] : [])]);
}

export function normalizeCliComposerDraft(value: unknown): CliComposerDraft | undefined {
  if (!value || typeof value !== "object") return undefined;
  const draft = value as Record<string, unknown>;
  if (typeof draft["text"] !== "string" || draft["text"].length > 64_000) return undefined;
  try {
    return {
      text: draft["text"], attachments: validateChatAttachments(draft["attachments"]),
      ...(typeof draft["autoApprove"] === "boolean" ? { autoApprove: draft["autoApprove"] } : {}),
      ...(draft["followUpMode"] === 'queue' || draft["followUpMode"] === 'steer' ? { followUpMode: draft["followUpMode"] } : {}),
      ...(typeof draft["model"] === "string" && draft["model"].length <= 200 ? { model: draft["model"] } : {}),
      ...(typeof draft["reasoningEffort"] === "string" && /^[a-z]{1,20}$/.test(draft["reasoningEffort"]) ? { reasoningEffort: draft["reasoningEffort"] } : {}),
      ...(["read-only", "workspace-write", "danger-full-access"].includes(String(draft["sandboxMode"]))
        ? { sandboxMode: draft["sandboxMode"] as DashboardCliSandboxMode } : {})
    };
  } catch {
    return undefined;
  }
}

export function resolveCliComposerSettings(draft: CliComposerDraft | undefined, config: DashboardCliComposerConfig | undefined, session?: Pick<DashboardCliSessionSummary, "model" | "reasoningEffort" | "sandboxMode">, defaultSandboxMode?: DashboardCliSandboxMode) {
  const preferredModel = normalizeWorkspaceModel(draft?.model ?? session?.model);
  const preferredEffort = draft?.reasoningEffort ?? session?.reasoningEffort;
  const model = config?.models.find((option) => option.id === preferredModel)
    ?? config?.models.find((option) => option.id === config.defaultModel) ?? config?.models[0];
  const reasoningEffort = preferredEffort ?? (model?.reasoningEfforts.includes(config?.defaultReasoningEffort ?? "")
    ? config?.defaultReasoningEffort : model?.defaultReasoningEffort ?? model?.reasoningEfforts[0]);
  return { model: model?.id ?? (!config?.models.length ? preferredModel ?? config?.defaultModel : undefined), reasoningEffort: reasoningEffort ?? (!config?.models.length ? preferredEffort ?? config?.defaultReasoningEffort : undefined),
    sandboxMode: session ? session.sandboxMode : draft?.sandboxMode ?? defaultSandboxMode ?? config?.defaultSandboxMode ?? "danger-full-access" as DashboardCliSandboxMode,
    followUpMode: draft?.followUpMode ?? 'steer' };
}

/** Clear only the submitted content, preserving edits made while it was in flight. */
/** A queued message keeps the model settings captured when the current turn began. */
export function cliDraftChangesActiveTurnSettings(draft: CliComposerDraft, session?: Pick<DashboardCliSessionSummary, "model" | "reasoningEffort">): boolean {
  if (!session) return false;
  return (draft.model !== undefined && !!session.model && normalizeWorkspaceModel(draft.model) !== normalizeWorkspaceModel(session.model))
    || (draft.reasoningEffort !== undefined && !!session.reasoningEffort && draft.reasoningEffort !== session.reasoningEffort);
}

export function acknowledgeCliComposerDraft(current: CliComposerDraft, submitted: CliComposerDraft): CliComposerDraft {
  return { ...current,
    text: current.text === submitted.text ? "" : current.text,
    attachments: JSON.stringify(current.attachments) === JSON.stringify(submitted.attachments) ? [] : current.attachments };
}

/** Restore only content that is still empty after an unconfirmed send. */
export function restoreFailedCliComposerDraft(current: CliComposerDraft, submitted: CliComposerDraft): CliComposerDraft {
  return { ...current,
    text: current.text ? current.text : submitted.text,
    attachments: current.attachments.length ? current.attachments : submitted.attachments };
}

export function canRestoreCliComposerDraft(current: CliComposerDraft, failed: CliComposerDraft): boolean {
  return (!current.text || current.text === failed.text) && (!current.attachments.length || JSON.stringify(current.attachments) === JSON.stringify(failed.attachments));
}
