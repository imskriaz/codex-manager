import type { AccountFilter } from './preferences';
import type { UserWorkspaceNavigation } from './userWorkspacePages';
import { bindLocalFolderConnections, selectLocalFolderProject, setWorkspaceFileLimitMb } from './localFolderConnection';
import { retainOfflineAccounts } from './offlinePolicy';
import { API_VIEW_PATHS, apiViewFromPath } from '../../src/domain/dashboard/apiRoutes';
import { retainConfirmedValue } from '../../src/domain/confirmedSnapshot';
import { sessionFailureMessage } from '../../src/domain/sessionFailure';
import { WorkspaceMenu } from './workspaceMenu';
import { getAccountShortcut } from './accountShortcuts';
import { dashboardPageTitle } from './pageTitle';
import { codexModelLabel } from "./helpers";
import { isCodexSessionAccess } from '../../src/domain/codexSessionAccess';
import { codexPromptKey } from "./codexSessionPrompts";
import { useCodexSessionPrompts } from "./codexSessionPromptHook";
import { CodexSessionRequest } from "./codexSessionRequest";
import { useAnchoredPopover } from './anchoredPopover';
import { SessionQueueControl } from './sessionQueueControl';
import { SystemLogConsole } from "./systemLogConsole";
import { ClearLogsButton } from "./clearLogsButton";
import { useTokenHistoryRefresh } from "./tokenHistoryRefresh";
import { render } from "preact";
import { BrowserNotifications } from "./browserNotifications";
import { createPortal } from "preact/compat";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import packageJson from "../../package.json";
import { emptyWorkspaceTerminalActivity, reduceWorkspaceTerminalActivity } from "../../src/domain/workspaceTerminalActivity";
import type {
  DashboardAccountViewModel,
  DashboardActionName,
  DashboardActionPayload,
  DashboardCliComposerConfig,
  DashboardCodexSessionLiveState,
  DashboardCliSessionMessage,
  DashboardCliSessionSummary,
  DashboardHostMessage,
  DashboardNotice,
  DashboardPeerView,
  DashboardUsageGraphData,
  DashboardWorkspaceEnvironment,
  DashboardWorkspaceGitRequest,
  DashboardWorkspaceFile,
  DashboardWorkspaceFileEntry,
  DashboardWorkspaceTerminalInfo
} from "../../src/domain/dashboard/types";
import { createAutoQueuePolicy, type AutoQueuePolicy } from "../../src/domain/autoQueuePolicy";
import { BatchSelectionBar, OverviewSection, RecoveryPanel } from "./components";
import { isAutomaticRequest, postMessageToHost } from "./host";
import {
  compareDashboardAutoQueueAccounts,
  sortDashboardAutoQueueAccounts,
  compareDashboardQuotaBalance,
  compareDashboardDateAdded,
  compareDashboardLastUsed,
  filterAccounts,
  hasDashboardQuotaRemaining,
  isDashboardAccountOutOfQuota,
  sortWithQueuedAccount
} from "./accountSorting";
import {
  countAccountEnablement,
  getSensitiveDisplayValue,
  isAccountAttention,
  isAccountClaimedByAnotherDevice,
  normalizeThresholds,
  resolveBrandSubtitle,
  resolveOverviewAccount,
  shouldShowAccountCountFilter
} from "./helpers";
import { useDashboardActions, useDashboardHostSync, useDashboardModals } from "./hooks";
import {
  CodexSessionsIcon,
  EyeIcon,
  EyeOffIcon,
  GridViewIcon,
  InfoIcon,
  SearchIcon,
  SortIcon,
  MetricIcon,
  TagIcon,
  TableViewIcon,
  renderRefreshIcon
} from "./icons";
import {
  AboutModal,
  AccountInfoModal,
  AccountTagsModal,
  TagManagerModal,
  CliSessionsPage,
  ConfirmCancelOauthModal,
  SettingsOverlay,
  ShareTokenModal,
  ApiWorkspace
} from "./panels";
import { AddAccountModal } from './addAccountFlow';
import { SavedAccountCard } from "./savedAccountCard";
import { createInitialState, reducer, visibleDashboardSnapshot } from "./state";
import { resolveDashboardThemeFromMedia } from "./theme";
import { createDashboardToastController, scheduleDashboardToastDismiss, type DashboardToast, type DashboardLocalNotice } from "./toast";
import { useSessionQuestionNotifications } from './sessionQuestionNotifications';
import { BrowserActionModal, type BrowserActionRequest } from "./browserActionModal";
import { OnboardingModal, type OnboardingStep } from "./onboardingModal";
import { DonationDetails } from "./donationDetails";
import { ModalShell } from "./primitives";
import { onboardingFailureMessage } from "./onboardingFeedback";
import { classifyCliSessionListResult } from "./cliSessionListResult";
import { formatSessionReadError, noticeFromActionResult } from "./actionFeedback";
import { buildCliSessionPath, cliSessionTargetFromLocation, cliSessionTargetKey, sameCliSessionTarget, type CliSessionTarget } from "./cliSessionRoute";
import { canRunAccountOnThisPc } from "./accountRunPolicy";
import { loadUiPreferences, saveUiPreferences, type UiPreferences } from "./preferences";
import { AutoResumeIcon, formatElapsed, projectDisplayName, type CliSessionFeedback } from "./cliSessionsModal";
import { isCodexSessionInspectionNotice, isCodexQuotaInterruption, filterCliSessionsBySection, isCodexSessionRunningForDisplay, mergeDashboardPeers, showsCodexSessionAutoResume } from "../../src/domain/codexSessionState";
import type { CliSubmissionResult } from "./cliSessionComposerState";
import { acceptCliLiveState, combineCliLiveMessages, hasCurrentCliLiveHistory, isCliTurnActive, reconcileCliSessionStatus, reconcileCliSessionStatuses } from "./cliSessionLiveState";
import { prependCliHistory, refreshCliHistory, type CliHistorySnapshot } from "./cliSessionHistory";
import {
  bindBrowserCacheSystem,
  invalidateCliHistoryCache,
  invalidateCliSessionCache,
  mergeCachedCliSession,
  mergeConfirmedCliSession,
  mergeCachedCliSessions,
  readCliSessionListCache,
  peekCliSessionListCache,
  peekCliHistoryCache,
  peekCliSessionMessagesCache,
  readCliSessionMessagesCache,
  readCliHistoryCache,
  readDashboardStateCache,
  readDashboardAccountsCache,
  scopeDashboardAccounts,
  writeDashboardStateCache,
  writeCliSessionListCache,
  writeCliHistoryCache,
  writeCliSessionMessagesCache
} from "./cliSessionCache";
import { clampWebviewZoom, nextWebviewZoom, readWebviewZoom, WEBVIEW_ZOOM_STORAGE_KEY } from "./webviewZoom";
import {deferredPanel} from './deferredPanel';
const TaskBoard=deferredPanel<Parameters<typeof import('./taskBoard').TaskBoard>[0]>(()=>import('./taskBoard').then(module=>({default:module.TaskBoard})),'task board',props=>props.active!==false);
import { scheduleDashboardReopen } from "./reopenView";
import { initializePublicMessages } from './publicMessages';
import { isAccountTagResult, isAccountTagUpdate } from '../../src/domain/accountTags';
import { ConnectionRecovery, receiveReload, reconcileReloads, reloadStage, type Reloads, type ConnectionStage } from './connectionRecovery';


const ACCOUNT_SORT_STORAGE_KEY = "codexManager.dashboardAccountSort.v3";
type AccountSort =
  | "auto-queue"
  | "quota"
  | "time-left"
  | "login-date"
  | "date-added"
  | "account-type"
  | "subscription-expiry"
  | "email"
  | "last-refresh"
  | "last-used"
  | "status";
type MetricPriority = string;

// Reset time is the most useful default for the saved-account cards: accounts
// whose quota window expires sooner are surfaced first. Users can still choose
// Auto queue when they want eligibility and reset-aware prioritisation.
const DEFAULT_ACCOUNT_SORT: AccountSort = "time-left";

function isCliSessionsPath(pathname: string): boolean {
  return pathname === "/workspace" || Boolean(cliSessionTargetFromLocation(pathname, ""));
}

function hasBrowserWorkspaceShell(pathname: string): boolean {
  return pathname === "/" || pathname === "/tasks" || apiViewFromPath(pathname) !== undefined || isCliSessionsPath(pathname);
}

function getCliSessionIdFromPath(pathname: string): string | undefined {
  return cliSessionTargetFromLocation(pathname, "")?.id;
}

function navigateDashboardPath(path: string, setPath: (value: string) => void): void {
  if (document.documentElement.dataset["dashboardHost"] === "vscode-workspace") { setPath(new URL(path, "https://workspace.local").pathname); return; }
  const url = new URL(path, window.location.origin);
  if (window.location.pathname !== url.pathname || window.location.search !== url.search) {
    window.history.pushState({}, "", `${url.pathname}${url.search}`);
  }
  setPath(url.pathname);
}

function replaceDashboardPath(path: string, setPath: (value: string) => void): void {
  const url = new URL(path, window.location.origin);
  if (window.location.pathname !== url.pathname || window.location.search !== url.search) {
    window.history.replaceState({}, "", `${url.pathname}${url.search}`);
  }
  setPath(url.pathname);
}

function isAccountSort(value: string | null): value is AccountSort {
  return (
    value === "auto-queue" ||
    value === "quota" ||
    value === "time-left" ||
    value === "login-date" ||
    value === "date-added" ||
    value === "account-type" ||
    value === "subscription-expiry" ||
    value === "email" ||
    value === "last-refresh" ||
    value === "last-used" ||
    value === "status"
  );
}

