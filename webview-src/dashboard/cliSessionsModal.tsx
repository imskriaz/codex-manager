import { request as requestFolderPermission } from './teamSettingsRequest';
import { copyWorkspaceText } from "./clipboard";
import type { LocalFolderPermission } from '../../src/domain/localFolder';
import { folderPermissionChanged, LocalFolderPermissionControl } from './localFolderPermission';
import { ensureLocalFolderConnection, localFolderConnectedEvent } from './localFolderConnection';
import type { DashboardCliProject } from '../../src/domain/dashboard/types';
import { UserMessageText } from './userMessageText';
import {CorporateHome} from './corporateHome';
import {VoiceDictation} from './voiceDictation';
import {generatedWorkspaceFiles} from './generatedFiles';
import {GeneratedFilesCard} from './generatedFilesCard';
import { WorkspaceMediaPreview } from './workspaceMediaPreview';
import {DEFAULT_OFFICE_PRESENTATION,type PublicOfficePresentation} from '../../src/domain/officePresentation';
import {MobileSectionPicker} from './mobileSectionPicker';
import { ClaudeQuota } from './claudeQuota';
import {OFFICE_PROFILES} from '../../src/domain/officeModels';
import { officeCapacityMessage } from "../../src/domain/officeCapacity";
import { quotaOfflineMessage } from '../../src/domain/quotaAvailability';
import { messageSessionPlan, sessionPlanMessage } from '../../src/domain/sessionPlan';
import { SessionPlanChecklist } from './sessionPlan';
import { ProjectPicker, isNamedProject } from './projectPicker';
import { SystemStatusRows, StatusIcon } from './systemPicker';
import { userProjectLabel, userWorkspaceNotice, userSessionActivity, userCommandSummary, currentUserWorkspacePlan, currentUserWorkspaceQuestion, userToolSummary } from './userWorkspacePresentation';
import { downloadWorkspaceFile, readWorkspaceFileBlob } from "./workspaceDownload";
import { isSessionImageReference, isPreviewableSessionImage } from '../../src/domain/sessionImageSource';
import { useWorkspaceRequest } from "./workspaceRequest";
import { useWorkspaceSurface } from './workspaceSurface';
import { WORKSPACE_TOOL_KINDS, type WorkspaceToolKind } from '../../src/domain/workspaceSurface';
import { readBrowserCache, writeBrowserCache } from './cliSessionCache';
import { outsideWorkspaceFile, workspaceDocumentLink, workspaceRelativePath } from './workspaceFileLink';
import { readCliSessionStarts, writeCliSessionStarts } from './cliSessionStarts';
import { CreateProjectModal } from './createProjectModal';
import { EditProjectModal } from './editProjectModal';
import { sessionQuestionText } from '../../src/domain/sessionQuestions';
import { formatUsageDuration } from '../../src/utils/accountUsage';
import { isSessionConnectionFailure, sessionFailureMessage } from '../../src/domain/sessionFailure';
import { useComposerCommands } from './composerCommands';
import { agentActivityLabel, formatActivityArguments, formatActivityCode, isAgentActivity, messageAgentIds } from '../../src/domain/sessionMessagePresentation';
import { useSessionResume } from './sessionResume';
import { canonicalWebPath, codexModelLabel, formatTokenCount } from "./helpers";
export { canonicalWebPath } from './helpers';
import { useSessionAccess } from './sessionAccess';
import { activeSessionQuestion, answeredSessionQuestionIds } from '../../src/domain/sessionQuestions';
import { useCliMessageQueue, queuedMessageView, withAcceptedQueuedMessages } from './cliMessageQueue';
import { SessionQuestionPrompt } from './sessionQuestions';
import { useAnchoredPopover } from './anchoredPopover';
import { useSessionEmailWatch } from './emailSettings';
import { ScrollMore } from './scrollMore';
import { AccountQuota, getAccountQuotaMetrics, isSessionQuotaWarning } from './accountQuota';
import { deferredPanel } from './deferredPanel';
import type {UserWorkspaceNavigation} from './userWorkspacePages';
const WorkspaceBrowser = deferredPanel(() => import('./workspaceBrowser'), 'browser');
const WorkspaceTerminal = deferredPanel(() => import('./workspaceTerminal'), 'terminal');
const WorkspaceCodeEditor = deferredPanel(() => import('./workspaceCodeEditor'), 'editor');
import { WorkspaceGit } from './workspaceGit';
import { WorkspaceMenu } from './workspaceMenu';
import { QueueToolsMenuItem } from './queueTools';
import { FileIcon, ToolIcon as WorkspaceToolIcon } from './icons';
import { readChatAttachmentFiles } from './attachmentUploads';
import { createPortal } from "preact/compat";
import { createContext, type ComponentChildren, type JSX } from "preact";
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import MarkdownIt from "markdown-it";
import { workspaceFileFromLink } from './workspaceFileLink';
import type {
  DashboardCliComposerConfig,
  DashboardCliSandboxMode,
  DashboardCliSessionMessage,
  DashboardCliSessionSummary,
  DashboardCodexSessionLiveState,
  DashboardNotice,
  DashboardWorkspaceEnvironment,
  DashboardWorkspaceGitRequest,
  DashboardWorkspaceFile,
  DashboardWorkspaceFileEntry,
  DashboardWorkspaceTerminalInfo,
  DashboardWorkspaceTerminalOutput,
  DashboardWorkspaceTerminalResult
} from "../../src/domain/dashboard/types";
import type { DashboardAccountViewModel } from "../../src/domain/dashboard/types";
import { chatAttachmentPreviews, validateChatAttachments, prepareChatInput, type ChatAttachment } from "../../src/domain/chatAttachments";
import { presentAgentName, readSubAgentMetadata } from "../../src/domain/sessionSource";
import { BrowserWorkWindow } from './browserWorkWindow';
import { openChromeSidebarSettings, openChromeTabTools, useChromeSidebarToolbar, useChromeTabContext } from './browserExtensionOffer';
import { buildCliSessionPath, cliSessionTargetKey, sameCliSessionTarget } from "./cliSessionRoute";
import { isCliTurnActive, isCliLiveStateCurrent, isCliTranscriptRunning, reconcileCliSessionStatuses } from "./cliSessionLiveState";
import { handleTabKeyDown, ModalShell, useModalAccessibility } from "./primitives";
import { isWorkspaceTerminalKeyboardEvent } from "./keyboardScope";
import { ShareAccessReview, ShareLinkField } from "./shareControls";
import type { ArtifactManagerRequest } from './sessionArtifacts';
import { getSensitiveDisplayValue } from "./helpers";
import { readCliComposerDraft, readLegacyCliComposerDraft, writeCliComposerDraft } from "./cliSessionCache";

const SESSION_ACTIVITY_KINDS = new Set(['reasoning', 'plan', 'command', 'file-change', 'tool-call', 'collaboration', 'web-search', 'image', 'review', 'compaction', 'model-change', 'error']);
function isPlainSessionMessage(message: Pick<DashboardCliSessionMessage, 'kind'>): boolean {
  return !message.kind || message.kind === 'message' || !SESSION_ACTIVITY_KINDS.has(String(message.kind));
}
import { acknowledgeCliComposerDraft, canRestoreCliComposerDraft, cliComposerDraftKey, cliContextUsage, cliDraftChangesActiveTurnSettings, isCliSubmissionEcho, sameCliComposerDraft, resolveCliComposerSettings, restoreFailedCliComposerDraft, type CliComposerDraft, type CliSubmissionResult } from "./cliSessionComposerState";

import type { DashboardLocalNotice } from './toast';
import { useDashboardNotice } from './toastView';
export type CliSessionFeedback = DashboardLocalNotice & { key: number };

export function sessionQuotaWaitingMessage(session: DashboardCliSessionSummary | undefined, messages: DashboardCliSessionMessage[], live: DashboardCodexSessionLiveState | undefined, _accounts: DashboardAccountViewModel[], automatic: boolean, connected: boolean, running: boolean): string | undefined {
  if (!automatic || !session || session.archived || session.autoResumeEnabled === false || session.subAgent || session.parentSessionId || session.queueEnabled || session.queueError || running || session.status === 'unknown' || session.goal && !['active', 'usage_limited'].includes(session.goal.status)) return;
  const latest = [...messages].reverse().find(message => message.role === 'user' || message.kind === 'error' || message.role === 'assistant' && isPlainSessionMessage(message));
  const quotaFailure = live ? (live.status === 'failed' || live.status === 'disconnected') && isCodexQuotaInterruption(live.error ?? '') : latest?.kind === 'error' && isCodexQuotaInterruption(latest.text);
  if (!quotaFailure && session.goal?.status !== 'usage_limited') return;
  if (!connected) return 'Waiting for connection to check quota and resume automatically.';
  return 'Quota-limited. Recovery is pending.';
}
type WorkspaceTab = WorkspaceToolTab | `agent:${string}` | `file:${string}` | `review:${string}` | `browser:${string}`;
type WorkspaceToolTab = "accounts" | "browser" | "env" | "git" | "terminal" | "files" | "reviews" | "agents";
type WorkspaceFileDraft = { text: string; revision: string };
type BrowserWorkspacePage = { id: string; url: string; title: string; revision: string; openedBy?: 'ai' | 'user' };
type WorkspaceProjectState = { tabs: WorkspaceTab[]; active: WorkspaceTab; activeAgentId?: string; activeAgentNonce?: number; draft?: string; browserPages?: BrowserWorkspacePage[]; browserClosePageId?: string; browserPreviewPath?: string; browserUrl?: string; browserDownloadUrl?: string; browserActionNonce?: number; browserOpenNonce?: number; fileNotice?: DashboardNotice; fileDrafts?: Record<string, WorkspaceFileDraft>; commitDraft?: string; workspaceGitPending?: boolean; workspaceGitNotice?: string; gitPending?: { requestId: string; kind: 'commit' | 'push' }; gitNotice?: DashboardNotice };
const emptyWorkspaceProject = (): WorkspaceProjectState => ({ tabs: ['env'], active: 'env' });
export type CliSessionSection = CliSessionListView;
import { isCodexQuotaInterruption, canConfigureCodexSessionAutoResume, canResumeCodexSession, filterCliSessionsByView, isCodexSessionInspectionNotice, isCodexCapacityInterruption, isCodexSessionRunning, isCodexSessionRunningForDisplay, isMcpSession, codexGoalActivityLabel, normalizeCodexGoalStatus, normalizeCodexSessionGoal, stabilizeCliSessionOrder, type CliSessionListView } from "../../src/domain/codexSessionState";
export { filterCliSessionsBySection, filterCliSessionsByView, countPeerSessions } from "../../src/domain/codexSessionState";

const CLI_DUPLICATE_SUBMISSION_WINDOW_MS = 15_000;

export function getMessagePrompt(messages: DashboardCliSessionMessage[], id: string): string | undefined {
  const index = messages.findIndex((message) => message.id === id);
  return index < 0 ? undefined : messages.slice(0, index + 1).reverse().find((message) => message.role === "user" && isPlainSessionMessage(message))?.text;
}

export function getSessionGoal(messages: DashboardCliSessionMessage[]) {
  let goal: { objective: string; status: string; elapsedMs?: number; detail?: string } | undefined;
  const read = (value?: string): Record<string, unknown> | undefined => {
    try { const parsed: unknown = JSON.parse(value ?? ""); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined; } catch { return undefined; }
  };
  for (const message of messages) {
    if (message.kind !== "tool-call" || message.status !== "completed") continue;
    const operation = /\b(create_goal|get_goal|update_goal)\b/.exec(message.title ?? "")?.[1];
    if (!operation) continue;
    const args = read(message.arguments);
    const result = read(message.result);
    if (operation === "get_goal" && result && result["goal"] === null) { goal = undefined; continue; }
    const nested = result?.["goal"];
    const data = nested && typeof nested === "object" && !Array.isArray(nested) ? nested as Record<string, unknown> : result;
    const objective = data?.["objective"] ?? (operation === "create_goal" ? args?.["objective"] : goal?.objective);
    if (typeof objective !== "string" || !objective.trim()) continue;
    const status = normalizeCodexGoalStatus(data?.["status"] ?? (operation === "update_goal" ? args?.["status"] : operation === "create_goal" ? "active" : goal?.status));
    if (!status) continue;
    const elapsed = data?.["elapsed_ms"] ?? data?.["elapsedMs"];
    goal = { objective: objective.trim(), status, elapsedMs: typeof elapsed === "number" && Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : goal?.elapsedMs, detail: message.result };
  }
  return goal;
}

const workspaceTabKind = (tab: WorkspaceTab): WorkspaceToolTab => tab.startsWith("agent:") ? "agents" : tab.startsWith("file:") ? "files" : tab.startsWith("review:") ? "reviews" : tab.startsWith("browser:") ? "browser" : tab as WorkspaceToolTab;
const workspaceTabPath = (tab: WorkspaceTab): string | undefined => tab.includes(":") ? tab.slice(tab.indexOf(":") + 1) : undefined;

type WorkspaceLayout = {
  sessionView: "projects" | "compact";
  railWidth: number;
  terminalWidth: number;
  composerHeight: number;
};

const WORKSPACE_LAYOUT_STORAGE_KEY = "codexManager.workspaceLayout.v2";
const WORKSPACE_TERMINAL_ID = "workspace-terminal";
const markdownRenderer = new MarkdownIt({ html: false, linkify: true, typographer: true });
const validateMarkdownLink = markdownRenderer.validateLink.bind(markdownRenderer);
markdownRenderer.validateLink = href => validateMarkdownLink(href) || workspaceFileFromLink(href) !== undefined;
markdownRenderer.renderer.rules["table_open"] = (tokens, index, options, _env, renderer) =>
  '<div class="cli-table-scroll" role="region" aria-label="Scrollable table" tabindex="0">' + renderer.renderToken(tokens, index, options);
markdownRenderer.renderer.rules["table_close"] = (tokens, index, options, _env, renderer) =>
  renderer.renderToken(tokens, index, options) + "</div>";
const renderMarkdownFence = markdownRenderer.renderer.rules["fence"]!;
markdownRenderer.renderer.rules["fence"] = (tokens, index, options, env, renderer) =>
  `<div class="cli-markdown-code-block"><button type="button" class="cli-code-copy cli-code-copy-float" aria-label="Copy code" title="Copy code"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="10" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" fill="none" stroke="currentColor" stroke-width="1.6"/></svg></button>${renderMarkdownFence(tokens, index, options, env, renderer)}</div>`;
const renderInlineCode = markdownRenderer.renderer.rules["code_inline"]!;
markdownRenderer.renderer.rules["code_inline"] = (tokens, index, options, env, renderer) => {
  const code = renderInlineCode(tokens, index, options, env, renderer);
  let inLink = false;
  for (const token of tokens.slice(0, index)) {
    if (token.type === 'link_open') inLink = true;
    else if (token.type === 'link_close') inLink = false;
  }
  if (inLink) return code;
  return `<button type="button" class="cli-inline-code-copy" title="Copy text" aria-label="Copy ${markdownRenderer.utils.escapeHtml(tokens[index]!.content)}">${code}</button>`;
};
markdownRenderer.renderer.rules["link_open"] = (tokens, index, options, _env, renderer) => {
  const token = tokens[index]!, file = workspaceFileFromLink(String(token.attrGet('href') ?? ''));
  if (file) {
    if (/[?&]download=1(?:&|$)/.test(String(token.attrGet('href')))) token.attrSet('data-workspace-download', 'true');
    token.attrSet('href', '#'); token.attrSet('data-workspace-file', file);
  }
  else { token.attrSet("target", "_blank"); token.attrSet("rel", "noopener noreferrer"); }
  return renderer.renderToken(tokens, index, options);
};
const renderMarkdownImage = markdownRenderer.renderer.rules["image"]!;
markdownRenderer.renderer.rules["image"] = (tokens, index, options, env, renderer) => {
  const token = tokens[index]!;
  const src = String(token.attrGet("src") ?? "");
  const local = isSessionImageReference(src) ? src : workspaceFileFromLink(src);
  token.attrSet("decoding", "async");
  token.attrSet("tabindex", "0");
  token.attrSet("role", "button");
  token.attrSet("aria-label", "Preview image");
  if (local) {
    token.attrs?.splice(token.attrIndex("src"), 1);
    token.attrSet("data-workspace-image", local);
    token.attrSet("hidden", "");
    return `<span>${renderMarkdownImage(tokens, index, options, env, renderer)}<span role="status">Loading image…</span></span>`;
  }
  token.attrSet("loading", "lazy");
  return renderMarkdownImage(tokens, index, options, env, renderer);
};
const DEFAULT_WORKSPACE_LAYOUT: WorkspaceLayout = {
  sessionView: "compact",
  railWidth: 260,
  terminalWidth: 320,
  composerHeight: 136
};
const EMPTY_CHAT_ATTACHMENTS: ChatAttachment[] = [];
type ComposerDraft = CliComposerDraft;

export type CliSessionsPageProps = {
  userNavigation?:UserWorkspaceNavigation;
  officeUser?: import("../../src/domain/dashboard/types").DashboardOfficeView;
  /** User workspace feature allow-list; omitted for the full admin dashboard. */
  officeFeatures?: string[];
  browser?: boolean;
  standalone?: boolean;
  dashboardMode?: boolean;
  taskBoardActive?: boolean;
  onTasks?: () => void;
  onApi?: () => void;
  apiEnabled?: boolean;
  emailEnabled?: boolean;
  apiActive?: boolean;
  /** Show the remote dashboard sign-out action in the workspace menu. */
  showLogout?: boolean;
  systemInfoEnabled?: boolean;
  hostConnected?: boolean;
  quotaWarningSettings?: Parameters<typeof isSessionQuotaWarning>[1];
  privacyMode: boolean;
  autoResumeEnabled: boolean;
  sessions: DashboardCliSessionSummary[];
  /** Session targets with an unanswered question or permission request. */
  attentionSessionKeys?: string[];
  selectedSession?: DashboardCliSessionSummary;
  openQuestionId?: string;
  onQuestionOpened?: () => void;
  requestPanel?: preact.ComponentChildren;
  connectionStatus?: preact.ComponentChildren;
  nativeWorkspace?: boolean;
  messages: DashboardCliSessionMessage[];
  liveState?: DashboardCodexSessionLiveState;
  liveStates?: Record<string, DashboardCodexSessionLiveState>;
  connected?: boolean;
  submissionResults?: CliSubmissionResult[];
  steering?: boolean;
  onSteer?: (input: { text: string; attachments?: ChatAttachment[]; expectedTurnId: string }) => string | undefined;
  agentMessages?: Record<string, { messages?: DashboardCliSessionMessage[]; error?: string; loading?: boolean }>;
  onReadAgent?: (agent: DashboardCliSessionSummary) => void;
  composerConfig?: DashboardCliComposerConfig;
  loading: boolean;
  messagesLoading: boolean;
  olderMessagesLoading?: boolean;
  infiniteSessionScroll?: boolean;
  olderHistoryCursor?: string;
  historyWarnings?: string[];
  onLoadOlderMessages?: () => void;
  sending: boolean;
  stopping: boolean;
  mutating: boolean;
  isSessionPending?: (session: DashboardCliSessionSummary) => boolean;
  goalUpdating?: boolean;
  onGoalStatus?: (status: "active" | "paused" | "clear") => void;
  error?: string;
  messagesError?: string;
  onActionFeedback: (notice: DashboardLocalNotice) => void;
  onOpenExternalLink?: (url: string, targetDeviceId?: string) => void;
  environment?: DashboardWorkspaceEnvironment;
  terminalResults: DashboardWorkspaceTerminalResult[];
  terminalLiveOutputs: DashboardWorkspaceTerminalOutput[];
  workspaceTerminals: DashboardWorkspaceTerminalInfo[];
  environmentLoading: boolean;
  workspaceScopeKey?: string;
  onWorkspaceDraftsChange?: (pending: boolean) => void;
  onWorkspaceContextChange?: (key: string) => void;
  terminalRunning: boolean;
  terminalStopping: boolean;
  workspaceFiles: DashboardWorkspaceFileEntry[];
  workspaceFilesByPath: Record<string, DashboardWorkspaceFile>;
  workspaceFilesLoading: boolean;
  workspaceFileLoading: boolean;
  workspaceFileLoadingPaths?: string[];
  workspaceReadErrors?: Record<string, string>;
  workspaceFileSaving: boolean;
  logoUri?: string;
  onDashboard: () => void;
  onSettings: () => void;
  onDonate?: () => void;
  onTogglePrivacy?: () => void;
  account?: DashboardAccountViewModel;
  localAccounts?: DashboardAccountViewModel[];
  onDashboardTarget?: (target: HTMLElement | null) => void;
  peers?: Array<{ id: string; name: string; connected: boolean; local?: boolean; sessionCount?: number; systemStatus?: import("../../src/domain/systemStatus").SystemStatus }>;
  selectedPeerId?: string;
  peerAccounts?: Record<string, DashboardAccountViewModel[]>;
  onPeerChange?: (peerId: string) => void;
  onRefresh: () => void;
  onVerifyStatus?: () => void;
  onProjectChanged?: () => void;
  onMoveSession?: (session: DashboardCliSessionSummary, destination: string) => void;
  onStart: (input: { text: string; attachments?: ChatAttachment[]; model?: string; reasoningEffort?: string; sandboxMode?: DashboardCliSandboxMode; autoApprove?: boolean; projectPath?: string }) => string | undefined;
  onSelect: (session: DashboardCliSessionSummary, initialMessages?: DashboardCliSessionMessage[]) => void;
  onBackToList: () => void;
  onRefreshMessages: (automatic?: boolean) => void;
  onRefreshEnvironment: (projectPath?: string, includeBranchDiff?: boolean, gitHistory?: DashboardWorkspaceGitRequest, automatic?: boolean) => void;
  onRunTerminal: (command: string, projectPath?: string, terminalId?: string) => string | undefined;
  onListTerminals: () => void;
  onCreateTerminal: (profile: "default" | "powershell" | "cmd" | "bash", projectPath?: string) => void;
  onFocusTerminal: (terminalId: string) => void;
  onCloseTerminal: (terminalId: string) => void;
  onCancelTerminal: (terminalId?: string) => void;
  onCommitWorkspace: (commitMessage: string, projectPath?: string) => string | undefined;
  onPushWorkspace: (projectPath?: string) => string | undefined;
  onClearTerminal: () => void;
  onListFiles: (projectPath?: string) => void;
  onReadFile: (filePath: string, projectPath?: string) => void;
  onClearFile: () => void;
  onDeleteFile: (filePath: string, fileRevision?: string, projectPath?: string) => void;
  onSaveFile: (filePath: string, content: string, revision: string, projectPath?: string) => string | undefined;
  onAccess?: (session: DashboardCliSessionSummary, mode?: DashboardCliSandboxMode, autoApprove?: boolean) => string | undefined;
  onSend: (input: {
    text: string;
    attachments?: ChatAttachment[];
    model?: string;
    reasoningEffort?: string;
    sandboxMode?: DashboardCliSandboxMode;
    projectPath?: string;
  }) => string | undefined;
  onStop: (session: DashboardCliSessionSummary) => void;
  onResume: (session: DashboardCliSessionSummary) => string | undefined;
  onReleaseMcp?: (session: DashboardCliSessionSummary) => void;
  onAutoResume: (session: DashboardCliSessionSummary, enabled: boolean) => void;
  onQueue: (session: DashboardCliSessionSummary, enabled: boolean, priority?: number) => void;
  onRename: (name: string) => void;
  onFork: () => void;
  onCopyLink: () => void;
  onOpenInBrowser?: () => void;
  onShare: () => void;
  onArchive: (session: DashboardCliSessionSummary) => void;
  onOpenInCodex: (session: DashboardCliSessionSummary) => void;
  onUnarchive: (session: DashboardCliSessionSummary) => void;
  onDelete: (session: DashboardCliSessionSummary) => void;
};

const SESSION_SEEN_KEY = "codexManager.sessionSeen.v1";
function readSessionSeen(): Record<string, string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SESSION_SEEN_KEY) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([, item]) => typeof item === "string")) : {};
  } catch { return {}; }
}
function writeSessionSeen(value: Record<string, string>): void {
  try { localStorage.setItem(SESSION_SEEN_KEY, JSON.stringify(value)); } catch { /* optional browser storage */ }
}
export function cliSessionIndicator(session: Pick<DashboardCliSessionSummary, "id" | "deviceId" | "status" | "updatedAt" | "interrupted" | "locked">, seen: Record<string, string>, attentionKeys: ReadonlySet<string>, live?: DashboardCodexSessionLiveState): "running" | "attention" | "complete" | "new" | "interrupted" | "seen" {
  const key = cliSessionTargetKey(session);
  if (session.status === 'running') return 'running';
  if (attentionKeys.has(key)) return "attention";
  if (session.status === "unknown") return "seen";
  const version = sessionReadVersion(session, live);
  if (session.interrupted) return seen[key] === version ? 'seen' : 'interrupted';
  return version && seen[key] !== version ? "complete" : "seen";
}
function sessionReadVersion(session: Pick<DashboardCliSessionSummary, "updatedAt" | "interrupted">, live?: DashboardCodexSessionLiveState): string {
  if (session.interrupted) return `${session.updatedAt ?? live?.streamId ?? ''}:interrupted`;
  return live ? `${live.streamId}:${live.status === 'completed' ? 'completed' : 'running'}` : session.updatedAt ?? '';
}

export function shouldShowLatestButton(scrollHeight: number, clientHeight: number, scrollTop: number, wasVisible = false): boolean {
  const overflow = scrollHeight - clientHeight;
  if (overflow <= 2) return false;
  const remaining = Math.max(0, overflow - Math.max(0, scrollTop));
  return remaining > (wasVisible ? 16 : 48);
}

function SessionRowMenu(props: {
  simple?: boolean;
  session: DashboardCliSessionSummary;
  running?: boolean;
  canResume?: boolean;
  autoResume?: boolean;
  disabled: boolean;
  onResume: () => void;
  onStop: () => void;
  onAutoResume: (enabled: boolean) => void;
  onQueue: (enabled: boolean, priority?: number) => void;
  onArchive: () => void;
  onRestore: () => void;
  onDelete: () => void;
}) {
  const { session } = props;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useAnchoredPopover(open, trigger, panel);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (isWorkspaceTerminalKeyboardEvent(event)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      } else if (panel.current?.contains(event.target as Node) && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const items = [...panel.current.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        const current = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (current + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }
    };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);
  const close = () => setOpen(false);
  const destructiveBlocked = session.status === "running" || session.locked === true || Boolean(session.statusError);
  const menu = <div ref={panel} popover="manual" class="cli-session-menu" role="menu" aria-label={`Actions for ${session.title}`} title={props.disabled ? "Reconnect or wait for this session action to finish." : undefined} onClick={(event) => event.stopPropagation()}>
      {props.running ? <button type="button" role="menuitem" disabled={props.disabled} onClick={() => { close(); props.onStop(); }}><StopIcon /> Stop</button> : props.canResume && !props.simple ? <button type="button" role="menuitem" title="Resume this interrupted conversation" disabled={props.disabled} onClick={() => { close(); props.onResume(); }}><PlayIcon /> Start / Resume</button> : null}
      {!props.simple && canConfigureCodexSessionAutoResume(session) ? <button type="button" role="menuitem" disabled={props.disabled} onClick={() => { close(); props.onAutoResume(!props.autoResume); }}><AutoResumeIcon enabled={Boolean(props.autoResume)} goal={!!session.goal} /> {props.autoResume ? "Pause Auto Resume" : "Enable Auto Resume"}</button> : null}
      {!props.simple ?       <button type="button" role="menuitem" title={props.running ? "Wait for the active turn to finish." : undefined} disabled={props.disabled || props.running === true || session.archived === true || session.subAgent === true} onClick={() => { close(); props.onQueue(!session.queueEnabled, session.queueEnabled ? undefined : 3); }}>{session.queueEnabled ? "Remove from queue" : "Queue session"}</button> : null}
      <span aria-hidden="true" />
      {!props.simple ? (session.archived ? <button type="button" role="menuitem" disabled={props.disabled} onClick={() => { close(); props.onRestore(); }}><RestoreIcon /> Restore</button> : <button type="button" role="menuitem" title={destructiveBlocked ? "Stop for the active turn to finish." : undefined} disabled={props.disabled || destructiveBlocked} onClick={() => { close(); props.onArchive(); }}><ArchiveIcon /> Archive</button>) : null}
      <button type="button" role="menuitem" class="is-danger" title={destructiveBlocked ? "Stop the active turn before deleting this session." : undefined} disabled={props.disabled || destructiveBlocked} onClick={() => { close(); props.onDelete(); }}><TrashIcon /> Delete</button>
    </div>;
  return <>
    <span class="cli-session-row-menu-wrap" data-open={open ? "true" : undefined}>
    <button ref={trigger} type="button" class="cli-icon-button" aria-label={`Actions for ${session.title}`} title={`Actions for ${session.title}`} aria-haspopup="menu" aria-expanded={open} onClick={(event) => { event.stopPropagation(); setOpen((value) => !value); }}>
      <MoreIcon />
    </button>
    </span>
    {open ? createPortal(menu, document.body) : null}
  </>;
}

const sessionFilterOptions = [
  { value: "all", label: "All", Icon: SessionListIcon },
  { value: "active", label: "Active", Icon: FilterIcon },
  { value: "system", label: "MCP", Icon: ApiIcon },
  { value: "archived", label: "Archive", Icon: ArchiveIcon },
] as const;

function SessionFilterMenu({ section, counts, onChange }: {
  section: CliSessionSection;
  counts: Record<CliSessionSection, number>;
  onChange: (section: CliSessionSection) => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const selected = sessionFilterOptions.find(option => option.value === section)!;
  useAnchoredPopover(open, trigger, panel);
  useLayoutEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !trigger.current?.contains(event.target) && !panel.current?.contains(event.target)) setOpen(false);
    };
    window.addEventListener("pointerdown", dismissOutside);
    window.addEventListener("focusin", dismissOutside);
    return () => {
      window.removeEventListener("pointerdown", dismissOutside);
      window.removeEventListener("focusin", dismissOutside);
    };
  }, [open]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  return <>
    <button ref={trigger} type="button" class="cli-session-filter" data-filter={section} title={`Session filter: ${selected.label}`} aria-label={`Session filter: ${selected.label}`} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen(value => !value)}><selected.Icon /></button>
    {open ? <div ref={panel} id={menuId} popover="manual" class="cli-session-filter-menu" role="menu" aria-label="Filter sessions" onKeyDown={event => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        event.preventDefault();
        const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const step = event.key === "ArrowDown" ? 1 : -1;
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : (index + step + items.length) % items.length;
        items[next]?.focus();
      }
    }}>
      {sessionFilterOptions.map(({ value, label, Icon: OptionIcon }) => <button key={value} type="button" role="menuitemradio" tabIndex={-1} aria-checked={section === value} onClick={() => { onChange(value); close(); }}>
        <OptionIcon /><span>{label}</span><small>{counts[value].toLocaleString()}</small>{section === value ? <CheckIcon /> : <span aria-hidden="true" />}
      </button>)}
    </div> : null}
  </>;
}

export function CliSessionsPage(props: CliSessionsPageProps) {
  const presentation=props.composerConfig?.presentation??DEFAULT_OFFICE_PRESENTATION;
  const recommendedSkills=presentation.contextualCards?[...new Set([...(props.sessions.flatMap(session=>session.recommendedSkills??[])),...(props.composerConfig?.recommendedSkills??[])])].slice(0,6):[];
  const userWorkspaceProject = (projectContext = true): WorkspaceProjectState => {
    if(!props.officeUser)return emptyWorkspaceProject();
    const tabs:WorkspaceTab[]=projectContext ? (['env','files','browser'] as const).filter(tab=>props.officeFeatures?.includes(tab)) : [];
    return {tabs,active:tabs[0]??'accounts'};
  };
  const [sessionSeen, setSessionSeen] = useState(readSessionSeen);
  useEffect(() => {
    const mark = () => {
      const session = props.selectedSession;
      if (!session || document.visibilityState === 'hidden' || props.messagesLoading || props.messagesError || props.dashboardMode || props.taskBoardActive) return;
      const live = props.liveStates?.[cliSessionTargetKey(session)];
      const version = sessionReadVersion(session, live && isCliLiveStateCurrent(session, live) ? live : undefined);
      if (!version) return;
      setSessionSeen(current => {
        const key = cliSessionTargetKey(session);
        if (current[key] === version) return current;
        const next = Object.fromEntries([...Object.entries(current).filter(([id]) => id !== key).slice(-5999), [key, version]]);
        writeSessionSeen(next);
        return next;
      });
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [props.selectedSession, props.liveStates, props.messagesLoading, props.messagesError, props.dashboardMode, props.taskBoardActive]);
  useEffect(() => {
    const changed = (event: StorageEvent) => { if (event.key === SESSION_SEEN_KEY) setSessionSeen(readSessionSeen()); };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);
  const recoveryRead = useRef(props.onRefreshMessages); recoveryRead.current = props.onRefreshMessages;
  const connectionInterrupted = props.liveState?.status === 'disconnected' || isSessionConnectionFailure(props.messagesError ?? '') || isSessionConnectionFailure(props.messages.at(-1)?.kind === 'error' ? props.messages.at(-1)!.text : '');
  useEffect(() => {
    const status = props.selectedSession?.status;
    if (props.connected === false || !props.selectedSession || !(connectionInterrupted || status === 'running')) return;
    // Live events arrive independently. Poll for transcript updates and native
    // retries that the event stream may not carry, retrying reads after failures.
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') recoveryRead.current(true);
    }, 3_000);
    return () => clearInterval(timer);
  }, [connectionInterrupted, props.connected, props.selectedSession?.id, props.selectedSession?.deviceId, props.selectedSession?.status]);
  const verifyStatus = useRef(props.onVerifyStatus ?? props.onRefresh); verifyStatus.current = props.onVerifyStatus ?? props.onRefresh;
  useEffect(() => {
    if (props.connected === false || props.selectedSession?.status !== "unknown") return;
    // Automatic reads must not force overlapping scans or emit manual-refresh notices.
    let delay = 1000;
    let timer: ReturnType<typeof setTimeout>;
    const retry = () => {
      if (document.visibilityState !== "hidden") { verifyStatus.current(); delay = Math.min(delay * 2, 15_000); }
      timer = setTimeout(retry, delay);
    };
    timer = setTimeout(retry, delay);
    return () => clearTimeout(timer);
  }, [props.connected, props.selectedSession?.id, props.selectedSession?.deviceId, props.selectedSession?.status]);

  const [goalDeleteTarget, setGoalDeleteTarget] = useState<string>();
  const [chosenSection, setSection] = useState<CliSessionSection>();
  const section = props.officeUser ? "active" : chosenSection ?? (props.selectedSession?.archived ? "archived" : "active");
  const sessionRunningOrder = useRef(new Map<string, boolean>());
  const [search, setSearch] = useState("");
  const [projectEditTarget, setProjectEditTarget] = useState<{ project: { id: string; label: string; path: string }; deviceId?: string }>();
  const [folderAccessRequest, setFolderAccessRequest] = useState<{project:DashboardCliProject;message:string;key:string}>();
  const folderCheckPending = useRef(false);
  const [folderChecking, setFolderChecking] = useState(false);
  const [draggedSession, setDraggedSession] = useState<DashboardCliSessionSummary>();
  const [dropProject, setDropProject] = useState<string>();
  const [moveTarget, setMoveTarget] = useState<DashboardCliSessionSummary>();
  const [moveDestination, setMoveDestination] = useState('');

  const [attachmentReading, setAttachmentReading] = useState(false);
  const [pendingMessages, setPendingMessages] = useState<Array<{ requestId: string; key: string; message: DashboardCliSessionMessage; session?: CliSubmissionResult["session"]; error?: string; sent?: boolean; failed?: boolean }>>([]);
  const [activeNewRequest, setActiveNewRequest] = useState<string>();
  const activeNewRequestRef = useRef(activeNewRequest);
  const [newChatSubmitPending, setNewChatSubmitPending] = useState(false);
  const newChatSubmitPendingRef = useRef(false);
  const selectNewRequest = (id?: string) => { activeNewRequestRef.current = id; setActiveNewRequest(id); };
  useEffect(() => {
    if (props.selectedSession || props.dashboardMode || props.taskBoardActive) selectNewRequest();
  }, [props.selectedSession?.id, props.selectedSession?.deviceId, props.dashboardMode, props.taskBoardActive]);

  const submittedDrafts = useRef(new Map<string, ComposerDraft & { projectPath?: string; key: string; clearedDraft: ComposerDraft; failedDraft?: ComposerDraft; session?: CliSubmissionResult["session"]; seenIds: Set<string>; turnId?: string }>());
  const attachmentReadRef = useRef(false);
  const [projectPath, setProjectPath] = useState<string>();
  const [newChatProject, setNewChatProject] = useState<string | undefined>(props.officeUser ? "" : undefined);
  const waitingForDictationProject = !props.composerConfig ||
    (newChatProject === undefined && projectPath === undefined && !!props.composerConfig.projects?.[0]?.path);
  const selectedDevice = props.selectedSession?.deviceId ?? props.selectedPeerId ?? props.peers?.find(peer => peer.local)?.id;
  const workspaceDownloadRequest = useWorkspaceRequest(props.selectedSession?.projectPath ?? newChatProject ?? projectPath, selectedDevice === 'local' ? undefined : selectedDevice, props.connected !== false, props.selectedSession?.id);
  const artifactRequest = useWorkspaceRequest(undefined, undefined, props.connected !== false);
  const draftKey = cliComposerDraftKey(selectedDevice, props.selectedSession?.id, newChatProject ?? projectPath, props.browser && window.self !== window.top);
  const currentDraftKey = useRef(draftKey);
  currentDraftKey.current = draftKey;
  const [outsideDownload, setOutsideDownload] = useState<{ filePath: string; folder: string; name: string; scope: string; busy?: boolean; error?: string }>();
  const linkedFile = outsideDownload?.scope === draftKey && props.selectedSession && !props.dashboardMode && !props.taskBoardActive ? outsideDownload : undefined;
  const linkedFileRequest = useWorkspaceRequest(linkedFile?.folder, selectedDevice === 'local' ? undefined : selectedDevice, props.connected !== false, props.selectedSession?.id);
  const activeLinkedFile = useRef<AbortController>();
  useEffect(() => {
    setOutsideDownload(undefined);
    return () => activeLinkedFile.current?.abort();
  }, [draftKey, props.dashboardMode, props.taskBoardActive]);
  const [composerDrafts, setComposerDrafts] = useState<Record<string, ComposerDraft>>({});
  const composerDraftsRef = useRef(composerDrafts);
  composerDraftsRef.current = composerDrafts;
  const [draftReadyKeys, setDraftReadyKeys] = useState<Set<string>>(new Set());
  const loadedDraftKeys = useRef(new Set<string>());
  const scheduledDrafts = useRef(new Map<string, ComposerDraft>());
  const [draftStorageError, setDraftStorageError] = useState<{ key: string; notice: DashboardNotice }>();
  const [legacyDraft, setLegacyDraft] = useState<{ key: string; value: ComposerDraft }>();
  const dirtyDraftFields = useRef(new Map<string, Set<keyof ComposerDraft>>());
  const markDraftFields = (fields: Array<keyof ComposerDraft>): void => {
    const dirty = dirtyDraftFields.current.get(draftKey) ?? new Set<keyof ComposerDraft>();
    for (const field of fields) dirty.add(field);
    dirtyDraftFields.current.set(draftKey, dirty);
  };
  const resolvedSettings = resolveCliComposerSettings(composerDrafts[draftKey], props.composerConfig, props.selectedSession, props.browser ? "danger-full-access" : undefined);
  const automaticModels=!!props.officeUser&&props.composerConfig?.modelMode==='auto';
  const savedModel=composerDrafts[draftKey]?.model;
  const manualModel=savedModel&&(!['auto',...OFFICE_PROFILES].includes(savedModel)||props.composerConfig?.models.some(item=>item.id===savedModel))?savedModel:undefined;
  const userModel=automaticModels?(props.composerConfig?.profilePicker===false?'auto':savedModel&&['auto',...OFFICE_PROFILES].includes(savedModel)?savedModel:props.selectedSession?.modelSelection??'auto'):manualModel||props.selectedSession?.model||props.composerConfig?.defaultModel||'';
  const settings = props.officeUser ? {...resolvedSettings, model:userModel, reasoningEffort:automaticModels&&userModel==='auto'?undefined:resolvedSettings.reasoningEffort||props.composerConfig?.models.find(item=>item.id===userModel)?.defaultReasoningEffort||'medium', sandboxMode:'workspace-write' as const} : resolvedSettings;
  const { model, reasoningEffort, sandboxMode } = settings;
  const followUpMode = settings.followUpMode ?? 'steer';
  const access = useSessionAccess({ session: props.selectedSession, connected: props.connected !== false,
    send: (mode, autoApprove) => props.selectedSession && props.onAccess?.(props.selectedSession, mode, autoApprove), feedback: notice => reportLocalFeedback(notice) });
  const resume = useSessionResume({ session: props.selectedSession, connected: props.connected !== false, blocked: props.mutating || props.sending || props.stopping || access.pending,
    send: () => props.selectedSession ? props.onResume(props.selectedSession) : undefined, feedback: notice => reportLocalFeedback(notice) });
  const updateDraftSettings = (patch: Partial<ComposerDraft>) => {
    markDraftFields(Object.keys(patch) as Array<keyof ComposerDraft>);
    setComposerDrafts((current) => ({ ...current, [draftKey]: { ...(current[draftKey] ?? { text: "", attachments: EMPTY_CHAT_ATTACHMENTS }), ...patch } }));
  };
  const setModel = (value?: string) => updateDraftSettings({ model: value, reasoningEffort });
  const setReasoningEffort = (value?: string) => updateDraftSettings({ reasoningEffort: value, model });
  const setSandboxMode = (value: DashboardCliSandboxMode) => updateDraftSettings({ sandboxMode: value });
  const autoApprove = composerDrafts[draftKey]?.autoApprove ?? true;
  const draft = composerDrafts[draftKey]?.text ?? "";
  const attachments = composerDrafts[draftKey]?.attachments ?? EMPTY_CHAT_ATTACHMENTS;
  const setDraft = (value: string | ((current: string) => string)): void => {
    markDraftFields(["text"]);
    setComposerDrafts((current) => {
      const previous = current[draftKey] ?? { text: "", attachments: EMPTY_CHAT_ATTACHMENTS };
      return { ...current, [draftKey]: { ...previous, text: typeof value === "function" ? value(previous.text) : value } };
    });
  };
  const setAttachments = (value: ChatAttachment[] | ((current: ChatAttachment[]) => ChatAttachment[])): void => {
    markDraftFields(["attachments"]);
    setComposerDrafts((current) => {
      const previous = current[draftKey] ?? { text: "", attachments: EMPTY_CHAT_ATTACHMENTS };
      return { ...current, [draftKey]: { ...previous, attachments: typeof value === "function" ? value(previous.attachments) : value } };
    });
  };
  useChromeTabContext((text, image) => {
    if (props.dashboardMode || props.taskBoardActive || props.selectedSession?.archived || !draftReadyKeys.has(draftKey)) return false;
    if (image) {
      setAttachments(validateChatAttachments([...attachments, {
        id: crypto.randomUUID(), name: 'chrome-tab.jpg', kind: 'image', mimeType: 'image/jpeg', data: image, size: 0
      }]));
    }
    setDraft(current => `${current}${current ? '\n\n' : ''}${text}`);
    props.onActionFeedback({ level: 'info', message: 'Chrome tab context added.' });
    return true;
  });
  const [mobileLayout, setMobileLayout] = useState(() => window.matchMedia("(max-width: 760px)").matches);
  const [railCollapsed, setRailCollapsed] = useState(() => window.matchMedia("(max-width: 760px)").matches);
  const sidebarRef = useRef<HTMLElement>(null);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  const [sidebarToggleTarget, setSidebarToggleTarget] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const slotId = props.dashboardMode ? props.apiActive ? 'api-sidebar-toggle-slot' : props.taskBoardActive ? 'task-sidebar-toggle-slot' : 'dashboard-sidebar-toggle-slot' : 'session-sidebar-toggle-slot';
    const target = railCollapsed ? document.getElementById(slotId) : null;
    setSidebarToggleTarget(target);
    if (!railCollapsed || target) return;
    // Deferred views can mount their toolbar after this layout effect runs.
    const observer = new MutationObserver(() => {
      const slot = document.getElementById(slotId);
      if (slot) { setSidebarToggleTarget(slot); observer.disconnect(); }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [railCollapsed, props.dashboardMode, props.taskBoardActive, props.apiActive, props.selectedSession?.id, activeNewRequest]);

  const [contextCollapsed, setContextCollapsed] = useState(() => window.innerWidth < 1180);
  const touchedFileDrafts = useRef(new Set<string>());
  const seenUserFileChanges = useRef<{sessionId: string; changes: Set<string>}>();
  const [contextTabsByProject, setContextTabsByProject] = useState<Record<string, WorkspaceProjectState>>({});
  useLayoutEffect(() => {
    props.onWorkspaceDraftsChange?.(Object.values(contextTabsByProject).some(entry => Boolean(entry.draft || entry.commitDraft || Object.keys(entry.fileDrafts ?? {}).length)));
  }, [contextTabsByProject, props.onWorkspaceDraftsChange]);
  useEffect(() => () => props.onWorkspaceDraftsChange?.(false), [props.onWorkspaceDraftsChange]);
  const submittedTerminalDrafts = useRef(new Map<string, { key: string; text: string }>());
  const submittedGitDrafts = useRef(new Map<string, { key: string; text?: string; kind: 'commit' | 'push' }>());
  const submittedFileDrafts = useRef(new Map<string, { key: string; path: string; text: string; revision: string }>());
  const [branchReview, setBranchReview] = useState(false);
  useEffect(() => setBranchReview(false), [props.selectedSession?.id, props.selectedSession?.deviceId]);
  const [contextAddOpen, setContextAddOpen] = useState(false);
  const [pendingLibraryFile,setPendingLibraryFile]=useState<string>();
  const handledUserNavigation=useRef<string>();
  const [pendingSchedulePrompt,setPendingSchedulePrompt]=useState<string>();
  const [userView,setUserView]=useState<'chats'|'library'>('chats');
  const [layout, setLayout] = useState(()=>loadWorkspaceLayout(props.officeUser?.id));
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [deleteTarget, setDeleteTarget] = useState<DashboardCliSessionSummary>();
  const notify = useDashboardNotice();
  const toastedSessionErrors = useRef(new Set<string>());
  useEffect(() => {
    const failure = props.messages.filter(message => message.kind === 'error' || message.role === 'user' || message.role === 'assistant').at(-1);
    if (failure?.kind !== 'error' || isInlineSessionNotice(failure)) return;
    const key = JSON.stringify([props.selectedSession?.deviceId, props.selectedSession?.id, failure.id, failure.text]);
    if (toastedSessionErrors.current.has(key)) return;
    toastedSessionErrors.current.add(key);
    props.onActionFeedback({ level: 'error', message: failure.text });
  }, [props.messages, props.selectedSession?.id, props.selectedSession?.deviceId]);
  const [startsStorageReady, setStartsStorageReady] = useState(false);
  const startsStorageValid = useRef(true);
  useEffect(() => {
    try {
      const saved = readCliSessionStarts(sessionStorage,props.officeUser?.id);
      for (const item of saved) {
        const clearedDraft = acknowledgeCliComposerDraft(item.draft, item.draft);
        submittedDrafts.current.set(item.requestId, { ...item.draft, key: item.key, projectPath: item.projectPath, clearedDraft, failedDraft: clearedDraft, seenIds: new Set() });
      }
      setComposerDrafts(current => {
        const next = { ...current };
        for (const item of saved) {
          const previous = next[item.key];
          next[item.key] = previous ? { ...previous,
            text: previous.text === item.draft.text ? previous.text : [previous.text, item.draft.text].filter(Boolean).join('\n\n'),
            attachments: [...previous.attachments, ...item.draft.attachments.filter(file => !previous.attachments.some(existing => existing.id === file.id))] } : item.draft;
          dirtyDraftFields.current.set(item.key, new Set(['text', 'attachments']));
        }
        return next;
      });
      if (saved.length) props.onActionFeedback({ level: 'warning', message: 'Start unconfirmed. Draft restored. Check sessions before sending again.' });
    } catch (error) {
      startsStorageValid.current = false;
      props.onActionFeedback({ level: 'warning', message: `Session start recovery is unavailable: ${(error as Error).message}` });
    }
    setStartsStorageReady(true);
  }, []);
  useEffect(() => {
    if (!startsStorageReady || !startsStorageValid.current) return;
    try {
      writeCliSessionStarts(sessionStorage, pendingMessages.filter(item => !item.sent).flatMap(item => {
        const draft = submittedDrafts.current.get(item.requestId);
        return draft ? [{ requestId: item.requestId, key: item.key, draft, projectPath: draft.projectPath }] : [];
      }),props.officeUser?.id);
    } catch {
      props.onActionFeedback({ level: 'warning', message: 'Session starts couldn’t be saved. Copy your prompts before closing or reloading this tab.' });
    }
  }, [pendingMessages, startsStorageReady]);
  const reportLocalFeedback = (notice: DashboardLocalNotice): void => {
    props.onActionFeedback(props.officeUser ? { ...notice, message: userWorkspaceNotice(notice.message) } : notice);
  };
  const [workWindowButtonTarget, setWorkWindowButtonTarget] = useState<HTMLElement | null>(null);
  const unavailableCli = /CLI is not available/i.test(props.messagesError ?? '');
  const sessionReadError = props.selectedSession?.status === 'unknown' && !isCodexSessionInspectionNotice(props.selectedSession.statusError ?? '') ? props.selectedSession.statusError : undefined;
  const historyFeedback = !unavailableCli ? props.messagesError : undefined;
  const readFeedback = historyFeedback ?? (props.connected === false ? undefined : sessionReadError);
  const retryMessages = useRef(props.onRefreshMessages);
  retryMessages.current = props.onRefreshMessages;
  useEffect(() => {
    if (!readFeedback) return;
    props.onActionFeedback({
      level: historyFeedback ? 'error' : 'warning',
      message: readFeedback,
      toastAction: { label: 'Refresh', ariaLabel: 'Refresh conversation', run: () => { if (currentDraftKey.current === draftKey) retryMessages.current(); } }
    });
  }, [readFeedback, historyFeedback, draftKey]);
  const [shareOpen, setShareOpen] = useState(false);
  const messageViewportRef = useRef<HTMLElement>(null);
  const requestedHistory = useRef<string>();
  const historyAnchor = useRef<{ scope: string; cursor: string; node: Element; offset: number }>();
  const historyScope = props.selectedSession ? cliSessionTargetKey(props.selectedSession) : '';
  const historyTouchStart = useRef<number>();
  const messagesContentRef = useRef<HTMLDivElement>(null);
  const followLatestRef = useRef(true);
  const previousScrollTopRef = useRef(0);
  const [showLatestButton, setShowLatestButton] = useState(false);
  const workspaceRef = useRef<HTMLFieldSetElement>(null);

  useEffect(() => {
    if (loadedDraftKeys.current.has(draftKey)) return;
    loadedDraftKeys.current.add(draftKey);
    void readCliComposerDraft(draftKey).then((saved) => {
      if (saved) setComposerDrafts((current) => {
        const edited = Object.fromEntries([...(dirtyDraftFields.current.get(draftKey) ?? [])].map((field) => [field, current[draftKey]?.[field]]));
        return { ...current, [draftKey]: { ...saved, ...edited } };
      });
      if (!saved) void readLegacyCliComposerDraft(draftKey).then(value => { if (currentDraftKey.current === draftKey && value && (value.text || value.attachments.length)) setLegacyDraft({key: draftKey, value}); });
      setDraftReadyKeys((current) => new Set([...current, draftKey]));
    });
  }, [draftKey]);
  useEffect(() => {
    for (const [key, value] of Object.entries(composerDrafts)) {
      if (!draftReadyKeys.has(key) || scheduledDrafts.current.get(key) === value) continue;
      scheduledDrafts.current.set(key, value);
      const pending = [...submittedDrafts.current.values()].reverse().find(submitted => submitted.key === key && !submitted.failedDraft);
      const durable = pending && !value.text && !value.attachments.length ? { ...value, text: pending.text, attachments: pending.attachments } : value;
      void writeCliComposerDraft(key, durable).then((saved) => {
        if (saved || !durable.text && !durable.attachments.length) setDraftStorageError(previous => previous?.key === key ? undefined : previous);
        else setDraftStorageError({ key, notice: { level: 'warning', message: 'Browser storage could not save your draft. Keep this tab open or copy your draft before closing.' } });
      });
    }
  }, [composerDrafts, draftReadyKeys]);
  useEffect(() => {
    for (const result of props.submissionResults ?? []) {
      const saved = submittedFileDrafts.current.get(result.requestId);
      if (saved) {
        submittedFileDrafts.current.delete(result.requestId);
        touchedFileDrafts.current.add(JSON.stringify([saved.key, saved.path]));
        setContextTabsByProject(current => {
          const entry = current[saved.key];
          return entry ? { ...current, [saved.key]: { ...entry, fileNotice: { level: result.status === 'completed' ? 'info' : 'error', message: result.message ?? (result.status === 'completed' ? 'File saved.' : 'File save was not confirmed. Your draft was kept.') } } } : current;
        });
        if (result.status === 'completed' && result.fileRevision) setContextTabsByProject(current => {
          const entry = current[saved.key], draft = entry?.fileDrafts?.[saved.path];
          if (!entry || !draft || draft.revision !== saved.revision) return current;
          const fileDrafts = { ...entry.fileDrafts };
          if (draft.text === saved.text) delete fileDrafts[saved.path];
          else fileDrafts[saved.path] = { ...draft, revision: result.fileRevision! };
          return { ...current, [saved.key]: { ...entry, fileDrafts } };
        });
      }
      const git = submittedGitDrafts.current.get(result.requestId);
      if (git) {
        submittedGitDrafts.current.delete(result.requestId);
        setContextTabsByProject(current => {
          const entry = current[git.key];
          if (!entry || entry.gitPending?.requestId !== result.requestId) return current;
          return { ...current, [git.key]: { ...entry, gitPending: undefined,
            commitDraft: result.status === 'completed' && git.kind === 'commit' && entry.commitDraft?.trim() === git.text ? '' : entry.commitDraft,
            gitNotice: { level: result.status === 'completed' ? 'info' : result.status === 'cancelled' ? 'warning' : 'error', message: result.message ?? (result.status === 'completed' ? `${git.kind === 'commit' ? 'Commit' : 'Push'} completed.` : 'Git action was not confirmed. Your draft was kept; check the repository before retrying.') } } };
        });
      }
      const terminal = submittedTerminalDrafts.current.get(result.requestId);
      if (terminal) {
        submittedTerminalDrafts.current.delete(result.requestId);
        if (result.status === 'completed') setContextTabsByProject(current => {
          const entry = current[terminal.key];
          return entry?.draft?.trim() === terminal.text ? { ...current, [terminal.key]: { ...entry, draft: '' } } : current;
        });
      }
      setPendingMessages(current => result.status === 'completed'
        ? current.map(item => item.requestId === result.requestId ? { ...item, sent: true, session: result.session ?? item.session } : item)
        : current.filter(item => item.requestId !== result.requestId));
      const submitted = submittedDrafts.current.get(result.requestId);
      if (!submitted) continue;
      if (result.session) submitted.session = result.session;
      if (result.status !== 'completed' && !submitted.failedDraft) {
        if (activeNewRequestRef.current === result.requestId) selectNewRequest();
        props.onActionFeedback({ level: result.status === 'cancelled' ? 'warning' : 'error', message: result.message ?? 'Session could not start. Your message is back in the composer. Check sessions before retrying.' });
      }
      if (result.status === 'completed' && result.session && activeNewRequestRef.current === result.requestId && (JSON.parse(submitted.key) as unknown[])[0] === (selectedDevice ?? 'local') && !props.selectedSession && !props.dashboardMode && !props.taskBoardActive) {
        const session = props.sessions.find(candidate => sameCliSessionTarget(candidate, result.session));
        if (session) { selectNewRequest(); props.onSelect(session, result.messages); }
      }
      // Retain unconfirmed sends for late success without discarding newer edits.
      if (result.status !== "completed" && submitted.failedDraft) continue;
      setComposerDrafts((current) => {
        const draft = current[submitted.key];
        if (!draft) return current;
        const next = result.status === "completed"
          ? submitted.failedDraft === draft ? acknowledgeCliComposerDraft(draft, submitted) : { ...draft }
          : restoreFailedCliComposerDraft(draft, submitted);
        if (result.status !== "completed") submitted.failedDraft = next;
        return { ...current, [submitted.key]: next };
      });
    }
  }, [props.submissionResults, props.sessions, selectedDevice]);

  useEffect(() => {
    for (const [requestId, submitted] of submittedDrafts.current) {
      const session = submitted.session;
      if (!session || !sameCliSessionTarget(session, props.selectedSession) || !props.messages.some(message =>
        message.id !== `initial-${session.id}` && isCliSubmissionEcho(message, submitted, submitted.seenIds, submitted.turnId))) continue;
      submittedDrafts.current.delete(requestId);
      setPendingMessages(current => current.filter(item => item.requestId !== requestId));
      setComposerDrafts(current => {
        const draft = current[submitted.key];
        if (!draft) return current;
        return { ...current, [submitted.key]: draft === submitted.failedDraft || draft === submitted.clearedDraft ? acknowledgeCliComposerDraft(draft, submitted) : { ...draft } };
      });
    }
  }, [props.messages, draftKey]);

  const legacyDraftWarning = legacyDraft?.key === draftKey ? <span class="cli-draft-recovery" role="status"><small>Older draft · unverified system.</small><button type="button" onClick={() => { const value = legacyDraft.value; setComposerDrafts(current => { const edited = Object.fromEntries([...(dirtyDraftFields.current.get(draftKey) ?? [])].map(field => [field, current[draftKey]?.[field]])); return { ...current, [draftKey]: { ...value, ...edited } }; }); setLegacyDraft(undefined); }}>Restore here</button><button type="button" onClick={() => setLegacyDraft(undefined)}>Dismiss</button></span> : null;

  useEffect(() => {
    if (!props.composerConfig) return;
    setProjectPath((current) => current ?? props.composerConfig?.projects?.[0]?.path);
  }, [props.composerConfig]);

  useEffect(() => saveWorkspaceLayout(layout,props.officeUser?.id), [layout,props.officeUser?.id]);

  useEffect(() => {
    setDeleteTarget(undefined);
  }, [props.selectedSession?.id, props.selectedSession?.archived]);

  useLayoutEffect(() => {
    followLatestRef.current = true;
    previousScrollTopRef.current = 0;
    requestedHistory.current = undefined;
    historyAnchor.current = undefined;
    setShowLatestButton(false);
    const viewport = messageViewportRef.current;
    const content = messagesContentRef.current;
    if (!viewport || !content || !props.selectedSession) return;
    let frame = 0;
    const reconcile = (): void => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (followLatestRef.current) {
          viewport.scrollTop = viewport.scrollHeight;
          previousScrollTopRef.current = viewport.scrollTop;
          setShowLatestButton(false);
        } else {
          setShowLatestButton((visible) => shouldShowLatestButton(viewport.scrollHeight, viewport.clientHeight, viewport.scrollTop, visible));
        }
      });
    };
    const observer = new ResizeObserver(reconcile);
    observer.observe(content);
    observer.observe(viewport);
    reconcile();
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [historyScope]);
  useLayoutEffect(() => {
    const viewport = messageViewportRef.current;
    if (!viewport) return;
    const anchor = historyAnchor.current;
    if (anchor && anchor.cursor !== props.olderHistoryCursor) {
      historyAnchor.current = undefined;
      if (anchor.scope === historyScope && viewport.contains(anchor.node) && !followLatestRef.current) {
        viewport.scrollTop += anchor.node.getBoundingClientRect().top - viewport.getBoundingClientRect().top - anchor.offset;
        previousScrollTopRef.current = viewport.scrollTop;
      }
    }
    if (followLatestRef.current) {
      viewport.scrollTop = viewport.scrollHeight;
      previousScrollTopRef.current = viewport.scrollTop;
      setShowLatestButton(false);
    } else {
      setShowLatestButton((visible) => shouldShowLatestButton(viewport.scrollHeight, viewport.clientHeight, viewport.scrollTop, visible));
    }
  }, [props.messages, props.sending, props.messagesLoading, props.olderHistoryCursor, historyScope]);
  const loadOlderHistory = (automatic = false): void => {
    const viewport = messageViewportRef.current;
    const cursor = props.olderHistoryCursor;
    if (!viewport || !cursor || !props.onLoadOlderMessages || props.connected === false || props.olderMessagesLoading || props.selectedSession?.archived) return;
    if (automatic && (!props.infiniteSessionScroll || props.messagesLoading || requestedHistory.current === cursor)) return;
    requestedHistory.current = cursor;
    followLatestRef.current = false;
    const bounds = viewport.getBoundingClientRect();
    const node = Array.from(messagesContentRef.current?.children ?? []).find(child => child.getBoundingClientRect().bottom > bounds.top);
    historyAnchor.current = node ? { scope: historyScope, cursor, node, offset: node.getBoundingClientRect().top - bounds.top } : undefined;
    props.onLoadOlderMessages();
  };
  const loadHistoryNearTop = () => {
    if ((messageViewportRef.current?.scrollTop ?? Infinity) <= 160) loadOlderHistory(true);
  };
  const updateMessageScrollState = (): void => {
    const viewport = messageViewportRef.current;
    if (!viewport) return;
    const currentTop = viewport.scrollTop;
    if (currentTop < previousScrollTopRef.current) loadHistoryNearTop();
    const remaining = Math.max(0, viewport.scrollHeight - currentTop - viewport.clientHeight);
    if (currentTop < previousScrollTopRef.current - 2 && remaining > 16) followLatestRef.current = false;
    else if (remaining <= 16) followLatestRef.current = true;
    previousScrollTopRef.current = currentTop;
    setShowLatestButton((visible) => !followLatestRef.current && shouldShowLatestButton(viewport.scrollHeight, viewport.clientHeight, currentTop, visible));
  };
  const scrollToLatest = (): void => {
    const viewport = messageViewportRef.current;
    if (!viewport) return;
    followLatestRef.current = true;
    viewport.scrollTop = viewport.scrollHeight;
    previousScrollTopRef.current = viewport.scrollTop;
    setShowLatestButton(false);
  };

  useEffect(() => {
    const compact = window.matchMedia("(max-width: 1179px)");
    const apply = (): void => {
      if (compact.matches) setContextCollapsed(true);
    };
    apply();
    compact.addEventListener("change", apply);
    return () => {
      compact.removeEventListener("change", apply);
    };
  }, []);

  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 760px)");
    const update = (): void => {
      setMobileLayout(mobile.matches);
      setRailCollapsed(mobile.matches);
    };
    mobile.addEventListener("change", update);
    return () => mobile.removeEventListener("change", update);
  }, []);

  useLayoutEffect(() => {
    if (!mobileLayout || railCollapsed) return;
    const sidebar = sidebarRef.current;
    const dashboard = props.dashboardMode ? document.querySelector<HTMLElement>("#dashboard-main") : null;
    const previousInert = dashboard?.inert;
    if (dashboard) dashboard.inert = true;
    const frame = window.requestAnimationFrame(() => sidebar?.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus());
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' && event.key !== 'Tab') return;
      if ([...document.querySelectorAll<HTMLElement>('.overlay.open, [aria-modal="true"]:not(#cli-session-sidebar)')].some(element => element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible')) return;
      if (event.key === "Escape") {
        event.preventDefault();
        setRailCollapsed(true);
      } else if (event.key === "Tab") {
        const controls = [...new Set([sidebarToggleRef.current, ...Array.from(sidebar?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), a[href], [tabindex="0"]') ?? [])])]
          .filter((element): element is HTMLElement => Boolean(element && element.getClientRects().length && getComputedStyle(element).visibility !== "hidden"));
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      if (dashboard) dashboard.inert = previousInert ?? false;
      sidebarToggleRef.current?.focus();
    };
  }, [mobileLayout, railCollapsed, props.dashboardMode]);

  const sessionOrder = useRef(new Map<string, number>());
  const localPeerId = props.peers?.find((peer) => peer.local)?.id;
  const selectedSystem = props.selectedPeerId === "local" ? localPeerId : props.selectedPeerId;
  const orderedSessions = useMemo(() => {
    const sessions = reconcileCliSessionStatuses(props.sessions.filter(session =>
      selectedSystem && selectedSystem !== localPeerId ? session.deviceId === selectedSystem : !session.remote
    ), props.liveStates ?? {});
    return stabilizeCliSessionOrder(sessions, sessionOrder.current, sessionRunningOrder.current);
  }, [props.sessions, props.liveStates, selectedSystem, localPeerId]);
  const composerSystemKey = selectedSystem && selectedSystem !== localPeerId ? selectedSystem : "local";
  const composerSystem = useRef(composerSystemKey);
  useEffect(() => {
    if (composerSystem.current === composerSystemKey) return;
    composerSystem.current = composerSystemKey;
    selectNewRequest();
    setNewChatProject(undefined);
    setProjectPath(undefined);
  }, [composerSystemKey]);
  const allSessions = filterCliSessionsByView(orderedSessions, "all");
  const activeSessions = filterCliSessionsByView(orderedSessions, "active");
  const systemSessions = props.officeUser ? [] : filterCliSessionsByView(orderedSessions, "system");
  const archivedSessions = props.officeUser ? [] : filterCliSessionsByView(orderedSessions, "archived");
  const [sessionLimits, setSessionLimits] = useState<Record<string,number>>({});
  useEffect(() => setSessionLimits({}), [selectedSystem, search, section, layout.sessionView]);
  const growSessions = (key: string) => setSessionLimits(current => ({...current,[key]:(current[key] ?? 50)+50}));
  const visibleSessions = useMemo(() => {
    const source = props.officeUser ? activeSessions : section === "all" ? allSessions : section === "system" ? systemSessions : section === "active" ? activeSessions : archivedSessions;
    const query = search.trim().toLocaleLowerCase();
    return query
      ? source.filter((session) => `${session.title} ${session.id} ${session.projectPath ?? ""}`.toLocaleLowerCase().includes(query))
      : source;
  }, [activeSessions, allSessions, archivedSessions, search, section, systemSessions]);
  const selectedModel = props.composerConfig?.models.find((option) => option.id === model);
  const selectedMcpSession = props.selectedSession ? isMcpSession(props.selectedSession) && !props.selectedSession.mcpReleased : false;
  const mcpLockNotice = selectedMcpSession && props.selectedSession ? (() => {
    const owner = props.selectedSession.startedBy?.name || props.selectedSession.startedBy?.id || 'another MCP client';
    const sessionModel = props.selectedSession.model;
    const modelName = props.composerConfig?.models.find(option => option.id === sessionModel)?.label || sessionModel || 'model unavailable';
    const effort = props.selectedSession.reasoningEffort || 'Default reasoning';
    const permission = sessionPermissionSummary(props.selectedSession.access?.mode ?? props.selectedSession.sandboxMode, props.selectedSession.access?.profile) || 'Unknown access';
    const shortOwner = owner === 'Local Codex Manager MCP' ? 'MCP' : owner;
    const settings = [modelName, effort, permission].join(' · ');
    return { text: `Managed by ${shortOwner} · ${settings}`, title: `Managed by ${owner} · ${settings}` };
  })() : undefined;
  const reasoningOptions = selectedModel?.reasoningEfforts.length
    ? selectedModel.reasoningEfforts
    : props.officeUser?["medium"]:["low", "medium", "high", "xhigh"];
  const selectedArchived = props.selectedSession?.archived === true;
  const ownedLiveTurn = isCliLiveStateCurrent(props.selectedSession, props.liveState) && isCliTurnActive(props.liveState);
  const steeringTurnId = (props.selectedSession?.status === "running" ? props.selectedSession.steerTurnId : undefined)
    ?? (ownedLiveTurn ? props.liveState?.turnId : undefined);
  const canSteer = Boolean(steeringTurnId && props.connected !== false && !props.stopping && props.onSteer);
  const composerBlockedByOwner = Boolean((isCodexSessionRunning(props.selectedSession)) && !props.sending && !ownedLiveTurn && !canSteer);
  const hasInProgressActivity = props.messages.some((message) => message.status === "inProgress");
  const projects = props.composerConfig?.projects ?? [];
  const composerProjects = projects;
  const railFiles = useMemo(() => props.messages.flatMap((message) => message.changes ?? []).filter((change, index, all) => all.findIndex((item) => item.path === change.path) === index), [props.messages]);
  const sessionArtifactPaths = useMemo(() => [...new Set(props.messages.flatMap(message => [
    ...(message.changes ?? []).filter(change => change.kind !== 'delete').map(change => change.path),
    ...(message.role === 'assistant' ? generatedWorkspaceFiles(message.text).map(file => file.path) : [])
  ]))], [props.messages]);
  const retryMessage = (id: string): void => {
    const prompt = getMessagePrompt(props.messages, id);
    if (prompt !== undefined) draftFromMessage(prompt, false);
    else reportLocalFeedback({ level: "warning", message: "No user prompt is available to retry." });
  };
  const currentTurnRunning = Boolean(props.sending || ownedLiveTurn || isCodexSessionRunning(props.selectedSession));
  const transcriptRunning = isCliTranscriptRunning(props.selectedSession, props.liveState, props.sending);
  const composerPlan = useMemo(() => {
    const fromEnd = [...props.messages].reverse().findIndex(message => message.role === 'user' && isPlainSessionMessage(message));
    const prompt = fromEnd < 0 ? 0 : props.messages.length - 1 - fromEnd;
    let message = props.messages.slice(prompt).reverse().find(message => messageSessionPlan(message));
    if(props.officeUser)message=currentUserWorkspacePlan(props.messages,props.liveState?.turnId,currentTurnRunning);
    if (props.liveState?.plan?.steps.length && isCliLiveStateCurrent(props.selectedSession, props.liveState)) {
      message = { ...sessionPlanMessage(message?.id ?? `plan-${props.liveState.turnId ?? props.liveState.streamId}`, props.liveState.plan), status: currentTurnRunning ? 'inProgress' : 'unknown' };
    }
    if (!message) return;
    const safe = props.officeUser ? userSessionActivity(message, composerProjects.map(project => project.path)) : message;
    return { message: safe, plan: messageSessionPlan(safe)! };
  }, [props.messages, props.liveState, props.selectedSession, props.officeUser, composerProjects, currentTurnRunning]);
  const turnChanges = useMemo(() => activitySummary(props.messages), [props.messages, props.liveState, props.selectedSession, steeringTurnId]);
  const goal = useMemo(() => props.selectedSession?.goal !== undefined ? normalizeCodexSessionGoal(props.selectedSession.goal) : getSessionGoal(props.messages), [props.messages, props.selectedSession?.goal]);
  const goalTurnRunning = props.connected !== false && (isCliLiveStateCurrent(props.selectedSession, props.liveState)
    ? props.liveState?.status === "running"
    : isCodexSessionRunningForDisplay(props.selectedSession));
  const canManageGoal = Boolean(props.onGoalStatus && props.selectedSession?.goal && !selectedArchived &&
    !props.selectedSession.subAgent && !props.selectedSession.parentSessionId);
  const goalControlDisabled = props.goalUpdating || props.connected === false || props.selectedSession?.status === "unknown";
  const responseRetry = transcriptRunning ? props.selectedSession?.responseRetry : undefined;
  const showWorking = transcriptRunning && (!hasInProgressActivity || responseRetry !== undefined);
  const quotaWaiting = sessionQuotaWaitingMessage(props.selectedSession, props.messages, props.liveState, props.selectedSession?.remote ? props.peerAccounts?.[props.selectedSession.deviceId ?? ''] ?? [] : props.localAccounts ?? [], props.standalone === true && props.autoResumeEnabled, props.connected !== false, currentTurnRunning);
  const quotaError = quotaWaiting ? [...props.messages].reverse().find(message => message.kind === 'error' && isCodexQuotaInterruption(message.text)) : undefined;
  const [, setQuotaClock] = useState(0);
  const officeOffline = props.officeUser?.availability?.status === 'offline';
  useEffect(() => {
    if (!officeOffline && !quotaWaiting) return;
    const timer = window.setInterval(() => setQuotaClock(value => value + 1), 15_000);
    return () => window.clearInterval(timer);
  }, [officeOffline, Boolean(quotaWaiting)]);
  const selectedProjectPath = props.selectedSession ? props.selectedSession.projectPath : newChatProject ?? projectPath;
  const userRoot=composerProjects[0]?.path;
  const toolProjectPath = props.officeUser && userView==='library' ? userRoot : selectedProjectPath;
  const hasUserProjectContext = !props.officeUser || userView==='library' || Boolean(toolProjectPath && userRoot && canonicalWebPath(toolProjectPath)!==canonicalWebPath(userRoot));
  const contextDefaults = (): WorkspaceProjectState => userWorkspaceProject(hasUserProjectContext);
  const contextDeviceId = props.selectedSession?.deviceId ?? props.selectedPeerId ?? 'local';
  const contextProjectPath = props.selectedSession || newChatProject !== undefined || props.officeUser && userView==='library' ? toolProjectPath : undefined;
  // Discovery replaces the local placeholder ID without changing this workspace.
  const legacyContextProjectKey = JSON.stringify([props.peers?.some(peer => peer.local && peer.id === contextDeviceId) ? 'local' : contextDeviceId, canonicalWebPath(contextProjectPath ?? '__workspace__')]);
  const contextProjectKey = JSON.stringify([legacyContextProjectKey, props.selectedSession?.id ?? null]);
  const workspacePeer = props.peers?.find(peer => peer.id === (props.selectedSession?.deviceId ?? props.selectedPeerId)) ?? props.peers?.find(peer => peer.local);
  const workspaceSystemName = getSensitiveDisplayValue(props.selectedSession?.deviceName ?? workspacePeer?.name ?? (props.selectedSession?.remote ? 'Remote PC' : 'This PC'), props.privacyMode, 'name');
  const contextProjectState = contextTabsByProject[contextProjectKey] ?? contextDefaults();
  const [restoredFileDraftKeys, setRestoredFileDraftKeys] = useState<string[]>([]);
  useEffect(() => {
    if (!props.browser || restoredFileDraftKeys.includes(contextProjectKey)) return;
    let disposed = false;
    void readBrowserCache<Record<string, WorkspaceFileDraft>>(`workspace-drafts:${contextProjectKey}`, Infinity).then(saved => saved ?? readBrowserCache<Record<string, WorkspaceFileDraft>>(`workspace-drafts:${legacyContextProjectKey}`, Infinity)).then(saved => {
      if (disposed) return;
      const valid = saved && typeof saved === 'object' && !Array.isArray(saved) ? Object.fromEntries(Object.entries(saved).filter(([path, value]) => !touchedFileDrafts.current.has(JSON.stringify([contextProjectKey, path])) && value && typeof value.text === 'string' && typeof value.revision === 'string')) : {};
      setContextTabsByProject(current => ({ ...current, [contextProjectKey]: { ...(current[contextProjectKey] ?? contextDefaults()), fileDrafts: { ...valid, ...current[contextProjectKey]?.fileDrafts } } }));
      setRestoredFileDraftKeys(keys => [...keys, contextProjectKey]);
    });
    return () => { disposed = true; };
  }, [contextProjectKey, props.browser]);
  useEffect(() => {
    if (!props.browser || !restoredFileDraftKeys.includes(contextProjectKey)) return;
    const drafts = contextProjectState.fileDrafts;
    if (!drafts) return;
    const save = () => { void writeBrowserCache(`workspace-drafts:${contextProjectKey}`, drafts).then(saved => { if (!saved) console.warn('File draft recovery storage is unavailable; the draft remains in this tab.'); }); };
    const timer = setTimeout(save, 500);
    window.addEventListener('pagehide', save);
    return () => { clearTimeout(timer); window.removeEventListener('pagehide', save); save(); };
  }, [contextProjectKey, contextProjectState.fileDrafts, restoredFileDraftKeys, props.browser]);

  const officeFeatures = props.officeFeatures ? new Set(props.officeFeatures) : undefined;
  const contextTabAllowed = (tab: WorkspaceTab): boolean => {
    if (!officeFeatures) return true;
    const kind = workspaceTabKind(tab);
    if (props.officeUser && !hasUserProjectContext) return false;
    if (kind === "env") return officeFeatures.has("env");
    if (kind === "terminal") return officeFeatures.has("terminal");
    if (kind === "git" || kind === "reviews") return officeFeatures.has("git");
    if (kind === "browser") return officeFeatures.has("browser");
    if (kind === "files") return officeFeatures.has("files");
    if (kind === "accounts" || kind === "agents") return false;
    return officeFeatures.has("tasks");
  };
  const normalizedContextTabs: WorkspaceTab[] = [];
  for (const tab of contextProjectState.tabs) {
    const nextTab: WorkspaceTab = workspaceTabKind(tab) === 'agents' ? 'agents' : tab;
    if (contextTabAllowed(nextTab) && !normalizedContextTabs.includes(nextTab)) normalizedContextTabs.push(nextTab);
  }
  const contextTabs = normalizedContextTabs;
  const legacyActiveAgentId = workspaceTabKind(contextProjectState.active) === 'agents' ? workspaceTabPath(contextProjectState.active) : undefined;
  const normalizedActiveTab: WorkspaceTab = workspaceTabKind(contextProjectState.active) === 'agents' ? 'agents' : contextProjectState.active;
  const activeContextTab = contextTabAllowed(normalizedActiveTab)
    ? normalizedActiveTab
    : contextTabs[0] ?? (officeFeatures?.has("files") ? "files" : officeFeatures?.has("browser") ? "browser" : "accounts");
  const activeAgentId = contextProjectState.activeAgentId ?? legacyActiveAgentId;
  const toolsCollapsed = contextCollapsed || (props.officeUser && !hasUserProjectContext) || (activeContextTab !== 'accounts' && ((!props.selectedSession && !(props.officeUser && userView==='library')) || props.dashboardMode === true));
  useLayoutEffect(() => {
    if (props.dashboardMode || props.taskBoardActive) return;
    props.onWorkspaceContextChange?.(contextProjectKey);
    if (toolsCollapsed || !props.selectedSession) return;
    const kind = workspaceTabKind(activeContextTab), path = workspaceTabPath(activeContextTab);
    if (kind === 'files') { if (path) props.onReadFile(path, toolProjectPath); else props.onListFiles(toolProjectPath); }
    else if (kind === 'env') {
      if (toolProjectPath) props.onRefreshEnvironment(toolProjectPath, undefined, undefined, true);
      if (props.composerConfig?.terminalSupported !== false) props.onListTerminals();
    }
  }, [contextProjectKey, props.dashboardMode, props.taskBoardActive, props.selectedSession?.id, toolsCollapsed, props.connected, props.standalone]);
  const currentWorkspaceData = !props.workspaceScopeKey || props.workspaceScopeKey === contextProjectKey;
  const browserPages = contextProjectState.browserPages ?? [];
  const terminalDraft = contextProjectState.draft ?? '';
  const setTerminalDraft = (draft: string): void => setContextTabsByProject(current => ({ ...current, [contextProjectKey]: { ...(current[contextProjectKey] ?? contextDefaults()), draft } }));
  useEffect(() => { setContextAddOpen(false); }, [contextProjectKey]);
  useLayoutEffect(() => {
    if (toolsCollapsed) return;
    const root = workspaceRef.current, header = root?.querySelector<HTMLElement>('.cli-conversation-header');
    const place = () => root?.style.setProperty('--cli-tools-top', `${header?.getBoundingClientRect().bottom ?? 44}px`);
    place();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(place);
    if (header) observer?.observe(header);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || contextAddOpen || [...document.querySelectorAll<HTMLElement>('[aria-modal="true"], .overlay.open')].some(element => element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible') || !root?.querySelector('.cli-terminal-panel')?.contains(document.activeElement)) return;
      event.preventDefault(); setContextCollapsed(true); root.querySelector<HTMLButtonElement>('.cli-inspector-toggle')?.focus();
    };
    window.addEventListener('keydown', escape);
    return () => { observer?.disconnect(); window.removeEventListener('keydown', escape); };
  }, [toolsCollapsed, contextAddOpen, props.selectedSession?.id]);
  const setContextTabs = (next: WorkspaceTab[] | ((current: WorkspaceTab[]) => WorkspaceTab[])): void => {
    setContextTabsByProject(current => {
      const entry = current[contextProjectKey] ?? contextDefaults();
      const tabs = typeof next === "function" ? next(entry.tabs) : next;
      return { ...current, [contextProjectKey]: { ...entry, tabs } };
    });
  };
  const setActiveContextTab = (next: WorkspaceTab | ((current: WorkspaceTab) => WorkspaceTab)): void => {
    setContextTabsByProject(current => {
      const entry = current[contextProjectKey] ?? contextDefaults();
      return { ...current, [contextProjectKey]: { ...entry, active: typeof next === "function" ? next(entry.active) : next } };
    });
  };
  const setCommitDraft = (commitDraft: string): void => setContextTabsByProject(current => ({ ...current, [contextProjectKey]: { ...(current[contextProjectKey] ?? contextDefaults()), commitDraft } }));
  const editFileDraft = (path: string, text: string): void => { touchedFileDrafts.current.add(JSON.stringify([contextProjectKey, path])); setContextTabsByProject(current => {
    const entry = current[contextProjectKey] ?? contextDefaults(), previous = entry.fileDrafts?.[path], file = props.workspaceFilesByPath[path];
    return { ...current, [contextProjectKey]: { ...entry, fileDrafts: { ...entry.fileDrafts, [path]: { text, revision: previous && previous.text !== file?.content ? previous.revision : file?.revision ?? '' } } } };
  }); };
  const runGitAction = (kind: 'commit' | 'push'): void => {
    if (props.connected === false || [...submittedGitDrafts.current.values()].some(item => item.key === contextProjectKey)) return;
    const text = contextProjectState.commitDraft?.trim();
    const requestId = kind === 'commit' ? text ? props.onCommitWorkspace(text, toolProjectPath) : undefined : props.onPushWorkspace(toolProjectPath);
    if (requestId) submittedGitDrafts.current.set(requestId, { key: contextProjectKey, kind, text });
    setContextTabsByProject(current => ({ ...current, [contextProjectKey]: { ...(current[contextProjectKey] ?? contextDefaults()),
      gitPending: requestId ? { requestId, kind } : undefined,
      gitNotice: requestId ? undefined : { level: 'error', message: 'Git action was not sent. Your draft was kept.' } } }));
  };
  const startNewChat = (nextProject?: string): void => {
    setUserView('chats');
    selectNewRequest();
    if (mobileLayout) setRailCollapsed(true);
    if (props.selectedSession) props.onPeerChange?.(props.selectedSession.deviceId ?? localPeerId ?? "local");
    if (!props.officeUser || props.selectedSession) props.onBackToList();
    const preferred = nextProject ?? (props.officeUser ? undefined : props.selectedSession?.projectPath ?? newChatProject ?? projectPath);
    const selected = composerProjects.find((project) => preferred && canonicalWebPath(project.path) === canonicalWebPath(preferred))?.path ?? preferred ?? (props.officeUser ? "" : projects[0]?.path ?? "");
    setNewChatProject(selected);
    setProjectPath(selected);
  };
  useEffect(()=>{
    if(!pendingSchedulePrompt||userView!=='chats'||newChatProject===undefined||!draftReadyKeys.has(draftKey))return;
    setDraft(current=>current?`${current}\n\n${pendingSchedulePrompt}`:pendingSchedulePrompt);
    setPendingSchedulePrompt(undefined);
  },[pendingSchedulePrompt,userView,newChatProject,draftReadyKeys,draftKey]);
  const pcGroups = useMemo(() => {
    const localPeer = props.peers?.find((peer) => peer.local);
    const visibleKeys = new Set(visibleSessions.map((session) => `${session.deviceId ?? "local"}:${session.id}`));
    const groups = new Map<string, { id: string; name: string; local: boolean; connected: boolean; sessions: DashboardCliSessionSummary[]; allSessions: DashboardCliSessionSummary[] }>();
    for (const peer of props.peers ?? []) {
      groups.set(peer.id, {
        id: peer.id,
        name: peer.name.trim() || (peer.local ? "This PC" : "Remote PC"),
        local: Boolean(peer.local),
        connected: peer.connected,
        sessions: [],
        allSessions: []
      });
    }
    // Folder view must use the same filtered source as compact view. Building
    // groups from active and archived sessions reintroduced hidden sessions.
    for (const session of visibleSessions) {
      const id = session.deviceId ?? localPeer?.id ?? "local";
      const existing = groups.get(id);
      if (existing) {
        existing.allSessions.push(session);
        if (visibleKeys.has(`${session.deviceId ?? "local"}:${session.id}`)) existing.sessions.push(session);
      }
      else groups.set(id, {
        id,
        name: session.deviceName?.trim() || (session.remote ? "Remote PC" : "This PC"),
        local: !session.remote,
        connected: true,
        sessions: visibleKeys.has(`${session.deviceId ?? "local"}:${session.id}`) ? [session] : [],
        allSessions: [session]
      });
    }
    if (groups.size === 0) groups.set("local", { id: "local", name: "This PC", local: true, connected: true, sessions: [], allSessions: [] });
    return [...groups.values()].filter(group => selectedSystem ? group.id === selectedSystem : group.local);
  }, [props.peers, orderedSessions, visibleSessions, selectedSystem]);
  const toggleGroup = (id: string, defaultCollapsed = false): void => {
    setCollapsedGroups((current) => ({ ...current, [id]: !(current[id] ?? defaultCollapsed) }));
  };
  const relatedAgents = useMemo(() => {
    const candidates = props.sessions.map(session => ({ ...session, ...readSubAgentMetadata(session) })).filter(session => session.subAgent && (session.deviceId ?? 'local') === (props.selectedSession?.deviceId ?? 'local'));
    const ids = new Set([props.selectedSession?.id, ...props.messages.flatMap(messageAgentIds)]);
    let changed = true;
    while (changed) { changed = false; for (const agent of candidates) if (agent.parentSessionId && ids.has(agent.parentSessionId) && !ids.has(agent.id)) { ids.add(agent.id); changed = true; } }
    return candidates.filter(agent => ids.has(agent.id));
  }, [props.sessions, props.messages, props.selectedSession?.id, props.selectedSession?.deviceId]);
  const selectContextTab = (tab: WorkspaceTab): void => {
    setActiveContextTab(tab);
    if (toolProjectPath && tab === 'env') props.onRefreshEnvironment(toolProjectPath, undefined, undefined, true);
    const filePath = workspaceTabPath(tab);
    if (workspaceTabKind(tab) === "agents" && filePath) {
      const agent = relatedAgents.find(session => session.id === filePath);
      if (agent) props.onReadAgent?.(agent);
    }
    if (workspaceTabKind(tab) === "files") {
      if (filePath) props.onReadFile(filePath, toolProjectPath);
      else props.onListFiles(toolProjectPath);
    }
  };
  const openContextTab = (tab: WorkspaceToolTab, filePath?: string, browserUrl?: string, browserDownloadUrl?: string): void => {
    if (officeFeatures && !contextTabAllowed(tab)) {
      props.onActionFeedback({ level: 'warning', message: 'This workspace tool is not enabled for your account.' });
      return;
    }
    if (tab === 'accounts' && mobileLayout) setRailCollapsed(true);
    if (tab === "reviews") setBranchReview(false);
    if (tab === 'browser' && browserUrl) {
      setContextTabsByProject(current => {
        const entry = current[contextProjectKey] ?? contextDefaults();
        const selected = workspaceTabKind(entry.active) === 'browser' ? entry.active : entry.tabs.find(item => workspaceTabKind(item) === 'browser') ?? 'browser';
        return { ...current, [contextProjectKey]: { ...entry, tabs: entry.tabs.includes(selected) ? entry.tabs : [...entry.tabs, selected], active: selected, browserUrl, browserPreviewPath: undefined, browserDownloadUrl: undefined, browserOpenNonce: undefined, browserActionNonce: (entry.browserActionNonce ?? 0) + 1 } };
      });
      setContextCollapsed(false);
      setContextAddOpen(false);
      return;
    }
    if (tab === "browser" && !filePath && !browserUrl && !browserDownloadUrl) {
      setContextTabsByProject(current => {
        const entry = current[contextProjectKey] ?? contextDefaults();
        const browserTab = entry.tabs.find(item => workspaceTabKind(item) === "browser");
        const tabs: WorkspaceTab[] = browserTab ? entry.tabs : [...entry.tabs, "browser"];
        return { ...current, [contextProjectKey]: { ...entry, tabs, active: browserTab ?? "browser", browserOpenNonce: (entry.browserOpenNonce ?? 0) + 1 } };
      });
      setContextCollapsed(false);
      setContextAddOpen(false);
      return;
    }
    if (tab === 'agents') {
      setContextTabsByProject(current => {
        const entry = current[contextProjectKey] ?? contextDefaults();
        const tabs: WorkspaceTab[] = [...entry.tabs.filter(item => workspaceTabKind(item) !== 'agents'), 'agents'];
        return {
          ...current,
          [contextProjectKey]: {
            ...entry,
            tabs,
            active: 'agents',
            ...(filePath ? { activeAgentId: filePath, activeAgentNonce: (entry.activeAgentNonce ?? 0) + 1 } : {})
          }
        };
      });
      if (filePath) {
        const agent = relatedAgents.find(session => session.id === filePath);
        if (agent) props.onReadAgent?.(agent);
      }
      setContextCollapsed(false);
      setContextAddOpen(false);
      return;
    }
    const resolvedFilePath = filePath && tab === "files" ? workspaceRelativePath(filePath, toolProjectPath) : filePath;
    const tabId: WorkspaceTab = resolvedFilePath ? `${tab === "files" ? "file" : "review"}:${resolvedFilePath}` : tab;
    setContextTabs((current) => {
      const withBase = current.includes(tab) || resolvedFilePath ? current : [...current, tab];
      return withBase.includes(tabId) ? withBase : [...withBase, tabId];
    });
    if (tab === "browser" && (browserUrl || browserDownloadUrl)) setContextTabsByProject(current => ({
      ...current,
      [contextProjectKey]: { ...(current[contextProjectKey] ?? contextDefaults()), browserUrl, browserDownloadUrl, browserActionNonce: (current[contextProjectKey]?.browserActionNonce ?? 0) + 1 }
    }));
    selectContextTab(tabId);
    setContextCollapsed(false);
    setContextAddOpen(false);
  };
  const openDeliverable = (filePath: string): void => {
    const relative = workspaceRelativePath(filePath, toolProjectPath);
    if (props.officeUser && !hasUserProjectContext && officeFeatures?.has('files')) {
      setUserView('library');
      setPendingLibraryFile(relative);
      return;
    }
    if (props.officeUser && officeFeatures?.has('browser') && /\.html?$/i.test(relative)) {
      setContextTabsByProject(current => {
        const entry = current[contextProjectKey] ?? contextDefaults();
        return {...current, [contextProjectKey]: {...entry, tabs: entry.tabs.includes('browser') ? entry.tabs : [...entry.tabs, 'browser'], active:'browser', browserPreviewPath:relative, browserActionNonce:(entry.browserActionNonce ?? 0) + 1}};
      });
      setContextCollapsed(false);
      setContextAddOpen(false);
    } else openContextTab('files', relative);
  };
  useEffect(()=>{
    const action=props.userNavigation;
    if(!props.officeUser||!action||handledUserNavigation.current===action.id)return;
    handledUserNavigation.current=action.id;
    if(mobileLayout)setRailCollapsed(true);
    if(action.kind==='file'){setUserView('library');setPendingLibraryFile(action.path);}
    else if(action.kind==='prompt'){startNewChat(action.project);setPendingSchedulePrompt(action.text);}
    else {const task=action.task;if(!task.lastSessionId)return;setUserView('chats');selectNewRequest();setNewChatProject(undefined);setProjectPath(task.projectPath);props.onSelect(props.sessions.find(session=>session.id===task.lastSessionId)??{id:task.lastSessionId,title:task.title,projectPath:task.projectPath,model:task.model,status:'idle'});}
  },[props.userNavigation?.id,props.officeUser?.id]);
  useEffect(()=>{if(pendingLibraryFile&&userView==='library'){openDeliverable(pendingLibraryFile);setPendingLibraryFile(undefined);}},[pendingLibraryFile,userView,contextProjectKey]);
  useEffect(()=>{if(props.officeUser&&userView==='library'&&!pendingLibraryFile)openContextTab('files');},[userView]);
  useEffect(() => {
    if (!props.officeUser || userView!=='chats' || !props.selectedSession || props.messagesLoading || props.messagesError) return;
    const changes = props.messages.filter(message => message.kind === 'file-change' && message.status === 'completed').flatMap(message => (message.changes ?? []).filter(change => change.path && !/^(?:delete|deleted|remove|removed)$/i.test(change.kind)).map(change => ({path: workspaceRelativePath(change.path, toolProjectPath), key: JSON.stringify([message.id, change.path, change.kind])})));
    for (const message of props.messages) if (message.kind === 'tool-call' && message.title === 'Open preview' && message.status === 'completed') {
      try { const args = JSON.parse(message.arguments ?? '{}') as {path?: unknown}; if (typeof args.path === 'string' && /\.html?$/i.test(args.path)) changes.push({path:args.path, key:JSON.stringify([message.id, args.path, 'preview'])}); } catch { /* Incomplete preview activity is ignored. */ }
    }
    const previous = seenUserFileChanges.current;
    const sameSession = previous?.sessionId === props.selectedSession.id;
    seenUserFileChanges.current = {sessionId: props.selectedSession.id, changes: new Set([...(sameSession ? previous.changes : []), ...changes.map(change => change.key)])};
    if (!previous || previous.sessionId !== props.selectedSession.id || !contextTabAllowed('files') || props.connected === false) return;
    const added = changes.filter(change => !previous.changes.has(change.key));
    if (!added.length) return;
    setContextTabs(current => [...new Set([...current, ...added.map(change => `file:${change.path}` as const)])]);
    if (Object.keys(contextProjectState.fileDrafts ?? {}).length) {
      reportLocalFeedback({level: 'warning', message: 'Updated files are available in Files. Your unsaved edits are still open.'});
      return;
    }
    openDeliverable(added.at(-1)!.path);
  }, [props.officeUser, props.selectedSession?.id, props.messages, props.messagesLoading, props.messagesError, props.connected, toolProjectPath, userView]);

  const updateBrowserPages = (pages: BrowserWorkspacePage[]): void => {
    setContextTabsByProject(current => {
      const entry = current[contextProjectKey] ?? contextDefaults();
      const hadBrowser = entry.tabs.some(tab => workspaceTabKind(tab) === "browser");
      const pageTabs = pages.map(page => `browser:${page.id}` as const);
      const retained = entry.tabs.flatMap(tab => tab === 'browser' && pageTabs.length ? [pageTabs[0]!] : workspaceTabKind(tab) !== 'browser' || tab === 'browser' || pageTabs.includes(tab as typeof pageTabs[number]) ? [tab] : []);
      const tabs = [...new Set([...retained, ...pageTabs])];
      const active = !hadBrowser && pageTabs.length ? pageTabs[0]! : tabs.includes(entry.active) ? entry.active : pageTabs[0] ?? "env";
      return { ...current, [contextProjectKey]: { ...entry, browserPages: pages, tabs, active } };
    });
  };
  const selectBrowserPage = (pageId: string): void => {
    setContextTabsByProject(current => {
      const entry = current[contextProjectKey] ?? contextDefaults();
      const active = `browser:${pageId}` as const;
      return { ...current, [contextProjectKey]: { ...entry, tabs: [...new Set([...entry.tabs.filter(tab => tab !== 'browser'), active])], active } };
    });
  };
  useWorkspaceSurface(toolProjectPath && props.selectedSession && !props.dashboardMode && (!props.officeUser||userView==='chats') ? {
    projectPath: toolProjectPath, sessionId: props.selectedSession.id,
    targetDeviceId: workspacePeer?.local === false ? workspacePeer.id : props.selectedSession.remote ? props.selectedSession.deviceId : undefined,
    panelOpen: !toolsCollapsed, activeTab: activeContextTab,
    tabs: contextTabs.map(id => ({ id, kind: workspaceTabKind(id), title: ((id.startsWith('browser:') ? browserPages.find(page => page.id === workspaceTabPath(id))?.title : undefined) || id).slice(0, 512) })),
    browserPages: browserPages.map(page => ({ ...page, title: page.title.slice(0, 512) })),
    terminals: props.workspaceTerminals.map(terminal => ({ id: terminal.id, name: terminal.name }))
  } : undefined, props.connected !== false, async (request, assertCurrent) => {
    if (request.operation === 'hide') { setContextCollapsed(true); return; }
    if (request.operation === 'read') {
      if (request.includeContent === false) return undefined;
      const kind = workspaceTabKind(activeContextTab);
      if (kind === 'accounts') throw new Error('Account data requires separate Manager account permissions.');
      if (kind === 'browser') {
        const pageId = workspaceTabPath(activeContextTab);
        if (!pageId) return { text: 'New browser tab. Enter a URL.' };
        return (await workspaceDownloadRequest('workspaceBrowser', { browserRequest: { operation: 'snapshot', pageId } })).workspaceBrowser;
      }
      if (kind === 'terminal') {
        const terminalId = workspaceRef.current?.querySelector<HTMLSelectElement>('[aria-label="Select terminal"]')?.value;
        if (!terminalId) return { text: 'No terminal is selected.' };
        return await workspaceDownloadRequest('workspaceTerminal', { terminalId, terminalRequest: { operation: 'read', clientId: `surface-${request.surfaceId}` } });
      }
      return { text: workspaceRef.current?.querySelector<HTMLElement>('.cli-context-body')?.innerText.slice(0, 16000) ?? '' };
    }
    if (request.operation === 'select') {
      if (!request.tab) throw new Error('Choose a tab from the discovered surface.');
      if (request.tab.startsWith('browser:')) {
        const result = await workspaceDownloadRequest('workspaceBrowser', { browserRequest: { operation: 'list' } });
        assertCurrent();
        const pages = result.workspaceBrowser?.pages ?? [];
        const pageId = request.tab.slice(8);
        if (!pages.some(page => page.id === pageId)) throw new Error('That browser page is closed or belongs to another workspace.');
        updateBrowserPages(pages); selectBrowserPage(pageId);
      } else {
        if (!contextTabs.includes(request.tab as WorkspaceTab)) throw new Error('That tab is no longer open. Read the surface again.');
        selectContextTab(request.tab as WorkspaceTab);
      }
      setContextCollapsed(false); setRailCollapsed(true);
      return;
    }
    if (request.operation === 'open') {
      if (!WORKSPACE_TOOL_KINDS.includes(request.tab as WorkspaceToolKind) || request.tab === 'accounts') throw new Error('Choose Browser, Terminal, Files, Git, Reviews, Agents, or Env.');
      if (request.tab === 'terminal' && props.composerConfig?.terminalSupported === false) throw new Error('Terminals are unavailable on this host.');
      if(props.officeUser&&request.tab==='browser'){
        if(!request.previewPath||!contextTabAllowed('browser'))throw new Error('Choose a saved HTML website in this workspace.');
        const result=await workspaceDownloadRequest('readWorkspaceFile',{filePath:request.previewPath});assertCurrent();
        if(result.workspaceFile?.kind!=='text'||!/\.html?$/i.test(request.previewPath))throw new Error('Choose a saved HTML website to preview.');
        openDeliverable(request.previewPath);setRailCollapsed(true);return {preview:{path:request.previewPath,status:'opened',panel:'Browser'}};
      }
      if (request.tab === 'browser') {
        const response = await workspaceDownloadRequest('workspaceBrowser', { browserRequest: { operation: 'open', operationId: crypto.randomUUID(), url: request.url ?? 'about:blank', openedBy: 'ai' } });
        assertCurrent();
        if (!response.workspaceBrowser?.pageId) throw new Error('The browser did not confirm the new page. Inspect its page list before retrying.');
        updateBrowserPages(response.workspaceBrowser.pages); selectBrowserPage(response.workspaceBrowser.pageId);
      } else openContextTab(request.tab as WorkspaceToolTab);
      setContextCollapsed(false); setRailCollapsed(true);
    }
    return undefined;
  });
  const openSessionUrl = (url: string): void => {
    openContextTab('browser', undefined, url);
  };
  const downloadSessionUrl = (url: string): void => {
    const link = document.createElement("a");
    link.href = url;
    link.download = "";
    link.rel = "noopener";
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    notify({ level: 'info', message: 'Download started.' }, true);
  };
  const saveSessionFile = (blob: Blob, name: string): void => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = name; link.hidden = true;
    document.body.append(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    notify({ level: 'info', message: 'Download started.' }, true);
  };
  const beginDownload = () => notify({ level: 'info', message: 'Preparing download… Keep this tab open.' }, true);
  const downloadWorkspacePath = (filePath: string, onProgress?: (received: number, total: number) => void): Promise<boolean> => downloadWorkspaceFile(filePath, payload => workspaceDownloadRequest("readWorkspaceFile", payload), saveSessionFile, onProgress)
    .then(() => true).catch(error => { reportLocalFeedback({ level: "error", message: error instanceof Error ? error.message : "File download failed." }); return false; });
  const cancelLinkedFile = (): void => {
    activeLinkedFile.current?.abort();
    setOutsideDownload(undefined);
    reportLocalFeedback({ level: 'info', message: 'File download cancelled.' });
  };
  const downloadLinkedFile = async (): Promise<void> => {
    if (!linkedFile || linkedFile.busy) return;
    const download = new AbortController();
    activeLinkedFile.current?.abort();
    activeLinkedFile.current = download;
    setOutsideDownload({ ...linkedFile, busy: true, error: undefined });
    beginDownload();
    try {
      await downloadWorkspaceFile(linkedFile.name, payload => {
        download.signal.throwIfAborted();
        return linkedFileRequest('readWorkspaceFile', payload);
      }, (blob, name) => { download.signal.throwIfAborted(); saveSessionFile(blob, name); });
      setOutsideDownload(undefined);
    } catch (error) {
      if (!download.signal.aborted) setOutsideDownload({ ...linkedFile, error: error instanceof Error ? error.message : 'File download failed.' });
    }
  };
  const loadSessionImage = useCallback((src: string, signal: AbortSignal) =>
    readWorkspaceFileBlob(src, payload => workspaceDownloadRequest('readWorkspaceFile', payload), undefined, signal), [workspaceDownloadRequest]);
  const sessionLinkActions = {
    privateWorkspace:!!props.officeUser,
    connected:props.connected !== false,
    projectPath: props.selectedSession?.projectPath ?? newChatProject ?? projectPath,
    openInternal: openSessionUrl,
    download: downloadSessionUrl,
    downloadFile: downloadWorkspacePath,
    loadSessionImage,
    onDownloadStart: beginDownload,
    confirmOutsideFile: (filePath: string): boolean => {
      if (props.officeUser || !props.selectedSession) return false;
      const file = outsideWorkspaceFile(filePath, props.selectedSession.projectPath);
      if (!file) return false;
      setOutsideDownload({ ...file, filePath, scope: draftKey });
      return true;
    },
    browserNeeded: (url: string) => browserPages.some(page => page.openedBy === 'ai' && page.url === url),
    external: (url: string) => {
      if (props.onOpenExternalLink) props.onOpenExternalLink(url, 'local');
      else reportLocalFeedback({ level: 'warning', message: 'Open this conversation in the dashboard to follow this link.' });
    }
  };
  const renderSession = (session: DashboardCliSessionSummary, grouped = false): preact.ComponentChildren => session.archived ? (
    <div role="listitem" class={`cli-session-row is-archived ${grouped ? "is-grouped" : ""}`} key={`${session.deviceId ?? "local"}:${session.id}`}>
        <span class="cli-session-row-main has-project"><strong title={session.title}>{session.title}</strong>{grouped ? <time class="cli-session-row-time" title={session.updatedAt}>{relativeTime(session.updatedAt)}</time> : <small class="cli-session-row-meta"><span>{props.officeUser ? userProjectLabel(session.projectPath,composerProjects) : sessionMeta(session)}</span><span>{relativeTime(session.updatedAt)}</span></small>}</span>
      <span class="cli-session-row-status" aria-label="Archived"><SessionRowMenu simple={!!props.officeUser} session={session} disabled={props.connected === false || (props.isSessionPending?.(session) ?? props.mutating)} onResume={() => undefined} onStop={() => undefined} onAutoResume={() => undefined} onQueue={() => undefined} onArchive={() => undefined} onRestore={() => props.onUnarchive(session)} onDelete={() => setDeleteTarget(session)} /></span>
    </div>
  ) : (
    (() => {
      const running = isCodexSessionRunningForDisplay(session);
      const live = props.liveStates?.[cliSessionTargetKey(session)];
      const indicator = running ? "running" : cliSessionIndicator(session, sessionSeen, new Set(props.attentionSessionKeys), live && isCliLiveStateCurrent(session, live) ? live : undefined);
      const canResume = canResumeCodexSession(session);
      const autoResume = props.autoResumeEnabled ? session.autoResumeEnabled !== false : session.autoResumeEnabled === true;
      const canDrag = !props.officeUser && session.status === 'idle' && !session.locked && !session.queueEnabled && !session.subAgent && !session.parentSessionId && props.connected !== false && !(props.isSessionPending?.(session) ?? props.mutating);
      return <div role="listitem" draggable={canDrag} class={`cli-session-row ${grouped ? "is-grouped" : ""} ${running ? "is-running" : ""} ${props.selectedSession?.id === session.id && props.selectedSession?.deviceId === session.deviceId ? "is-selected" : ""}`} key={`${session.deviceId ?? "local"}:${session.id}`} onDragStart={event => { if (!canDrag) { event.preventDefault(); return; } setDraggedSession(session); event.dataTransfer?.setData("application/x-codex-session", JSON.stringify({ id: session.id, deviceId: session.deviceId })); if (event.dataTransfer) event.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { setDraggedSession(undefined); setDropProject(undefined); }}>

      <button type="button" class="cli-session-row-select" onClick={() => { if (mobileLayout) setRailCollapsed(true); setUserView('chats'); selectNewRequest(); setNewChatProject(undefined); setProjectPath(session.projectPath); props.onPeerChange?.(session.deviceId ?? localPeerId ?? "local"); props.onSelect(session); }}>
        <span class="cli-session-row-main has-project"><strong title={session.title}>{session.title}</strong>{grouped ? <time class="cli-session-row-time" title={session.updatedAt}>{relativeTime(session.updatedAt)}</time> : <small class="cli-session-row-meta"><span>{props.officeUser ? userProjectLabel(session.projectPath,composerProjects) : sessionMeta(session)}</span><span>{relativeTime(session.updatedAt)}</span></small>}</span>
      </button>
      <span class={`cli-session-row-status ${indicator === "attention" ? "is-attention" : indicator === "complete" ? "is-complete" : indicator === "new" ? "is-unseen" : indicator === "interrupted" ? "is-interrupted" : ""}`} title={running ? (session.status === "unknown" ? session.statusError ?? "Running state unavailable" : "Running") : undefined} aria-label={indicator === "attention" ? "Needs attention" : indicator === "new" ? "New unseen session" : indicator === "interrupted" ? "Unseen interruption" : running ? (session.status === "unknown" ? "Running state unavailable" : "Running") : indicator === "complete" ? "Unseen completion" : undefined}>
        {indicator === "attention" || indicator === "complete" || indicator === "new" || indicator === "interrupted" ? <i class="cli-session-status-dot" aria-hidden="true" /> : running ? (session.status === "unknown" ? <ShieldIcon /> : <span class="cli-session-spinner" aria-hidden="true" />) : null}
        <SessionRowMenu simple={!!props.officeUser} session={session} running={running} canResume={canResume} autoResume={autoResume} disabled={props.connected === false || (props.isSessionPending?.(session) ?? props.mutating)} onResume={() => props.onResume(session)} onStop={() => props.onStop(session)} onAutoResume={(enabled) => props.onAutoResume(session, enabled)} onQueue={(enabled, priority) => props.onQueue(session, enabled, priority)} onArchive={() => props.onArchive(session)} onRestore={() => props.onUnarchive(session)} onDelete={() => setDeleteTarget(session)} />
      </span>
      </div>;
    })()
  );
  const renderStartingSession = (): preact.ComponentChildren => pendingMessages.filter(item => !item.sent && !item.failed && !props.sessions.some(session => sameCliSessionTarget(item.session, session)) && (JSON.parse(item.key) as unknown[])[0] === (selectedDevice ?? 'local')).map(item => <div key={item.requestId} role="listitem" class="cli-session-row is-starting" aria-live="polite">
    <button type="button" class="cli-session-row-select" onClick={() => { props.onBackToList(); selectNewRequest(item.requestId); setNewChatProject(submittedDrafts.current.get(item.requestId)?.projectPath ?? ''); if (mobileLayout) setRailCollapsed(true); }}>
      <span class="cli-session-row-main has-project"><strong>{item.message.text || 'New session'}</strong><small class="cli-session-row-meta">{item.failed ? 'Session creation unconfirmed' : 'Starting new session…'}</small></span>
    </button><span class="cli-session-row-status">{item.failed ? 'Review' : <span class="cli-session-spinner" aria-hidden="true" />}</span></div>);
  const returnToSessionList = (): void => {
    selectNewRequest();
    setNewChatProject(undefined);
    props.onBackToList();
  };

  const queueDispatchReady = Boolean(props.selectedSession && !selectedArchived && props.connected !== false);
  const queueDispatchReason = props.connected === false ? 'Reconnecting… your message is saved and will continue automatically.' : followUpMode === 'queue' && currentTurnRunning ? 'Waiting for the current turn to finish. Use Steer to send this message now.' : undefined;
  const messageQueue = useCliMessageQueue({ webview: !props.browser, connected: props.connected !== false,
    scope: props.selectedSession && !props.dashboardMode && !props.taskBoardActive ? draftKey : undefined, messages: props.messages, results: props.submissionResults ?? [],
    // The host rechecks ownership; a stale display status must not strand a manual send.
    canDispatch: queueDispatchReady && !props.stopping && (followUpMode === 'steer' || !currentTurnRunning),
    canDispatchDraft: draft => !currentTurnRunning || !cliDraftChangesActiveTurnSettings(draft, props.selectedSession),
    canSteer: queueDispatchReady && !props.stopping,
    turnRunning: currentTurnRunning || canSteer,
    dispatchReason: queueDispatchReason,
    turnId: canSteer ? steeringTurnId : undefined,
    send: value => followUpMode === 'steer' && canSteer && steeringTurnId
      ? props.onSteer?.({ text: value.text, attachments: value.attachments, expectedTurnId: steeringTurnId })
      : props.onSend({ ...value, sandboxMode: undefined, projectPath: props.selectedSession?.projectPath }),
    steer: value => steeringTurnId && canSteer
      ? props.onSteer?.({ text: value.text, attachments: value.attachments, expectedTurnId: steeringTurnId })
      : props.onSend({ ...value, sandboxMode: undefined, projectPath: props.selectedSession?.projectPath }),
    restore: value => {
      const current = composerDraftsRef.current[draftKey] ?? { text: '', attachments: [] };
      if (!canRestoreCliComposerDraft(current, value)) { reportLocalFeedback({ level: 'warning', message: 'Your newer composer draft was kept. Clear or send it before moving the failed message from the queue.' }); return false; }
      composerDraftsRef.current = { ...composerDraftsRef.current, [draftKey]: restoreFailedCliComposerDraft(current, value) };
      setComposerDrafts(composerDraftsRef.current); return true;
    },
    feedback: (message, level = 'warning') => reportLocalFeedback({ level, message })
  });

  const queuedQuestionAnswers = messageQueue.items.filter(item => item.state !== 'failed').map(queuedMessageView);
  const rawComposerQuestion = !selectedArchived ? currentUserWorkspaceQuestion(props.messages, queuedQuestionAnswers) : undefined;
  const composerQuestion = rawComposerQuestion && props.officeUser ? userSessionActivity(rawComposerQuestion, composerProjects.map(project => project.path)) : rawComposerQuestion;
  const composerQuestionText = composerQuestion ? sessionQuestionText(composerQuestion) : '';
  const submit = (): string | undefined => {
    if (props.officeUser && !model) { reportLocalFeedback({level: "warning", message: "Choose a model before sending your message."}); return; }
    if (props.selectedSession) {
      if (attachmentReading || selectedArchived || !draftReadyKeys.has(draftKey)) return;
      const previous = composerDraftsRef.current[draftKey] ?? { text: '', attachments: EMPTY_CHAT_ATTACHMENTS };
      const value = { ...previous, ...settings, sandboxMode: undefined, text: previous.text, attachments: previous.attachments };
      try { prepareChatInput(value.text, value.attachments); }
      catch (error) { reportLocalFeedback({ level: 'error', message: (error as Error).message }); return; }
      if (!value.text.trim() && !value.attachments.length) return;
      const attachmentPreview = JSON.stringify(chatAttachmentPreviews(value.attachments));
      const duplicatePending = [...submittedDrafts.current.values()].some(submitted =>
        !submitted.failedDraft && sameCliSessionTarget(submitted.session, props.selectedSession)
        && sameCliComposerDraft(submitted, value));
      const duplicateRecent = [...props.messages].reverse().some(message => {
        if (message.role !== 'user' || (message.kind && message.kind !== 'message') || message.text.trim() !== value.text.trim()) return false;
        const timestamp = message.timestamp ? Date.parse(message.timestamp) : NaN;
        return Number.isFinite(timestamp) && Date.now() - timestamp >= 0 && Date.now() - timestamp <= CLI_DUPLICATE_SUBMISSION_WINDOW_MS
          && JSON.stringify(message.textAttachments ?? []) === attachmentPreview
          && (message.images?.length ?? 0) === value.attachments.filter(file => file.kind === 'image').length;
      });
      if (duplicatePending || duplicateRecent) {
        reportLocalFeedback({ level: 'warning', message: 'This message was just sent. Check the conversation before sending it again.' });
        return;
      }
      const id = messageQueue.enqueue(value, followUpMode === 'steer' && currentTurnRunning);
      if (id) {
        markDraftFields(['text', 'attachments']);
        composerDraftsRef.current = { ...composerDraftsRef.current, [draftKey]: acknowledgeCliComposerDraft(previous, value) };
        setComposerDrafts(composerDraftsRef.current);
        scrollToLatest();
      }
      return id;
    }
    if (activeNewRequestRef.current || newChatSubmitPendingRef.current || attachmentReading || props.connected === false || !draftReadyKeys.has(draftKey)) return;
    if (pendingMessages.filter(item => !item.sent).length >= 20) { reportLocalFeedback({ level: 'warning', message: 'Draft kept. Check pending starts in the session list before starting another.' }); return; }
    const existingDraft = composerDraftsRef.current[draftKey] ?? { text: '', attachments: EMPTY_CHAT_ATTACHMENTS };
    const current = existingDraft;
    const text = current.text.trim(), uploads = current.attachments;
    if (!text && !uploads.length) {
      reportLocalFeedback({ level: "warning", message: "Write a message before sending it to Codex." });
      return;
    }
    try { prepareChatInput(text, uploads); }
    catch (error) { reportLocalFeedback({ level: "error", message: error instanceof Error ? error.message : String(error) }); return; }
    const clearedDraft = acknowledgeCliComposerDraft(existingDraft, current);
    const submitted = { ...current, model, reasoningEffort, sandboxMode, autoApprove, projectPath: newChatProject ?? projectPath, key: draftKey, clearedDraft, seenIds: new Set(props.messages.map(message => message.id)), turnId: canSteer ? steeringTurnId : undefined };
    markDraftFields(['text', 'attachments']);
    composerDraftsRef.current = { ...composerDraftsRef.current, [draftKey]: clearedDraft };
    setComposerDrafts(composerDraftsRef.current);
    newChatSubmitPendingRef.current = true;
    setNewChatSubmitPending(true);
    let requestId: string | undefined;
    try {
    requestId = props.onStart({ text, attachments: uploads, model, reasoningEffort, sandboxMode, autoApprove, projectPath: newChatProject ?? projectPath });
    } catch (error) {
      newChatSubmitPendingRef.current = false;
      setNewChatSubmitPending(false);
      setComposerDrafts(previous => ({ ...previous, [draftKey]: restoreFailedCliComposerDraft(previous[draftKey] ?? current, submitted) }));
      reportLocalFeedback({ level: 'error', message: error instanceof Error ? error.message : String(error) }); return;
    }
    if (!requestId) {
      newChatSubmitPendingRef.current = false;
      setNewChatSubmitPending(false);
      setComposerDrafts(previous => ({ ...previous, [draftKey]: restoreFailedCliComposerDraft(previous[draftKey] ?? current, submitted) }));
      reportLocalFeedback({ level: "warning", message: "Draft saved. Reconnect or wait for the current request before sending." }); return;
    }
    newChatSubmitPendingRef.current = false;
    setNewChatSubmitPending(false);
    setPendingMessages(previous => [...previous.filter(item => !item.sent), ...previous.filter(item => item.sent).slice(-30), { requestId, key: draftKey, message: { id: `pending-${requestId}`, kind: "message" as const, role: "user" as const, text, turnId: submitted.turnId, timestamp: new Date().toISOString(), images: uploads.filter(file => file.kind === "image").map(file => ({ src: file.data, alt: file.name })), textAttachments: chatAttachmentPreviews(uploads) } }]);
    submittedDrafts.current.set(requestId, submitted);
    selectNewRequest(requestId);
    const unconfirmed = new Set(pendingMessages.filter(item => !item.sent).map(item => item.requestId));
    for (const [id] of submittedDrafts.current) {
      if (submittedDrafts.current.size <= 128) break;
      if (id !== requestId && !unconfirmed.has(id)) submittedDrafts.current.delete(id);
    }
    return requestId;
  };
  const submitWithFolderAccess = (): void => {
    const targetPath = props.selectedSession?.projectPath ?? newChatProject ?? projectPath;
    const project = props.officeUser && projects.find(value => value.localFolder && canonicalWebPath(value.path) === canonicalWebPath(targetPath ?? ''));
    if (!project || !model || !draft.trim() && !attachments.length || attachmentReading || !draftReadyKeys.has(draftKey)) { submit(); return; }
    if (folderCheckPending.current) return;
    folderCheckPending.current = true; setFolderChecking(true);
    const sourceKey = draftKey;
    let timer: ReturnType<typeof setTimeout>;
    void Promise.race([ensureLocalFolderConnection(project.path), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Folder access could not be confirmed. Your message has not been sent. Reconnect the folder to continue.')), 12_000); })]).then(() => {
      if (currentDraftKey.current === sourceKey) submit();
    }, error => {
      if (currentDraftKey.current === sourceKey) setFolderAccessRequest({project,message:error instanceof Error ? error.message : 'Folder access is required. Your draft has been kept.',key:sourceKey});
    }).finally(() => { clearTimeout(timer); folderCheckPending.current = false; setFolderChecking(false); });
  };
  const resendNewMessage = (requestId: string): void => {
    const saved = submittedDrafts.current.get(requestId);
    if (!saved || !saved.failedDraft || props.connected === false) return;
    try {
      const nextId = props.onStart({ text: saved.text, attachments: saved.attachments, model: saved.model, reasoningEffort: saved.reasoningEffort, sandboxMode: saved.sandboxMode ?? sandboxMode, autoApprove: saved.autoApprove, projectPath: saved.projectPath });
      if (!nextId) { reportLocalFeedback({ level: 'warning', message: 'Resend was not sent. The message is kept here.' }); return; }
      submittedDrafts.current.delete(requestId);
      submittedDrafts.current.set(nextId, { ...saved, failedDraft: undefined });
      selectNewRequest(nextId);
      setPendingMessages(previous => previous.map(item => item.requestId === requestId ? { ...item, requestId: nextId, sent: false, failed: false } : item));
    } catch (error) { reportLocalFeedback({ level: 'error', message: error instanceof Error ? error.message : String(error) }); }
  };
  const editNewMessage = (requestId: string): void => {
    const saved = submittedDrafts.current.get(requestId);
    if (!saved?.failedDraft) return;
    const current = composerDraftsRef.current[saved.key] ?? { text: '', attachments: [] };
    if (!canRestoreCliComposerDraft(current, saved)) { reportLocalFeedback({ level: 'warning', message: 'Your newer draft was kept. Send or clear it before editing this prompt.' }); return; }
    composerDraftsRef.current = { ...composerDraftsRef.current, [saved.key]: restoreFailedCliComposerDraft(current, saved) };
    setComposerDrafts(composerDraftsRef.current);
    submittedDrafts.current.delete(requestId);
    setPendingMessages(items => items.filter(item => item.requestId !== requestId));
    selectNewRequest();
    reportLocalFeedback({ level: 'warning', message: 'Prompt moved to the composer. Check sessions before sending again; creation may already have succeeded.' });
  };
  const visiblePendingMessages = pendingMessages.filter(item => {
    if (!props.selectedSession) return item.requestId === activeNewRequest;
    if (!sameCliSessionTarget(item.session, props.selectedSession)) return false;
    const submitted = submittedDrafts.current.get(item.requestId);
    return !submitted || !props.messages.some(message => isCliSubmissionEcho(message, submitted, submitted.seenIds, submitted.turnId));
  });
  const pendingNewChat = !props.selectedSession && visiblePendingMessages.length > 0;
  const renderPendingMessages = () => visiblePendingMessages.map(item => <div key={item.requestId} class="cli-new-session-message">
    <SessionTranscript messages={[item.message]} onActionFeedback={reportLocalFeedback} logoUri={props.logoUri} />
    <div class="cli-new-session-status" role={item.failed ? 'alert' : 'status'}><span>{item.failed ? 'Unconfirmed' : 'Sent'}</span>{item.failed ? <><small>{item.error ?? 'Session creation was not confirmed. Check sessions before resending; the prompt may have been accepted.'}</small><button type="button" disabled={props.connected === false} onClick={() => resendNewMessage(item.requestId)}>Resend message</button><button type="button" onClick={() => editNewMessage(item.requestId)}>Edit message</button></> : null}</div>
  </div>);
  const pendingFirstMessage = props.selectedSession ? visiblePendingMessages[0]?.message : undefined;
  const transcriptMessages = withAcceptedQueuedMessages(props.messages, messageQueue.items).filter(message =>
    (message.kind !== 'error' || isInlineSessionNotice(message)) && (!pendingFirstMessage || message.id !== `initial-${props.selectedSession?.id}`));
  if (pendingFirstMessage) transcriptMessages.unshift(pendingFirstMessage);
  const addAttachments = async (files: File[]): Promise<void> => {
    if (attachmentReadRef.current) return;
    if (!files.length) return;
    attachmentReadRef.current = true;
    setAttachmentReading(true);
    try {
      const added = await readChatAttachmentFiles(files, attachments.length);
      const currentAttachments = composerDraftsRef.current[draftKey]?.attachments ?? EMPTY_CHAT_ATTACHMENTS;
      const combined = validateChatAttachments([...currentAttachments, ...added.filter((file) => !currentAttachments.some((item) => item.name === file.name && item.data === file.data))]);
      setAttachments(combined);
      if (currentDraftKey.current !== draftKey) reportLocalFeedback({ level: "warning", message: "Attachments saved in the previous chat draft. Return there to use them." });
    } catch (error) { reportLocalFeedback({ level: "error", message: error instanceof Error ? error.message : String(error) }); }
    finally { attachmentReadRef.current = false; setAttachmentReading(false); }
  };
  const draftFromMessage = (text: string, quote: boolean): void => {
    setDraft((current) => quote ? `${current}${current ? "\n\n" : ""}${text.split("\n").map((line) => `> ${line}`).join("\n")}\n\n` : text);
    reportLocalFeedback({ level: "info", message: quote ? "Message quoted in your draft." : "Message added to your draft. Review it and send as a new turn." });
    window.requestAnimationFrame(() => workspaceRef.current?.querySelector<HTMLTextAreaElement>('textarea[name="codex-message"]')?.focus());
  };
  const beginPanelResize = (
    panel: "rail" | "terminal",
    event: JSX.TargetedPointerEvent<HTMLDivElement>
  ): void => {
    event.preventDefault();
    const startX = event.clientX;
    const startValue = panel === "rail" ? layout.railWidth : layout.terminalWidth;
    const onMove = (moveEvent: PointerEvent): void => {
      const delta = moveEvent.clientX - startX;
      setLayout((current) => panel === "rail"
        ? { ...current, railWidth: clamp(startValue + delta, 160) }
        : { ...current, terminalWidth: clamp(startValue - delta, 220) });
    };
    const onUp = (): void => {
      document.body.classList.remove("is-resizing-workspace");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    document.body.classList.add("is-resizing-workspace");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
  };
  const adjustPanelWithKeyboard = (panel: "rail" | "terminal", key: string, large: boolean): void => {
    if (key !== "ArrowLeft" && key !== "ArrowRight") return;
    const direction = key === "ArrowRight" ? 1 : -1;
    const step = large ? 40 : 10;
    setLayout((current) => panel === "rail"
      ? { ...current, railWidth: clamp(current.railWidth + direction * step, 160) }
      : { ...current, terminalWidth: clamp(current.terminalWidth - direction * step, 220) });
  };
  const beginComposerResize = (event: JSX.TargetedPointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = layout.composerHeight;
    const onMove = (moveEvent: PointerEvent): void => {
      setLayout((current) => ({ ...current, composerHeight: clamp(startHeight - (moveEvent.clientY - startY), 120) }));
    };
    const onUp = (): void => {
      document.body.classList.remove("is-resizing-workspace");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    document.body.classList.add("is-resizing-workspace");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
  };
  const adjustComposerWithKeyboard = (key: string, large: boolean): void => {
    if (key !== "ArrowUp" && key !== "ArrowDown") return;
    const step = large ? 40 : 10;
    setLayout((current) => ({
      ...current,
      composerHeight: clamp(current.composerHeight + (key === "ArrowUp" ? step : -step), 120)
    }));
  };

  useEffect(() => {
    if (props.dashboardMode) {
      setRailCollapsed(window.matchMedia("(max-width: 760px)").matches);
      setContextCollapsed(true);
      return;
    }
    if (window.matchMedia("(max-width: 760px)").matches && props.selectedSession) setRailCollapsed(true);
    if (newChatProject !== undefined) {
      setContextCollapsed(true);
      return;
    }
    if (props.selectedSession && window.innerWidth >= 1180) setContextCollapsed(false);
  }, [newChatProject, props.dashboardMode, props.selectedSession?.id]);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--cli-shell-rail-width", railCollapsed ? "0px" : `${layout.railWidth}px`);
    root.style.setProperty("--cli-shell-terminal-width", toolsCollapsed ? "0px" : `${layout.terminalWidth}px`);
    root.style.setProperty("--cli-shell-divider-width", "5px");
    return () => {
      root.style.removeProperty("--cli-shell-rail-width");
      root.style.removeProperty("--cli-shell-terminal-width");
      root.style.removeProperty("--cli-shell-divider-width");
    };
  }, [toolsCollapsed, layout.railWidth, layout.terminalWidth, railCollapsed]);

  const { supported: chromeSidebarToolbar, tabTools: chromeTabTools } = useChromeSidebarToolbar(Boolean(props.browser && !props.dashboardMode && !props.nativeWorkspace));
  const openAccountCenter = () => openContextTab('accounts');
  const chromeSidebarSettings = chromeSidebarToolbar ? <IconButton label="Sidebar settings" className="cli-chrome-sidebar-settings" onClick={openChromeSidebarSettings}><MoreIcon /></IconButton> : null;
  const sidebarToggle = <button ref={sidebarToggleRef} type="button" class="cli-rail-toggle" aria-expanded={!railCollapsed} aria-controls="cli-session-sidebar" aria-label={railCollapsed ? "Show sessions sidebar" : "Hide sessions sidebar"} title={railCollapsed ? "Show sessions sidebar" : "Hide sessions sidebar"} onClick={() => setRailCollapsed((collapsed) => !collapsed)}><SidebarIcon /></button>;
  return (
    <PrivateWorkspaceContext.Provider value={props.officeUser ? composerProjects.map(project=>project.path) : undefined}><fieldset aria-label={props.officeUser ? "Your workspace" : "Codex workspace"}
      ref={workspaceRef}
      class={`cli-workspace ${props.dashboardMode ? "is-dashboard-mode" : ""} ${railCollapsed ? "is-rail-collapsed" : ""} ${toolsCollapsed ? "is-terminal-collapsed" : ""}`}
      style={`--cli-rail-width:${layout.railWidth}px;--cli-terminal-width:${layout.terminalWidth}px;--cli-composer-height:${layout.composerHeight}px`}
    >
      {railCollapsed && sidebarToggleTarget ? createPortal(sidebarToggle, sidebarToggleTarget) : null}
      {mobileLayout && !toolsCollapsed && railCollapsed ? <button type="button" class="cli-tools-backdrop" aria-label="Close workspace tools" tabIndex={-1} onClick={() => setContextCollapsed(true)} /> : null}
      {mobileLayout && !railCollapsed ? <button type="button" class="cli-sidebar-backdrop" aria-label="Close sessions sidebar" tabIndex={-1} onClick={() => setRailCollapsed(true)} /> : null}
      <div class={`cli-workspace-grid ${props.selectedSession ? "has-context" : ""}`}>
        <aside ref={sidebarRef} id="cli-session-sidebar" class={`cli-session-rail ${props.selectedSession ? "has-selection" : ""}`} role={mobileLayout ? "dialog" : undefined} aria-modal={mobileLayout && !railCollapsed || undefined} aria-hidden={railCollapsed || undefined} inert={railCollapsed || undefined} aria-label={props.officeUser ? "Your conversations" : "Codex sessions"}>
          <div class="cli-rail-header">{!railCollapsed ? sidebarToggle : null}
            {props.officeFeatures ? null : <button type="button" class="cli-rail-brand" aria-label="Dashboard home" title="Dashboard home" onClick={() => { selectNewRequest(); if (mobileLayout) setRailCollapsed(true); props.onDashboard(); }}>{props.logoUri ? <img src={props.logoUri} alt="" aria-hidden="true" /> : <span class="cli-brand-mark"><CodexSessionIcon /></span>}<strong>Codex</strong></button>}
            {props.browser && !props.officeUser && (props.peers?.length ?? 0) > 1 ? <label class="cli-rail-system" title="Switch system"><select aria-label="System" value={props.selectedPeerId ?? localPeerId ?? 'local'} onChange={event => props.onPeerChange?.(event.currentTarget.value)}>{props.peers!.map(peer => <option key={peer.id} value={peer.id}>{getSensitiveDisplayValue(peer.name, props.privacyMode, 'name')}{peer.connected ? '' : ' · Offline'}</option>)}</select><span class="cli-system-count" aria-label={`${props.peers!.length} systems`}>{props.peers!.length}</span></label> : null}
            {props.officeUser ? <div class="user-rail-actions"><button type="button" class="cli-icon-button" aria-label="New chat" title="New chat" onClick={() => startNewChat()}><PlusIcon /></button><button type="button" class="cli-icon-button" aria-pressed={layout.sessionView === "compact"} aria-label={layout.sessionView === "projects" ? "Show compact session list" : "Show projects and sessions"} title="Conversation view" onClick={() => setLayout(current => ({...current, sessionView: current.sessionView === "projects" ? "compact" : "projects"}))}>{layout.sessionView === "projects" ? <SessionListIcon /> : <EmptyFolderIcon />}</button></div> : null}
            {!props.officeUser?<IconButton label="Settings" className="cli-settings-shortcut" onClick={() => { if (mobileLayout) setRailCollapsed(true); props.onSettings(); }}><Icon><path d="m9 3-.5 2-1.7 1L5 5.5 3 9l1.5 1.5v2L3 14l2 3.5 1.8-.5 1.7 1L9 20h4l.5-2 1.7-1 1.8.5 2-3.5-1.5-1.5v-2L19 9l-2-3.5-1.8.5-1.7-1L13 3Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" /><circle cx="11" cy="11.5" r="3" fill="none" stroke="currentColor" stroke-width="1.6" /></Icon></IconButton>:null}
          </div>
            {!props.officeUser ? <nav class="cli-primary-nav" aria-label="Workspace navigation">
              <div class="cli-sidebar-toolbar">
                {!props.officeFeatures ? <button type="button" class="cli-dashboard-nav" aria-current={props.dashboardMode && !props.taskBoardActive && !props.apiActive ? 'page' : undefined} title="Dashboard" aria-label="Dashboard" onClick={() => { selectNewRequest(); if (mobileLayout) setRailCollapsed(true); props.onDashboard(); }}><DashboardIcon /><span>Dashboard</span></button> : null}
                {!props.officeUser ?                 <button type="button" class="cli-dashboard-nav cli-task-nav" aria-current={props.taskBoardActive ? 'page' : undefined} onClick={() => { selectNewRequest(); props.onTasks?.(); }} title="Project task board"><TaskActivityIcon /><span>Kanban</span></button> : null}{props.apiEnabled ? <button type="button" class="cli-icon-button cli-api-shortcut" aria-current={props.apiActive ? "page" : undefined} aria-label="API access" title="API access" onClick={() => { if (mobileLayout) setRailCollapsed(true); props.onApi?.(); }}><ApiIcon /></button> : null}
                <div class="cli-sidebar-actions" role="group" aria-label="Session list controls"><button type="button" class="cli-icon-button cli-new-chat-icon" aria-label="New chat" title="New chat" onClick={() => startNewChat()}><PlusIcon /></button><button type="button" class="cli-icon-button cli-session-view-toggle" aria-pressed={layout.sessionView === "compact"} aria-label={layout.sessionView === "projects" ? "Show compact session list" : "Show projects and sessions"} title={layout.sessionView === "projects" ? "Show compact session list" : "Show projects and sessions"} onClick={() => setLayout((current) => ({ ...current, sessionView: current.sessionView === "projects" ? "compact" : "projects" }))}>{layout.sessionView === "projects" ? <SessionListIcon /> : <EmptyFolderIcon />}</button></div>
              </div>
            </nav> : null}

          <div class="cli-session-filters">
            <div class="cli-session-search-line">
              <div class="cli-session-search-wrap"><SearchIcon /><input class="cli-session-search" name="session-search" type="search" autoComplete="off" value={search} placeholder="Search sessions…" aria-label="Search sessions" onInput={(event) => setSearch(event.currentTarget.value)} /></div>
              {props.officeUser ? null : <SessionFilterMenu section={section} counts={{ all: allSessions.length, active: activeSessions.length, system: systemSessions.length, archived: archivedSessions.length }} onChange={setSection} />}
            </div>
          </div>

          <div class="cli-session-list-region">
          {layout.sessionView === "compact" || Boolean(search.trim()) ? <div class="cli-compact-session-list" role="list" aria-label="Sessions">{renderStartingSession()}{visibleSessions.slice(0,sessionLimits['compact'] ?? 50).map(session => renderSession(session))}<ScrollMore remaining={visibleSessions.length-(sessionLimits['compact'] ?? 50)} onMore={() => growSessions('compact')} /></div> : <div class="cli-project-list cli-pc-project-list is-dense-tree" aria-label="Projects and sessions">
            {renderStartingSession()}
            {pcGroups.map((pc) => {
              const pcProjects = projects.filter(isNamedProject);
              const assigned = new Set<string>();
              const projectGroups = pcProjects.map((project) => {
                const sessions = pc.sessions.filter((session) => {
                  const projectPath = session.projectPath;
                  const matches = Boolean(projectPath && project.path && canonicalWebPath(projectPath) === canonicalWebPath(project.path));
                  if (matches) assigned.add(session.id);
                  return matches;
                });
                return { project, sessions };
               }).filter(group => group.sessions.length > 0);
              const unassigned = pc.sessions.filter((session) => !assigned.has(session.id));
               if (unassigned.length > 0) projectGroups.push({ project: { id: `${pc.id}:recents`, label: "My Workspace", path: "" }, sessions: unassigned });
               return <section class="cli-pc-group" key={pc.id}>
                <div class="cli-pc-group-children">
                  {projectGroups.map(({ project, sessions }) => {
                    const groupId = `project:${pc.id}:${project.id}`;
                    const projectCollapsed = collapsedGroups[groupId] ?? true;
                    const runningSessions = sessions.filter((session) => isCodexSessionRunningForDisplay(session)).length;
                    return <section class="cli-project-group" key={groupId}>
                       <div class={`cli-project-row ${canonicalWebPath(selectedProjectPath ?? '') === canonicalWebPath(project.path) ? "is-selected" : ""} ${dropProject === groupId ? 'is-drop-target' : ''}`} onDragOver={event => { if (!draggedSession || !project.path || props.connected === false || (draggedSession.deviceId ?? localPeerId ?? 'local') !== pc.id || canonicalWebPath(draggedSession.projectPath ?? '') === canonicalWebPath(project.path)) return; event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'; setDropProject(groupId); }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropProject(undefined); }} onDrop={event => { event.preventDefault(); setDropProject(undefined); const source = draggedSession; setDraggedSession(undefined); if (!source || !project.path || props.connected === false || (source.deviceId ?? localPeerId ?? 'local') !== pc.id || canonicalWebPath(source.projectPath ?? '') === canonicalWebPath(project.path)) return; props.onMoveSession?.(source, project.path); setCollapsedGroups(current => ({ ...current, [groupId]: false })); }}>
                         <button type="button" class="cli-project-select" aria-label={`${projectCollapsed ? "Expand" : "Collapse"} ${project.label}`} title={props.officeUser ? project.label : project.path || undefined} aria-expanded={!projectCollapsed} onClick={() => toggleGroup(groupId, true)}>
                           <EmptyFolderIcon /><span><strong>{project.label}</strong></span><small class={`cli-project-count ${runningSessions ? "cli-project-running" : ""}`} aria-label={`${runningSessions} running / ${sessions.length} total sessions`} title={`${runningSessions} running / ${sessions.length} total sessions`}>{runningSessions ? <><span class="cli-session-spinner" aria-hidden="true" />{runningSessions} / {sessions.length}</> : sessions.length}</small>
                         </button>{project.path ? <button type="button" class="cli-project-edit" aria-label={`Edit ${project.label}`} title={`Edit ${project.label}`} onClick={(event) => { event.stopPropagation(); setProjectEditTarget({ project, deviceId: selectedSystem && selectedSystem !== localPeerId ? selectedSystem : undefined }); }}><PencilIcon /></button> : null}
                       </div>
                      {!projectCollapsed ? <div class="cli-project-sessions" role="list">{sessions.length === 0 ? <div class="cli-project-empty" role="status"><span>No sessions yet</span><button type="button" onClick={() => startNewChat(project.path)}>New chat</button></div> : null}{sessions.slice(0,sessionLimits[groupId] ?? 50).map(session => renderSession(session, true))}<ScrollMore remaining={sessions.length-(sessionLimits[groupId] ?? 50)} onMore={() => growSessions(groupId)} /></div> : null}
                    </section>;
                  })}
                </div>
              </section>;
            })}
          </div>}
          {props.loading && props.sessions.length === 0 ? <SessionRailSkeleton /> : null}
          {!props.loading && !props.error && visibleSessions.length === 0 ? <EmptySessions simple={!!props.officeUser} search={Boolean(search)} section={section} /> : null}
          {deleteTarget && deleteTarget.archived ? <DeleteConfirmation compact title={deleteTarget.title} onCancel={() => { setDeleteTarget(undefined); reportLocalFeedback({ level: "info", message: "Session deletion cancelled." }); }} onDelete={() => { const target = deleteTarget; setDeleteTarget(undefined); props.onDelete(target); }} /> : null}
          {projectEditTarget ? <EditProjectModal simple={!!props.officeUser} project={projectEditTarget.project} deviceId={projectEditTarget.deviceId} disabled={props.connected === false || props.mutating} onClose={() => setProjectEditTarget(undefined)} onChanged={() => { setProjectEditTarget(undefined); props.onProjectChanged?.(); }} onFeedback={props.onActionFeedback} /> : null}
          {folderAccessRequest?.key === draftKey ? <EditProjectModal simple reconnectOnly project={folderAccessRequest.project} initialNotice={folderAccessRequest.message} disabled={props.connected === false} onClose={() => setFolderAccessRequest(undefined)} onChanged={() => {}} onFeedback={() => {}} onReconnected={() => { setFolderAccessRequest(undefined); if (currentDraftKey.current === folderAccessRequest.key) submit(); }} /> : null}
          <ModalShell open={Boolean(moveTarget)} title="Move session" closeLabel="Cancel session move" className="dashboard-modal-compact" onClose={() => { setMoveTarget(undefined); props.onActionFeedback({ level: 'info', message: 'Session move cancelled.' }); }}>
            <div class="workspace-dialog-fields"><p>Future work in this conversation will use the destination project folder.</p><div>Destination project<ProjectPicker label="Destination project" value={moveDestination} projects={composerProjects.filter(project => canonicalWebPath(project.path) !== canonicalWebPath(moveTarget?.projectPath ?? ''))} scope={moveTarget?.deviceId} disabled={props.connected === false} onChange={setMoveDestination} /></div><footer class="workspace-dialog-footer"><button type="button" disabled={!moveDestination || props.connected === false} onClick={() => { if (moveTarget) props.onMoveSession?.(moveTarget, moveDestination); setMoveTarget(undefined); }}>Move session</button></footer></div>
          </ModalShell>
          </div>
          {props.officeUser ? <UserWorkspaceFooter user={props.officeUser} onSettings={()=>{if(mobileLayout)setRailCollapsed(true);props.onSettings();}} /> : <SessionAccountFooter hostConnected={props.hostConnected} connected={props.connected} artifactRequest={artifactRequest}

            account={props.account}
            privacyMode={props.privacyMode}
            showLogout={props.showLogout}
            peers={props.peers}
            selectedPeerId={props.selectedPeerId}
            onDashboard={() => { if (mobileLayout) setRailCollapsed(true); props.onDashboard(); }}
            onSettings={() => { if (mobileLayout) setRailCollapsed(true); props.onSettings(); }}
            onDonate={props.onDonate}
            onTogglePrivacy={props.onTogglePrivacy}
          />}
        </aside>
        <PanelResizeHandle
          label="Resize sessions sidebar"
          value={layout.railWidth}
          minimum={160}
          onPointerDown={(event) => beginPanelResize("rail", event)}
          onKeyDown={(event) => adjustPanelWithKeyboard("rail", event.key, event.shiftKey)}
          onReset={() => setLayout((current) => ({ ...current, railWidth: DEFAULT_WORKSPACE_LAYOUT.railWidth }))}
        />

        <main
          class={`cli-conversation ${props.selectedSession || pendingNewChat ? "has-session" : "has-new-chat"}`}
          aria-hidden={props.dashboardMode || undefined}
          inert={props.dashboardMode || (mobileLayout && !railCollapsed) || undefined}
        >
          {(!props.selectedSession && !pendingNewChat) ? <header class="cli-content-toolbar"><span id="session-sidebar-toggle-slot" class="content-sidebar-slot" />{chromeTabTools ? <IconButton label="Chrome tab" onClick={openChromeTabTools}><SidebarIcon /></IconButton> : null}{chromeSidebarSettings}</header> : null}
          {props.connectionStatus ? <div class="workspace-connection-status">{props.connectionStatus}</div> : null}
          {props.selectedSession || pendingNewChat ? (
            <>
              {props.selectedSession ? <ConversationHeader key={`${props.selectedSession.deviceId ?? 'local'}:${props.selectedSession.id}`} projectLabel={props.officeUser ? userProjectLabel(props.selectedSession?.projectPath,composerProjects) : undefined} privateWorkspace={!!props.officeUser} emailEnabled={props.emailEnabled}
                workWindow={props.browser && window.self === window.top ? <span class="cli-work-window-slot" ref={setWorkWindowButtonTarget} /> : null}
                session={props.selectedSession}
                capacityRetry={Boolean(props.selectedSession?.responseRetry?.capacity || currentTurnRunning && props.liveState?.messages.some(message => isCapacityMessage(message)))}
                archived={selectedArchived}
                busy={props.mutating}
                sending={props.sending}
                onBack={returnToSessionList}
                onRename={props.onRename}
                onFork={props.onFork}
                onOpenInCodex={props.nativeWorkspace || props.standalone || props.selectedSession?.provider === 'claude' || props.selectedSession?.provider === 'antigravity' ? undefined : () => props.onOpenInCodex(props.selectedSession!)}
                onCopyLink={props.onCopyLink}
                onOpenInBrowser={props.onOpenInBrowser}
                onShare={() => setShareOpen(true)}
                onArchive={() => props.onArchive(props.selectedSession!)}
                onRestore={() => props.onUnarchive(props.selectedSession!)}
                onDelete={() => setDeleteTarget(props.selectedSession)}
                onRenameCancelled={() => reportLocalFeedback({ level: "info", message: "Rename cancelled." })}
                onSidebarSettings={chromeSidebarToolbar ? openChromeSidebarSettings : undefined}
                onChromeTabTools={chromeTabTools && !selectedArchived ? openChromeTabTools : undefined}
                toolsAvailable={props.browser && (!props.officeUser || hasUserProjectContext && contextTabs.length>0)}
                terminalCollapsed={toolsCollapsed}
                onToggleTerminal={() => { setContextCollapsed(current => !current); setContextAddOpen(false); }}
              /> : <header class="cli-conversation-header"><span id="session-sidebar-toggle-slot" class="content-sidebar-slot" /><strong>{visiblePendingMessages[0]?.message.text.slice(0, 80) || 'New session'}</strong>{chromeSidebarSettings}</header>}
              {deleteTarget && !deleteTarget.archived ? <DeleteConfirmation title={deleteTarget.title} onCancel={() => { setDeleteTarget(undefined); reportLocalFeedback({ level: "info", message: "Session deletion cancelled." }); }} onDelete={() => { const target = deleteTarget; setDeleteTarget(undefined); props.onDelete(target); }} /> : null}
              <div class="cli-message-region"><section ref={messageViewportRef} class="cli-message-viewport" aria-live="polite" aria-busy={props.messagesLoading} onScroll={updateMessageScrollState}
                onWheel={event => { if (event.deltaY < 0) loadHistoryNearTop(); }}
                onTouchStart={event => { historyTouchStart.current = event.touches[0]?.clientY; }}
                onTouchMove={event => {
                  if (historyTouchStart.current !== undefined && (event.touches[0]?.clientY ?? 0) - historyTouchStart.current > 12) loadHistoryNearTop();
                }}>
                {props.selectedSession?.quotaRecovery?.status === 'held'
                  ? sessionNotice('Standalone quota recovery is on hold. Your work is saved. Review this conversation before retrying.')
                  : props.selectedSession?.quotaRecovery?.status === 'waiting' || props.selectedSession?.quotaRecovery?.status === 'switching' || props.selectedSession?.quotaRecovery?.status === 'starting'
                    ? sessionNotice('Standalone is checking quota or starting the continuation.') : null}
                {props.messagesLoading && props.messages.length === 0 ? <MessageSkeleton /> : null}
                {unavailableCli && props.messagesError ? <InlineError text={props.messagesError} retry={props.onRefreshMessages} /> : null}
                {props.olderMessagesLoading && props.infiniteSessionScroll ? <div class="cli-history-loading" role="status">Loading older messages…</div> : null}
                {!selectedArchived && (props.historyWarnings?.length || props.onLoadOlderMessages) ? <div class="cli-history-tools">
                  {props.onLoadOlderMessages ? <div class="cli-history-pagination">
                    <button type="button" class="cli-history-button" aria-busy={props.olderMessagesLoading || undefined}
                      disabled={props.connected === false || props.olderMessagesLoading}
                      onClick={() => loadOlderHistory()}>
                      {props.olderMessagesLoading ? <span class="cli-live-spinner" aria-hidden="true" /> : <ChevronIcon />}
                      <span>{props.olderMessagesLoading ? "Loading older messages…" : "Load older messages"}</span>
                    </button>
                  </div> : props.olderMessagesLoading ? <p role="status">Loading older messages…</p> : null}
                  {props.historyWarnings?.map(warning => <p key={warning} role="status">{warning}</p>)}
                </div> : null}
                {!pendingNewChat && !transcriptRunning && !props.messagesLoading && !props.messagesError && props.messages.length === 0 && transcriptMessages.length === 0 ? <ConversationEmpty archived={selectedArchived} logoUri={props.logoUri} /> : null}
                <div ref={messagesContentRef} class="cli-session-messages" onPointerDownCapture={(event) => { if ((event.target as Element).closest("summary,button,img")) followLatestRef.current = false; }} onClick={(event) => { if ((event.target as Element).closest("summary,button,img")) followLatestRef.current = false; }}>
                  <SessionLinkContext.Provider value={sessionLinkActions}><SessionTranscript hiddenQuestionId={composerQuestion?.id} hiddenPlanId={composerPlan?.message.id} quotaRecoveryMessageId={quotaError?.id} agentSessions={relatedAgents} onOpenAgent={id => {
                    if (!id) { openContextTab('agents'); return; }
                    if (id === props.selectedSession?.id) { setContextCollapsed(true); return; }
                    const agent = relatedAgents.find(session => session.id === id);
                    if (!agent) { props.onActionFeedback({ level: 'warning', message: 'This agent is not in the saved session list. Refresh sessions and try again.' }); return; }
                    openContextTab('agents', id);
                  }} messages={transcriptMessages} openQuestionId={props.openQuestionId} onQuestionOpened={props.onQuestionOpened} onQuestionReply={!selectedArchived ? text => messageQueue.enqueue({ text, attachments: [] }) : undefined} questionDisabled={!messageQueue.ready} questionScope={draftKey} queuedAnswers={messageQueue.items.filter(item => item.state !== 'failed').map(queuedMessageView)} running={transcriptRunning} logoUri={props.officeUser?undefined:props.logoUri} onActionFeedback={reportLocalFeedback} onRetryPrompt={!props.sending && !currentTurnRunning && !props.selectedSession?.archived ? retryMessage : undefined} onDraftMessage={!props.sending && !currentTurnRunning && !props.selectedSession?.archived ? draftFromMessage : undefined} onOpenFile={openDeliverable} onOpenReviews={filePath => openContextTab('reviews', filePath)} /></SessionLinkContext.Provider>
                  {pendingNewChat ? renderPendingMessages() : null}
                  {showWorking ? <WorkingMessage startedAt={props.selectedSession?.runningSince} retry={responseRetry}
                    lastActivityAt={Math.max(Date.parse(props.selectedSession?.updatedAt ?? "") || 0,
                      isCliLiveStateCurrent(props.selectedSession, props.liveState) ? props.liveState?.updatedAt ?? 0 : 0)} /> : null}
                  {quotaWaiting && !connectionInterrupted && props.connected !== false ? sessionNotice(quotaWaiting, quotaError ? sessionErrorDiagnostics(quotaError) : undefined) : null}
                  <div />
                </div>
              </section>
              {showLatestButton ? <button type="button" class={"cli-scroll-latest" + (currentTurnRunning ? " is-running" : "")} aria-label="Scroll to latest message" title="Scroll to latest message" onClick={scrollToLatest}>{currentTurnRunning ? <span class="cli-scroll-dots" aria-hidden="true"><i /><i /><i /></span> : <ChevronIcon />}</button> : null}</div>
              {props.requestPanel}
              {props.officeUser ? <TurnUsageStrip privacyMode={props.privacyMode} status={officeOffline ? quotaOfflineMessage(props.officeUser.availability!) : props.selectedSession?.queueRetryAt ? officeCapacityMessage(props.selectedSession.queueRetryAt)+(props.selectedSession.queuePosition?` Queue position ${props.selectedSession.queuePosition}.`:'') : props.selectedSession?.queueError || (currentTurnRunning ? "Working on your request…" : undefined)} changedFiles={officeFeatures?.has('files') ? turnChanges?.files : undefined} additions={turnChanges?.additions} deletions={turnChanges?.deletions} onOpenChanges={() => { if (hasUserProjectContext) openContextTab('files'); else setUserView('library'); }} /> : <TurnUsageStrip nativeSession={props.selectedSession?.provider === 'claude' && !props.account ? props.selectedSession : undefined} nativeLive={props.liveState} account={props.account} quotaWarningSettings={props.quotaWarningSettings} privacyMode={props.privacyMode} saved={props.connected === false} changedFiles={turnChanges?.files} additions={turnChanges?.additions} deletions={turnChanges?.deletions} onOpenChanges={() => openContextTab('reviews')} onOpenAccountCenter={openAccountCenter} />}

              {goal ? <details class={"cli-goal-strip is-" + goal.status}>
                <summary>
                  <span class="cli-goal-mark" aria-hidden="true" title="Goal status"><GoalIcon /></span>
                  <span title={goal.objective}>{codexGoalActivityLabel(goal.status, goalTurnRunning, props.connected === false ? undefined : props.selectedSession)} <strong>{goal.objective}</strong></span>
                  <small title="Elapsed goal time">{goal.elapsedMs !== undefined ? formatUsageDuration(goal.elapsedMs).toUpperCase() : ""}</small>
                  {canManageGoal && (["paused", "blocked", "usage_limited"].includes(goal.status) ||
                    goal.status === "active" && props.selectedSession?.status === "idle" && !currentTurnRunning) ?
                    <button type="button" class="cli-icon-button cli-goal-control" disabled={goalControlDisabled}
                      aria-busy={props.goalUpdating} aria-label="Resume goal" title="Resume this goal in Codex"
                      onClick={event => { event.preventDefault(); event.stopPropagation(); props.onGoalStatus?.("active"); }}>
                      <Icon><path d="m8 5 11 7-11 7Z" fill="currentColor" /></Icon>
                    </button> : null}
                  {canManageGoal && goal.status === "active" ?
                    <button type="button" class="cli-icon-button cli-goal-control" disabled={goalControlDisabled}
                      aria-busy={props.goalUpdating} aria-label="Pause goal" title="Pause automatic goal continuation"
                      onClick={event => { event.preventDefault(); event.stopPropagation(); props.onGoalStatus?.("paused"); }}>
                      <Icon><path d="M8 5v14M16 5v14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" /></Icon>
                    </button> : null}
                  {canManageGoal ? <button type="button" class="cli-icon-button cli-goal-control" aria-label="Delete goal"
                    title={currentTurnRunning ? 'Stop the session before deleting its goal' : 'Delete goal'}
                    disabled={goalControlDisabled || props.selectedSession?.status !== 'idle' || currentTurnRunning}
                    onClick={event => { event.preventDefault(); event.stopPropagation(); setGoalDeleteTarget(props.selectedSession?.id); }}>
                    <TrashIcon />
                  </button> : null}
                  <ChevronIcon />
                </summary>
                <div><p>{goal.objective}</p><small>{goal.detail || "Goal status and elapsed time update with the conversation."}</small></div>
              </details> : null}
              <ModalShell open={!!goalDeleteTarget && goalDeleteTarget === props.selectedSession?.id} title="Delete goal?" closeLabel="Cancel goal deletion" className="dashboard-modal-compact" onClose={() => { setGoalDeleteTarget(undefined); reportLocalFeedback({ level: 'info', message: 'Goal deletion cancelled.' }); }}>
                <p>Delete this goal from Codex? The conversation and its messages will be kept.</p>
                <div class="dialog-actions"><button type="button" onClick={() => { setGoalDeleteTarget(undefined); reportLocalFeedback({ level: 'info', message: 'Goal deletion cancelled.' }); }}>Cancel</button><button type="button" disabled={props.goalUpdating || props.connected === false || currentTurnRunning || props.selectedSession?.status !== 'idle'} onClick={() => { setGoalDeleteTarget(undefined); props.onGoalStatus?.('clear'); }}>Delete goal</button></div>
              </ModalShell>
               {!props.officeUser && props.selectedSession?.queueEnabled ? <div class="cli-queue-strip" role="status"><span class="cli-queue-mark" aria-hidden="true" title="Queued session"><QueueIcon /></span><span title="This session waits until active work finishes"><strong>Queued</strong><small>Priority {props.selectedSession.queuePriority ?? 3}</small></span><button type="button" class="cli-icon-button" disabled={props.mutating || props.connected === false} aria-label="Remove session from queue" title="Remove from queue" onClick={() => props.onQueue(props.selectedSession!, false)}><CloseIcon /></button></div> : null}
              {selectedArchived ? (
                <div class="cli-archived-lock"><ArchiveIcon /><span><strong>This session is archived.</strong> Restore it to open or continue the conversation.</span><button type="button" class="cli-primary-button" disabled={props.mutating} onClick={() => props.onUnarchive(props.selectedSession!)}>Restore session</button></div>
              ) : !props.selectedSession ? (
                <div class="cli-composer-unavailable cli-composer-status-line" role="status">
                  {props.connected !== false && !visiblePendingMessages.some(item => item.failed) ? <span class="cli-live-spinner" aria-hidden="true" /> : null}
                  <span class="cli-composer-status-text">{props.connected === false ? 'Connection interrupted. Your prompt is kept; check sessions after reconnecting.' : visiblePendingMessages.some(item => item.failed) ? 'Session creation unconfirmed. Review the sent prompt before retrying.' : 'Starting your Codex session…'}</span>
                </div>
               ) : mcpLockNotice ? (
                 <div class="cli-composer-unavailable cli-composer-status-line cli-external-session-notice">
                   <span class="cli-composer-status-text" role="status" title={mcpLockNotice.title}>{mcpLockNotice.text}</span>
                   <span class="cli-external-session-actions">
                     <button type="button" class="cli-text-link" disabled={!props.onReleaseMcp || props.connected === false || props.mutating || props.stopping || currentTurnRunning || props.selectedSession.status !== 'idle' || props.selectedSession.locked || props.selectedSession.writerLocked} onClick={() => props.selectedSession && props.onReleaseMcp?.(props.selectedSession)}>Release</button>
                     <button type="button" class="cli-text-link cli-text-link-danger" disabled={props.connected === false || props.mutating || props.stopping || !currentTurnRunning || !props.selectedSession.canStop && !ownedLiveTurn} onClick={() => props.selectedSession && props.onStop(props.selectedSession)}>Stop</button>
                   </span>
                 </div>
               ) : <>
                 <QueuedMessages queue={messageQueue} onRefresh={props.onRefreshMessages} />
                 {composerQuestion ? <section class="cli-composer-question" aria-label="Current question" aria-live="polite">{composerQuestionText ? <p class="cli-question-context">{composerQuestionText}</p> : null}<SessionQuestionPrompt assistantName={props.officeUser ? "Assistant" : props.selectedSession?.provider === "claude" ? "Claude" : props.selectedSession?.provider === "antigravity" ? "Antigravity" : "Codex"} key={`${draftKey}:${composerQuestion.id}`} message={composerQuestion} openRequested={props.openQuestionId === composerQuestion.id} onOpened={props.onQuestionOpened} onReply={text => messageQueue.enqueue({text, attachments: []})} disabled={!messageQueue.ready} scope={draftKey} answered={answeredSessionQuestionIds([...props.messages, ...queuedQuestionAnswers])} autoOpen={!!activeSessionQuestion(props.messages)} /></section> : null}
                 {composerPlan ? <section class="cli-composer-plan" aria-label="Current task plan"><SessionPlanChecklist compact={!!props.officeUser} key={`${props.selectedSession.id}:${composerPlan.message.id}:${composerQuestion?.id ?? ''}`} plan={composerPlan.plan} status={composerPlan.message.status} /></section> : null}
                 <Composer dictationScope={draftKey} presentation={presentation} automaticModels={automaticModels} autoLocked={automaticModels&&props.composerConfig?.profilePicker===false} automaticProfile={props.selectedSession?.modelProfile} automaticThinking={props.selectedSession?.reasoningEffort} simple={!!props.officeUser}
                  onFeedback={props.onActionFeedback}
                  attachments={attachments} attachmentReading={attachmentReading} onAttach={(files) => void addAttachments(files)} onRemoveAttachment={(id) => setAttachments((current) => current.filter((file) => file.id !== id))}
                  deviceId={props.selectedSession.deviceId}
                  draft={draft}
                  model={model}
                  reasoningEffort={reasoningEffort}
                  sandboxMode={access.mode}
                  permissionProfile={access.profile}
                  autoApprove={access.autoApprove} onAutoApprove={enabled => access.change(undefined, enabled)}
                  followUpMode={followUpMode} onFollowUpMode={mode => updateDraftSettings({ followUpMode: mode })}
                  sessionSettings={!props.officeUser && props.selectedSession?.provider !== 'claude' ? <ComposerSessionSettings session={props.selectedSession} autoResume={props.autoResumeEnabled ? props.selectedSession.autoResumeEnabled !== false : props.selectedSession.autoResumeEnabled === true} disabled={props.connected === false || (props.isSessionPending?.(props.selectedSession) ?? props.mutating)} running={currentTurnRunning} onAutoResume={props.onAutoResume} onQueue={props.onQueue} /> : undefined}
                  accessDisabled={props.connected === false || access.pending || props.selectedSession.status === "unknown"}
                  accessStatus={access.pending ? access.status : undefined}
                  projectPath={props.selectedSession.projectPath ?? projectPath}
                  projectLocked
                  projects={composerProjects}
                  models={props.composerConfig?.models ?? []}
                  reasoningOptions={reasoningOptions}
                  sending={currentTurnRunning}
                  onResume={resume.available ? resume.resume : undefined}
                  resuming={resume.pending}
                  feedback={(messageQueue.error ? { level: "warning", message: messageQueue.error } : undefined) ?? (draftStorageError?.key === draftKey ? draftStorageError.notice : undefined)}
                  onRetryFeedback={messageQueue.error ? messageQueue.retryLoad : undefined}
                  retryFeedbackDisabled={props.messagesLoading}
                  resumeDisabled={props.connected === false || props.mutating || access.pending || !messageQueue.ready || messageQueue.items.length > 0}
                  tokenUsage={props.liveState?.tokenUsage ?? props.selectedSession?.tokenUsage}
                  canSteer={canSteer}
                  submitDisabled={folderChecking || !messageQueue.ready || !draftReadyKeys.has(draftKey)}
                  stopDisabled={props.connected === false}
                  unavailableReason={props.connected === false ? "Reconnecting…" : props.selectedSession.writerLocked || composerBlockedByOwner && props.selectedSession.locked && props.selectedSession.runningBy ? `Locked by ${props.selectedSession.sessionSurface === 'desktop' ? 'ChatGPT desktop' : props.selectedSession.runningBy ?? 'another Codex process'}` : props.selectedSession.status === "unknown" || composerBlockedByOwner ? "Running state will be checked when sending" : undefined}
                  stopping={props.stopping}
                  onDraft={setDraft}
                  onModel={setModel}
                  onReasoning={setReasoningEffort}
                  onSandbox={access.change}
                  onProject={setProjectPath}
                  onSubmit={submitWithFolderAccess}
                  composerHeight={layout.composerHeight}
                  onResize={beginComposerResize}
                  onResizeKeyDown={(event) => adjustComposerWithKeyboard(event.key, event.shiftKey)}
                  onStop={() => props.selectedSession && props.onStop(props.selectedSession)}
                 />
               </>}
              {legacyDraftWarning}
            </>
          ) : (
            <>
              <section class="cli-message-viewport cli-new-chat-viewport"><div class="cli-new-chat-copy"><span class="cli-empty-mark">{props.officeUser?<AssistantMark/>:props.logoUri?<img src={props.logoUri} alt="" aria-hidden="true"/>:<CodexSessionIcon/>}</span><h2>{props.officeUser?presentation.welcomeTitle:<>What should we build in {composerProjects.find(project=>project.path===(newChatProject ?? projectPath))?.label??'your workspace'}?</>}</h2>{!props.officeUser||presentation.welcomeSubtitle?<p>{props.officeUser?presentation.welcomeSubtitle:'Describe the task and Codex will work directly in this project.'}</p>:null}{props.officeUser && officeOffline ? <p class="team-request-state user-welcome-availability" role="status">{quotaOfflineMessage(props.officeUser.availability!)}</p> : null}{props.officeUser?<CorporateHome cards={presentation.catalog} skills={recommendedSkills} onChoose={text=>{setDraft(text);requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('.cli-composer textarea')?.focus());}}/>:null}</div></section>

              {legacyDraftWarning}
              <Composer dictationScope={draftKey} presentation={presentation} automaticModels={automaticModels} autoLocked={automaticModels&&props.composerConfig?.profilePicker===false}  simple={!!props.officeUser} onFeedback={props.onActionFeedback} feedback={(messageQueue.error ? { level: "warning", message: messageQueue.error } : undefined) ?? (draftStorageError?.key === draftKey ? draftStorageError.notice : undefined)} attachments={attachments} attachmentReading={attachmentReading} onAttach={(files) => void addAttachments(files)} onRemoveAttachment={(id) => setAttachments((current) => current.filter((file) => file.id !== id))} deviceId={props.selectedPeerId === "local" || props.selectedPeerId === localPeerId ? undefined : props.selectedPeerId} draft={draft} model={model} reasoningEffort={reasoningEffort} sandboxMode={sandboxMode} autoApprove={autoApprove} onAutoApprove={enabled => updateDraftSettings({ autoApprove: enabled })} followUpMode={followUpMode} onFollowUpMode={mode => updateDraftSettings({ followUpMode: mode })} projectPath={newChatProject ?? projectPath} projects={composerProjects} models={props.composerConfig?.models ?? []} reasoningOptions={reasoningOptions} sending={false} stopping={false} submitDisabled={props.connected === false || folderChecking || newChatSubmitPending || !draftReadyKeys.has(draftKey)} dictationDisabled={waitingForDictationProject} onDraft={setDraft} onModel={setModel} onReasoning={setReasoningEffort} onSandbox={setSandboxMode} onProject={(next) => { setProjectPath(next); setNewChatProject(next); }} onSubmit={submitWithFolderAccess} composerHeight={layout.composerHeight} onResize={beginComposerResize} onResizeKeyDown={(event) => adjustComposerWithKeyboard(event.key, event.shiftKey)} onStop={() => undefined} />
            </>
          )}
        </main>
        <PanelResizeHandle
          label="Resize terminal panel"
          value={layout.terminalWidth}
          minimum={220}
          onPointerDown={(event) => beginPanelResize("terminal", event)}
          onKeyDown={(event) => adjustPanelWithKeyboard("terminal", event.key, event.shiftKey)}
          onReset={() => setLayout((current) => ({ ...current, terminalWidth: DEFAULT_WORKSPACE_LAYOUT.terminalWidth }))}
        />
        <SessionLinkContext.Provider value={sessionLinkActions}><WorkspaceContextPanel
          presentation={presentation}
          officeFeatures={props.officeFeatures}
          liveState={props.liveState}
          onCollapse={() => { setContextCollapsed(true); setContextAddOpen(false); }}


          connected={props.connected !== false}
          standalone={props.standalone === true}
          systemInfoEnabled={props.systemInfoEnabled !== false}
          systemStatus={workspacePeer?.systemStatus}
          projectPath={toolProjectPath}
          browserPreviewPath={contextProjectState.browserPreviewPath}
          browserUrl={contextProjectState.browserUrl}
          browserDownloadUrl={contextProjectState.browserDownloadUrl}
          browserActionNonce={contextProjectState.browserActionNonce}
          onBrowserUrlHandled={nonce => setContextTabsByProject(current => {
            const entry = current[contextProjectKey] ?? contextDefaults();
            return entry.browserActionNonce === nonce ? { ...current, [contextProjectKey]: { ...entry, browserUrl: undefined, browserPreviewPath: undefined } } : current;
          })}
          browserOpenNonce={contextProjectState.browserOpenNonce}
          onBrowserOpenHandled={nonce => setContextTabsByProject(current => {
            const entry = current[contextProjectKey] ?? contextDefaults();
            return entry.browserOpenNonce === nonce ? { ...current, [contextProjectKey]: { ...entry, browserOpenNonce: undefined } } : current;
          })}
          browserPages={browserPages}
          browserSessionActive={Boolean((props.selectedSession || props.officeUser && userView === 'library') && !props.dashboardMode && !props.taskBoardActive)}
          browserClosePageId={contextProjectState.browserClosePageId}
          onBrowserCloseHandled={() => setContextTabsByProject(current => {
            const entry = current[contextProjectKey] ?? contextDefaults();
            return { ...current, [contextProjectKey]: { ...entry, browserClosePageId: undefined } };
          })}
          onBrowserPagesChange={updateBrowserPages}
          onBrowserPageSelected={selectBrowserPage}
          targetDeviceId={workspacePeer?.local === false ? workspacePeer.id : props.selectedSession?.remote ? props.selectedSession.deviceId : undefined}
          session={props.officeUser && userView === 'library' ? undefined : props.selectedSession}
          systemName={workspaceSystemName}
          autoResumeEnabled={props.autoResumeEnabled ? props.selectedSession?.autoResumeEnabled !== false : props.selectedSession?.autoResumeEnabled === true}
          environment={currentWorkspaceData && props.environment && canonicalWebPath(props.environment.projectPath) === canonicalWebPath(toolProjectPath ?? '') ? props.environment : undefined}
          environmentLoading={props.environmentLoading}
          workspaceGitPending={contextProjectState.workspaceGitPending}
          workspaceGitNotice={contextProjectState.workspaceGitNotice}
          onWorkspaceGitPending={(pending, message, committedDraft) => setContextTabsByProject(current => {
            const entry = current[contextProjectKey] ?? contextDefaults();
            return { ...current, [contextProjectKey]: { ...entry, workspaceGitPending: pending, workspaceGitNotice: message, commitDraft: committedDraft !== undefined && entry.commitDraft === committedDraft ? '' : entry.commitDraft } };
          })}
          commitDraft={contextProjectState.commitDraft ?? ''}
          gitPending={contextProjectState.gitPending?.kind}
          gitNotice={contextProjectState.gitNotice}
          scopeKey={contextProjectKey}
          fileDrafts={contextProjectState.fileDrafts ?? {}}
          fileNotice={contextProjectState.fileNotice}
          onFileDraft={editFileDraft}
          onCommitDraft={setCommitDraft}
          onCommit={() => runGitAction('commit')}
          onPush={() => runGitAction('push')}
          onRefreshEnvironment={(gitHistory) => props.onRefreshEnvironment(toolProjectPath, undefined, gitHistory)}
          onBranchReview={() => { openContextTab('reviews'); setBranchReview(true); props.onRefreshEnvironment(toolProjectPath, true); }}
          onDashboardTarget={props.onDashboardTarget}
          onBrowserInstruction={(value, image, images) => { const screenshots = images ?? (image ? [image] : []); if (screenshots.length) { const next = validateChatAttachments([...attachments, ...screenshots.map((data, index) => ({ id: crypto.randomUUID(), name: `browser-feedback-${index + 1}.jpg`, kind: "image" as const, mimeType: "image/jpeg", data, size: 0 }))]); setAttachments(next); } setDraft(current => `${current}${current ? "\n\n" : ""}${value}`); props.onActionFeedback({ level: "info", message: "Browser feedback added to the composer. Review and send it when ready." }); }}
          hideTerminal={props.composerConfig?.terminalSupported === false}
          terminalWidth={layout.terminalWidth}
          draft={terminalDraft}
          results={props.terminalResults}
          liveOutputs={props.terminalLiveOutputs}
          terminals={props.workspaceTerminals}
          running={props.terminalRunning || props.terminalLiveOutputs.some((output) => output.terminalId === props.workspaceTerminals.find((terminal) => terminal.isActive)?.id)}
          stopping={props.terminalStopping}
          collapsed={toolsCollapsed}
          tabs={contextTabs}
          activeTab={activeContextTab}
          addOpen={contextAddOpen}
          files={currentWorkspaceData ? props.workspaceFiles : []}
          filesByPath={currentWorkspaceData ? props.workspaceFilesByPath : {}}
          fileChanges={railFiles}
          artifactPaths={sessionArtifactPaths}
          onOpenArtifact={openDeliverable}
          approvalPolicy={access.approvalPolicy}
          onApprovalChange={!props.officeUser && props.connected !== false && !access.pending && props.onAccess && props.selectedSession?.status !== 'unknown' ? enabled => access.change(undefined, enabled) : undefined}
          branchReview={branchReview}
          branchEnvironment={currentWorkspaceData && props.environment && toolProjectPath && canonicalWebPath(props.environment.projectPath) === canonicalWebPath(toolProjectPath) ? props.environment : undefined}
          comparisonLoading={props.environmentLoading}
          onCompareBranch={() => props.onRefreshEnvironment(toolProjectPath, true)}
          onShowTurnReview={() => setBranchReview(false)}
          agentSessions={relatedAgents}
          activeAgentId={activeAgentId}
          activeAgentNonce={contextProjectState.activeAgentNonce}
          agentMessages={props.agentMessages ?? {}}
          onReadAgent={props.onReadAgent}
          readError={props.workspaceReadErrors?.[workspaceTabPath(activeContextTab) ? `file:${workspaceTabPath(activeContextTab)}` : 'listWorkspaceFiles:']}
          filesLoading={props.workspaceFilesLoading}
          fileLoading={props.workspaceFileLoadingPaths ? props.workspaceFileLoadingPaths.some(path => canonicalWebPath(path) === canonicalWebPath(workspaceTabPath(activeContextTab) ?? '')) : props.workspaceFileLoading}
          fileSaving={props.workspaceFileSaving}
          onDraft={setTerminalDraft}
          onRun={(command, terminalId) => { const id = props.onRunTerminal(command, toolProjectPath, terminalId); if (id) submittedTerminalDrafts.current.set(id, { key: contextProjectKey, text: command }); else reportLocalFeedback({ level:'error', message:'Command was not sent. Your terminal draft was kept.' }); }}
          onListTerminals={props.onListTerminals}
          onCreateTerminal={(profile) => props.onCreateTerminal(profile, toolProjectPath)}
          onFocusTerminal={props.onFocusTerminal}
          onCloseTerminal={props.onCloseTerminal}
          onFeedback={(notice) => { if (notice.level !== 'info') props.onActionFeedback(notice); }}
          onStop={() => props.onCancelTerminal(props.workspaceTerminals.find((terminal) => terminal.isActive)?.id ?? WORKSPACE_TERMINAL_ID)}
          onClear={props.onClearTerminal}
          onTab={selectContextTab}
          onAddToggle={() => setContextAddOpen((open) => !open)}
          onAdd={openContextTab}
          onCloseTab={(tab) => {
            if (tab === 'env') return;
            if (tab === 'browser') {
              const next = contextTabs.filter((item) => item !== tab);
              setContextTabs(next);
              if (activeContextTab === tab) setActiveContextTab('env');
              return;
            }
            if (tab.startsWith('browser:')) {
              setContextTabsByProject(current => ({ ...current, [contextProjectKey]: { ...(current[contextProjectKey] ?? contextDefaults()), browserClosePageId: workspaceTabPath(tab) } }));
              return;
            }
            if (tab === 'agents') {
              const next = contextTabs.filter((item) => workspaceTabKind(item) !== 'agents');
              setContextTabsByProject(current => ({ ...current, [contextProjectKey]: { ...(current[contextProjectKey] ?? contextDefaults()), tabs: next, active: activeContextTab === tab ? 'env' : activeContextTab, activeAgentId: undefined } }));
              return;
            }
            const next = contextTabs.filter((item) => item !== tab); setContextTabs(next); if (activeContextTab === tab) setActiveContextTab('env');
          }}
          onListFiles={() => props.onListFiles(toolProjectPath)}
          onReadFile={(filePath) => props.onReadFile(filePath, toolProjectPath)}
          onClearFile={props.onClearFile}
          onDeleteFile={(filePath, revision) => props.onDeleteFile(filePath, revision, toolProjectPath)}
          onSaveFile={(filePath, content, revision) => { const id = props.onSaveFile(filePath, content, revision, toolProjectPath); if (id) submittedFileDrafts.current.set(id, { key: contextProjectKey, path: filePath, text: content, revision }); }}
          onResizePointerDown={(event) => beginPanelResize("terminal", event)}
          onResizeKeyDown={(event) => adjustPanelWithKeyboard("terminal", event.key, event.shiftKey)}
          onResizeReset={() => setLayout((current) => ({ ...current, terminalWidth: DEFAULT_WORKSPACE_LAYOUT.terminalWidth }))}
        /></SessionLinkContext.Provider>
      </div>
      {linkedFile ? (
        <ModalShell open title="Download linked file" closeLabel="Close file download" className="dashboard-confirm-modal dashboard-modal-compact" onClose={cancelLinkedFile}>
          <div class="modal-stack">
            <div class="modal-note">This file is outside the session project on {workspaceSystemName}.</div>
            <div class="modal-note" style={{ overflowWrap: 'anywhere' }}>{linkedFile.filePath}</div>
            {linkedFile.error ? <div class="modal-error" role="alert">{linkedFile.error}</div> : null}
            {props.connected === false ? <div class="modal-note" role="status">Reconnect to download this file.</div> : null}
            <div class="modal-actions">
              <button type="button" class="modal-secondary-btn" onClick={cancelLinkedFile}>Cancel</button>
              <button type="button" class="modal-primary-btn" disabled={linkedFile.busy || props.connected === false} onClick={() => void downloadLinkedFile()}>
                {linkedFile.busy ? 'Downloading…' : linkedFile.error ? 'Retry download' : 'Download file'}
              </button>
            </div>
          </div>
        </ModalShell>
      ) : null}
      {shareOpen && props.selectedSession ? <SessionShareModal onFeedback={props.onActionFeedback} connected={props.connected !== false} key={cliSessionTargetKey(props.selectedSession)} title={props.selectedSession.title} sessionKey={cliSessionTargetKey(props.selectedSession)} messages={props.messages} onClose={() => setShareOpen(false)} /> : null}
      {props.browser && !props.nativeWorkspace && window.self === window.top ? <BrowserWorkWindow simple={!!props.officeUser} buttonTarget={workWindowButtonTarget} path={props.selectedSession ? buildCliSessionPath(props.selectedSession) : '/workspace'} onFeedback={reportLocalFeedback} /> : null}
    </fieldset></PrivateWorkspaceContext.Provider>
  );
}

export function ConversationHeader(props: {
  capacityRetry?: boolean;
  privateWorkspace?: boolean;
  projectLabel?: string;
  workWindow?: preact.ComponentChildren;
  session: DashboardCliSessionSummary; readOnly?: boolean; archived?: boolean; busy?: boolean; sending?: boolean; emailEnabled?: boolean; showProjectPath?: boolean;
  onBack?: () => void;
  onRename?: (name: string) => void; onFork?: () => void; onCopyLink?: () => void; onShare?: () => void; onOpenInBrowser?: () => void;
  onArchive?: () => void; onRestore?: () => void; onDelete?: () => void; onRenameCancelled?: () => void; onOpenInCodex?: () => void;
  onSidebarSettings?: () => void;
  onChromeTabTools?: () => void;
  toolsAvailable?:boolean; terminalCollapsed?: boolean; onToggleTerminal?: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const emailWatch = useSessionEmailWatch(props.emailEnabled && !props.readOnly && !props.archived ? `${props.session.deviceId ?? 'local'}:${props.session.id}` : undefined, menuOpen, () => setMenuOpen(false));
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!menuOpen) return;
    const close = (event: Event): void => { if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false); };
    const escape = (event: KeyboardEvent): void => { if (event.key === "Escape") { setMenuOpen(false); menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus(); } };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, [menuOpen]);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(props.session.title);
  useEffect(() => setName(props.session.title), [props.session.id, props.session.title]);
  useEffect(() => { if (props.privateWorkspace) setRenaming(false); }, [props.session.id]);
  const cancelRename = () => { setName(props.session.title); setRenaming(false); props.onRenameCancelled?.(); };
  const renameForm = <form class="user-editor-form" onSubmit={(event) => { event.preventDefault(); const normalized = name.trim(); if (normalized && !props.busy && !props.sending) { props.onRename?.(normalized); setRenaming(false); } }}><input value={name} maxLength={160} autoFocus aria-label="Session name" onInput={(event) => setName(event.currentTarget.value)} /><div class="user-page-actions"><button type="button" onClick={cancelRename}>Cancel</button><button type="submit" disabled={!name.trim() || props.busy || props.sending}>Save</button></div></form>;
  const statusLabel = props.archived ? "Archived" : props.capacityRetry ? "Waiting for capacity" : props.session.status === "unknown" ? "Status unavailable" : props.session.status === "running" ? "Running" : "Ready";
  const projectLabel = props.privateWorkspace ? props.projectLabel || "My Workspace" : props.projectLabel || (props.session.projectPath ? projectDisplayName(props.session.projectPath) : undefined);
  return <header class="cli-conversation-header">
    {!props.readOnly ? <span id="session-sidebar-toggle-slot" class="content-sidebar-slot" /> : null}<div class="cli-conversation-title"><div class="cli-conversation-title-line"><h1>{props.session.title}</h1>{(!props.privateWorkspace || props.archived || props.session.status !== "idle") && (!props.readOnly || props.session.status !== 'unknown') ? <span title={statusLabel} aria-label={statusLabel} class={`cli-state-pill ${props.archived ? "is-archived" : props.capacityRetry ? "is-capacity" : props.session.status === "running" ? "is-running" : ""}`}>{statusLabel}</span> : null}</div>{props.session.projectPath ? <div class="cli-conversation-project" title={props.privateWorkspace ? props.projectLabel : projectLabel}><EmptyFolderIcon /><strong>{projectLabel}</strong>{props.showProjectPath !== false && !props.privateWorkspace ? <span>{props.session.projectPath}</span> : null}</div> : null}</div>
    <div class="cli-conversation-actions">
      {props.workWindow}
      {!props.readOnly && props.archived ? <button type="button" class="cli-secondary-button" disabled={props.busy} onClick={props.onRestore}><RestoreIcon /> Restore</button> : null}
      {!props.readOnly ? <>{props.toolsAvailable!==false?<button type="button" class="cli-icon-button cli-inspector-toggle" aria-label={props.terminalCollapsed ? "Show workspace tools" : "Hide workspace tools"} title={props.privateWorkspace ? "Workspace context" : "Workspace tools"} aria-expanded={!props.terminalCollapsed} onClick={() => props.onToggleTerminal?.()}><PanelIcon /></button>:null}
      <div class="cli-session-menu-wrap" ref={menuRef}>
        <button type="button" class="cli-icon-button" aria-label="Session actions" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}><MoreIcon /></button>
        {menuOpen ? <div class="cli-session-menu" role="menu">
          {!props.archived ? <>

            <span class="cli-mobile-menu-item" />
          </> : <button type="button" role="menuitem" class="cli-mobile-menu-item" disabled={props.busy} onClick={() => { setMenuOpen(false); props.onRestore?.(); }}><RestoreIcon /> Restore</button>}
          {!props.archived ? <>
            {props.onOpenInCodex && !props.privateWorkspace ? <button type="button" role="menuitem" disabled={props.busy} onClick={() => { setMenuOpen(false); props.onOpenInCodex?.(); }}><CodexSessionIcon /> Open in Codex</button> : null}
            <button type="button" role="menuitem" disabled={props.busy || props.sending} onClick={() => { setMenuOpen(false); setRenaming(true); }}><PencilIcon /> Rename</button>
            {!props.privateWorkspace ?             <button type="button" role="menuitem" disabled={props.busy || props.sending} onClick={() => { setMenuOpen(false); props.onFork?.(); }}><ForkIcon /> Fork session</button> : null}
            {!props.privateWorkspace ? <button type="button" role="menuitem" disabled={props.busy || props.sending} onClick={() => { setMenuOpen(false); props.onArchive?.(); }}><ArchiveIcon /> Archive</button> : null}
            <span />
            {!props.privateWorkspace ? <button type="button" role="menuitem" disabled={props.busy || props.sending} onClick={() => { setMenuOpen(false); props.onShare?.(); }}><ShareIcon /> Share</button> : null}
            <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); props.onCopyLink?.(); }}><LinkIcon /> Copy link</button>
            {props.onOpenInBrowser ? <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); props.onOpenInBrowser?.(); }}><LinkIcon /> Open in browser</button> : null}
            {emailWatch}
            <span />
          </> : null}
          {props.onSidebarSettings ? <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); props.onSidebarSettings?.(); }}>Sidebar settings</button> : null}
          {props.onChromeTabTools ? <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); props.onChromeTabTools?.(); }}>Chrome tab</button> : null}
          <button type="button" role="menuitem" class="is-danger" disabled={props.busy || props.sending} onClick={() => { setMenuOpen(false); props.onDelete?.(); }}><TrashIcon /> Delete</button>
        </div> : null}
      </div>
    </> : null}</div>
    {props.privateWorkspace ? <ModalShell open={renaming} title="Rename chat" closeLabel="Close chat name editor" className="office-user-settings user-editor-modal" onClose={cancelRename}>{renameForm}</ModalShell> : renaming ? <form class="cli-rename-form" onSubmit={(event) => { event.preventDefault(); const normalized = name.trim(); if (normalized && !props.busy && !props.sending) { props.onRename?.(normalized); setRenaming(false); } }}><PencilIcon /><input value={name} maxLength={160} autoFocus aria-label="Session name" onInput={(event) => setName(event.currentTarget.value)} /><button type="button" onClick={cancelRename}>Cancel</button><button type="submit" disabled={!name.trim() || props.busy || props.sending}>Save</button></form> : null}
  </header>;
}

export function ComposerSessionSettings(props: {
  session: DashboardCliSessionSummary; autoResume: boolean; disabled: boolean; running: boolean;
  onAutoResume: (session: DashboardCliSessionSummary, enabled: boolean) => void;
  onQueue: (session: DashboardCliSessionSummary, enabled: boolean, priority?: number) => void;
}) {
  const { session } = props;
  const disabled = props.disabled || session.archived || session.subAgent || !!session.parentSessionId;
  const priority = session.queuePriority ?? 3;
  return <>
    <label class="cli-approval-control"><span>Auto resume</span><span><input type="checkbox" aria-label="Auto resume session" checked={!session.queueEnabled && props.autoResume} disabled={disabled || session.goal?.status === 'complete' || session.goal?.status === 'paused' || (!props.autoResume && !!session.queueError)} onChange={event => props.onAutoResume(session, event.currentTarget.checked)} />{!session.queueEnabled && props.autoResume ? 'On' : 'Off'}</span></label>
    {!disabled && !props.running ? <label><span>Session queue</span><select aria-label="Session queue" title="Lower priorities run first after active work finishes. Queuing turns off auto resume." value={session.queueEnabled ? String(priority) : 'off'} onChange={event => { const value = event.currentTarget.value; props.onQueue(session, value !== 'off', value === 'off' ? undefined : Number(value)); }}><option value="off">Off</option>{[1, 2, 3, ...(![1, 2, 3].includes(priority) ? [priority] : [])].map(value => <option key={value} value={String(value)}>Priority {value}</option>)}</select></label> : null}
    {session.queueError ? <small class="cli-access-status" role="status">{session.queueError}</small> : null}
  </>;
}

export function Composer(props: {
  presentation?:PublicOfficePresentation;
  dictationScope?:string;
  dictationDisabled?: boolean;
  automaticModels?:boolean;autoLocked?:boolean;automaticProfile?:import('../../src/domain/officeModels').OfficeProfile;automaticThinking?:string;
  simple?: boolean;
  attachments: ChatAttachment[]; attachmentReading: boolean; onAttach: (files: File[]) => void; onRemoveAttachment: (id: string) => void;
  draft: string; deviceId?: string; model?: string; reasoningEffort?: string; sandboxMode?: DashboardCliSandboxMode;
  autoApprove?: boolean; onAutoApprove?: (enabled: boolean) => void;
  followUpMode?: 'queue' | 'steer'; onFollowUpMode?: (mode: 'queue' | 'steer') => void;
  sessionSettings?: JSX.Element;
  permissionProfile?: string; accessDisabled?: boolean; accessStatus?: string;
  modelDisabled?: boolean;
  projectPath?: string; projectLocked?: boolean; projects: DashboardCliProject[];
  models: DashboardCliComposerConfig["models"]; reasoningOptions: string[]; sending: boolean; stopping: boolean;
  onResume?: () => void; resuming?: boolean; resumeDisabled?: boolean; feedback?: DashboardNotice;
  onRetryFeedback?: () => void; retryFeedbackDisabled?: boolean;
  onFeedback: (notice: DashboardNotice) => void;
  canSteer?: boolean; submitDisabled?: boolean; stopDisabled?: boolean; unavailableReason?: string; tokenUsage?: DashboardCodexSessionLiveState["tokenUsage"];
  composerHeight: number;
  onDraft: (value: string) => void; onModel: (value: string) => void; onReasoning: (value: string) => void;
  onSandbox: (value: DashboardCliSandboxMode) => void; onProject: (value: string) => void; onSubmit: () => void; onStop: () => void;
  onResize: (event: JSX.TargetedPointerEvent<HTMLDivElement>) => void;
  onResizeKeyDown: (event: JSX.TargetedKeyboardEvent<HTMLDivElement>) => void;
}) {
  const feedback = useRef(props.onFeedback); feedback.current = props.onFeedback;
  useEffect(() => { if (props.feedback && props.feedback.level !== 'info') feedback.current(props.feedback); }, [props.feedback?.level, props.feedback?.message]);
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const composerRef = useRef<HTMLFormElement>(null);
  const [createProject, setCreateProject] = useState(false);
  const [createdProjects, setCreatedProjects] = useState<DashboardCliComposerConfig['projects']>([]);
  useEffect(() => { setCreateProject(false); setCreatedProjects([]); }, [props.deviceId]);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [attachmentPreview, setAttachmentPreview] = useState<{ src: string; alt: string }>();
  const optionsRef = useRef<HTMLDivElement>(null);
  const optionsToggleRef = useRef<HTMLButtonElement>(null);
  const optionsPanelRef = useRef<HTMLDivElement>(null);
  const optionsId = useId();
  const commands = useComposerCommands({ disabled:props.simple, draft: props.draft, projectPath: props.projectPath, deviceId: props.deviceId, onDraft: props.onDraft, onSettings: () => setOptionsOpen(true), onFocus: () => textarea.current?.focus() });
  useAnchoredPopover(optionsOpen, optionsToggleRef, optionsPanelRef, 'center');
  const closeOptions = (): void => { setOptionsOpen(false); optionsToggleRef.current?.focus(); };
  useEffect(() => {
    if (!optionsOpen) return;
    const close = (event: Event): void => { if (!optionsRef.current?.contains(event.target as Node)) setOptionsOpen(false); };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      closeOptions();
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape); };
  }, [optionsOpen]);
  useLayoutEffect(() => {
    const input = textarea.current;
    if (!input) return;
    const fit = (): void => {
      input.style.height = "auto";
      input.style.height = `${input.scrollHeight}px`;
    };
    fit();
    let width = input.clientWidth;
    const observer = new ResizeObserver(() => {
      if (input.clientWidth === width) return;
      width = input.clientWidth;
      fit();
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [props.draft, props.composerHeight]);
  const modelChoices = props.models.length > 0 ? props.models : [{ id: props.model ?? "", label: props.model ?? "Default model", reasoningEfforts: props.reasoningOptions }];
  const selectedModel = modelChoices.find((option) => option.id === props.model) ?? modelChoices[0];
  const hasClaudeModels = modelChoices.some((option) => option.provider === "claude");
  const hasAntigravityModels = modelChoices.some((option) => option.provider === "antigravity");
  const runtimeName = selectedModel?.provider === 'claude' || props.model?.startsWith('claude-code/') ? 'Claude' : selectedModel?.provider === 'antigravity' || props.model?.startsWith('antigravity/') ? 'Antigravity' : 'Codex';
  const modelOption = (option: typeof modelChoices[number]) => <option value={option.id} key={option.id}>{option.label}</option>;
  const supportedReasoningChoices = selectedModel?.provider === 'claude' && !selectedModel.reasoningEfforts.length ? ['auto'] : selectedModel?.reasoningEfforts.length ? selectedModel.reasoningEfforts : props.reasoningOptions.length ? props.reasoningOptions : ["medium"];
  const reasoningChoices = props.reasoningEffort && !supportedReasoningChoices.includes(props.reasoningEffort) ? [...supportedReasoningChoices, props.reasoningEffort] : supportedReasoningChoices;
  const selectedReasoning = reasoningChoices.includes(props.reasoningEffort ?? "")
    ? props.reasoningEffort
    : reasoningChoices[0];
  const localFolderProject = props.simple ? props.projects.find(project=>project.localFolder && project.path===props.projectPath)?.path : undefined;
  const [folderPermission,setFolderPermission]=useState<LocalFolderPermission>();
  useEffect(()=>{
    let active=true,reading=0;setFolderPermission(undefined);
    const refresh=()=>{
      const revision=++reading;
      if(localFolderProject) void requestFolderPermission<{permission:LocalFolderPermission}>('/api/workspace/local-folder','POST',{operation:'permission',project:localFolderProject,client:crypto.randomUUID()}).then(value=>{if(active&&revision===reading)setFolderPermission(value.permission);},()=>{if(active&&revision===reading)setFolderPermission(undefined);});
    };
    refresh();window.addEventListener('focus',refresh);window.addEventListener(folderPermissionChanged,refresh);
    return()=>{active=false;window.removeEventListener('focus',refresh);window.removeEventListener(folderPermissionChanged,refresh);};
  },[localFolderProject]);
  const folderPermissionLabel=folderPermission==='read-only'?'Read only':folderPermission==='full'?'Full':folderPermission==='write'?'Write':'Permission unavailable';
  const accessLabel = props.permissionProfile && !props.permissionProfile.startsWith(":") ? `${runtimeName} profile: ${props.permissionProfile}` : props.sandboxMode === "danger-full-access" ? "Full access" : props.sandboxMode === "read-only" ? "Read only" : props.sandboxMode === "workspace-write" ? "Workspace write" : `${runtimeName} permissions`;
  const accessSummary = props.permissionProfile && !props.permissionProfile.startsWith(":") ? props.permissionProfile : props.sandboxMode === "danger-full-access" ? "Full" : props.sandboxMode === "read-only" ? "Read" : props.sandboxMode === "workspace-write" ? "Write" : runtimeName;
  const presentation=props.presentation??DEFAULT_OFFICE_PRESENTATION;
  const publicModelLabel=props.automaticModels?(Object.values(presentation.profileLabels).includes(selectedModel?.label??'')?selectedModel!.label:presentation.assistantName):(codexModelLabel(selectedModel?.label)??props.model??presentation.assistantName);
  const displayedModel=props.simple?(props.automaticModels&&props.model==='auto'&&props.automaticProfile?presentation.profileLabels[props.automaticProfile]:presentation.profileLabels[props.model as keyof typeof presentation.profileLabels]??publicModelLabel):(codexModelLabel(selectedModel?.label)??'Default');
  const displayedThinking=props.simple?(props.automaticModels&&props.model==='auto'?presentation.thinkingLabels[props.automaticThinking??'auto']:presentation.thinkingLabels[selectedReasoning??'medium']):undefined;
  const reasoningLabel = selectedReasoning === "xhigh" ? "XHigh" : capitalize(selectedReasoning ?? "medium");
  const showThinking = !(props.autoLocked || props.automaticModels && props.model === 'auto') || !!props.automaticProfile || !!props.automaticThinking && capitalize(props.automaticThinking) !== 'Auto';
  const hasMessage = Boolean(props.draft.trim() || props.attachments.length);
  const showResume = !props.sending && !hasMessage && !!props.onResume;
  const projectChoices = [...new Map([...props.projects, ...(createdProjects ?? [])].map(project => [canonicalWebPath(project.path), project])).values()];
  const projectPicker = !props.projectLocked ? <><div class="cli-composer-location is-top"><EmptyFolderIcon /><ProjectPicker name="project-path" label="Project" value={props.projectPath ?? ''} projects={projectChoices} scope={props.deviceId} title={props.simple ? userProjectLabel(props.projectPath, projectChoices) : props.projectPath ?? 'Work locally'} disabled={props.sending} onChange={props.onProject} onAdd={() => setCreateProject(true)} /></div>{createProject ? <CreateProjectModal simple={props.simple} key={props.deviceId ?? 'local'} deviceId={props.deviceId} initialFolder={props.projectPath} disabled={props.submitDisabled} onClose={() => setCreateProject(false)} onFeedback={props.onFeedback} onCreated={project => { setCreatedProjects(previous => [...(previous ?? []), project]); props.onProject(project.path); }} /> : null}</> : null;

  return <>{projectPicker}<form ref={composerRef} class={`cli-composer ${!props.draft && !props.attachments.length ? "is-empty" : ""}`} style={`--cli-composer-text-limit:${props.composerHeight}px`} onDragOver={(event) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); }} onDrop={(event) => { if (!event.dataTransfer?.files.length) return; event.preventDefault(); props.onAttach(Array.from(event.dataTransfer.files)); }} onSubmit={(event) => { event.preventDefault(); if (!showResume) props.onSubmit(); }}>
    <input ref={fileInput} type="file" hidden multiple aria-label="Choose attachments" onChange={(event) => { props.onAttach(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} />
     {props.attachments.length ? <div class="cli-attachment-list">{props.attachments.map((file) => <span key={file.id}>{file.kind === "image" ? <button type="button" class="cli-attachment-preview" aria-label={`Preview ${file.name}`} title={`Preview ${file.name}`} onClick={() => setAttachmentPreview({ src: file.data, alt: file.name })}><img src={file.data} alt="" /></button> : <FileIcon />}{file.kind !== "image" ? <span title={file.name}>{file.name}</span> : null}<button type="button" disabled={props.attachmentReading} aria-label={`Remove ${file.name}`} onClick={() => props.onRemoveAttachment(file.id)}><CloseIcon /></button></span>)}</div> : null}
    <div class="cli-composer-resizer" role="separator" aria-label="Resize message composer" aria-orientation="horizontal" aria-valuemin={120} aria-valuenow={Math.round(props.composerHeight)} tabIndex={0} onPointerDown={props.onResize} onKeyDown={(event) => { if (event.key === "ArrowUp" || event.key === "ArrowDown") event.preventDefault(); props.onResizeKeyDown(event); }}><span /></div>
    {commands.panel}
    <textarea aria-autocomplete="list" aria-activedescendant={commands.active ? commands.selectedId : undefined} aria-controls={commands.active ? commands.id : undefined} ref={textarea} name="codex-message" value={props.draft} rows={1} maxLength={64_000} placeholder={props.simple ? presentation.composerPlaceholder : `Message ${runtimeName}…`} aria-label={props.simple ? "Message" : `Message ${runtimeName}`} onInput={(event) => props.onDraft(event.currentTarget.value)} onPaste={(event) => { const files = Array.from(event.clipboardData?.files ?? []); if (files.length) { event.preventDefault(); props.onAttach(files); } }} onKeyDown={(event) => { if (commands.onKeyDown(event)) return; if (event.key === "Enter" && !event.shiftKey && !event.isComposing && (event.ctrlKey || event.metaKey || !window.matchMedia("(max-width: 760px)").matches)) { event.preventDefault(); props.onSubmit(); } }} />
    {props.draft.length > 60_000 ? <small class="cli-composer-limit" role="status">{64_000 - props.draft.length} characters left</small> : null}
    <div class="cli-composer-toolbar"><div class="cli-composer-selectors"><button type="button" class="cli-attach-button" aria-label="Attach files" title="Attach files or documents (up to 32 files, 100 MB total)" disabled={props.attachmentReading} onClick={() => fileInput.current?.click()}>{props.attachmentReading ? <span class="cli-live-spinner" aria-hidden="true" /> : <AttachmentIcon />}</button>
    {(!props.simple||presentation.dictationEnabled)?<VoiceDictation
      key={props.dictationScope ?? props.projectPath ?? 'general'}
      disabled={props.submitDisabled || props.dictationDisabled}
      language={props.simple ? presentation.dictationLanguage : undefined}
      onFeedback={props.onFeedback}
      getDraft={() => textarea.current?.value ?? props.draft}
      setDraft={next => {
        if (textarea.current) {
          textarea.current.value = next;
          textarea.current.scrollTop = textarea.current.scrollHeight;
        }
        props.onDraft(next);
      }}
    />:null}</div><div class="cli-composer-submit">
      {props.autoLocked && !props.projects.some(project=>project.localFolder && project.path===props.projectPath)?<span class="cli-composer-options-toggle user-auto-model" role="status" aria-label="Automatic assistant"><span class="cli-composer-model">{props.automaticProfile?presentation.profileLabels[props.automaticProfile]:presentation.profileLabels.auto}</span>{showThinking ? <small class="cli-composer-effort">{presentation.thinkingLabels[props.automaticThinking??'auto']}</small> : null}</span>:<div class="cli-composer-options-wrap" ref={optionsRef}>
        <button ref={optionsToggleRef} type="button" class="cli-composer-options-toggle" aria-label="Message settings" aria-expanded={optionsOpen} aria-controls={optionsOpen ? optionsId : undefined} title={[props.feedback?.level !== "info" ? props.feedback?.message : undefined, displayedModel, displayedThinking??reasoningLabel, localFolderProject?folderPermissionLabel:!props.simple?accessLabel:undefined].filter(Boolean).join(" · ")} onClick={() => setOptionsOpen((open) => !open)}>{!props.simple?<ContextMeter usage={props.tokenUsage} inButton />:null}<span class="cli-composer-model">{displayedModel}</span>{showThinking ? <small class="cli-composer-effort">{displayedThinking??reasoningLabel}</small> : null}{localFolderProject?<span class={"cli-composer-permission " + (folderPermission==='full'?"is-full-access":"")} title={folderPermissionLabel}><ShieldIcon/>{folderPermissionLabel}</span>:!props.simple?<span class={"cli-composer-permission " + (props.sandboxMode === "danger-full-access" ? "is-full-access" : "")} title={accessLabel}><ShieldIcon />{accessSummary}</span>:null}{props.feedback && props.feedback.level !== "info" ? <span class="cli-composer-warning" aria-label={props.feedback.message}><WarningIcon /></span> : <ChevronIcon />}</button>
        {optionsOpen ? <div ref={optionsPanelRef} id={optionsId} class="cli-composer-options is-compact" popover="manual" role="group" aria-label="Message settings">
          <header><strong>{props.simple ? "Assistant settings" : "Message settings"}</strong><button type="button" aria-label="Close message settings" onClick={closeOptions}><CloseIcon /></button></header>
          <div class="cli-options-grid">
            <label title={props.sending ? "Changes apply to the next turn" : props.modelDisabled ? "Stop the active turn before changing model or provider" : undefined}><span>Model</span><select name="model" value={props.simple?props.model??"":selectedModel?.id??""} aria-label="Model" disabled={props.modelDisabled === true && !props.sending} title={props.sending ? "Changes apply to the next turn" : props.modelDisabled ? props.simple?"Stop the active turn before changing mode":"Stop the active turn before changing provider or model" : undefined} onChange={(event) => props.onModel(event.currentTarget.value)}>{props.simple&&!props.model?<option value="" disabled>Choose a model</option>:null}{props.simple ? modelChoices.map(option => <option key={option.id} value={option.id}>{props.automaticModels?(presentation.profileLabels[option.id as keyof typeof presentation.profileLabels]??option.label):(codexModelLabel(option.label)??option.id)}</option>) : hasClaudeModels || hasAntigravityModels ? <><optgroup label="OpenAI">{modelChoices.filter(option => option.provider !== "claude" && option.provider !== "antigravity").map(modelOption)}</optgroup>{hasClaudeModels ? <optgroup label="Claude">{modelChoices.filter(option => option.provider === "claude").map(modelOption)}</optgroup> : null}{hasAntigravityModels ? <optgroup label="Antigravity">{modelChoices.filter(option => option.provider === "antigravity").map(modelOption)}</optgroup> : null}</> : modelChoices.map(modelOption)}</select></label>
            <label title={props.sending ? "Changes apply to the next turn" : undefined}><span>{props.simple?'Thinking':'Reasoning'}</span><select name="reasoning-effort" value={props.automaticModels&&props.model==='auto'?'auto':selectedReasoning??''} aria-label={props.simple?'Thinking':'Reasoning'} disabled={props.automaticModels&&props.model==='auto'||selectedModel?.provider==='claude'&&!selectedModel.reasoningEfforts.length} title={props.sending ? "Changes apply to the next turn" : undefined} onChange={event=>props.onReasoning(event.currentTarget.value)}>{props.automaticModels&&props.model==='auto'?<option value="auto">{presentation.thinkingLabels['auto']}</option>:reasoningChoices.map(effort=><option value={effort} key={effort}>{props.simple?presentation.thinkingLabels[effort]??effort:effort==='xhigh'?'Extra high':capitalize(effort)}{!supportedReasoningChoices.includes(effort) ? ' (not supported)' : ''}</option>)}</select></label>
            {props.simple && props.projects.some(project=>project.localFolder && project.path===props.projectPath) ? <LocalFolderPermissionControl key={props.projectPath} project={props.projectPath!} onPermission={setFolderPermission} onFeedback={props.onFeedback}/> : null}
            {!props.simple?<>
        <label><span>Access</span><select name="sandbox-mode" value={props.permissionProfile && !props.permissionProfile.startsWith(":") ? "" : props.sandboxMode ?? ""} aria-label="Access mode" disabled={props.accessDisabled} onChange={(event) => props.onSandbox(event.currentTarget.value as DashboardCliSandboxMode)}>{!props.sandboxMode || props.permissionProfile && !props.permissionProfile.startsWith(":") ? <option value="" disabled>{accessLabel}</option> : null}<option value="read-only">Read only</option><option value="workspace-write">Workspace write</option><option value="danger-full-access">Full access</option></select></label>
          <label class="cli-approval-control" title={runtimeName === 'Codex' ? "Auto approve also saves trust for verified Codex hooks in private sessions." : undefined}><span>Auto approve</span><span><input type="checkbox" aria-label="Auto approve" checked={props.autoApprove === true} disabled={props.accessDisabled || !props.onAutoApprove} onChange={event => props.onAutoApprove?.(event.currentTarget.checked)} />{props.autoApprove ? 'On' : 'Off'}</span></label>
          {props.sending && props.onFollowUpMode ? <label><span>Follow-up</span><select name="follow-up-mode" aria-label="Follow-up mode" value={props.followUpMode ?? 'steer'} onChange={event => props.onFollowUpMode?.(event.currentTarget.value as 'queue' | 'steer')}><option value="steer">Steer now</option><option value="queue">Queue until turn completes</option></select></label> : null}
          {props.sessionSettings}</>:null}
          </div>
          {props.feedback && props.feedback.level !== 'info' && props.onRetryFeedback ? <button type="button" disabled={props.retryFeedbackDisabled} onClick={props.onRetryFeedback}>Retry</button> : null}
          {props.projectLocked&&!props.simple ? <small class="cli-access-status">{props.accessStatus ?? (props.sandboxMode || props.permissionProfile ? `Synced with ${runtimeName}. Changes apply to the next turn.` : `${runtimeName} permissions are not reported yet. Refresh to check.`)}</small> : null}
        </div> : null}
      </div>}
      {props.sending && !hasMessage ? <button type="button" class="cli-stop-button" disabled={props.stopping || props.stopDisabled} aria-busy={props.stopping} aria-label={props.stopping ? "Stopping" : "Stop"} title={props.stopping ? "Stopping" : "Stop"} onClick={props.onStop}>{props.stopping ? <span class="cli-live-spinner" aria-hidden="true" /> : <StopIcon />}<span class="cli-stop-label">{props.stopping ? "Stopping" : "Stop"}</span></button> : null}{showResume ? <button type="button" class="cli-send-button cli-resume-button" aria-label={props.resuming ? "Resuming session" : "Resume session"} title="Resume this interrupted session" aria-busy={props.resuming} disabled={props.resuming || props.resumeDisabled || props.attachmentReading} onClick={props.onResume}>{props.resuming ? <span class="cli-live-spinner" aria-hidden="true" /> : <PlayIcon />}</button> : !props.sending || (props.draft.trim().length > 0 || props.attachments.length > 0) ? <button type="submit" class="cli-send-button" disabled={props.submitDisabled || props.simple && !props.model || props.attachmentReading || (!props.draft.trim() && !props.attachments.length)} aria-label={props.canSteer ? "Send follow-up" : "Send message"} title={props.canSteer ? "Send follow-up to the running turn" : "Send message"}><SendIcon /></button> : null}</div></div>
    {props.unavailableReason ? <small class="sr-only" role="status">{props.unavailableReason}</small> : null}
   </form>{attachmentPreview ? <ImageLightbox image={attachmentPreview} onClose={() => setAttachmentPreview(undefined)} /> : null}</>;
}

export function ContextMeter({ usage, inButton = false }: { usage?: DashboardCodexSessionLiveState["tokenUsage"]; inButton?: boolean }) {
  const context = cliContextUsage(usage);
  const percent = context?.percent ?? 0;
  const label = context ? `Context ${percent}% used · ${context.used.toLocaleString()} / ${context.limit.toLocaleString()} tokens. Draft and attachments are included after Codex processes them.` : "Context usage is not available yet.";
  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  return <span class="cli-context-meter" tabIndex={inButton ? undefined : 0} title={label} aria-label={label}><svg viewBox="0 0 20 20" aria-hidden="true"><circle class="cli-context-meter-track" cx="10" cy="10" r={radius} /><circle class="cli-context-meter-value" cx="10" cy="10" r={radius} style={{ strokeDasharray: String(circumference), strokeDashoffset: String(circumference * (1 - percent / 100)) }} /></svg></span>;
}

export function LiveTurnDetails({ state, usage }: { state?: DashboardCodexSessionLiveState; usage?: DashboardCodexSessionLiveState["tokenUsage"] }) {
  const tokens = usage ?? state?.tokenUsage;
  const counts = tokens ? [["Input", tokens.input], ["Cached", tokens.cachedInput], ["Output", tokens.output], ["Reasoning", tokens.reasoningOutput], ["Total", tokens.total], ["Context", tokens.contextWindow]].filter((entry) => typeof entry[1] === "number") : [];
  if (!state?.plan?.steps.length && !counts.length && !state?.rateLimits) return null;
  return <div class="cli-turn-details">
    {state?.plan?.steps.length ? <SessionPlanChecklist plan={state.plan} status={state.status === 'running' || state.status === 'starting' ? 'inProgress' : state.status === 'completed' ? 'unknown' : 'interrupted'} /> : null}
    {counts.length || state?.rateLimits ? <section class="cli-activity cli-turn-usage" aria-label="Session usage"><div class="cli-activity-body"><div class="cli-usage-grid">{counts.map(([label, count]) => <span key={String(label)} title={`${label}: ${Number(count).toLocaleString()} tokens`}><i aria-hidden="true">{String(label).toLowerCase().includes("cache") ? "◌" : String(label).toLowerCase().includes("output") ? "↑" : String(label).toLowerCase().includes("input") ? "↓" : "•"}</i><b>{label}</b><strong>{formatTokenCount(Number(count))}</strong></span>)}</div>{state?.rateLimits ? Object.entries(state.rateLimits).map(([window, limit]) => limit ? <p class="cli-rate-window" key={window}><span>{window === "primary" ? "Primary" : "Secondary"} window</span><strong>{Math.round(limit.usedPercent)}% used</strong><small>{limit.resetsAt ? `Resets ${new Date(limit.resetsAt * 1000).toLocaleString()}` : "Reset time unavailable"}</small></p> : null) : null}</div></section> : null}
  </div>;
}

export function TurnUsageStrip({ nativeSession, nativeLive, account, quotaWarningSettings, privacyMode, contextLabel, status, saved, changedFiles, additions, deletions, onOpenChanges, onOpenAccountCenter }: { nativeSession?: DashboardCliSessionSummary; nativeLive?: DashboardCodexSessionLiveState; account?: DashboardAccountViewModel; quotaWarningSettings?: Parameters<typeof isSessionQuotaWarning>[1]; privacyMode: boolean; contextLabel?: string; status?: string; saved?: boolean; changedFiles?: number; additions?: number; deletions?: number; onOpenChanges: () => void; onOpenAccountCenter?: () => void }) {
  const metrics = getAccountQuotaMetrics(account);
  const warning = isSessionQuotaWarning(account, quotaWarningSettings);
  const [quotaFlash, setQuotaFlash] = useState(false);
  useEffect(() => {
    const age = Date.now() - (account?.autoSwitchedAt ?? 0);
    if (age < 0 || age >= 5000) { setQuotaFlash(false); return; }
    setQuotaFlash(true);
    const timer = window.setTimeout(() => setQuotaFlash(false), 5000 - age);
    return () => window.clearTimeout(timer);
  }, [account?.id, account?.autoSwitchedAt]);
  const name = account ? getSensitiveDisplayValue(account.email || account.displayName, privacyMode, 'email') : undefined;
  const quota = account ? <span class="cli-turn-quota" aria-label={saved ? 'Saved quota' : 'Quota remaining'}>{metrics.length ? metrics.map(metric => <span key={metric.key} title={`${metric.label} ${metric.value}% remaining${saved ? ' · saved' : ''}`}><small>{metric.label} </small><strong>{metric.value}%</strong></span>) : <span>—</span>}</span> : null;
  const accountSummary = name ? <span class="cli-turn-account-group" role="status" aria-label="Active account and quota">{onOpenAccountCenter
    ? <button type="button" class="cli-turn-account" title={`Open account center · ${name}`} aria-label="Open account center" onClick={onOpenAccountCenter}><span class="cli-turn-account-name" data-warning={warning || undefined} data-switched={quotaFlash || undefined}>{name}</span></button>
    : <span class="cli-turn-account" title={name}>{name}</span>}{quota}</span>
    : contextLabel ? <span class="cli-turn-context" title={contextLabel}>{contextLabel}</span> : null;
  if (!nativeSession && !accountSummary && !status && !changedFiles) return null;
  return <div class={"cli-turn-usage-strip" + (status ? " team-request-state" : "")} role="group" aria-label="Account and session usage">{status ? <span role="status">{status}</span> : null}{nativeSession ? <ClaudeQuota session={nativeSession} live={nativeLive}/> : accountSummary}<span class="cli-turn-usage-actions">{changedFiles ? <button type="button" onClick={onOpenChanges} aria-label={`View ${changedFiles} changed file${changedFiles === 1 ? '' : 's'}`}><FileIcon /><span>{changedFiles} file{changedFiles === 1 ? '' : 's'} changed</span><b class="is-added">+{additions ?? 0}</b><b class="is-removed">−{deletions ?? 0}</b></button> : null}</span></div>;
}

export function SessionMessage({ message, logoUri, turnCopyText, onActionFeedback, onDraftMessage, onRetryPrompt, onOpenFile, onOpenReviews, questionContent }: { questionContent?: JSX.Element; message: DashboardCliSessionMessage; logoUri?: string; turnCopyText?: string; onActionFeedback?: (notice: DashboardNotice) => void; onDraftMessage?: (text: string, quote: boolean) => void; onRetryPrompt?: () => void; onOpenFile?: (filePath: string) => void; onOpenReviews?: (filePath?: string) => void }) {
  const privateWorkspace=useContext(PrivateWorkspaceContext);
  const inheritedFeedback = useContext(SessionFeedbackContext);
  const feedback = onActionFeedback ?? inheritedFeedback;
  const text = questionContent ? sessionQuestionText(message) : message.text;
  const renderedText = isPlainSessionMessage(message) && message.role !== 'user' ? <MarkdownMessage text={text} onOpenFile={onOpenFile} onFeedback={feedback} /> : text;
  const images = uniqueMessageImages(message);
  const questionReplies = useMemo(() => message.role === "user" ? parseQuestionReply(message.text) : undefined, [message.text, message.role]);
  if (isPlainSessionMessage(message)) {
    const isUser = message.role === "user";
    return <article tabIndex={0} onPointerDown={(event) => { if (event.pointerType === "touch" && !(event.target as Element).closest("button,a,input,textarea,select")) event.currentTarget.focus({ preventScroll: true }); }} aria-label={`${isUser ? "Your" : privateWorkspace ? "Assistant" : "Codex"} message; focus for actions`} class={`cli-session-message is-${message.role ?? "assistant"} ${turnCopyText ? "has-turn-copy" : ""}`}><div class="cli-session-avatar">{isUser ? "Y" : logoUri ? <img src={logoUri} alt="" aria-hidden="true" /> : <CodexSessionIcon />}</div><div class="cli-session-message-body"><div class="cli-session-message-head"><strong>{isUser ? "You" : privateWorkspace ? "Assistant" : "Codex"}</strong><time>{formatTime(message.timestamp)}</time></div>{questionReplies ? <div class="cli-question-replies" aria-label="Answered questions">{questionReplies.map((reply, index) => <div class="cli-question-reply" key={`${index}-${reply.question}`}><small>Answered question</small><strong>{reply.question}</strong><span>{reply.answer}</span></div>)}</div> : message.text ? isUser ? <UserMessageText text={message.text} /> : <div class="cli-session-message-text">{renderedText}</div> : null}{questionContent}{message.textAttachments?.length ? <div class="cli-message-text-attachments">{message.textAttachments.map((file, index) => <details key={index}><summary>{file.name}</summary><pre>{file.text}</pre></details>)}</div> : null}{images.length ? <div class="cli-session-images">{images.map((image, index) => <ImagePreview key={`${image.src}-${index}`} image={image} index={index} images={images} />)}</div> : null}{message.text || turnCopyText ? <div class="cli-message-actions" role="group" aria-label="Message actions"><span class="cli-message-action-menu"><TurnCopyButton text={turnCopyText || message.text} label={turnCopyText && turnCopyText !== message.text ? "Copy turn" : "Copy message"} onActionFeedback={onActionFeedback} />{onDraftMessage && message.text ? <><button type="button" aria-label="Quote" title="Quote" onClick={() => onDraftMessage(message.text, true)}><QuoteIcon /></button>{isUser ? <button type="button" aria-label="Edit and resend" title="Edit and resend" onClick={() => onDraftMessage(message.text, false)}><PencilIcon /></button> : turnCopyText && onRetryPrompt ? <button type="button" aria-label="Retry prompt" title="Retry prompt" onClick={onRetryPrompt}><RetryIcon /></button> : null}</> : null}</span></div> : null}</div></article>;
  }
  return <SessionFeedbackContext.Provider value={feedback}><ActivityMessage message={message} onOpenFile={onOpenFile} onOpenReviews={onOpenReviews} /></SessionFeedbackContext.Provider>;
}

type SessionImage = { src: string; alt?: string };
const SessionPageContext = createContext('Workspace');
const PrivateWorkspaceContext = createContext<string[]|undefined>(undefined);
const SessionQuotaRecoveryContext = createContext<string | undefined>(undefined);
const SessionFeedbackContext = createContext<((notice: DashboardNotice) => void) | undefined>(undefined);
const SessionAgentContext = createContext<{ open: (id?: string) => void; names: Record<string, string> } | undefined>(undefined);
const SessionImagesContext = createContext<SessionImage[]>([]);
const SessionLinkContext = createContext<{ privateWorkspace?:boolean; connected?:boolean; projectPath?: string; browserNeeded?: (url: string) => boolean; openInternal: (url: string) => void; download: (url: string) => void; downloadFile: (path: string, onProgress?: (received: number, total: number) => void) => Promise<boolean>; loadSessionImage?: (src: string, signal: AbortSignal) => Promise<Blob>; onDownloadStart?: () => void; confirmOutsideFile?: (path: string) => boolean; external: (url: string) => void }>({ openInternal: () => undefined, download: () => undefined, downloadFile: () => Promise.resolve(false), external: () => undefined });

function uniqueMessageImages(message: DashboardCliSessionMessage): SessionImage[] {
  const seen = new Set<string>();
  const inline = new Set<string>();
  if (isPlainSessionMessage(message) && message.role !== 'user' && message.text.includes('![')) {
    const visit = (tokens: ReturnType<typeof markdownRenderer.parse>) => {
      for (const token of tokens) {
        if (token.type === 'image') { const src = token.attrGet('src'); if (typeof src === 'string' && src) inline.add(src); }
        if (token.children) visit(token.children);
      }
    };
    visit(markdownRenderer.parse(message.text, {}));
  }
  const result: SessionImage[] = [];
  for (const image of message.images ?? []) {
    if (!image.src || inline.has(image.src) || seen.has(image.src)) continue;
    seen.add(image.src);
    result.push(image);
  }
  return result;
}

export function collectSessionImages(messages: DashboardCliSessionMessage[]): SessionImage[] {
  const images = new Map<string, SessionImage>();
  const add = (image: SessionImage) => { if (image.src && !images.has(image.src)) images.set(image.src, image); };
  for (const message of messages) {
    for (const image of message.images ?? []) add(image);
    if (isPlainSessionMessage(message) && message.role !== 'user' && message.text.includes('![')) {
      const visit = (tokens: ReturnType<typeof markdownRenderer.parse>) => {
        for (const token of tokens) {
          if (token.type === 'image') { const src = token.attrGet('src'); if (typeof src === 'string' && src) add({ src, alt: token.content }); }
          if (token.children) visit(token.children);
        }
      };
      visit(markdownRenderer.parse(message.text, {}));
    }
  }
  return [...images.values()];
}

function useSessionImageUrl(source: string, existingUrl?: string) {
  const { loadSessionImage } = useContext(SessionLinkContext);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ source: string; url: string | null }>();
  const needsLoad = isSessionImageReference(source) && !existingUrl;
  useEffect(() => {
    if (!needsLoad || !loadSessionImage) return;
    const controller = new AbortController();
    let url: string | undefined;
    void loadSessionImage(source, controller.signal).then(blob => {
      if (!controller.signal.aborted) {
        url = URL.createObjectURL(blob);
        setResult({ source, url });
      }
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ source, url: null });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [source, needsLoad, loadSessionImage, attempt]);
  let url: string | null | undefined = existingUrl ?? source;
  if (needsLoad) url = loadSessionImage ? (result?.source === source ? result.url : undefined) : null;
  return { url, retry: () => { setResult(undefined); setAttempt(value => value + 1); } };
}

function ImagePreview({ image, index, images }: { image: { src: string; alt?: string }; index: number; images?: Array<{ src: string; alt?: string }> }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const { url, retry } = useSessionImageUrl(image.src);
  useEffect(() => setFailed(false), [url]);
  const alt = image.alt ?? `Image ${index + 1}`;
  if (!isPreviewableSessionImage(image.src) || url === null || failed) return <span class="cli-image-unavailable" role="status">Image preview unavailable.{isPreviewableSessionImage(image.src) ? <button type="button" onClick={() => { setFailed(false); retry(); }}>Retry image</button> : null}</span>;
  if (!url) return <span class="cli-image-unavailable" role="status">Loading image…</span>;
  return <>
    <button type="button" class="cli-image-preview-trigger" aria-label={`Preview ${alt}`} onClick={() => setOpen(true)}>
      <img src={url} alt={alt} loading="lazy" onError={() => setFailed(true)} />
    </button>
    {open ? <ImageLightbox image={{ ...image, alt }} initialUrl={url} images={images} initialIndex={index} onClose={() => setOpen(false)} /> : null}
  </>;
}

export function ImageLightbox({ image: initialImage, initialUrl, images, initialIndex = 0, onClose }: { image: { src: string; alt?: string }; initialUrl?: string; images?: Array<{ src: string; alt?: string }>; initialIndex?: number; onClose: () => void }) {
  const sessionImages = useContext(SessionImagesContext);
  const gallery = [...new Map([...sessionImages, ...(images ?? []), initialImage].map(image => [image.src, image])).values()];
  const [selectedSrc, setSelectedSrc] = useState(initialImage.src || gallery[initialIndex]?.src);
  const index = Math.max(0, gallery.findIndex(image => image.src === selectedSrc));
  const [zoomSize, setZoomSize] = useState<{ width: number; height: number }>();
  const [gestureTransform, setGestureTransform] = useState({ scale: 1, x: 0, y: 0 });
  const zoomed = gestureTransform.scale > 1.01;
  const stageRef = useRef<HTMLDivElement>(null);
  const mouseGesture = useRef<{ id: number; clientX: number; clientY: number; x: number; y: number }>();
  const dragged = useRef(false);
  const touchGesture = useRef<{ distance: number; scale: number; x: number; y: number; clientX: number; clientY: number }>();
  const [imageReady, setImageReady] = useState(false);
  const preview = useRef<HTMLImageElement>(null);
  const toggleZoom = () => {
    if (zoomed) { setZoomSize(undefined); setGestureTransform({ scale: 1, x: 0, y: 0 }); return; }
    const element = preview.current;
    if (!element?.naturalWidth) return;
    setZoomSize({ width: element.clientWidth, height: element.clientHeight });
    setGestureTransform({ scale: 2, x: 0, y: 0 });
  };
  const touch = useRef<number>();
  const image = gallery[index] ?? initialImage;
  const { url } = useSessionImageUrl(image.src, image.src === initialImage.src ? initialUrl : undefined);
  const move = (delta: number) => { setSelectedSrc(gallery[(index + delta + gallery.length) % gallery.length]!.src); };
  useLayoutEffect(() => { setFailed(false); setImageReady(false); setZoomSize(undefined); setGestureTransform({ scale: 1, x: 0, y: 0 }); touchGesture.current = undefined; mouseGesture.current = undefined; dragged.current = false; }, [image.src]);
  const accessibility = useModalAccessibility(true, onClose);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !imageReady || failed) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault(); event.stopPropagation();
      if (!event.deltaY) return;
      const element = preview.current;
      if (!element) return;
      setZoomSize(current => current ?? { width: element.clientWidth, height: element.clientHeight });
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1);
      setGestureTransform(current => {
        const scale = Math.min(4, Math.max(1, current.scale * Math.exp(-delta * .002)));
        return { scale, x: scale > 1 ? current.x : 0, y: scale > 1 ? current.y : 0 };
      });
    };
    stage.addEventListener('wheel', wheel, { passive: false });
    return () => stage.removeEventListener('wheel', wheel);
  }, [image.src, imageReady, failed]);
  const alt = image.alt || "Image preview";
  return createPortal(
      <div ref={accessibility.modalRef} class="cli-image-lightbox" role="dialog" aria-modal="true" aria-label={alt} tabIndex={-1} onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); move(event.key === 'ArrowLeft' ? -1 : 1); } else accessibility.onKeyDown(event); }} onTouchStart={event => { touch.current = event.touches[0]?.clientX; }} onTouchEnd={event => { const end = event.changedTouches[0]?.clientX; if (!zoomed && touch.current !== undefined && end !== undefined && Math.abs(end - touch.current) > 50) move(end < touch.current ? 1 : -1); touch.current = undefined; }} onPointerDown={accessibility.onBackdropPointerDown} onMouseDown={accessibility.onBackdropMouseDown} onClick={accessibility.onBackdropClick}>
        <div class="cli-image-lightbox-toolbar"><span class="cli-image-lightbox-actions" role="group" aria-label="Image controls">{gallery.length > 1 ? <><button type="button" aria-label="Previous image" title="Previous image (Left arrow)" onClick={() => move(-1)}><Icon><path d="m14 5-7 7 7 7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></Icon></button><button type="button" aria-label="Next image" title="Next image (Right arrow)" onClick={() => move(1)}><Icon><path d="m10 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></Icon></button></> : null}{url ? <a href={url} download={`codex-image-${index + 1}`} aria-label="Download image" title="Download image"><Icon><path d="M12 3v11m0 0 4-4m-4 4-4-4M5 19h14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></Icon></a> : null}<button type="button" aria-label="Close image preview" title="Close image preview" onClick={onClose}><CloseIcon /></button></span></div>
        {failed || url === null ? <p role="alert">Image unavailable.</p> : !url ? <p role="status">Loading image…</p> : <div ref={stageRef} class={`cli-image-stage ${zoomed ? "is-zoomed" : ""}`} onTouchStart={event => {
          event.stopPropagation();
          const first = event.touches[0], second = event.touches[1];
          if (first && second) {
            const dx = second.clientX - first.clientX, dy = second.clientY - first.clientY;
            touchGesture.current = { distance: Math.hypot(dx, dy), scale: gestureTransform.scale, x: gestureTransform.x, y: gestureTransform.y, clientX: (first.clientX + second.clientX) / 2, clientY: (first.clientY + second.clientY) / 2 };
          } else if (first && gestureTransform.scale > 1) touchGesture.current = { distance: 0, scale: gestureTransform.scale, x: gestureTransform.x, y: gestureTransform.y, clientX: first.clientX, clientY: first.clientY };
        }} onTouchMove={event => {
          const gesture = touchGesture.current;
          if (!gesture) return;
          event.preventDefault(); event.stopPropagation();
          const first = event.touches[0], second = event.touches[1];
          if (first && second && gesture.distance > 0) {
            const dx = second.clientX - first.clientX, dy = second.clientY - first.clientY;
            const scale = Math.min(4, Math.max(1, gesture.scale * Math.hypot(dx, dy) / gesture.distance));
            if (!zoomSize && preview.current) setZoomSize({ width: preview.current.clientWidth, height: preview.current.clientHeight });
            setGestureTransform({ scale, x: scale > 1 ? gesture.x : 0, y: scale > 1 ? gesture.y : 0 });
          } else if (first && gesture.distance === 0) {
            setGestureTransform(current => ({ ...current, x: gesture.x + first.clientX - gesture.clientX, y: gesture.y + first.clientY - gesture.clientY }));
          }
        }} onTouchEnd={() => { touchGesture.current = undefined; }} onPointerDown={event => {
          dragged.current = false;
          if (event.pointerType === 'touch' || event.button !== 0 || !zoomed) { accessibility.onBackdropPointerDown(event); return; }
          event.preventDefault(); event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          mouseGesture.current = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: gestureTransform.x, y: gestureTransform.y };
        }} onPointerMove={event => {
          const gesture = mouseGesture.current;
          if (!gesture || gesture.id !== event.pointerId) return;
          event.preventDefault();
          const dx = event.clientX - gesture.clientX, dy = event.clientY - gesture.clientY;
          if (Math.abs(dx) + Math.abs(dy) > 3) dragged.current = true;
          setGestureTransform(current => ({ ...current, x: gesture.x + dx, y: gesture.y + dy }));
        }} onPointerUp={event => {
          if (mouseGesture.current?.id !== event.pointerId) return;
          mouseGesture.current = undefined;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        }} onPointerCancel={() => { mouseGesture.current = undefined; dragged.current = true; }} onLostPointerCapture={() => { mouseGesture.current = undefined; }} onMouseDown={accessibility.onBackdropMouseDown} onClick={event => { if (dragged.current) { dragged.current = false; event.stopPropagation(); return; } accessibility.onBackdropClick(event); }}><img draggable={false} ref={preview} key={url} src={url} alt={alt} style={{ ...(zoomed && zoomSize ? { width: `${zoomSize.width}px`, height: `${zoomSize.height}px` } : {}), transform: `translate3d(${gestureTransform.x}px, ${gestureTransform.y}px, 0) scale(${gestureTransform.scale})`, transformOrigin: 'center center' }} onLoad={() => setImageReady(true)} onError={() => setFailed(true)} onDblClick={toggleZoom} /></div>}
      </div>,
      document.body
    );
}

export function parseQuestionReply(text: string): Array<{ question: string; answer: string }> | undefined {
  const match = text.match(/^\s*<send_user_message_question_reply>\s*([\s\S]*?)\s*<\/send_user_message_question_reply>\s*$/);
  if (!match) return undefined;
  try {
    const value: unknown = JSON.parse(match[1]!);
    const rows = Array.isArray(value) ? value : [value];
    if (rows.length === 0) return undefined;
    const replies = rows.map((item: unknown) => {
      if (!item || typeof item !== "object") return undefined;
      const reply = item as Record<string, unknown>;
      if (typeof reply["question"] !== "string" || typeof reply["answer"] !== "string") return undefined;
      const question = reply["question"].trim();
      const answer = reply["answer"].trim();
      return question && answer ? { question, answer } : undefined;
    });
    return replies.every((reply) => reply !== undefined) ? replies as Array<{ question: string; answer: string }> : undefined;
  } catch {
    return undefined;
  }
}

export function isDownloadLink(link: Pick<HTMLAnchorElement, "hasAttribute" | "textContent">, href: string): boolean {
  if (link.hasAttribute("download")) return true;
  try {
    const url = new URL(href, typeof window === "undefined" ? "http://localhost/" : window.location.href);
    return /(?:^|[._-])(xlsx?|csv|zip|pdf|docx?|pptx?|json)(?:$|[?#])/i.test(url.pathname) || /download|export|report/i.test(`${url.pathname}${url.search} ${link.textContent ?? ""}`);
  } catch {
    return false;
  }
}

export function isInternalWorkspaceLink(href: string): boolean {
  try {
    const url = new URL(href);
    if (!["http:", "https:"].includes(url.protocol)) return false;
    return /^(?:localhost|[a-z\d.-]+\.localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(url.hostname);
  } catch {
    return false;
  }
}

type MarkdownFileLinks = { documentPath: string; projectPath?: string; download: (path: string) => void };

function MarkdownMessage({ text, onOpenFile, onFeedback, fileLinks }: { text: string; onOpenFile?: (path: string) => void; onFeedback?: (notice: DashboardNotice) => void; fileLinks?: MarkdownFileLinks }) {
  const inheritedFeedback = useContext(SessionFeedbackContext);
  const feedback = onFeedback ?? inheritedFeedback;
  const html = useMemo(() => markdownRenderer.render(text), [text]);
  const [preview, setPreview] = useState<{ src: string; alt?: string }>();
  const [copyNotice, setCopyNotice] = useState('');
  const [downloadStatus, setDownloadStatus] = useState('');
  const downloadPending = useRef(false);
  const markdownRoot = useRef<HTMLDivElement>(null);
  const links = useContext(SessionLinkContext);
  const { loadSessionImage } = links;
  const imageProject = fileLinks?.projectPath ?? links.projectPath;
  const imageDocument = fileLinks?.documentPath ?? "";
  useEffect(() => {
    const images = markdownRoot.current?.querySelectorAll<HTMLImageElement>('img[data-workspace-image]');
    if (!images?.length) return;
    const controller = new AbortController();
    const urls = new Set<string>();
    for (const image of images) {
      const reference = image.dataset['workspaceImage']!;
      const path = isSessionImageReference(reference) ? reference : workspaceDocumentLink(reference, imageDocument, imageProject);
      const status = image.nextElementSibling as HTMLElement;
      const unavailable = () => {
        image.hidden = true;
        status.hidden = false;
        status.textContent = image.alt ? `${image.alt} — Image preview unavailable.` : 'Image preview unavailable.';
      };
      image.hidden = true;
      image.removeAttribute('src');
      status.hidden = false;
      if (!path || !loadSessionImage) { unavailable(); continue; }
      status.textContent = 'Loading image…';
      void loadSessionImage(path, controller.signal).then(blob => {
        if (controller.signal.aborted) return;
        if (!blob.type.startsWith('image/')) { unavailable(); return; }
        const url = URL.createObjectURL(blob);
        urls.add(url);
        image.addEventListener('error', unavailable, { once: true, signal: controller.signal });
        image.src = url;
        image.hidden = false;
        status.hidden = true;
      }).catch(() => { if (!controller.signal.aborted) unavailable(); });
    }
    return () => {
      controller.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [html, imageProject, imageDocument, loadSessionImage]);
  const generatedFiles = links.privateWorkspace && !fileLinks ? generatedWorkspaceFiles(text) : [];
  const gallery = () => Array.from(markdownRoot.current?.querySelectorAll<HTMLImageElement>('img[src]:not([hidden])') ?? []).map(image => ({ src: image.getAttribute('src') || image.src, alt: image.alt }));
  const copyCode = async (event: JSX.TargetedMouseEvent<HTMLDivElement>): Promise<void> => {
    const file = (event.target as Element).closest<HTMLAnchorElement>('a[data-workspace-file]');
    if (file) {
      event.preventDefault();
      const path = file.dataset['workspaceFile']!;
      if (fileLinks) {
        const resolved = workspaceDocumentLink(path, fileLinks.documentPath, fileLinks.projectPath);
        if (!resolved) feedback?.({ level: 'warning', message: 'This link points outside the workspace project.' });
        else if (file.hasAttribute('data-workspace-download')) fileLinks.download(resolved);
        else onOpenFile?.(resolved);
        return;
      }
      if (links.confirmOutsideFile?.(path)) return;
      if (file.hasAttribute?.('data-workspace-download') || isWorkspaceDownloadPath(path)) {
        if (downloadPending.current) return;
        downloadPending.current = true;
        const name = path.split('/').at(-1) || 'file';
        setDownloadStatus(`Preparing ${name} for download…`);
        links.onDownloadStart?.();
        try {
          const saved = await links.downloadFile(path, (received, total) => {
            const percent = total ? Math.floor(received / total * 100) : 100;
            setDownloadStatus(`Downloading ${name} · ${percent}%`);
          });
          setDownloadStatus(saved ? `Download started · ${name}` : `Download failed · ${name}. Retry the link.`);
        } catch (error) {
          const status = `Download failed · ${error instanceof Error ? error.message : String(error)}`;
          setDownloadStatus(status);
          feedback?.({ level: 'error', message: status });
        } finally { downloadPending.current = false; }
      }
      else if (onOpenFile) onOpenFile(path);
      else feedback?.({ level: 'warning', message: 'Open this conversation in its workspace to view this file.' });
      return;
    }
    const link = (event.target as Element).closest<HTMLAnchorElement>("a[href]");
    if (link) {
      event.preventDefault();
      const fragment = fileLinks ? link.getAttribute('href') : undefined;
      if (fragment?.startsWith('#')) {
        let id = fragment.slice(1);
        try { id = decodeURIComponent(id); } catch { /* Match the literal fragment. */ }
        const heading = Array.from(markdownRoot.current?.querySelectorAll('h1,h2,h3,h4,h5,h6') ?? []).find(element =>
          element.id === id || (element.textContent ?? '').trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-') === id);
        if (heading) heading.scrollIntoView({ block: 'start' });
        else feedback?.({ level: 'warning', message: 'This heading could not be found in the file.' });
        return;
      }
      const href = link.href;
      if (isDownloadLink(link, href)) links.download(href);
      else if (isInternalWorkspaceLink(href) || link.getAttribute('title') === 'workspace-browser' || links.browserNeeded?.(href)) links.openInternal(href);
      else links.external(href);
      return;
    }
    if (event.target instanceof HTMLImageElement) {
      event.preventDefault();
      setPreview({ src: event.target.getAttribute('src') || event.target.src, alt: event.target.alt });
      return;
    }
    const inlineButton = (event.target as Element).closest<HTMLButtonElement>(".cli-inline-code-copy");
    const button = inlineButton ?? (event.target as Element).closest<HTMLButtonElement>(".cli-code-copy");
    if (!button || button.disabled) return;
    const code = inlineButton ? button.querySelector('code') : button.parentElement?.querySelector("pre code");
    if (!code) return;
    button.disabled = true;
    setCopyNotice('');
    try {
      await copyWorkspaceText(code.textContent ?? "");
      if (inlineButton) return;
      button.title = "Copied";
      setCopyNotice('Copied code.');
      window.setTimeout(() => {
        if (!button.isConnected) return;
        button.title = "Copy code";
      }, 1500);
    } catch {
      if (inlineButton) return;
      setCopyNotice('Code could not be copied. Select the code and copy it manually.');
      feedback?.({ level: 'error', message: "Code could not be copied. Select the code and copy it manually." });
    } finally {
      button.disabled = false;
    }
  };
  return <><div ref={markdownRoot} class="cli-message-markdown" onClick={(event) => void copyCode(event)} onKeyDown={(event) => { if (event.target instanceof HTMLImageElement && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); setPreview({ src: event.target.getAttribute('src') || event.target.src, alt: event.target.alt }); } }} dangerouslySetInnerHTML={{ __html: html }} />{downloadStatus ? <p class="cli-file-download-status" role="status" aria-live="polite">{downloadStatus}</p> : null}{generatedFiles.length ? <GeneratedFilesCard files={generatedFiles} connected={links.connected !== false} onOpen={onOpenFile} onDownload={links.downloadFile} /> : null}<span class="sr-only" role="status">{copyNotice}</span>{preview ? <ImageLightbox image={preview} images={gallery()} initialIndex={Math.max(0, gallery().findIndex(image => image.src === preview.src))} onClose={() => setPreview(undefined)} /> : null}</>;
}

function isWorkspaceDownloadPath(path: string): boolean {
  return /\.(?:zip|vsix|pdf|docx?|xlsx?|pptx?|csv|json|tar|gz|7z|rar|png|jpe?g|gif|webp|mp3|mp4)$/i.test(path.split(/[?#]/, 1)[0]!);
}

export function splitMessageParagraphs(text: string): string[] {
  return text.replace(/\r\n/g, "\n").split(/\n{2,}/).filter((paragraph) => paragraph.length > 0);
}

export function TurnCopyButton({ text, label = "Copy assistant turn", onActionFeedback }: { text: string; label?: string; onActionFeedback?: (notice: DashboardNotice) => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async (): Promise<void> => {
    try {
      await copyWorkspaceText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      onActionFeedback?.({ level: "error", message: "Response could not be copied." });
    }
  };
  return <button type="button" class="cli-turn-copy" aria-label={copied ? "Copied" : label} title={copied ? "Copied" : label} onClick={() => void copy()}>{copied ? <CheckIcon /> : <CopyIcon />}</button>;
}

function CopySnippet({ text, label = "Copy code" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async (): Promise<void> => {
    try {
      await copyWorkspaceText(text);
      setState("copied");
      window.setTimeout(() => setState("idle"), 1200);
    } catch {
      setState("failed");
    }
  };
  return <button type="button" class="cli-code-copy cli-code-copy-float" aria-label={state === "copied" ? "Copied" : state === "failed" ? `${label} failed. Select and copy manually, or retry.` : label} title={state === "failed" ? "Copy failed. Select and copy manually, or retry." : state === "copied" ? "Copied" : label} onClick={() => void copy()}>{state === "copied" ? <CheckIcon /> : state === "failed" ? <WarningIcon /> : <CopyIcon />}</button>;
}

function ActivityCode({ text, label, copyLabel }: { text: string; label: string; copyLabel?: string }) {
  const formatted = useMemo(() => label === "Arguments" ? formatActivityArguments(text) : formatActivityCode(text), [label, text]);
  return <div class="cli-code-surface"><div class="cli-code-surface-head"><strong>{label}</strong><CopySnippet text={text} label={copyLabel} /></div><pre tabIndex={0} aria-label={label}><code>{formatted || 'No output.'}</code></pre></div>;
}

function sessionErrorDiagnostics(message: DashboardCliSessionMessage): string {
  return [...new Set([message.text, message.result, message.debug].filter(Boolean))].join('\n\n');
}

function sessionNotice(label: JSX.Element | string, diagnostics?: string, className = 'cli-capacity-notice') {
  return <div class={className} role={className.includes('is-error') ? 'alert' : undefined}>{typeof label === 'string' ? <span role="status" title={label}>{label}</span> : label}{diagnostics ? <details class="cli-debug-details"><summary aria-label="Show diagnostics" title="Show diagnostics">Debug details</summary><ActivityCode text={diagnostics} label="Debug details" copyLabel="Copy debug details" /></details> : null}</div>;
}

function isCapacityMessage(message: DashboardCliSessionMessage): boolean {
  return message.kind !== 'command' && (message.kind === 'error' || message.status === 'failed' || message.status === 'interrupted' || /^(?:Used )?Session warning$/i.test(message.title ?? '')) && isCodexCapacityInterruption([message.text, message.result, message.kind === 'error' ? message.debug : undefined].filter(Boolean).join(' '));
}

export function isInlineSessionNotice(message: DashboardCliSessionMessage): boolean {
  return isCapacityMessage(message) || message.kind === 'error' && (message.status === 'inProgress' || message.title === 'Retry attempt');
}

function ActivityMessage({ message, onOpenFile, onOpenReviews }: { message: DashboardCliSessionMessage; onOpenFile?: (filePath: string) => void; onOpenReviews?: (filePath?: string) => void }) {
  const privateWorkspace = useContext(PrivateWorkspaceContext);
  const quotaRecoveryMessageId = useContext(SessionQuotaRecoveryContext);
  const page = useContext(SessionPageContext);
  const openAgent = useContext(SessionAgentContext);
  const agentIds = useMemo(() => messageAgentIds(message), [message]);
  const images = uniqueMessageImages(message);
  const [imageExpanded, setImageExpanded] = useState(false);
  const agentLink = Boolean(openAgent && (agentIds.length || message.kind === 'collaboration'));
  const agentLabel = agentIds.length === 1 ? `${openAgent?.names[agentIds[0]!] || 'Agent'} conversation` : 'agent list';
  const running = message.status === "inProgress";
  const failed = message.status === "failed" || message.kind === "error";
  const capacity = isCapacityMessage(message);
  const retrying = message.kind === 'error' && running;
  if (message.kind === 'model-change') return <div class="cli-model-change" role="status"><span aria-hidden="true">◇</span><span>{message.text}</span></div>;
  if (capacity || retrying || (message.kind === 'error' && message.title === 'Retry attempt')) {
    const attempt = /^Reconnecting(?:\.\.\.)?\s+(\d{1,3})\/(\d{1,3})$/i.exec(message.text.trim());
    const delay = /\bretry(?:ing)?(?:\s+request)?\s+(?:in|after)\s+(\d+(?:\.\d+)?)\s*(?:seconds?|s)\b/i.exec(message.text);
    const seconds = delay && Number(delay[1]);
    let retryLabel = retrying ? 'Retrying…' : 'Retry attempt';
    if (attempt) retryLabel = `Reconnecting ${attempt[1]}/${attempt[2]}`;
    else if (retrying && seconds && seconds > 0 && seconds <= 86400) retryLabel = `Retrying · ${seconds}s delay`;
    const label = <span class={capacity ? 'is-error' : undefined} role="status" title={capacity ? "Selected model is at capacity. Please try a different model." : message.text || undefined}>{capacity ? `Model at capacity${retrying ? ` · ${retryLabel}` : ''}` : retryLabel}</span>;
    return sessionNotice(label, capacity || privateWorkspace ? undefined : message.debug);
  }
  if (message.id === quotaRecoveryMessageId) return null;
  if (message.kind === 'error') return sessionNotice(<span class="is-error" title={message.text}>{sessionFailureMessage(message.text, page) || 'The activity could not be completed.'}</span>, privateWorkspace ? undefined : sessionErrorDiagnostics(message), 'cli-error-notice is-error');
  const plan = messageSessionPlan(message);
  if (plan) return <SessionPlanChecklist compact={!!privateWorkspace} plan={plan} status={message.status} />;
  return <details class={`cli-activity is-${message.kind} ${running ? "is-running" : ""} ${failed ? "is-failed" : ""}`}
    onToggle={message.kind === 'image' ? event => setImageExpanded(event.currentTarget.open) : undefined}>
    <summary class={agentLink ? 'cli-agent-activity-link' : undefined} title={[agentLink ? `Open ${agentLabel}` : message.command ?? message.title, message.cwd, formatTime(message.timestamp)].filter(Boolean).join(" · ")} onClick={event => { if (agentLink) { event.preventDefault(); openAgent!.open(agentIds.length === 1 ? agentIds[0] : undefined); } }}>
      <span class="cli-activity-icon"><ActivityGlyph kind={message.kind} /></span>
      <span class="cli-activity-heading"><strong>{agentActivityLabel(message, openAgent?.names ?? {}) ?? activityLabel(privateWorkspace && message.kind === 'command' ? {...message, command:userCommandSummary(message.command ?? message.text)} : message)}</strong>{running && message.toolProgress ? <span class="cli-tool-progress" role="status" title={message.toolProgress}>{message.toolProgress}</span> : <small>{activityMeta(message)}</small>}</span>
      <span class={`cli-activity-status is-${message.status ?? "completed"}`}>{running ? <i /> : capacity ? "Capacity" : failed ? "Failed" : message.status === "declined" ? "Declined" : message.status === "interrupted" ? "Interrupted" : message.status === "unknown" ? "Unknown" : <CheckIcon />}</span>
      {agentLink ? <button type="button" class="cli-agent-detail-toggle" aria-label={`${message.title || 'Agent activity'} details`} title="Expand activity details" onClick={event => { event.preventDefault(); event.stopPropagation(); const details = event.currentTarget.closest('details'); if (details) details.open = !details.open; }}><ChevronIcon /></button> : <ChevronIcon />}
    </summary>
    <div class="cli-activity-body">
      {message.kind === "command" ? <>
        <div class="cli-code-surface cli-command-surface"><div class="cli-code-surface-head"><span title={message.cwd}>Shell{message.cwd ? ` · ${message.cwd}` : ""}</span><CopySnippet text={[message.command ?? message.text, message.output].filter(Boolean).join("\n\n")} label="Copy command and output" /></div><pre class="cli-activity-output" tabIndex={0} aria-label="Command output"><code><span class="cli-command-line">$ {message.command ?? message.text}{"\n"}</span>{message.output?.trim() ? formatActivityCode(message.output) : running ? "Waiting for command output…" : "No command output."}</code></pre></div>
      </> : message.kind === "file-change" ? <FileChangeDetails changes={message.changes ?? []} onOpenFile={onOpenFile} onOpenReviews={onOpenReviews} /> : message.kind === "tool-call" ? <>
        {privateWorkspace ? <div class={`cli-activity-copy cli-human-summary ${failed ? 'is-error' : ''}`}>{userToolSummary(message)}</div> : null}
        {message.text !== message.result && (!privateWorkspace || message.text !== userToolSummary(message) && message.text !== message.title) ? <div class="cli-activity-copy cli-human-summary">{message.text}</div> : null}
        {message.arguments ? <div class="cli-activity-result"><ActivityCode text={message.arguments} label="Arguments" /></div> : null}
        {message.result ? <div class={`cli-activity-result ${failed ? "is-error" : ""}`}><ActivityCode text={message.result} label={failed ? "Error" : "Result"} copyLabel={failed ? "Copy error" : "Copy result"} /></div> : null}
        {!privateWorkspace && message.debug ? <details class="cli-debug-details"><summary>Debug details</summary><ActivityCode text={message.debug} label="Debug details" copyLabel="Copy debug details" /></details> : null}
      </> : message.kind === "image" && imageExpanded ? <>
        <div class="cli-activity-copy">{message.text}</div>
        {images.length ? <div class="cli-session-images cli-activity-images">{images.map((image, index) => <ImagePreview key={`${image.src}-${index}`} image={image} index={index} images={images} />)}</div>
          : !running ? <p class="cli-image-unavailable" role="status">Image preview unavailable.</p> : null}
      </> : message.kind !== "image" ? <ActivityDetail message={message} /> : null}
    </div>
  </details>;
}

/**
 * Every persisted Codex activity kind gets a concrete detail surface.  The
 * summary row remains compact, while the expanded body preserves the useful
 * context that otherwise used to fall through to an unlabelled text blob.
 */
function ActivityDetail({ message }: { message: DashboardCliSessionMessage }) {
  const page = useContext(SessionPageContext);
  switch (message.kind) {
    case "reasoning":
      return <div class="cli-activity-copy cli-activity-detail cli-activity-reasoning"><strong>Thinking</strong><span>{message.text || "Codex is reasoning about the next step."}</span></div>;
    case "plan":
      return <div class="cli-activity-copy cli-activity-detail cli-activity-plan"><strong>Plan</strong><MarkdownMessage text={message.text || "Codex prepared a plan."} /></div>;
    case "collaboration":
      return <div class="cli-activity-copy cli-activity-detail cli-activity-collaboration"><strong>{message.subtitle || "Agent activity"}</strong><MarkdownMessage text={message.text || "An agent contributed to this turn."} />{message.result ? <ActivityCode text={message.result} label="Agent status" copyLabel="Copy agent status" /> : null}</div>;
    case "web-search":
      return <div class="cli-activity-detail cli-activity-search"><div class="cli-search-query"><strong>Search query</strong><code>{message.text || "Web search"}</code></div>{message.result ? <div class="cli-search-results"><div class="cli-search-results-head"><strong>Search results</strong><CopySnippet text={message.result} label="Copy search results" /></div><div class="cli-search-results-content" tabIndex={0} role="region" aria-label="Search results"><MarkdownMessage text={message.result} /></div></div> : null}</div>;
    case "review":
      return <div class="cli-activity-copy cli-activity-detail cli-activity-review"><strong>Code review</strong><MarkdownMessage text={message.text || "Codex reviewed the current changes."} /></div>;
    case "compaction":
      return <div class="cli-activity-copy cli-activity-detail cli-activity-compaction"><strong>{message.status === "inProgress" ? "Compacting context" : "Context compacted"}</strong><span>{message.text || (message.status === "inProgress" ? "Codex is condensing earlier context before continuing." : "Codex condensed earlier context to continue working.")}</span></div>;
    case "error":
      return <div class="cli-activity-copy cli-activity-detail cli-activity-error"><strong>{isSessionConnectionFailure(message.text) ? 'Connection Interrupted' : 'Failed'}</strong><span>{sessionFailureMessage(message.text, page) || 'The activity could not be completed.'}</span></div>;
    default:
      return <div class="cli-activity-copy cli-activity-detail"><span>{message.text}</span></div>;
  }
}

function FileChangeDetails({ changes, onOpenFile, onOpenReviews }: { changes: NonNullable<DashboardCliSessionMessage["changes"]>; onOpenFile?: (filePath: string) => void; onOpenReviews?: (filePath?: string) => void }) {
  if (changes.length === 0) return <div class="cli-activity-copy">File changes are being prepared…</div>;
  return <div class="cli-file-change-list">{changes.map((change) => {
    const label = /^(?:add|added|create|created)$/i.test(change.kind) ? 'Created' : /^(?:update|updated|edit|edited|modify|modified)$/i.test(change.kind) ? 'Edited' : /^(?:delete|deleted|remove|removed)$/i.test(change.kind) ? 'Deleted' : capitalize(change.kind);
    return <details key={`${change.path}-${change.kind}`}>
    <summary><span><FileIcon /><strong title={`${label} ${change.path}`}>{label} {change.path}</strong></span><button type="button" disabled={!onOpenFile} onClick={(event) => { event.preventDefault(); onOpenFile?.(change.path); }}>Open</button><button type="button" disabled={!onOpenReviews} onClick={(event) => { event.preventDefault(); onOpenReviews?.(change.path); }}>Review</button><ChevronIcon /></summary>
    {change.diff ? <DiffPreview diff={change.diff} /> : <div class="cli-activity-copy">No diff details were recorded.</div>}
  </details>; })}</div>;
}

function EnvironmentSection(props: { title: string; label?: string; className?: string; defaultExpanded?: boolean; children: ComponentChildren }) {
  const owner = document.documentElement.dataset['dashboardUser'];
  const storageKey = `codexManager.environmentSection.v1:${owner ?? ''}:${props.title}`;
  const [expanded, setExpanded] = useState(() => {
    try { const saved = localStorage.getItem(storageKey); return saved === 'true' ? true : saved === 'false' ? false : props.defaultExpanded === true; }
    catch { return props.defaultExpanded === true; }
  });
  const [saveFailed, setSaveFailed] = useState(false);
  return <>
    <details class={`cli-environment-section${props.className ? ` ${props.className}` : ''}`} aria-label={props.label} open={expanded} onToggle={event => {
      const next = event.currentTarget.open;
      setExpanded(next);
      try { localStorage.setItem(storageKey, String(next)); setSaveFailed(false); }
      catch { setSaveFailed(true); }
    }}>
      <summary><h3>{props.title}</h3><ChevronIcon /></summary>{props.children}
    </details>
    {saveFailed ? <p role="status">The {props.title} preference could not be saved. Browser storage is unavailable.</p> : null}
  </>;
}

function sessionPermissionSummary(mode?: DashboardCliSandboxMode, profile?: string): string | undefined {
  if (profile && !profile.startsWith(':')) return profile;
  if (mode === 'read-only' || profile === ':read-only') return 'Read only';
  if (mode === 'workspace-write' || profile === ':workspace') return 'Workspace write';
  if (mode === 'danger-full-access' || profile === ':danger-full-access') return 'Full access';
  return undefined;
}

export function WorkspaceEnvironmentView(props: {
  presentation?:PublicOfficePresentation;
  officeFeatures?: string[];
  hideTerminal?: boolean;
  standalone?: boolean;
  liveState?: DashboardCodexSessionLiveState;
  environment?: DashboardWorkspaceEnvironment; session?: DashboardCliSessionSummary; projectPath?: string;
  targetDeviceId?: string;
  systemName: string;
  systemInfoEnabled?: boolean;
  systemStatus?: import("../../src/domain/systemStatus").SystemStatus;
  autoResumeEnabled: boolean;
  connected: boolean; loading: boolean; terminals: DashboardWorkspaceTerminalInfo[]; agents: DashboardCliSessionSummary[];
  editedFiles: number; dirtyFiles: number;
  artifactPaths?: string[];
  onOpenArtifact?: (path: string) => void;
  approvalPolicy?: string;
  onApprovalChange?: (enabled: boolean) => void;
  onRefresh: () => void; onOpen: (tab: WorkspaceToolTab, path?: string) => void;
}) {
  const presentation=props.presentation??DEFAULT_OFFICE_PRESENTATION;
  const environment = props.environment;
  const runningAgents = props.agents.filter(agent => agent.status === 'running').length;
  const unknownAgents = props.agents.filter(agent => agent.status === 'unknown').length;
  const projectTerminals = props.terminals.filter(terminal => terminal.cwd && props.projectPath && canonicalWebPath(terminal.cwd) === canonicalWebPath(props.projectPath));
  const detail = (label: string, value?: string | number) => <div><dt>{label}</dt><dd title={String(value ?? '')}>{value ?? 'Unavailable'}</dd></div>;
  const iconDetail = (label: string, value: string | number | undefined, icon: ComponentChildren) => <div title={`${label}: ${value ?? 'Unavailable'}`}><dt class="sr-only">{label}</dt><dd><span class="cli-information-icon" aria-hidden="true">{icon}</span><span>{value ?? 'Unavailable'}</span></dd></div>;
  const liveStateCurrent = isCliLiveStateCurrent(props.session, props.liveState);
  const displayRunning = liveStateCurrent ? isCliTurnActive(props.liveState) : props.session?.status === 'running';
  const waitingForCapacity = displayRunning && (props.session?.responseRetry?.capacity === true ||
    liveStateCurrent && props.liveState?.messages.some(isCapacityMessage));
  const activity = waitingForCapacity ? 'Waiting for capacity' : displayRunning ? 'Running' : props.session?.interrupted ? 'Interrupted' : 'Ready';
  const runningInStandalone = props.standalone === true && props.session?.runningBy === 'Codex Manager' &&
    liveStateCurrent && displayRunning;
  const surface = runningInStandalone ? 'App Server' : props.session?.sessionSurface === 'desktop' ? 'ChatGPT'
    : props.session?.sessionSurface === 'vscode' ? 'VS Code Extension'
    : props.session?.sessionSurface === 'cli' ? 'CLI'
    : props.session?.sessionSurface === 'app-server' ? 'App Server' : undefined;
  const permissions = sessionPermissionSummary(props.session?.access?.mode ?? props.session?.sandboxMode, props.session?.access?.profile);
  const approvalPolicy = props.approvalPolicy ?? props.session?.access?.approvalPolicy;
  const autoApprove = approvalPolicy === 'never' ? 'On' : approvalPolicy ? 'Off' : 'Unknown';
  const artifacts = props.session ? props.artifactPaths ?? [] : [];
  const usage=props.liveState?.tokenUsage??props.session?.tokenUsage,context=cliContextUsage(usage);
  const contextSummary=context?<section class="environment-context" aria-label="Context usage"><header><span>Context</span><strong>{context.percent}% used</strong></header><progress aria-label="Context used" max={context.limit} value={context.used}/><small>{formatTokenCount(context.used)} / {formatTokenCount(context.limit)} tokens</small></section>:null;
  if (props.officeFeatures) return <section class="cli-inspector-view cli-environment-view user-environment compact-environment" aria-label="Environment"><div class="cli-inspector-body">
    <header class="environment-identity"><EmptyFolderIcon/><strong>{environment?.projectName === 'My workspace' ? 'My Workspace' : environment?.projectName || 'My Workspace'}</strong><span>{props.connected?'Connected':'Offline'}</span></header>
    {props.editedFiles||props.dirtyFiles?<section class="environment-changes" aria-label="Workspace changes"><header>Changes</header><button type="button" disabled={!props.officeFeatures.includes('files')} onClick={()=>props.onOpen('files')}><FileIcon/><span>{props.editedFiles} changed {props.editedFiles===1?'file':'files'}{props.dirtyFiles?` ? ${props.dirtyFiles} unsaved`:''}</span><ChevronIcon/></button></section>:null}
    {contextSummary}
    <nav class="environment-tools" aria-label="Workspace tools">{props.officeFeatures.includes('files')?<button type="button" onClick={()=>props.onOpen('files')}><FileIcon/><span>Files</span><ChevronIcon/></button>:null}{props.officeFeatures.includes('browser')?<button type="button" onClick={()=>props.onOpen('browser')}><BrowserIcon/><span>Browser</span><ChevronIcon/></button>:null}{props.officeFeatures.includes('git')?<button type="button" onClick={()=>props.onOpen('git')}><WorkspaceToolIcon kind="branch"/><span>Git</span><ChevronIcon/></button>:null}</nav>
    {props.session?<EnvironmentSection key="Conversation" title="Conversation"><dl>{detail('Title',props.session.title)}{detail('Activity',props.session.queueEnabled?'Queued':displayRunning?'Working':props.session.interrupted?'Interrupted':'Available')}{props.session.model?detail('Model',props.session.modelProfile?presentation.profileLabels[props.session.modelProfile]:presentation.assistantName):null}{props.session.reasoningEffort?detail('Thinking',presentation.thinkingLabels[props.session.reasoningEffort]??presentation.thinkingLabels['auto']):null}{props.session.queuePosition?detail('Queue position',props.session.queuePosition):null}{props.session.updatedAt?detail('Updated',new Date(props.session.updatedAt).toLocaleString()):null}</dl></EnvironmentSection>:null}
    {usage?<EnvironmentSection key="Session usage" title="Session usage"><LiveTurnDetails usage={usage}/></EnvironmentSection>:null}
  </div></section>;
  return <section class="cli-inspector-view cli-environment-view cli-information-view" aria-label="Information" aria-busy={props.loading}>
    <div class="cli-inspector-body">
      {environment?.warning ? <p role="status">{environment.warning}</p> : null}
      <section class="cli-information-summary" aria-label="System and session information">
        <EnvironmentSection title="System" label="System information" className="cli-information-group" defaultExpanded>
        <SystemStatusRows peer={{ id: 'environment-system', name: props.systemName, connected: props.connected, systemStatus: props.systemStatus }} connected={props.connected} />
        <dl>{iconDetail('System', props.systemName, <PanelIcon />)}{iconDetail('Connection', props.connected ? 'Connected' : 'Offline · saved view', <StatusIcon kind="network" />)}{iconDetail('Folder', props.projectPath || 'No project selected', <EmptyFolderIcon />)}{environment?.availability ? iconDetail('Folder status', environment.availability === 'missing' ? 'Missing on this system' : 'Unavailable on this system', <WarningIcon />) : null}</dl></EnvironmentSection>
        <EnvironmentSection title="Session" label="Session information" className="cli-information-group" defaultExpanded><dl>
          {iconDetail('Status', !props.session ? 'No session selected' : props.session.archived ? 'Archived' : props.session.status === 'unknown' && !liveStateCurrent ? 'Not verified' : activity, <WorkspaceToolIcon kind="play" />)}
          {iconDetail('Model', props.session?.model, <SparkIcon />)}{iconDetail('Reasoning', props.session?.reasoningEffort, <ReasoningIcon />)}{iconDetail('Surface', surface, <CodexSessionIcon />)}{iconDetail('Updated', props.session?.updatedAt ? formatTime(props.session.updatedAt) : undefined, <StatusIcon kind="uptime" />)}{iconDetail('Goal', props.session?.goal?.status ?? 'None', <GoalIcon />)}{iconDetail('Auto Resume', props.autoResumeEnabled ? 'Enabled' : 'Disabled', <AutoResumeIcon enabled={props.autoResumeEnabled} goal={!!props.session?.goal} />)}{iconDetail('Queue', props.session?.queueEnabled ? `Priority ${props.session.queuePriority ?? 3}` : 'Not queued', <QueueIcon />)}
          {props.session ? iconDetail('Permissions', permissions, <ShieldIcon />) : null}
          {props.session ? <div><dt>Auto approve</dt><dd><label class="cli-approval-control">
            <input type="checkbox" aria-label="Session auto approve" checked={autoApprove === 'On'} disabled={!props.onApprovalChange || props.session.archived} onChange={event => props.onApprovalChange?.(event.currentTarget.checked)} />
            <span>{autoApprove}</span>
          </label></dd></div> : null}
        </dl></EnvironmentSection>
        <EnvironmentSection title="Repository" label="Repository information" className="cli-information-group" defaultExpanded><dl>
          {iconDetail('Repository', environment?.availability ? 'Not verified' : environment ? environment.isGitRepository ? 'Git' : 'No Git repository' : props.loading ? 'Loading…' : 'Not verified', <WorkspaceToolIcon kind="branch" />)}
          {environment?.isGitRepository && !environment.availability ? <>{iconDetail('Branch', environment.branch, <WorkspaceToolIcon kind="branch" />)}{iconDetail('Tracking', environment.upstream ?? 'No upstream', <LinkIcon />)}{iconDetail('Changes', environment.changes, <PencilIcon />)}{iconDetail('Ahead / behind', `${environment.ahead} / ${environment.behind}`, <ForkIcon />)}</> : null}
        </dl></EnvironmentSection>
      </section>
      {artifacts.length ? <EnvironmentSection title={`Artifacts (${artifacts.length})`} label="Session artifacts" defaultExpanded>
        <div class="cli-inspector-shortcuts">{artifacts.map(path => <button type="button" key={path} title={path} onClick={() => props.onOpenArtifact?.(path)}>
          <FileIcon /><span>{path}</span>
        </button>)}</div>
      </EnvironmentSection> : null}
      <EnvironmentSection key="Tools overview" title="Tools overview"><div class="cli-inspector-shortcuts"><button type="button" aria-label="Open Git" disabled={Boolean(environment?.availability)} onClick={() => props.onOpen('git')}><WorkspaceToolIcon kind="branch" /><span>Git</span><small>{environment?.availability ? 'Folder unavailable' : environment ? environment.isGitRepository ? `${environment.changes} changed` : 'No repository' : 'Not verified'}</small></button><button type="button" disabled={Boolean(environment?.availability)} onClick={() => props.onOpen('files')}><FileIcon /><span>Files</span><small>{props.editedFiles} recorded edits{props.dirtyFiles ? ` · ${props.dirtyFiles} unsaved` : ''}</small></button>{!props.hideTerminal ? <button type="button" disabled={Boolean(environment?.availability)} onClick={() => props.onOpen('terminal')}><TerminalIcon /><span>Terminals</span><small>{projectTerminals.length} project · {props.terminals.length} observed</small></button> : null}<button type="button" onClick={() => props.onOpen('agents')}><WorkspaceToolIcon kind="agents" /><span>Agents</span><small>{props.agents.length} recorded · {runningAgents} running{unknownAgents ? ` · ${unknownAgents} unknown` : ''}</small></button><button type="button" onClick={() => props.onOpen('reviews')}><ReviewIcon /><span>Reviews</span><small>{props.editedFiles} recorded files</small></button></div></EnvironmentSection>
      {props.agents.length ? <EnvironmentSection key="Agents" title="Agents"><div class="cli-inspector-shortcuts">{props.agents.slice(0, 3).map(agent => <button type="button" key={cliSessionTargetKey(agent)} title={agent.title} onClick={() => props.onOpen('agents', agent.id)}><WorkspaceToolIcon kind="agents" /><span>{agent.agentName ? presentAgentName(agent.agentName) : agent.title}</span><small>{agent.status === 'running' ? 'Running' : agent.status === 'unknown' ? 'Not verified' : 'Ready'}</small></button>)}{props.agents.length > 3 ? <button type="button" onClick={() => props.onOpen('agents')}>View all {props.agents.length} agents</button> : null}</div></EnvironmentSection> : null}
      <EnvironmentSection key="Session usage" title="Session usage" label="Session usage details">{props.liveState?.tokenUsage || props.session?.tokenUsage || props.liveState?.rateLimits ? <LiveTurnDetails state={props.liveState} usage={props.liveState?.tokenUsage ?? props.session?.tokenUsage} /> : <p class="settings-note">Usage has not been reported for this session.</p>}</EnvironmentSection>
    </div>
  </section>;
}

export type ConsolidatedSessionItem = DashboardCliSessionMessage | {
  id: string;
  messages: DashboardCliSessionMessage[];
};

export function getCompletedTurnCopyText(messages: DashboardCliSessionMessage[], currentTurnRunning = false): Map<string, string> {
  const completed = new Map<string, string>();
  let assistantTexts: string[] = [];
  let lastAssistantMessageId: string | undefined;
  const completeTurn = (): void => {
    if (lastAssistantMessageId && assistantTexts.length > 0) completed.set(lastAssistantMessageId, assistantTexts.join("\n\n"));
    assistantTexts = [];
    lastAssistantMessageId = undefined;
  };
  for (const message of messages) {
    if (message.role === "user" && isPlainSessionMessage(message)) completeTurn();
    else if (message.role === "assistant" && isPlainSessionMessage(message) && message.text.trim()) {
      assistantTexts.push(message.text.trim());
      lastAssistantMessageId = message.id;
    }
  }
  if (!currentTurnRunning) completeTurn();
  return completed;
}

export function consolidateSessionMessages(messages: DashboardCliSessionMessage[], preserveThinking=false): ConsolidatedSessionItem[] {
  const result: ConsolidatedSessionItem[] = [];
  let turn: DashboardCliSessionMessage[] = [];
  const flushTurn = (): void => {
    const latestThinking = turn.length - 1 - [...turn].reverse().findIndex((message) => message.kind === "reasoning");
    let adjacent: DashboardCliSessionMessage[] = [];
    const flushGroup = (): void => {
      if (adjacent.length) result.push({ id: `activity-group-${adjacent[0]!.id}`, messages: adjacent });
      adjacent = [];
    };
    turn.forEach((message, index) => {
      if (messageSessionPlan(message) && turn.slice(index + 1).some(later => messageSessionPlan(later))) return;
      if (!preserveThinking && message.kind === "reasoning" && index !== latestThinking) return;
      if (isGroupableTurnActivity(message) && message.status !== "inProgress") {
        adjacent.push(message);
      } else {
        flushGroup();
        result.push(message);
      }
    });
    flushGroup();
    turn = [];
  };
  for (const message of messages) {
    if (isPlainSessionMessage(message) && message.role === "user") {
      flushTurn();
      result.push(message);
    } else turn.push(message);
  }
  flushTurn();
  return result;
}

type CompletedTranscriptTurn = { id: string; items: ConsolidatedSessionItem[]; answer: DashboardCliSessionMessage; startedAt?: string };

export function groupCompletedTurns(items: ConsolidatedSessionItem[], running: boolean): Array<ConsolidatedSessionItem | CompletedTranscriptTurn> {
  const result: Array<ConsolidatedSessionItem | CompletedTranscriptTurn> = [];
  let turn: ConsolidatedSessionItem[] = [];
  let startedAt: string | undefined;
  const flush = (active: boolean): void => {
    const answer = turn.at(-1);
    if (!active && !turn.some(item => ("messages" in item ? item.messages : [item]).some(message => message.questions?.length)) && !turn.some((item) => ("messages" in item ? item.messages : [item]).some((message) => message.status === "inProgress")) && turn.length > 1 && answer && !("messages" in answer) && answer.role === "assistant" && (!answer.kind || answer.kind === "message")) {
      result.push({ id: `completed-turn-${turn[0]!.id}`, items: turn.slice(0, -1), answer, startedAt });
    } else result.push(...turn);
    turn = [];
  };
  for (const item of items) {
    if (!("messages" in item) && (item.kind === "error" || item.kind === "compaction" || item.kind === "model-change" || isCapacityMessage(item))) {
      flush(false);
      result.push(item);
      continue;
    }
    if (!("messages" in item) && item.role === "user" && (!item.kind || item.kind === "message")) {
      flush(false);
      result.push(item);
      startedAt = item.timestamp;
    } else turn.push(item);
  }
  flush(running);
  return result;
}

export function summarizeTurnChanges(messages: DashboardCliSessionMessage[], turnId?: string) {
  const promptOffset = [...messages].reverse().findIndex(message => message.role === "user" && isPlainSessionMessage(message));
  const prompt = promptOffset < 0 ? -1 : messages.length - 1 - promptOffset;
  const activeTurnId = turnId ?? messages[prompt]?.turnId;
  const matched = activeTurnId ? messages.findIndex(message => message.turnId === activeTurnId) : -1;
  if (activeTurnId && matched < 0) return undefined;
  const summary = activitySummary(messages.slice(Math.max(0, matched >= 0 ? matched : prompt)));
  return summary?.files ? summary : undefined;
}

export function parseDiffLines(diff: string) {
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  return diff.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").map((text) => {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      oldLine = Number(hunk[1]); newLine = Number(hunk[2]); inHunk = true;
      return { text, kind: "meta", oldLine: undefined, newLine: undefined };
    }
    if (text.startsWith("diff --git")) { oldLine = 0; newLine = 0; inHunk = false; }
    if ((!inHunk && /^(?:diff --git|index |--- |\+\+\+ |@@)/.test(text)) || text.startsWith("\\ No newline")) return { text, kind: "meta", oldLine: undefined, newLine: undefined };
    if (text.startsWith("+")) return { text, kind: "added", oldLine: undefined, newLine: inHunk ? newLine++ : undefined };
    if (text.startsWith("-")) return { text, kind: "removed", oldLine: inHunk ? oldLine++ : undefined, newLine: undefined };
    return { text, kind: "context", oldLine: inHunk ? oldLine++ : undefined, newLine: inHunk ? newLine++ : undefined };
  });
}

export function summarizeChangedFiles(messages: DashboardCliSessionMessage[]) {
  const files = new Map<string, { path: string; additions: number; deletions: number }>();
  for (const change of messages.flatMap((message) => message.changes ?? [])) {
    const file = files.get(change.path) ?? { path: change.path, additions: 0, deletions: 0 };
    for (const line of parseDiffLines(change.diff ?? "")) {
      if (line.kind === "added") file.additions++;
      else if (line.kind === "removed") file.deletions++;
    }
    files.set(change.path, file);
  }
  return [...files.values()];
}

function DiffPreview({ diff }: { diff: string }) {
  const lines = useMemo(() => parseDiffLines(diff), [diff]);
  return <div class="cli-code-surface cli-diff-surface"><div class="cli-code-surface-head"><span>Diff</span><CopySnippet text={diff} label="Copy diff" /></div><pre class="cli-activity-output is-diff"><code>{lines.map((line, index) => <span key={index} class={`cli-diff-line is-${line.kind}`}><span class="cli-diff-line-number" aria-hidden="true" title={`Old: ${line.oldLine ?? "—"} · New: ${line.newLine ?? "—"}`}>{line.newLine ?? line.oldLine ?? ""}</span><span>{line.text || " "}</span></span>)}</code></pre></div>;
}

function CompletedTurn({ turn, logoUri, onActionFeedback, onDraftMessage, onRetryPrompt, onOpenFile, onOpenReviews }: { turn: CompletedTranscriptTurn; onRetryPrompt?: () => void; logoUri?: string; onActionFeedback: (notice: DashboardNotice) => void; onDraftMessage?: (text: string, quote: boolean) => void; onOpenFile?: (path: string) => void; onOpenReviews?: (path?: string) => void }) {
  const compact = Boolean(useContext(PrivateWorkspaceContext));
  const messages = turn.items.flatMap((item) => "messages" in item ? item.messages : [item]);
  const start = Date.parse(turn.startedAt ?? messages.find((message) => message.timestamp)?.timestamp ?? "");
  const end = Date.parse(turn.answer.timestamp ?? messages.filter((message) => message.timestamp).at(-1)?.timestamp ?? "");
  const duration = Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : undefined;
  const turnCopy = [...messages, turn.answer].filter((message) => message.role === "assistant" && isPlainSessionMessage(message)).map((message) => message.text).join("\n\n");
  const workItems = turn.items.filter(item => 'messages' in item || !messageSessionPlan(item));
  const work = workItems.map(item => "messages" in item
    ? <ActivityGroup key={item.id} messages={item.messages} onOpenFile={onOpenFile} onOpenReviews={onOpenReviews} />
    : <SessionMessage key={item.id} message={item} logoUri={logoUri} onActionFeedback={onActionFeedback} onOpenFile={onOpenFile} onOpenReviews={onOpenReviews} />);
  return <div class="cli-completed-turn">
    {messages.filter(message => messageSessionPlan(message)).map(message => <SessionPlanChecklist key={message.id} compact={compact} plan={messageSessionPlan(message)!} status={message.status === 'completed' ? 'unknown' : message.status} />)}
    {workItems.some(item => !('messages' in item) && isAgentActivity(item)) ? work
      : work.length ? <details class="cli-completed-work"><summary><span>{duration !== undefined ? `Worked for ${formatDuration(duration)}` : "Worked"}</span><ChevronIcon /></summary><div class="cli-completed-work-body">{work}</div></details> : null}
    <SessionMessage message={turn.answer} logoUri={logoUri} turnCopyText={turnCopy} onRetryPrompt={onRetryPrompt} onActionFeedback={onActionFeedback} onDraftMessage={onDraftMessage} onOpenFile={onOpenFile} onOpenReviews={onOpenReviews} />
    {onOpenReviews ? <CompletedTurnChanges messages={messages} onOpenReviews={onOpenReviews} onOpenFile={onOpenFile} /> : null}
  </div>;
}

/** One transcript renderer; public views omit callbacks for private operations. */
export function SessionTranscript({ openQuestionId, onQuestionOpened, hiddenQuestionId, hiddenPlanId, quotaRecoveryMessageId, page = 'Workspace', messages, running = false, logoUri, onActionFeedback, onRetryPrompt, onDraftMessage, onOpenFile, onOpenReviews, onQuestionReply, questionDisabled, questionScope, queuedAnswers = [], onOpenAgent, agentSessions = [] }: { openQuestionId?: string; onQuestionOpened?: () => void; hiddenQuestionId?: string; hiddenPlanId?: string; quotaRecoveryMessageId?: string; page?: string; agentSessions?: DashboardCliSessionSummary[]; onOpenAgent?: (id?: string) => void; onQuestionReply?: (text: string) => string | undefined; questionDisabled?: boolean; questionScope?: string; queuedAnswers?: DashboardCliSessionMessage[]; messages: DashboardCliSessionMessage[]; running?: boolean; logoUri?: string; onActionFeedback: (notice: DashboardNotice) => void; onRetryPrompt?: (id: string) => void; onDraftMessage?: (text: string, quote: boolean) => void; onOpenFile?: (path: string) => void; onOpenReviews?: (path?: string) => void }) {
  const inheritedAgents = useContext(SessionAgentContext);
  const privateFolders=useContext(PrivateWorkspaceContext);
  const images = useMemo(() => collectSessionImages(messages), [messages]);
  const items = useMemo(() => groupCompletedTurns(consolidateSessionMessages(privateFolders ? messages.map(message=>userSessionActivity(message,privateFolders)) : messages,!!privateFolders).filter(item => item.id !== hiddenPlanId && item.id !== hiddenQuestionId), running), [messages, running,privateFolders,hiddenPlanId,hiddenQuestionId]);
  const copies = useMemo(() => getCompletedTurnCopyText(messages, running), [messages, running]);
  const questionMessages = [...messages, ...queuedAnswers];
  const answered = answeredSessionQuestionIds(questionMessages);
  const pending = answeredSessionQuestionIds(queuedAnswers);
  return <SessionFeedbackContext.Provider value={onActionFeedback}><SessionQuotaRecoveryContext.Provider value={quotaRecoveryMessageId}><SessionPageContext.Provider value={page}><SessionAgentContext.Provider value={onOpenAgent ? { open: onOpenAgent, names: Object.fromEntries(agentSessions.map(session => [session.id, session.agentName || session.title])) } : inheritedAgents}><SessionImagesContext.Provider value={images}>{items.map(item => 'items' in item ? <CompletedTurn key={item.id} turn={item} logoUri={logoUri} onActionFeedback={onActionFeedback} onRetryPrompt={onRetryPrompt ? () => onRetryPrompt(item.answer.id) : undefined} onDraftMessage={onDraftMessage} onOpenFile={onOpenFile} onOpenReviews={onOpenReviews}/> : 'messages' in item ? <ActivityGroup key={item.id} messages={item.messages} onOpenFile={onOpenFile} onOpenReviews={onOpenReviews}/> : <SessionMessage key={item.id} message={item} logoUri={logoUri} turnCopyText={copies.get(item.id)} onActionFeedback={onActionFeedback} onRetryPrompt={onRetryPrompt ? () => onRetryPrompt(item.id) : undefined} onDraftMessage={onDraftMessage} onOpenFile={onOpenFile} onOpenReviews={onOpenReviews} questionContent={item.questions?.length ? <SessionQuestionPrompt assistantName={privateFolders ? "Assistant" : "Codex"} key={`${questionScope}:${item.id}`} message={item} openRequested={openQuestionId === item.id} onOpened={onQuestionOpened} onReply={onQuestionReply} disabled={questionDisabled} scope={questionScope} answered={answered} pending={item.questions.some((_, index) => pending.has(JSON.stringify(['request_user_input_async', item.id, index])))} autoOpen={false} /> : undefined}/>)}</SessionImagesContext.Provider></SessionAgentContext.Provider></SessionPageContext.Provider></SessionQuotaRecoveryContext.Provider></SessionFeedbackContext.Provider>;
}

function CompletedTurnChanges({ messages, onOpenReviews, onOpenFile }: { messages: DashboardCliSessionMessage[]; onOpenReviews: (path?: string) => void; onOpenFile?: (path: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const compact = Boolean(useContext(PrivateWorkspaceContext));
  const files = useMemo(() => summarizeChangedFiles(messages), [messages]);
  if (!files.length) return null;
  if (compact) return <details class="cli-completed-changes is-user" aria-label="Updated files"><summary><FileIcon /><strong>Updated {files.length} file{files.length === 1 ? '' : 's'}</strong><ChevronIcon /></summary><div>{files.map(file => <button type="button" key={file.path} class="cli-completed-file" title={file.path} aria-label={`Open ${file.path}`} onClick={() => onOpenFile ? onOpenFile(file.path) : onOpenReviews(file.path)}><span>{file.path}</span></button>)}</div></details>;
  const additions = files.reduce((sum, file) => sum + file.additions, 0);
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0);
  return <section class="cli-completed-changes" aria-label="Edited files"><header><FileIcon /><span><strong>Edited {files.length} file{files.length === 1 ? "" : "s"}</strong><small><b class="is-added">+{additions}</b> <b class="is-removed">−{deletions}</b></small></span><button type="button" onClick={() => onOpenReviews()}>View changes</button></header><div>{(expanded ? files : files.slice(0, 3)).map((file) => <button type="button" key={file.path} class="cli-completed-file" title={file.path} onClick={() => onOpenReviews(file.path)}><span>{file.path}</span><span><b class="is-added">+{file.additions}</b> <b class="is-removed">−{file.deletions}</b></span></button>)}</div>{files.length > 3 ? <button type="button" class="cli-show-more-files" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? "Show fewer files" : `Show ${files.length - 3} more file${files.length - 3 === 1 ? "" : "s"}`}<ChevronIcon /></button> : null}</section>;
}


function isTurnActivity(message: DashboardCliSessionMessage): boolean {
  if (isCapacityMessage(message)) return false;
  return message.kind === "reasoning"
    || message.kind === "plan"
    || message.kind === "command"
    || message.kind === "file-change"
    || message.kind === "tool-call"
    || message.kind === "collaboration"
    || message.kind === "web-search"
    || message.kind === "image"
    || message.kind === "review"
    || message.kind === "compaction"
    || message.kind === "model-change";
}

function isGroupableTurnActivity(message: DashboardCliSessionMessage): boolean {
  // Image activities stay as their own rich preview card; tool/command/file
  // activity from the same turn is consolidated behind one disclosure.
  return isTurnActivity(message) && !messageSessionPlan(message) && !isAgentActivity(message) && message.kind !== "reasoning" && message.kind !== "image" && message.kind !== "compaction" && message.kind !== "model-change";
}

function ActivityGroup({ messages, onOpenFile, onOpenReviews }: { messages: DashboardCliSessionMessage[]; onOpenFile?: (filePath: string) => void; onOpenReviews?: (filePath?: string) => void }) {
  const running = messages.some((message) => message.status === "inProgress");
  const failed = messages.some(message => message.status === 'failed');
  const [expanded, setExpanded] = useState(false);
  const summary = activitySummary(messages);
  const incomplete = messages.find((message) => message.status && !["completed", "inProgress", "failed"].includes(message.status))?.status;
  return <div class={`cli-activity-group ${running ? "is-running" : ""}`}>
    <details class="cli-activity-group-details" open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary title={consolidatedActivityLabel(messages)}>
      <span class="cli-activity-icon"><ToolIcon /></span>
      <span class="cli-activity-heading"><strong>{consolidatedActivityLabel(messages)}</strong>{summary?.files ? <small><b class="is-added">+{summary.additions}</b> <b class="is-removed">−{summary.deletions}</b></small> : null}</span>
      {running || !failed ? <span class={`cli-activity-status ${running ? "is-inProgress" : incomplete ? "is-" + incomplete : "is-completed"}`}>{running ? <i /> : incomplete ? capitalize(incomplete) : <CheckIcon />}</span> : null}
      <ChevronIcon />
    </summary>
    <div class="cli-activity-group-body">{messages.map((message) => message.kind === "file-change" && message.changes?.length && (!message.status || message.status === "completed") ? <FileChangeDetails key={message.id} changes={message.changes} onOpenFile={onOpenFile} onOpenReviews={onOpenReviews} /> : <ActivityMessage key={message.id} message={message} onOpenFile={onOpenFile} onOpenReviews={onOpenReviews} />)}</div>
    </details>
  </div>;
}

function activitySummary(messages: DashboardCliSessionMessage[]): { files: number; additions: number; deletions: number; label: string; detail?: string } | undefined {
  const changes = summarizeChangedFiles(messages);
  if (changes.length > 0) {
    let additions = 0;
    let deletions = 0;
    for (const change of changes) { additions += change.additions; deletions += change.deletions; }
    return { files: changes.length, additions, deletions, label: "Files changed" };
  }
  return undefined;
}

export function consolidatedActivityLabel(messages: DashboardCliSessionMessage[]): string {
  const counts = new Map<DashboardCliSessionMessage["kind"], number>();
  for (const message of messages) counts.set(message.kind, (counts.get(message.kind) ?? 0) + 1);
  const labels = [...counts].map(([kind, count]) => {
    switch (kind) {
      case "plan": return count === 1 ? "updated the plan" : `updated ${count} plans`;
      case "file-change": { const files = summarizeChangedFiles(messages).length || count; return files === 1 ? "edited a file" : "edited " + files + " files"; }
      case "command": return count === 1 ? "ran a command" : `ran ${count} commands`;
      case "tool-call": return count === 1 ? "used a tool" : `used ${count} tools`;
      case "web-search": return count === 1 ? "searched the web" : `searched the web ${count} times`;
      case "image": return count === 1 ? "viewed an image" : `viewed ${count} images`;
      case "review": return count === 1 ? "reviewed changes" : `reviewed changes ${count} times`;
      case "compaction": return count === 1 ? "compacted context" : `compacted context ${count} times`;
      default: return activityTitle(kind).toLowerCase();
    }
  });
  const label = labels.join(", ");
  return label ? `${label.charAt(0).toUpperCase()}${label.slice(1)}` : "Activity";
}

function WorkspaceContextPanel(props: {
  presentation?:PublicOfficePresentation;
  officeFeatures?: string[];
  onDashboardTarget?: (target: HTMLElement | null) => void;
  onBrowserInstruction: (text: string, image?: string, images?: string[]) => void;
  hideTerminal?: boolean;
  standalone?: boolean;
  liveState?: DashboardCodexSessionLiveState;
  targetDeviceId?: string;
  workspaceGitPending?: boolean;
  workspaceGitNotice?: string;
  onWorkspaceGitPending: (pending: boolean, message?: string, committedDraft?: string) => void;
  connected?: boolean;
  projectPath?: string;
  browserPreviewPath?: string;
  browserUrl?: string;
  browserDownloadUrl?: string;
  browserActionNonce?: number;
  onBrowserUrlHandled: (nonce: number) => void;
  browserOpenNonce?: number;
  onBrowserOpenHandled: (nonce: number) => void;
  browserPages: BrowserWorkspacePage[];
  browserSessionActive: boolean;
  browserClosePageId?: string;
  onBrowserCloseHandled: () => void;
  onBrowserPagesChange: (pages: BrowserWorkspacePage[]) => void;
  onBrowserPageSelected: (pageId: string) => void;
  session?: DashboardCliSessionSummary;
  artifactPaths: string[];
  onOpenArtifact: (path: string) => void;
  approvalPolicy?: string;
  onApprovalChange?: (enabled: boolean) => void;
  systemName: string;
  systemInfoEnabled?: boolean;
  systemStatus?: import("../../src/domain/systemStatus").SystemStatus;
  autoResumeEnabled: boolean;
  environment?: DashboardWorkspaceEnvironment;
  environmentLoading: boolean;
  commitDraft: string;
  gitPending?: 'commit' | 'push';
  gitNotice?: DashboardNotice;
  onCommitDraft: (value: string) => void;
  onCommit: () => void;
  onPush: () => void;
  onRefreshEnvironment: (history?: DashboardWorkspaceGitRequest) => void;
  onBranchReview: () => void;
  scopeKey: string;
  fileDrafts: Record<string, WorkspaceFileDraft>;
  fileNotice?: DashboardNotice;
  onFileDraft: (path: string, text: string) => void;
  terminalWidth: number;
  draft: string;
  results: DashboardWorkspaceTerminalResult[];
  liveOutputs: DashboardWorkspaceTerminalOutput[];
  terminals: DashboardWorkspaceTerminalInfo[];
  running: boolean;
  stopping: boolean;
  collapsed: boolean;
  onCollapse: () => void;
  tabs: WorkspaceTab[];
  activeTab: WorkspaceTab;
  addOpen: boolean;
  files: DashboardWorkspaceFileEntry[];
  filesByPath: Record<string, DashboardWorkspaceFile>;
  fileChanges: Array<{ path: string; diff?: string }>;
  branchReview: boolean;
  branchEnvironment?: DashboardWorkspaceEnvironment;
  comparisonLoading: boolean;
  onCompareBranch: () => void;
  onShowTurnReview: () => void;
  agentSessions: DashboardCliSessionSummary[];
  activeAgentId?: string;
  activeAgentNonce?: number;
  agentMessages: Record<string, { messages?: DashboardCliSessionMessage[]; error?: string; loading?: boolean }>;
  onReadAgent?: (agent: DashboardCliSessionSummary) => void;
  filesLoading: boolean;
  readError?: string;
  fileLoading: boolean;
  fileSaving: boolean;
  onDraft: (value: string) => void;
  onRun: (command: string, terminalId?: string) => void;
  onListTerminals: () => void;
  onCreateTerminal: (profile: "default" | "powershell" | "cmd" | "bash") => void;
  onFocusTerminal: (terminalId: string) => void;
  onCloseTerminal: (terminalId: string) => void;
  onFeedback: (notice: DashboardNotice) => void;
  onStop: () => void;
  onClear: () => void;
  onTab: (tab: WorkspaceTab) => void;
  onAddToggle: () => void;
  onAdd: (tab: WorkspaceToolTab, filePath?: string) => void;
  onCloseTab: (tab: WorkspaceTab) => void;
  onListFiles: () => void;
  onReadFile: (filePath: string) => void;
  onClearFile: () => void;
  onDeleteFile: (filePath: string, revision?: string) => void;
  onSaveFile: (filePath: string, content: string, revision: string) => void;
  onResizePointerDown: (event: JSX.TargetedPointerEvent<HTMLDivElement>) => void;
  onResizeKeyDown: (event: JSX.TargetedKeyboardEvent<HTMLDivElement>) => void;
  onResizeReset: () => void;
}) {
  const tabsRef = useRef<HTMLDivElement>(null);
  const addMenuRef = useRef<HTMLSpanElement>(null);
  const addPanelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useAnchoredPopover(props.addOpen && !props.collapsed, addMenuRef, addPanelRef, 'start');
  useLayoutEffect(() => {
    if (!props.addOpen || props.collapsed) return;
    const panel = addPanelRef.current;
    if (!panel) return;
    panel.showPopover?.();
    panel.querySelector<HTMLButtonElement>('button')?.focus();
    const outside = (event: PointerEvent): void => { if (!addMenuRef.current?.contains(event.target as Node)) props.onAddToggle(); };
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); props.onAddToggle(); addMenuRef.current?.querySelector<HTMLButtonElement>('button')?.focus(); }
      else if (panel.contains(document.activeElement) && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const buttons = [...panel.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length]?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { if (panel.isConnected) panel.hidePopover?.(); document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [props.addOpen, props.collapsed]);
  useEffect(() => {
    const activeTab = tabsRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    const tab=activeTab?.closest('span'),scroller=tabsRef.current;
    if(tab&&scroller){const bounds=tab.getBoundingClientRect(),viewport=scroller.getBoundingClientRect();if(bounds.left<viewport.left)scroller.scrollLeft+=bounds.left-viewport.left;else if(bounds.right>viewport.right)scroller.scrollLeft+=bounds.right-viewport.right;}
  }, [props.activeTab, props.tabs.length]);
  const officeFeatures = props.officeFeatures ? new Set(props.officeFeatures) : undefined;
  const featureAllows = (tab: WorkspaceTab): boolean => {
    if (!officeFeatures) return true;
    const kind = workspaceTabKind(tab);
    if (kind === 'browser') return officeFeatures.has('browser');
    if (kind === 'files') return officeFeatures.has('files');
    if (kind === 'env') return officeFeatures.has('env');
    if (kind === 'terminal') return officeFeatures.has('terminal');
    if (kind === 'git' || kind === 'reviews') return officeFeatures.has('git');
    if (kind === 'accounts' || kind === 'agents') return false;
    return officeFeatures.has('tasks');
  };
  const visibleTabs = (props.hideTerminal ? props.tabs.filter(tab => tab !== 'terminal') : props.tabs).filter(featureAllows);
  const workspaceAddTabs = (['browser', 'git', 'terminal', 'files', 'reviews', 'agents'] as const).filter(tab => !(props.hideTerminal && tab === 'terminal') && featureAllows(tab) && (tab === 'browser' || !visibleTabs.includes(tab)));
  const addTabs = [...workspaceAddTabs, ...(visibleTabs.includes('accounts') || !featureAllows('accounts') ? [] : ['accounts' as const])];
  const activeKind = workspaceTabKind(props.activeTab);
  const activePath = workspaceTabPath(props.activeTab);
  return <aside hidden={props.collapsed} class={`cli-terminal-panel cli-context-panel-v3 ${props.collapsed ? 'is-collapsed' : ''}`} aria-hidden={props.collapsed} aria-label="Workspace tools">
    <div class="cli-context-edge-resizer" role="separator" aria-label="Resize terminal panel" aria-orientation="vertical" aria-valuemin={220} aria-valuenow={Math.round(props.terminalWidth)} tabIndex={0} onPointerDown={props.onResizePointerDown} onKeyDown={props.onResizeKeyDown} onDblClick={props.onResizeReset}><span /></div>
    <header class="cli-context-tabbar"><MobileSectionPicker label="Workspace tool" value={props.activeTab} options={visibleTabs.map(value=>{const kind=workspaceTabKind(value),path=workspaceTabPath(value);return {value,label:kind==='accounts'?'Accounts':kind==='env'?'Info':kind==='browser'&&path?props.browserPages.find(page=>page.id===path)?.title||'Browser':kind==='agents'&&path?`Agent: ${props.agentSessions.find(agent=>agent.id===path)?.agentName??path.slice(0,8)}`:path?path.split(/[\\/]/).pop()??path:capitalize(kind)};})} onChange={props.onTab}>{props.activeTab!=='env'?<IconButton label="Close selected workspace tab" onClick={()=>props.onCloseTab(props.activeTab)}><CloseIcon/></IconButton>:null}</MobileSectionPicker><div class="cli-context-tabs-v3" role="tablist" onKeyDown={handleTabKeyDown} aria-label="Workspace tools"><div ref={tabsRef} class="cli-context-tab-scroll" onWheel={event => { const target = event.currentTarget; if (target.scrollWidth <= target.clientWidth || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return; event.preventDefault(); target.scrollLeft += event.deltaY; }}>{visibleTabs.map((tab, index) => {
      const kind = workspaceTabKind(tab), path = workspaceTabPath(tab);
      const label = kind === 'accounts' ? 'Accounts' : kind === 'env' ? 'Info' : kind === 'git' ? 'Git' : kind === 'browser' && path ? props.browserPages.find(page => page.id === path)?.title || props.browserPages.find(page => page.id === path)?.url || 'Browser' : kind === 'agents' && path ? `Agent: ${props.agentSessions.find(agent => agent.id === path)?.agentName ?? path.slice(0, 8)}` : path ? path.split(/[\\/]/).pop() ?? path : capitalize(kind);
      const aiOpened = kind === 'browser' && props.browserPages.find(page => page.id === path)?.openedBy === 'ai';
      const browserPage = kind === 'browser' ? props.browserPages.find(page => page.id === path) : undefined;
      const tooltip = kind === 'browser' ? [label, browserPage?.url, aiOpened ? 'Opened by AI' : 'Browser tab'].filter(Boolean).join('\n') : kind === 'env' ? 'System and session information' : path ?? label;
      return <span data-ai-browser-tab={aiOpened || undefined} class={props.activeTab === tab ? 'is-active' : ''} key={tab}><button type="button" role="tab" id={`${panelId}-tab-${index}`} aria-controls={`${panelId}-body`} tabIndex={props.activeTab === tab ? 0 : -1} aria-selected={props.activeTab === tab} onClick={() => props.onTab(tab)} title={tooltip}>{kind === 'accounts' ? <DashboardIcon /> : kind === 'browser' ? <BrowserIcon /> : kind === 'terminal' ? <TerminalIcon /> : kind === 'files' ? <FileIcon /> : kind === 'git' ? <WorkspaceToolIcon kind="branch" /> : kind === 'agents' ? <WorkspaceToolIcon kind="agents" /> : kind === 'env' ? <PanelIcon /> : <ReviewIcon />}<span class="cli-context-tab-label">{label}</span>{aiOpened ? <span class="cli-browser-ai-label">AI</span> : null}</button>{tab !== 'env' ? <button type="button" aria-label={`Close ${label}`} title={`Close ${label}`} onClick={() => props.onCloseTab(tab)}><CloseIcon /></button> : null}</span>;
    })}</div><span ref={addMenuRef} class="cli-context-add-wrap"><button type="button" class="cli-context-add" aria-label="Add workspace tool" title="Add a workspace tool" aria-haspopup="menu" aria-expanded={props.addOpen} onClick={props.onAddToggle}><PlusIcon /></button>{props.addOpen ? <div ref={addPanelRef} popover="manual" class="cli-context-add-menu" role="menu" aria-label="Workspace tools menu">{addTabs.map(tab => <button type="button" role="menuitem" onClick={() => props.onAdd(tab)}>{tab === 'browser' ? <BrowserIcon /> : tab === 'accounts' ? <DashboardIcon /> : tab === 'git' ? <WorkspaceToolIcon kind="branch" /> : tab === 'agents' ? <WorkspaceToolIcon kind="agents" /> : tab === 'terminal' ? <TerminalIcon /> : tab === 'files' ? <FileIcon /> : <ReviewIcon />}<span>{tab === 'accounts' ? 'Accounts' : capitalize(tab)}</span></button>)}{!addTabs.length ? <span>All tools are open</span> : null}</div> : null}</span></div><IconButton label="Close workspace tools" onClick={props.onCollapse}><CloseIcon /></IconButton></header>
    <div class="cli-context-body" id={`${panelId}-body`} role="tabpanel" aria-labelledby={`${panelId}-tab-${props.tabs.indexOf(props.activeTab)}`}>
    {!props.collapsed && props.activeTab === 'accounts' ? <section class="workspace-dashboard" aria-label="Dashboard" ref={props.onDashboardTarget} /> : null}
    <div hidden={props.collapsed || activeKind !== 'browser'} style={{ height: '100%' }}>{props.browserSessionActive ? <WorkspaceBrowser privateWorkspace={!!props.officeFeatures} key={props.scopeKey} sessionId={props.session?.id} active={!props.collapsed && activeKind === 'browser'} onInstruction={props.onBrowserInstruction} projectPath={props.projectPath} targetDeviceId={props.targetDeviceId} initialPageId={activeKind === 'browser' ? activePath ?? '' : undefined} closePageId={props.browserClosePageId} initialUrl={props.officeFeatures ? props.browserPreviewPath || props.browserUrl : props.browserUrl} downloadUrl={props.browserDownloadUrl} actionNonce={props.browserActionNonce} onUrlHandled={props.onBrowserUrlHandled} openPageNonce={props.browserOpenNonce} onOpenPageHandled={props.onBrowserOpenHandled} connected={props.connected !== false} onClosePageHandled={() => props.onBrowserCloseHandled()} onPagesChange={props.onBrowserPagesChange} onPageSelected={props.onBrowserPageSelected} onFeedback={props.onFeedback} /> : null}</div>
    {!props.collapsed && props.activeTab === 'env' ? <WorkspaceEnvironmentView presentation={props.presentation} officeFeatures={props.officeFeatures} hideTerminal={props.hideTerminal} standalone={props.standalone} targetDeviceId={props.targetDeviceId} liveState={props.liveState} autoResumeEnabled={props.autoResumeEnabled} systemName={props.systemName} systemInfoEnabled={props.systemInfoEnabled} systemStatus={props.systemStatus} environment={props.environment} session={props.session} artifactPaths={props.artifactPaths} onOpenArtifact={props.onOpenArtifact} approvalPolicy={props.approvalPolicy} onApprovalChange={props.onApprovalChange} projectPath={props.projectPath} connected={props.connected !== false} loading={props.environmentLoading} terminals={props.terminals} agents={props.agentSessions} editedFiles={props.fileChanges.length} dirtyFiles={Object.entries(props.fileDrafts).filter(([path, draft]) => draft.text !== props.filesByPath[path]?.content).length} onRefresh={() => props.onRefreshEnvironment()} onOpen={props.onAdd} /> : !props.collapsed && props.activeTab === 'git' ? <WorkspaceGit onFeedback={props.onFeedback} key={props.scopeKey} draft={props.commitDraft} onDraft={props.onCommitDraft} pending={props.workspaceGitPending} notice={props.workspaceGitNotice} onPending={props.onWorkspaceGitPending} projectPath={props.projectPath} targetDeviceId={props.targetDeviceId} connected={props.connected !== false} onOpenFile={path => props.onAdd('files', path)} renderDiff={diff => <DiffPreview diff={diff} />} /> : null}
    <div hidden={props.collapsed || activeKind !== 'agents'} class="cli-agent-panel">{props.tabs.some(tab => workspaceTabKind(tab) === 'agents') ? <AgentWorkspace key={props.scopeKey} active={!props.collapsed && activeKind === 'agents'} connected={props.connected} sessions={props.agentSessions} data={props.agentMessages} activeId={props.activeAgentId} selectionNonce={props.activeAgentNonce} onRefresh={props.onReadAgent} onFeedback={props.onFeedback} /> : null}</div>
    {!props.collapsed && props.tabs.includes(props.activeTab) && props.activeTab === "terminal" ? <WorkspaceTerminal key={props.scopeKey} standalone={props.standalone && !props.targetDeviceId} projectPath={props.projectPath} targetDeviceId={props.targetDeviceId} connected={props.connected !== false} terminals={props.terminals} onList={props.onListTerminals} onFocus={props.onFocusTerminal} /> : !props.collapsed && props.tabs.includes(props.activeTab) && activeKind === "files" ? <WorkspaceFilesView targetDeviceId={props.targetDeviceId} projectPath={props.projectPath} key={props.scopeKey} drafts={props.fileDrafts} notice={props.fileNotice} onDraft={props.onFileDraft} connected={props.connected} files={props.files} filesByPath={props.filesByPath} file={activePath ? Object.values(props.filesByPath).find((candidate) => canonicalWebPath(candidate.path) === canonicalWebPath(activePath)) : undefined} activePath={activePath} readError={props.readError} loading={props.filesLoading} fileLoading={props.fileLoading} saving={props.fileSaving} onRefresh={props.onListFiles} onOpenFile={(filePath) => props.onAdd("files", filePath)} onDeleteFile={props.onDeleteFile} onClearFile={props.onClearFile} onFeedback={props.onFeedback} onSave={props.onSaveFile} /> : !props.collapsed && props.tabs.includes(props.activeTab) && activeKind === "reviews" ? props.branchReview && !activePath ? <BranchComparison environment={props.branchEnvironment} loading={props.comparisonLoading} onRefresh={props.onCompareBranch} onShowTurnReview={props.onShowTurnReview} /> : <WorkspaceReviewsView changes={props.fileChanges} activePath={activePath} onOpenFile={(filePath) => props.onAdd("files", filePath)} onOpenReview={(filePath) => props.onAdd("reviews", filePath)} onFeedback={props.onFeedback} /> : null}
    </div>
  </aside>;
}

function BranchComparison(props: { environment?: DashboardWorkspaceEnvironment; loading: boolean; onRefresh: () => void; onShowTurnReview: () => void }) {
  const diff = props.environment?.branchDiff;
  return <div class="cli-reviews-view cli-branch-comparison"><header><ReviewIcon /><span><strong>Compare branch</strong><small>{props.environment?.branchDiffBase ? `Against ${props.environment.branchDiffBase}` : "Git comparison"}</small></span><IconButton label="Show turn changes" onClick={props.onShowTurnReview}><ReviewIcon /></IconButton></header>{props.loading ? <div class="cli-context-empty" role="status"><span class="cli-live-spinner" />Comparing branch…</div> : diff !== undefined ? <>{props.environment?.branchDiffTruncated ? <p role="status">Preview limited. Open the repository in VS Code for the full diff.</p> : null}{diff.trim() ? <DiffPreview diff={diff} /> : <div class="cli-context-empty" role="status">No tracked differences from {props.environment?.branchDiffBase ?? "the comparison base"}.</div>}</> : <div class="cli-context-empty" role="status">Comparison unavailable. Reopen this view to retry.</div>}</div>;
}

export function AgentWorkspace(props: { persistenceKey?: string; connected?: boolean; active?: boolean; sessions: DashboardCliSessionSummary[]; data: Record<string, { messages?: DashboardCliSessionMessage[]; error?: string; loading?: boolean }>; activeId?: string; selectionNonce?: number; renderConversation?: (session: DashboardCliSessionSummary, messages: DashboardCliSessionMessage[]) => preact.ComponentChildren; onRefresh?: (agent: DashboardCliSessionSummary, automatic?: boolean) => void; onFeedback: (notice: DashboardNotice) => void }) {
  const parentNavigation = useContext(SessionAgentContext);
  const selectionTouched = useRef(false);
  useEffect(() => {
    let disposed = false;
    if (props.persistenceKey) void readBrowserCache<string | null>(props.persistenceKey).then(id => {
      if (!disposed && !selectionTouched.current && (id === null || typeof id === 'string' && props.sessions.some(item => item.id === id))) {
        const session = props.sessions.find(item => item.id === id);
        if (session) setOpened(previous => previous.some(item => item.id === id) ? previous : [...previous, session]);
        setActiveId(id ?? undefined);
      }
    });
    return () => { disposed = true; };
  }, [props.persistenceKey]);

  const [activeId, setActiveId] = useState(props.activeId ?? (props.renderConversation ? props.sessions[0]?.id : undefined));
  const [opened, setOpened] = useState<DashboardCliSessionSummary[]>(() => props.sessions.filter(item => item.id === activeId));
  const open = (id?: string) => {
    const session = props.sessions.find(item => item.id === id);
    if (session) setOpened(previous => previous.some(item => item.id === id) ? previous : [...previous, session]);
    setActiveId(id);
    selectionTouched.current = true;
    if (props.persistenceKey) void writeBrowserCache(props.persistenceKey, id ?? null).then(saved => {
      if (!saved) props.onFeedback({ level: 'warning', message: 'View kept for this visit. Device storage is unavailable.' });
    });
  };
  useEffect(() => { if (props.activeId !== undefined) open(props.activeId); }, [props.activeId, props.selectionNonce]);
  const tabs = opened.map(item => props.sessions.find(current => current.id === item.id) ?? { ...item, status: 'unknown' as const });
  const agent = props.sessions.find(item => item.id === activeId) ?? tabs.find(item => item.id === activeId);
  const state = agent ? props.data[cliSessionTargetKey(agent)] : undefined;
  const name = (item: DashboardCliSessionSummary) => item.agentName ? presentAgentName(item.agentName) : item.subAgent || item.parentSessionId ? item.title : codexModelLabel(item.model) || 'Agent';
  const agentGroups = [
    { label: 'Active', agents: props.sessions.filter(item => item.status === 'running') },
    { label: 'Done', agents: props.sessions.filter(item => item.status === 'idle' && !item.interrupted && !item.locked) },
    { label: 'Needs attention', agents: props.sessions.filter(item => item.status === 'unknown' || item.status === 'idle' && (item.interrupted || item.locked)) }
  ].filter(group => group.agents.length);
  const tabLabel = (item: DashboardCliSessionSummary) => { const details = [codexModelLabel(item.model) !== name(item) ? codexModelLabel(item.model) : undefined, item.reasoningEffort].filter(Boolean).join(' · '); return details ? `${name(item)} (${details})` : name(item); };
  useEffect(() => {
    if (props.active !== false && agent && props.connected !== false && document.visibilityState === 'visible' && navigator.onLine) props.onRefresh?.(agent, true);
  }, [agent?.id, agent?.deviceId, agent?.status, agent?.updatedAt, props.connected, props.active]);
  const navigation = { open: (id?: string) => {
    if (!id || props.sessions.some(session => session.id === id) || opened.some(session => session.id === id)) open(id);
    else if (parentNavigation) parentNavigation.open(id);
    else props.onFeedback({ level: 'warning', message: 'This agent is not in the saved session list. Refresh sessions and try again.' });
  }, names: Object.fromEntries([...tabs, ...props.sessions].map(session => [session.id, name(session)])) };
  return <SessionAgentContext.Provider value={navigation}><div class="cli-agent-workspace">
    <MobileSectionPicker label="Agent view" value={activeId||''} options={[{value:'',label:`All agents (${props.sessions.length})`},...tabs.map(item=>({value:item.id,label:tabLabel(item)}))]} onChange={value=>open(value||undefined)}>{activeId?<IconButton label="Close selected agent tab" onClick={()=>{setOpened(previous=>previous.filter(value=>value.id!==activeId));setActiveId(undefined);}}><CloseIcon/></IconButton>:null}</MobileSectionPicker>
    <div class="cli-agent-tabs" role="tablist" aria-label="Agent views" onKeyDown={handleTabKeyDown}>
      <button type="button" role="tab" aria-selected={!activeId} tabIndex={!activeId ? 0 : -1} onClick={() => open(undefined)}>All agents <small>{props.sessions.length}</small></button>
      {tabs.map(item => <span class={`cli-agent-tab ${activeId === item.id ? 'is-active' : ''}`} key={item.id}><button type="button" role="tab" aria-selected={activeId === item.id} tabIndex={activeId === item.id ? 0 : -1} title={tabLabel(item)} onClick={() => open(item.id)}>{tabLabel(item)}</button><button type="button" aria-label={`Close agent ${name(item)}`} title={`Close agent ${name(item)}`} onClick={() => { setOpened(previous => previous.filter(value => value.id !== item.id)); if (activeId === item.id) setActiveId(tabs[tabs.indexOf(item) - 1]?.id); }}><CloseIcon /></button></span>)}
    </div>
    {activeId ? agent ? <>
      {state?.error ? <div role="alert" class="cli-agent-error">{state.error}</div> : null}
      {props.active === false ? null : props.renderConversation ? props.renderConversation(agent, state?.messages ?? []) : <div class="cli-agent-transcript cli-session-messages"><SessionTranscript messages={state?.messages ?? []} running={agent.status === "running"} onActionFeedback={props.onFeedback} />{!state?.loading && !state?.error && !state?.messages?.length ? <p class="settings-note">{props.connected === false ? 'Reconnect to load this agent’s messages.' : 'No messages recorded yet.'}</p> : null}</div>}
    </> : <p class="settings-note">This agent is no longer in the session list. Reopen the session to reconnect.</p> : <div class="cli-agent-roster">{agentGroups.length ? agentGroups.map(group => <section class="cli-agent-group" key={group.label} aria-label={group.label}>
      <h4>{group.label} · {group.agents.length}</h4>
      {group.agents.map(item => <button type="button" class={`cli-agent-row ${!item.subAgent && !item.parentSessionId ? 'is-main' : ''}`} key={cliSessionTargetKey(item)} title={item.title} onClick={() => open(item.id)}>
      <WorkspaceToolIcon kind="agents" /><span><strong>{name(item)}</strong><small>{[!item.subAgent && !item.parentSessionId ? 'Main' : undefined, item.model !== name(item) ? item.model : undefined, item.reasoningEffort].filter(Boolean).join(' · ') || item.title}</small></span><span class="cli-agent-state">{item.status === 'running' ? <span class="cli-session-spinner" aria-label="Running" /> : null}{item.status === 'running' ? 'Running' : item.interrupted ? 'Interrupted' : item.status === 'unknown' ? 'Unverified' : 'Idle'}</span>
      </button>)}
    </section>) : <p class="settings-note">No agents recorded for this session.</p>}</div>}
  </div></SessionAgentContext.Provider>;
}

function WorkspaceFilesView(props: {
  projectPath?: string;
  targetDeviceId?: string;
  connected?: boolean;
  drafts: Record<string, WorkspaceFileDraft>;
  notice?: DashboardNotice;
  onDraft: (path: string, text: string) => void;
  files: DashboardWorkspaceFileEntry[];
  filesByPath: Record<string, DashboardWorkspaceFile>;
  file?: DashboardWorkspaceFile;
  activePath?: string;
  loading: boolean;
  readError?: string;
  fileLoading: boolean;
  saving: boolean;
  onRefresh: () => void;
  onOpenFile: (filePath: string) => void;
  onDeleteFile: (filePath: string, revision?: string) => void;
  onClearFile: () => void;
  onFeedback: (notice: DashboardNotice) => void;
  onSave: (filePath: string, content: string, revision: string) => void;
}) {
  useEffect(() => {
    const connected = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== props.projectPath) return;
      if (props.activePath) props.onOpenFile(props.activePath); else props.onRefresh();
    };
    window.addEventListener(localFolderConnectedEvent, connected);
    return () => window.removeEventListener(localFolderConnectedEvent, connected);
  }, [props.projectPath, props.activePath, props.onRefresh, props.onOpenFile]);
  const downloadRequest = useWorkspaceRequest(props.projectPath, props.targetDeviceId, props.connected !== false);
  const [downloading, setDownloading] = useState(false);
  const [downloadMessage, setDownloadMessage] = useState("");
  const download = async (filePath = props.activePath) => {
    if (!filePath || downloading) return;
    setDownloading(true);
    setDownloadMessage("");
    try {
      if (document.documentElement.dataset['dashboardHost'] !== 'browser') {
        const result = await downloadRequest("readWorkspaceFile", { filePath, fileDownloadNative: true });
        if (!result.notice) throw new Error("The file download was not confirmed.");
        setDownloadMessage(result.notice.message);
        props.onFeedback(result.notice);
        return;
      }
      await downloadWorkspaceFile(filePath, payload => downloadRequest("readWorkspaceFile", payload), (blob, name) => {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url; link.download = name;
        document.body.appendChild(link); link.click(); link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      });
      setDownloadMessage("File download prepared.");
      props.onFeedback({ level: "info", message: "File download prepared." });
    } catch (error) { props.onFeedback({ level: "error", message: error instanceof Error ? error.message : "File download failed." }); }
    finally { setDownloading(false); }
  };
  const downloadAction = <button type="button" class="workspace-icon-action" disabled={downloading || props.connected === false} aria-busy={downloading} onClick={() => void download()} title={downloading ? "Downloading file…" : "Download file"} aria-label="Download file"><WorkspaceToolIcon kind="download" /></button>;
  const feedback = useRef(props.onFeedback); feedback.current = props.onFeedback;
  useEffect(() => { if (props.notice && props.notice.level !== 'info') feedback.current(props.notice); }, [props.notice?.level, props.notice?.message]);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [documentModes, setDocumentModes] = useState<Record<string, "edit" | "preview">>({});
  const privateWorkspace = useContext(PrivateWorkspaceContext);
  const [imageOpen, setImageOpen] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [props.file?.path, props.file?.revision]);
  const [fileMenu, setFileMenu] = useState<{ entry: DashboardWorkspaceFileEntry; x: number; y: number }>();
  const [deleteTarget, setDeleteTarget] = useState<DashboardWorkspaceFileEntry>();
  const directoryPaths = useMemo(() => new Set(props.files.filter(entry => entry.type === "directory").map(entry => entry.path)), [props.files]);
  useEffect(() => {
    if (!fileMenu) return;
    const close = (): void => setFileMenu(undefined);
    document.addEventListener("click", close);
    document.addEventListener("scroll", close, true);
    return () => { document.removeEventListener("click", close); document.removeEventListener("scroll", close, true); };
  }, [fileMenu]);
  const hiddenByParent = (entry: DashboardWorkspaceFileEntry): boolean => {
    const segments = entry.path.split("/");
    return segments.slice(0, -1).some((_segment, index) => {
      const parent = segments.slice(0, index + 1).join("/");
      return directoryPaths.has(parent) && collapsed[parent] !== false;
    });
  };
  const currentPath = props.activePath ? workspaceRelativePath(props.activePath, props.projectPath) : undefined;
  const fileReady = Boolean(currentPath && props.file?.path && canonicalWebPath(props.file.path) === canonicalWebPath(currentPath));
  const fileDraft = props.file ? props.drafts[props.file.path] : undefined;
  const draft = fileReady ? fileDraft?.text ?? props.file?.content ?? '' : '';
  const revision = fileDraft?.revision ?? props.file?.revision ?? '';
  const dirty = Boolean(fileReady && currentPath && props.file?.kind === "text" && draft !== props.file.content);
  const markdownPreview = Boolean(fileReady && props.file?.language === "markdown" && (documentModes[props.file.path] ?? "preview") === "preview");
  const htmlFile = Boolean(privateWorkspace && fileReady && props.file?.kind === 'text' && props.file.language === 'html');
  const htmlPreview = Boolean(htmlFile && props.file && (documentModes[props.file.path] ?? (privateWorkspace ? 'preview' : 'edit')) === 'preview');
  const openFile = (path: string): void => {
    props.onOpenFile(path);
  };
  const savedTree = !currentPath && props.files.length > 0;
  return <>{downloadMessage ? <p role="status" class="workspace-empty-inline">{downloadMessage}</p> : null}{props.readError ? <div class={`cli-inspector-notice ${savedTree ? "is-warning" : "is-error"}`} role={savedTree ? "status" : "alert"}>{props.readError}</div> : null}<div class={currentPath ? "cli-files-workbench is-detail" : "cli-files-workbench is-list"}>
    {currentPath ? null : <div class="cli-file-tree" aria-busy={props.loading}><header><strong>Project files</strong></header>{props.loading && props.files.length === 0 ? <span class="cli-context-loading" role="status"><span class="cli-live-spinner" />Loading files…</span> : props.files.length === 0 ? <span class="cli-context-empty">{props.readError ? "File list unavailable. Reopen Files to retry." : "No project files."}</span> : props.files.filter((entry) => !hiddenByParent(entry)).map((entry) => entry.type === "directory" ? <button key={entry.path} type="button" class="is-directory" aria-expanded={collapsed[entry.path] === false} title={entry.path} style={`--tree-depth:${entry.depth}`} onContextMenu={(event) => { event.preventDefault(); setFileMenu({ entry, x: event.clientX, y: event.clientY }); }} onClick={() => setCollapsed((current) => ({ ...current, [entry.path]: current[entry.path] === false }))}><ChevronIcon /><EmptyFolderIcon /><span>{entry.name}</span></button> : <button key={entry.path} type="button" title={entry.path} class={currentPath === entry.path ? "is-selected" : ""} style={`--tree-depth:${entry.depth}`} onContextMenu={(event) => { event.preventDefault(); setFileMenu({ entry, x: event.clientX, y: event.clientY }); }} onClick={() => openFile(entry.path)}><FileIcon /><span>{entry.name}</span></button>)}</div>}
    {fileMenu ? <WorkspaceContextMenu x={fileMenu.x} y={fileMenu.y} onClose={() => setFileMenu(undefined)}><strong title={fileMenu.entry.path}>{fileMenu.entry.name}</strong>{fileMenu.entry.type === "file" ? <button type="button" role="menuitem" onClick={() => { setFileMenu(undefined); openFile(fileMenu.entry.path); }}><FileIcon /> Open</button> : <button type="button" role="menuitem" onClick={() => { setFileMenu(undefined); setCollapsed((current) => ({ ...current, [fileMenu.entry.path]: current[fileMenu.entry.path] === false })); }}><EmptyFolderIcon /> Expand / collapse</button>}<button type="button" role="menuitem" onClick={() => { const selected = fileMenu.entry.path; setFileMenu(undefined); void navigator.clipboard.writeText(selected).then(() => props.onFeedback({ level: "info", message: "File path copied." }), () => props.onFeedback({ level: "error", message: "File path could not be copied." })); }}><LinkIcon /> Copy path</button>{fileMenu.entry.type === "file" ? <button type="button" role="menuitem" class="is-danger" disabled={props.connected === false} onClick={() => { setDeleteTarget(fileMenu.entry); setFileMenu(undefined); }}><TrashIcon /> Delete</button> : null}</WorkspaceContextMenu> : null}
    {deleteTarget ? <DeleteConfirmation compact title={deleteTarget.name} onCancel={() => setDeleteTarget(undefined)} onDelete={() => { const target = deleteTarget; setDeleteTarget(undefined); props.onDeleteFile(target.path, props.filesByPath[target.path]?.revision); }} /> : null}
    {currentPath ? <div class="cli-file-editor">{fileReady && props.file ? <><header><span><strong title={props.file.path}>{props.file.path}</strong><small>{dirty ? "Modified" : `${props.file.kind === "text" ? props.file.language : props.file.mimeType} · ${formatFileSize(props.file.size)}`}</small></span><span class="cli-file-actions">{props.file.kind !== "binary" ? downloadAction : null}{props.file.language === "markdown" || htmlFile ? <button type="button" onClick={() => setDocumentModes((current) => ({ ...current, [props.file!.path]: markdownPreview || htmlPreview ? "edit" : "preview" }))} class="workspace-icon-action" title={htmlFile ? (htmlPreview ? "Edit HTML" : "Preview HTML") : (markdownPreview ? "Edit Markdown" : "Preview Markdown")} aria-label={htmlFile ? (htmlPreview ? "Edit HTML" : "Preview HTML") : (markdownPreview ? "Edit Markdown" : "Preview Markdown")}><WorkspaceToolIcon kind={markdownPreview || htmlPreview ? "edit" : "eye"} /></button> : null}{props.file.kind === "text" ? <button type="button" disabled={!dirty || props.saving || props.connected === false} onClick={() => props.onSave(props.file!.path, draft, revision)} class="workspace-icon-action" title={props.saving ? "Saving file…" : "Save file"} aria-label={props.saving ? "Saving file…" : "Save file"}><WorkspaceToolIcon kind="save" /></button> : null}</span></header>{props.file.kind === "binary" ? <div class="cli-binary-file-state" role="status"><div class="cli-binary-file-icon"><FileIcon /></div><div class="cli-binary-file-copy"><strong>{props.file.path.split(/[\\/]/).pop() || props.file.path}</strong><span role="status">{props.file.previewWarning || "A visual preview is not available for this file type. Download the original file to view it."}</span><small>{props.file.mimeType} · {formatFileSize(props.file.size)}</small></div><div class="cli-binary-file-actions">{downloadAction}<span>Downloads save a local copy and do not modify the project.</span></div></div> : props.file.kind === "image" && props.file.dataUrl ? <figure class="cli-file-image-preview"><button type="button" aria-label={`Preview ${props.file.path}`} onClick={() => setImageOpen(true)}><img src={props.file.dataUrl} alt={props.file.path} onError={() => setImageFailed(true)} /></button>{imageFailed ? <p role="alert">Image preview could not be loaded. Download the original file to view it.</p> : null}<figcaption>{props.file.mimeType} · {formatFileSize(props.file.size)}</figcaption></figure> : (props.file.kind === "audio" || props.file.kind === "video") && props.file.dataUrl ? <WorkspaceMediaPreview key={props.file.path + props.file.revision} file={props.file} onFeedback={props.onFeedback} /> : props.file.kind === "pdf" && props.file.dataUrl ? <iframe class="cli-file-pdf-preview" title={`Preview ${props.file.path}`} src={props.file.dataUrl} /> : props.file.kind === "document" ? <iframe class="cli-file-document-preview" title={`Preview ${props.file.path}`} sandbox="" srcDoc={`<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box}body{max-width:760px;margin:0 auto;padding:clamp(12px,4vw,32px);color:#24292f;background:#fff;font:15px/1.65 Georgia,serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{display:block;max-width:100%;overflow:auto;border-collapse:collapse}pre{max-width:100%;overflow:auto}td,th{padding:6px;border:1px solid #d0d7de}</style>${props.file.content}`} /> : htmlPreview ? <iframe class="cli-file-document-preview" title={`Preview ${props.file.path}`} sandbox="" srcDoc={draft} /> : markdownPreview ? <MarkdownPreview content={draft} fileLinks={{ documentPath: props.file.path, projectPath: props.projectPath, download: filePath => void download(filePath) }} onOpenFile={openFile} onFeedback={props.onFeedback} /> : <WorkspaceCodeEditor path={props.file.path} language={props.file.language} value={draft} disabled={false} onChange={(value) => props.onDraft(props.file!.path, value)} onSave={() => { if (dirty && !props.saving && props.connected !== false) props.onSave(props.file!.path, draft, revision); }} />}</> : <div class="cli-context-empty" role="status"><FileIcon /><span>{props.fileLoading ? "Opening file…" : "File could not be loaded."}</span>{!props.fileLoading ? <button type="button" disabled={props.connected === false} onClick={() => props.onOpenFile(currentPath)} class="workspace-icon-action" title="Retry loading file" aria-label="Retry loading file"><WorkspaceToolIcon kind="play" /></button> : null}</div>}</div> : null}
  </div>{imageOpen && props.file?.kind === "image" && props.file.dataUrl ? <ImageLightbox image={{ src: props.file.dataUrl, alt: props.file.path }} onClose={() => setImageOpen(false)} /> : null}</>;
}


export function MarkdownPreview(props: { content: string; fileLinks: MarkdownFileLinks; onOpenFile: (path: string) => void; onFeedback: (notice: DashboardNotice) => void }) {
  return <article class="cli-markdown-preview"><MarkdownMessage text={props.content} fileLinks={props.fileLinks} onOpenFile={props.onOpenFile} onFeedback={props.onFeedback} /></article>;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function WorkspaceContextMenu(props: { x: number; y: number; onClose: () => void; children: preact.ComponentChildren }) {
  const panel = useRef<HTMLDivElement>(null);
  const origin = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const point = useRef({ isConnected: true, getBoundingClientRect: () => new DOMRect(props.x, props.y, 0, 0) });
  point.current = { isConnected: true, getBoundingClientRect: () => new DOMRect(props.x, props.y, 0, 0) };
  useAnchoredPopover(true, point, panel, 'start');
  useLayoutEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (!panel.current?.contains(event.target as Node)) props.onClose(); };
    const key = (event: KeyboardEvent) => {
      if (isWorkspaceTerminalKeyboardEvent(event)) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); props.onClose(); origin.current?.focus({ preventScroll: true }); }
      if (['ArrowUp','ArrowDown','Home','End'].includes(event.key)) {
        const items = [...(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
        if (!items.length) return;
        event.preventDefault(); const index = items.indexOf(document.activeElement as HTMLButtonElement);
        items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length]?.focus();
      }
    };
    window.addEventListener('pointerdown', outside); window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', key, true); };
  }, []);
  return createPortal(<div ref={panel} class="cli-file-context-menu" role="menu" onClick={event => event.stopPropagation()}>{props.children}</div>, document.body);
}

function WorkspaceReviewsView(props: { changes: Array<{ path: string; diff?: string }>; activePath?: string; onOpenFile: (filePath: string) => void; onOpenReview: (filePath: string) => void; onFeedback: (notice: DashboardNotice) => void }) {
  const reviewPaths = props.changes.map((change) => change.path);
  const activeChange = props.changes.find((change) => change.path === props.activePath);
  const [menu, setMenu] = useState<{ path: string; x: number; y: number }>();
  useEffect(() => { if (!menu) return; const close = (): void => setMenu(undefined); document.addEventListener("click", close); return () => document.removeEventListener("click", close); }, [menu]);
  if (props.activePath) return <div class="cli-reviews-view is-detail">{activeChange ? <ReviewComparator change={activeChange} onOpenFile={() => props.onOpenFile(activeChange.path)} /> : <div class="cli-context-empty"><ReviewIcon /><span>This review is no longer available.</span></div>}</div>;
  return <div class="cli-reviews-view"><header><ReviewIcon /><span><strong>Review changes</strong><small>{props.changes.length} changed files</small></span></header>{reviewPaths.length > 0 ? <div class="cli-review-file-list" role="list" aria-label="Changed files">{reviewPaths.map((path) => <button type="button" role="listitem" onContextMenu={(event) => { event.preventDefault(); setMenu({ path, x: event.clientX, y: event.clientY }); }} onClick={() => props.onOpenReview(path)} title={`Open review for ${path}`}><FileIcon /><span>{path}</span><ChevronIcon /></button>)}</div> : null}{menu ? <WorkspaceContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(undefined)}><strong title={menu.path}>{menu.path}</strong><button type="button" role="menuitem" onClick={() => { setMenu(undefined); props.onOpenReview(menu.path); }}><ReviewIcon /> Open review</button><button type="button" role="menuitem" onClick={() => { setMenu(undefined); props.onOpenFile(menu.path); }}><FileIcon /> Open in Files</button><button type="button" role="menuitem" onClick={() => { const selected = menu.path; setMenu(undefined); void navigator.clipboard.writeText(selected).then(() => props.onFeedback({ level: "info", message: "Review path copied." }), () => props.onFeedback({ level: "error", message: "Review path could not be copied." })); }}><LinkIcon /> Copy path</button></WorkspaceContextMenu> : null}{props.changes.length === 0 ? <div class="cli-context-empty"><ReviewIcon /><span>No recorded changes.</span></div> : null}</div>;
}

type DiffCell = { number?: number; text?: string; kind: "context" | "removed" | "added" | "empty" };
type DiffRow = { old: DiffCell; next: DiffCell; header?: string };

function ReviewComparator(props: { change: { path: string; diff?: string }; onOpenFile: () => void }) {
  const rows = useMemo(() => parseUnifiedDiff(props.change.diff ?? ""), [props.change.diff]);
  const additions = rows.filter((row) => row.next.kind === "added").length;
  const deletions = rows.filter((row) => row.old.kind === "removed").length;
  return <article class="cli-review-detail"><header><span><FileIcon /><strong>{props.change.path}</strong><small><b class="is-added">+{additions}</b><b class="is-removed">−{deletions}</b></small></span><button type="button" onClick={props.onOpenFile} class="workspace-icon-action" title="Open in Files" aria-label="Open in Files"><WorkspaceToolIcon kind="external" /></button></header>{props.change.diff ? <div class="cli-diff-comparator" role="table" aria-label={`Changes in ${props.change.path}`}><div class="cli-diff-heading" role="row"><span role="columnheader">Before</span><span role="columnheader">After</span></div>{rows.map((row, index) => row.header ? <div class="cli-diff-hunk" role="row" key={`${index}:${row.header}`}><code>{row.header}</code></div> : <div class="cli-diff-row" role="row" key={index}><DiffSide cell={row.old} /><DiffSide cell={row.next} /></div>)}</div> : <small>No diff was recorded.</small>}</article>;
}

function DiffSide(props: { cell: DiffCell }) {
  const marker = props.cell.kind === "removed" ? "−" : props.cell.kind === "added" ? "+" : " ";
  return <span class={`cli-diff-cell is-${props.cell.kind}`} role="cell"><span class="cli-diff-line-number">{props.cell.number ?? ""}</span><span class="cli-diff-marker" aria-hidden="true">{marker}</span><code>{props.cell.text ?? ""}</code></span>;
}

function parseUnifiedDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  const lines = parseDiffLines(diff);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    if (line.kind === "meta") rows.push({ header: line.text, old: { kind: "empty" }, next: { kind: "empty" } });
    else if (line.kind === "removed") {
      const removed = [];
      const added = [];
      while (lines[index]?.kind === "removed") removed.push(lines[index++]!);
      while (lines[index]?.kind === "added") added.push(lines[index++]!);
      index--;
      for (let pair = 0; pair < Math.max(removed.length, added.length); pair++) {
        const before = removed[pair]; const after = added[pair];
        rows.push({ old: before ? { kind: "removed", number: before.oldLine, text: before.text.slice(1) } : { kind: "empty" }, next: after ? { kind: "added", number: after.newLine, text: after.text.slice(1) } : { kind: "empty" } });
      }
    } else if (line.kind === "added") rows.push({ old: { kind: "empty" }, next: { kind: "added", number: line.newLine, text: line.text.slice(1) } });
    else rows.push({ old: { kind: "context", number: line.oldLine, text: line.text.replace(/^ /, "") }, next: { kind: "context", number: line.newLine, text: line.text.replace(/^ /, "") } });
  }
  return rows;
}

function PanelResizeHandle(props: {
  label: string;
  value: number;
  minimum: number;
  maximum?: number;
  onPointerDown: (event: JSX.TargetedPointerEvent<HTMLDivElement>) => void;
  onKeyDown: (event: JSX.TargetedKeyboardEvent<HTMLDivElement>) => void;
  onReset: () => void;
}) {
  return <div class="cli-panel-resizer" role="separator" aria-label={props.label} aria-orientation="vertical" aria-valuemin={props.minimum} {...(props.maximum ? { "aria-valuemax": props.maximum } : {})} aria-valuenow={Math.round(props.value)} tabIndex={0} onPointerDown={props.onPointerDown} onKeyDown={props.onKeyDown} onDblClick={props.onReset}><span /></div>;
}

function UserWorkspaceFooter(props: { user: import('../../src/domain/dashboard/types').DashboardOfficeView; onSettings: () => void }) {
  const name=props.user.displayName || props.user.username;
  return <footer class="team-user-footer">
    <button type="button" class="team-user-account" aria-label="Open settings" aria-haspopup="dialog" onClick={props.onSettings}>
      <span class="team-user-avatar" aria-hidden="true">{name.trim().split(/\s+/).slice(0,2).map(word=>word[0]).join('').toUpperCase()}</span>
      <span class="team-user-footer-copy"><strong>{name}</strong><small>{props.user.username}</small></span><ChevronIcon />
    </button>
  </footer>;
}

function SessionAccountFooter(props: {
  artifactRequest: ArtifactManagerRequest;
  hostConnected?: boolean;
  connected?: boolean;
  account?: DashboardAccountViewModel;
  privacyMode: boolean;
  showLogout?: boolean;
  peers?: Array<{ id: string; name: string; connected: boolean; local?: boolean; sessionCount?: number; systemStatus?: import("../../src/domain/systemStatus").SystemStatus }>;
  selectedPeerId?: string;
  onDashboard: () => void;
  onSettings: () => void;
  onDonate?: () => void;
  onTogglePrivacy?: () => void;
}) {
  const peers = props.peers?.length ? props.peers : [{ id: "local", name: "This PC", connected: true, local: true }];
  const peer = peers.find(item => item.id === props.selectedPeerId) ?? peers.find(item => item.local) ?? peers[0]!;
  const connected = (props.hostConnected ?? props.connected) !== false && peer.connected;
  const name = (account: DashboardAccountViewModel | undefined, emailFirst = false): string => {
    const raw = (emailFirst ? account?.email : account?.displayName)?.trim() || account?.email?.trim() || account?.displayName?.trim();
    return raw ? getSensitiveDisplayValue(raw, props.privacyMode, raw.includes("@") ? "email" : "name") : account ? "Unnamed account" : "No active account";
  };
  const footerName = name(props.account, true);
  const footerSystem = getSensitiveDisplayValue(peer.name, props.privacyMode, "name");
  const footerTitle = props.account ? `${footerName} (${footerSystem})` : footerSystem;
  return <footer class="cli-account-footer">
    <WorkspaceMenu panelClass="cli-account-actions" label="Account menu" icon={<>
      <span class="cli-account-footer-copy"><span class="cli-account-footer-account"><strong title={footerTitle}>{footerName}</strong>{props.account?.planTypeLabel ? <em>{props.account.planTypeLabel}</em> : null}</span><span class="cli-account-footer-quota"><AccountQuota account={props.account} saved={!connected} /></span></span>
      <ChevronIcon />
    </>}>
      <div role="group" aria-label="Workspace navigation">
      <button type="button" role="menuitem" onClick={props.onDashboard}><DashboardIcon /><span>Dashboard</span></button>
      <button type="button" role="menuitem" onClick={props.onSettings}><Icon><path d="m9 3-.5 2-1.7 1L5 5.5 3 9l1.5 1.5v2L3 14l2 3.5 1.8-.5 1.7 1L9 20h4l.5-2 1.7-1 1.8.5 2-3.5-1.5-1.5v-2L19 9l-2-3.5-1.8.5-1.7-1L13 3Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" /><circle cx="11" cy="11.5" r="3" stroke="currentColor" stroke-width="1.6" /></Icon>Settings</button>
      <QueueToolsMenuItem artifactRequest={props.artifactRequest} />
      <button type="button" role="menuitem" disabled={!props.onTogglePrivacy} onClick={props.onTogglePrivacy}>
        <ShieldIcon />{props.privacyMode ? 'Show sensitive info' : 'Hide sensitive info'}
      </button>
      <button type="button" role="menuitem" onClick={props.onDonate}>
        <Icon><path d="M12 20 4.7 12.7a4.5 4.5 0 0 1 6.4-6.4l.9.8.9-.8a4.5 4.5 0 0 1 6.4 6.4Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" /></Icon>Donate
      </button>
      </div>
      {props.showLogout ? <form method="post" action="/logout" class="cli-account-actions-signout"><button type="submit" role="menuitem"><SignOutIcon />Sign out</button></form> : null}
    </WorkspaceMenu>
  </footer>;
}

function SessionShareModal(props: { connected: boolean; title: string; sessionKey: string; messages: DashboardCliSessionMessage[]; onClose: () => void; onFeedback: (notice: DashboardNotice) => void }) {
  const [url, setUrl] = useState("");
  const [pending, setPending] = useState<"create" | "revoke">();
  const setFeedback = (notice: DashboardNotice | undefined) => { if (notice && notice.level !== 'info') props.onFeedback(notice); };
  const inflight = useRef<AbortController>();
  const mounted = useRef(true);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; inflight.current?.abort(); }; }, []);
  const browser = document.documentElement.dataset["dashboardHost"] === "browser";
  const request = async (action: "create" | "revoke"): Promise<boolean> => {
    if (inflight.current) return false;
    if (!browser || !props.connected) { setFeedback({ level: 'warning', message: 'Reconnect in the browser dashboard to manage public links.' }); return false; }
    const controller = new AbortController(); inflight.current = controller;
    setPending(action); setFeedback(undefined); setUrl("");
    const timer = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(`/api/share/${action}`, { method: "POST", credentials: "same-origin", cache: "no-store", signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-Codex-Dashboard": "1" },
        body: JSON.stringify({ sessionKey: props.sessionKey, ...(action === "create" ? { title: props.title,
          includeActivities: true, ...((JSON.parse(props.sessionKey) as unknown[])[0] === 'local' ? {} : { messages: props.messages }) } : {}) }) });
      const result = await response.json().catch(() => { throw new Error("Sharing returned an unreadable response. Check the connection before retrying."); }) as { token?: string; error?: string; ok?: boolean } | null;
      if (!response.ok) throw new Error(result?.error ?? "Sharing failed. Sign in again or retry when connected.");
      if (action === "create" && (typeof result?.token !== 'string' || !/^[a-f0-9]{64}$/.test(result.token))) throw new Error("Link creation was not confirmed. Create a new link or revoke access before sharing again.");
      if (action === "revoke" && result?.ok !== true) throw new Error("Revocation was not confirmed. Reconnect and revoke access again before assuming the link is closed.");
      if (!mounted.current) return false;
      setUrl(action === "create" ? new URL(`/share/${result!.token}`, window.location.origin).href : "");
      setFeedback({ level: 'info', message: action === "create" ? "Read-only link created. It expires in 30 days." : "Shared link revoked. It can no longer be opened." });
      return true;
    } catch (error) {
      if (mounted.current) setFeedback({ level: 'error', message: error instanceof Error && error.name !== "AbortError" ? error.message : "Sharing unconfirmed. Reconnect, then create a new link or revoke access." });
      return false;
    } finally { window.clearTimeout(timer); inflight.current = undefined; if (mounted.current) setPending(undefined); }
  };
  return <ModalShell open title="Share session" closeLabel="Close share dialog" className="cli-share-modal share-dialog" closeDisabled={!!pending} onClose={props.onClose}>
    <div class="share-context"><span class="share-context-icon"><ShareIcon /></span><div><strong title={props.title}>{props.title}</strong><small>Conversation and recorded activity</small></div><span class="share-access-badge">Read only</span></div>
    <p class="dialog-description">Anyone with the link can read this conversation. Review its contents before sharing.</p>
    <div class="share-included"><div><strong>Included</strong><span>Messages, tool calls, output and shared files</span></div><div><strong>Access</strong><span>No editing or workspace sidebars</span></div><div><strong>Expires</strong><span>30 days after creation</span></div></div>
    {browser ? <>
      <div class="share-create-row"><p>A new link replaces the previous session link.</p><button type="button" class="modal-primary-btn" disabled={!!pending || !props.connected} onClick={() => void request("create")}>{pending === 'create' ? 'Creating link…' : url ? 'Create replacement link' : 'Create read-only link'}</button></div>
      {url ? <div class="task-share-result"><ShareLinkField url={url} label="Session link" disabled={!!pending} onFeedback={setFeedback}/><div class="share-link-meta"><small>Anyone with the link · Read only</small><a href={url} target="_blank" rel="noopener noreferrer">Open conversation ↗</a></div></div> : null}
    </> : <p class="share-outcome">Open this conversation in the browser dashboard to create a public link using its reachable address.</p>}
    {!props.connected ? <p class="share-outcome" role="status">Reconnect to manage public links.</p> : null}
    {browser ? <ShareAccessReview description="End public access to this conversation, including previously created links." label="Revoke shared link" busy={!!pending} disabled={!props.connected} onConfirm={() => request('revoke')}/> : null}
  </ModalShell>;
}

function WorkingMessage({ startedAt, lastActivityAt, retry }: {
  startedAt?: number;
  lastActivityAt: number;
  retry?: DashboardCliSessionSummary['responseRetry'];
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const quietSince = Math.max(lastActivityAt, startedAt ?? 0);
  const quiet = quietSince > 0 && now - quietSince >= 30_000;
  if (retry) return <div class="cli-live-activity" role="status">
    <strong>{retry.capacity ? "Model at capacity" : "Response interrupted"}</strong>
    <span aria-live="off">{retry.retryAt > now
      ? `Retry ${retry.attempt} of ${retry.maxAttempts} in ${formatElapsed(retry.retryAt - now)}`
      : `Retry ${retry.attempt} of ${retry.maxAttempts} due. Waiting for the provider.`}</span>
  </div>;
  return <div class="cli-live-activity" role="status" aria-live="polite">
    {!quiet ? <span class="cli-live-spinner" aria-hidden="true" /> : null}
    <strong>{quiet ? "Waiting for activity" : "Thinking"}</strong>
    <span aria-live="off">{quietSince > 0
      ? `Last update ${formatElapsed(Math.max(0, now - quietSince))} ago` : null}</span>
  </div>;
}

function activityTitle(kind: DashboardCliSessionMessage["kind"]): string {
  switch (kind) {
    case "reasoning": return "Thinking";
    case "plan": return "Plan";
    case "command": return "Ran commands";
    case "file-change": return "File changes";
    case "tool-call": return "Tool call";
    case "collaboration": return "Agent activity";
    case "web-search": return "Web search";
    case "image": return "Image activity";
    case "review": return "Review";
    case "compaction": return "Context compacted";
    case "error": return "Error";
    default: return "Codex activity";
  }
}

function activityMeta(message: DashboardCliSessionMessage): string {
  const values = [message.subtitle];
  if (message.durationMs !== undefined) values.push(formatDuration(message.durationMs));
  if (message.exitCode) values.push(`exit ${message.exitCode}`);
  return values.filter(Boolean).join(" · ");
}
function DeleteConfirmation(props: { title: string; compact?: boolean; onCancel: () => void; onDelete: () => void }) {
  const accessibility = useModalAccessibility(true, props.onCancel);
  return createPortal(
    <div class="cli-delete-overlay" role="presentation" onPointerDown={accessibility.onBackdropPointerDown} onMouseDown={accessibility.onBackdropMouseDown} onClick={accessibility.onBackdropClick}>
      <section ref={accessibility.modalRef} class="cli-delete-confirm" role="alertdialog" aria-modal="true" aria-label={`Delete ${props.title} permanently`} tabIndex={-1} onKeyDown={accessibility.onKeyDown}>
        <div class="cli-delete-confirm-copy"><TrashIcon /><span><strong>Delete permanently?</strong> {props.title} cannot be recovered.</span></div>
        <div class="cli-delete-confirm-actions"><button type="button" class="cli-secondary-button" onClick={props.onCancel}>Cancel</button><button type="button" class="cli-danger-button" onClick={props.onDelete}>Delete</button></div>
      </section>
    </div>,
    document.body
  );
}
function InlineError(props: { text: string; retry: () => void }) {
  const unavailable = /CLI is not available/i.test(props.text);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const copyInstall = (): void => {
    void navigator.clipboard.writeText("npm install -g @openai/codex").then(() => setCopied(true), () => setCopyFailed(true));
  };
  return <div class="cli-inline-state is-error" role="alert"><strong>{unavailable ? "Codex CLI not found" : "Something went wrong"}</strong><span>{props.text}</span>{unavailable ? <div class="cli-install-command"><code>npm install -g @openai/codex</code><button type="button" onClick={copyInstall}>{copied ? "Copied" : copyFailed ? "Copy failed; select command" : "Copy"}</button></div> : null}<button type="button" onClick={props.retry}>Try again</button></div>;
}

function activityLabel(message: DashboardCliSessionMessage): string {
  if (message.kind === "reasoning") return "Thinking";
  if (message.kind === "command") return (message.status === "inProgress" ? "Running " : message.status === "failed" ? "Failed " : "Ran ") + (message.command ?? message.text).split("\n")[0];
  return message.title ?? activityTitle(message.kind);
}
function EmptySessions(props: { simple?:boolean; search: boolean; section: CliSessionSection }) {
  const label = props.section === "system" ? "system" : props.section === "archived" ? "archived" : props.section;
  const hint = props.section === "active" ? props.simple ? "Start a chat to see it here." : "Start a Codex chat to see it here." : props.section === "system" ? "Sessions started through MCP will appear here." : props.section === "all" ? "Start a chat to see it here." : "Archived sessions will appear here.";
  return <div class="cli-inline-state"><EmptyFolderIcon /><strong>{props.search ? "No matching sessions" : `No ${label} sessions`}</strong><span>{props.search ? props.simple ? "Try another conversation title." : "Try another title or session ID." : hint}</span></div>;
}
function ConversationEmpty({ archived, logoUri }: { archived: boolean; logoUri?: string }) { return <div class="cli-conversation-empty">{logoUri ? <img src={logoUri} alt="" aria-hidden="true" /> : <CodexSessionIcon />}<h2>No messages yet</h2><p>{archived ? "This archived transcript has no readable messages." : "Send a message below to continue this session."}</p></div>; }
function AssistantMark(){return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>;}

function SessionRailSkeleton() { return <div class="cli-skeleton-list" aria-label="Loading sessions"><i /><i /><i /><i /></div>; }
function MessageSkeleton() { return <div class="cli-message-skeleton" aria-label="Loading messages"><i /><i /><i /></div>; }
function IconButton(props: { label: string; title?: string; disabled?: boolean; danger?: boolean; className?: string; pressed?: boolean; onClick: () => void; children: preact.ComponentChildren }) { return <button type="button" class={`cli-icon-button ${props.className ?? ""} ${props.danger ? "is-danger" : ""}`} disabled={props.disabled} aria-label={props.label} aria-pressed={props.pressed} title={props.title ?? props.label} onClick={props.onClick}>{props.children}</button>; }

function formatTime(value: string | undefined): string { if (!value) return ""; const parsed = Date.parse(value); return Number.isFinite(parsed) ? new Date(parsed).toLocaleString() : ""; }
function formatDuration(durationMs: number): string { if (durationMs < 1000) return `${Math.max(0, Math.round(durationMs))} ms`; if (durationMs < 60_000) return `${(durationMs / 1000).toFixed(durationMs < 10_000 ? 1 : 0)} s`; return `${Math.floor(durationMs / 60_000)}m ${Math.round((durationMs % 60_000) / 1000)}s`; }
export function formatElapsed(durationMs: number): string { if (durationMs < 60_000) return `${Math.floor(Math.max(0, durationMs) / 1000)}s`; return `${Math.floor(durationMs / 60_000)}m ${Math.floor((durationMs % 60_000) / 1000)}s`; }
function relativeTime(value: string | undefined): string { if (!value) return "Unknown"; const parsed = Date.parse(value); if (!Number.isFinite(parsed)) return "Unknown"; const minutes = Math.max(0, Math.round((Date.now() - parsed) / 60_000)); if (minutes < 1) return "Just now"; if (minutes < 60) return `${minutes}m`; const hours = Math.round(minutes / 60); return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`; }
function capitalize(value: string): string { return value.charAt(0).toUpperCase() + value.slice(1); }
export function projectDisplayName(value: string): string {
  const normalized = value.replace(/[\\/]+$/, "");
  return normalized.split(/[\\/]/).at(-1) || value;
}
function sessionMeta(session: DashboardCliSessionSummary): string {
  return session.projectPath ? projectDisplayName(session.projectPath) : "Workspace";
}
function clamp(value: number, minimum: number, maximum = Number.POSITIVE_INFINITY): number { return Math.min(maximum, Math.max(minimum, value)); }
function loadWorkspaceLayout(owner?:string): WorkspaceLayout {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(owner ? `${WORKSPACE_LAYOUT_STORAGE_KEY}:${owner}` : WORKSPACE_LAYOUT_STORAGE_KEY) ?? "{}") as Partial<WorkspaceLayout>;
    return {
      sessionView: parsed.sessionView === "projects" ? "projects" : "compact",
      railWidth: clamp(Number(parsed.railWidth) || DEFAULT_WORKSPACE_LAYOUT.railWidth, 160),
      terminalWidth: clamp(Number(parsed.terminalWidth) || DEFAULT_WORKSPACE_LAYOUT.terminalWidth, 220),
      composerHeight: clamp(Number(parsed.composerHeight) || DEFAULT_WORKSPACE_LAYOUT.composerHeight, 120)
    };
  } catch {
    return DEFAULT_WORKSPACE_LAYOUT;
  }
}
function saveWorkspaceLayout(layout: WorkspaceLayout,owner?:string): void {
  try {
    window.localStorage.setItem(owner ? `${WORKSPACE_LAYOUT_STORAGE_KEY}:${owner}` : WORKSPACE_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // Layout persistence is optional in restricted webviews.
  }
}

function ActivityGlyph({ kind }: { kind: DashboardCliSessionMessage["kind"] }) {
  switch (kind) {
    case "reasoning": return <ReasoningIcon />;
    case "plan": return <SparkIcon />;
    case "command": return <TerminalIcon />;
    case "file-change": return <FileIcon />;
    case "tool-call": return <ToolIcon />;
    case "collaboration": return <ForkIcon />;
    case "web-search": return <SearchIcon />;
    case "image": return <ImageIcon />;
    case "review": return <ReviewIcon />;
    case "compaction": return <ArchiveIcon />;
    case "error": return <WarningIcon />;
    default: return <CodexSessionIcon />;
  }
}

function Icon({ children }: { children: preact.ComponentChildren }) { return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">{children}</svg>; }
function TaskActivityIcon() { return <Icon><rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" stroke-width="1.7" /><path d="M9 4v16M15 4v16M6 8v4m6-4v7m6-7v2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></Icon>; }
function SessionListIcon() { return <Icon><path d="M4 6h16M4 12h16M4 18h16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></Icon>; }
function SidebarIcon() { return <Icon><rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M9 4v16" fill="none" stroke="currentColor" stroke-width="1.7"/></Icon>; }
function DashboardIcon() { return <Icon><rect x="4" y="4" width="6" height="6" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="14" y="4" width="6" height="6" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="4" y="14" width="6" height="6" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="14" y="14" width="6" height="6" rx="1" fill="none" stroke="currentColor" stroke-width="1.6"/></Icon>; }
function CodexSessionIcon() { return <Icon><path d="M4 7a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-6l-5 3v-3.2A3 3 0 0 1 4 15V7Z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m8.2 12 2.5 2.5 5.2-5.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function CloseIcon() { return <Icon><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></Icon>; }
function SearchIcon() { return <Icon><circle cx="10.8" cy="10.8" r="6.3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="m15.5 15.5 4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></Icon>; }
function RetryIcon() { return <Icon><path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function CopyIcon() { return <Icon><rect x="8" y="8" width="10" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" fill="none" stroke="currentColor" stroke-width="1.6"/></Icon>; }
function ArchiveIcon() { return <Icon><path d="M4 7h16v12H4zM3 4h18v3H3zM9 11h6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/></Icon>; }
function RestoreIcon() { return <Icon><path d="M4 9a8 8 0 1 1 .8 7M4 4v5h5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function TrashIcon() { return <Icon><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function SparkIcon() { return <Icon><path d="m12 3 1.2 4.1L17 9l-3.8 1.9L12 15l-1.2-4.1L7 9l3.8-1.9L12 3Zm6 11 .7 2.3L21 17.5l-2.3 1.2L18 21l-.7-2.3-2.3-1.2 2.3-1.2L18 14Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></Icon>; }
function ReasoningIcon() { return <Icon><path d="M9 18h6M10 21h4M8.5 15.5C6.9 14.4 6 12.6 6 10.6a6 6 0 1 1 12 0c0 2-.9 3.8-2.5 4.9-.5.4-.8.9-.8 1.5H9.3c0-.6-.3-1.1-.8-1.5Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function ShieldIcon() { return <Icon><path d="M12 3 5 6v5c0 4.6 2.9 8.2 7 10 4.1-1.8 7-5.4 7-10V6l-7-3Zm-3 9 2 2 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></Icon>; }
function SendIcon() { return <Icon><path d="M12 19V5m-6 6 6-6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function PromoteIcon() { return <Icon><path d="M6 5h12m-6 14V9m-4 4 4-4 4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></Icon>; }
function GoalIcon() { return <Icon><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.7" /><circle cx="12" cy="12" r="4" stroke="currentColor" stroke-width="1.7" /><circle cx="12" cy="12" r="1" fill="currentColor" /></Icon>; }
function QueueIcon() { return <Icon><path d="M8 5h12M8 12h12M8 19h12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /><circle cx="4" cy="5" r="1" fill="currentColor" /><circle cx="4" cy="12" r="1" fill="currentColor" /><circle cx="4" cy="19" r="1" fill="currentColor" /></Icon>; }
function StopIcon() { return <Icon><rect x="7" y="7" width="10" height="10" rx="1.5" fill="currentColor"/></Icon>; }
function PlayIcon() { return <Icon><path d="m8 5 11 7-11 7Z" fill="currentColor" /></Icon>; }
export function AutoResumeIcon(props: { enabled: boolean; goal: boolean }) { return <Icon><path d="M20 8V3l-3 3a9 9 0 1 0 3.5 9M20 8h-5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>{props.enabled ? <path data-state="enabled" d="m10 8 6 4-6 4V8Z" fill="currentColor" stroke-linejoin="round"/> : <path data-state="paused" d="M10 9v6m4-6v6" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/>}</Icon>; }
function AttachmentIcon() { return <Icon><path d="m8 12 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l8-8m-5 11 8-8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function EmptyFolderIcon() { return <Icon><path d="M3 7h7l2 2h9v10H3V7Zm0 0V5h7l2 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></Icon>; }
function PlusIcon() { return <Icon><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></Icon>; }
function MoreIcon() { return <Icon><circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/></Icon>; }
function PencilIcon() { return <Icon><path d="m4 20 4.2-1 10.4-10.4a2 2 0 0 0-2.8-2.8L5.4 16.2 4 20Zm10.5-12.9 2.8 2.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></Icon>; }
function ForkIcon() { return <Icon><circle cx="7" cy="5" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="17" cy="5" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="19" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M7 7v2c0 3 2 4 5 4s5-1 5-4V7M12 13v4" fill="none" stroke="currentColor" stroke-width="1.6"/></Icon>; }
function LinkIcon() { return <Icon><path d="m9.5 14.5 5-5M7 16.8l-1 .9a3.3 3.3 0 0 1-4.7-4.7l3.2-3.2a3.3 3.3 0 0 1 4.7 0M17 7.2l1-.9a3.3 3.3 0 0 1 4.7 4.7l-3.2 3.2a3.3 3.3 0 0 1-4.7 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></Icon>; }
function ShareIcon() { return <Icon><circle cx="18" cy="5" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="6" cy="12" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="18" cy="19" r="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m8 11 8-5M8 13l8 5" fill="none" stroke="currentColor" stroke-width="1.6"/></Icon>; }
function TerminalIcon() { return <Icon><path d="m5 7 4 4-4 4m6 1h7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function BrowserIcon() { return <Icon><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.6"/><ellipse cx="12" cy="12" rx="4" ry="9" stroke="currentColor" stroke-width="1.6"/><path d="M3 12h18M5 7h14M5 17h14" stroke="currentColor" stroke-width="1.4"/></Icon>; }
function PanelIcon() { return <Icon><rect x="3.5" y="4" width="17" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M15 4v16M7 9h4M7 12h4M7 15h3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></Icon>; }
function ToolIcon() { return <Icon><path d="m14 6 4 4 3-3a6 6 0 0 1-8 7l-6 6a2.1 2.1 0 0 1-3-3l6-6a6 6 0 0 1 7-8l-3 3Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function ImageIcon() { return <Icon><rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="9" cy="10" r="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="m4 17 5-4 3 2 3-3 5 5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></Icon>; }
function ReviewIcon() { return <Icon><path d="M4 5h16v12H8l-4 4V5Zm4 4h8m-8 4h5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function WarningIcon() { return <Icon><path d="M12 3 2.8 20h18.4L12 3Zm0 6v5m0 3h.01" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function CheckIcon() { return <Icon><path d="m5 12 4 4L19 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function ChevronIcon() { return <Icon><path d="m8 10 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></Icon>; }
function FilterIcon() { return <Icon><path d="M4 5h16l-6 7v6l-4 2v-8z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></Icon>; }
function ApiIcon() { return <Icon><circle cx="6" cy="6" r="2.2" fill="none" stroke="currentColor" stroke-width="1.7" /><circle cx="18" cy="6" r="2.2" fill="none" stroke="currentColor" stroke-width="1.7" /><circle cx="12" cy="18" r="2.2" fill="none" stroke="currentColor" stroke-width="1.7" /><path d="M8.2 6h7.6M7.4 7.8l3.2 7.8m6-7.8-3.2 7.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></Icon>; }
function SignOutIcon() { return <Icon><path d="M14 5h5v14h-5M4 12h11m-4-4 4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" /></Icon>; }

function QuoteIcon() { return <Icon><path d="M4 6h6v7H7c0 2-1 3-3 4m10-11h6v7h-3c0 2-1 3-3 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" /></Icon>; }

export function QueuedMessages({ queue, onRefresh }: { queue: ReturnType<typeof useCliMessageQueue>; onRefresh: () => void }) {
  queue = { ...queue, items: queue.items.filter(item => item.state !== 'sent') };
  const items = queue.items;
  const movable = items.filter(item => item.state === 'queued' && item.durable);
  const firstWaiting = items.find(item => item.state === 'queued');
  const rowUnderPointer = (event: PointerEvent) => {
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-queue-item]');
    const id = row?.dataset['queueItem'];
    return movable.find(item => item.id === id)?.id;
  };
  if (!items.length) return null;
  return <div class="cli-local-queue" aria-label="Local message queue">
    {items.map(item => {
      const text = parseQuestionReply(item.draft.text)?.map(({ question, answer }) => `${question} ${answer}`).join('\n') ?? item.draft.text;
      const position = movable.indexOf(item);
      return <details key={item.id} data-queue-item={item.id} class={`cli-goal-strip cli-queued-message is-${item.state}`}>
      <summary title="Expand message, attachments, and error details">
        {queue.ready && position >= 0 && movable.length > 1 ? <button type="button" class="cli-goal-mark cli-queue-drag-handle"
          aria-label={`Reorder queued message ${position + 1} of ${movable.length}`} title="Drag to reorder or use Up and Down arrows" onClick={event => { event.preventDefault(); event.stopPropagation(); }}
          onPointerDown={event => { if (event.button === 0 && event.isPrimary) event.currentTarget.setPointerCapture(event.pointerId); }}
          onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) { const target = rowUnderPointer(event); if (target) void queue.reorder(item.id, target); } }}
          onKeyDown={event => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            const target = movable[position + (event.key === 'ArrowUp' ? -1 : 1)];
            if (target) void queue.reorder(item.id, target.id);
          }}><QueueIcon /></button> : <span class="cli-goal-mark" aria-hidden="true">{item.state === 'sending' ? <span class="cli-live-spinner" /> : <QueueIcon />}</span>}
        <span class="cli-queued-message-copy">{text || item.draft.attachments[0]?.name || 'Attachment'}</span>
        {item.draft.attachments[0]?.kind === 'image' && item.state !== 'sending' ? <img class="cli-queued-message-thumb" src={item.draft.attachments[0].data} alt="" /> : null}
        {item.error ? <span role="alert" class="cli-queue-error-icon" title={item.error} aria-label={item.error}><WarningIcon /></span> : null}
      <span class="cli-queued-message-actions" onClick={event => { event.preventDefault(); event.stopPropagation(); }}>
        {item.state === 'queued' && !item.steerRequested ? <button type="button" class="cli-queued-steer" disabled={!queue.ready || item.durable === false} onClick={() => queue.steerNow(item.id)}><span>Steer</span></button> : null}
        {item.state === 'queued' && item.steerRequested ? <button type="button" class="cli-queued-steer" disabled={!queue.ready} title="Keep this message queued until the active turn finishes" onClick={() => { void queue.queueForLater(item.id); }}><span>Queue</span></button> : null}
        {item.state === 'uncertain' ? <button type="button" class="cli-icon-button cli-goal-control" aria-label="Check session" title="Check session" onClick={onRefresh}><RetryIcon /></button> : null}
        {item.state === 'queued' && !item.steerRequested && item !== firstWaiting ? <button type="button" class="cli-icon-button cli-goal-control" aria-label="Promote queued message" title="Move to the front of the queue" disabled={!queue.ready || item.durable === false} onClick={() => queue.sendNow(item.id)}><PromoteIcon /></button> : null}
        {item.state !== 'sending' && !(item.state === 'queued' && item.steerRequested) ? <button type="button" class="cli-icon-button cli-goal-control is-danger" aria-label="Delete queued message" title="Delete" onClick={() => { void queue.remove(item.id); }}><TrashIcon /></button> : null}
        {item.state !== 'sending' ? <button type="button" class="cli-icon-button cli-goal-control" aria-label="Edit queued message" title="Edit queued message" onClick={() => { void queue.remove(item.id, true); }}><PencilIcon /></button> : null}
      </span>
      <ChevronIcon />
      </summary>
      <div class="cli-queued-message-expanded">{item.error ? <p class="cli-queued-message-error">{item.error}</p> : null}{text ? <p>{text}</p> : null}{item.draft.attachments.length ? <div class="cli-queued-attachments">{item.draft.attachments.map(attachment => attachment.kind === 'image' ? <img key={attachment.id} src={attachment.data} alt={attachment.name} /> : <span key={attachment.id}>{attachment.name}</span>)}</div> : null}{queue.connected && (item.state === 'failed' || item.state === 'uncertain') ? <div><button type="button" class="cli-queued-steer" aria-label="Resend queued message" onClick={() => queue.resend(item.id)}>Resend</button></div> : null}</div>
    </details>;
    })}
  </div>;
}
