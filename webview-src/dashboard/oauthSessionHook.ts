import { useRef, useState } from "preact/hooks";
import type { DashboardHostMessage } from "../../src/domain/dashboard/types";
import type { SendAction } from "./hookTypes";
import { isCurrentOAuthActionResult, reduceOAuthActionResult, reduceOAuthAuthorized, type OAuthModalState } from "./sessionModalState";

export function useOAuthSessionModal(params: {
  sendAction: SendAction;
  showCopyFeedback: (key: string) => void;
  openAuthorizationInClient: boolean;
  getPrepareAccountId?: () => string | undefined;
}) {
  const [oauthState, setOauthState] = useState<OAuthModalState>({
    oauthFlowStarted: false,
    oauthCallbackUrl: ""
  });
  const actionInFlight = useRef<"prepare" | "start" | "complete" | undefined>(undefined);
  const actionRequestIds = useRef<{ prepare?: string; start?: string; complete?: string }>({});
  const oauthCopyRequest = useRef<string>();

  const reset = (): void => {
    setOauthState({
      oauthSession: undefined,
      oauthFlowStarted: false,
      oauthCallbackUrl: "",
      oauthError: undefined
    });
    actionInFlight.current = undefined;
    actionRequestIds.current = {};
    oauthCopyRequest.current = undefined;
  };

  const cancelSession = (): void => {
    if (oauthState.oauthSession) {
      params.sendAction("cancelOAuthSession", undefined, {
        oauthSessionId: oauthState.oauthSession.sessionId
      });
    }
    reset();
  };

  const handlePrepareOauthLink = (): void => {
    if (oauthState.oauthSession?.authUrl || actionInFlight.current) {
      return;
    }
    actionInFlight.current = "prepare";
    setOauthState(current => ({ ...current, oauthError: undefined }));
    actionRequestIds.current.prepare = params.sendAction("prepareOAuthSession", params.getPrepareAccountId?.());
  };

  const handleCopyOauthLink = (): void => {
    if (!oauthState.oauthSession?.authUrl) {
      handlePrepareOauthLink();
      return;
    }
    copyOauthLink(oauthState.oauthSession.authUrl);
  };

  const copyOauthLink = (authUrl: string): void => {
    if (params.openAuthorizationInClient) {
      void copyOAuthAuthorizationLink(authUrl).then((copied) => {
        if (copied) {
          params.showCopyFeedback("oauth-link");
          return;
        }
        setOauthState((current) => ({
          ...current,
          oauthError: "The authorization link could not be copied automatically. Use the copy icon to try again."
        }));
      });
      return;
    }
    oauthCopyRequest.current = params.sendAction("copyText", undefined, { text: authUrl });
  };

  const handleStartOAuthAutoFlow = (): void => {
    if (!oauthState.oauthSession?.authUrl) {
      handlePrepareOauthLink();
      return;
    }
    if (params.openAuthorizationInClient) {
      if (!openOAuthAuthorizationWindow(oauthState.oauthSession.authUrl)) {
        setOauthState((current) => ({
          ...current,
          oauthError: "The browser blocked the authorization window. Allow pop-ups or copy the authorization link."
        }));
      }
      return;
    }
    params.sendAction("openExternalUrl", undefined, { url: oauthState.oauthSession.authUrl });
  };

  const handleCompleteOAuth = (): void => {
    // The automatic listener starts as soon as a link is prepared. It must not
    // prevent a user from submitting the callback URL manually while it waits.
    if (!oauthState.oauthSession || !oauthState.oauthCallbackUrl.trim() || actionRequestIds.current.complete) {
      return;
    }
    actionInFlight.current = "complete";
    setOauthState((current) => ({
      ...current,
      oauthFlowStarted: true,
      oauthError: undefined
    }));
    actionRequestIds.current.complete = params.sendAction("completeOAuthSession", undefined, {
      oauthSessionId: oauthState.oauthSession.sessionId,
      callbackUrl: oauthState.oauthCallbackUrl
    });
  };

  const applyActionResult = (
    message: Extract<DashboardHostMessage, { type: "dashboard:action-result" }>
  ): { handled: boolean; shouldCloseModal?: boolean } => {
    if (!isCurrentOAuthActionResult(message, actionRequestIds.current)) {
      if (message.action === 'prepareOAuthSession' && message.status === 'completed' && message.payload?.oauthSession && message.payload.oauthSession.sessionId !== oauthState.oauthSession?.sessionId) {
        params.sendAction('cancelOAuthSession', undefined, { oauthSessionId: message.payload.oauthSession.sessionId });
      }
      return { handled: false };
    }
    const copyOutcome = resolveOAuthCopyActionOutcome(message, message.requestId === oauthCopyRequest.current);
    if (copyOutcome) {
      oauthCopyRequest.current = undefined;
      if (copyOutcome === "copied") {
        params.showCopyFeedback("oauth-link");
      } else {
        setOauthState((current) => ({
          ...current,
          oauthError: message.error ?? "The sign-in link could not be copied. Try Copy link again."
        }));
      }
      return { handled: true };
    }
    const reduced = reduceOAuthActionResult(oauthState, message);
    if (!reduced.handled) {
      return { handled: false };
    }
    if (message.action === "startOAuthAutoFlow" || message.action === "completeOAuthSession") {
      if (actionInFlight.current === (message.action === "startOAuthAutoFlow" ? "start" : "complete")) actionInFlight.current = undefined;
      actionRequestIds.current[message.action === "startOAuthAutoFlow" ? "start" : "complete"] = undefined;
    }
    if (message.action === "prepareOAuthSession") {
      actionInFlight.current = undefined;
      actionRequestIds.current.prepare = undefined;
      const session = message.status === "completed" ? message.payload?.oauthSession : undefined;
      if (session) {
        actionInFlight.current = "start";
        actionRequestIds.current.start = params.sendAction("startOAuthAutoFlow", undefined, { oauthSessionId: session.sessionId });
      }
    }
    setOauthState(reduced.next);
    return {
      handled: true,
      shouldCloseModal: reduced.shouldCloseModal
    };
  };

  const applyAuthorized = (oauthSessionId: string): boolean => {
    const reduced = reduceOAuthAuthorized(oauthState, oauthSessionId);
    if (!reduced.matched) return false;
    actionInFlight.current = undefined;
    actionRequestIds.current = {};
    oauthCopyRequest.current = undefined;
    setOauthState(reduced.next);
    return true;
  };

  return {
    oauthSession: oauthState.oauthSession,
    oauthCallbackUrl: oauthState.oauthCallbackUrl,
    oauthError: oauthState.oauthError,
    oauthFlowStarted: oauthState.oauthFlowStarted,
    cancelSession,
    reset,
    handlePrepareOauthLink,
    handleCopyOauthLink,
    handleStartOAuthAutoFlow,
    handleCompleteOAuth,
    applyActionResult,
    applyAuthorized,
    setOauthCallbackUrl: (value: string) => {
      setOauthState((current) => ({ ...current, oauthCallbackUrl: value }));
    }
  };
}

export function resolveOAuthCopyActionOutcome(
  message: Extract<DashboardHostMessage, { type: "dashboard:action-result" }>,
  copyPending: boolean
): "copied" | "failed" | undefined {
  if (!copyPending || message.action !== "copyText") return undefined;
  return message.status === "completed" ? "copied" : "failed";
}

export function openOAuthAuthorizationWindow(authUrl: string): boolean {
  let popup: Window | null = null;
  try {
    const url = new URL(authUrl);
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) || url.username || url.password) return false;
    popup = window.open("about:blank", "_blank");
    if (!popup) return false;
    popup.opener = null;
    popup.location.replace(url.href);
    return true;
  } catch {
    popup?.close();
    return false;
  }
}

export async function copyOAuthAuthorizationLink(authUrl: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(authUrl);
    return true;
  } catch {
    return false;
  }
}