function App() {
  const isBrowserDashboard = document.documentElement.dataset["dashboardHost"] === "browser";
  const isNativeWorkspace = document.documentElement.dataset["dashboardHost"] === "vscode-workspace";
  const isWorkspaceHost = isBrowserDashboard || isNativeWorkspace;
  const [webviewZoom, setWebviewZoom] = useState(() => readWebviewZoom());
  useEffect(() => {
    if (isBrowserDashboard) return;
    const body = document.body;
    const onWheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.deltaY === 0) return;
      event.preventDefault();
      setWebviewZoom((current) => nextWebviewZoom(current, event.deltaY));
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key !== "0") return;
      event.preventDefault();
      setWebviewZoom(1);
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      body.style.zoom = "";
    };
  }, [isBrowserDashboard]);
  useEffect(() => {
    const value = clampWebviewZoom(webviewZoom);
    document.body.style.zoom = String(value);
    document.documentElement.style.setProperty('--dashboard-zoom', String(value));
    try { window.localStorage.setItem(WEBVIEW_ZOOM_STORAGE_KEY, String(value)); } catch { /* optional persistence */ }
  }, [isBrowserDashboard, webviewZoom]);
  const [state, dispatch] = useReducer(reducer, undefined, createInitialState);
  const [initialSettingsSection] = useState(() => isBrowserDashboard ? new URLSearchParams(window.location.search).get("settings") ?? undefined : undefined);
  useEffect(() => {
    if (initialSettingsSection) dispatch({ type: "open-settings" });
  }, [initialSettingsSection]);
  const [userWorkspaceNavigation,setUserWorkspaceNavigation]=useState<UserWorkspaceNavigation>();
  const [aboutOpen, setAboutOpen] = useState(false);
  const [donationOpen, setDonationOpen] = useState(false);
  const [apiToken, setApiToken] = useState<string>();
  const [apiTokenId, setApiTokenId] = useState<string>();
  const [apiNotice, setApiNotice] = useState<string>();
  const [syncNotice, setSyncNotice] = useState<DashboardLocalNotice>();
  const [apiProxy, setApiProxy] = useState<import('../../src/domain/dashboard/apiProxy').ApiProxySnapshot>();
  const [apiError,setApiError]=useState<string>(), [apiUncertain,setApiUncertain]=useState(false);
  const [apiProjects,setApiProjects]=useState<import('../../src/domain/dashboard/types').DashboardCliProject[]>([]);
  const apiRequests=useRef<{list?:string;mutation?:string}>({});
  const apiUncertainRef=useRef(false);

  const [apiTokens, setApiTokens] = useState<import('../../src/domain/dashboard/apiActions').DashboardApiToken[]>([]);
  const [dashboardTarget, setDashboardTarget] = useState<HTMLElement | null>(null);
  const [accountCenterView, setAccountCenterView] = useState<'cards' | 'list'>('cards');
  const [accountSort, setAccountSort] = useState<AccountSort>(() => {
    try {
      const stored = window.localStorage.getItem(ACCOUNT_SORT_STORAGE_KEY);
      if (stored === "balance-desc") return "quota";
      if (stored === "next-reset") return "time-left";
      if (stored === "name") return "email";
      return isAccountSort(stored) ? stored : DEFAULT_ACCOUNT_SORT;
    } catch {
      return DEFAULT_ACCOUNT_SORT;
    }
  });
  const [uiPreferences, setUiPreferences] = useState<UiPreferences>(loadUiPreferences);
  const [shareExportCount, setShareExportCount] = useState(0);
  const [usageGraphData, setUsageGraphData] = useState<DashboardUsageGraphData>();
  const [usageGraphError, setUsageGraphError] = useState<string>();
  const [usageGraphVersion, setUsageGraphVersion] = useState(0);
  const usageGraphRequestRef = useRef<string>();
  const usageGraphSourceRef = useRef<string>();
  const usageGraphDataSourceRef = useRef<string>();
  const [accountInfo, setAccountInfo] = useState<{ id: string; deviceId?: string }>();
  const [taskTitleItem, setTaskTitleItem] = useState<string>();
  const [browserPath, setBrowserPath] = useState(() => isNativeWorkspace ? "/workspace" : isBrowserDashboard ? window.location.pathname : "/");
  const apiView = apiViewFromPath(browserPath);
  const apiTokenOpen = apiView !== undefined;
  useEffect(() => { if (!apiTokenOpen) { setApiToken(undefined); setApiTokenId(undefined); setApiNotice(undefined); } }, [apiTokenOpen, apiToken, apiTokenId, apiNotice]);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingStep, setOnboardingStep] = useState<OnboardingStep>("agreement");
  const [onboardingBusy, setOnboardingBusy] = useState(false);
  const [onboardingError, setOnboardingError] = useState<string>();
  const [currentAuthEmail, setCurrentAuthEmail] = useState<string>();
  const [currentAuthAlreadyAdded, setCurrentAuthAlreadyAdded] = useState(false);
  const [onboardingImportCompleted, setOnboardingImportCompleted] = useState(false);
  const onboardingPendingRef = useRef<Set<DashboardActionName>>(new Set());
  const onboardingVisibilityResolvedRef = useRef(false);
  const switchPopoverAnchor = useRef<DOMRect>();
  const [browserActionRequest, setBrowserActionRequest] = useState<BrowserActionRequest>();
  const resetCreditRequests = useRef(new Map<string, { accountId: string; targetDeviceId?: string }>());
  const [tagEditor, setTagEditor] = useState<{ account: DashboardAccountViewModel; targetDeviceId?: string; initialTags?: string[] }>();
  const tagDrafts = useRef(new Map<string, string[]>());
  const tagRequests = useRef(new Map<string, { accountId: string; deviceId?: string }>());
  const [tagManager, setTagManager] = useState<{ deviceId?: string }>();
  const tagManagementRequests = useRef(new Map<string, { deviceId?: string }>());
  const [cliSessions, setCliSessionsState] = useState<DashboardCliSessionSummary[]>([]);
  const [agentMessages, setAgentMessages] = useState<Record<string, { messages?: DashboardCliSessionMessage[]; error?: string; loading?: boolean }>>({});
  const messageRequests = useRef(new Map<string, CliSessionTarget & { owner?: string; before?: string }>());
  const cliListRequestTargets = useRef(new Map<string, string | undefined>());
  const cliListRequestRevisions = useRef(new Map<string, number>());
  const cliListViewTarget = useRef<string>();
  const peerAccountsRevision = useRef(new Map<string, number>());
  const optimisticSessions = useRef(new Map<string, { session: DashboardCliSessionSummary; action: DashboardActionName; title?: string }>());
  const setCliSessions = useCallback((update: DashboardCliSessionSummary[] | ((current: DashboardCliSessionSummary[]) => DashboardCliSessionSummary[])) => {
    setCliSessionsState(current => {
      let sessions = typeof update === "function" ? update(current) : update;
      for (const { session: target, action, title } of optimisticSessions.current.values()) {
        sessions = action === 'deleteCodexCliSession' ? sessions.filter(session => !sameCliSessionTarget(session, target))
          : sessions.map(session => sameCliSessionTarget(session, target) ? action === 'renameCodexCliSession' ? { ...session, title: title! } : { ...session, archived: action === 'archiveCodexCliSession' } : session);
      }
      return sessions.filter(session => session.deviceId === cliListViewTarget.current);
    });
  }, []);
  const finishOptimisticSession = (requestId: string, restore: boolean): void => {
    const pending = optimisticSessions.current.get(requestId);
    optimisticSessions.current.delete(requestId);
    if (restore && pending) {
      const previous = pending.action === 'renameCodexCliSession' ? { title: pending.session.title } : { archived: pending.session.archived };
      setCliSessions(current => {
        const existing = current.find(session => sameCliSessionTarget(session, pending.session));
        return [...current.filter(session => !sameCliSessionTarget(session, pending.session)), existing ? { ...existing, ...previous } : pending.session];
      });
      setSelectedCliSession(current => current && sameCliSessionTarget(current, pending.session) ? { ...current, ...previous } : current);
    }
  };
  const messageRequestStreams = useRef(new Map<string, string | undefined>());
  const historicalStreams = useRef(new Set<string>());
  const turnRequests = useRef(new Map<string, CliSessionTarget>());
  const steerRequests = useRef(new Set<string>());
  const sessionActionRequests = useRef(new Map<string, CliSessionTarget>());
  const messageViewRevision = useRef(0);
  const confirmedHistoryVersions = useRef(new Map<string, string>());
  const liveSessionListReceived = useRef(false);
  const agentRequests = useRef(new Map<string, string>());
  const [cliSessionMessages, setCliSessionMessages] = useState<DashboardCliSessionMessage[]>([]);
  type HistoryView = CliHistorySnapshot & { view: string };
  const [cliHistoryPage, renderCliHistoryPage] = useState<HistoryView>();
  const currentCliHistory = useRef<HistoryView>();
  const setCliHistoryPage = useCallback((next?: HistoryView) => {
    currentCliHistory.current = next;
    renderCliHistoryPage(next);
  }, []);
  const [cliLiveStates, setCliLiveStates] = useState<Record<string, DashboardCodexSessionLiveState>>({});
  const cliLiveStatesRef = useRef<Record<string, DashboardCodexSessionLiveState>>({});
  const liveAuthority = useRef(new Set<string>());
  const [submissionResults, setSubmissionResults] = useState<CliSubmissionResult[]>([]);
  const recordSubmissionResult = (requestId: string, status: CliSubmissionResult["status"], message?: string, fileRevision?: string, session?: CliSubmissionResult["session"], messages?: DashboardCliSessionMessage[]) =>
    setSubmissionResults((current) => [...current.filter((result) => result.requestId !== requestId), { requestId, status, message, fileRevision, session, messages }].slice(-128));
  const workspaceScopeRef = useRef<string>();
  const workspaceGeneration = useRef(0);
  const workspaceRequests = useRef(new Map<string, { scope: string; generation: number; family: string; action: DashboardActionName; fileContent?: string }>());
  const latestWorkspaceRequests = useRef(new Map<string, string>());
  const acceptLiveSnapshot = (live: DashboardCodexSessionLiveState, replay = false): boolean => {
    if (live.deviceId !== cliListViewTarget.current) return false;
    const key = cliSessionTargetKey({ id: live.sessionId, deviceId: live.deviceId });
    const previous = cliLiveStatesRef.current[key];
    const duplicateReplay = replay && previous?.streamId === live.streamId && previous.sequence === live.sequence && previous.status === live.status;
    if (duplicateReplay || acceptCliLiveState(previous, live)) {
      if (!duplicateReplay) {
        const next = { ...cliLiveStatesRef.current, [key]: live };
        cliLiveStatesRef.current = Object.keys(next).length > 30 ? Object.fromEntries(Object.entries(next).sort((a, b) => b[1].updatedAt - a[1].updatedAt).slice(0, 30)) : next;
        setCliLiveStates(cliLiveStatesRef.current);
      }
      // Realtime snapshots are authoritative for the visible running marker.
      // The session index can lag behind the stream by one refresh tick.
      const patchSession = (session: DashboardCliSessionSummary): DashboardCliSessionSummary =>
        reconcileCliSessionStatus(session, cliLiveStatesRef.current);
      setCliSessions((sessions) => reconcileCliSessionStatuses(sessions, cliLiveStatesRef.current));
      setSelectedCliSession((session) => session ? patchSession(session) : session);
      liveAuthority.current.add(key);
      return true;
    }
    return false;
  };
  const [selectedCliSession, setSelectedCliSessionState] = useState<DashboardCliSessionSummary>();
  const [focusCodexRequestKey, setFocusCodexRequestKey] = useState<string>();
  const [questionToOpen, setQuestionToOpen] = useState<{ id: string; target: CliSessionTarget }>();
  const setSelectedCliSession = useCallback((update: DashboardCliSessionSummary | undefined | ((current: DashboardCliSessionSummary | undefined) => DashboardCliSessionSummary | undefined)) => {
    setSelectedCliSessionState(current => {
      let next = typeof update === 'function' ? update(current) : update;
      for (const pending of optimisticSessions.current.values()) if (next && pending.action === 'renameCodexCliSession' && sameCliSessionTarget(next, pending.session)) next = { ...next, title: pending.title! };
      return next;
    });
  }, []);
  const [selectedPeerId, setSelectedPeerId] = useState<string>(() => isBrowserDashboard ? new URLSearchParams(window.location.search).get('device') || 'local' : 'local');
  const [cliSessionsMenuOpen, setCliSessionsMenuOpen] = useState(false);
  const [cliSessionsError, setCliSessionsError] = useState<string>();
  const [cliSessionMessagesError, setCliSessionMessagesError] = useState<string>();
  const [cliComposerConfig, setCliComposerConfig] = useState<DashboardCliComposerConfig>();
  const codexPromptTimeoutRef = useRef<(requestId: string) => void>();
  const [workspaceEnvironment, setWorkspaceEnvironment] = useState<DashboardWorkspaceEnvironment>();
  const [terminalActivity, dispatchTerminalActivity] = useReducer(reduceWorkspaceTerminalActivity, emptyWorkspaceTerminalActivity);
  const terminalResults = terminalActivity.results;
  const terminalLiveOutputs = terminalActivity.outputs;
  const terminalEpochs = useRef<Record<string, string>>({});
  const [workspaceTerminals, setWorkspaceTerminals] = useState<DashboardWorkspaceTerminalInfo[]>([]);
  const [workspaceHasDrafts, setWorkspaceHasDrafts] = useState(false);
  const [workspaceReadErrors, setWorkspaceReadErrors] = useState<Record<string, string>>({});
  const [workspaceFiles, setWorkspaceFiles] = useState<DashboardWorkspaceFileEntry[]>([]);
  const [workspaceFilesByPath, setWorkspaceFilesByPath] = useState<Record<string, DashboardWorkspaceFile>>({});
  const explicitCliRefreshRef = useRef<string>();
  const selectedCliSessionRef = useRef<DashboardCliSessionSummary>();
  useEffect(() => {
    selectedCliSessionRef.current = selectedCliSession;
  }, [selectedCliSession]);
  const currentSessionTarget = (): CliSessionTarget | undefined => {
    if (!isBrowserDashboard) return selectedCliSessionRef.current;
    const route = cliSessionTargetFromLocation(window.location.pathname, window.location.search);
    return route;
  };
  const [notice, setNotice] = useState<DashboardToast>();
  const recentBrowserPushes = useRef(new Map<string, number>());
  const noticeControllerRef = useRef<ReturnType<typeof createDashboardToastController>>();
  noticeControllerRef.current ??= createDashboardToastController(setNotice);
  useEffect(() => () => noticeControllerRef.current?.dispose(), []);
  const browserPushRef = useRef<Notification>();
  const cancelBrowserPushDismissRef = useRef<() => void>();
  const browserPushGenerationRef = useRef(0);
  const closeBrowserPush = useCallback(() => {
    browserPushGenerationRef.current += 1;
    cancelBrowserPushDismissRef.current?.();
    cancelBrowserPushDismissRef.current = undefined;
    browserPushRef.current?.close();
    browserPushRef.current = undefined;
  }, []);
  useEffect(() => {
    window.addEventListener("pagehide", closeBrowserPush);
    return () => {
      window.removeEventListener("pagehide", closeBrowserPush);
      closeBrowserPush();
    };
  }, [closeBrowserPush]);
  const pushBrowserNotification = useCallback(
    (notice: DashboardNotice) => {
      const major = notice.level !== "info" || Boolean(notice.actions?.length || notice.actionPrompt);
      if (!isBrowserDashboard || !major || typeof Notification === "undefined" || ["true", "checking"].includes(document.documentElement.dataset["pushSubscribed"] ?? "")) {
        closeBrowserPush();
        return;
      }
      const source = notice.systemName?.trim() || selectedPeerId;
      const notificationKey = JSON.stringify([source, notice.notificationId ?? [notice.level, notice.message.trim().replace(/\s+/g, " ")]]);
      const now = Date.now();
      for (const [key, expiresAt] of recentBrowserPushes.current) if (expiresAt <= now) recentBrowserPushes.current.delete(key);
      if (recentBrowserPushes.current.has(notificationKey)) return;
      closeBrowserPush();
      const generation = browserPushGenerationRef.current;
      const show = () => {
        if (browserPushGenerationRef.current !== generation || Notification.permission !== "granted") return;
        try {
          const systemName = notice.systemName?.trim() || state.snapshot?.connectedPeers?.find(peer => peer.id === selectedPeerId || selectedPeerId === "local" && peer.local)?.name || (selectedPeerId === "local" ? "This system" : "Remote system");
          const notification = new Notification(`${systemName} · Codex Manager`, {
            body: notice.message,
            tag: `codex-manager-${notificationKey}`
          });
          recentBrowserPushes.current.set(notificationKey, now + (notice.notificationId ? 24 * 60 * 60_000 : 5 * 60_000));
          if (recentBrowserPushes.current.size > 256) recentBrowserPushes.current.delete(recentBrowserPushes.current.keys().next().value!);
          browserPushRef.current = notification;
          cancelBrowserPushDismissRef.current = scheduleDashboardToastDismiss(() => {
            if (browserPushRef.current !== notification) return;
            notification.close();
            browserPushRef.current = undefined;
            cancelBrowserPushDismissRef.current = undefined;
          });
          notification.onclick = () => window.focus();
        } catch {
          // The dashboard toast remains available when the browser blocks OS notifications.
        }
      };
      if (Notification.permission === "granted") {
        show();
        return;
      }
      if (Notification.permission === "denied") return;
      // Notification permission is requested only by the explicit settings control.
    },
    [closeBrowserPush, isBrowserDashboard, selectedPeerId, state.snapshot?.connectedPeers]
  );
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const logDownloadRequestRef = useRef<string>();
  const logConsoleRequestRef = useRef<string>();
  const browserDownloadsRef = useRef(new Set<string>());
  const [logConsoleOpen, setLogConsoleOpen] = useState(false);
  const [logConsoleRecords, setLogConsoleRecords] = useState<unknown[]>([]);
  const [logConsoleError, setLogConsoleError] = useState<string>();
  const [logClearNotice, setLogClearNotice] = useState<string>();
  const [logConsoleLimited, setLogConsoleLimited] = useState(false);
  const capacityHistoryClearRequest = useRef<{ requestId: string; deviceId?: string }>();
  const [capacityHistoryClearNotice, setCapacityHistoryClearNotice] = useState<{ deviceId?: string; notice: DashboardNotice }>();

  const [browserHostStage, setBrowserHostStage] = useState<Extract<DashboardHostMessage, { type: "dashboard:host-status" }>["stage"]>("connecting");
  const [browserHostStatus, setBrowserHostStatus] = useState<Extract<DashboardHostMessage, { type: "dashboard:host-status" }>>({ type: "dashboard:host-status", stage: "connecting" });
  const [browserLastSyncAt, setBrowserLastSyncAt] = useState<number>();
  const [hostReloads, setHostReloads] = useState<Reloads>({});
  const [connectionClock, setConnectionClock] = useState(Date.now());
  const connectionStartedAt = useRef(Date.now());
  const offlineNoticeMode = useRef(false);
  const [connectionIssue, setConnectionIssue] = useState<"offline" | "unreachable">();
  const connectionUnavailable = ["offline", "unreachable", "degraded", "reconnecting"].includes(browserHostStage);
  const browserOffline = browserHostStage === "offline";
  useEffect(() => {
    if (!isBrowserDashboard || realtimeConnected || browserHostStage === "degraded" || browserHostStage === "live") { setConnectionIssue(undefined); return; }
    const timer = window.setTimeout(() => setConnectionIssue(browserOffline ? "offline" : "unreachable"), 3_000);
    return () => window.clearTimeout(timer);
  }, [isBrowserDashboard, realtimeConnected, browserHostStage, browserOffline]);
  useEffect(() => {
    const timer = window.setInterval(() => setConnectionClock(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);
  const noticeRoute = useRef(browserPath); noticeRoute.current = browserPath;
  const showNotice = useCallback(
    (next: DashboardLocalNotice, showInfo = false) => {
      if (next.level === 'error' || /private app-server process/i.test(next.message)) next = { ...next, message: sessionFailureMessage(next.message, noticeRoute.current === '/tasks' ? 'Task management' : isCliSessionsPath(noticeRoute.current) ? 'Workspace' : 'Dashboard') };
      if (isCodexSessionInspectionNotice(next.message)) return;
      noticeControllerRef.current?.show(next, showInfo);
      if (next.level !== "info" && !offlineNoticeMode.current) pushBrowserNotification(next);
    },
    [pushBrowserNotification]
  );
  const showCliSessionFeedback = useCallback((feedback: CliSessionFeedback): void => {
    // Quota failures belong to the originating conversation. A global toast can
    // appear over whichever chat is open when a background turn finishes.
    if (isCodexQuotaInterruption(feedback.message) || /model.*(?:capacity|overload)|^Reconnecting(?:\.\.\.)?\s+\d+\/\d+$/i.test(feedback.message)) return;
    showNotice(feedback);
  }, [showNotice]);
  const lastTerminalNoticeAtRef = useRef<number>();
  const accountActionTimeout = useRef<(action: DashboardActionName, requestId: string) => void>();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const handleActionTimeout = useCallback(
    (action: DashboardActionName, requestId: string) => {
      accountActionTimeout.current?.(action, requestId);
      finishOptimisticSession(requestId, true);
      sessionActionRequests.current.delete(requestId);
      if (action === "syncNow") setSyncNotice({ level: "warning", message: "Sync could not be confirmed. Check the connection before retrying." });
      if (action === "respondCodexServerRequest") codexPromptTimeoutRef.current?.(requestId);
      if (['generateApiToken','editApiToken','copyApiToken','clearApiProxyLogs','listApiTokens','saveApiProxyModelMapping','revokeApiToken'].includes(action) && [apiRequests.current.list,apiRequests.current.mutation].includes(requestId)) {
        setApiError('The host did not confirm this request. Refresh keys and models before retrying.');
        if (action === 'copyApiToken') apiRequests.current.mutation = undefined;
        if (action !== 'listApiTokens' && action !== 'copyApiToken') { apiUncertainRef.current=true; setApiUncertain(true); }
      }

      if (action === "viewLogs" && logConsoleRequestRef.current === requestId) {
        logConsoleRequestRef.current = undefined;
        setLogConsoleError("Logs timed out. Saved records are still shown; retrying automatically.");
      }
      if (action === "clearLogs") setLogConsoleError("Log clearing timed out. Refresh to check the result before retrying.");
      if (action === 'clearCapacityHistory' && capacityHistoryClearRequest.current?.requestId === requestId) {
        setCapacityHistoryClearNotice({ deviceId: capacityHistoryClearRequest.current.deviceId, notice: {
          level: 'warning', message: 'The system did not confirm that the capacity log was cleared. Check the selected system before retrying.'
        } });
      }
      if (action === "getDailyUsage") tokenHistoryRefresh.finish(requestId, false, "Token refresh timed out. Saved history was kept; verify before retrying.");
      if (action === "getCodexCliSessionMessages") {
        const target = messageRequests.current.get(requestId);
        messageRequests.current.delete(requestId);
        messageRequestStreams.current.delete(requestId);
        if (sameCliSessionTarget(target, currentSessionTarget())) setCliSessionMessagesError(target?.before ? "Older history timed out. Retry loading older messages." : "Messages did not refresh in time. Try Refresh conversation.");
      }
      if (action === "getCodexSubAgentMessages") {
        const id = agentRequests.current.get(requestId);
        agentRequests.current.delete(requestId);
        if (id) setAgentMessages((current) => ({ ...current, [id]: { ...current[id], loading: false, error: "Agent messages timed out. Try Refresh." } }));
      }
      if (action === "listCodexCliSessions") {
        const target = cliListRequestTargets.current.get(requestId);
        if (cliListRequestTargets.current.has(requestId) && target === cliListViewTarget.current && latestCliListRequests.current.get(target ?? 'local') === requestId)
          setCliSessionsError("Sessions did not refresh in time. Try again.");
        cliListRequestTargets.current.delete(requestId);
        cliListRequestRevisions.current.delete(requestId);
      }
      const workspaceRequest = workspaceRequests.current.get(requestId);
      if (workspaceRequest && latestWorkspaceRequests.current.get(workspaceRequest.family) === requestId) {
        latestWorkspaceRequests.current.delete(workspaceRequest.family);
        if (workspaceRequest.scope === workspaceScopeRef.current && workspaceRequest.generation === workspaceGeneration.current && ['listWorkspaceFiles', 'readWorkspaceFile'].includes(action)) setWorkspaceReadErrors(current => ({ ...current, [workspaceRequest.family]: 'The read timed out. Saved data is kept; retry when the system is available.' }));
      }
      workspaceRequests.current.delete(requestId);
      if (["runWorkspaceTerminalCommand", "commitWorkspaceChanges", "pushWorkspaceBranch", "saveWorkspaceFile"].includes(action)) recordSubmissionResult(requestId, "failed", "The action timed out and may have completed. Your draft was kept; verify the result before retrying.");
      if (action === "listCodexCliSessions" && explicitCliRefreshRef.current === requestId) {
        explicitCliRefreshRef.current = undefined;
        showCliSessionFeedback({
          key: Date.now(),
          level: "warning",
          message: "Refreshing sessions did not finish in time. Try again."
        });
      }
      if (action === "startCodexCliSession" || action === "sendCodexCliSessionMessage" || action === "steerCodexCliSessionTurn") {
        recordSubmissionResult(requestId, "failed");
        showCliSessionFeedback({
          key: Date.now(),
          level: "warning",
          message: action === "startCodexCliSession"
            ? "Starting the Codex session timed out. Refresh sessions before trying again."
            : "The request timed out and may still be running. Your draft is saved. Refresh this session before deciding whether to send it again."
        });
      }
      if (action === "getResetCredits") {
        resetCreditRequests.current.delete(requestId);
        setBrowserActionRequest((current) => current?.kind === "confirm" && current.action === "consumeResetCredit"
          ? { ...current, resetCreditsLoading: false, resetCreditsError: "Reset availability could not be confirmed. Refresh quota before retrying." }
          : current);
      }
      if (action === 'setAccountTags' || action === 'manageAccountTag') recordSubmissionResult(requestId, 'failed', 'The tag action timed out and may have completed. Your draft is kept; check the accounts before retrying.');
      if (action === 'moveCodexCliSession') showNotice({ level: 'warning', message: 'The session move timed out and may have completed. Refresh sessions before retrying.' });
      if (action === "getUsageGraph" && usageGraphRequestRef.current === requestId) {
        usageGraphRequestRef.current = undefined;
        setUsageGraphError("Loading saved graph data timed out. Retry to query the database again.");
      }
      if (!onboardingOpen) return;
      const isPendingStep = onboardingPendingRef.current.has(action);
      const isImportStep = onboardingStep === "import" && onboardingBusy && action === "importCurrent";
      if (!isPendingStep && !isImportStep) return;
      onboardingPendingRef.current.delete(action);
      setOnboardingBusy(false);
      setOnboardingError(onboardingFailureMessage(action, "timed-out"));
    },
    [onboardingBusy, onboardingOpen, onboardingStep]
  );
  const { patchSettings, sendAction, sendSetting, isActionPending } = useDashboardActions(
    state,
    dispatch,
    showNotice,
    selectedPeerId,
    handleActionTimeout,
    !isBrowserDashboard || !connectionUnavailable,
    isBrowserDashboard ? (action, payload, requestId) => {
      const scope = workspaceRequests.current.get(requestId);
      if (scope && scope.scope === workspaceScopeRef.current && scope.generation === workspaceGeneration.current && latestWorkspaceRequests.current.get(scope.family) === requestId) {
        if (action === 'listWorkspaceFiles' && payload.workspaceFiles) {
          setWorkspaceFiles(current => current.length ? current : payload.workspaceFiles!);
          if (payload.workspaceFilesWarning) setWorkspaceReadErrors(current => ({ ...current, 'listWorkspaceFiles:': payload.workspaceFilesWarning! }));
        }
        if (action === 'readWorkspaceFile' && payload.workspaceFile) {
          const file = payload.workspaceFile;
          setWorkspaceFilesByPath(current => current[file.path] ? current : { ...current, [file.path]: file });
        }
        if (action === 'getWorkspaceEnvironment' && payload.workspaceEnvironment) setWorkspaceEnvironment(current => current ?? payload.workspaceEnvironment);
      }
      if (action === 'getUsageGraph' && requestId === usageGraphRequestRef.current && payload.usageGraph) {
        usageGraphDataSourceRef.current = usageGraphSourceRef.current;
        setUsageGraphData(payload.usageGraph);
      }
    } : undefined
  );
  const codexPrompts = useCodexSessionPrompts({
    target: currentSessionTarget(), browser: isBrowserDashboard,
    connected: !isBrowserDashboard || !["offline", "unreachable", "degraded", "reconnecting"].includes(browserHostStage),
    peers: state.snapshot?.connectedPeers, sendAction, onNotice: showNotice
  });
  useEffect(() => {
    if (!focusCodexRequestKey || !codexPrompts.active || codexPromptKey(codexPrompts.active.request) !== focusCodexRequestKey) return;
    const prompt = document.querySelector<HTMLElement>('.codex-request-dialog');
    if (!prompt) return;
    prompt.focus({ preventScroll: true });
    prompt.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setFocusCodexRequestKey(undefined);
  }, [codexPrompts.active, focusCodexRequestKey, browserPath]);
  codexPromptTimeoutRef.current = codexPrompts.timeout;
  const questionNotifications = useSessionQuestionNotifications(showNotice);
  const sendApiRequest = (action: 'generateApiToken'|'editApiToken'|'copyApiToken'|'clearApiProxyLogs'|'listApiTokens'|'saveApiProxyModelMapping'|'revokeApiToken', payload: DashboardActionPayload = {}) => {
    const mutation=action!=='listApiTokens';
    if (mutation && (apiRequests.current.mutation || apiUncertainRef.current)) return;
    setApiError(undefined);
    setApiNotice(undefined);
    if (mutation) apiRequests.current.list=undefined;
    const id=sendAction(action,undefined,{...payload,targetDeviceId:undefined,automatic:true});
    if(mutation) apiRequests.current.mutation=id; else apiRequests.current.list=id;
  };
  useEffect(() => { if (apiTokenOpen && (!isBrowserDashboard || !connectionUnavailable)) sendApiRequest('listApiTokens'); }, [apiTokenOpen,realtimeConnected,connectionUnavailable]);
  const openExternalLink = useCallback((url: string, targetDeviceId?: string): void => {
    sendAction("openExternalUrl", undefined, { url, targetDeviceId });
  }, [sendAction]);
  const handleConversationLink = (session: DashboardCliSessionSummary, action: 'copy' | 'share' | 'open') => {
    const path = buildCliSessionPath(session);
    const feedback = (level: 'info' | 'warning' | 'error', message: string) => showCliSessionFeedback({ key: Date.now(), level, message });
    if (!isBrowserDashboard) {
      sendAction('openWebDashboard', undefined, { path, targetDeviceId: undefined, ...(action === 'open' ? {} : { copyDashboardLink: true }) });
      return;
    }
    const url = new URL(path, window.location.origin).href;
    if (action === 'open') {
      const tab = window.open('', '_blank');
      if (!tab) { feedback('warning', 'Your browser blocked the new tab. Allow pop-ups or use Copy link.'); return; }
      tab.opener = null;
      tab.location.replace(url);
      feedback('info', 'Session opened in a new tab.');
      return;
    }
    if (action === 'share' && navigator.share) {
      void navigator.share({ title: session.title, url }).then(
        () => feedback('info', 'Session link shared.'),
        error => feedback(error instanceof Error && error.name === 'AbortError' ? 'warning' : 'error',
          error instanceof Error && error.name === 'AbortError' ? 'Sharing cancelled.' : 'Session link could not be shared.')
      );
      return;
    }
    void Promise.resolve().then(() => navigator.clipboard.writeText(url)).then(
      () => feedback('info', 'Session browser link copied.'),
      () => feedback('error', 'Session link could not be copied. Check browser clipboard permissions.')
    );
  };
  const tokenHistoryRefresh = useTokenHistoryRefresh(sendAction, selectedPeerId, state.snapshot?.settings.dailyTokenUsageEnabled === true);
  const snapshot = useMemo(() => visibleDashboardSnapshot(state), [state.snapshot, state.pendingActions]);
  useEffect(() => { setWorkspaceFileLimitMb(snapshot?.settings.workspaceFileLimitMb); }, [snapshot?.settings.workspaceFileLimitMb]);
  const localFolderFeedback = useRef(showNotice); localFolderFeedback.current = showNotice;
  useEffect(() => {
    if (!isBrowserDashboard || snapshot?.office?.role !== 'user' || !snapshot.office.features.includes('files')) return;
    return bindLocalFolderConnections(snapshot.office.id, notice => localFolderFeedback.current(notice));
  }, [snapshot?.office?.id, snapshot?.office?.role, snapshot?.office?.features.includes('files'), isBrowserDashboard]);
  useEffect(() => {
    if (isBrowserDashboard && snapshot?.office?.role === 'user' && snapshot.office.features.includes('files') && getCliSessionIdFromPath(browserPath) === selectedCliSession?.id) selectLocalFolderProject(cliComposerConfig?.projects?.find(project => project.localFolder && project.path === selectedCliSession?.projectPath)?.path);
    return () => selectLocalFolderProject(undefined);
  }, [browserPath, cliComposerConfig?.projects, selectedCliSession?.id, selectedCliSession?.projectPath, snapshot?.office?.id, snapshot?.office?.role, snapshot?.office?.features.includes('files'), isBrowserDashboard]);
  useEffect(()=>{
    if(snapshot?.office?.role!=="user")return;
    const receive=(event:MessageEvent<DashboardHostMessage>)=>{
      if(event.data?.type==="dashboard:notice"&&event.data.message==="Your response is ready."&&document.visibilityState==="hidden"&&"Notification" in window&&Notification.permission==="granted")new Notification("Workspace",{body:"Your response is ready."});
    };
    window.addEventListener("message",receive);return()=>window.removeEventListener("message",receive);
  },[snapshot?.office?.id]);
  useEffect(() => {
    document.documentElement.classList.toggle("office-user-theme", snapshot?.office?.role === "user");
    return () => document.documentElement.classList.remove("office-user-theme");
  }, [snapshot?.office?.role]);
  useEffect(() => {
    if (snapshot?.office?.role === "user" && isBrowserDashboard && ["/", "/tasks"].includes(browserPath)) navigateDashboardPath("/workspace", setBrowserPath);
  }, [snapshot?.office?.role, isBrowserDashboard, browserPath]);
  const localCacheSystemId = snapshot?.office?.role === "user" ? `user:${snapshot.office.id}` : snapshot?.connectedPeers?.find(peer => peer.local)?.id;
  bindBrowserCacheSystem(localCacheSystemId);
  useEffect(() => {
    if (isBrowserDashboard || !snapshot || onboardingVisibilityResolvedRef.current) {
      return;
    }
    onboardingVisibilityResolvedRef.current = true;
    let legacyComplete = false;
    try {
      legacyComplete = window.localStorage.getItem("codexManager.onboarding.v1") === "complete";
    } catch {
      // Extension globalState remains authoritative when local storage is unavailable.
    }
    if (snapshot.onboardingCompleted || legacyComplete) {
      if (!snapshot.onboardingCompleted && legacyComplete) {
        sendAction("completeOnboarding");
      }
      return;
    }
    setOnboardingOpen(true);
  }, [isBrowserDashboard, sendAction, snapshot]);
  const dashboardCacheHydratedRef = useRef(false);
  useEffect(() => {
    if (!isBrowserDashboard) return;
    let active = true;
    void readDashboardStateCache().then((cached) => {
      if (active && cached && !dashboardCacheHydratedRef.current) dispatch({ type: "snapshot", snapshot: scopeDashboardAccounts(cached, selectedPeerId === "local" ? undefined : selectedPeerId) });
      dashboardCacheHydratedRef.current = true;
    });
    return () => {
      active = false;
    };
  }, [isBrowserDashboard]);
  const refreshLogConsole = useCallback(() => {
    if (logConsoleRequestRef.current) return;
    logConsoleRequestRef.current = sendAction("viewLogs", undefined, { automatic: true });
  }, [sendAction]);
  useEffect(() => {
    if (!logConsoleOpen || !state.settingsOpen) return;
    refreshLogConsole();
    return () => { logConsoleRequestRef.current = undefined; };
  }, [logConsoleOpen, state.settingsOpen, refreshLogConsole]);
  useEffect(() => { if (!state.settingsOpen) setLogConsoleOpen(false); }, [state.settingsOpen]);
  useEffect(() => {
    setLogConsoleRecords([]); setLogConsoleError(undefined); setLogClearNotice(undefined); setLogConsoleLimited(false);
    logConsoleRequestRef.current = undefined;
  }, [selectedPeerId, snapshot?.settings.persistentLoggingEnabled]);

  const lastCliListRequestAtRef = useRef({ target: "", at: 0 });
  const latestCliListRequests = useRef(new Map<string, string>());
  const cliCatalogTarget = useRef<string>();
  const cliCatalogHost = useRef<string>();
  const cliListConnection = useRef(false);
  const openHistoryView = useRef<string>();
  const historyConnection = useRef(false);
  const lastCliRealtimeRevisionRef = useRef(new Map<string, number>());
  const lastCliMessageRequestRef = useRef<{ target: CliSessionTarget; owner?: string; at: number }>();
  const cliSessionsRef = useRef(cliSessions);
  cliSessionsRef.current = cliSessions;
  const connectedPeers = mergeDashboardPeers(snapshot?.connectedPeers ?? [], cliSessions);
  const pcOptions = snapshot?.office?.role === "user" ? [{id:"local",name:"My workspace",sessionCount:cliSessions.length,connected:!connectionUnavailable,local:true}] : connectedPeers.some(peer => peer.local) ? connectedPeers : [{ id: "local", name: "This PC", sessionCount: 0, connected: false, local: true }, ...connectedPeers];
  if (selectedPeerId !== "local" && !pcOptions.some(peer => peer.id === selectedPeerId))
    pcOptions.push({ id: selectedPeerId, name: "Remote PC", sessionCount: 0, connected: false, local: false });
  const selectedPeer = pcOptions.find((peer) => peer.id === selectedPeerId) ?? pcOptions.find((peer) => peer.local) ?? pcOptions[0];
  useEffect(() => {
    if (!isBrowserDashboard) return;
    const workspace = isCliSessionsPath(browserPath);
    const screen = state.settingsOpen ? 'Settings' : logConsoleOpen ? 'System log' : apiTokenOpen ? 'API' : aboutOpen ? 'About' : browserPath === '/tasks' ? 'Tasks' : workspace ? 'Workspace' : 'Accounts';
    const item = state.settingsOpen || logConsoleOpen || apiTokenOpen || aboutOpen ? undefined : browserPath === '/tasks' ? taskTitleItem : workspace ? selectedCliSession?.title : undefined;
    document.title = snapshot?.office?.role==='user' ? [item,cliComposerConfig?.presentation?.assistantName??snapshot.panelTitle].filter(Boolean).join(' · ') : dashboardPageTitle(workspace ? selectedCliSession?.deviceName ?? selectedPeer?.name : selectedPeer?.name, screen, item, state.privacyMode);
  }, [snapshot?.office?.role, snapshot?.panelTitle, cliComposerConfig?.presentation?.assistantName, isBrowserDashboard, browserPath, selectedPeer?.name, selectedCliSession?.deviceName, selectedCliSession?.title, taskTitleItem, state.privacyMode, state.settingsOpen, logConsoleOpen, apiTokenOpen, aboutOpen]);
  const browserPresenceTargetDeviceId = selectedPeerId === "local" || snapshot?.connectedPeers?.some(peer => peer.id === selectedPeerId && peer.local) ? undefined : selectedPeerId;
  cliListViewTarget.current = selectedPeer?.local ? undefined : selectedPeer?.id;
  const workspaceTargetDeviceId = selectedCliSession ? selectedCliSession.deviceId : selectedPeer?.local ? undefined : selectedPeer?.id;
  const requestSessionAction = (action: DashboardActionName, session: CliSessionTarget, payload?: DashboardActionPayload): string | undefined => {
    if ((action !== "cancelCodexCliSessionTurn" && [...sessionActionRequests.current.values()].some(target => sameCliSessionTarget(target, session))) || state.pendingActions.some(request => sameCliSessionTarget(sessionActionRequests.current.get(request.requestId), session) && (action !== "cancelCodexCliSessionTurn" || request.action === action))) {
      showNotice({ level: 'warning', message: 'An action for this session is still pending. Wait for its result before retrying.' });
      return undefined;
    }
    const requestId = sendAction(action, undefined, { ...payload, sessionId: session.id, targetDeviceId: session.deviceId });
    if (requestId) {
      sessionActionRequests.current.set(requestId, session);
      const previous = cliSessionsRef.current.find(item => sameCliSessionTarget(item, session)) ?? (sameCliSessionTarget(selectedCliSessionRef.current, session) ? selectedCliSessionRef.current : undefined);
      if (previous && ['renameCodexCliSession', 'archiveCodexCliSession', 'unarchiveCodexCliSession', 'deleteCodexCliSession'].includes(action)) {
        const title = action === 'renameCodexCliSession' ? payload?.text?.trim().replace(/\s+/g, ' ') : undefined;
        optimisticSessions.current.set(requestId, { session: previous, action, title });
        setCliSessions(current => current);
        if (action !== 'deleteCodexCliSession') setSelectedCliSession(current => current && sameCliSessionTarget(current, session) ? action === 'renameCodexCliSession' ? { ...current, title: title! } : { ...current, archived: action === 'archiveCodexCliSession' } : current);
      }
    }
    return requestId;
  };
  const requestCliSessions = useCallback(
    (force = false, userInitiated = false): string | undefined => {
      const now = Date.now();
      const targetDeviceId = selectedPeer?.local ? undefined : selectedPeer?.id;
      const key = targetDeviceId ?? "local";
      const latest = latestCliListRequests.current.get(key);
      if (!force && latest && cliListRequestTargets.current.has(latest)) return;
      if (!force && lastCliListRequestAtRef.current.target === key && now - lastCliListRequestAtRef.current.at < 2_000) return;
      lastCliListRequestAtRef.current = { target: key, at: now };
      const requestId = sendAction("listCodexCliSessions", undefined, { automatic: !userInitiated, targetDeviceId });
      if (requestId) {
        cliListRequestTargets.current.set(requestId, targetDeviceId);
        cliListRequestRevisions.current.set(requestId, lastCliRealtimeRevisionRef.current.get(targetDeviceId ?? localCacheSystemId ?? 'local') ?? 0);
        latestCliListRequests.current.set(key, requestId);
        if (userInitiated) explicitCliRefreshRef.current = requestId;
      }
      return requestId;
    },
    [sendAction, selectedPeer?.id, selectedPeer?.local, localCacheSystemId]
  );
  const requestCliSessionMessages = useCallback(
    (sessionId: string, targetDeviceId?: string, force = false, automatic = true, page?: DashboardActionPayload['sessionHistory']): void => {
      const target = { id: sessionId, deviceId: targetDeviceId };
      const session = cliSessionsRef.current.find(row => sameCliSessionTarget(row, target));
      if (!force && session && session.status !== 'running' &&
        confirmedHistoryVersions.current.get(cliSessionTargetKey(target)) === JSON.stringify([session.updatedAt, session.projectPath]) &&
        peekCliSessionMessagesCache(sessionId, targetDeviceId) !== undefined) return;
      const owner = targetDeviceId ?? localCacheSystemId;
      const older = page?.before !== undefined;
      if ([...messageRequests.current.values()].some(pending =>
        sameCliSessionTarget(pending, target) && pending.owner === owner && (pending.before !== undefined) === older)) return;
      const now = Date.now();
      const previous = lastCliMessageRequestRef.current;
      if (!force && previous?.owner === owner && sameCliSessionTarget(previous?.target, target) && previous && now - previous.at < 2_000) return;
      lastCliMessageRequestRef.current = { target, owner, at: now };
      const projectPath = cliSessionsRef.current.find((session) => sameCliSessionTarget(session, target))?.projectPath;
      // Older connected hosts need an explicit request for inline images.
      const sessionHistory = isBrowserDashboard
        ? { ...page, ...(targetDeviceId && targetDeviceId !== localCacheSystemId ? { includeMedia: true } : {}) }
        : undefined;
      const requestId = sendAction("getCodexCliSessionMessages", undefined, { sessionId, targetDeviceId, projectPath, automatic, ...(sessionHistory ? { sessionHistory } : {}) });
      if (requestId) {
        messageRequests.current.set(requestId, { ...target, owner, before: page?.before });
        messageRequestStreams.current.set(requestId, cliLiveStatesRef.current[cliSessionTargetKey(target)]?.streamId);
      }
    },
    [sendAction, localCacheSystemId, isBrowserDashboard]
  );
  const showCliSession = useCallback((target: CliSessionTarget, session?: DashboardCliSessionSummary, initialMessages?: DashboardCliSessionMessage[]): void => {
    const view = JSON.stringify([target.deviceId ?? localCacheSystemId, target.id]);
    if (view === openHistoryView.current && initialMessages === undefined && sameCliSessionTarget(selectedCliSessionRef.current, target)) return;
    openHistoryView.current = view;
    const selected = session ?? { ...target, title: 'Conversation', status: 'unknown' as const, statusError: 'Conversation details are still being checked.', remote: Boolean(target.deviceId) };
    selectedCliSessionRef.current = selected;
    setSelectedCliSession(reconcileCliSessionStatus(selected, cliLiveStatesRef.current));
    const history = initialMessages ? undefined : peekCliHistoryCache(target.id, target.deviceId);
    setCliSessionMessages(initialMessages ?? history?.recent ?? peekCliSessionMessagesCache(target.id, target.deviceId) ?? []);
    setCliHistoryPage(history ? { ...history, view } : undefined);
    setCliSessionMessagesError(undefined);
    const revision = ++messageViewRevision.current;
    if (history || initialMessages?.length) return;
    void readCliHistoryCache(target.id, target.deviceId).then(cached => {
      if (!cached || openHistoryView.current !== view || !sameCliSessionTarget(target, currentSessionTarget())) return;
      const current = currentCliHistory.current;
      if (revision === messageViewRevision.current) {
        setCliSessionMessages(cached.recent);
        setCliHistoryPage({ ...cached, view });
      } else if (current?.view === view && !current.older.length && current.olderThan === current.recentCursor) {
        setCliHistoryPage({ ...refreshCliHistory(cached, current.recent, { olderThan: current.recentCursor, warnings: current.warnings }), view });
      }
    });
    void readCliSessionMessagesCache(target.id, target.deviceId).then(cached => {
      if (cached && !currentCliHistory.current && revision === messageViewRevision.current && sameCliSessionTarget(target, currentSessionTarget())) setCliSessionMessages(cached);
    });
  }, [localCacheSystemId, setSelectedCliSession, setCliHistoryPage]);
  const sendWorkspaceAction: typeof sendAction = useCallback((action, accountId, payload) => {
    if (action === 'listWorkspaceFiles' || action === 'readWorkspaceFile') {
      const family = action === 'readWorkspaceFile' ? `file:${payload?.filePath ?? ''}` : 'listWorkspaceFiles:';
      const pendingId = latestWorkspaceRequests.current.get(family);
      const pending = pendingId ? workspaceRequests.current.get(pendingId) : undefined;
      if (pendingId && pending?.scope === workspaceScopeRef.current && pending?.generation === workspaceGeneration.current && pending.action === action) return pendingId;
    }
    const requestId = sendAction(action, accountId, payload);
    if (requestId && workspaceScopeRef.current && action !== 'runWorkspaceTerminalCommand') {
      const family = ['getWorkspaceEnvironment', 'commitWorkspaceChanges', 'pushWorkspaceBranch'].includes(action) ? 'environment'
        : ['readWorkspaceFile', 'saveWorkspaceFile', 'deleteWorkspaceFile'].includes(action) ? `file:${payload?.filePath ?? ''}`
          : /WorkspaceTerminal/.test(action) ? 'terminals' : `${action}:${payload?.filePath ?? ''}`;
      if (workspaceRequests.current.size >= 256) {
        const oldest = workspaceRequests.current.keys().next().value!, previous = workspaceRequests.current.get(oldest)!;
        if (latestWorkspaceRequests.current.get(previous.family) === oldest) latestWorkspaceRequests.current.delete(previous.family);
        workspaceRequests.current.delete(oldest);
      }
      workspaceRequests.current.set(requestId, { scope: workspaceScopeRef.current, generation: workspaceGeneration.current, family, action, ...(action === 'saveWorkspaceFile' ? { fileContent: payload?.fileContent } : {}) });
      latestWorkspaceRequests.current.set(family, requestId);
      if (action === 'listWorkspaceFiles' || action === 'readWorkspaceFile') setWorkspaceReadErrors(current => { const next = { ...current }; delete next[family]; return next; });
    }
    return requestId;
  }, [sendAction]);
  const isWorkspaceActionPending = (action: DashboardActionName): boolean => state.pendingActions.some(request => {
    const workspace = workspaceRequests.current.get(request.requestId);
    return request.action === action && workspace?.scope === workspaceScopeRef.current && workspace?.generation === workspaceGeneration.current;
  });
  const changeWorkspaceContext = useCallback((key: string) => {
    if (workspaceScopeRef.current === key) return;
    workspaceScopeRef.current = key;
    workspaceGeneration.current++;
    latestWorkspaceRequests.current.clear();
    setWorkspaceReadErrors({});
    setWorkspaceEnvironment(undefined); setWorkspaceFiles([]); setWorkspaceFilesByPath({}); setWorkspaceTerminals([]);
  }, []);
  const requestWorkspaceEnvironment = useCallback(
    (projectPath?: string, includeBranchDiff?: boolean, automatic = false, gitHistory?: DashboardWorkspaceGitRequest): void => {
      sendWorkspaceAction("getWorkspaceEnvironment", undefined, { sessionId: selectedCliSession?.id, projectPath: projectPath ?? selectedCliSession?.projectPath, includeBranchDiff, gitHistory, automatic, targetDeviceId: workspaceTargetDeviceId });
    },
    [sendWorkspaceAction, workspaceTargetDeviceId, selectedCliSession?.id, selectedCliSession?.projectPath]
  );
  const requestWorkspaceTerminals = useCallback((): void => {
    if (snapshot?.office?.role === "user" && !snapshot.office.features.includes("terminal")) return;
    sendWorkspaceAction("listWorkspaceTerminals", undefined, { targetDeviceId: workspaceTargetDeviceId });
  }, [sendWorkspaceAction, workspaceTargetDeviceId, snapshot?.office]);
  const modals = useDashboardModals({
    dispatch,
    sendAction,
    importJsonFileReadError: snapshot?.copy.importJsonFileReadError ?? "Failed to read JSON file.",
    onNotice: showNotice,
    onSyncNotice: setSyncNotice,
    isBrowserDashboard
  });
  accountActionTimeout.current = (action, requestId) => {
    modals.applyActionResult({ type: 'dashboard:action-result', action, requestId, status: 'failed', error: 'The host did not confirm this request. Check the account list before retrying.' });
  };
  useDashboardHostSync({
    handleHostMessage: (message) => {
      if (message.type === "dashboard:snapshot") {
        dashboardCacheHydratedRef.current = true;
        bindBrowserCacheSystem(message.state.office?.role === "user" ? `user:${message.state.office.id}` : message.state.connectedPeers?.find(peer => peer.local)?.id);
        if (isBrowserDashboard) {
          setBrowserLastSyncAt(Date.now());
          for (const id of Object.keys(message.state.peerAccounts ?? {}))
            peerAccountsRevision.current.set(id, (peerAccountsRevision.current.get(id) ?? 0) + 1);
          const scoped = scopeDashboardAccounts(retainOfflineAccounts(message.state, snapshot), cliListViewTarget.current);
          if (cliListViewTarget.current && !Object.hasOwn(message.state.peerAccounts ?? {}, cliListViewTarget.current) && snapshot?.peerAccounts?.[cliListViewTarget.current])
            scoped.peerAccounts = { [cliListViewTarget.current]: snapshot.peerAccounts[cliListViewTarget.current]! };
          void writeDashboardStateCache(scoped);
          message = { ...message, state: scoped };
        }
      }
      if (message.type === 'dashboard:notice' && message.actionPrompt) pushBrowserNotification(message);
      else modals.handleHostMessage(message);
      if (message.type === 'dashboard:action-result' && message.action === 'manageAccountTag') {
        const target = tagManagementRequests.current.get(message.requestId);
        if (target) {
          tagManagementRequests.current.delete(message.requestId);
          const result = message.payload?.tagResult;
          if (message.status === 'completed' && isAccountTagResult(result)) {
            dispatch({ type: 'account-tags', updates: result.accounts, deviceId: target.deviceId });
            recordSubmissionResult(message.requestId, result.failedCount ? 'failed' : 'completed', `${message.payload?.notice?.message ?? `${result.successCount} accounts updated; ${result.failedCount} failed or unconfirmed.`}${result.errors.length ? ` ${result.errors[0]}` : ''}`);
          } else recordSubmissionResult(message.requestId, 'failed', message.error || 'The tag action was not confirmed. Check the accounts before retrying.');
        }
      }
      if (message.type === 'dashboard:action-result' && message.action === 'setAccountTags') {
        const target = tagRequests.current.get(message.requestId);
        if (target) {
          tagRequests.current.delete(message.requestId);
          const updated = message.payload?.accountTags;
          if (message.status === 'completed' && isAccountTagUpdate(updated) && updated.accountId === target.accountId) {
            dispatch({ type: 'account-tags', updates: [updated], deviceId: target.deviceId });
            recordSubmissionResult(message.requestId, 'completed');
          } else recordSubmissionResult(message.requestId, message.status === 'cancelled' ? 'cancelled' : 'failed', message.error || 'The host did not confirm the saved tags. Your draft is kept; refresh before retrying.');
        }
      }
      if (message.type === "dashboard:action-result" && message.action === "getResetCredits") {
        const request = resetCreditRequests.current.get(message.requestId);
        if (request) {
          resetCreditRequests.current.delete(message.requestId);
          const snapshot = message.payload?.resetCredits;
          setBrowserActionRequest((current) => current?.kind === "confirm" && current.action === "consumeResetCredit" && current.accountId === request.accountId
            ? message.status === "completed" && snapshot
              ? { ...current, resetCredits: snapshot, resetCreditsLoading: false, resetCreditsError: undefined }
              : { ...current, resetCreditsLoading: false, resetCreditsError: message.error ?? "Reset availability could not be confirmed. Refresh quota before retrying." }
            : current);
        }
      }
      if (onboardingOpen && message.type === "dashboard:action-result") {
        const onboardingAction = message.action;
        if (onboardingAction === "completeOnboarding" && onboardingPendingRef.current.has(onboardingAction)) {
          onboardingPendingRef.current.delete(onboardingAction);
          setOnboardingBusy(false);
          if (message.status === "completed") {
            try {
              window.localStorage.setItem("codexManager.onboarding.v1", "complete");
            } catch {
              // The durable extension marker is authoritative.
            }
            setOnboardingOpen(false);
          } else {
            setOnboardingError(onboardingFailureMessage(onboardingAction, message.status, message.error));
          }
        }
        if (onboardingAction === "inspectCurrentAuth" && message.status === "completed") {
          setCurrentAuthEmail(message.payload?.currentAuthEmail);
          setCurrentAuthAlreadyAdded(message.payload?.currentAuthAlreadyAdded === true);
        }
        if (onboardingPendingRef.current.has(onboardingAction)) {
          if (message.status !== "completed") {
            onboardingPendingRef.current.clear();
            setOnboardingBusy(false);
            setOnboardingError(onboardingFailureMessage(onboardingAction, message.status, message.error));
          } else if (message.status === "completed") {
            onboardingPendingRef.current.delete(onboardingAction);
            if (onboardingPendingRef.current.size === 0 && onboardingStep === "setup") {
              setOnboardingBusy(false);
              setOnboardingStep("import");
              sendAction("inspectCurrentAuth");
            }
          }
        }
        if (onboardingStep === "import" && onboardingAction === "importCurrent") {
          if (message.status === "completed") {
            setOnboardingBusy(false);
            setOnboardingImportCompleted(true);
          } else {
            setOnboardingBusy(false);
            setOnboardingError(onboardingFailureMessage(onboardingAction, message.status, message.error));
          }
        }
      }
      if (message.type === "dashboard:connection") {
        setRealtimeConnected(message.connected);
        if (message.connected) noticeControllerRef.current?.connectionRestored();
        setHostReloads(current => reconcileReloads(current, [], !message.connected));
        if (!message.connected) {
          liveAuthority.current.clear();
          if ([...messageRequests.current.values()].some((target) => sameCliSessionTarget(target, currentSessionTarget()))) {
            setCliSessionMessagesError("Connection lost while loading messages. Reconnecting; use Refresh conversation if needed.");
          }
          messageRequests.current.clear();
          messageRequestStreams.current.clear();
          agentRequests.current.clear();
          setAgentMessages((current) => Object.fromEntries(Object.entries(current).map(([id, value]) => [id, value.loading ? { ...value, loading: false, error: "Connection lost while loading agent messages. Reconnecting; use Refresh if needed." } : value])));
        }
        return;
      }
      if (message.type === 'dashboard:codex-session-access' && isCodexSessionAccess(message.access)) {
        const apply = (session: DashboardCliSessionSummary) => session.id === message.sessionId && session.deviceId === message.deviceId && (session.access?.updatedAt ?? 0) <= message.access.updatedAt ? { ...session, access: message.access, sandboxMode: message.access.mode } : session;
        setCliSessions(current => current.map(apply));
        setSelectedCliSession(current => current ? apply(current) : current);
      }
      if (message.type === "dashboard:codex-session-live") {
        const accepted = acceptLiveSnapshot(message.state);
        if (accepted && !isCliTurnActive(message.state) && sameCliSessionTarget({ id: message.state.sessionId, deviceId: message.state.deviceId }, currentSessionTarget()))
          requestCliSessionMessages(message.state.sessionId, message.state.deviceId, true);
        return;
      }
      if (message.type === "dashboard:host-status") {
        setBrowserHostStatus(message);
        setBrowserHostStage(message.stage);
        if (message.stage === "live") noticeControllerRef.current?.connectionRestored();
        if (message.lastSyncAt) setBrowserLastSyncAt(message.lastSyncAt);
        return;
      }
      if (message.type === "dashboard:host-reload") {
        setHostReloads(current => receiveReload(current, message));
        return;
      }
      if (message.type === 'dashboard:action-result' && ['generateApiToken','editApiToken','copyApiToken','clearApiProxyLogs','listApiTokens','saveApiProxyModelMapping','revokeApiToken'].includes(message.action)) {
        const list=message.action==='listApiTokens', key=list?'list':'mutation';
        if (apiRequests.current[key] === message.requestId) {
          apiRequests.current[key]=undefined;
          const clearing=message.action==='clearApiProxyLogs';
          const valid=message.status==='completed' && (clearing ? Array.isArray(message.payload?.apiProxy?.requests) : Array.isArray(message.payload?.apiTokens)) && (!['generateApiToken','copyApiToken'].includes(message.action) || /^cm_[a-f0-9]{64}$/.test(message.payload?.apiToken ?? ''));
          if (valid) {
            if (!clearing) setApiTokens(message.payload!.apiTokens!);
            if (list || message.action === "saveApiProxyModelMapping") setApiProxy(message.payload?.apiProxy);
            if (clearing) { setApiProxy(current => ({ ...current, ...message.payload!.apiProxy! })); setApiNotice('Proxy request logs cleared.'); }
            if(message.payload?.apiProjects) setApiProjects(message.payload.apiProjects);
            if(list && apiUncertainRef.current) apiRequests.current.mutation=undefined;
            apiUncertainRef.current=false;setApiUncertain(false);setApiError(undefined);
            if(message.action==='copyApiToken') {setApiToken(message.payload!.apiToken);setApiTokenId(message.payload!.apiTokenId);setApiNotice('Key loaded for copying.');}
            if(message.action==='saveApiProxyModelMapping') setApiNotice('Claude gateway settings saved.');
            if(message.action==='editApiToken') setApiNotice('API key updated.');
            if(message.action==='generateApiToken') {setApiToken(message.payload!.apiToken);setApiTokenId(message.payload!.apiTokenId);setApiNotice('API key created. Copy it now.');showNotice({level:'info',message:'API token created. Copy its value now.'});}
            if(message.action==='revokeApiToken') {setApiToken(undefined);setApiTokenId(undefined);setApiNotice('API key revoked.');showNotice({level:'info',message:'API token revoked.'});}
          } else {
            setApiError(message.error ?? 'The change was not confirmed. Refresh before retrying.');
            if(!list && message.action!=='copyApiToken'){apiUncertainRef.current=true;setApiUncertain(true);}
          }
        }
      }
      if (message.type === "dashboard:notification-dismissed") {
        setBrowserActionRequest((current) =>
          (current?.kind === "notification" || current?.kind === "quotaWarning") && current.notificationId === message.notificationId ? undefined : current
        );
        return;
      }
      if (message.type === "dashboard:notice" && message.notificationId && message.actions?.length && !message.actionPrompt) {
        setBrowserActionRequest({
          kind: "notification",
          notificationId: message.notificationId,
          level: message.level,
          message: message.message,
          actions: message.actions
        });
      }
      const actionPrompt = message.type === "dashboard:action-result" ? message.payload?.actionPrompts?.[0] : message.type === "dashboard:notice" ? message.actionPrompt : undefined;
      if (actionPrompt?.kind === 'quotaWarning' && isBrowserDashboard && isCliSessionsPath(window.location.pathname) && message.type === 'dashboard:notice') {
        if (message.notificationId) postMessageToHost({ type: 'dashboard:notification-response', notificationId: message.notificationId });
        return;
      }
      if (actionPrompt?.kind === "quotaWarning" && !(isBrowserDashboard && isCliSessionsPath(window.location.pathname))) {
        setBrowserActionRequest({
          kind: "quotaWarning",
          action: "switch",
          notificationId: message.type === 'dashboard:notice' ? message.notificationId : undefined,
          targetDeviceId: actionPrompt.targetDeviceId ?? 'local',
          accountId: actionPrompt.accountId,
          switchAccountId: actionPrompt.switchAccountId,
          switchLabel: actionPrompt.switchLabel,
          resetLabel: actionPrompt.resetLabel,
          selectLabel: actionPrompt.selectLabel,
          title: "Quota warning",
          message: actionPrompt.message
        });
      }
      if (actionPrompt?.kind === "disabledActiveAccount") {
        setBrowserActionRequest({
          kind: "disabledActiveAccount",
          targetDeviceId: actionPrompt.targetDeviceId ?? 'local',
          accountId: actionPrompt.accountId,
          title: "Current account disabled",
          message: actionPrompt.message,
          unloadLabel: actionPrompt.unloadLabel,
          keepUsingLabel: actionPrompt.keepUsingLabel
        });
      }
      if (
        isBrowserDashboard &&
        message.type === "dashboard:action-result" &&
        (message.action === "switch" || message.action === "importCurrent") &&
        message.status === "completed" &&
        message.payload?.reloadRequired &&
        message.payload.reloadAccountId
      ) {
        sendAction("reloadPrompt", message.payload.reloadAccountId, { forceReload: true, automatic: true });
      }
      if (message.type === "dashboard:action-result" && message.action === "getUsageGraph" && message.requestId === usageGraphRequestRef.current) {
        usageGraphRequestRef.current = undefined;
        if (message.status === "completed" && message.payload?.usageGraph) {
          usageGraphDataSourceRef.current = usageGraphSourceRef.current;
          setUsageGraphData(message.payload.usageGraph);
          setUsageGraphError(undefined);
        } else setUsageGraphError(message.error ?? "Saved graph data could not be loaded. Retry to query the database again.");
      }
      if (message.type === "dashboard:action-result" && message.action === "viewLogs" && message.requestId === logConsoleRequestRef.current) {
        logConsoleRequestRef.current = undefined;
        if (message.status === "completed" && message.payload?.logDownload) {
          try {
            const parsed = JSON.parse(message.payload.logDownload.text) as { records?: unknown[]; limited?: boolean };
            if (!Array.isArray(parsed.records)) throw new Error("Missing log records");
            setLogConsoleRecords(parsed.records);
            setLogConsoleLimited(parsed.limited === true);
            setLogConsoleError(undefined);
          } catch { setLogConsoleError("The log response was unreadable. Retry refresh."); }
        } else setLogConsoleError(message.error ?? "No logs were returned. Retry refresh.");
      }
      if (message.type === "dashboard:action-result" && message.action === "clearUsageHistory" && message.status === "completed") {
        usageGraphRequestRef.current = undefined; setUsageGraphData(undefined); setUsageGraphVersion(current=>current+1);
      }
      if (message.type === "dashboard:action-result" && message.action === "clearLogs") {
        if (message.status === "completed") { logConsoleRequestRef.current = undefined; setLogConsoleRecords([]); setLogConsoleError(undefined); setLogClearNotice("System log cleared."); refreshLogConsole(); }
        else setLogConsoleError(message.error ?? "System log could not be cleared. Retry when storage is available.");
      }
      if (message.type === 'dashboard:action-result' && message.action === 'clearCapacityHistory' && capacityHistoryClearRequest.current?.requestId === message.requestId) {
        const { deviceId } = capacityHistoryClearRequest.current;
        capacityHistoryClearRequest.current = undefined;
        const notice = noticeFromActionResult(message);
        if (notice) setCapacityHistoryClearNotice({ deviceId, notice });
      }
      if (message.type === "dashboard:action-result" && message.action === "downloadJsonFile" && message.status === "completed" && message.payload?.fileDownload && isBrowserDashboard) {
        if (browserDownloadsRef.current.has(message.requestId)) return;
        browserDownloadsRef.current.add(message.requestId);
        if (browserDownloadsRef.current.size > 64) browserDownloadsRef.current.delete(browserDownloadsRef.current.values().next().value!);
        try { downloadInBrowser(message.payload.fileDownload); }
        catch { showNotice({ level: "error", message: "Download could not start. Retry in this browser." }); }
      }
      if (message.type === "dashboard:action-result" && message.action === "downloadLogs" && message.requestId === logDownloadRequestRef.current) {
        logDownloadRequestRef.current = undefined;
        if (message.status === "completed" && message.payload?.logDownload) {
          try {
            downloadInBrowser(message.payload.logDownload);
          } catch {
            showNotice({ level: "error", message: "Log download could not start. Retry in this browser." });
          }
        } else if (message.status === "completed" && isBrowserDashboard) {
          showNotice({ level: "warning", message: "The host returned no log download. Update the host and retry." });
        }
      }
      if (message.type === "dashboard:action-result" && message.action === "getDailyUsage" && message.accountId) {
        tokenHistoryRefresh.finish(message.requestId, message.status === "completed" && Boolean(message.payload?.dailyUsage), message.error ?? (message.status === "cancelled" ? "Refresh cancelled. Saved history was kept." : "No token history was returned. Saved history was kept."));
        if (message.status === "completed" && message.payload?.dailyUsage) {
          setUsageGraphVersion(current => current + 1);
        }
      }
      if (message.type === "dashboard:action-result" && message.action === "listCodexCliSessions") {
        const requested = cliListRequestTargets.current.has(message.requestId);
        const listTarget = cliListRequestTargets.current.get(message.requestId);
        const requestRevision = cliListRequestRevisions.current.get(message.requestId);
        cliListRequestTargets.current.delete(message.requestId);
        cliListRequestRevisions.current.delete(message.requestId);
        if (requested && latestCliListRequests.current.get(listTarget ?? "local") !== message.requestId) return;
        const currentListTarget = selectedPeer?.local ? undefined : selectedPeer?.id;
        const ownerDeviceId = message.payload?.cliSessionsDeviceId ?? listTarget;
        const appliesToSelectedSystem = ownerDeviceId === currentListTarget;
        const partialList = message.payload?.cliSessionsPartial === true || message.requestId.startsWith("realtime-peer-");
        const realtimeRevision = message.payload?.realtimeRevision;
        const revisionScope = ownerDeviceId ?? localCacheSystemId ?? 'local';
        const result = classifyCliSessionListResult(
          message.requestId,
          realtimeRevision,
          lastCliRealtimeRevisionRef.current.get(revisionScope) ?? 0,
          explicitCliRefreshRef.current,
          requestRevision
        );
        // Session revisions do not version the separately loaded model catalog.
        if (message.status === "completed" && appliesToSelectedSystem && message.payload?.cliComposerConfig) {
          cliCatalogTarget.current = currentListTarget ?? localCacheSystemId ?? "local";
          setCliComposerConfig(message.payload.cliComposerConfig);
          if (!result.apply) void writeCliSessionListCache({ sessions: cliSessionsRef.current, composerConfig: message.payload.cliComposerConfig }, ownerDeviceId);
        }
        if (!result.apply && !result.explicitRefresh) return;
        lastCliRealtimeRevisionRef.current.set(revisionScope, result.nextRealtimeRevision);
        const explicitRefresh = result.explicitRefresh;
        if (explicitRefresh) explicitCliRefreshRef.current = undefined;
        if (message.status === "completed") {
          if (result.apply) {
            if (!Array.isArray(message.payload?.cliSessions)) {
              setCliSessionsError('The session list response was incomplete. Saved sessions were kept; refresh to retry.');
              return;
            }
            if (!appliesToSelectedSystem) {
              if (!partialList) void writeCliSessionListCache({ sessions: message.payload?.cliSessions ?? [], composerConfig: message.payload?.cliComposerConfig }, ownerDeviceId);
              return;
            }
            if (appliesToSelectedSystem && !partialList) liveSessionListReceived.current = true;
            const sessions = mergeCachedCliSessions(message.payload?.cliSessions ?? [], cliSessionsRef.current, ownerDeviceId, partialList);
            setCliSessions(reconcileCliSessionStatuses(sessions, cliLiveStatesRef.current));
            if (state.snapshot?.office?.role === 'user' && !partialList && selectedCliSessionRef.current && !sessions.some(session => sameCliSessionTarget(session, selectedCliSessionRef.current))) {
              messageViewRevision.current++;
              void invalidateCliSessionCache(selectedCliSessionRef.current.id, selectedCliSessionRef.current.deviceId);
              selectedCliSessionRef.current = undefined;
              setSelectedCliSession(undefined); setCliSessionMessages([]); setCliSessionMessagesError(undefined);
              navigateDashboardPath('/workspace', setBrowserPath);
            }
            // Heartbeats can be truncated by older relays. Refresh only the visible
            // owner's catalogue; partial pushes must never confirm deletions.
            if (appliesToSelectedSystem && partialList && !connectionUnavailable && selectedPeer?.connected)
              requestCliSessions();
            if (requested) void writeCliSessionListCache({ sessions, composerConfig: message.payload?.cliComposerConfig }, listTarget);
            if (!requested && appliesToSelectedSystem && liveSessionListReceived.current)
              void writeCliSessionListCache({ sessions, composerConfig: cliComposerConfig }, currentListTarget);
            if (appliesToSelectedSystem && (explicitRefresh || !message.payload?.cliSessions?.some(session => session.status === "unknown")))
              setCliSessionsError(message.payload?.cliSessions?.some(session => session.status === "unknown") ? message.payload?.notice?.message ?? "Session running state could not be verified. Refresh before sending." : undefined);
            const routeId = getCliSessionIdFromPath(window.location.pathname);
            if (routeId) {
              const routeDevice = new URLSearchParams(window.location.search).get("device");
              const routeSession = sessions.find((session) => session.id === routeId && (routeDevice ? session.deviceId === routeDevice : !session.remote));
              if (routeSession?.archived) {
                setSelectedCliSession(reconcileCliSessionStatus(routeSession, cliLiveStatesRef.current));
                setCliSessionMessages([]);
                showCliSessionFeedback({
                  key: Date.now(),
                  level: "warning",
                  message: "This session is archived. Restore it below to continue the conversation."
                });
              } else if (routeSession) {
                if (new URLSearchParams(window.location.search).has("project")) replaceDashboardPath(buildCliSessionPath(routeSession), setBrowserPath);
                const previousRouteSession =
                  sameCliSessionTarget(selectedCliSessionRef.current, routeSession) ? selectedCliSessionRef.current : undefined;
                const sessionChanged =
                  !previousRouteSession ||
                  previousRouteSession.updatedAt !== routeSession.updatedAt ||
                  previousRouteSession.status !== routeSession.status ||
                  previousRouteSession.projectPath !== routeSession.projectPath ||
                  previousRouteSession.runningBy !== routeSession.runningBy ||
                  previousRouteSession.canStop !== routeSession.canStop || previousRouteSession.steerTurnId !== routeSession.steerTurnId;
                setSelectedCliSession(reconcileCliSessionStatus(routeSession, cliLiveStatesRef.current));
                // Refresh running history when the live stream is absent or
                // incomplete; a complete current stream already supplies it.
                const liveKey = cliSessionTargetKey(routeSession);
                const liveHistory = previousRouteSession?.projectPath === routeSession.projectPath && hasCurrentCliLiveHistory(routeSession, cliLiveStatesRef.current[liveKey], cliSessionMessages.length > 0, liveAuthority.current.has(liveKey));
                if (explicitRefresh || !liveHistory && (sessionChanged || routeSession.status === "running")) {
                  requestCliSessionMessages(routeId, routeSession.deviceId, explicitRefresh);
                }
              }
            }
          }
          if (explicitRefresh)
            showCliSessionFeedback({ key: Date.now(), ...(message.payload?.notice ?? { level: "info" as const, message: "Sessions refreshed." }) });
        } else if (appliesToSelectedSystem) {
          setCliSessionsError(message.error ?? "Sessions could not be loaded.");
          if (explicitRefresh)
            showCliSessionFeedback({
              key: Date.now(),
              level: "error",
              message: message.error ?? "Sessions could not be refreshed."
            });
        }
      }
      if (message.type === "dashboard:action-result" && message.action === "getCodexSubAgentMessages") {
        const id = agentRequests.current.get(message.requestId);
        if (message.status === 'completed' && message.payload?.cliSubAgentSession) {
          const agent = message.payload.cliSubAgentSession;
          setCliSessions(current => [...current.filter(session => !sameCliSessionTarget(session, agent)), agent]);
        }
        if (id) {
          agentRequests.current.delete(message.requestId);
          setAgentMessages((current) => ({ ...current, [id]: message.status === "completed" && Array.isArray(message.payload?.cliSubAgentMessages)
            ? { messages: message.payload.cliSubAgentMessages }
            : { ...current[id], loading: false, error: message.error ?? "Agent messages were not returned. Reopen the agent when connected to retry." } }));
        }
      }
      if (message.type === "dashboard:action-result" && message.action === "getCodexCliSessionMessages") {
        const requestedTarget = messageRequests.current.get(message.requestId);
        const requestedStream = messageRequestStreams.current.get(message.requestId);
        messageRequestStreams.current.delete(message.requestId);
        messageRequests.current.delete(message.requestId);
        if (!requestedTarget || !sameCliSessionTarget(requestedTarget, currentSessionTarget()) ||
            requestedTarget.owner !== (requestedTarget.deviceId ?? localCacheSystemId)) return;
        const view = JSON.stringify([requestedTarget.owner, requestedTarget.id]);
        if (message.payload?.cliSessionDeleted && requestedTarget) {
          messageViewRevision.current++;
          confirmedHistoryVersions.current.delete(cliSessionTargetKey(requestedTarget));
          const remaining = cliSessionsRef.current.filter(session => !sameCliSessionTarget(session, requestedTarget));
          setCliSessions(remaining);
          void invalidateCliSessionCache(requestedTarget.id, requestedTarget.deviceId);
          void writeCliSessionListCache({ sessions: remaining, composerConfig: cliComposerConfig }, requestedTarget.deviceId);
          selectedCliSessionRef.current = undefined;
          setSelectedCliSession(undefined); setCliSessionMessages([]); setCliSessionMessagesError(undefined); setCliHistoryPage(undefined);
          navigateDashboardPath('/workspace', setBrowserPath);
          return;
        }
        if (message.status === "completed") {
          if (!Array.isArray(message.payload?.cliSessionMessages)) {
            setCliSessionMessagesError('History refresh was incomplete. Confirmed messages were kept; refresh to retry.');
            return;
          }
          const history = message.payload.cliSessionHistory;
          if (requestedTarget.before !== undefined) {
            if (!history) { setCliSessionMessagesError('Older history is unavailable from this system. Saved messages were kept.'); return; }
            const current = currentCliHistory.current;
            if (current?.view !== view || current.olderThan !== requestedTarget.before) return;
            const next = prependCliHistory(current, requestedTarget.before, message.payload.cliSessionMessages, history);
            setCliHistoryPage({ ...next, view });
            void writeCliHistoryCache(requestedTarget.id, requestedTarget.deviceId, next);
            setCliSessionMessagesError(undefined);
            return;
          }
          messageViewRevision.current++;
          if (message.payload?.cliSession?.archived) {
            setSelectedCliSession(message.payload.cliSession);
            setCliSessionMessages([]);
            setCliSessionMessagesError(undefined);
            return;
          }
          if (message.payload?.cliSessionLive) {
            acceptLiveSnapshot(message.payload.cliSessionLive, true);
            if (!isCliTurnActive(message.payload.cliSessionLive)) {
              historicalStreams.current.add(message.payload.cliSessionLive.streamId);
              if (historicalStreams.current.size > 60) historicalStreams.current.delete(historicalStreams.current.values().next().value!);
            }
          }
          else if (requestedTarget) {
            const key = cliSessionTargetKey(requestedTarget);
            if (cliLiveStatesRef.current[key]?.streamId === requestedStream) {
              const previousLive = cliLiveStatesRef.current[key];
              if (previousLive && ["completed", "cancelled", "failed"].includes(previousLive.status)) {
                // Keep the bounded terminal snapshot as an ordering guard. A
                // history refresh must not let delayed running events revive it.
                historicalStreams.current.add(previousLive.streamId);
                if (historicalStreams.current.size > 60) historicalStreams.current.delete(historicalStreams.current.values().next().value!);
                liveAuthority.current.add(key);
              } else {
                liveAuthority.current.delete(key);
                const { [key]: removed, ...remaining } = cliLiveStatesRef.current;
                void removed;
                cliLiveStatesRef.current = remaining;
                setCliLiveStates(remaining);
              }
            }
          }
          if (history) {
            const current = currentCliHistory.current;
            const next = refreshCliHistory(current?.view === view ? current : undefined, message.payload.cliSessionMessages, history);
            setCliHistoryPage({ ...next, view });
          } else {
            setCliHistoryPage(undefined);
          }
          setCliSessionMessages(current => retainConfirmedValue(current, message.payload!.cliSessionMessages!));
          if (requestedTarget && message.payload?.cliSession) {
            confirmedHistoryVersions.current.set(cliSessionTargetKey(requestedTarget), JSON.stringify([message.payload.cliSession.updatedAt, message.payload.cliSession.projectPath]));
            if (confirmedHistoryVersions.current.size > 64) confirmedHistoryVersions.current.delete(confirmedHistoryVersions.current.keys().next().value!);
          }
          if (message.payload?.cliSession?.id)
            void writeCliSessionMessagesCache(message.payload.cliSession.id, message.payload?.cliSessionMessages ?? [], requestedTarget?.deviceId);
          setSelectedCliSession(
            message.payload?.cliSession
              ? reconcileCliSessionStatus(mergeCachedCliSession(message.payload.cliSession, selectedCliSession), cliLiveStatesRef.current)
              : selectedCliSession
          );
          setCliSessionMessagesError(undefined);
        } else {
          const error = message.error ?? "Session messages could not be loaded.";
          if (/archived sessions cannot be opened/i.test(error)) {
            messageViewRevision.current++;
            const routeSession = cliSessions.find(session => sameCliSessionTarget(session, requestedTarget));
            if (routeSession) setSelectedCliSession(reconcileCliSessionStatus(routeSession, cliLiveStatesRef.current));
            setCliSessionMessages([]);
            setCliSessionMessagesError(undefined);
            setCliHistoryPage(undefined);
            showCliSessionFeedback({
              key: Date.now(),
              level: "warning",
              message: "This session is archived. Restore it below to continue the conversation."
            });
          } else if (requestedTarget.before !== undefined && /transcript changed/i.test(error)) {
            if (currentCliHistory.current?.olderThan !== requestedTarget.before) return;
            messageViewRevision.current++;
            setCliHistoryPage(undefined);
            void invalidateCliHistoryCache(requestedTarget.id, requestedTarget.deviceId);
            setCliSessionMessagesError(formatSessionReadError(message.action, error));
            requestCliSessionMessages(requestedTarget.id, requestedTarget.deviceId, true);
          } else {
            setCliSessionMessagesError(formatSessionReadError(message.action, error));
          }
        }
      }
      if (message.type === "dashboard:action-result" && message.action === "sendCodexCliSessionMessage") {
        recordSubmissionResult(message.requestId, message.status === "completed" && !message.payload?.cliSession ? "failed" : message.status,
          message.error ?? (message.status === "completed" && !message.payload?.cliSession ? "The send response was incomplete. Refresh the conversation before retrying." : undefined));
        if (message.payload?.cliSessionLive) acceptLiveSnapshot(message.payload.cliSessionLive, true);
        const target = turnRequests.current.get(message.requestId);
        turnRequests.current.delete(message.requestId);
        steerRequests.current.delete(message.requestId);
        if (!target) return;
        if (message.status === "completed" && !message.payload?.cliSession) {
          if (sameCliSessionTarget(target, currentSessionTarget())) requestCliSessionMessages(target.id, target.deviceId, true);
          return;
        }
        if (!sameCliSessionTarget(target, currentSessionTarget())) {
          if (message.status === "completed") {
            if (message.payload?.cliSessions) setCliSessions((current) => reconcileCliSessionStatuses(mergeCachedCliSessions(message.payload!.cliSessions!, current, message.payload?.cliSessionsDeviceId), cliLiveStatesRef.current));
            if (message.payload?.cliSessionMessages) void writeCliSessionMessagesCache(target.id, message.payload.cliSessionMessages, target.deviceId);
          }
          return;
        }
        messageViewRevision.current++;
        if (message.status === "completed") {
          const sessions = mergeCachedCliSessions(message.payload?.cliSessions ?? cliSessions, cliSessions, message.payload?.cliSessionsDeviceId);
          setCliSessions(reconcileCliSessionStatuses(sessions, cliLiveStatesRef.current));
          if (message.payload?.cliSessionMessages && !cliHistoryPage) setCliSessionMessages(message.payload.cliSessionMessages);
          if (message.payload?.cliSession?.id) {
            if (message.payload.cliSessionMessages && !cliHistoryPage) void writeCliSessionMessagesCache(message.payload.cliSession.id, message.payload.cliSessionMessages, target.deviceId);
            void writeCliSessionListCache({
              sessions,
              composerConfig: cliComposerConfig
            }, selectedPeer?.local ? undefined : selectedPeer?.id);
          }
          setSelectedCliSession(
            message.payload?.cliSession
              ? reconcileCliSessionStatus(mergeCachedCliSession(message.payload.cliSession, selectedCliSession), cliLiveStatesRef.current)
              : selectedCliSession
          );
          setCliSessionMessagesError(undefined);
        } else {

          if (selectedCliSession) requestCliSessionMessages(selectedCliSession.id, selectedCliSession.deviceId, true);
        }
      }
      if (message.type === "dashboard:action-result" && message.action === "startCodexCliSession") {
        recordSubmissionResult(message.requestId, message.status === "completed" && !message.payload?.cliSession ? "failed" : message.status, message.error, undefined, message.payload?.cliSession, message.payload?.cliSessionMessages);
        if (message.payload?.cliSessionLive) acceptLiveSnapshot(message.payload.cliSessionLive, true);
        if (message.status === "completed" && message.payload?.cliSession) {
          const session = message.payload.cliSession;
          setCliSessions(current => reconcileCliSessionStatuses(mergeCachedCliSessions([session, ...current.filter(candidate => !sameCliSessionTarget(candidate, session))], current, message.payload?.cliSessionsDeviceId), cliLiveStatesRef.current));
          if ((session.deviceId ?? "local") === (selectedPeer?.local ? "local" : selectedPeer?.id)) setCliComposerConfig(message.payload.cliComposerConfig ?? cliComposerConfig);
          showCliSessionFeedback({
            key: Date.now(),
            level: "info",
            message: message.payload.notice?.message ?? "New Codex chat is ready."
          });
        } else {
          showCliSessionFeedback({
            key: Date.now(),
            level: "error",
            message: formatSessionReadError(message.action, message.error ?? "New Codex chat could not be started.")
          });
        }
      }
      if (message.type === "dashboard:action-result" && message.action === "steerCodexCliSessionTurn") {
        recordSubmissionResult(message.requestId, message.status, message.error);
        if (message.payload?.cliSessionLive) acceptLiveSnapshot(message.payload.cliSessionLive, true);
        const target = turnRequests.current.get(message.requestId);
        turnRequests.current.delete(message.requestId);
        steerRequests.current.delete(message.requestId);
        if (target && !sameCliSessionTarget(target, currentSessionTarget())) {
          return;
        }
        if (target) requestCliSessionMessages(target.id, target.deviceId, true);
      }
      if (message.type === "dashboard:action-result" && message.action === "cancelCodexCliSessionTurn") {
        showCliSessionFeedback({
          key: Date.now(),
          level: message.status === "completed" ? "warning" : "error",
          message:
            message.status === "completed"
              ? (message.payload?.notice?.message ?? "Stop requested. Waiting for Codex to end the turn.")
              : formatSessionReadError(message.action, message.error ?? "The turn could not be stopped.")
        });
      }
      if (message.type === 'dashboard:action-result') {
        if (message.action === 'commitWorkspaceChanges' || message.action === 'pushWorkspaceBranch') recordSubmissionResult(message.requestId, message.status, message.error ?? message.payload?.notice?.message);
        const requestedScope = workspaceRequests.current.get(message.requestId);
        if (message.action === 'saveWorkspaceFile') recordSubmissionResult(message.requestId, message.status, message.error ?? message.payload?.notice?.message,
          requestedScope?.fileContent === message.payload?.workspaceFile?.content ? message.payload?.workspaceFile?.revision : undefined);
        workspaceRequests.current.delete(message.requestId);
        const scopedAction = ['getWorkspaceEnvironment', 'commitWorkspaceChanges', 'pushWorkspaceBranch', 'listWorkspaceFiles', 'readWorkspaceFile', 'saveWorkspaceFile', 'deleteWorkspaceFile', 'listWorkspaceTerminals', 'createWorkspaceTerminal', 'focusWorkspaceTerminal', 'closeWorkspaceTerminal', 'cancelWorkspaceTerminalCommand'].includes(message.action);
        const mutation = scopedAction && !['getWorkspaceEnvironment', 'readWorkspaceFile', 'listWorkspaceFiles', 'listWorkspaceTerminals'].includes(message.action);
        if (mutation && message.status === 'completed' && requestedScope && requestedScope.scope === workspaceScopeRef.current) {
          if (requestedScope.generation === workspaceGeneration.current) {
            latestWorkspaceRequests.current.set(requestedScope.family, message.requestId);
            if (message.action === 'deleteWorkspaceFile') latestWorkspaceRequests.current.delete('listWorkspaceFiles:');
          } else {
            requestWorkspaceEnvironment(selectedCliSession?.projectPath, undefined, true);
            if (message.payload?.workspaceFile) sendWorkspaceAction('readWorkspaceFile', undefined, { sessionId: selectedCliSession?.id, projectPath: selectedCliSession?.projectPath, filePath: message.payload.workspaceFile.path, targetDeviceId: workspaceTargetDeviceId });
          }
        }
        if (scopedAction && (!requestedScope || requestedScope.scope !== workspaceScopeRef.current || requestedScope.generation !== workspaceGeneration.current || latestWorkspaceRequests.current.get(requestedScope.family) !== message.requestId)) return;
        if (requestedScope) {
          latestWorkspaceRequests.current.delete(requestedScope.family);
          if (message.action === 'readWorkspaceFile' || message.action === 'listWorkspaceFiles') {
            const complete = message.status === 'completed' && (message.action === 'readWorkspaceFile' ? message.payload?.workspaceFile : message.payload?.workspaceFiles);
            if (!complete) setWorkspaceReadErrors(current => ({ ...current, [requestedScope.family]: message.error ?? 'Files could not be loaded. Retry to refresh the saved view.' }));
          }
        }
      }
      if (
        message.type === "dashboard:action-result" &&
        ["getWorkspaceEnvironment", "commitWorkspaceChanges", "pushWorkspaceBranch"].includes(message.action)
      ) {
        if (message.status === "completed") {
          if (message.payload?.workspaceEnvironment) setWorkspaceEnvironment(message.payload.workspaceEnvironment);
          if (message.action === 'getWorkspaceEnvironment' && message.payload?.workspaceEnvironment?.warning && !isAutomaticRequest(message.requestId)) {
            showCliSessionFeedback({ key: Date.now(), level: 'warning', message: message.payload.workspaceEnvironment.warning });
          }
          if (message.action !== "getWorkspaceEnvironment") {
            showCliSessionFeedback({
              key: Date.now(),
              level: message.payload?.notice?.level ?? "info",
              message: message.payload?.notice?.message ?? "Environment action completed."
            });
          }
        } else if (message.status === "failed" && !isAutomaticRequest(message.requestId)) {
          showCliSessionFeedback({
            key: Date.now(),
            level: "error",
            message: message.error ?? "The workspace environment action failed."
          });
        }
      }
      if (message.type === "dashboard:action-result" && message.action === "runWorkspaceTerminalCommand") {
        recordSubmissionResult(message.requestId, message.status === 'completed' && message.payload?.terminalResult ? 'completed' : 'failed');
        if (message.payload?.terminalResult && message.payload.terminalResult.status !== "running") {
          const completed = message.payload.terminalResult;
          dispatchTerminalActivity({ result: completed });
        }
        showCliSessionFeedback({
          key: Date.now(),
          level: message.status === "completed" ? (message.payload?.terminalResult?.status === "untracked" ? "warning" : "info") : message.status === "cancelled" ? "warning" : "error",
          message:
          message.status === "completed"
              ? (message.payload?.notice?.message ?? "Terminal command completed.")
              : (message.error ?? "Terminal command failed.")
        });
        requestWorkspaceEnvironment(selectedCliSession?.projectPath, undefined, true);
        requestWorkspaceTerminals();
      }
      if (message.type === "dashboard:terminal-output") {
        dispatchTerminalActivity({ output: message.output });
      }
      if (message.type === "dashboard:terminal-complete") {
        dispatchTerminalActivity({ result: message.result });
      }
      if (
        message.type === "dashboard:action-result" &&
        ["listWorkspaceTerminals", "createWorkspaceTerminal", "focusWorkspaceTerminal", "closeWorkspaceTerminal"].includes(message.action)
      ) {
        if (message.status === "completed") {
          const epoch = message.payload?.terminalActivityEpoch;
          if (epoch) {
            const device = message.payload?.terminalActivityDeviceId ?? "local";
            const previous = terminalEpochs.current[device];
            if (previous && previous !== epoch) dispatchTerminalActivity({ resetDevice: device });
            terminalEpochs.current[device] = epoch;
          }
          for (const result of message.payload?.terminalResults ?? []) dispatchTerminalActivity({ result });
          for (const output of message.payload?.terminalLiveOutputs ?? []) dispatchTerminalActivity({ output, replay: true });
          const terminals = message.payload?.workspaceTerminals ?? [];
          const selected = message.payload?.workspaceTerminal;
          // VS Code reports activeTerminal asynchronously. Keep the acknowledged
          // target selected so the next command reaches the terminal the user chose.
          setWorkspaceTerminals(selected
            ? [...terminals.filter(terminal => terminal.id !== selected.id).map(terminal => ({ ...terminal, isActive: false })), { ...selected, isActive: true }]
            : terminals);
          if (message.action !== "listWorkspaceTerminals") {
            showCliSessionFeedback({
              key: Date.now(),
              level: "info",
              message: message.payload?.notice?.message ?? "Terminal action completed."
            });
          }
        } else {
          showCliSessionFeedback({
            key: Date.now(),
            level: "error",
            message: message.error ?? "Terminal action failed."
          });
        }
      }
      if (message.type === "dashboard:action-result" && message.action === "listWorkspaceFiles") {
        if (message.status === "completed") {
          setWorkspaceFiles(message.payload?.workspaceFiles ?? []);
          setWorkspaceReadErrors(current => { const next = { ...current }; if (message.payload?.workspaceFilesWarning) next['listWorkspaceFiles:'] = message.payload.workspaceFilesWarning; else delete next['listWorkspaceFiles:']; return next; });
        }
        else
          showCliSessionFeedback({
            key: Date.now(),
            level: "error",
            message: message.error ?? "Project files could not be loaded."
          });
      }
      if (message.type === "dashboard:action-result" && message.action === "deleteWorkspaceFile") {
        if (message.status === "completed") {
          setWorkspaceFiles(current => message.payload?.workspaceFiles ?? current.filter(file => file.path !== message.payload?.deletedWorkspaceFilePath));
          setWorkspaceReadErrors(current => {
            const next = { ...current }, warning = message.payload?.workspaceFilesWarning ?? (!message.payload?.workspaceFiles ? message.payload?.notice?.message : undefined);
            if (warning) next['listWorkspaceFiles:'] = warning; else delete next['listWorkspaceFiles:'];
            return next;
          });
          if (message.payload?.deletedWorkspaceFilePath)
            setWorkspaceFilesByPath((current) => {
              const next = { ...current };
              delete next[message.payload!.deletedWorkspaceFilePath!];
              return next;
            });
          showCliSessionFeedback({
            key: Date.now(),
            level: message.payload?.notice?.level ?? "info",
            message: message.payload?.notice?.message ?? "File deleted."
          });
          requestWorkspaceEnvironment(selectedCliSession?.projectPath, undefined, true);
        } else
          showCliSessionFeedback({
            key: Date.now(),
            level: "error",
            message: message.error ?? "File could not be deleted."
          });
      }
      if (
        message.type === "dashboard:action-result" &&
        (message.action === "readWorkspaceFile" || message.action === "saveWorkspaceFile")
      ) {
        if (message.status === "completed" && message.payload?.workspaceFile) {
          const workspaceFile = message.payload.workspaceFile;
          setWorkspaceFilesByPath((current) => ({ ...current, [workspaceFile.path]: workspaceFile }));
          if (message.action === "saveWorkspaceFile") {
            showCliSessionFeedback({
              key: Date.now(),
              level: "info",
              message: message.payload.notice?.message ?? "File saved."
            });
            requestWorkspaceEnvironment(selectedCliSession?.projectPath, undefined, true);
          }
        } else {
          showCliSessionFeedback({
            key: Date.now(),
            level: "error",
            message: message.error ?? "The project file action did not return a file. Retry to load it."
          });
        }
      }
      if (message.type === "dashboard:action-result" && message.action === "cancelWorkspaceTerminalCommand") {
        showCliSessionFeedback({
          key: Date.now(),
          level: message.status === "completed" ? "warning" : "error",
          message:
            message.status === "completed"
              ? "Stopping the terminal command…"
              : (message.error ?? "The terminal command could not be stopped.")
        });
      }
      if (
        message.type === "dashboard:action-result" &&
        [
          "openNewCodexWebview",
          "resumeCodexSessions",
          "setCodexSessionGoalStatus",
          "setCodexSessionAutoResume",
          "setCodexSessionQueue",
          "openCodexCliSession",
          "renameCodexCliSession",
          "moveCodexCliSession",
          "forkCodexCliSession",
          "archiveCodexCliSession",
          "unarchiveCodexCliSession",
          "deleteCodexCliSession"
        ].includes(message.action)
      ) {
        const target = sessionActionRequests.current.get(message.requestId);
        finishOptimisticSession(message.requestId, message.status !== 'completed');
        sessionActionRequests.current.delete(message.requestId);
        const applyToCurrentChat = sameCliSessionTarget(target, currentSessionTarget());
        if (!isAutomaticRequest(message.requestId)) showCliSessionFeedback({
          key: Date.now(),
          level: message.status === "completed" ? message.payload?.notice?.level ?? "info" : message.status === "cancelled" ? "warning" : "error",
          message:
            message.status === "completed"
              ? (message.payload?.notice?.message ?? "Session action completed.")
              : (message.error ?? "The session action failed.")
        });
        if (message.status === "completed" && message.payload?.cliSessions) {
          const sessions = mergeCachedCliSessions(message.payload.cliSessions, cliSessions, message.payload.cliSessionsDeviceId);
          const updated = message.payload.cliSession;
          if (updated) { const index = sessions.findIndex(session => sameCliSessionTarget(session, updated)); if (index >= 0) sessions[index] = mergeConfirmedCliSession(updated, sessions[index], message.action); }
          setCliSessions(reconcileCliSessionStatuses(sessions, cliLiveStatesRef.current));
          void writeCliSessionListCache({ sessions, composerConfig: cliComposerConfig }, selectedPeer?.local ? undefined : selectedPeer?.id);
        }
        if (message.status === "completed" && !message.payload?.cliSessions && target) {
          setCliSessions((current) => {
            if (message.action === "deleteCodexCliSession") return current.filter((session) => !sameCliSessionTarget(session, target));
            if (message.action === "archiveCodexCliSession" || message.action === "unarchiveCodexCliSession")
              return current.map((session) => sameCliSessionTarget(session, target) ? { ...session, archived: message.action === "archiveCodexCliSession" } : session);
            const updated = message.payload?.cliSession;
            return updated ? [mergeConfirmedCliSession(updated, current.find(session => sameCliSessionTarget(session, updated)), message.action), ...current.filter((session) => !sameCliSessionTarget(session, updated))] : current;
          });
        }
        if (applyToCurrentChat && message.status === "completed" && ["renameCodexCliSession", "moveCodexCliSession", "setCodexSessionGoalStatus", "setCodexSessionAutoResume", "setCodexSessionQueue"].includes(message.action) && message.payload?.cliSession)
          setSelectedCliSession(reconcileCliSessionStatus(mergeConfirmedCliSession(message.payload.cliSession, selectedCliSession, message.action), cliLiveStatesRef.current));
        if (
          isWorkspaceHost &&
          applyToCurrentChat &&
          message.status === "completed" &&
          message.action === "openCodexCliSession" &&
          message.payload?.cliSession
        ) {
          const opened = reconcileCliSessionStatus(mergeCachedCliSession(message.payload.cliSession, selectedCliSession), cliLiveStatesRef.current);
          messageViewRevision.current++;
          selectedCliSessionRef.current = opened;
          navigateDashboardPath(buildCliSessionPath(opened), setBrowserPath);
          setSelectedCliSession(opened);
          setCliSessionMessages(message.payload.cliSessionMessages ?? []);
          setCliSessionMessagesError(undefined);
        }
        if (applyToCurrentChat && message.status === "completed" && message.action === "forkCodexCliSession" && message.payload?.cliSession) {
          messageViewRevision.current++;
          selectedCliSessionRef.current = message.payload.cliSession;
          setSelectedCliSession(reconcileCliSessionStatus(mergeCachedCliSession(message.payload.cliSession, selectedCliSession), cliLiveStatesRef.current));
          setCliSessionMessages([]);
          navigateDashboardPath(buildCliSessionPath(message.payload.cliSession), setBrowserPath);
        }
        if (
          message.status === "completed" &&
          (message.action === "archiveCodexCliSession" || message.action === "deleteCodexCliSession")
        ) {
          if (target) void invalidateCliSessionCache(target.id, target.deviceId);
          if (!applyToCurrentChat) return;
          navigateDashboardPath("/workspace", setBrowserPath);
          messageViewRevision.current++;
          selectedCliSessionRef.current = undefined;
          setSelectedCliSession(undefined);
          setCliSessionMessages([]);
        }
        if (applyToCurrentChat && message.status === "completed" && message.action === "unarchiveCodexCliSession" && selectedCliSession) {
          const restored = message.payload?.cliSessions?.find((session) => sameCliSessionTarget(session, target)) ?? { ...selectedCliSession, archived: false };
          if (restored) setSelectedCliSession(reconcileCliSessionStatus(restored, cliLiveStatesRef.current));
        }
      }
    },
    handleEscape: () => modals.handleEscape(isActionPending("completeOAuthSession"))
  });
  useEffect(() => {
    if (!isBrowserDashboard || connectionUnavailable) return;
    const announce = (viewing: boolean): void => {
      postMessageToHost({ type: "dashboard:workspace-presence", viewing, targetDeviceId: browserPresenceTargetDeviceId });
    };
    const announceCurrentVisibility = (): void => announce(document.visibilityState === "visible");
    announceCurrentVisibility();
    const onVisibilityChange = (): void => announceCurrentVisibility();
    document.addEventListener("visibilitychange", onVisibilityChange);
    const timer = window.setInterval(announceCurrentVisibility, 15_000);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      announce(false);
    };
  }, [isBrowserDashboard, connectionUnavailable, browserPresenceTargetDeviceId]);

  useLayoutEffect(() => {
    if (!isBrowserDashboard) return;
    const connected = !connectionUnavailable && selectedPeer?.connected !== false;
    const reconnected = connected && !historyConnection.current;
    historyConnection.current = connected;
    const route = cliSessionTargetFromLocation(window.location.pathname, window.location.search);
    if (!route) {
      if (selectedCliSessionRef.current) {
        messageViewRevision.current++;
        selectedCliSessionRef.current = undefined;
        setSelectedCliSession(undefined);
        setCliSessionMessages([]);
        setCliSessionMessagesError(undefined);
      }
      openHistoryView.current = undefined;
      return;
    }
    const ownerMatches = route.deviceId === (selectedPeer?.local ? undefined : selectedPeer?.id);
    if (!ownerMatches) return;
    const view = JSON.stringify([route.deviceId ?? localCacheSystemId, route.id]);
    const session = (openHistoryView.current === view && sameCliSessionTarget(selectedCliSessionRef.current, route) ? selectedCliSessionRef.current : undefined) ??
      (cliCatalogTarget.current === (route.deviceId ?? localCacheSystemId ?? 'local') ? cliSessionsRef.current.find(row => sameCliSessionTarget(row, route)) : undefined) ??
      peekCliSessionListCache(route.deviceId)?.sessions.find(row => sameCliSessionTarget(row, route));
    showCliSession(route, session);
    if (connected && !session?.archived) requestCliSessionMessages(route.id, route.deviceId, reconnected);
  }, [browserPath, isBrowserDashboard, localCacheSystemId, selectedPeer?.id, selectedPeer?.local, selectedPeer?.connected, connectionUnavailable, requestCliSessionMessages, showCliSession, setSelectedCliSession]);

  useEffect(() => {
    const session = selectedCliSession;
    if (!session) return;
    // Live events and session-list pushes refresh history; focus/reconnect
    // revalidate it without an independent browser polling loop.
    const refresh = (): void => {
      if (document.visibilityState === "visible") requestCliSessionMessages(session.id, session.deviceId);
    };
    const onVisibilityChange = (): void => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onVisibilityChange);
    window.addEventListener("focus", onVisibilityChange);
    return () => {
      window.removeEventListener("online", onVisibilityChange);
      window.removeEventListener("focus", onVisibilityChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [requestCliSessionMessages, selectedCliSession?.deviceId, selectedCliSession?.id, selectedCliSession?.status]);

  useEffect(() => {
    if (!isBrowserDashboard) return;
    const onPopState = () => {
      const path = window.location.pathname;
      const deviceId = new URLSearchParams(window.location.search).get("device") || "local";
      setSelectedPeerId(deviceId);
      setBrowserPath(path);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [isBrowserDashboard]);

  useEffect(() => {
    if (!isBrowserDashboard || getCliSessionIdFromPath(browserPath)) return;
    const url = new URL(window.location.href);
    if (selectedPeerId === "local" || selectedPeer?.local) url.searchParams.delete("device");
    else url.searchParams.set("device", selectedPeerId);
    replaceDashboardPath(`${url.pathname}${url.search}`, setBrowserPath);
  }, [isBrowserDashboard, browserPath, selectedPeerId, selectedPeer?.local]);


  const workspaceShellVisible = !isBrowserDashboard || hasBrowserWorkspaceShell(browserPath);
  useLayoutEffect(() => {
    if (!snapshot?.settings.cliIntegrationEnabled) return;
    if (!workspaceShellVisible) { cliListConnection.current = false; return; }
    const targetDeviceId = selectedPeer?.local ? undefined : selectedPeer?.id;
    const key = targetDeviceId ?? localCacheSystemId ?? "local";
    const changedHost = !!cliCatalogHost.current && !!localCacheSystemId && cliCatalogHost.current !== localCacheSystemId;
    if (localCacheSystemId) cliCatalogHost.current = localCacheSystemId;
    const changedSystem = changedHost || cliCatalogTarget.current !== key;
    const connected = !connectionUnavailable && (!isBrowserDashboard || selectedPeer?.connected !== false);
    const reconnected = connected && !cliListConnection.current;
    cliListConnection.current = connected;
    if (changedSystem) {
      cliCatalogTarget.current = key;
      if (changedHost) confirmedHistoryVersions.current.clear();
      const cached = peekCliSessionListCache(targetDeviceId);
      setCliComposerConfig(cached?.composerConfig);
      setCliSessionsError(undefined);
      liveSessionListReceived.current = false;
      setCliSessions(cached?.sessions ?? []);
      cliLiveStatesRef.current = changedHost ? {} : Object.fromEntries(Object.entries(cliLiveStatesRef.current).filter(([, live]) => live.deviceId === targetDeviceId));
      setCliLiveStates(cliLiveStatesRef.current);
      setAgentMessages({});
      agentRequests.current.clear();
      const selected = selectedCliSessionRef.current;
      const expectedView = selected && JSON.stringify([selected.deviceId ?? localCacheSystemId, selected.id]);
      if (selected && ((changedHost && openHistoryView.current !== expectedView) || (selected.remote ? selected.deviceId : undefined) !== targetDeviceId)) {
        messageViewRevision.current++;
        selectedCliSessionRef.current = undefined;
        setSelectedCliSession(undefined);
        setCliSessionMessages([]);
        setCliSessionMessagesError(undefined);
      }
    }
    let disposed = false;
    const cachedRevision = lastCliRealtimeRevisionRef.current.get(key) ?? 0;
    // Start discovery immediately; the optional cache must not delay a manual switch.
    if (changedSystem || reconnected) {
      if (!isBrowserDashboard || !connectionUnavailable && selectedPeer?.connected !== false) requestCliSessions(true);
    }
    if (isBrowserDashboard && (changedSystem || reconnected)) void readCliSessionListCache(targetDeviceId).then((cached) => {
      if (!disposed && cached && !liveSessionListReceived.current) {
        setCliSessions(current => {
          const restored = mergeCachedCliSessions(cached.sessions, current, targetDeviceId);
          return (lastCliRealtimeRevisionRef.current.get(key) ?? 0) !== cachedRevision
            ? mergeCachedCliSessions(current, restored, targetDeviceId, true) : restored;
        });
        setCliComposerConfig(current => current ?? cached.composerConfig);
        const target = currentSessionTarget();
        const session = target && target.deviceId === targetDeviceId ? cached.sessions.find(item => sameCliSessionTarget(item, target)) : undefined;
        if (session && sameCliSessionTarget(selectedCliSessionRef.current, session) && selectedCliSessionRef.current?.title === 'Conversation')
          setSelectedCliSession(reconcileCliSessionStatus(session, cliLiveStatesRef.current));
      }
    });
    return () => { disposed = true; };
  }, [workspaceShellVisible, isBrowserDashboard, requestCliSessions, selectedPeer?.id, selectedPeer?.local, selectedPeer?.connected, localCacheSystemId, snapshot?.settings.cliIntegrationEnabled, connectionUnavailable]);

  useEffect(() => {
    if (!isBrowserDashboard || !snapshot) return;
    const deviceId = selectedPeer?.local ? undefined : selectedPeer?.id;
    dispatch({ type: "scope-peer-accounts", deviceId });
    if (!deviceId) return;
    const revision = peerAccountsRevision.current.get(deviceId) ?? 0;
    let disposed = false;
    void readDashboardAccountsCache(deviceId).then(accounts => {
      if (!disposed && accounts && revision === (peerAccountsRevision.current.get(deviceId) ?? 0))
        dispatch({ type: "scope-peer-accounts", deviceId, accounts });
    });
    return () => { disposed = true; };
  }, [isBrowserDashboard, !!snapshot, selectedPeer?.id, selectedPeer?.local]);

  useEffect(() => {
    const terminalNotice = snapshot?.terminalNotice;
    if (!terminalNotice || lastTerminalNoticeAtRef.current === terminalNotice.createdAt) {
      return;
    }
    lastTerminalNoticeAtRef.current = terminalNotice.createdAt;
    showNotice(terminalNotice);
  }, [showNotice, snapshot?.terminalNotice]);
  useEffect(() => {
    const preference = snapshot?.settings.dashboardTheme ?? "auto";
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const applyResolvedTheme = () => {
      root.dataset["themePreference"] = preference;
      root.dataset["theme"] = resolveDashboardThemeFromMedia(preference, media);
    };

    applyResolvedTheme();
    media.addEventListener("change", applyResolvedTheme);
    const observer = new MutationObserver(applyResolvedTheme);
    observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });

    return () => {
      media.removeEventListener("change", applyResolvedTheme);
      observer.disconnect();
    };
  }, [snapshot?.settings.dashboardTheme]);

  useEffect(() => {
    const workspaceRoute = isWorkspaceHost && isCliSessionsPath(browserPath);
    const dashboardWorkspaceRoute = isWorkspaceHost && (browserPath === "/" || browserPath === "/tasks" || apiViewFromPath(browserPath) !== undefined);
    document.body.classList.toggle("is-api-workspace-route", apiViewFromPath(browserPath) !== undefined);
    document.body.classList.toggle("is-cli-workspace-route", workspaceRoute);
    document.body.classList.toggle("is-dashboard-workspace-route", dashboardWorkspaceRoute);
    return () => {
      document.body.classList.remove("is-cli-workspace-route");
      document.body.classList.remove("is-dashboard-workspace-route");
      document.body.classList.remove("is-api-workspace-route");
    };
  }, [browserPath, isWorkspaceHost]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ACCOUNT_SORT_STORAGE_KEY, accountSort);
    } catch {
      // Local storage may be unavailable in restricted webviews; sorting still works for this session.
    }
  }, [accountSort]);

  useEffect(() => {
    saveUiPreferences(uiPreferences);
  }, [uiPreferences]);

  useEffect(() => {
    const handleKeyboardShortcut = (event: KeyboardEvent): void => {
      if (!snapshot || state.settingsOpen || document.querySelector('[role="dialog"][aria-modal="true"], :popover-open, .dashboard-action-scope:disabled')) return;
      const shortcut = getAccountShortcut(event, isBrowserDashboard ? window.location.pathname : "/");
      if (shortcut === "search") {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
      if (shortcut === "refresh" && !isActionPending("refreshAll")) {
        event.preventDefault();
        sendAction("refreshAll");
      } else if (shortcut === "add") {
        event.preventDefault();
        modals.openAddAccountModal();
      } else if (shortcut === "view") {
        event.preventDefault();
        setUiPreferences((current) => ({ ...current, view: current.view === "cards" ? "list" : "cards" }));
      }
    };
    window.addEventListener("keydown", handleKeyboardShortcut);
    return () => window.removeEventListener("keydown", handleKeyboardShortcut);
  }, [snapshot, state.settingsOpen, isBrowserDashboard, isActionPending, sendAction, modals]);

  const usageAccounts = selectedPeerId === "local" || snapshot?.connectedPeers?.some(peer => peer.id === selectedPeerId && peer.local)
    ? snapshot?.accounts : snapshot?.peerAccounts?.[selectedPeerId];
  const currentUsageAccountId = usageAccounts?.find(account => account.isActive)?.id;
  useEffect(() => {
    if (usageGraphSourceRef.current !== selectedPeerId) {
      usageGraphSourceRef.current = selectedPeerId;
      usageGraphRequestRef.current = undefined;
      setUsageGraphData(undefined);
      setUsageGraphError(undefined);
    }
    if (snapshot?.settings.dailyTokenUsageEnabled !== true || !currentUsageAccountId) return;
    const refresh = () => tokenHistoryRefresh.refresh([currentUsageAccountId], true);
    refresh();
    const timer = window.setInterval(refresh, (snapshot.settings.dailyTokenUsageIntervalMinutes ?? 60) * 60_000);
    return () => window.clearInterval(timer);
  }, [currentUsageAccountId, selectedPeerId, sendAction, snapshot?.settings.dailyTokenUsageEnabled, snapshot?.settings.dailyTokenUsageIntervalMinutes]);

  const selectedPeerOffline = selectedPeer?.connected === false;
  useEffect(() => { setHostReloads(current => reconcileReloads(current, snapshot?.connectedPeers ?? [])); }, [snapshot?.connectedPeers]);
  const reloadKey = selectedPeer?.id ?? 'local';
  const hostReload = hostReloads[reloadKey] ?? (selectedPeer?.local || !selectedPeer ? hostReloads['local'] : undefined);
  const reloadStatus = hostReload ? reloadStage(hostReload, connectionClock) : undefined;
  const reloadInProgress = reloadStatus === 'reloading';
  const accountLabel = (id?: string): string => {
    if (!id) return "account";
    const account = usageAccounts?.find(item => item.id === id);
    return getSensitiveDisplayValue(account?.email, state.privacyMode, 'email', 'account');
  };
  const transition = hostReload?.toAccountId && hostReload.toAccountId !== hostReload.fromAccountId
    ? `Switching from ${accountLabel(hostReload.fromAccountId)} to ${accountLabel(hostReload.toAccountId)}.` : undefined;
  const connectionBannerStage: ConnectionStage | undefined = reloadStatus ?? connectionIssue ?? (selectedPeerOffline ? 'system-offline' : browserHostStage === 'offline' ? 'offline' : browserHostStage === 'unreachable' ? 'unreachable' : undefined);
  const dashboardUnavailable = reloadInProgress || selectedPeerOffline || isBrowserDashboard && (browserHostStage === "offline" || browserHostStage === "unreachable");
  offlineNoticeMode.current = dashboardUnavailable;
  const dismissReload = () => setHostReloads(current => Object.fromEntries(Object.entries(current).filter(([, reload]) => reload !== hostReload)));
  const recovery = connectionBannerStage ? <ConnectionRecovery compact stage={connectionBannerStage} transition={transition}
    system={getSensitiveDisplayValue(selectedPeer?.name, state.privacyMode, 'name', 'Selected system')}
    status={browserHostStatus} lastSyncAt={browserLastSyncAt}
    onRetry={() => postMessageToHost({ type: 'dashboard:retry-connection' })}
    onDismiss={hostReload && !reloadInProgress ? dismissReload : undefined} /> : null;
  useEffect(() => { if (dashboardUnavailable) document.querySelectorAll<HTMLElement>(':popover-open').forEach(element => element.hidePopover?.()); }, [dashboardUnavailable]);
  useEffect(() => { if (selectedPeer?.connected) noticeControllerRef.current?.connectionRestored(true); }, [selectedPeer?.id, selectedPeer?.connected]);
  const hasPendingActions = state.pendingActions.length > 0;
  useEffect(() => {
    if (isBrowserDashboard) return;
    return scheduleDashboardReopen(selectedPeerOffline, hasPendingActions || state.settingsOpen || workspaceHasDrafts, () => postMessageToHost({ type: 'dashboard:retry-connection' }));
  }, [isBrowserDashboard, selectedPeerOffline, hasPendingActions, state.settingsOpen, workspaceHasDrafts]);
  if (!snapshot) {
    const connectionFailed = Boolean(hostReload) || Boolean(connectionIssue) || connectionClock - connectionStartedAt.current >= 10_000 || isBrowserDashboard && (browserHostStage === "unreachable" || browserHostStage === "offline");
    return (
      <main
        class="panel"
        id="dashboard-main"
      >
        <section class="section loading-section">
          {connectionFailed ? <ConnectionRecovery stage={reloadStatus ?? (browserHostStage === 'offline' ? 'offline' : 'unreachable')} transition={transition} status={browserHostStatus} onRetry={() => postMessageToHost({ type: 'dashboard:retry-connection' })} /> : <div class="loading-screen" role="status" aria-live="polite" aria-label="Loading…">
            <div class="loading-logo-wrap" aria-hidden="true">
              {isBrowserDashboard ? (
                <img class="loading-logo" src="/assets/codex.svg" alt="" width="72" height="72" />
              ) : (
                <span class="loading-logo loading-logo-fallback">
                  <CodexSessionsIcon />
                </span>
              )}
            </div>
            <div class="loading-shine" aria-hidden="true">
              <span />
            </div>
            <span class="loading-label">{isBrowserDashboard ? "Starting…" : "Loading"}</span>
          </div>}
        </section>
      </main>
    );
  }

  const cliListLoading = state.pendingActions.some(request => request.action === 'listCodexCliSessions' && request.requestId === latestCliListRequests.current.get(cliListViewTarget.current ?? 'local'));
  const runningCliSessions = filterCliSessionsBySection(cliSessions, "active").filter((session) =>
    (selectedPeer?.local ? !session.remote : session.deviceId === selectedPeer?.id) && ((isCodexSessionRunningForDisplay(session) && (!session.remote || pcOptions.some(peer => peer.id === session.deviceId && peer.connected))) || session.interrupted === true)
  );
  const displayedAccounts =
    selectedPeer && !selectedPeer.local ? (snapshot.peerAccounts?.[selectedPeer.id] ?? []) : snapshot.accounts;
  const overviewAccount = resolveOverviewAccount(displayedAccounts);
  const accountInfoAccounts = accountInfo?.deviceId ? snapshot.peerAccounts?.[accountInfo.deviceId] : snapshot.accounts;
  const accountInfoAccount = accountInfoAccounts?.find(account => account.id === accountInfo?.id);
  const capacityHistory = snapshot.capacityHistory;
  const capacityByAccount = new Map(capacityHistory?.unavailable ? [] : capacityHistory?.accounts.map(entry => [entry.accountId, entry]));
  const openCliSessions = (): void => {
    if (!isWorkspaceHost) {
      sendAction("openWebDashboard", undefined, { path: "/workspace", targetDeviceId: undefined });
      return;
    }
    navigateDashboardPath("/workspace", setBrowserPath);
    setSelectedCliSession(undefined);
    setCliSessionMessages([]);
    setCliSessionsError(undefined);
    setCliSessionMessagesError(undefined);
    requestCliSessions();
  };
  const selectCliSession = (session: DashboardCliSessionSummary, initialMessages?: DashboardCliSessionMessage[]): void => {
    if (session.archived) {
      showCliSessionFeedback({
        key: Date.now(),
        level: "warning",
        message: "Archived sessions cannot be opened. Restore this session first."
      });
      return;
    }
    setSelectedPeerId(session.deviceId ?? "local");
    navigateDashboardPath(buildCliSessionPath(session), setBrowserPath);
    showCliSession(session, session, initialMessages);
    if (!connectionUnavailable && (session.deviceId ? pcOptions.some(peer => peer.id === session.deviceId && peer.connected) : true))
      requestCliSessionMessages(session.id, session.deviceId, false, false);
  };
  const sortedAccounts = useMemo(
    () =>
      sortAccounts(
        filterAccounts(
          displayedAccounts,
          uiPreferences.accountSearch,
          uiPreferences.filter,
          snapshot.settings.quotaYellowThreshold,
          uiPreferences.accountTag
        ),
        accountSort,
        uiPreferences.metricPriority,
        createAutoQueuePolicy(snapshot.settings, state.now),
        snapshot.settings.encryptedSyncRegistryOverrideEnabled
      ),
    [
      displayedAccounts,
      snapshot.settings.quotaYellowThreshold,
      snapshot.settings.autoSwitchHourlyThreshold,
      snapshot.settings.autoSwitchWeeklyThreshold,
      snapshot.settings.autoSwitchEnabled,
      snapshot.settings.autoResetEnabled,
      snapshot.settings.autoResetWeeklyThreshold,
      snapshot.settings.quotaFreshnessMs,
      state.now,
      snapshot.settings.encryptedSyncRegistryOverrideEnabled,
      uiPreferences.accountSearch,
      uiPreferences.filter,
      uiPreferences.accountTag,
      accountSort,
      uiPreferences.metricPriority
    ]
  );
  const handleAutoRefreshToggle = (enabled: boolean): void => {
    const nextMinutes = enabled ? state.lastEnabledAutoRefreshMinutes || 15 : 0;
    patchSettings({ autoRefreshMinutes: nextMinutes });
    sendSetting("autoRefreshMinutes", nextMinutes);
  };

  const handleAutoRefreshCurrentToggle = (enabled: boolean): void => {
    const nextMinutes = enabled ? state.lastEnabledAutoRefreshCurrentMinutes || 1 : 0;
    patchSettings({ autoRefreshCurrentMinutes: nextMinutes });
    sendSetting("autoRefreshCurrentMinutes", nextMinutes);
  };

  const handleAutoRefreshCurrentValue = (minutes: number): void => {
    patchSettings({ autoRefreshCurrentMinutes: minutes });
    sendSetting("autoRefreshCurrentMinutes", minutes);
  };

  const handleAutoRefreshValue = (minutes: number): void => {
    patchSettings({ autoRefreshMinutes: minutes });
    sendSetting("autoRefreshMinutes", minutes);
  };

  const handleThresholdPreview = (key: "yellow" | "green", value: number): void => {
    const thresholds =
      key === "yellow"
        ? normalizeThresholds(snapshot.settings.quotaGreenThreshold, value)
        : normalizeThresholds(value, snapshot.settings.quotaYellowThreshold);

    patchSettings({
      quotaGreenThreshold: thresholds.green,
      quotaYellowThreshold: thresholds.yellow
    });
  };

  const handleThresholdCommit = (key: "yellow" | "green", value: number): void => {
    const thresholds =
      key === "yellow"
        ? normalizeThresholds(snapshot.settings.quotaGreenThreshold, value)
        : normalizeThresholds(value, snapshot.settings.quotaYellowThreshold);

    patchSettings({
      quotaGreenThreshold: thresholds.green,
      quotaYellowThreshold: thresholds.yellow
    });
    sendSetting("quotaYellowThreshold", thresholds.yellow);
    sendSetting("quotaGreenThreshold", thresholds.green);
  };

  const selectedAccountIds = new Set(state.selectedAccountIds);
  const selectedCount = state.selectedAccountIds.length;
  const privacyToggleLabel = state.privacyMode ? snapshot.copy.showSensitive : snapshot.copy.hideSensitive;
  const handlePrivacyToggle = (): void => {
    const privacyMode = !state.privacyMode;
    dispatch({ type: "toggle-privacy" });
    if (!isBrowserDashboard || !connectionUnavailable) sendAction("setPrivacyMode", undefined, { privacyMode, targetDeviceId: undefined });
  };
  const prepareOAuthPending = isActionPending("prepareOAuthSession");
  const startOAuthAutoPending = isActionPending("startOAuthAutoFlow");
  const completeOAuthPending = isActionPending("completeOAuthSession");
  const importSharedPending = isActionPending("importSharedJson");
  const restoreBackupPending = isActionPending("restoreFromBackup");
  const restoreAuthPending = isActionPending("restoreFromAuthJson");
  const sharePending = isActionPending("shareTokens");
  const downloadSharePending = isActionPending("downloadJsonFile");
  const batchRefreshPending = isActionPending("batchRefresh");
  const batchResyncPending = isActionPending("batchResyncProfile");
  const batchRemovePending = isActionPending("batchRemove");
  const syncPending = isActionPending("syncNow") || isActionPending("configureEncryptedSync");
  const brandSubtitle = resolveBrandSubtitle(
    snapshot.brandSub,
    snapshot.settings.encryptedSyncEnabled,
    snapshot.encryptedSyncLastCompletedAt,
    snapshot.encryptedSyncEnabledSessionCount,
    snapshot.encryptedSyncSessionCount,
    displayedAccounts.length
  );
  const capabilityThresholds = createAutoQueuePolicy(snapshot.settings, state.now);
  const availableTags = [...new Map(displayedAccounts.flatMap(account => account.tags ?? []).map(tag => [tag.toLowerCase(), tag])).values()].sort((a, b) => a.localeCompare(b));
  const searchedAccounts = filterAccounts(displayedAccounts, uiPreferences.accountSearch, "all", snapshot.settings.quotaYellowThreshold, uiPreferences.accountTag);
  const invalidAccountCount = searchedAccounts.filter(isAccountAttention).length;
  const validAccountCount = searchedAccounts.length - invalidAccountCount;
  const accountEnablement = countAccountEnablement(searchedAccounts);
  const claimedAccountCount = searchedAccounts.filter(isAccountClaimedByAnotherDevice).length;
  const capableAccountCount = searchedAccounts.filter(hasDashboardQuotaRemaining).length;
  const incapableAccountCount = searchedAccounts.filter(isDashboardAccountOutOfQuota).length;
  const availableMetrics = Array.from(
    new Map(
      displayedAccounts
        .flatMap((account) => account.metrics)
        .filter((metric) => metric.visible)
        .map((metric) => [metric.key, metric])
    ).values()
  );
  const metricAveragePercent = (metricKey: string): number | undefined => {
    const values = displayedAccounts
      .flatMap((account) => account.metrics)
      .filter(
        (metric) =>
          metric.visible &&
          metric.key === metricKey &&
          typeof metric.percentage === "number" &&
          Number.isFinite(metric.percentage)
      )
      .map((metric) => metric.percentage as number);
    return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : undefined;
  };

  const handleShareTokens = (): void => {
    if (!selectedCount) {
      return;
    }
    setShareExportCount(selectedCount);
    sendAction("shareTokens", undefined, { accountIds: state.selectedAccountIds });
  };

  const handleExportAccount = (accountId: string): void => {
    setShareExportCount(1);
    sendAction("exportAuthFile", accountId);
  };

  const handleAccountAction = (
    action: DashboardActionName,
    accountId?: string,
    payload?: DashboardActionPayload
  ): void => {
    if (action === "syncNow") {
      handleSyncNow();
      return;
    }
    const targetDeviceId = payload && Object.hasOwn(payload, 'targetDeviceId') ? payload.targetDeviceId : selectedPeer?.local ? undefined : selectedPeer?.id;
    const accountsForAction = targetDeviceId ? snapshot.peerAccounts?.[targetDeviceId] ?? [] : snapshot.accounts;
    if (action === "switch" && accountId) {
      const account = accountsForAction.find((candidate) => candidate.id === accountId);
      const claimedElsewhere = Boolean(account?.runningDeviceName && !account.runningOnThisDevice);
      if (claimedElsewhere && !snapshot.settings.encryptedSyncRegistryOverrideEnabled) {
        setBrowserActionRequest({
          kind: "password",
          action: "switch",
          accountId,
          targetDeviceId,
          title: "Switch claimed account",
          message: `Enter the shared password to enable Rescue on this PC and switch to ${getSensitiveDisplayValue(account?.email, state.privacyMode, "email", "this account")}. Automation will continue to avoid foreign-claimed accounts.`,
          confirmPassword: false
        });
        return;
      }
    }
    if (action === "details" && isBrowserDashboard && accountId) {
      setAccountInfo({ id: accountId, deviceId: targetDeviceId });
      return;
    }
    if (action === "reauthorize" && accountId) {
      const account = accountsForAction.find((candidate) => candidate.id === accountId);
      modals.openReauthorizeModal(accountId, account?.email ?? "");
      return;
    }
    if (action === "remove" && accountId) {
      const account = accountsForAction.find((candidate) => candidate.id === accountId);
      setBrowserActionRequest({
        kind: "confirm",
        action,
        accountId,
        targetDeviceId,
        title: "Remove account",
        message: `Remove ${getSensitiveDisplayValue(account?.email, state.privacyMode, "email", "this account")} from Codex Manager?`,
        confirmLabel: "Remove",
        danger: true
      });
      return;
    }
    if (action === "consumeResetCredit" && accountId) {
      const account = accountsForAction.find((candidate) => candidate.id === accountId);
      const request: BrowserActionRequest = {
        kind: "confirm",
        action,
        accountId,
        targetDeviceId,
        title: "Reset usage",
        message: "Each reset uses one available credit. Codex chooses which credit to apply.",
        confirmLabel: "Reset",
        resetAccountLabel: getSensitiveDisplayValue(account?.email, state.privacyMode, "email", "Selected account"),
        resetCreditsLoading: true
      };
      setBrowserActionRequest(request);
      const requestId = sendAction("getResetCredits", accountId, { targetDeviceId, automatic: true });
      if (requestId) resetCreditRequests.current.set(requestId, { accountId, targetDeviceId });
      else setBrowserActionRequest(current => current?.kind === "confirm" && current.action === "consumeResetCredit" ? { ...current, resetCreditsLoading: false, resetCreditsError: "Reconnect before checking reset availability." } : current);
      return;
    }
    sendAction(action, accountId, payload);
  };

  const handleExportBackup = (): void => {
    setShareExportCount(displayedAccounts.length);
    sendAction("exportBackup");
  };

  const renderSavedAccount = (account: DashboardAccountViewModel, compactRow: boolean) => (
    <SavedAccountCard
                  key={account.id}
                  account={account}
                  lang={snapshot.lang}
                  copy={snapshot.copy}
                  settings={snapshot.settings}
                  now={state.now}
                  privacyMode={state.privacyMode}
                  issueHistory={selectedPeer && !selectedPeer.local ? undefined : capacityByAccount.get(account.id)}
                  issueHistoryAvailable={(!selectedPeer || selectedPeer.local) && Boolean(capacityHistory && !capacityHistory.unavailable)}
                  busy={state.pendingActions.some(request => request.action === "switch")}
                  lockPending={isActionPending('setAutoSwitchLock', account.id)}
                  connected={(!isBrowserDashboard || !connectionUnavailable) && selectedPeer?.connected !== false}
                  unloadAuthPending={isActionPending("unloadAuth")}
                  reloadPromptPending={isActionPending("reloadPrompt", account.id)}
                  switchPending={isActionPending("switch", account.id)}
                  reauthorizePending={isActionPending("reauthorize", account.id)}
                  resyncProfilePending={isActionPending("resyncProfile", account.id)}
                  refreshPending={isActionPending("refresh", account.id)}
                  detailsPending={isActionPending("details", account.id)}
                  removePending={isActionPending("remove", account.id)}
                  enabledPending={isActionPending("toggleAccountEnabled", account.id)}
                  queuePriorityPending={isActionPending("setAccountQueuePriority", account.id)}
                  tokenRefreshPending={isActionPending("setAccountTokenRefreshEnabled", account.id)}
                  manualTokenRefreshPending={isActionPending("refreshToken", account.id)}
                  consumeResetCreditPending={isActionPending("consumeResetCredit", account.id)}
                  exportPending={isActionPending("shareTokens") || isActionPending("exportAuthFile")}
                  selected={selectedAccountIds.has(account.id)}
                  metricPriority={uiPreferences.metricPriority}
                  accountSort={accountSort}
                  compactRow={compactRow}
                  onToggleSelected={() => dispatch({ type: "toggle-select", accountId: account.id })}
                  onExportAuth={() => handleExportAccount(account.id)}
                  onEditTags={() => {
                    if (state.pendingActions.some(request => request.accountId === account.id && request.action === 'setAccountTags')) { showNotice({ level: 'warning', message: 'These tags are saving in the background. You can keep working; reopen Edit tags after saving finishes.' }); return; }
                    const targetDeviceId = selectedPeer?.local ? undefined : selectedPeer?.id;
                    setTagEditor({ account: { ...account, tags: [...(account.tags ?? [])] }, targetDeviceId, initialTags: tagDrafts.current.get(`${targetDeviceId ?? 'local'}:${account.id}`) });
                  }}
                  onAction={handleAccountAction}
                  sendAction={sendAction}
                />
  );

  const openBrowserSwitchPicker = (targetDeviceId?: string, preferredAccountId?: string): void => {
    switchPopoverAnchor.current = document.activeElement instanceof HTMLElement ? document.activeElement.getBoundingClientRect() : undefined;
    const targetPeer = targetDeviceId === "local" ? pcOptions.find(peer => peer.local) : targetDeviceId ? pcOptions.find(peer => peer.id === targetDeviceId) : selectedPeer;
    if ((targetDeviceId && !targetPeer) || targetPeer?.connected === false) {
      showNotice({ level: "warning", message: "This system is offline. Reconnect it before switching accounts." });
      return;
    }
    const resolvedTarget = targetPeer && !targetPeer.local ? targetPeer.id : undefined;
    const accountsForTarget = resolvedTarget ? (snapshot.peerAccounts?.[resolvedTarget] ?? []) : snapshot.accounts;
    const accountIds = accountsForTarget
      .filter(
        (account) =>
          (!preferredAccountId || account.id === preferredAccountId) &&
          !account.isActive &&
          !account.switchQueued &&
          canRunAccountOnThisPc(account, isActionPending("switch", account.id), snapshot.settings.encryptedSyncRegistryOverrideEnabled)
      )
      .sort((left, right) => compareDashboardAutoQueueAccounts(left, right, capabilityThresholds))
      .map((account) => account.id);
    if (accountIds.length === 0) {
      showNotice({
        level: "warning",
        message:
          snapshot.lang === "zh"
            ? "没有可切换的账号——所有账号配额都已用完。"
            : snapshot.lang === "zh-hant"
              ? "沒有可切換的帳號——所有帳號配額都已用完。"
                : preferredAccountId ? "This account is already active or switching. Check its status in Dashboard." : "No other saved account is available. Add an account in Dashboard or wait for the current switch to finish."
      });
      return;
    }
    setBrowserActionRequest({ kind: "switch", accountIds, targetDeviceId: resolvedTarget });
  };

  const confirmBrowserAction = (request: BrowserActionRequest, submittedValues?: string[]): void => {
    setBrowserActionRequest(undefined);
    if (request.kind === "quotaWarning") {
      if (request.notificationId) postMessageToHost({ type: "dashboard:notification-response", notificationId: request.notificationId });
      const targetDeviceId = request.targetDeviceId === 'local' ? undefined : request.targetDeviceId;
      const choice = submittedValues?.[0];
      if (choice === "switch" && request.switchAccountId) {
        confirmBrowserAction({ kind: 'switch', accountIds: [request.switchAccountId], targetDeviceId });
      } else if (choice === "reset") {
        handleAccountAction("consumeResetCredit", request.accountId, { targetDeviceId });
      } else if (choice === "select") {
        openBrowserSwitchPicker(request.targetDeviceId ?? 'local');
      }
      return;
    }
    if (request.kind === "notification") {
      postMessageToHost({
        type: "dashboard:notification-response",
        notificationId: request.notificationId,
        action: submittedValues?.[0]
      });
      return;
    }
    if (request.kind === "disabledActiveAccount") {
      if (submittedValues?.[0] === "unload") {
        sendAction("unloadAuth", undefined, { targetDeviceId: request.targetDeviceId === 'local' ? undefined : request.targetDeviceId });
      } else {
        showNotice({
          level: "warning",
          message:
            "The account stays loaded until you manually choose Unload, including after restart."
        });
      }
      return;
    }
    if (request.kind === "switch") {
      if (request.targetDeviceId && !pcOptions.some(peer => peer.id === request.targetDeviceId && peer.connected)) {
        showNotice({ level: 'warning', message: 'This system is offline. Reconnect it before switching accounts.' }); return;
      }
      const accountId = request.accountIds[0];
      if (accountId) {
        const account = (
          request.targetDeviceId ? (snapshot.peerAccounts?.[request.targetDeviceId] ?? []) : snapshot.accounts
        ).find((candidate) => candidate.id === accountId);
        const claimedElsewhere = Boolean(account?.runningDeviceName && !account.runningOnThisDevice);
        if (claimedElsewhere && !snapshot.settings.encryptedSyncRegistryOverrideEnabled) {
          setBrowserActionRequest({
            kind: "password",
            action: "switch",
            accountId,
            targetDeviceId: request.targetDeviceId,
            title: "Switch claimed account",
            message: `Enter the shared password to enable Rescue on that PC and switch to ${getSensitiveDisplayValue(account?.email, state.privacyMode, "email", "this account")}.`,
            confirmPassword: false
          });
        } else {
          sendAction("switch", accountId, { targetDeviceId: request.targetDeviceId });
        }
      }
      return;
    }
    if (request.kind === "password") {
      const rotating = request.action === "configureEncryptedSync" && request.requireCurrentPassword === true;
      sendAction(request.action, request.accountId, {
        enabled: request.enabled,
        targetDeviceId: request.targetDeviceId,
        currentPassphrase: rotating ? submittedValues?.[0] : undefined,
        passphrase: rotating ? submittedValues?.[1] : submittedValues?.[0],
        passphraseConfirmation: rotating ? submittedValues?.[2] : submittedValues?.[1]
      });
      return;
    }
    sendAction(request.action, request.accountId, {
      accountIds: request.accountIds,
      ...('targetDeviceId' in request ? { targetDeviceId: request.targetDeviceId } : {}),
      confirmed: true
    });
  };

  const cancelBrowserAction = (request: BrowserActionRequest): void => {
    setBrowserActionRequest(undefined);
    if ((request.kind === 'notification' || request.kind === 'quotaWarning') && request.notificationId) postMessageToHost({ type: 'dashboard:notification-response', notificationId: request.notificationId });
    const message =
      request.kind === "switch"
        ? "Account switch cancelled."
        : request.kind === "password"
          ? `${request.title} cancelled.`
          : request.kind === "notification"
              ? "Notification dismissed."
              : request.kind === "disabledActiveAccount"
                ? "The disabled account stays loaded until you manually choose Unload, including after restart."
                : `${request.title} cancelled.`;
    showNotice({ level: "info", message }, request.kind === "confirm" && request.action === "consumeResetCredit");
  };

  const retryResetCredits = (request: BrowserActionRequest): void => {
    if (request.kind !== "confirm" || request.action !== "consumeResetCredit" || !request.accountId) return;
    const targetDeviceId = request.targetDeviceId === "local" ? undefined : request.targetDeviceId;
    setBrowserActionRequest({ ...request, resetCreditsLoading: true, resetCreditsError: undefined, resetCredits: undefined });
    const requestId = sendAction("getResetCredits", request.accountId, { targetDeviceId, automatic: true });
    if (requestId) resetCreditRequests.current.set(requestId, { accountId: request.accountId, targetDeviceId });
  };

  const handleConfigureEncryptedSync = (): void => {
    const configured = snapshot.encryptedSyncNeedsConfiguration !== true;
    setBrowserActionRequest({
      kind: "password",
      action: "configureEncryptedSync",
      title: configured ? "Change password" : "Set password",
      message: configured
        ? "Enter the current password and a new shared password. Existing browser sessions will be signed out, and every PC must use the new password."
        : "Create the one shared password used for cross-PC claim checks, optional full account sync, remote dashboard login, and protected controls.",
      confirmPassword: true,
      requireCurrentPassword: configured
    });
  };

  const handleSyncNow = (): void => {
    if (syncPending) return;
    setSyncNotice(undefined);
    if (snapshot.encryptedSyncNeedsConfiguration === true) {
      handleConfigureEncryptedSync();
      return;
    }
    sendAction("syncNow");
  };

  const handleRegistryOverride = (enabled: boolean): void => {
    if (!enabled) {
      sendAction("setEncryptedSyncRegistryOverride", undefined, { enabled });
      return;
    }
    setBrowserActionRequest({
      kind: "password",
      action: "setEncryptedSyncRegistryOverride",
      enabled,
      title: "Enable rescue override",
      message: "Enter the shared password to enable rescue override on this PC.",
      confirmPassword: false
    });
  };

  const acceptOnboarding = (): void => {
    setOnboardingError(undefined);
    setOnboardingStep("setup");
  };

  const submitOnboardingSetup = (values: { syncEnabled: boolean; password: string; confirmation: string }): void => {
    setOnboardingError(undefined);
    setOnboardingBusy(true);
    onboardingPendingRef.current = new Set();
    sendSetting("encryptedSyncEnabled", values.syncEnabled);
    if (values.syncEnabled) {
      onboardingPendingRef.current.add("configureEncryptedSync");
      sendAction("configureEncryptedSync", undefined, {
        passphrase: values.password,
        passphraseConfirmation: values.confirmation,
        deferSync: true
      });
    }
    if (onboardingPendingRef.current.size === 0) {
      setOnboardingBusy(false);
      setOnboardingStep("import");
      sendAction("inspectCurrentAuth");
    }
  };

  const importOnboardingCurrent = (): void => {
    setOnboardingError(undefined);
    setOnboardingBusy(true);
    sendAction("importCurrent");
  };

  const continueOnboardingCloudflare = (values: { cloudflaredDomain: string; dashboardEnabled: boolean }): void => {
    setOnboardingBusy(true);
    onboardingPendingRef.current = new Set();
    sendSetting("cloudflaredDomain", values.cloudflaredDomain);
    sendSetting("webDashboardEnabled", values.dashboardEnabled);
    setOnboardingStep("donation");
    setOnboardingBusy(false);
  };

  const finishOnboarding = (): void => {
    setOnboardingError(undefined);
    setOnboardingBusy(true);
    onboardingPendingRef.current = new Set(["completeOnboarding"]);
    sendAction("completeOnboarding");
  };

  const activeCodexRequest = codexPrompts.active?.request;
  const backgroundCodexRequest = questionNotifications.active ?? codexPrompts.background?.request;
  const reviewBackgroundCodexRequest = (): void => {
    if (!backgroundCodexRequest) return;
    if (backgroundCodexRequest.sourceMessageId) setQuestionToOpen({ id: backgroundCodexRequest.sourceMessageId, target: { id: backgroundCodexRequest.threadId, deviceId: backgroundCodexRequest.deviceId } });
    else setFocusCodexRequestKey(codexPromptKey(backgroundCodexRequest));
    const session = cliSessionsRef.current.find((candidate) =>
      sameCliSessionTarget(candidate, { id: backgroundCodexRequest.threadId, deviceId: backgroundCodexRequest.deviceId })
    );
    if (session) {
      selectCliSession(session);
    } else {
      selectCliSession({ id: backgroundCodexRequest.threadId, deviceId: backgroundCodexRequest.deviceId, remote: Boolean(backgroundCodexRequest.deviceId), title: "Session awaiting input", status: "unknown", projectPath: 'cwd' in backgroundCodexRequest ? backgroundCodexRequest.cwd : undefined });
    }
  };

  const codexRequestView = codexPrompts.active ? <CodexSessionRequest
    key={codexPromptKey(codexPrompts.active.request)} entry={codexPrompts.active} inline queuedCount={codexPrompts.entries.length - 1}
    connected={codexPrompts.connectedTo(codexPrompts.active)} checking={codexPrompts.checking}
    onCheck={() => codexPrompts.active && codexPrompts.check(codexPromptKey(codexPrompts.active.request))} onAnswer={codexPrompts.answer} onRespond={codexPrompts.respond}
  /> : undefined;

  const handleAutoSwitchLock = (lockMinutes: number): void => {
    if (!overviewAccount) {
      return;
    }
    sendAction("setAutoSwitchLock", overviewAccount.id, {
      lockMinutes
    });
  };

  const renderAddAccount = (inline: boolean, open: boolean) => (
    <AddAccountModal
      key={`${inline}:${modals.addAccountTab}:${modals.importRecoveryMode}:${modals.reauthorizeEmail ?? 'add'}`}
      sendAction={sendAction}
      open={open}
      inline={inline}
      connected={!connectionUnavailable && !selectedPeerOffline}
      title={modals.reauthorizeEmail !== undefined ? 'Reconnect account' : !inline && modals.addAccountTab === 'import' ? 'Import accounts' : 'Add account'}
      reauthorizeIdentity={modals.reauthorizeEmail !== undefined ? getSensitiveDisplayValue(modals.reauthorizeEmail, state.privacyMode, 'email', '') : undefined}
      tab={inline ? 'oauth' : modals.addAccountTab}
      recoveryImport={modals.importRecoveryMode}
      copy={snapshot.copy}
      oauthSession={modals.oauthSession}
      oauthCallbackUrl={modals.oauthCallbackUrl}
      oauthError={modals.oauthError}
      importFileReady={modals.importFileReady}
      importJsonError={modals.importJsonError}
      importResult={modals.importResult}
      copyFeedbackKey={modals.copyFeedbackKey}
      currentImportFeedback={modals.currentImportFeedback}
      currentImportFinished={modals.currentImportFinished}
      prepareOAuthPending={prepareOAuthPending}
      startOAuthAutoPending={startOAuthAutoPending}
      completeOAuthPending={completeOAuthPending}
      importCurrentPending={isActionPending("importCurrent")}
      importSharedPending={importSharedPending}
      saveApiPending={isActionPending('saveApiAccount')}
      onClose={() => modals.closeAddAccountModal(completeOAuthPending)}
      onCreateOauthLink={modals.handlePrepareOauthLink}
      onResetOAuth={modals.resetAccountOAuth}
      onCopyOauthLink={modals.handleCopyOauthLink}
      onOpenInBrowser={modals.handleStartOAuthAutoFlow}
      onOauthCallbackChange={modals.setOauthCallbackUrl}
      onCompleteOAuth={modals.handleCompleteOAuth}
      onImportCurrent={modals.handleImportCurrent}
      onImportFileSelected={modals.handleImportFileSelected}
      onSubmitImport={modals.handleSubmitImport}
    />
  );

  const syncFeedback = !state.settingsOpen && (syncPending || syncNotice)
    ? <p class="account-sync-feedback" role="status">{syncPending ? "Syncing account claims…" : syncNotice?.message}</p>
    : null;

  const renderAccountSection = (compact = false) => {
    const view = compact ? accountCenterView : uiPreferences.view;
    const tagFilter = availableTags.length || uiPreferences.accountTag ? <label class="dashboard-select-control account-tag-filter" title={`Filter by tag: ${uiPreferences.accountTag || 'All tags'}`}><span class="account-filter-icon"><TagIcon /></span><select aria-label="Filter by tag" value={uiPreferences.accountTag ?? ''} onChange={event => setUiPreferences(current => ({ ...current, accountTag: event.currentTarget.value }))}><option value="">All tags</option>{uiPreferences.accountTag && !availableTags.some(tag => tag.toLowerCase() === uiPreferences.accountTag!.toLowerCase()) ? <option value={uiPreferences.accountTag}>{uiPreferences.accountTag}</option> : null}{availableTags.map(tag => <option key={tag.toLowerCase()} value={tag.toLowerCase()}>{tag}</option>)}</select></label> : null;
    const statusOptions: Array<{ value: AccountFilter; label: string; count: number }> = [
      { value: 'all', label: resolveUiText('total', snapshot.lang), count: searchedAccounts.length },
      { value: 'enabled', label: resolveUiText('enabled', snapshot.lang), count: accountEnablement.enabled },
      { value: 'disabled', label: resolveUiText('disabled', snapshot.lang), count: accountEnablement.disabled },
      { value: 'claimed', label: resolveUiText('claimed', snapshot.lang), count: claimedAccountCount },
      { value: 'healthy', label: resolveUiText('valid', snapshot.lang), count: validAccountCount },
      { value: 'attention', label: resolveUiText('invalid', snapshot.lang), count: invalidAccountCount },
      { value: 'capable', label: resolveUiText('capable', snapshot.lang), count: capableAccountCount },
      { value: 'incapable', label: resolveUiText('incapable', snapshot.lang), count: incapableAccountCount }
    ];
    const statusFilter = <label class="dashboard-select-control account-status-filter" title={`Filter accounts: ${statusOptions.find(option => option.value === uiPreferences.filter)?.label ?? uiPreferences.filter}`}>
      <span class="account-filter-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 5h16l-6 7v6l-4 2v-8z" /></svg></span>
      <select aria-label="Filter accounts" value={uiPreferences.filter} onChange={event => setUiPreferences(current => ({ ...current, filter: event.currentTarget.value as AccountFilter }))}>
        {statusOptions.filter(option => option.value === 'all' || option.value === uiPreferences.filter || shouldShowAccountCountFilter(option.count, searchedAccounts.length)).map(option => <option key={option.value} value={option.value}>{option.label} {option.count}</option>)}
      </select>
    </label>;
    const displayFilters = (
      <>
        <label class="dashboard-select-control account-sort-control" title={`${resolveSortAriaLabel(snapshot.lang)}: ${resolveSortOptionLabel(accountSort, snapshot.lang)}`}>
          <span class="account-filter-icon"><SortIcon /></span>
          <select
            value={accountSort}
            onChange={(event) => setAccountSort(event.currentTarget.value as AccountSort)}
            aria-label={resolveSortAriaLabel(snapshot.lang)}
          >
            {(
              [
                "auto-queue",
                "quota",
                "time-left",
                "login-date",
                "date-added",
                "last-refresh",
                "last-used",
                "subscription-expiry",
                "account-type",
                "email",
                "status"
              ] as AccountSort[]
            ).map((sort) => (
              <option key={sort} value={sort}>
                {resolveSortOptionLabel(sort, snapshot.lang)}
              </option>
            ))}
          </select>
        </label>
        {!compact ? tagFilter : null}
        <label class="dashboard-select-control metric-priority-control" title={`${resolveUiText('metric', snapshot.lang)}: ${availableMetrics.find(metric => metric.key === uiPreferences.metricPriority)?.label ?? uiPreferences.metricPriority}`}>
          <span class="account-filter-icon"><MetricIcon /></span>
          <select
            value={uiPreferences.metricPriority}
            aria-label={resolveUiText("metric", snapshot.lang)}
            onChange={(event) =>
              setUiPreferences((current) => ({
                ...current,
                metricPriority: event.currentTarget.value as MetricPriority
              }))
            }
          >
            {availableMetrics.map((metric) => (
              <option key={metric.key} value={metric.key}>
                {metric.label} ·{" "}
                {metricAveragePercent(metric.key) == null ? "—" : `${metricAveragePercent(metric.key)}%`}
              </option>
            ))}
          </select>
        </label>
      </>
    );
    const viewToggle = (
      <button
        type="button"
        class="dashboard-view-toggle active"
        title={resolveUiText(view === "cards" ? "tableView" : "gridView", snapshot.lang)}
        aria-label={resolveUiText(view === "cards" ? "tableView" : "gridView", snapshot.lang)}
        onClick={() => {
          if (compact) setAccountCenterView(current => current === 'cards' ? 'list' : 'cards');
          else setUiPreferences((current) => ({
            ...current,
            view: current.view === "cards" ? "list" : "cards"
          }));
        }}
      >
        {view === "cards" ? <GridViewIcon /> : <TableViewIcon />}
      </button>
    );
    return (
          <section class={`section ${compact ? "cli-account-dashboard" : ""} dashboard-view-${view}`}>
            <div class="header accounts-section-header">
              <div>
                {compact ? <div class="account-filters" role="group" aria-label={snapshot.copy.savedAccounts}>
                  <span class="account-count-badges">
                    <button
                      class={`header-count-badge header-count-link ${uiPreferences.filter === "all" ? "is-selected" : ""}`}
                      type="button"
                      aria-pressed={uiPreferences.filter === "all"}
                      onClick={() => setUiPreferences((current) => ({ ...current, filter: "all" }))}
                    >
                      {resolveUiText("total", snapshot.lang)} {searchedAccounts.length}
                    </button>
                    {shouldShowAccountCountFilter(accountEnablement.enabled, searchedAccounts.length) ? (
                      <button
                        class={`header-count-badge is-enabled header-count-link ${uiPreferences.filter === "enabled" ? "is-selected" : ""}`}
                        type="button"
                        aria-pressed={uiPreferences.filter === "enabled"}
                        onClick={() => setUiPreferences((current) => ({ ...current, filter: "enabled" }))}
                      >
                        {resolveUiText("enabled", snapshot.lang)} {accountEnablement.enabled}
                      </button>
                    ) : null}
                    {shouldShowAccountCountFilter(accountEnablement.disabled, searchedAccounts.length) ? (
                      <button
                        class={`header-count-badge is-disabled header-count-link ${uiPreferences.filter === "disabled" ? "is-selected" : ""}`}
                        type="button"
                        aria-pressed={uiPreferences.filter === "disabled"}
                        onClick={() => setUiPreferences((current) => ({ ...current, filter: "disabled" }))}
                      >
                        {resolveUiText("disabled", snapshot.lang)} {accountEnablement.disabled}
                      </button>
                    ) : null}
                    {shouldShowAccountCountFilter(claimedAccountCount, searchedAccounts.length) ? (
                      <button
                        class={`header-count-badge is-claimed header-count-link ${uiPreferences.filter === "claimed" ? "is-selected" : ""}`}
                        type="button"
                        aria-pressed={uiPreferences.filter === "claimed"}
                        onClick={() => setUiPreferences((current) => ({ ...current, filter: "claimed" }))}
                      >
                        {resolveUiText("claimed", snapshot.lang)} {claimedAccountCount}
                      </button>
                    ) : null}
                    {shouldShowAccountCountFilter(validAccountCount, searchedAccounts.length) ? (
                      <button
                        class={`header-count-badge is-valid header-count-link ${uiPreferences.filter === "healthy" ? "is-selected" : ""}`}
                        type="button"
                        aria-pressed={uiPreferences.filter === "healthy"}
                        onClick={() => setUiPreferences((current) => ({ ...current, filter: "healthy" }))}
                      >
                        {resolveUiText("valid", snapshot.lang)} {validAccountCount}
                      </button>
                    ) : null}
                    {shouldShowAccountCountFilter(invalidAccountCount, searchedAccounts.length) ? (
                      <button
                        class={`header-count-badge header-count-link ${invalidAccountCount ? "is-invalid" : ""} ${uiPreferences.filter === "attention" ? "is-selected" : ""}`}
                        type="button"
                        aria-pressed={uiPreferences.filter === "attention"}
                        onClick={() => setUiPreferences((current) => ({ ...current, filter: "attention" }))}
                      >
                        {resolveUiText("invalid", snapshot.lang)} {invalidAccountCount}
                      </button>
                    ) : null}
                    {shouldShowAccountCountFilter(capableAccountCount, searchedAccounts.length) ? (
                      <button
                        class={`header-count-badge is-capable header-count-link ${uiPreferences.filter === "capable" ? "is-selected" : ""}`}
                        type="button"
                        aria-pressed={uiPreferences.filter === "capable"}
                        onClick={() => setUiPreferences((current) => ({ ...current, filter: "capable" }))}
                      >
                        {resolveUiText("capable", snapshot.lang)} {capableAccountCount}
                      </button>
                    ) : null}
                    {shouldShowAccountCountFilter(incapableAccountCount, searchedAccounts.length) ? (
                      <button
                        class={`header-count-badge header-count-link ${incapableAccountCount ? "is-incapable" : ""} ${uiPreferences.filter === "incapable" ? "is-selected" : ""}`}
                        type="button"
                        aria-pressed={uiPreferences.filter === "incapable"}
                        onClick={() => setUiPreferences((current) => ({ ...current, filter: "incapable" }))}
                      >
                        {resolveUiText("incapable", snapshot.lang)} {incapableAccountCount}
                      </button>
                    ) : null}
                  </span>
                </div> : null}
              </div>
              {compact ? <div class="account-center-actions" role="group" aria-label="Account actions">
                <WorkspaceMenu label="More account actions" icon={<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.8" fill="currentColor" /><circle cx="12" cy="12" r="1.8" fill="currentColor" /><circle cx="19" cy="12" r="1.8" fill="currentColor" /></svg>}>
                  <button type="button" role="menuitem" disabled={isActionPending('refreshAll')} onClick={() => sendAction('refreshAll')}>{renderRefreshIcon()} Refresh all quotas</button>
                  <button type="button" role="menuitem" disabled={syncPending} onClick={handleSyncNow}>Sync now</button>
                  <button type="button" role="menuitem" onClick={() => setTagManager({ deviceId: selectedPeer?.local ? undefined : selectedPeer?.id })}>Manage tags</button>
                  <button type="button" role="menuitem" onClick={modals.openImportModal}>Import accounts</button>
                  {tagFilter ? <div class="account-center-options" role="group" aria-label="Account display options">{tagFilter}</div> : null}
                </WorkspaceMenu>
              </div> : null}
            </div>
            <div class="dashboard-account-toolbar">
              <label class="account-search-control">
                <SearchIcon />
                <input
                  ref={compact ? undefined : searchInputRef}
                  name="account-search"
                  type="text"
                  role="searchbox"
                  inputMode="search"
                  autoComplete="off"
                  value={uiPreferences.accountSearch}
                  onInput={(event) =>
                    setUiPreferences((current) => ({ ...current, accountSearch: event.currentTarget.value }))
                  }
                  placeholder={resolveUiText("search", snapshot.lang)}
                  aria-label={resolveUiText("search", snapshot.lang)}
                />
                {uiPreferences.accountSearch ? (
                  <button
                    type="button"
                    aria-label={resolveUiText("clear", snapshot.lang)}
                    onClick={() => setUiPreferences((current) => ({ ...current, accountSearch: "" }))}
                  >
                    ×
                  </button>
                ) : null}
              </label>
              {selectedCount > 0 ? (
                <BatchSelectionBar
                  compact
                  copy={snapshot.copy}
                  selectedCount={selectedCount}
                  refreshPending={batchRefreshPending}
                  resyncPending={batchResyncPending}
                  removePending={batchRemovePending}
                  sharePending={sharePending}
                  autoResetPending={isActionPending('batchSetAccountAutoResetAllowed')}
                  onAutoReset={allowed => sendAction('batchSetAccountAutoResetAllowed', undefined, { accountIds: state.selectedAccountIds, autoResetAllowed: allowed })}
                  onRefresh={() => sendAction("batchRefresh", undefined, { accountIds: state.selectedAccountIds })}
                  onResync={() => sendAction("batchResyncProfile", undefined, { accountIds: state.selectedAccountIds })}
                  onRemove={() => {
                    setBrowserActionRequest({
                      kind: "confirm",
                      action: "batchRemove",
                      accountIds: state.selectedAccountIds,
                      title: "Remove selected accounts",
                      message: `Remove ${selectedCount} selected account${selectedCount === 1 ? "" : "s"}?`,
                      confirmLabel: "Remove",
                      danger: true
                    });
                  }}
                  onShare={handleShareTokens}
                />
              ) : <>
                {!compact ? statusFilter : null}
                {displayFilters}
                <div class="dashboard-view-controls">
                  {viewToggle}
                </div>
              </>}
            </div>
            {compact ? syncFeedback : null}
            <div class="accounts-grid">
              {sortedAccounts.map((account) => (
                renderSavedAccount(account, view === "list")
              ))}
              {sortedAccounts.length === 0 ? (
                <div class="accounts-empty-filter">{resolveUiText("noResults", snapshot.lang)}</div>
              ) : null}
            </div>
          </section>
    );
  };

  const dashboardContent = (<>
        {snapshot.indexHealth.status !== "healthy" ? (
          <section class="section">
            <RecoveryPanel
              copy={snapshot.copy}
              health={snapshot.indexHealth}
              restoreBackupPending={restoreBackupPending}
              restoreAuthPending={restoreAuthPending}
              restoreJsonPending={importSharedPending && modals.importRecoveryMode}
              onRestoreBackup={() => sendAction("restoreFromBackup")}
              onRestoreAuth={() => sendAction("restoreFromAuthJson")}
              onImportJson={modals.openRecoveryImportModal}
            />
          </section>
        ) : null}
        <section class="section">
          <div class="hero">
            <div class="brand">
              <span id="dashboard-sidebar-toggle-slot" class="content-sidebar-slot" />
              <img class="brand-logo" src={snapshot.logoUri} alt="" aria-hidden="true" width="28" height="28" />
              <div class="brand-copy">
                <h1><span class="brand-name">Codex Manager</span><span class="brand-version" aria-label={`Version ${packageJson.version}`}>v{packageJson.version}</span></h1>
                <p>{brandSubtitle}</p>
              </div>
            </div>
            <div class="hero-settings">
              {snapshot.settings.cliIntegrationEnabled === true ? (
                <CliSessionsMenu
                  browser={isWorkspaceHost}
                  autoResumeEnabled={snapshot.settings.autoResumeEnabled === true}
                  onAutoResume={(session, enabled) => requestSessionAction("setCodexSessionAutoResume", session, { autoResumeEnabled: enabled })}
                  onQueue={(session, enabled, priority) => requestSessionAction("setCodexSessionQueue", session, { queueEnabled: enabled, sessionQueuePriority: priority ?? 3 })}
                  sessions={runningCliSessions}
                  peers={pcOptions}
                  ready={liveSessionListReceived.current || runningCliSessions.some(session => isCodexSessionRunningForDisplay(session) || session.interrupted === true)}
                  error={cliSessionsError}
                  connected={(!isBrowserDashboard || !connectionUnavailable) && selectedPeer?.connected !== false}
                  loading={cliListLoading}
                  isSessionPending={session => state.pendingActions.some(request => sameCliSessionTarget(sessionActionRequests.current.get(request.requestId), session))}
                  onOpen={(session) => {
                    if (isWorkspaceHost) {
                      setCliSessionsMenuOpen(false);
                      selectCliSession(session);
                    } else requestSessionAction(session.status === "running" ? "openCodexCliSession" : "resumeCodexSessions", session, { openInVsCode: true });
                  }}
                  lang={snapshot.lang}
                  privacyMode={state.privacyMode}
                  open={cliSessionsMenuOpen}
                  onToggle={() => {
                    setCliSessionsMenuOpen((current) => !current);
                    if (!cliSessionsMenuOpen) requestCliSessions();
                  }}
                  onClose={() => setCliSessionsMenuOpen(false)}
                  onRetry={() => { setCliSessionsError(undefined); requestCliSessions(true, true); }}
                  onManage={() => {
                    setCliSessionsMenuOpen(false);
                    openCliSessions();
                  }}
                />
              ) : null}
              <button
                id="donateButton"
                class="settings-btn refresh-view-btn action-btn icon-only"
                type="button"
                title="Donate"
                aria-label="Donate"
                onClick={() => setDonationOpen(true)}
              >
                <span class="button-face">
                  <span class="button-label">♡</span>
                </span>
              </button>
              <button id="privacyToggleButton" class="settings-btn action-btn icon-only" type="button" title={privacyToggleLabel} aria-label={privacyToggleLabel} aria-pressed={state.privacyMode} disabled={isActionPending('setPrivacyMode')} onClick={handlePrivacyToggle}><span class="button-face"><span class="button-icon">{state.privacyMode ? <EyeOffIcon /> : <EyeIcon />}</span></span></button>
              <button
                id="settingsOpenButton"
                class="settings-btn action-btn icon-only settings-alert-trigger"
                type="button"
                title={snapshot.copy.settingsTitle}
                aria-label={snapshot.copy.settingsTitle}
                aria-description={snapshot.encryptedSyncNeedsConfiguration ? "Password required" : undefined}
                onClick={() => dispatch({ type: "open-settings" })}
              >
                <span class="button-face">
                  <span class="button-icon">⚙</span>
                </span>
                {snapshot.encryptedSyncNeedsConfiguration ? <span class="settings-alert-badge" aria-hidden="true">!</span> : null}
              </button>
              <button
                id="aboutOpenButton"
                class="settings-btn action-btn about-btn"
                type="button"
                title={resolveAboutTitle(snapshot.lang)}
                aria-label={resolveAboutTitle(snapshot.lang)}
                onClick={() => setAboutOpen(true)}
              >
                <span class="button-face">
                  <span class="button-icon">
                    <InfoIcon />
                  </span>
                </span>
              </button>
            </div>
          </div>
          <OverviewSection
            account={overviewAccount}
            accounts={displayedAccounts}
            hasAccounts={displayedAccounts.length > 0}
            lang={snapshot.lang}
            copy={snapshot.copy}
            settings={snapshot.settings}
            now={state.now}
            privacyMode={state.privacyMode}
            onManageTags={() => setTagManager({ deviceId: selectedPeer?.local ? undefined : selectedPeer?.id })}
            disabled={snapshot.indexHealth.status === "corrupted_unrecoverable"}
            addPending={prepareOAuthPending}
            refreshAllPending={isActionPending("refreshAll")}
            consumeResetCreditPending={Boolean(
              overviewAccount && isActionPending("consumeResetCredit", overviewAccount.id)
            )}
            emptyAccountContent={!overviewAccount && !modals.addAccountModalOpen ? renderAddAccount(true, true) : undefined}
            metricPriority={uiPreferences.metricPriority}
            usageGraphData={usageGraphDataSourceRef.current === selectedPeerId ? usageGraphData : undefined}
            capacityHistory={!selectedPeer || selectedPeer.local ? snapshot.capacityHistory : undefined}
            usageGraphError={usageGraphError}
            usageGraphPending={isActionPending("getUsageGraph")}
            usageGraphRevision={`${snapshot.usageSummary?.revision ?? 0}:${usageGraphVersion}:${snapshot.settings.tokenHistoryRetentionDays ?? 30}`}
            usageGraphSource={selectedPeerId}
            usageGraphPaused={isWorkspaceHost && isCliSessionsPath(browserPath) && !dashboardTarget}
            onLoadUsageGraph={(query) => {
              setUsageGraphError(undefined);
              usageGraphSourceRef.current = selectedPeerId;
              usageGraphRequestRef.current = sendAction("getUsageGraph", undefined, { usageGraph: query });
            }}
            dailyUsagePending={Boolean(overviewAccount && isActionPending("getDailyUsage", overviewAccount.id))}
            tokenHistoryRefresh={tokenHistoryRefresh}
            onSetAutoSwitchLock={handleAutoSwitchLock}
            onAddAccount={
              overviewAccount
                ? modals.openAddAccountModal
                : () => document.querySelector<HTMLInputElement>("#inline-add-account-panel .oauth-link-input")?.focus()
            }
            onOnboard={() => {
              setOnboardingError(undefined);
              setOnboardingStep("agreement");
              setOnboardingImportCompleted(false);
              setOnboardingOpen(true);
            }}
            onRefreshAll={() => sendAction("refreshAll")}
            onConfigureSync={handleConfigureEncryptedSync}
            onSyncNow={handleSyncNow}
            syncPending={syncPending}
            switchPending={
              isActionPending("switch") || displayedAccounts.some((account) => isActionPending("switch", account.id))
            }
            reloadPending={Boolean(overviewAccount && isActionPending("reloadPrompt", overviewAccount.id))}
            registryOverridePending={isActionPending("setEncryptedSyncRegistryOverride")}
            onSetRegistryOverride={handleRegistryOverride}
            onConsumeResetCredit={() => {
              if (overviewAccount) handleAccountAction("consumeResetCredit", overviewAccount.id);
            }}
            onSwitchAccount={() => {
              // Keep account selection beside the dashboard action. Command
              // Palette/tree commands continue to use native Quick Pick.
              openBrowserSwitchPicker();
            }}
            onReloadAccount={() => {
              if (overviewAccount) handleAccountAction("reloadPrompt", overviewAccount.id, { forceReload: true });
            }}
            onUnloadAuth={() => sendAction("unloadAuth")}
            onEnableAllValid={() => sendAction("enableAllValid")}
            onDisableAll={() => sendAction("disableAll")}
            onSetCapacityEnabled={(enabled) => sendSetting("modelCapacityTagsEnabled", enabled)}
            onClearCapacityTags={() => sendAction("clearCapacityTags")}
            clearCapacityPending={isActionPending("clearCapacityTags")}
            showCliSessions={snapshot.settings.cliIntegrationEnabled === true}
            onOpenCliSessions={openCliSessions}
            onOpenCodex={cliComposerConfig?.standalone ? undefined : () => sendAction("openNewCodexWebview")}
            onResumeSessions={() => sendAction("resumeCodexSessions")}
            resumeSessionsPending={isActionPending("resumeCodexSessions")}
            codexOpenPending={isActionPending("openNewCodexWebview")}
          />
          {syncFeedback}
        </section>
        {displayedAccounts.length > 0 ? (
          renderAccountSection()
        ) : null}
  </>);

  return (
    <>
      <a class="skip-link" href="#dashboard-main">
        Skip to main content
      </a>
      {notice
        ? createPortal(
            <div class="dashboard-notice-stack" aria-label="Notifications" aria-live="polite">
              {notice ? <div
                key={notice.id}
                class={`dashboard-notice is-${notice.level}`}
                role={notice.level === "error" ? "alert" : "status"}
              >
                <span>{notice.message}{notice.actionError ? <small class="dashboard-notice-action-error" role="alert">{notice.actionError}</small> : null}</span>
                <button
                  type="button"
                  aria-label="Dismiss notification"
                  onClick={() => {
                    noticeControllerRef.current?.dismiss(notice.id);
                    closeBrowserPush();
                  }}
                >
                  ×
                </button>
              </div> : null}
            </div>, document.body
          )
        : null}
      {isCliSessionsPath(browserPath) && backgroundCodexRequest && (backgroundCodexRequest.kind === 'question' || !activeCodexRequest)
        ? createPortal(
            <div class="codex-request-background" role="alert">
              <span>{sameCliSessionTarget({ id: backgroundCodexRequest.threadId, deviceId: backgroundCodexRequest.deviceId }, currentSessionTarget()) ? 'Your answer is needed' : 'Question in another chat'}</span>
              <button type="button" onClick={reviewBackgroundCodexRequest}>{backgroundCodexRequest.kind==='question'?'Answer':'Review'}</button>
              <button type="button" class="codex-request-dismiss" aria-label="Dismiss request notification" title="Dismiss notification" onClick={() => { if (questionNotifications.active) { codexPrompts.dismiss(codexPromptKey(questionNotifications.active)); questionNotifications.dismiss(questionNotifications.active); } else codexPrompts.dismiss(codexPromptKey(backgroundCodexRequest)); }}>×</button>
            </div>,
            document.body
          )
        : null}
      <main
        id="dashboard-main"
        class={`panel dashboard-density-compact dashboard-view-${uiPreferences.view} ${state.privacyMode ? "privacy-hidden" : ""} ${isWorkspaceHost && isCliSessionsPath(browserPath) ? "workspace-route-dashboard-hidden" : ""}`}
      >
        {!hasBrowserWorkspaceShell(browserPath) ? recovery : null}
        <fieldset class="dashboard-action-scope dashboard-content" aria-label="Dashboard actions">
        <div hidden={!apiTokenOpen} class="api-page-container">
      <ApiWorkspace
        open={apiTokenOpen}
        view={apiView}
        onViewChange={view => {
          const url = new URL(window.location.href);
          url.pathname = API_VIEW_PATHS[view];
          navigateDashboardPath(`${url.pathname}${url.search}`, setBrowserPath);
        }}
        baseUrl={snapshot.apiBaseUrl}
        privacyMode={state.privacyMode}
        token={apiToken}
        tokenId={apiTokenId}
        tokens={apiTokens}
        proxy={apiProxy}
        projects={apiProjects}
        error={apiError}
        notice={apiNotice}
        uncertain={apiUncertain}
        loading={Boolean(apiRequests.current.list) && isActionPending("listApiTokens")}
        onRefresh={() => sendApiRequest("listApiTokens")}
        connected={!isBrowserDashboard || !connectionUnavailable}
        enabled={snapshot.settings.apiAccessEnabled === true}
        onClearProxyLogs={() => sendApiRequest("clearApiProxyLogs")}
        clearingProxyLogs={isActionPending("clearApiProxyLogs")}
        pending={isActionPending("clearApiProxyLogs") || isActionPending("saveApiProxyModelMapping") || isActionPending("generateApiToken") || isActionPending("editApiToken") || isActionPending("copyApiToken") || isActionPending("revokeApiToken")}
        onGenerate={(name, projectPaths, permissions) => sendApiRequest('generateApiToken', { tokenName:name, tokenProjectPaths:projectPaths, tokenPermissions:permissions })}
        onEdit={(token, name, projectPaths, permissions) => sendApiRequest('editApiToken', { tokenId: token.id, expectedApiToken: token, tokenName: name, tokenProjectPaths: projectPaths, tokenPermissions: permissions })}
        onCopy={tokenId => { setApiToken(undefined); setApiTokenId(undefined); sendApiRequest('copyApiToken', {tokenId}); }}
        onSaveMapping={(claudeMapping, adaptiveEffort, claudeContextWindows) => sendApiRequest("saveApiProxyModelMapping", { claudeMapping, expectedClaudeMapping: apiProxy?.claudeMapping, adaptiveEffort, expectedAdaptiveEffort: apiProxy?.adaptiveEffort ?? "high", claudeContextWindows, expectedClaudeContextWindows: apiProxy?.claudeContextWindows })}
        onRevoke={tokenId => sendApiRequest('revokeApiToken',{tokenId})}
      />
        </div>
        <div hidden={browserPath !== '/tasks'}><TaskBoard onTitleItemChange={setTaskTitleItem} onActionFeedback={showNotice} active={browserPath === '/tasks'}
          sessions={cliSessions} composerConfig={cliComposerConfig} liveStates={cliLiveStates} peers={pcOptions} projects={cliComposerConfig?.projects} systemName={selectedPeer?.name}
          selectedSystem={selectedPeer?.id}
          connected={(!isBrowserDashboard || !connectionUnavailable) && selectedPeer?.connected !== false}
          targetDeviceId={selectedPeer?.local ? undefined : selectedPeer?.id}
          sendAction={sendAction} onOpenSession={selectCliSession}
        /></div>
        {!dashboardTarget && browserPath !== '/tasks' && !apiTokenOpen && snapshot.office?.role !== "user" ? dashboardContent : null}
        </fieldset>
      </main>

      {dashboardTarget ? createPortal(<div class={`panel dashboard-density-compact workspace-dashboard-content ${state.privacyMode ? "privacy-hidden" : ""}`}><fieldset class="dashboard-action-scope dashboard-content" aria-label="Dashboard actions">{dashboardContent}</fieldset></div>, dashboardTarget) : null}

      <SettingsOverlay
        userWorkspaceRoot={cliComposerConfig?.projects?.[0]?.path}
        onUserFeedback={showNotice}
        onUserWorkspaceNavigate={action=>{setUserWorkspaceNavigation(action);dispatch({type:"close-settings"});}}
        connected={!isBrowserDashboard || !connectionUnavailable}
        targetConnected={selectedPeer?.connected !== false}
        onSetCrossPcSyncEnabled={(enabled) => sendAction("setCrossPcSyncEnabled", undefined, { enabled })}
        crossPcSyncPending={isActionPending("setCrossPcSyncEnabled")}
        open={state.settingsOpen}
        initialSection={initialSettingsSection}
        copy={snapshot.copy}
        lang={snapshot.lang}
        settings={snapshot.settings}
        office={snapshot.office}
        tokenAutomation={snapshot.tokenAutomation}
        encryptedSyncNeedsConfiguration={Boolean(snapshot.encryptedSyncNeedsConfiguration)}
        encryptedSyncNeedsSettingsSync={Boolean(snapshot.encryptedSyncNeedsSettingsSync)}
        syncNotice={syncPending ? undefined : syncNotice}
        usageHistoryCount={snapshot.usageSummary?.count ?? 0}
        onClose={() => dispatch({ type: "close-settings" })}
        webviewZoom={webviewZoom}
        onWebviewZoom={setWebviewZoom}
        onPatchSettings={patchSettings}
        onSendSetting={sendSetting}
        onAutoRefreshToggle={handleAutoRefreshToggle}
        onAutoRefreshValue={handleAutoRefreshValue}
        onAutoRefreshCurrentToggle={handleAutoRefreshCurrentToggle}
        onAutoRefreshCurrentValue={handleAutoRefreshCurrentValue}
        onThresholdPreview={handleThresholdPreview}
        onThresholdCommit={handleThresholdCommit}
        onPickCodexAppPath={() => postMessageToHost({ type: "dashboard:pickCodexAppPath" })}
        onClearCodexAppPath={() => postMessageToHost({ type: "dashboard:clearCodexAppPath" })}
        onClearUsageHistory={() => { sendAction('clearUsageHistory',undefined,{targetDeviceId:selectedPeerId}); }}
        onClearCapacityHistory={deviceId => {
          setCapacityHistoryClearNotice(undefined);
          const requestId = sendAction('clearCapacityHistory', undefined, { targetDeviceId: deviceId, confirmed: true });
          capacityHistoryClearRequest.current = { requestId, deviceId };
        }}
        clearCapacityHistoryPending={isActionPending('clearCapacityHistory')}
        capacityHistoryNotice={capacityHistoryClearNotice?.deviceId === browserPresenceTargetDeviceId ? capacityHistoryClearNotice?.notice : undefined}
        onExportBackup={handleExportBackup}
        onShowLogs={() => setLogConsoleOpen(true)}
        sendAction={sendAction}
        targetDeviceId={selectedPeer?.local ? undefined : selectedPeer?.id}
        targetName={getSensitiveDisplayValue(selectedPeer?.name ?? "This system", state.privacyMode, "name")}
        onImportBackup={modals.openImportModal}
        onConfigureSync={handleConfigureEncryptedSync}
        onSyncNow={handleSyncNow}
        syncPending={syncPending}
        onSetRegistryOverride={handleRegistryOverride}
        registryOverridePending={isActionPending("setEncryptedSyncRegistryOverride")}
      />
      <ModalShell open={logConsoleOpen && state.settingsOpen} title="System log" closeLabel="Close log" className="dashboard-log-modal" onClose={() => setLogConsoleOpen(false)}>
        <div class="settings-actions">
          <button class="settings-action-btn" type="button" disabled={connectionUnavailable || isActionPending("viewLogs")} onClick={refreshLogConsole}>Refresh</button>
          <button class="settings-action-btn" type="button" disabled={connectionUnavailable || isActionPending("downloadLogs")} onClick={() => { logDownloadRequestRef.current = sendAction("downloadLogs"); }}>Download</button>
          <ClearLogsButton label="Clear all system logs" disabled={connectionUnavailable || isActionPending("clearLogs")} onClear={() => { setLogClearNotice(undefined); setLogConsoleError(undefined); sendAction("clearLogs"); }} />
        </div>
        {logConsoleError ? <div role="alert" class="settings-note">{logConsoleError}</div> : logClearNotice ? <div role="status" class="settings-note">{logClearNotice}</div> : null}
        {logConsoleLimited && <div class="settings-note">Showing the latest 1,000 records.</div>}
        <SystemLogConsole open={logConsoleOpen} records={logConsoleRecords} loading={isActionPending("viewLogs")} emptyMessage={logConsoleError && !logConsoleRecords.length ? "No records loaded." : undefined} />
      </ModalShell>



      {isBrowserDashboard && !isCliSessionsPath(browserPath) && !state.settingsOpen && <BrowserNotifications offerOnLoad />}
      <OnboardingModal
        open={onboardingOpen}
        step={onboardingStep}
        settings={snapshot.settings}
        lang={snapshot.lang}
        currentAuthEmail={currentAuthEmail}
        currentAuthAlreadyAdded={currentAuthAlreadyAdded}
        busy={onboardingBusy}
        error={onboardingError}
        importCompleted={onboardingImportCompleted}
        onClose={() => setOnboardingOpen(false)}
        onAccept={acceptOnboarding}
        onSubmitSetup={submitOnboardingSetup}
        onImportCurrent={importOnboardingCurrent}
        onContinueImport={() => {
          setOnboardingError(undefined);
          setOnboardingStep("cloudflare");
        }}
        onContinueCloudflare={continueOnboardingCloudflare}
        onOpenExternal={openExternalLink}
        onFinish={finishOnboarding}
      />

      <ModalShell
        open={donationOpen}
        title="Donate to Codex Manager"
        closeLabel={snapshot.copy.closeModal}
        className="dashboard-modal-compact"
        onClose={() => setDonationOpen(false)}
      >
        <DonationDetails onOpenExternal={openExternalLink} />
      </ModalShell>

      <AboutModal
        open={aboutOpen}
        lang={snapshot.lang}
        logoUri={snapshot.logoUri}
        version={packageJson.version}
        onClose={() => setAboutOpen(false)}
        onOpenExternal={openExternalLink}
      />

      {tagEditor ? <AccountTagsModal key={`${tagEditor.targetDeviceId ?? 'local'}:${tagEditor.account.id}`} account={tagEditor.account} initialTags={tagEditor.initialTags} privacyMode={state.privacyMode}
        connected={(!isBrowserDashboard || !connectionUnavailable) && (!tagEditor.targetDeviceId || snapshot.connectedPeers?.some(peer => peer.id === tagEditor.targetDeviceId && peer.connected) === true)}
        results={submissionResults} onClose={() => setTagEditor(undefined)} onSave={(tags, expectedTags) => {
          tagDrafts.current.set(`${tagEditor.targetDeviceId ?? 'local'}:${tagEditor.account.id}`, [...tags]);
          const requestId = sendAction('setAccountTags', tagEditor.account.id, { tags, expectedTags, targetDeviceId: tagEditor.targetDeviceId });
          tagRequests.current.set(requestId, { accountId: tagEditor.account.id, deviceId: tagEditor.targetDeviceId });
          setTagEditor(undefined);
          while (tagRequests.current.size > 32) tagRequests.current.delete(tagRequests.current.keys().next().value!);
          return requestId;
        }} /> : null}
      {tagManager ? <TagManagerModal key={tagManager.deviceId ?? 'local'} accounts={tagManager.deviceId ? snapshot.peerAccounts?.[tagManager.deviceId] ?? [] : snapshot.accounts}
        connected={(!isBrowserDashboard || !connectionUnavailable) && (!tagManager.deviceId || snapshot.connectedPeers?.some(peer => peer.id === tagManager.deviceId && peer.connected) === true)}
        results={submissionResults} onClose={() => setTagManager(undefined)} onFilter={tag => {
          setSelectedPeerId(tagManager.deviceId ?? 'local');
          setUiPreferences(current => ({ ...current, accountTag: tag.toLowerCase(), accountSearch: '', filter: 'all' }));
          setTagManager(undefined);
        }} onAction={(tagName, tagOperation, accountIds, tagReplacement) => {
          const requestId = sendAction('manageAccountTag', undefined, { tagName, tagOperation, accountIds, tagReplacement, confirmed: true, targetDeviceId: tagManager.deviceId });
          tagManagementRequests.current.set(requestId, { deviceId: tagManager.deviceId });
          while (tagManagementRequests.current.size > 32) tagManagementRequests.current.delete(tagManagementRequests.current.keys().next().value!);
          return requestId;
        }} /> : null}
      <AccountInfoModal
        account={isBrowserDashboard ? accountInfoAccount : undefined}
        issueHistory={accountInfo?.deviceId ? undefined : capacityByAccount.get(accountInfoAccount?.id ?? '')}
        issueHistoryAvailable={!accountInfo?.deviceId && Boolean(capacityHistory && !capacityHistory.unavailable)}
        lang={snapshot.lang}
        privacyMode={state.privacyMode}
        closeLabel={snapshot.copy.closeModal}
        onClose={() => setAccountInfo(undefined)}
      />

      {
        <BrowserActionModal
          sendAction={sendAction}
          authenticatedMaster={snapshot.office?.id === "master"}
          request={browserActionRequest}
          anchor={switchPopoverAnchor.current}
          accounts={
            browserActionRequest?.kind === "switch"
              ? browserActionRequest.targetDeviceId ? (snapshot.peerAccounts?.[browserActionRequest.targetDeviceId] ?? []) : snapshot.accounts
              : displayedAccounts
          }
          lang={snapshot.lang}
          privacyMode={state.privacyMode}
          closeLabel={snapshot.copy.closeModal}
          onCancel={cancelBrowserAction}
          onConfirm={confirmBrowserAction}
          onRetry={retryResetCredits}
          presentation={isBrowserDashboard ? "modal" : "popover"}
        />
      }

      {isWorkspaceHost && hasBrowserWorkspaceShell(browserPath)
        ? createPortal(
            <CliSessionsPage
              userNavigation={userWorkspaceNavigation}
              officeUser={snapshot.office?.role === "user" ? snapshot.office : undefined}

              officeFeatures={snapshot.office?.role === "user" ? snapshot.office.features : undefined}
              hostConnected={!connectionUnavailable && !reloadInProgress}
              systemInfoEnabled={true}
              quotaWarningSettings={snapshot?.settings}
              connectionStatus={null}
              browser={isWorkspaceHost}
              nativeWorkspace={isNativeWorkspace}
              onNativeTool={(tool, projectPath, filePath, url) => postMessageToHost({ type: "dashboard:native-tool", tool, projectPath, filePath, url })}
              standalone={cliComposerConfig?.standalone}
              dashboardMode={browserPath === "/" || browserPath === "/tasks" || apiTokenOpen}
              taskBoardActive={browserPath === '/tasks'}
              apiActive={apiTokenOpen}
              onTasks={() => navigateDashboardPath('/tasks', setBrowserPath)}
              apiEnabled={snapshot?.settings.apiAccessEnabled === true}
              onApi={() => navigateDashboardPath(API_VIEW_PATHS.keys, setBrowserPath)}
              showLogout={isBrowserDashboard}
              privacyMode={state.privacyMode}
              autoResumeEnabled={snapshot?.settings.autoResumeEnabled === true}
              sessions={cliSessions}
                attentionSessionKeys={codexPrompts.entries.filter(entry => !entry.responseId).map(entry => cliSessionTargetKey({ id: entry.request.threadId, deviceId: entry.request.deviceId }))}
              selectedSession={selectedCliSession}
              openQuestionId={questionToOpen && sameCliSessionTarget(questionToOpen.target, selectedCliSession) ? questionToOpen.id : undefined}
              onQuestionOpened={() => setQuestionToOpen(undefined)}
              requestPanel={codexRequestView}
              messages={combineCliLiveMessages(cliHistoryPage?.view === openHistoryView.current && cliHistoryPage?.older.length ? [...cliHistoryPage.older, ...cliSessionMessages] : cliSessionMessages, selectedCliSession && !historicalStreams.current.has(cliLiveStates[cliSessionTargetKey(selectedCliSession)]?.streamId ?? "") ? cliLiveStates[cliSessionTargetKey(selectedCliSession)] : undefined)}
              historyWarnings={cliHistoryPage?.view === openHistoryView.current ? cliHistoryPage?.warnings : undefined}
              onLoadOlderMessages={selectedCliSession && cliHistoryPage?.view === openHistoryView.current && cliHistoryPage?.olderThan ? () => requestCliSessionMessages(selectedCliSession.id, selectedCliSession.deviceId, true, false, { before: cliHistoryPage.olderThan }) : undefined}
              liveState={selectedCliSession ? cliLiveStates[cliSessionTargetKey(selectedCliSession)] : undefined}
              liveStates={cliLiveStates}
              connected={!connectionUnavailable && !reloadInProgress && selectedPeer?.connected !== false && (!selectedCliSession?.deviceId || pcOptions.some((peer) => peer.id === selectedCliSession.deviceId && peer.connected))}
              submissionResults={submissionResults}
              steering={Boolean(selectedCliSession && [...steerRequests.current].some(requestId => sameCliSessionTarget(turnRequests.current.get(requestId), selectedCliSession)))}
              composerConfig={cliComposerConfig}
              loading={cliListLoading}
              messagesLoading={state.pendingActions.some(request => {
                const target = messageRequests.current.get(request.requestId);
                return target?.before === undefined && sameCliSessionTarget(target, selectedCliSession);
              })}
              olderMessagesLoading={state.pendingActions.some(request => {
                const target = messageRequests.current.get(request.requestId);
                return target?.before !== undefined && sameCliSessionTarget(target, selectedCliSession);
              })}
              sending={isActionPending("sendCodexCliSessionMessage") && [...turnRequests.current.values()].some((target) => sameCliSessionTarget(target, selectedCliSession))}
              stopping={isActionPending("cancelCodexCliSessionTurn")}
              isSessionPending={session => state.pendingActions.some(request => sameCliSessionTarget(sessionActionRequests.current.get(request.requestId), session))}
              mutating={(isBrowserDashboard && connectionUnavailable) || state.pendingActions.some(request => sameCliSessionTarget(sessionActionRequests.current.get(request.requestId), selectedCliSession))}
              goalUpdating={isActionPending("setCodexSessionGoalStatus")}
              onGoalStatus={(status) => selectedCliSession && requestSessionAction("setCodexSessionGoalStatus", selectedCliSession, { goalStatus: status, ...(status === 'clear' ? { confirmed: true } : {}) })}
              onResume={(session) => requestSessionAction("resumeCodexSessions", session)}
              onAutoResume={(session, enabled) => requestSessionAction("setCodexSessionAutoResume", session, { autoResumeEnabled: enabled })}
              onQueue={(session, enabled, priority) => requestSessionAction("setCodexSessionQueue", session, { queueEnabled: enabled, sessionQueuePriority: priority ?? 3 })}
              error={cliSessionsError}
              agentMessages={agentMessages}
              onReadAgent={(agent) => {
                const key = cliSessionTargetKey(agent);
                if ([...agentRequests.current.values()].includes(key)) return;
                const requestId = sendAction("getCodexSubAgentMessages", undefined, { sessionId: agent.id, targetDeviceId: agent.deviceId, projectPath: agent.projectPath });
                if (requestId) {
                  agentRequests.current.set(requestId, key);
                  setAgentMessages((current) => ({ ...current, [key]: { ...current[key], error: undefined, loading: true } }));
                } else setAgentMessages(current => ({ ...current, [key]: { ...current[key], loading: false, error: 'Agent messages were not requested. Reconnect and refresh this agent.' } }));
              }}
              messagesError={cliSessionMessagesError}
              onActionFeedback={showNotice}
              onOpenExternalLink={openExternalLink}
              environment={workspaceEnvironment}
              workspaceScopeKey={workspaceScopeRef.current}
              onWorkspaceContextChange={changeWorkspaceContext}
              terminalResults={terminalResults.filter((result) => selectedPeer?.local !== false ? !result.deviceId : result.deviceId === selectedPeer.id)}
              terminalLiveOutputs={Object.values(terminalLiveOutputs).filter((output) => selectedPeer?.local !== false ? !output.deviceId : output.deviceId === selectedPeer.id)}
              workspaceTerminals={workspaceTerminals}
              environmentLoading={isWorkspaceActionPending("getWorkspaceEnvironment")}
              terminalRunning={isActionPending("runWorkspaceTerminalCommand")}
              terminalStopping={isActionPending("cancelWorkspaceTerminalCommand")}
              workspaceFiles={workspaceFiles}
              onWorkspaceDraftsChange={setWorkspaceHasDrafts}
              workspaceFilesByPath={workspaceFilesByPath}
              workspaceReadErrors={workspaceReadErrors}
              workspaceFilesLoading={isWorkspaceActionPending("listWorkspaceFiles")}
              workspaceFileLoading={isWorkspaceActionPending("readWorkspaceFile")}
              workspaceFileLoadingPaths={state.pendingActions.flatMap(request => {
                const item = workspaceRequests.current.get(request.requestId);
                return request.action === 'readWorkspaceFile' && item && item.scope === workspaceScopeRef.current && item.generation === workspaceGeneration.current ? [item.family.slice(5)] : [];
              })}
              workspaceFileSaving={isWorkspaceActionPending("saveWorkspaceFile")}
              logoUri={snapshot.logoUri}
              account={overviewAccount}
              localAccounts={snapshot.accounts}
              onSwitchAccount={openBrowserSwitchPicker}
              onDashboardTarget={setDashboardTarget}
              renderAccounts={() => renderAccountSection(true)}
              onSettings={() => dispatch({ type: "open-settings" })}
              switchingAccount={state.pendingActions.some(request => request.action === "switch")}
              peers={pcOptions}
              selectedPeerId={selectedPeer?.id ?? selectedPeerId}
              peerAccounts={snapshot.peerAccounts}
              onPeerChange={(peerId) => {
                setSelectedPeerId(peerId);
                if (selectedCliSession && peerId !== (selectedCliSession.deviceId ?? pcOptions.find(peer => peer.local)?.id ?? "local")) {
                  selectedCliSessionRef.current = undefined;
                  setSelectedCliSession(undefined);
                  messageViewRevision.current++;
                  navigateDashboardPath(isCliSessionsPath(browserPath) ? "/workspace" : "/", setBrowserPath);
                }
              }}
              onDashboard={() => navigateDashboardPath("/", setBrowserPath)}
              onRefresh={() => {
                requestCliSessions(true, true);
              }}
              onVerifyStatus={() => { requestCliSessions(); }}
              onProjectChanged={() => {
                requestCliSessions(true, true);
              }}
              onMoveSession={(session, destinationProjectPath) => requestSessionAction('moveCodexCliSession', session, { projectPath: session.projectPath, destinationProjectPath })}
              onSelect={selectCliSession}
              onBackToList={() => {
                navigateDashboardPath("/workspace", setBrowserPath);
                messageViewRevision.current++;
                selectedCliSessionRef.current = undefined;
                setSelectedCliSession(undefined);
                setCliSessionMessages([]);
                setCliSessionMessagesError(undefined);
              }}
              onRefreshMessages={(automatic) =>
                selectedCliSession &&
                requestCliSessionMessages(selectedCliSession.id, selectedCliSession.deviceId, true, automatic === true)
              }
              onRefreshEnvironment={(projectPath, includeBranchDiff, gitHistory, automatic = false) => {
                if (includeBranchDiff) setWorkspaceEnvironment((current) => current ? { ...current, branchDiff: undefined, branchDiffBase: undefined, branchDiffTruncated: undefined } : current);
                requestWorkspaceEnvironment(projectPath, includeBranchDiff, automatic, gitHistory);
              }}
              onRunTerminal={(command, projectPath, terminalId) =>
                sendAction("runWorkspaceTerminalCommand", undefined, { sessionId: selectedCliSession?.id, command, projectPath, terminalId, targetDeviceId: workspaceTargetDeviceId })
              }
              onListTerminals={requestWorkspaceTerminals}
              onCreateTerminal={(profile, projectPath) =>
                sendWorkspaceAction("createWorkspaceTerminal", undefined, { sessionId: selectedCliSession?.id, terminalProfile: profile, projectPath, targetDeviceId: workspaceTargetDeviceId })
              }
              onFocusTerminal={(terminalId) => sendWorkspaceAction("focusWorkspaceTerminal", undefined, { terminalId, targetDeviceId: workspaceTargetDeviceId })}
              onCloseTerminal={(terminalId) => sendWorkspaceAction("closeWorkspaceTerminal", undefined, { terminalId, targetDeviceId: workspaceTargetDeviceId })}
              onCancelTerminal={(terminalId) => sendWorkspaceAction("cancelWorkspaceTerminalCommand", undefined, { terminalId, targetDeviceId: workspaceTargetDeviceId })}
              onCommitWorkspace={(commitMessage, projectPath) =>
                sendWorkspaceAction("commitWorkspaceChanges", undefined, { sessionId: selectedCliSession?.id, commitMessage, projectPath, confirmed: true, targetDeviceId: workspaceTargetDeviceId })
              }
              onPushWorkspace={(projectPath) =>
                sendWorkspaceAction("pushWorkspaceBranch", undefined, { sessionId: selectedCliSession?.id, projectPath, confirmed: true, targetDeviceId: workspaceTargetDeviceId })
              }
              onClearTerminal={() => dispatchTerminalActivity({ clear: true, deviceId: workspaceTargetDeviceId ?? "local" })}
              onListFiles={(projectPath) =>
                sendWorkspaceAction("listWorkspaceFiles", undefined, {
                  sessionId: selectedCliSession?.id,
                  projectPath,
                  targetDeviceId: workspaceTargetDeviceId
                })
              }
              onReadFile={(filePath, projectPath) =>
                sendWorkspaceAction("readWorkspaceFile", undefined, {
                  filePath,
                  sessionId: selectedCliSession?.id,
                  projectPath,
                  targetDeviceId: workspaceTargetDeviceId
                })
              }
              onClearFile={() => setWorkspaceFilesByPath({})}
              onDeleteFile={(filePath, fileRevision, projectPath) =>
                sendWorkspaceAction("deleteWorkspaceFile", undefined, {
                  filePath,
                  fileRevision,
                  sessionId: selectedCliSession?.id,
                  projectPath,
                  confirmed: true,
                  targetDeviceId: workspaceTargetDeviceId
                })
              }
              onSaveFile={(filePath, fileContent, fileRevision, projectPath) =>
                sendWorkspaceAction("saveWorkspaceFile", undefined, {
                  filePath,
                  fileContent,
                  fileRevision,
                  sessionId: selectedCliSession?.id,
                  projectPath,
                  targetDeviceId: workspaceTargetDeviceId
                })
              }
              onStart={(input) => sendAction("startCodexCliSession", undefined, { ...input, targetDeviceId: selectedPeer?.local ? undefined : selectedPeer?.id })}
              onAccess={(session, sandboxMode, autoApprove) => sendAction("setCodexSessionAccess", undefined, { sessionId: session.id, sandboxMode, autoApprove, projectPath: session.projectPath, targetDeviceId: session.deviceId })}
              onSteer={(input) => {
                if (!selectedCliSession) return undefined;
                const requestId = sendAction("steerCodexCliSessionTurn", undefined, { ...input, sessionId: selectedCliSession.id, targetDeviceId: selectedCliSession.deviceId, projectPath: selectedCliSession.projectPath });
                if (requestId) { turnRequests.current.set(requestId, selectedCliSession); steerRequests.current.add(requestId); }
                if (turnRequests.current.size > 128) turnRequests.current.delete(turnRequests.current.keys().next().value!);
                return requestId;
              }}
              onSend={(input) => {
                if (!selectedCliSession) return;
                const requestId = sendAction("sendCodexCliSessionMessage", undefined, {
                  sessionId: selectedCliSession.id,
                  targetDeviceId: selectedCliSession.deviceId,
                  projectPath: selectedCliSession.projectPath,
                  ...input
                });
                if (requestId) turnRequests.current.set(requestId, selectedCliSession);
                if (turnRequests.current.size > 128) turnRequests.current.delete(turnRequests.current.keys().next().value!);
                return requestId;
              }}
              onStop={(session) =>
                sendAction("cancelCodexCliSessionTurn", undefined, {
                  sessionId: session.id,
                  targetDeviceId: session.deviceId
                })
              }
              onRename={(name) =>
                selectedCliSession &&
                requestSessionAction("renameCodexCliSession", selectedCliSession, { text: name })
              }
              onFork={() =>
                selectedCliSession &&
                requestSessionAction("forkCodexCliSession", selectedCliSession)
              }
              onCopyLink={() => selectedCliSession && handleConversationLink(selectedCliSession, 'copy')}
              onShare={() => selectedCliSession && handleConversationLink(selectedCliSession, 'share')}
              onOpenInBrowser={selectedCliSession ? () => handleConversationLink(selectedCliSession, 'open') : undefined}
              onArchive={(session) =>
                requestSessionAction("archiveCodexCliSession", session)
              }
              onOpenInCodex={(session) => requestSessionAction("openCodexCliSession", session)}
              onUnarchive={(session) =>
                requestSessionAction("unarchiveCodexCliSession", session)
              }
              onDelete={(session) =>
                requestSessionAction("deleteCodexCliSession", session, { confirmed: true })
              }
            />,
            document.body
          )
        : null}

      {modals.addAccountModalOpen ? renderAddAccount(false, true) : null}

      <ConfirmCancelOauthModal
        open={modals.confirmCancelOauthOpen}
        title="Cancel sign-in?"
        copy={snapshot.copy}
        onClose={modals.closeConfirmCancelOauth}
        onConfirm={modals.confirmCancelOauth}
      />

      <ShareTokenModal
        open={modals.shareModalOpen}
        copy={snapshot.copy}
        selectedCount={shareExportCount || selectedCount}
        shareModalJson={modals.shareModalJson}
        shareModalFilename={modals.shareModalFilename}
        sharePreviewExpanded={modals.sharePreviewExpanded}
        copyFeedbackKey={modals.copyFeedbackKey}
        downloadSharePending={downloadSharePending}
        onClose={modals.closeShareModal}
        onTogglePreview={modals.toggleSharePreview}
        onCopyJson={modals.handleCopyShareJson}
        onDownloadJson={modals.handleDownloadShareJson}
      />
    </>
  );
}

function sortAccounts(
  accounts: DashboardAccountViewModel[],
  sort: AccountSort,
  metricPriority: MetricPriority,
  capabilityThresholds: AutoQueuePolicy,
  registryOverrideEnabled = false
): DashboardAccountViewModel[] {
  const metricFor = (account: DashboardAccountViewModel, priority: MetricPriority) =>
    account.metrics.find(
      (metric) =>
        metric.visible &&
        metric.key.includes(priority) &&
        typeof metric.percentage === "number" &&
        Number.isFinite(metric.percentage)
    ) ??
    account.metrics.find(
      (metric) => metric.visible && typeof metric.percentage === "number" && Number.isFinite(metric.percentage)
    );
  if (sort === "auto-queue") {
    return sortDashboardAutoQueueAccounts(accounts, capabilityThresholds, registryOverrideEnabled);
  }
  if (sort === "date-added") return sortWithQueuedAccount(accounts, compareDashboardDateAdded);
  if (sort === "last-used") return sortWithQueuedAccount(accounts, compareDashboardLastUsed);

  const valueFor = (account: DashboardAccountViewModel): number | string | undefined => {
    if (sort === "email") {
      return account.email.toLocaleLowerCase();
    }
    if (sort === "last-refresh") {
      return account.lastQuotaAt;
    }
    if (sort === "login-date") {
      return account.loginAt;
    }
    if (sort === "account-type") {
      return account.accountStructureLabel.toLocaleLowerCase();
    }
    if (sort === "status") {
      return ({ healthy: 0, expiring: 1, quota: 2, refresh_failed: 3, disabled: 4, reauthorize: 5 } as const)[
        account.healthKind
      ];
    }
    if (sort === "time-left") {
      const resetTimes = account.metrics
        .filter((metric) => metric.visible)
        .map((metric) => metric.resetAt)
        .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
      return resetTimes.length ? Math.min(...resetTimes) : undefined;
    }
    if (sort === "subscription-expiry") {
      return account.subscriptionExpiresAt;
    }
    return metricFor(account, metricPriority)?.percentage;
  };

  return sortWithQueuedAccount(accounts, (left, right) => {
    if (sort === "quota") {
      return compareDashboardQuotaBalance(left, right, metricPriority);
    }
    const leftValue = valueFor(left);
    const rightValue = valueFor(right);
    if (leftValue === undefined && rightValue === undefined) {
      return left.email.localeCompare(right.email);
    }
    if (leftValue === undefined) {
      return 1;
    }
    if (rightValue === undefined) {
      return -1;
    }
    const direction =
      sort === "time-left" ||
      sort === "login-date" ||
      sort === "subscription-expiry" ||
      sort === "status" ||
      sort === "email" ||
      sort === "account-type"
        ? 1
        : -1;
    if (typeof leftValue === "string" && typeof rightValue === "string") {
      return direction * leftValue.localeCompare(rightValue);
    }
    return direction * ((leftValue as number) - (rightValue as number));
  });
}

function CliSessionsMenu(props: {
  autoResumeEnabled: boolean;
  onAutoResume: (session: DashboardCliSessionSummary, enabled: boolean) => void;
  onQueue: (session: DashboardCliSessionSummary, enabled: boolean, priority?: number) => void;
  browser: boolean;
  sessions: DashboardCliSessionSummary[];
  peers: DashboardPeerView[];
  ready: boolean;
  error?: string;
  connected: boolean;
  loading: boolean;
  isSessionPending: (session: DashboardCliSessionSummary) => boolean;
  onOpen: (session: DashboardCliSessionSummary) => void;
  lang: string;
  privacyMode: boolean;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onRetry: () => void;
  onManage: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [now, setNow] = useState(Date.now());
  const isZh = props.lang === "zh";
  const isHant = props.lang === "zh-hant";
  const menuLabel = isZh ? "运行中的会话" : isHant ? "執行中的工作階段" : "Running sessions";
  const manageLabel = isZh ? "会话面板" : isHant ? "工作階段面板" : "Session dashboard";
  const runningCount = props.sessions.filter(session => isCodexSessionRunningForDisplay(session) && (!session.remote || props.peers.some(peer => peer.id === session.deviceId && peer.connected))).length;
  const serverStatus = !props.connected ? "offline" : props.error ? "error" : props.ready ? "ready" : props.loading ? "starting" : "checking";
  const serverLabel = serverStatus === "ready" ? "Ready" : serverStatus === "starting" ? "Starting" : serverStatus === "checking" ? "Checking" : serverStatus === "offline" ? "Offline" : "Needs attention";

  useEffect(() => {
    if (!props.open) return;
    setNow(Date.now());
  }, [props.open, props.sessions]);

  useAnchoredPopover(props.open, triggerRef, popoverRef);

  useEffect(() => {
    if (!props.open) {
      return;
    }
    const closeOutside = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !popoverRef.current?.contains(target) && !(target instanceof Element && target.closest(".cli-session-queue-menu"))) {
        props.onClose();
      }
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") {
        return;
      }
      props.onClose();
      triggerRef.current?.focus();
    };
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [props.open, props.onClose]);

  return (
    <div class="cli-sessions-menu" ref={rootRef}>
      <button
        ref={triggerRef}
        id="cliSessionsButton"
        class={`settings-btn action-btn icon-only cli-sessions-entry ${runningCount > 0 ? "has-running" : ""} ${props.open ? "is-active" : ""}`}
        type="button"
        title={menuLabel}
        aria-label={menuLabel}
        aria-haspopup="dialog"
        aria-expanded={props.open}
        onClick={props.onToggle}
      >
        <span class="button-face">
          <span class="button-icon">
            <CodexSessionsIcon />
          </span>
        </span>
        <span class={`cli-running-count cli-server-status-badge is-${serverStatus}`} role="status" aria-atomic="true" aria-label={serverStatus === "ready" ? `${runningCount} running sessions` : serverLabel}>{serverStatus !== "ready" ? <i aria-hidden="true" /> : null}{serverStatus === "ready" ? runningCount : serverLabel}</span>
      </button>
      {props.open
        ? createPortal(
            <div
              ref={popoverRef}
              class="cli-sessions-popover"
              role="dialog"
              aria-label={menuLabel}

            >
              <div class="cli-sessions-popover-heading"><span>{menuLabel} · {runningCount}{props.sessions.length > runningCount ? ` · ${props.sessions.length - runningCount} interrupted` : ""}</span><button type="button" class={`cli-icon-button cli-running-refresh ${props.error ? 'has-error' : ''}`} aria-label={props.loading ? 'Refreshing sessions' : props.error ? 'Retry session refresh' : 'Refresh sessions'} title={props.error || (!props.connected ? 'System offline · showing saved sessions' : props.loading ? 'Refreshing sessions' : 'Refresh sessions')} disabled={props.loading || !props.connected} onClick={props.onRetry}>{renderRefreshIcon()}</button></div>
              <div class="cli-sessions-running-list" role="list" aria-busy={props.loading}>
                {props.sessions.length === 0 ? <p class="cli-sessions-empty" role="status">{props.error ? "Running sessions are unavailable." : !props.connected ? "Reconnect to check running sessions." : props.loading ? "Checking sessions…" : !props.ready ? "Running status unavailable." : "No running sessions."}</p> : null}
                {props.sessions.map((session) => {
                  const peer = props.peers.find(peer => session.remote ? peer.id === session.deviceId : peer.local);
                  const system = getSensitiveDisplayValue(session.deviceName || peer?.name || (session.remote ? "Remote PC" : "This PC"), props.privacyMode, "name");
                  const project = projectDisplayName(session.projectPath?.trim() || "Workspace");
                  const time = typeof session.runningSince === "number" && Number.isFinite(session.runningSince) && session.runningSince > 0 && session.runningSince <= now + 5 * 60_000 ? formatElapsed(Math.max(0, now - session.runningSince)) : "Time unavailable";
                  const detail = `Goal: ${session.goal?.objective || (session.goal === null ? "No goal" : "Unavailable")}\nThinking: ${session.reasoningEffort || "Unavailable"}`;
                  const running = isCodexSessionRunningForDisplay(session);
                  const autoResume = props.autoResumeEnabled ? session.autoResumeEnabled !== false : session.autoResumeEnabled === true;
                  const actionPending = props.isSessionPending(session);
                  const destination = props.browser ? "browser" : "VS Code";
                  const offline = session.remote && !props.peers.some(peer => peer.id === session.deviceId && peer.connected);
                  return <article class={`cli-sessions-running-row ${running ? "is-running" : "is-interrupted"}`} role="listitem" key={cliSessionTargetKey(session)} title={`${session.title}\n${detail}`}>
                    <div class="cli-sessions-running-copy">
                    <button type="button" class="cli-sessions-running-title" disabled={!props.browser && ((!running && !props.connected) || actionPending || session.status === 'unknown' || offline)} aria-label={`${props.browser || running ? 'View' : 'Resume'} ${session.title} in ${destination}`} title={offline ? 'System offline' : props.browser || running ? `View in ${destination}` : 'Resume in VS Code'} onClick={() => props.onOpen(session)}>{session.title}</button>
                    <small class="cli-session-row-meta"><span title={system}>{system}</span><span aria-hidden="true">·</span><span title={project}>{project}</span><span aria-hidden="true">·</span><span class="cli-sessions-running-time" aria-label={running ? `Running time: ${time}` : "Interrupted"}>{running ? time : "Interrupted"}</span><span aria-hidden="true">·</span><span title={session.model}>{codexModelLabel(session.model) || "Model unavailable"}</span></small>
                    </div>
                    <div class="cli-running-row-actions">
                    {showsCodexSessionAutoResume(session) ? <button type="button" class={`cli-icon-button is-auto-resume ${autoResume ? "is-enabled is-active" : "is-disabled"}`} aria-pressed={autoResume} aria-label={`Auto Resume for ${session.title}`} title={autoResume ? "Auto Resume on · Click to disable" : "Auto Resume off · Click to enable"} disabled={!props.connected || offline || actionPending} onClick={() => props.onAutoResume(session, !autoResume)}><AutoResumeIcon enabled={autoResume} goal={!!session.goal} /></button> : null}
                    {!running && (session.interrupted || session.queueEnabled || session.queueError) ? <SessionQueueControl session={session} autoResume={autoResume} disabled={!props.connected || !!offline || actionPending} onAutoResume={props.onAutoResume} onQueue={props.onQueue} /> : null}
                    </div>
                  </article>;
                })}
              </div>
              {!props.browser ? <button type="button" class="cli-sessions-manage" onClick={props.onManage}>
                <span class="cli-sessions-manage-icon" aria-hidden="true">
                  <CodexSessionsIcon />
                </span>
                <span>{manageLabel}</span>
                <span class="cli-sessions-manage-arrow" aria-hidden="true">
                  →
                </span>
              </button> : null}
            </div>,
            document.body
          )
        : null}
    </div>
  );
}

function resolveUiText(key: string, lang: string): string {
  const zh = lang === "zh";
  const hant = lang === "zh-hant";
  const labels: Record<string, string> = {
    summary: zh ? "账号摘要" : hant ? "帳號摘要" : "Account summary",
    total: zh ? "总数" : hant ? "總數" : "Total",
    healthy: zh ? "正常" : hant ? "正常" : "Healthy",
    attention: zh ? "需关注" : hant ? "需注意" : "Attention",
    lowest: zh ? "最低余额" : hant ? "最低餘額" : "Lowest",
    average: zh ? "平均余额" : hant ? "平均餘額" : "Average",
    search: zh ? "搜索账号…" : hant ? "搜尋帳號…" : "Search accounts…",
    clear: zh ? "清除搜索" : hant ? "清除搜尋" : "Clear search",
    filter: zh ? "筛选" : hant ? "篩選" : "Filter",
    all: zh ? "全部" : hant ? "全部" : "All accounts",
    healthyFilter: zh ? "正常" : "Healthy",
    attentionFilter: zh ? "需关注" : "Attention",
    low: zh ? "低配额" : hant ? "低配額" : "Low quota",
    active: zh ? "当前" : hant ? "目前" : "Current",
    valid: zh ? "有效" : hant ? "有效" : "Valid",
    invalid: zh ? "无效" : hant ? "無效" : "Invalid",
    capable: zh ? "配额内" : hant ? "配額內" : "Within quota",
    incapable: zh ? "超出配额" : hant ? "超出配額" : "Over quota",
    enabled: zh ? "已启用" : hant ? "已啟用" : "Enabled",
    disabled: zh ? "已禁用" : hant ? "已停用" : "Disabled",
    claimed: zh ? "已被占用" : hant ? "已被占用" : "Claimed",
    weeklyShort: zh ? "周配额" : hant ? "週配額" : "Weekly",
    metric: zh ? "主指标" : hant ? "主指標" : "Metric",
    weekly: zh ? "每周配额" : hant ? "每週配額" : "Weekly quota",
    hourly: zh ? "5小时配额" : hant ? "5小時配額" : "5-hour quota",
    review: zh ? "代码审查" : hant ? "程式碼審查" : "Code review",
    view: zh ? "切换视图" : hant ? "切換檢視" : "Toggle view",
    gridView: zh ? "网格视图" : hant ? "網格檢視" : "Grid view",
    tableView: zh ? "表格视图" : hant ? "表格檢視" : "Table view",
    noResults: zh ? "没有匹配的账号" : hant ? "沒有符合的帳號" : "No accounts match your filters"
  };
  if (key === "healthy") return labels["healthy"] ?? "Healthy";
  if (key === "attention") return labels["attention"] ?? "Attention";
  return labels[key] ?? key;
}

function resolveSortAriaLabel(lang: string): string {
  return lang === "zh" ? "排序账号" : lang === "zh-hant" ? "排序帳號" : "Sort accounts";
}

function resolveSortOptionLabel(sort: AccountSort, lang: string): string {
  const zh = lang === "zh";
  const hant = lang === "zh-hant";
  if (sort === "auto-queue") return zh ? "自动队列" : hant ? "自動佇列" : "Auto queue";
  if (sort === "quota") return zh ? "配额" : hant ? "配額" : "Quota";
  if (sort === "time-left") return zh ? "剩余时间" : hant ? "剩餘時間" : "Time left";
  if (sort === "login-date") return zh ? "登录日期" : hant ? "登入日期" : "Login date";
  if (sort === "date-added") return zh ? "添加日期" : hant ? "新增日期" : "Date added";
  if (sort === "account-type") return zh ? "账号类型" : hant ? "帳號類型" : "Account type";
  if (sort === "subscription-expiry") return zh ? "订阅即将到期" : hant ? "訂閱即將到期" : "Expiring soon";
  if (sort === "email") return zh ? "电子邮箱地址" : hant ? "電子郵件地址" : "Email Address";
  if (sort === "last-refresh") return zh ? "最近刷新" : hant ? "最近重新整理" : "Last refreshed";
  if (sort === "last-used") return zh ? "最近使用" : hant ? "最近使用" : "Last used";
  return zh ? "状态" : hant ? "狀態" : "Status";
}

function resolveAboutTitle(lang: string): string {
  if (lang === "zh") {
    return "关于";
  }
  if (lang === "zh-hant") {
    return "關於";
  }
  return "About";
}

if (document.getElementById('project-share') || document.getElementById('conversation')) initializePublicMessages();
else {
  const root = document.getElementById("app")!;
  root.replaceChildren();
  render(<App />, root);
}

function downloadInBrowser(file: { filename: string; text: string }): void {
  const url = URL.createObjectURL(new Blob([file.text], { type: "application/json" }));
  try {
    const link = document.createElement("a");
    link.href = url; link.download = file.filename; link.click();
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1_000); }
}
