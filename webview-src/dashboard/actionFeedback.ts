import { isCodexCapacityInterruption, isCodexQuotaInterruption, isCodexSessionInspectionNotice, isCodexStreamRateLimit } from '../../src/domain/codexSessionState';
import type { DashboardActionName, DashboardHostMessage, DashboardNotice } from "../../src/domain/dashboard/types";
import { sessionFailureMessage } from '../../src/domain/sessionFailure';
import { notificationSummary } from '../../src/domain/dashboard/notificationText';

/** Conversation refresh and provider recovery already have their own status surfaces. */
export function isQuietWorkspaceFeedback(message: string): boolean {
  return isCodexQuotaInterruption(message) || isCodexCapacityInterruption(message) || isCodexStreamRateLimit(message) ||
    isCodexSessionInspectionNotice(message) || /upgrade to pro.*(?:chatgpt\.com|usage)|\b(?:messages|history) (?:did not refresh|(?:refresh )?timed out)|^Reconnecting(?:\.\.\.)?\s+\d+\/\d+$/i.test(message);
}

export function noticeFromActionResult(
  message: Extract<DashboardHostMessage, { type: "dashboard:action-result" }>,
  automatic = false
): DashboardNotice | undefined {
  if (automatic) return undefined;
  if (message.action === 'saveApiAccount' || message.action === 'teamSettingsRequest' || message.action === 'manageManagerUpdate') return undefined;
  if (message.action === 'refresh' && message.accountId?.startsWith('api:')) return undefined;
  if (['refreshAll', 'batchRefresh'].includes(message.action) && message.payload?.batchResult?.failedCount &&
    message.payload.batchResult.failures.every(failure => failure.accountId?.startsWith('api:'))) return undefined;
  // These actions own feedback in the initiating workspace or request panel.
  if (["startCodexCliSession", "sendCodexCliSessionMessage", "steerCodexCliSessionTurn", "cancelCodexCliSessionTurn", "respondCodexServerRequest",
    "getWorkspaceEnvironment", "runWorkspaceTerminalCommand", "cancelWorkspaceTerminalCommand", "createWorkspaceTerminal", "focusWorkspaceTerminal", "closeWorkspaceTerminal",
    "readWorkspaceFile", "saveWorkspaceFile", "deleteWorkspaceFile", "listWorkspaceFiles", "commitWorkspaceChanges", "pushWorkspaceBranch",
    "openNewCodexWebview", "resumeCodexSessions", "setCodexSessionGoalStatus", "setCodexSessionAutoResume", "setCodexSessionQueue", "openCodexCliSession",
    "renameCodexCliSession", "forkCodexCliSession", "archiveCodexCliSession", "unarchiveCodexCliSession", "deleteCodexCliSession"].includes(message.action)) return undefined;
  if (message.action === 'getCodexCliSessionMessages' && (message.status !== 'completed' || message.payload?.cliSessionDeleted)) return undefined;
  if (message.action === "getDailyUsage" || message.action === "getUsageGraph" || message.action === "listCodexCliSessions") return undefined;
  if (["listCodexCliSessions", "getCodexCliSessionMessages", "getCodexSubAgentMessages"].includes(message.action) &&
    message.error?.startsWith("Session Integration is disabled.")) return undefined;
  if (message.status === "cancelled") {
    return {
      level: "warning",
      message: message.error?.trim() || `${formatActionName(message.action)} cancelled.`
    };
  }
  if (message.status === "failed") {
    let errorMessage = message.error?.trim();
    if (!errorMessage) {
      errorMessage = `${formatActionName(message.action)} failed. Retry.`;
    }
    return {
      level: "error",
      message: notificationSummary(formatSessionReadError(message.action, errorMessage))
    };
  }

  if (message.payload?.notice) {
    if (["listCodexCliSessions", "getCodexCliSessionMessages"].includes(message.action) &&
      message.payload.notice.message.startsWith("Session history is available, but running state could not be verified.")) return undefined;
    return message.payload.notice;
  }

  // The action-area prompt is the terminal feedback for this interaction;
  // avoid stacking a generic success toast underneath it.
  if (message.payload?.actionPrompts?.length) {
    return undefined;
  }

  const batch = message.payload?.batchResult;
  if (batch?.failedCount && batch.failedCount > 0) {
    const firstFailure = batch.failures[0]?.message?.trim();
    return {
      level: "warning",
      message: `${batch.successCount} done, ${batch.failedCount} failed.${firstFailure ? ` ${notificationSummary(firstFailure)}` : ""}`
    };
  }

  if (["getDailyUsage", "getUsageGraph", "listCodexCliSessions", "getCodexCliSessionMessages", "getCodexSubAgentMessages", "getWorkspaceEnvironment", "listWorkspaceFiles", "readWorkspaceFile", "getProjectTaskDetails", "listWorkspaceTerminals", "listApiTokens", "getMaintenanceStatus", "getMaintenancePage", "previewMaintenance", "inspectMaintenanceStorage", "viewLogs", "getResetCredits", "startCodexCliSession", "sendCodexCliSessionMessage", "cancelCodexCliSessionTurn"].includes(message.action)) {
    return undefined;
  }

  if (message.action === 'getProjectBoard') return { level: 'info', message: 'Board refreshed.' };
  return { level: "info", message: `${formatActionName(message.action)} done.` };
}

export function formatSessionReadError(action: DashboardActionName, message: string): string {
  if (action === "getCodexCliSessionMessages" && /(?:session|transcript).*not found/i.test(message))
    return "Chat history unavailable. Messages saved. Refresh to retry.";
  return sessionFailureMessage(message);
}

export function noticeFromActionTimeout(action: DashboardActionName): DashboardNotice {
  return {
    level: "warning",
    message: `${formatActionName(action)} pending. Refresh before retrying.`
  };
}

function formatActionName(action: DashboardActionName): string {
  const words = action.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
