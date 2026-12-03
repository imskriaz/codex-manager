import type { DashboardHostMessage, DashboardNotice } from "../../src/domain/dashboard/types";
import { noticeFromActionResult } from "./actionFeedback";
import { isAutomaticRequest } from "./host";
import type { AppDispatch, SendAction } from "./hookTypes";
import { useCopyFeedback } from "./copyFeedbackHook";
import { useAccountSessionModal } from "./accountSessionModalHook";
import { useShareModal } from "./shareModalHook";

export function useDashboardModals(params: {
  dispatch: AppDispatch;
  sendAction: SendAction;
  importJsonFileReadError: string;
  onNotice: (notice: DashboardNotice, showInfo?: boolean) => void;
  onSyncNotice: (notice: DashboardNotice) => void;
  isBrowserDashboard: boolean;
}) {
  const feedback = useCopyFeedback();
  const accountModal = useAccountSessionModal({
    sendAction: params.sendAction,
    importJsonFileReadError: params.importJsonFileReadError,
    showCopyFeedback: feedback.showCopyFeedback,
    openAuthorizationInClient: params.isBrowserDashboard
  });
  const shareModal = useShareModal({
    sendAction: params.sendAction,
    showCopyFeedback: feedback.showCopyFeedback
  });

  const handleHostMessage = (message: DashboardHostMessage): void => {
    switch (message.type) {
      case "dashboard:snapshot":
        params.dispatch({ type: "snapshot", snapshot: message.state });
        return;
      case "dashboard:action-result":
        params.dispatch({ type: "resolve-action", requestId: message.requestId, commit: message.status === "completed" });
        const notice = noticeFromActionResult(message, isAutomaticRequest(message.requestId));
        if (notice) {
          if (message.action === "syncNow") params.onSyncNotice(notice);
          else params.onNotice(notice, ['consumeResetCredit', 'importCurrent', 'saveApiAccount'].includes(message.action));
        }
        if (accountModal.applyActionResult(message)) {
          return;
        }
        shareModal.applyActionResult(message);
        return;
      case "dashboard:oauth-authorized":
        if (accountModal.applyOAuthAuthorized(message.oauthSessionId)) {
          params.onNotice({ level: "info", message: "Account connected. Checking quota…" }, true);
        }
        return;
      case "dashboard:notice":
        params.onNotice(message);
        return;
      case "dashboard:connection":
        return;
      default:
        return;
    }
  };

  const handleEscape = (completeOAuthPending: boolean): boolean => {
    if (shareModal.handleEscape()) {
      return true;
    }
    if (accountModal.confirmCancelOauthOpen) {
      accountModal.closeConfirmCancelOauth();
      return true;
    }
    if (accountModal.handleEscape(completeOAuthPending)) {
      return true;
    }
    params.dispatch({ type: "close-settings" });
    return true;
  };

  return {
    ...accountModal,
    ...shareModal,
    copyFeedbackKey: feedback.copyFeedbackKey,
    handleHostMessage,
    handleEscape
  };
}
