import { useRef, useState } from "preact/hooks";
import type { DashboardHostMessage, DashboardNotice } from "../../src/domain/dashboard/types";
import type { SendAction } from "./hookTypes";
import { useOAuthSessionModal } from "./oauthSessionHook";
import { useSharedImportModal } from "./sharedImportHook";

export function useAccountSessionModal(params: {
  sendAction: SendAction;
  importJsonFileReadError: string;
  showCopyFeedback: (key: string) => void;
  openAuthorizationInClient: boolean;
}) {
  const [addAccountModalOpen, setAddAccountModalOpen] = useState(false);
  const [addAccountTab, setAddAccountTab] = useState<"oauth" | "import">("oauth");
  const [reauthorizeEmail, setReauthorizeEmail] = useState<string>();
  const [confirmCancelOauthOpen, setConfirmCancelOauthOpen] = useState(false);
  const [importRecoveryMode, setImportRecoveryMode] = useState(false);
  const [currentImportFeedback, setCurrentImportFeedback] = useState<DashboardNotice>();
  const [currentImportFinished, setCurrentImportFinished] = useState(false);
  const currentImportRequest = useRef<string>();
  const oauthPrepareAccountId = useRef<string | undefined>(undefined);
  const oauth = useOAuthSessionModal({
    sendAction: params.sendAction,
    showCopyFeedback: params.showCopyFeedback,
    openAuthorizationInClient: params.openAuthorizationInClient,
    getPrepareAccountId: () => oauthPrepareAccountId.current
  });
  const sharedImport = useSharedImportModal({
    sendAction: params.sendAction,
    importJsonFileReadError: params.importJsonFileReadError
  });

  const performCloseAddAccountModal = (): void => {
    oauth.cancelSession();
    oauthPrepareAccountId.current = undefined;
    setAddAccountModalOpen(false);
    setReauthorizeEmail(undefined);
    setImportRecoveryMode(false);
    setAddAccountTab("oauth");
    resetImports();
  };

  const resetImports = (): void => {
    currentImportRequest.current = undefined;
    setCurrentImportFeedback(undefined);
    setCurrentImportFinished(false);
    sharedImport.handleImportTextChange('');
  };

  const closeAddAccountModal = (completeOAuthPending: boolean): void => {
    if (oauth.oauthSession || oauth.oauthFlowStarted || completeOAuthPending) {
      setConfirmCancelOauthOpen(true);
      return;
    }
    performCloseAddAccountModal();
  };

  const openAddAccountModal = (): void => {
    oauthPrepareAccountId.current = undefined;
    setAddAccountModalOpen(true);
    setReauthorizeEmail(undefined);
    setAddAccountTab("oauth");
    setImportRecoveryMode(false);
    oauth.cancelSession();
    resetImports();
  };

  const openReauthorizeModal = (accountId: string, email: string): void => {
    setAddAccountModalOpen(true);
    setReauthorizeEmail(email);
    setAddAccountTab("oauth");
    setImportRecoveryMode(false);
    oauth.cancelSession();
    resetImports();
    oauthPrepareAccountId.current = accountId;
  };

  const openRecoveryImportModal = (): void => {
    oauthPrepareAccountId.current = undefined;
    setAddAccountModalOpen(true);
    setReauthorizeEmail(undefined);
    setAddAccountTab("import");
    setImportRecoveryMode(true);
    oauth.cancelSession();
    resetImports();
  };

  const openImportModal = (): void => {
    oauthPrepareAccountId.current = undefined;
    setAddAccountModalOpen(true);
    setReauthorizeEmail(undefined);
    setAddAccountTab("import");
    setImportRecoveryMode(false);
    oauth.cancelSession();
    resetImports();
  };

  const applyActionResult = (message: Extract<DashboardHostMessage, { type: "dashboard:action-result" }>): boolean => {
    if (message.action === 'importCurrent' && message.requestId === currentImportRequest.current) {
      currentImportRequest.current = undefined;
      setCurrentImportFinished(message.status === 'completed');
      setCurrentImportFeedback(message.status === 'completed'
        ? message.payload?.notice ?? { level: 'info', message: 'Current sign-in imported.' }
        : { level: message.status === 'cancelled' ? 'warning' : 'error', message: message.error ?? 'Import was not confirmed. Refresh the account list before retrying.' });
      return true;
    }
    const oauthResult = oauth.applyActionResult(message);
    if (oauthResult.handled) {
      if (oauthResult.shouldCloseModal) {
        setAddAccountModalOpen(false);
        setReauthorizeEmail(undefined);
        setAddAccountTab("oauth");
        setImportRecoveryMode(false);
      }
      return true;
    }
    return sharedImport.applyActionResult(message);
  };

  const applyOAuthAuthorized = (oauthSessionId: string): boolean => {
    if (!oauth.applyAuthorized(oauthSessionId)) return false;
    oauthPrepareAccountId.current = undefined;
    setAddAccountModalOpen(false);
    setReauthorizeEmail(undefined);
    setConfirmCancelOauthOpen(false);
    setAddAccountTab("oauth");
    setImportRecoveryMode(false);
    return true;
  };

  const handleEscape = (completeOAuthPending: boolean): boolean => {
    if (!addAccountModalOpen) {
      return false;
    }
    closeAddAccountModal(completeOAuthPending);
    return true;
  };

  return {
    addAccountModalOpen,
    addAccountTab,
    reauthorizeEmail,
    oauthSession: oauth.oauthSession,
    oauthCallbackUrl: oauth.oauthCallbackUrl,
    oauthError: oauth.oauthError,
    importJsonText: sharedImport.importJsonText,
    importJsonError: sharedImport.importJsonError,
    importResult: sharedImport.importResult,
    importRecoveryMode,
    confirmCancelOauthOpen,
    openAddAccountModal,
    openReauthorizeModal,
    openRecoveryImportModal,
    openImportModal,
    currentImportFeedback,
    currentImportFinished,
    handleImportCurrent: () => {
      if (currentImportRequest.current) return;
      setCurrentImportFeedback(undefined);
      currentImportRequest.current = params.sendAction('importCurrent');
    },
    resetAccountOAuth: oauth.cancelSession,
    handlePrepareOauthLink: oauth.handlePrepareOauthLink,
    handleCopyOauthLink: oauth.handleCopyOauthLink,
    handleStartOAuthAutoFlow: oauth.handleStartOAuthAutoFlow,
    handleCompleteOAuth: oauth.handleCompleteOAuth,
    handleImportFileSelected: sharedImport.handleImportFileSelected,
    importFileReady: sharedImport.importFileReady,
    handleSubmitImport: () => sharedImport.handleSubmitImport(importRecoveryMode),
    applyActionResult,
    applyOAuthAuthorized,
    handleEscape,
    closeAddAccountModal,
    closeConfirmCancelOauth: () => setConfirmCancelOauthOpen(false),
    confirmCancelOauth: () => {
      setConfirmCancelOauthOpen(false);
      performCloseAddAccountModal();
    },
    setOauthCallbackUrl: oauth.setOauthCallbackUrl
  };
}
