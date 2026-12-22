import { readFileSync } from "fs";
import type { DashboardAccountViewModel } from '../src/domain/dashboard/types';
import { describe, expect, it } from "vitest";
import {
  collectSessionImages,
  consolidateSessionMessages,
  groupCompletedTurns,
  summarizeChangedFiles,
  summarizeTurnChanges,
  parseDiffLines,
  countPeerSessions,
  getMessagePrompt,
  getSessionGoal,
  getCompletedTurnCopyText,
  parseQuestionReply,
  consolidatedActivityLabel,
  splitMessageParagraphs,
  filterCliSessionsBySection,
  shouldShowLatestButton,
  canonicalWebPath,
  cliSessionIndicator,
  sessionQuotaWaitingMessage,
  isInlineSessionNotice
} from "../webview-src/dashboard/cliSessionsModal";
import { reconcileCliSessionStatus, reconcileCliSessionStatuses } from "../webview-src/dashboard/cliSessionLiveState";
import { shouldPatchDashboardSettingOptimistically } from "../webview-src/dashboard/settingsOverlay";
import { getDashboardCopy } from "../src/application/dashboard/copy";
import { canConfigureCodexSessionAutoResume, codexGoalActivityLabel, isCodexSessionRunning, isCodexSessionRunningForDisplay, showsCodexSessionAutoResume } from "../src/domain/codexSessionState";

describe("sessions sidebar layout", () => {
  it.each([false, true])('keeps model changes outside completed-work disclosures (running %s)', running => {
    const change = { id: 'model-change', kind: 'model-change' as const, text: 'Model changed from fast to quality.', status: 'completed' as const };
    const messages = [
      { id: 'user', role: 'user' as const, text: 'Continue' },
      { id: 'thinking', kind: 'reasoning' as const, text: 'Working', status: 'completed' as const },
      change,
      { id: 'reply', role: 'assistant' as const, text: 'Done' }
    ];
    const grouped = groupCompletedTurns(consolidateSessionMessages(messages), running);
    expect(grouped).toContainEqual(change);
    expect(grouped.find(item => 'items' in item && item.items.some(activity => activity.id === change.id))).toBeUndefined();
  });
  it('keeps native capacity errors and retry events in the transcript while ordinary failures use toasts', () => {
    expect(isInlineSessionNotice({ id: 'capacity', kind: 'error', text: 'Selected model is at capacity.', status: 'failed' })).toBe(true);
    expect(isInlineSessionNotice({ id: 'retry', kind: 'error', text: 'Reconnecting... 2/5', status: 'inProgress' })).toBe(true);
    expect(isInlineSessionNotice({ id: 'retry-done', kind: 'error', title: 'Retry attempt', text: 'Retry in 5 seconds.', status: 'completed' })).toBe(true);
    expect(isInlineSessionNotice({ id: 'warning', kind: 'tool-call', title: 'Used Session warning', text: 'Selected model is at capacity.', status: 'unknown' })).toBe(true);
    expect(isInlineSessionNotice({ id: 'tool', kind: 'tool-call', text: 'Selected model is at capacity.', status: 'completed' })).toBe(false);
    expect(isInlineSessionNotice({ id: 'failure', kind: 'error', text: 'File save failed.', status: 'failed' })).toBe(false);
  });
  it("uses the compact browser toolbar and anchored three-dot menu", () => {
    const source = readFileSync("webview-src/dashboard/workspaceBrowser.tsx", "utf8");
    expect(source).toMatch(/import \{ WorkspaceMenu \} from ['"]\.\/workspaceMenu['"]/);
    expect(source).toContain('label="Browser menu"');
    expect(source).toContain('class="workspace-browser-icon-button"');
    expect(source).toContain('Control page / select element');
  });
  it("normalizes browser addresses before native navigation", () => {
    const source = readFileSync("webview-src/dashboard/workspaceBrowser.tsx", "utf8");
    expect(source).toContain("export function normalizeBrowserInput");
    expect(source).toContain("return `https://${input}`");
    expect(source).not.toContain('class="workspace-browser-page-tabs"');
  });
  it("keeps Browser out of the default tool tabs and labels opened pages by title", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    expect(source).toContain("const emptyWorkspaceProject = (): WorkspaceProjectState => ({ tabs: ['env'], active: 'env' });");
    expect(source).toContain("const retained = entry.tabs.flatMap");
    expect(source).toContain("props.browserPages.find(page => page.id === path)?.title");
    expect(source).toContain("if (tab.startsWith('browser:'))");
    expect(source).not.toContain("window.open(url");
    expect(source).toContain("openContextTab('browser', undefined, url)");
    expect(source).toContain('link.download = ""');
    expect(source).not.toContain('openInternal: (url: string) => openContextTab("browser"');
  });
  it("merges system and session information into the compact Information view", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    expect(source).toContain('aria-label="System and session information"');
    expect(source).toContain("<SystemStatusRows peer={{ id: 'environment-system'");
    expect(source).toContain("systemInfoEnabled={props.systemInfoEnabled}");
    expect(source).toContain("props.session?.sessionSurface === 'desktop' ? 'ChatGPT'");
    expect(source).toContain("props.session?.sessionSurface === 'app-server' ? 'App Server'");
    expect(source).toContain("standalone={props.standalone === true}");
    expect(source).not.toContain('key="System information"');
    expect(source).not.toContain('key="Session" title="Session"');
    expect(source).toContain("kind === 'env' ? 'Info'");
    expect(source).toContain("kind==='env'?'Info'");
  });
  it("prioritizes running status over unseen and attention dots", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    expect(source).toContain('const indicator = running ? "running" : cliSessionIndicator(');
  });

  it('shows quota waiting only for the blocked session and clears it on resume, completion, pause, or opt-out', () => {
    const session = { id: 'quota', status: 'idle' as const, interrupted: true };
    const error = { id: 'error', kind: 'error' as const, text: 'You have hit your usage limit' };
    const waiting = "Quota-limited. Recovery is pending.";
    const status = (s = session, messages = [error], live = undefined, automatic = true, connected = true, running = false) => sessionQuotaWaitingMessage(s, messages, live, [], automatic, connected, running);
    expect(status()).toBe('Quota-limited. Recovery is pending.');
    expect(status(session, [error], undefined, true, false)).toBe('Waiting for connection to check quota and resume automatically.');
    expect(status(session, [error], undefined, false)).toBeUndefined();
    expect(status(session, [error], undefined, true, true, true)).toBeUndefined();
    for (const patch of [{ archived: true }, { autoResumeEnabled: false }, { queueEnabled: true }, { goal: { objective: 'Paused', status: 'paused' } }]) expect(status({ ...session, ...patch })).toBeUndefined();
    expect(sessionQuotaWaitingMessage(session, [error, { id: 'new', role: 'user', text: 'Next task' }], undefined, [], true, true, false)).toBeUndefined();
    expect(sessionQuotaWaitingMessage(session, [error], { sessionId: 'quota', streamId: 'done', status: 'completed', updatedAt: 1 }, [], true, true, false)).toBeUndefined();
    const account = { enabled: true, metrics: [{ key: 'hourly', label: '5h', visible: true, percentage: 50 }] } as never;
    expect(sessionQuotaWaitingMessage(session, [error], undefined, [account], true, true, false)).toBe('Quota-limited. Recovery is pending.');
    const withQuota = (percentage: number) => ({ enabled: true, metrics: [
      { key: 'hourly', visible: true, percentage }, { key: 'weekly', visible: true, percentage: 2 },
      { key: 'review', visible: true, percentage: 0 }
    ] }) as DashboardAccountViewModel;
    expect(sessionQuotaWaitingMessage(session, [error], undefined, [withQuota(0.1)], true, true, false)).toBe('Quota-limited. Recovery is pending.');
    expect(sessionQuotaWaitingMessage(session, [error], undefined, [withQuota(0)], true, true, false)).toBe(waiting);
    expect(sessionQuotaWaitingMessage(session, [error], undefined, [{ ...withQuota(0), hasQuotaError: true } as never], true, true, false)).toBe('Quota-limited. Recovery is pending.');
  });
  it("marks completed sessions green and pending requests red", () => {
    const session = { id: "chat", status: "idle" as const, updatedAt: "2026-11-15T00:00:00Z" };
    const key = JSON.stringify(["local", session.id]);
    expect(cliSessionIndicator(session, {}, new Set([key]))).toBe("attention");
    expect(cliSessionIndicator(session, {}, new Set())).toBe("complete");
    expect(cliSessionIndicator(session, { [key]: session.updatedAt }, new Set())).toBe("seen");
    expect(cliSessionIndicator({ ...session, status: "running" }, {}, new Set())).toBe("running");
    expect(cliSessionIndicator({ ...session, status: "running" }, {}, new Set([key]))).toBe("running");
    expect(cliSessionIndicator({ ...session, interrupted: true }, {}, new Set())).toBe("interrupted");
    expect(cliSessionIndicator({ ...session, status: "unknown" }, {}, new Set())).toBe("seen");
    expect(cliSessionIndicator({ ...session, status: "unknown", locked: true }, {}, new Set())).toBe("seen");
    expect(cliSessionIndicator({ ...session, interrupted: true }, { [key]: `${session.updatedAt}:interrupted` }, new Set())).toBe("seen");
    expect(cliSessionIndicator({ ...session, interrupted: true }, { [key]: session.updatedAt }, new Set())).toBe("interrupted");
    expect(cliSessionIndicator({ ...session, interrupted: true, status: "running" }, {}, new Set())).toBe("running");
    expect(cliSessionIndicator({ id: "missing-date", status: "idle", interrupted: true }, {}, new Set())).toBe("interrupted");
    expect(cliSessionIndicator({ id: "missing-date", status: "idle", interrupted: true }, { [JSON.stringify(["local", "missing-date"])]: ":interrupted" }, new Set())).toBe("seen");
  });
  it('keeps the selected local system during transient remote-only discovery', () => {
    const source = readFileSync('webview-src/dashboard/main.tsx', 'utf8');
    expect(source).not.toContain('setSelectedPeerId(pcOptions.find((peer) => peer.local)?.id ?? pcOptions[0]!.id)');
    expect(source).toContain('connectedPeers.some(peer => peer.local) ? connectedPeers : [{ id: "local"');
    expect(source).toContain('setSelectedPeerId(session.deviceId ?? "local")');
  });
  it('keeps usage-limit failures inside the originating conversation', () => {
    const source = readFileSync('webview-src/dashboard/main.tsx', 'utf8');
    expect(source).toContain('if (isCodexQuotaInterruption(feedback.message) ||');
  });
  it('shares task actions across every view and keeps task details docked with a single-line header', () => {
    const source = readFileSync('webview-src/dashboard/taskBoard.tsx', 'utf8');
    const primitives = readFileSync('webview-src/dashboard/primitives.tsx', 'utf8');
    expect(source).not.toContain('task-board-shared-heading');
    expect(source.match(/<TaskActions /g)?.length).toBe(4);
    expect(source.match(/onContextMenu={openTaskContextMenu}/g)?.length).toBe(4);
    expect(source).toContain("'deleteCodexCliSession'");
    expect(source).toContain("setConfirmation({ title: 'Delete conversation?'");
    expect(source).toContain("Delete task");
    expect(source).toContain("deleteProjectTask");
    expect(primitives).toContain('return <aside ref={ref} class="task-detail-panel');
    expect(primitives).toContain('title={props.title}');
  });

  it('counts unique changed files in the current turn, retaining changes before steering', () => {
    const messages = [
      { id: 'old', kind: 'file-change' as const, turnId: 'old-turn', text: '', changes: [{ path: 'old.ts', kind: 'update' as const }] },
      { id: 'prompt', role: 'user' as const, turnId: 'current', text: 'Update the files' },
      { id: 'edit', kind: 'file-change' as const, turnId: 'current', text: '', changes: [{ path: 'a.ts', kind: 'update' as const }, { path: 'b.ts', kind: 'add' as const }] },
      { id: 'steer', role: 'user' as const, turnId: 'current', text: 'Also check the result' },
      { id: 'repeat', kind: 'file-change' as const, turnId: 'current', text: '', changes: [{ path: 'a.ts', kind: 'update' as const }] }
    ];
    expect(summarizeTurnChanges(messages)?.files).toBe(2);
    expect(summarizeTurnChanges(messages, 'current')?.files).toBe(2);
    expect(summarizeTurnChanges(messages, 'new-turn')).toBeUndefined();
    expect(summarizeTurnChanges([...messages, { id: 'next', role: 'user', turnId: 'next-turn', text: 'New task' }])).toBeUndefined();
    expect(summarizeTurnChanges(messages.map(({ turnId: _turnId, ...message }) => message))?.files).toBe(1);
    expect(summarizeTurnChanges([])).toBeUndefined();
    expect(summarizeTurnChanges([{id:'old-partial',kind:'file-change',text:'',changes:[{path:'old.ts',kind:'update'}]}], 'new-turn')).toBeUndefined();
    expect(summarizeTurnChanges([{ id: 'partial', kind: 'file-change', text: '', changes: [{ path: 'only.ts', kind: 'delete' }] }])?.files).toBe(1);
  });
  it("shows interrupted-work resume preferences while preserving explicit queue review", () => {
    const interrupted = { status: "idle" as const, interrupted: true };
    expect(showsCodexSessionAutoResume({ status: "running" })).toBe(true);
    expect(showsCodexSessionAutoResume(interrupted)).toBe(true);
    for (const patch of [{ interrupted: false }, { archived: true }, { queueEnabled: true }, { queueError: "Unconfirmed start" }, { status: "unknown" as const }]) {
      expect(showsCodexSessionAutoResume({ ...interrupted, ...patch })).toBe(false);
    }
    expect(showsCodexSessionAutoResume({ ...interrupted, queueEnabled: false })).toBe(true);
    expect(showsCodexSessionAutoResume({ status: "idle" })).toBe(false);
    for (const patch of [{ subAgent: true }, { parentSessionId: 'parent' }, { goal: { objective: 'Done', status: 'complete' } }, { goal: { objective: 'Paused', status: 'paused' } }])
      expect(showsCodexSessionAutoResume({ ...interrupted, ...patch })).toBe(false);
    expect(readFileSync("webview-src/dashboard/main.tsx", "utf8")).toContain("showsCodexSessionAutoResume(session) ?");
    expect(readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8")).toContain("canConfigureCodexSessionAutoResume(session) ?");
    expect(readFileSync("webview-src/dashboard/taskBoard.tsx", "utf8")).toContain("canConfigureCodexSessionAutoResume(task.session) ?");
  });

  it("keeps Auto Resume preferences available for idle sessions without changing resume eligibility", () => {
    const idle = { status: 'idle' as const, id: 'session', title: 'Session', projectPath: '/project', updatedAt: 1 };
    for (const patch of [{}, { interrupted: false }, { status: 'unknown' as const }, { queueEnabled: true }, { goal: { objective: 'Done', status: 'complete' } }, { goal: { objective: 'Paused', status: 'paused' } }]) {
      expect(canConfigureCodexSessionAutoResume({ ...idle, ...patch })).toBe(true);
      expect(showsCodexSessionAutoResume({ ...idle, ...patch })).toBe(false);
    }
    for (const patch of [{ archived: true }, { subAgent: true }, { parentSessionId: 'parent' }, { provider: 'claude' as const }])
      expect(canConfigureCodexSessionAutoResume({ ...idle, ...patch })).toBe(false);
  });

  it("blocks unverified access changes and checks running state when sending", () => {
    expect(isCodexSessionRunning({ status: "unknown" })).toBe(true);
    expect(isCodexSessionRunningForDisplay({ status: "running" })).toBe(true);
    expect(isCodexSessionRunningForDisplay({ status: "running", statusError: "Session status is stale." })).toBe(false);
    expect(isCodexSessionRunningForDisplay({ status: "unknown" })).toBe(false);
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    expect(source).toContain('"Status unavailable"');
    expect(source).toContain("Running state will be checked when sending");
    expect(source).toContain('placeholder={props.simple ? presentation.composerPlaceholder : `Message ${runtimeName}…`}');
    expect(source).toContain('onRetryFeedback={messageQueue.error ? messageQueue.retryLoad : sessionReadError ? props.onRefreshMessages : undefined}');
    expect(source).not.toContain('class="cli-workspace-feedback is-warning"');
    expect(source).toContain('accessDisabled={props.connected === false || access.pending || props.selectedSession.status === "unknown"}');
    expect(source).toContain('stopDisabled={props.connected === false}');
  });
  it("keeps a completed live turn idle across a stale session-list refresh", () => {
    const sessions = [{ id: "s", title: "Task", status: "running" as const }];
    const live = { [JSON.stringify(["local", "s"])]: { sessionId: "s", streamId: "stream", sequence: 4, updatedAt: 4, status: "completed" as const, messages: [] } };
    expect(reconcileCliSessionStatuses(sessions, live)[0]).toMatchObject({ status: "idle", canStop: false });
    expect(reconcileCliSessionStatus({ ...sessions[0], status: "running" }, live).status).toBe("idle");
  });
  it("keeps running spinners visible beside workspace row actions", () => {
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    expect(css).toContain(".cli-workspace .cli-session-row.is-running:has(.cli-session-row-actions button) .cli-session-row-status { z-index: 2;");
    expect(css).toMatch(/\.cli-workspace \.cli-session-row\.is-running \.cli-session-row-status \{\r?\n  position: relative;/);
    expect(css).toContain("grid-column: 2;");
    expect(css).not.toContain(".cli-workspace .cli-session-row:has(.cli-session-row-actions button) .cli-session-spinner { visibility: hidden; }");
    expect(source).toContain("function SessionRowMenu");
    expect(source).toContain('aria-label={`Actions for ${session.title}`}');
    expect(css).toContain(".cli-workspace .cli-session-row:hover .cli-session-row-menu-wrap");
  });
  it("keeps queued sends single-shot and compresses the phone quota row", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(source).toContain("items: queue.items.filter(item => item.state !== 'sent')");
    expect(source).not.toContain('> <span>Steering…</span>');
    expect(source).toContain("canDispatch: queueDispatchReady && !props.stopping && (followUpMode");
    expect(css).toContain("@media (max-width: 480px)");
    expect(css).toContain(".cli-turn-quota small { display: none; }");
    expect(source).toContain("item.state !== 'sending' ? <button type=\"button\" class=\"cli-icon-button cli-goal-control\" aria-label=\"Edit queued message\"");
    expect(css).toContain(".cli-workspace .cli-local-queue { width: auto; max-width: none; margin: 2px 16px 0;");
  });
  it("fences rapid new-chat submissions before the request marker renders", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const queue = readFileSync("webview-src/dashboard/cliMessageQueue.ts", "utf8");
    expect(source).toContain("newChatSubmitPendingRef.current");
    expect(source).toContain("newChatSubmitPending || !draftReadyKeys.has(draftKey)");
    expect(source).toContain("This message was just sent. Check the conversation before sending it again.");
    expect(source).toContain("CLI_DUPLICATE_SUBMISSION_WINDOW_MS");
    expect(queue).toContain("This message is already queued or being sent");
  });
  it("shows short action toasts while preserving live status and tool copy controls", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(main).not.toContain('if (next.level === "info") return;');
    expect(source).toContain("function CopySnippet");
    expect(main).not.toContain('if (feedback.level === "info") return;');
    expect(source).toContain("if (notice.level !== 'info') props.onActionFeedback(notice)");
    expect(source).toContain("setComposerFeedback(notice.level === 'error' ? undefined : notice); props.onActionFeedback(notice);");
    expect(main).toContain("onActionFeedback={showNotice}");
    expect(main).not.toContain('feedback.message.startsWith("The session action completed, but the session list could not refresh:")');
    expect(css).toContain("touch-action: pan-x");
    expect(source).toContain("Reconnecting…");
    expect(source).not.toContain("Reconnecting. Your draft is saved; sending is available after the conversation reconnects.");
    expect(source).toContain("function ImagePreview");
    expect(source).toContain("function ImageLightbox");
      expect(source).toContain("Math.hypot(dx, dy)");
      expect(source).toContain("touchGesture");
      expect(css).toContain("touch-action: none");
    expect(source).toContain('closest("summary,button,img")) followLatestRef.current = false');
    expect(source).toContain("setPreview({ src: event.target.getAttribute('src') || event.target.src, alt: event.target.alt })");
    expect(source).toContain('aria-label="Close image preview"');
      expect(source).toContain('aria-label="Download image"');
      expect(source).toContain('download={`codex-image-${index + 1}`}');
      expect(source).toContain('class="cli-attachment-preview"');
      expect(source).toContain('aria-label={`Preview ${file.name}`}');
    expect(source).toContain('class="cli-code-surface"');
    expect(source).toContain('copyLabel={failed ? "Copy error" : "Copy result"}');
    expect(css).toContain("overflow-x: auto");
    expect(css).toContain("cli-code-copy-float");
    expect(css).toContain("cli-image-lightbox");
    expect(css).toContain("white-space: nowrap; text-overflow: ellipsis");
  });

  it("keeps one browser workspace logo and reads deep links independently of the catalogue", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const brandStart = source.indexOf('class="cli-rail-brand"');
    const brand = source.slice(brandStart, source.indexOf("</button>", brandStart));

    expect(brand).toContain("props.logoUri");
    expect(source).toContain("createPortal(sidebarToggle, sidebarToggleTarget)");
    expect(source).not.toContain("if (props.taskBoardActive) setRailCollapsed(true)");
    expect(brand).not.toContain('<strong>Team</strong>');
    expect(brand).toContain('<strong>Codex</strong>');
    expect(brand).toContain('aria-label="Dashboard home"');
    expect(brand).toContain('selectNewRequest(); if (mobileLayout) setRailCollapsed(true); props.onDashboard();');
    expect(brand).not.toContain('aria-haspopup');
    expect(main).toContain('if (connected && !session?.archived) requestCliSessionMessages(route.id, route.deviceId, reconnected)');
    const catalogue = main.slice(main.indexOf('const routeId = getCliSessionIdFromPath'), main.indexOf('if (explicitRefresh)', main.indexOf('const routeId = getCliSessionIdFromPath')));
    expect(catalogue).not.toContain('navigateDashboardPath("/workspace"');
  });

  it("shows Latest only for hidden content below the viewport and avoids threshold flicker", () => {
    expect(shouldShowLatestButton(500, 600, 0)).toBe(false);
    expect(shouldShowLatestButton(601, 600, 0)).toBe(false);
    expect(shouldShowLatestButton(1200, 600, 600)).toBe(false);
    expect(shouldShowLatestButton(1200, 600, 555)).toBe(false);
    expect(shouldShowLatestButton(1200, 600, 550)).toBe(true);
    expect(shouldShowLatestButton(1200, 600, 580, true)).toBe(true);
    expect(shouldShowLatestButton(1200, 600, 584, true)).toBe(false);
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(source).toContain('<div class="cli-message-region"><section ref={messageViewportRef}');
    expect(source).toMatch(/<\/section>\s*\{showLatestButton \? <button/);
    expect(css).toContain('.cli-scroll-latest { position: absolute;');
    expect(css).toMatch(/\.cli-scroll-latest \{[^}]*left: 50%; bottom: 12px; transform: translateX\(-50%\);/);
    expect(css).toContain('.cli-workspace .cli-scroll-latest {');
    expect(css).toMatch(/@keyframes cli-scroll-pulse \{[^\n]*translateY\(1px\)[^\n]*translateY\(-2px\)/);
  });

  it("keeps each session title and compact project metadata on one line", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    const renderSession = source.slice(source.indexOf("const renderSession ="), source.indexOf("const returnToSessionList"));
    expect(renderSession).toContain('class="cli-session-row-main has-project"');
    expect(renderSession).toContain("sessionMeta(session)");
    expect(renderSession).toContain('grouped ? <time class="cli-session-row-time"');
    expect(source).toContain('sessions.slice(0,sessionLimits[groupId] ?? 50).map(session => renderSession(session, true))');
    expect(renderSession).toContain("{relativeTime(session.updatedAt)}");
    expect(css).toContain(".cli-session-row-meta > span");
    expect(css).toContain('.cli-workspace :is(.cli-project-sessions,.cli-compact-session-list) .cli-session-row { min-height:32px;');
    expect(css).toContain('.cli-workspace .cli-session-row-select { width: auto; min-width: 0; }');
    expect(css).toContain('.cli-workspace .cli-session-row-status { position: relative; z-index: 1;');
    expect(source).toContain("status === \"running\" || session.locked === true || Boolean(session.statusError)");
    expect(readFileSync("src/services/codexSessionAutoResume.ts", "utf8")).toContain("readNativeCodexSessionRunning(home, sessionId, signal, true)");
  });

  it("offers one copy target with the complete text only after an assistant turn ends", () => {
    const messages = [
      { id: "user-1", kind: "message" as const, role: "user" as const, text: "Build it" },
      { id: "comment-1", kind: "message" as const, role: "assistant" as const, text: "Checking files." },
      { id: "comment-2", kind: "message" as const, role: "assistant" as const, text: "Still working." },
      { id: "user-2", kind: "message" as const, role: "user" as const, text: "And tests?" },
      { id: "answer-2", kind: "message" as const, role: "assistant" as const, text: "Tests passed." }
    ];
    expect([...getCompletedTurnCopyText(messages, true)]).toEqual([["comment-2", "Checking files.\n\nStill working."]]);
    expect([...getCompletedTurnCopyText(messages)]).toEqual([
      ["comment-2", "Checking files.\n\nStill working."],
      ["answer-2", "Tests passed."]
    ]);
  });

  it("renders structured user question replies without showing their raw transport envelope", () => {
    const reply = '<send_user_message_question_reply>\n[{"questionItemId":"hidden","question":"Which layout?","answer":"Compact"},{"question":"Keep copy?","answer":"Once per turn"}]\n</send_user_message_question_reply>';
    expect(parseQuestionReply(reply)).toEqual([
      { question: "Which layout?", answer: "Compact" },
      { question: "Keep copy?", answer: "Once per turn" }
    ]);
    expect(parseQuestionReply("<send_user_message_question_reply>broken</send_user_message_question_reply>")).toBeUndefined();
    expect(parseQuestionReply("An ordinary message")).toBeUndefined();
  });

  it("keeps Active and Archive session tabs mutually exclusive", () => {
    const sessions = [
      { id: "active", title: "Active", status: "idle" as const },
      { id: "archived", title: "Archived", status: "idle" as const, archived: true },
      { id: "legacy", title: "Legacy", status: "idle" as const, archived: false }
    ];

    expect(filterCliSessionsBySection(sessions, "active").map((session) => session.id)).toEqual(["active", "legacy"]);
    expect(filterCliSessionsBySection(sessions, "archived").map((session) => session.id)).toEqual(["archived"]);
  });

  it("places the project rail below session filters", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    const filters = source.indexOf('class="cli-session-filters"');
    const projects = source.indexOf('class="cli-project-list cli-pc-project-list is-dense-tree"');

    expect(filters).toBeGreaterThan(-1);
    expect(projects).toBeGreaterThan(filters);
    expect(source).not.toContain("<AccountDock");
    expect(source).toContain('class={`cli-account-footer');
    expect(source).toContain('class="cli-account-footer-quota"');
    expect(source).toContain('aria-label="Open account center"');
    const dashboard = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(dashboard).toContain('const view = compact ? accountCenterView : uiPreferences.view;');
    expect(dashboard).toContain('renderSavedAccount(account, view === "list")');
    expect(source).toContain('name="project-path"');
    expect(source).toContain('class="cli-composer-location is-top"');
    expect(source).toContain("!props.projectLocked");
    expect(source).toContain('name="sandbox-mode"');
    expect(source).toContain('name="model"');
    expect(source).toContain('aria-label="Model"');
    expect(source).toContain('name="reasoning-effort"');
    expect(source).toContain("aria-label={props.simple?'Thinking':'Reasoning'}");
    expect(source).toContain("activitySummary(messages)");
    expect(source).not.toContain('class="cli-turn-change-bar"');
    expect(css).toContain(".cli-activity-summary");
    expect(source).toContain('name="sandbox-mode"');
    expect(source).toContain('aria-label="Access mode"');
    expect(source).toContain('label = "Copy assistant turn"');
    expect(source).not.toContain('aria-label="Good response"');
    expect(source).not.toContain('aria-label="Needs improvement"');
    expect(source).toContain('class="cli-message-actions"');
    expect(source).not.toContain('class="cli-message-actions-toggle"');
    expect(source).toContain("isCodexSessionRunningForDisplay(session)");
    expect(source).toContain('isCodexSessionRunning(props.selectedSession)');
    expect(css).toContain(".cli-turn-copy");
    expect(css).toContain('.cli-session-message:hover .cli-message-actions');
    expect(css).toContain('.cli-session-message:focus-within .cli-message-actions');
    const composerStart = source.indexOf("function Composer(");
    const composer = source.slice(composerStart, source.indexOf("function SessionMessage", composerStart));
    expect(composer).not.toContain("<SparkIcon />");
    expect(composer).not.toContain("<ReasoningIcon />");
    expect(source).toContain('function WorkspaceEnvironmentView');
    expect(source).not.toContain('function EnvironmentPopover');
    expect(source).toContain('aria-label="Environment"');
    expect(source).toContain('aria-label="Workspace tools"');
    expect(source).toContain('role="separator"');
    expect(source).toContain('aria-valuenow={Math.round(props.value)}');
    expect(source).toContain('aria-label="Resize message composer"');
    expect(source).toContain("composerHeight");
    expect(source).not.toContain("Session ID</span>");
  });

  it("uses Sessions in navigation while Settings exposes the workspace toggle", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const settings = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");

    expect(main).toContain('"Running sessions"');
    expect(main).not.toContain('"PCs and CLI sessions"');
    expect(main).toContain("mergeCachedCliSessions");
    expect(settings).toContain('"Enable workspace"');
    expect(settings).toContain("Add chats and terminals to this dashboard.");
    const dashboardStart = settings.indexOf('title="Web Dashboard"');
    const dashboardEnd = settings.indexOf("</SettingsToggleBlock>", settings.indexOf("WS Cross System"));
    expect(dashboardStart).toBeGreaterThan(-1);
    expect(dashboardEnd).toBeGreaterThan(dashboardStart);
    expect(settings).not.toContain("Keep connections online");
    expect(settings.slice(dashboardStart, dashboardEnd)).toContain("WS Cross System");
    expect(settings).toContain('onToggle={(enabled) => patchAndSend("webSocketServerEnabled", enabled)}');
  });

  it("keeps the removed CLI path out while retaining restart and parallel settings", () => {
    const settings = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");
    expect(settings).not.toContain("Codex CLI path");
    expect(settings).toContain("settings-panel-desktop");
    expect(settings).toContain("crossWindowAccountModeTitle");
  });

  it("presents Auto Resume as supported and leaves its switch available without Session Integration", () => {
    const settings = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");
    const workbench = readFileSync("src/presentation/workbench/accountsWorkbench.ts", "utf8");
    const autoSwitchStart = settings.indexOf("title={props.copy.autoSwitchTitle}");
    const toggleStart = settings.indexOf("title={props.copy.autoResumeTitle}");
    const toggle = settings.slice(toggleStart, settings.indexOf("/>", toggleStart));
    const autoSwitchEnd = settings.lastIndexOf("</SettingsToggleBlock>", toggleStart);

    expect(getDashboardCopy("en").autoResumeTitle).toBe("Auto resume sessions");
    expect(autoSwitchStart).toBeGreaterThan(-1);
    expect(toggleStart).toBeGreaterThan(-1);
    expect(autoSwitchEnd).toBeGreaterThan(autoSwitchStart);
    expect(toggleStart).toBeGreaterThan(autoSwitchEnd);
    expect(toggle).toContain('onToggle={(enabled) => patchAndSend("autoResumeEnabled", enabled)}');
    expect(settings).not.toContain('title="Open VS Code"');
    expect(settings).not.toContain('autoResumeOpenVsCode');
    expect(toggle).not.toContain("cliIntegrationEnabled");
    expect(toggle).not.toContain("disabled=");
    expect(workbench).toContain("automatic session resume incomplete");
    expect(workbench).not.toContain("Open Sessions and retry");
  });

  it("keeps Auto Resume and its delay independent of Automatic Account Switching", () => {
    const settings = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");
    const switchStart = settings.indexOf("title={props.copy.autoSwitchTitle}");
    const reloadStart = settings.indexOf("title={props.copy.autoSwitchReloadTitle}");
    const resumeStart = settings.indexOf("title={props.copy.autoResumeTitle}");
    const resumeBlock = settings.lastIndexOf("<SettingsToggleBlock", resumeStart);
    const switchEnd = settings.lastIndexOf("</SettingsToggleBlock>", resumeBlock);
    expect(reloadStart).toBe(-1);
    expect(resumeStart).toBeGreaterThan(switchStart);
    expect(settings.slice(switchEnd, resumeBlock).trim()).toBe("</SettingsToggleBlock>");
    const switchContent = settings.slice(switchStart, switchEnd);
    expect(switchContent).toContain('enabled={props.settings.autoSwitchEnabled}');
    expect(switchContent).toContain('class="settings-integration-grid settings-switch-options"');
    for (const title of ["autoResetTitle", "autoSwitchRefreshAllTitle"]) {
      expect(switchContent).toContain(`props.copy.${title}`);
    }
    expect(switchContent).toContain('title="Wait for running sessions"');
    expect(switchContent).not.toContain("autoSwitchReloadTitle");
    expect(switchContent).not.toContain("autoResumeEnabled");
    const resumeContent = settings.slice(resumeBlock, settings.indexOf("settingKey=\"modelCapacityTagsEnabled\"", resumeStart));
    expect(resumeContent).toContain('enabled={props.settings.autoResumeEnabled === true}');
    expect(resumeContent).toContain("autoResumeDelaySeconds");
    expect(resumeContent).not.toContain("autoSwitchEnabled");
  });

  it("returns to the workspace list after archive or delete", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const mutationBlockStart = main.indexOf(
      '(message.action === "archiveCodexCliSession" || message.action === "deleteCodexCliSession")'
    );
    const mutationBlock = main.slice(mutationBlockStart, mutationBlockStart + 350);

    expect(mutationBlockStart).toBeGreaterThan(-1);
    expect(mutationBlock).toContain('navigateDashboardPath("/workspace", setBrowserPath)');
  });

  it("keeps archived deep links in the workspace with restore guidance", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const branchStart = main.indexOf("if (routeSession?.archived)");
    const branch = main.slice(branchStart, main.indexOf("} else if (routeSession)", branchStart));

    expect(branchStart).toBeGreaterThan(-1);
    expect(branch).toContain("setSelectedCliSession(reconcileCliSessionStatus(routeSession, cliLiveStatesRef.current))");
    expect(branch).toContain("This session is archived. Restore it below");
    expect(branch).not.toContain('navigateDashboardPath("/", setBrowserPath)');
  });

  it("keeps workspace conversation and rail spacing compact", () => {
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    const densityBlockStart = css.indexOf("/* Workspace density v4:");
    const densityBlock = css.slice(densityBlockStart, densityBlockStart + 1_400);

    expect(densityBlockStart).toBeGreaterThan(-1);
    expect(densityBlock).toContain(".cli-workspace .cli-session-messages { gap: 4px; }");
    expect(densityBlock).toContain(".cli-workspace .cli-pc-project-list { gap: 0; }");
    expect(densityBlock).toContain(".cli-workspace .cli-pc-group-children { gap: 0;");
  });

  it("waits for committed CLI integration state before session discovery can start", () => {
    expect(shouldPatchDashboardSettingOptimistically("cliIntegrationEnabled")).toBe(false);
  });

  it("keeps the rail compact and exposes account switching plus session state actions", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");

    expect(source).toContain('props.onSwitchAccount(peerId, accountId)');
    expect(source).not.toContain('class="cli-pc-group-heading"');
    expect(source).toContain("onOpenInCodex={props.nativeWorkspace || props.standalone || props.selectedSession?.provider === 'claude' ? undefined : () => props.onOpenInCodex(props.selectedSession!)}");
    expect(source).toContain("Open in Codex</button>");
    const sessionRowStart = source.indexOf("const renderSession =");
    const sessionRowEnd = source.indexOf("const returnToSessionList", sessionRowStart);
    expect(source.slice(sessionRowStart, sessionRowEnd)).not.toContain('label={`Stop ${session.title}`}');
    expect(source.slice(sessionRowStart, sessionRowEnd)).not.toContain('label={`Archive ${session.title}`}');
    expect(source).toContain("props.onArchive?.()");
    expect(source).toContain('startedAt={props.selectedSession?.runningSince}');
    expect(source).toContain('"Waiting for Codex activity" : "Thinking"');
    expect(source).toContain('Retry ${retry.attempt} of ${retry.maxAttempts} in');
    expect(source).toContain('label: "My Workspace"');
    expect(source).not.toContain('class="cli-session-project"');
    expect(source).toContain('class="cli-conversation-project"');
    expect(source).not.toContain('"Current workspace"');
    expect(source).not.toContain('title="Open workspace"');
    expect(source).not.toContain('cli-workspace-nav');
    expect(css).toContain(".cli-session-spinner");
    expect(css).toContain('.cli-workspace .cli-session-row.is-running .cli-session-spinner { opacity:1 !important; visibility:visible; }');
    expect(css).toContain(".cli-project-row:hover .cli-project-new");
    expect(css).toContain(".cli-project-collapse");
    expect(css).toMatch(/\.cli-session-row-main \{\s*display: grid;/);
    expect(css).toContain(".cli-conversation-project");
    expect(css).toContain(".cli-workspace .cli-conversation-title h1 { font-size: calc(12px * var(--dashboard-text-scale, 1)); line-height: 14px; }");
    expect(css).toContain(".cli-workspace .cli-conversation-header { gap: 2px; padding-block: 2px; }");
    expect(css).toContain("--cli-rail-width");
    expect(css).toContain("--cli-terminal-width");
    expect(css).toContain(".cli-panel-resizer");
    expect(css).toContain(".cli-inspector-view");
    expect(css).toContain(".cli-terminal-panel");
    expect(css).toContain(".cli-account-footer");
    expect(css).toContain(".cli-workspace .cli-account-footer { margin: 0;");
    expect(css).toContain(".cli-composer-resizer");
    expect(css).toContain("grid-template-rows: auto auto auto minmax(0, 1fr) auto");
    expect(css).toContain(".cli-pc-group-heading { position: relative; display: block; }");
    expect(css).toContain(".cli-pc-switch { position: absolute");
    expect(css).toContain(".cli-project-select span { display: flex; align-items: baseline; gap: 6px; }");
    expect(css).toContain(".cli-context-edge-resizer");
    expect(css).toContain(".cli-review-file-list");
    expect(source).toContain('const resolvedFilePath = filePath && tab === "files" ? workspaceRelativePath(filePath, toolProjectPath) : filePath;');
    expect(source).toContain('onOpenFile={(filePath) => props.onAdd("files", filePath)}');
    expect(source).toContain('currentPath ? "cli-files-workbench is-detail" : "cli-files-workbench is-list"');
    expect(source).toContain('{currentPath ? null : <div class="cli-file-tree" aria-busy={props.loading}>');
    expect(source).toContain('if (props.activePath) return <div class="cli-reviews-view is-detail">');
    const reviews = source.slice(source.indexOf('function WorkspaceReviewsView('), source.indexOf('type DiffCell ='));
    expect(reviews.includes('props.agents')).toBe(false);
    expect(reviews.includes('agent activities')).toBe(false);
    expect(reviews.includes('No recorded changes.')).toBe(true);
    expect(css).toContain(".cli-files-workbench.is-detail");
    expect(css).toContain(".cli-review-detail");
    expect(source).toContain('props.terminalCollapsed ? "Show workspace tools" : "Hide workspace tools"');
    expect(source).toContain("const toolsCollapsed = props.nativeWorkspace || contextCollapsed || (props.officeUser && !hasUserProjectContext) || (activeContextTab !== 'accounts'");
    expect(source).toContain(".filter(tab => !(props.hideTerminal && tab === 'terminal') && featureAllows(tab) && (tab === 'browser' || !visibleTabs.includes(tab)))");
    expect(main).toContain('onClearFile={() => setWorkspaceFilesByPath({})}');
    expect(main).toContain("setWorkspaceFilesByPath((current) => ({ ...current, [workspaceFile.path]: workspaceFile }))");
    expect(css).toContain('width: min(var(--cli-terminal-width), 92vw)');
    expect(source).toContain("cli-session-section-toggle");
    expect(css).toContain('.cli-session-state-toggle');
    expect(css).toContain('grid-template-columns: minmax(0, 1fr) !important');
    expect(css).toContain('.cli-workspace .cli-conversation.has-session');
    expect(css).toContain('grid-template-rows: auto minmax(0, 1fr) auto');
    expect(css).toContain('.cli-workspace .cli-activity-status');
    expect(css).toContain('.cli-workspace .cli-message-link');
    expect(source).toContain('cli-message-markdown');
    expect(css).toMatch(/\.cli-workspace \.cli-session-row-actions \{\r?\n  position: absolute;/);
    expect(css).toContain('Keep the title/meta pair stable while hover actions appear over the row.');
    expect(css).not.toContain('.cli-session-row.is-archived:hover .cli-session-row-main small');
    expect(css).not.toContain('.cli-session-row:not(.is-archived):hover .cli-session-row-main small');
    expect(source).toContain('class="cli-delete-overlay"');
    expect(source).toContain('aria-modal="true"');
    expect(css).toContain('.cli-delete-overlay { position: fixed;');
    expect(css).toContain('.cli-workspace .cli-project-sessions .cli-session-row { min-height: 24px;');
    expect(css).toContain('.cli-workspace .cli-project-group .cli-project-row { min-height: 21px; }');
    expect(css).toContain('.cli-workspace .cli-pc-group-toggle { min-height: 24px;');
    expect(source).toContain('aria-label="Account center"');
    expect(source).toContain('aria-label="Account system"');
    expect(source).toContain('class="cli-account-grid"');
    expect(source).toContain("props.renderAccounts?.()");
    expect(source).not.toContain('class="cli-account-submenu"');
    expect(css).toContain('.cli-account-center-header');
    expect(css).toContain('.cli-account-center .cli-account-dashboard .saved-card-front');
    expect(source).toContain('const modal = props.standalone || mobile;');
    expect(css).toContain('width: min(360px, calc(var(--dashboard-viewport-width, 100vw) - 16px));');
    expect(css).toContain('.cli-account-choice');
    expect(css).toContain('.cli-account-quota-track');
    expect(css).toContain('.cli-account-navigation');
    expect(source).toContain('class="cli-session-search-line"');
    expect(source).toContain('class="cli-session-search-wrap"><SearchIcon />');
    expect(source).not.toContain('aria-label="Session state"');
    expect(source).toContain('aria-pressed={section === "archived"}');
    expect(source).not.toContain("cli-session-tabs-search");
    expect(css).toContain("grid-template-columns: minmax(0, 1fr) 28px;");
    expect(css).toContain("grid-template-columns: repeat(2, minmax(0, 1fr));");
    expect(css).toContain(".cli-workspace .cli-session-search-wrap > svg");
    expect(css).toContain(".cli-workspace .cli-session-search-line .cli-session-search-wrap");
    expect(css).toContain(".cli-conversation-empty > img");
    expect(css).toContain("width: 30px;");
    expect(css).toContain("height: 30px;");
    expect(css).not.toContain(".cli-environment-popover");
    expect(css).toMatch(/\.cli-workspace \.cli-context-add-menu\s*\{[\s\S]*?right:\s*0;[\s\S]*?left:\s*auto;/);
    expect(css).toContain("width: min(124px, calc(var(--dashboard-viewport-width, 100vw) - 16px));");
    expect(css).toContain('.cli-account-popover-wide');
  });

  it("moves Files, Terminal, and Reviews into the tabbed right workbench", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const taskBoard = readFileSync("webview-src/dashboard/taskBoard.tsx", "utf8");
    const editor = readFileSync("webview-src/dashboard/workspaceCodeEditor.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");

    expect(source).not.toContain('class="cli-tool-tabs"');
    expect(source).toContain("WorkspaceContextPanel");
    expect(source).toContain("['browser', 'git', 'terminal', 'files', 'reviews', 'agents']");
    expect(source).toContain("WorkspaceFilesView");
    expect(source).toContain("WorkspaceReviewsView");
    expect(source).toContain('class="cli-context-tab-scroll"');
    expect(source).toContain('aria-selected={props.activeTab === tab}');
    expect(source).not.toContain('title="Cut selected code to the clipboard"');
    expect(editor).not.toContain('onCutReady');
    expect(source).toContain("onTab={selectContextTab}");
    expect(source).toContain("if (filePath) props.onReadFile(filePath, toolProjectPath)");
    expect(source).toContain("target.scrollLeft += event.deltaY");
    expect(source).toContain('scroller.scrollLeft+=bounds.right-viewport.right');
    expect(source).toContain("SessionShareModal");
    expect(source).toContain("cli-session-images");
    expect(source).toContain("composerBlockedByOwner");
    expect(source).toContain("steeringTurnId");
    expect(source).toContain("Starting new session…");
    expect(source).toContain('class="cli-session-row is-starting"');
    expect(taskBoard).toContain("const visibleStages = props.shared ? props.shared.board.boardConfig?.columns ?? stages : localVisibleStages");
    expect(taskBoard).toContain('!props.shared ? <><strong');
    expect(source).not.toContain('<strong>Running elsewhere</strong>');
    expect(source).not.toContain('class="cli-account-footer-type"');
    expect(source).not.toContain('class="cli-running-quota-inline"');
    expect(source).toContain('account={props.selectedSession?.provider === \'claude\' ? undefined : props.account}');
    expect(source).not.toContain("Running elsewhere · wait to send");
    expect(css).toContain("content-visibility: auto");
    expect(css).toContain("contain-intrinsic-size");
    expect(css).toContain(".cli-workspace .cli-context-tab-scroll");
    expect(css).toContain('> span.is-active::after');
    expect(css).toContain('> span > button[aria-selected="true"]');
    expect(css).toContain("flex: 0 0 auto; min-width: 0; border-radius: 6px;");
    expect(css).toContain('.api-token-tabs)::-webkit-scrollbar');
    expect(source).toContain("WorkspaceCodeEditor");
    expect(editor).toContain("EditorView.lineWrapping");
    expect(source).toContain("parseUnifiedDiff");
    expect(source).toContain("cli-diff-comparator");
    expect(source).toContain("cli-file-image-preview");
    expect(source).toContain('props.file.kind === "audio"');
    expect(source).toContain('props.file.kind === "video"');
    expect(source).toContain("cli-file-pdf-preview");
    expect(source).toContain("cli-file-document-preview");
    expect(css).toContain(".cli-code-editor");
    expect(css).toContain(".cli-workspace .cli-code-editor .cm-content { min-width: 0; }");
    expect(css).toContain(".cli-diff-cell.is-removed");
  });

  it("gives binary files a useful download state instead of a tiny empty card", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(source).toContain('class="cli-binary-file-state"');
    expect(source).toContain("A visual preview is not available for this file type. Download the original file to view it.");
    expect(source).toContain("Downloads save a local copy and do not modify the project.");
    expect(css).toContain(".cli-binary-file-state");
    expect(css).toContain(".cli-binary-file-actions > button");
  });

  it("connects Environment and terminal controls to real host actions", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const handlers = readFileSync("src/presentation/dashboard/actionHandlers.ts", "utf8");

    expect(source).toContain("props.onRunTerminal(command");
    expect(source).toContain("props.onCommitWorkspace(text");
    expect(source).toContain("props.onPushWorkspace(toolProjectPath)");
    expect(main).toContain('sendAction("runWorkspaceTerminalCommand"');
    expect(main).toContain('sendWorkspaceAction("commitWorkspaceChanges"');
    expect(main).toContain('sendWorkspaceAction("pushWorkspaceBranch"');
    expect(handlers).toContain('case "getWorkspaceEnvironment"');
    expect(handlers).toContain('case "cancelWorkspaceTerminalCommand"');
  });

  it("keeps the composer available while realtime session lists omit its catalog", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const panel = readFileSync("src/presentation/dashboard/panel.ts", "utf8");

    expect(main).toContain(
        'if (message.status === "completed" && appliesToSelectedSystem && message.payload?.cliComposerConfig)'
    );
    expect(main).toContain("classifyCliSessionListResult");
    expect(main).toContain("sessionChanged");
    expect(panel).not.toContain("readCodexCliComposerConfig");
    expect(panel).toMatch(/\{\s*cliSessions: stabilized,\s*realtimeRevision:/);
  });

  it("keeps realtime action callbacks stable and isolates the browser workspace route", () => {
    const hooks = readFileSync("webview-src/dashboard/actionHooks.ts", "utf8");
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");

    expect(hooks).toContain("const sendAction = useCallback<SendAction>");
    expect(hooks).toContain("}, [dispatch, targetDeviceId]);");
    expect(main).toContain('document.body.classList.toggle("is-cli-workspace-route", workspaceRoute)');
    expect(main).toContain('document.body.classList.toggle("is-dashboard-workspace-route", dashboardWorkspaceRoute)');
    expect(main).toContain("hasBrowserWorkspaceShell(browserPath)");
    expect(main).toContain('dashboardMode={browserPath === "/" || browserPath === "/tasks" || apiTokenOpen}');
    expect(main).toContain("is-dashboard-workspace-route");
    expect(readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8")).toContain(
      'props.dashboardMode ? "is-dashboard-mode"'
    );
    expect(css).toContain("body.is-cli-workspace-route { overflow: hidden; }");
    expect(css).toContain("body.is-cli-workspace-route #dashboard-main { display: none !important; }");
    expect(css).toContain("body.is-dashboard-workspace-route #dashboard-main {");
    expect(css).toMatch(/body\.is-dashboard-workspace-route #dashboard-main\s*{[^}]*z-index:\s*10010/s);
    expect(css).toContain("var(--cli-shell-divider-width, 5px)");
    expect(css).toMatch(/\.cli-workspace\.is-dashboard-mode \.cli-conversation\s*{[^}]*visibility:\s*hidden/s);
    expect(css).toMatch(/\.cli-workspace\.is-dashboard-mode \.cli-conversation\s*{[^}]*pointer-events:\s*none/s);
    expect(css).toMatch(/\.cli-project-list\s*{[^}]*align-content:\s*start/s);
    expect(css).toMatch(/\.cli-project-list\s*{[^}]*grid-auto-rows:\s*max-content/s);
  });

  it("keeps sign out in the browser avatar menu and out of the VS Code webview", () => {
    const server = readFileSync("src/services/webDashboardServer.ts", "utf8");
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");

    expect(server).not.toContain("position:fixed;right:12px;bottom:12px");
    expect(server).toContain('data-dashboard-remote="${showLogout ? "true" : "false"}"');
    expect(main).toContain('showLogout={isBrowserDashboard}');
    expect(source).toContain('class="cli-account-logout-form"');
    expect(source).toContain('action="/logout"');
    expect(source).toContain('type="submit" class="cli-account-logout"');
  });

  it("guards the workspace against narrow viewport overflow", () => {
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(css).toMatch(/@media \(max-width: 760px\) \{[\s\S]*?\.cli-workspace \.cli-workspace-grid,[\s\S]*?max-width: var\(--dashboard-viewport-width, 100vw\);/);
    expect(css).toContain(".cli-workspace .cli-composer-controls {");
    expect(css).toContain("flex-wrap: wrap;");
    expect(css).toContain(".cli-account-logout-form {");
    expect(css).toContain(".cli-account-menu {");
    expect(css).not.toContain(".cli-account-menu .cli-account-submenu {");
  });

  it("keeps transport selection authoritative and uses supported app-server methods", () => {
    const packageJson = readFileSync("package.json", "utf8");
    const settings = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");
    const resume = readFileSync("src/services/codexSessionResume.ts", "utf8");
    const rpc = readFileSync("src/services/codexAppServerRpc.ts", "utf8");
    const handlers = readFileSync("src/presentation/dashboard/actionHandlers.ts", "utf8");

    expect(packageJson).not.toContain('"codexManager.codexSessionTransport"');
    expect(settings).not.toContain("Workspace connection");
    expect(settings).not.toContain("CLI compatibility");
    expect(resume).not.toContain("withCliImageAttachments");
    expect(resume).not.toContain("paginated_threads");
    expect(resume).not.toContain("using transcript fallback");
    expect(resume).toContain('"thread/archive"');
    expect(resume).toContain('"thread/unarchive"');
    expect(resume).toContain('"thread/delete"');
    expect(rpc).toContain('["app-server", "proxy"]');
    expect(rpc).toContain('["app-server", "--stdio"]');
    expect(rpc).toContain('"--listen"');
    expect(rpc).toContain("spawn(");
    expect(rpc).toContain("browser actions use the official app-server transport");
    expect(rpc).toContain("new WebSocket(url, { handshakeTimeout:");
    expect(handlers).toContain('browserCodexAppServerTransport()');
  });
  it("keeps code copy usable when browser clipboard permission is unavailable", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    expect(readFileSync("webview-src/dashboard/clipboard.ts", "utf8")).toContain('document.execCommand("copy")');
    expect(source).toContain("copyWorkspaceText");
  });

  it("keeps the tools panel closed for dashboard and new-chat surfaces", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const styles = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(source).toContain("if (props.dashboardMode)");
    expect(source).toContain("Resume this interrupted conversation");
    expect(source).toContain("onResume");
    expect(source).toContain("setRailCollapsed(mobile.matches);");
    expect(source).toContain("if (newChatProject !== undefined)");
    expect(source).toContain("setContextCollapsed(true);");
    expect(source).toContain("if (props.selectedSession && window.innerWidth >= 1180) setContextCollapsed(false);");
    expect(source).toContain("inert={props.dashboardMode || (mobileLayout && !railCollapsed) || undefined}");
    expect(styles).toMatch(/\.cli-workspace\.is-dashboard-mode \.cli-context-toggle\s*{[^}]*display:\s*none/s);
    expect(styles).toMatch(/body\.is-dashboard-workspace-route #dashboard-main\s*{[^}]*inset:\s*0 0 0 calc/s);
  });

  it("keeps transient session verification waits compact and recoverable", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    expect(source).toContain("Reconnecting… your message is saved and will continue automatically.");
    expect(source).toContain("verifyStatus.current(); delay = Math.min(delay * 2, 15_000)");
    expect(source).toContain("connectionInterrupted || status === 'running'");
    expect(source).toContain("if (document.visibilityState !== 'hidden') recoveryRead.current(true)");
  });

  it("keeps new-chat in the workspace composer without a default-surface setting", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const settings = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");
    expect(settings).not.toContain("Codex default");
    expect(main).not.toContain("codexSessionDefault");
    expect(main).toContain('requestSessionAction("openCodexCliSession"');
    expect(source).not.toContain("props.onOpenNewInCodex();");
  });

  it("keeps session clicks inside the workspace and explicit Codex actions available", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(main).not.toContain("codexSessionDefault");
    expect(main).toContain('message.action === "openCodexCliSession"');
    expect(main).toContain("navigateDashboardPath(buildCliSessionPath(opened), setBrowserPath)");
    expect(main).toContain('onOpenInCodex={(session) => requestSessionAction("openCodexCliSession"');
  });

  it("keys automatic workspace environment loads so realtime renders cannot create a request loop", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(main).toContain("const changeWorkspaceContext = useCallback");
    expect(main).toContain("workspaceGeneration.current++");
    expect(main).toContain("cliComposerConfig?.projects?.[0]?.path");
    expect(main).not.toContain("[browserPath, cliComposerConfig?.projects, isBrowserDashboard");
  });

  it("consolidates completed turn activity while keeping only the latest live item last", () => {
    const items = consolidateSessionMessages([
      { id: "user-1", kind: "message", role: "user", text: "Start." },
      { id: "assistant-1", kind: "message", role: "assistant", text: "Starting." },
      { id: "change-1", kind: "file-change", text: "Edited a.ts" },
      { id: "command-1", kind: "command", text: "npm test" },
      { id: "thinking-stale", kind: "reasoning", status: "inProgress", text: "Old reasoning" },
      { id: "assistant-2", kind: "message", role: "assistant", text: "Tests passed." },
      { id: "command-2", kind: "command", status: "completed", text: "npm run compile" },
      { id: "thinking-live", kind: "reasoning", status: "inProgress", text: "Reviewing results" },
      { id: "user-2", kind: "message", role: "user", text: "Continue." },
      { id: "command-3", kind: "command", status: "inProgress", text: "npm run build" }
    ]);

    expect(items).toHaveLength(8);
    expect(items[2]).toMatchObject({
      id: "activity-group-change-1",
      messages: [{ id: "change-1" }, { id: "command-1" }]
    });
    expect(items[3]).toMatchObject({ id: "assistant-2" });
    expect(items[4]).toMatchObject({ id: "activity-group-command-2", messages: [{ id: "command-2" }] });
    expect(items[5]).toMatchObject({ id: "thinking-live", status: "inProgress" });
    expect(items[6]).toMatchObject({ id: "user-2" });
    expect(items[7]).toMatchObject({ id: "command-3", status: "inProgress" });
  });

  it('keeps agent calls separate from adjacent tools in every state', () => {
    const completed = { id: 'agent-done', kind: 'collaboration' as const, status: 'completed' as const, text: 'Reviewed changes',
      debug: '{"receiverThreadIds":["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"]}' };
    const active = { ...completed, id: 'agent-live', status: 'inProgress' as const };
    const failed = { ...completed, id: 'agent-failed', status: 'failed' as const };
    const unknown = { ...completed, id: 'agent-unknown', status: 'unknown' as const };
    const agentTool = { id: 'agent-tool', kind: 'tool-call' as const, status: 'completed' as const, title: 'Used send_input', text: 'Sent review notes' };
    const items = consolidateSessionMessages([
      { id: 'tool', kind: 'tool-call', status: 'completed', text: 'Read file' }, completed,
      { id: 'command', kind: 'command', status: 'completed', text: 'Run check' }, agentTool, active, failed, unknown
    ]);
    expect(items).toEqual([{ id: 'activity-group-tool', messages: [
      { id: 'tool', kind: 'tool-call', status: 'completed', text: 'Read file' }
    ] }, completed, { id: 'activity-group-command', messages: [
      { id: 'command', kind: 'command', status: 'completed', text: 'Run check' }
    ] }, agentTool, active, failed, unknown]);
    const transitioned = consolidateSessionMessages([completed, { ...active, status: 'completed' }]);
    expect(transitioned).toEqual([completed, { ...active, status: 'completed' }]);
  });

  it("defaults the workspace rail to Active when no session is selected", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const stateEffectStart = source.indexOf("// A session deep link should open in its matching state tab");
    const stateEffect = source.slice(stateEffectStart, source.indexOf("setDeleteTarget(undefined);", stateEffectStart));

    expect(stateEffectStart).toBeGreaterThan(-1);
    expect(stateEffect).toContain('setSection(props.officeUser ? "active" : props.selectedSession?.archived ? "archived" : "active")');
    expect(stateEffect).not.toContain("if (props.selectedSession)");
  });

  it("shows the dashboard at home and keeps session navigation in the workspace", () => {
    const source = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(source).toContain('return pathname === "/workspace" || Boolean(cliSessionTargetFromLocation(pathname, ""))');
    expect(source).not.toContain('return pathname === "/" || pathname === "/workspace"');
    expect(source).not.toContain('browserPath === "/dash"');
    expect(source).toContain('sendAction("openWebDashboard", undefined, { path: "/workspace", targetDeviceId: undefined })');
    expect(source).toContain('onDashboard={() => navigateDashboardPath("/", setBrowserPath)}');
    expect(source).toContain('type: "dashboard:workspace-presence", viewing');
    expect(source).toContain('if (!isBrowserDashboard || connectionUnavailable) return;');
    expect(source).toContain('const dashboardWorkspaceRoute = isWorkspaceHost && (browserPath === "/" || browserPath === "/tasks" || apiViewFromPath(browserPath) !== undefined);');
    expect(source).toContain("if (!workspaceShellVisible) { cliListConnection.current = false; return; }");
    expect(source).toContain("if (changedSystem || reconnected)");
    expect(source).toContain('setSelectedPeerId(deviceId);');
    expect(source).toContain("window.setInterval(announceCurrentVisibility, 15_000)");
  });

  it("summarizes completed tools as a compact natural-language group", () => {
    expect(consolidatedActivityLabel([
      { id: "file-1", kind: "file-change", text: "Edited .vscodeignore" },
      { id: "command-1", kind: "command", text: "npm run package" }
    ])).toBe("Edited a file, ran a command");
    expect(consolidatedActivityLabel([
      { id: "command-1", kind: "command", text: "npm test" },
      { id: "command-2", kind: "command", text: "npm run package" },
      { id: "image-1", kind: "image", text: "Viewed screenshot" }
    ])).toBe("Ran 2 commands, viewed an image");
  });

  it("renders command and tool-call details instead of generic placeholders", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    expect(source).toContain('message.command ?? message.text');
    expect(source).toContain('<ActivityCode text={message.arguments} label="Arguments"');
    expect(source).toContain('message.command ?? message.text).split("\\n")[0]');
  });

  it("keeps line spacing readable while collapsing oversized paragraph gaps", () => {
    expect(splitMessageParagraphs("First paragraph.\n\n\nSecond paragraph.\ncontinued line")).toEqual([
      "First paragraph.",
      "Second paragraph.\ncontinued line"
    ]);
    const styles = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(styles).toContain(".cli-message-paragraph + .cli-message-paragraph { margin-top: .18em; }");
  });

  it("keeps live tools chronological and collapses only completed work before its answer", () => {
    const items = consolidateSessionMessages([
      { id: "user-1", role: "user", text: "Earlier task" },
      { id: "old-change", kind: "file-change", text: "Changed old.ts" },
      { id: "old-answer", role: "assistant", text: "Done." },
      { id: "user-2", role: "user", text: "Current task" },
      { id: "new-change", kind: "file-change", text: "Changed new.ts" },
      { id: "new-comment", role: "assistant", text: "Checking tests." },
      { id: "new-command", kind: "command", status: "inProgress", text: "npm test" }
    ]);
    const running = groupCompletedTurns(items, true);
    expect(running.map((item) => item.id)).toEqual(["user-1", "completed-turn-activity-group-old-change", "user-2", "activity-group-new-change", "new-comment", "new-command"]);
    expect(running[1]).toMatchObject({ answer: { id: "old-answer" } });
    expect(groupCompletedTurns(items, false).at(-1)).toMatchObject({ id: "new-command" });
    const failed = consolidateSessionMessages([{ id: "u", role: "user", text: "Task" }, { id: "error", kind: "error", status: "failed", text: "Failed" }]);
    expect(groupCompletedTurns(failed, false)).toEqual(failed);
  });

  it("shares unique parent counts across PC totals and running badges", () => {
    const sessions = [
      { id: "a", title: "A", status: "running" as const },
      { id: "a", title: "A", status: "running" as const },
      { id: "b", title: "B", status: "idle" as const },
      { id: "child", title: "Child", status: "running" as const, parentSessionId: "a" },
      { id: "archived", title: "Archived", status: "running" as const, archived: true },
      { id: "a", title: "Remote", status: "running" as const, remote: true, deviceId: "other" }
    ];
    expect(countPeerSessions(sessions, [{ id: "host", local: true }, { id: "other" }])).toEqual([
      { id: "host", total: 2, running: 1 }, { id: "other", total: 1, running: 1 }
    ]);
    expect(countPeerSessions([], [{ id: "host", local: true }])).toEqual([{ id: "host", total: 0, running: 0 }]);
    expect(countPeerSessions([{ id: 'unknown', title: 'Checking', status: 'unknown', locked: true }], [{ id: 'host', local: true }])).toEqual([{ id: 'host', total: 1, running: 0 }]);
  });

  it("counts repeated edits once and shares correct diff line numbers with both views", () => {
    const diff = "--- a/a.ts\n+++ b/a.ts\n@@ -7,2 +9,2 @@\n-old\n+++literal\n context\n\\ No newline at end of file";
    expect(parseDiffLines(diff).slice(3)).toMatchObject([
      { kind: "removed", oldLine: 7 }, { kind: "added", newLine: 9 }, { kind: "context", oldLine: 8, newLine: 10 }, { kind: "meta" }
    ]);
    expect(summarizeChangedFiles([
      { id: "first", text: "", changes: [{ path: "a.ts", kind: "update", diff }] },
      { id: "second", text: "", changes: [{ path: "a.ts", kind: "update", diff: "+raw\n-raw\n" }, { path: "b.ts", kind: "add" }] }
    ])).toEqual([{ path: "a.ts", additions: 2, deletions: 2 }, { path: "b.ts", additions: 0, deletions: 0 }]);
    expect(parseDiffLines("@@ malformed\n+raw")[1]).toMatchObject({ kind: "added", newLine: undefined });
  });

  it("retries the matching turn and shows only valid recorded goals", () => {
    const messages = [{ id: "u1", role: "user" as const, text: "First" }, { id: "a1", role: "assistant" as const, text: "Done" }, { id: "u2", role: "user" as const, text: "Second" }];
    expect(getMessagePrompt(messages, "a1")).toBe("First");
    expect(getMessagePrompt(messages, "missing")).toBeUndefined();
    const goal = { id: "goal", kind: "tool-call" as const, title: "Used create_goal", text: "", status: "completed" as const, arguments: '{"objective":"Build editor"}' };
    expect(getSessionGoal([goal])).toMatchObject({ objective: "Build editor", status: "active" });
    expect(getSessionGoal([goal, { ...goal, id: "failed", title: "update_goal failed", status: "failed", arguments: '{"status":"complete"}' }])).toMatchObject({ status: "active" });
    expect(getSessionGoal([goal, { ...goal, id: "get", title: "Used get_goal", result: '{"goal":{"objective":"Build editor","status":"paused","elapsed_ms":1200}}' }])).toMatchObject({ status: "paused", elapsedMs: 1200 });
    expect(getSessionGoal([goal, { ...goal, id: "budget", title: "Used get_goal", result: '{"goal":{"objective":"Build editor","status":"budgetLimited"}}' }])).toMatchObject({ status: "budget_limited" });
    expect(getSessionGoal([{ ...goal, arguments: "{partial" }])).toBeUndefined();
    expect(getSessionGoal([{ id: "plan", kind: "plan", text: "Ordinary plan" }])).toBeUndefined();
  });
  it("identifies stopped, idle, unverified and running active goals independently of goal status", () => {
    expect(codexGoalActivityLabel("active", false, { status: "idle", stopped: true })).toBe("Goal active · Turn stopped");
    expect(codexGoalActivityLabel("active", false, { status: "idle" })).toBe("Goal active · Idle");
    expect(codexGoalActivityLabel("active", false, { status: "unknown" })).toContain("unverified");
    expect(codexGoalActivityLabel("active", true, { status: "running" })).toBe("Goal active · Turn running");
    expect(codexGoalActivityLabel("complete", true, { status: "running" })).toBe("Goal completed");
  });

  it("keeps Env fixed and makes the header toggle control the workspace inspector", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    expect(source).toContain("tabs: ['env'], active: 'env'");
    expect(source).toContain("tab !== 'env'");
    expect(source).toContain('class="cli-icon-button cli-inspector-toggle"');
    expect(source).not.toContain('label="Hide workspace tools" onClick={props.onCollapse}');
    expect(canonicalWebPath('D:\\Work\\Project\\')).toBe('d:/work/project');
    expect(canonicalWebPath('/work/Project')).not.toBe(canonicalWebPath('/work/project'));
  });

  it('opens agents directly from the activity row and keeps the chevron for details', () => {
    const source = readFileSync('webview-src/dashboard/cliSessionsModal.tsx', 'utf8');
    expect(source).not.toContain('class="cli-agent-links"');
    expect(source).toContain("class={agentLink ? 'cli-agent-activity-link' : undefined}");
    expect(source).toContain('class="cli-agent-detail-toggle"');
    expect(source).toContain('openAgent!.open(agentIds.length === 1 ? agentIds[0] : undefined)');
  });

  it('keeps independent session operations available and lets the host verify unknown writers', () => {
    const source = readFileSync('webview-src/dashboard/cliSessionsModal.tsx', 'utf8');
    const main = readFileSync('webview-src/dashboard/main.tsx', 'utf8');
    expect(source).toContain('session.status === "running" || session.locked === true');
    expect(source).toContain('props.isSessionPending?.(session) ?? props.mutating');
    expect(main).toContain('isSessionPending={session => state.pendingActions.some');
  });

  it("renders every persisted Codex activity family with an explicit detail path", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    for (const kind of ["reasoning", "plan", "collaboration", "web-search", "review", "compaction", "error"]) {
      expect(source).toContain(`case "${kind}":`);
    }
    expect(source).toContain("function ActivityDetail");
    expect(source).toContain("markdownRenderer.render(text)");
    expect(source).toContain("message.kind === \"reasoning\"");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(css).toContain(".cli-message-markdown table");
    expect(source).toContain('message.kind === "tool-call"');
  });

  it("keeps newly named tool events visible instead of dropping them", () => {
    const source = readFileSync("src/services/codexSessionResume.ts", "utf8");
    expect(source).toContain('customToolCall: "customToolCall"');
    expect(source).toContain('webSearch: "webSearch"');
    expect(source).toContain('tool_search_call: "dynamicToolCall"');
    expect(source).toContain('const inferredType = type || (');
    expect(source).toContain('"arguments" in item');
  });

  it("moves a completed live command into the existing turn group", () => {
    const before = consolidateSessionMessages([
      { id: "user-1", kind: "message", role: "user", text: "Start." },
      { id: "command-1", kind: "command", status: "completed", text: "npm test" },
      { id: "command-2", kind: "command", status: "inProgress", text: "npm run build" }
    ]);
    const after = consolidateSessionMessages([
      { id: "user-1", kind: "message", role: "user", text: "Start." },
      { id: "command-1", kind: "command", status: "completed", text: "npm test" },
      { id: "command-2", kind: "command", status: "completed", text: "npm run build" }
    ]);

    expect(before[1]).toMatchObject({ id: "activity-group-command-1", messages: [{ id: "command-1" }] });
    expect(before[2]).toMatchObject({ id: "command-2", status: "inProgress" });
    expect(after).toHaveLength(2);
    expect(after[1]).toMatchObject({
      id: "activity-group-command-1",
      messages: [{ id: "command-1" }, { id: "command-2", status: "completed" }]
    });
  });

  it("keeps image activities separate while grouping the other completed turn tools", () => {
    const items = consolidateSessionMessages([
      { id: "user-1", kind: "message", role: "user", text: "Review this." },
      { id: "command-1", kind: "command", status: "completed", text: "npm test" },
      { id: "image-1", kind: "image", status: "completed", text: "screenshot", images: [{ src: "data:image/png;base64,AA==" }] },
      { id: "tool-1", kind: "tool-call", status: "completed", text: "Searched docs" }
    ]);

    expect(items).toHaveLength(4);
    expect(items[1]).toMatchObject({ id: "activity-group-command-1", messages: [{ id: "command-1" }] });
    expect(items[3]).toMatchObject({ id: "activity-group-tool-1", messages: [{ id: "tool-1" }] });
    expect(items[2]).toMatchObject({ id: "image-1", kind: "image", images: [{ src: "data:image/png;base64,AA==" }] });
  });

  it("keeps the latest thinking summary available after completion", () => {
    const running = consolidateSessionMessages([
      { id: "user-1", kind: "message", role: "user", text: "Start." },
      { id: "command-1", kind: "command", status: "completed", text: "npm test" },
      { id: "thinking-1", kind: "reasoning", status: "inProgress", text: "Checking" }
    ]);
    const completed = consolidateSessionMessages([
      { id: "user-1", kind: "message", role: "user", text: "Start." },
      { id: "command-1", kind: "command", status: "completed", text: "npm test" },
      { id: "thinking-1", kind: "reasoning", status: "completed", text: "Checked" }
    ]);

    expect(running[2]).toMatchObject({ id: "thinking-1", status: "inProgress" });
    expect(completed).toHaveLength(3);
    expect(completed[1]).toMatchObject({ messages: [{ id: "command-1" }] });
    expect(completed[2]).toMatchObject({id:'thinking-1',status:'completed',text:'Checked'});
  });

  it("keeps concurrent running tools visible instead of collapsing older calls", () => {
    const items = consolidateSessionMessages([
      { id: "user-1", kind: "message", role: "user", text: "Run both." },
      { id: "tool-1", kind: "tool-call", status: "inProgress", text: "search is running." },
      { id: "tool-2", kind: "tool-call", status: "inProgress", text: "exec is running." }
    ]);

    expect(items).toMatchObject([
      { id: "user-1" },
      { id: "tool-1", status: "inProgress" },
      { id: "tool-2", status: "inProgress" }
    ]);
  });

  it("pauses running-session polling while the dashboard is hidden", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");

    expect(main).toContain('document.visibilityState === "visible"');
    expect(main).toContain('document.addEventListener("visibilitychange", onVisibilityChange)');
    expect(main).toContain('document.removeEventListener("visibilitychange", onVisibilityChange)');
  });
  it("keeps project navigation compact, populated, and collapsed with running counts", () => {
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    expect(source).toContain("}).filter(({ sessions }) => sessions.length > 0);");
    expect(source).toContain("const projectCollapsed = collapsedGroups[groupId] ?? true;");
    expect(source).toContain('runningSessions ? "cli-project-running"');
    expect(source).toContain('class="cli-compact-session-list"');
    expect(source).toContain('sessionView: parsed.sessionView === "projects" ? "projects" : "compact"');
    expect(source).not.toContain("PCs · Projects");
    expect(source).toContain('class="cli-project-empty" role="status"');
    expect(source).toContain("No sessions yet");
    expect(source).toContain("draggable={canDrag}");
    expect(source).not.toContain("cli-session-drag");
  });

  it("routes session discovery and its cache to the selected system", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const cache = readFileSync("webview-src/dashboard/cliSessionCache.ts", "utf8");
    expect(main).toContain('const targetDeviceId = selectedPeer?.local ? undefined : selectedPeer?.id;');
    expect(main).toContain('sendAction("listCodexCliSessions", undefined, { automatic: !userInitiated, targetDeviceId });');
    expect(main).toContain('readCliSessionListCache(targetDeviceId)');
    expect(cache).toContain('const systemId = cacheSystemId(deviceId);');
    expect(cache).toContain('`list:${systemId}`');
  });

  it("treats an unresolved selected peer as the local workspace", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const source = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    expect(source).toContain("(JSON.parse(submitted.key) as unknown[])[0] === (selectedDevice ?? 'local')");
    expect(source).toContain("activeNewRequestRef.current === result.requestId");
    expect(main).toContain("setCliSessionMessages(initialMessages ?? history?.recent ?? peekCliSessionMessagesCache(target.id, target.deviceId) ?? [])");
  });

});

it('keeps startup visible in workspace routes and removes the remote transport banner', () => {
  const source=readFileSync('webview-src/dashboard/main.tsx','utf8');
  const startup=source.slice(source.indexOf('  const selectedPeerOffline ='),source.indexOf('  const cliListLoading'));
  expect(startup).not.toContain('workspace-route-dashboard-hidden');
  expect(startup).toContain('if (!snapshot)');
  expect(startup).toContain('connectionFailed ? <ConnectionRecovery');
  expect(startup).toContain('"Starting…"');
  expect(source).not.toContain('actions are relayed over the secure connection');
});


describe('session image gallery', () => {
  it('includes attachments, generated images and markdown from different messages in order', () => {
    expect(collectSessionImages([
      { id: 'one', role: 'user', kind: 'message', text: '![Plain text](https://example.com/plain.png)', images: [{ src: 'https://example.com/one.png', alt: 'Attachment' }] },
      { id: 'two', kind: 'image', text: 'Generated', images: [{ src: 'https://example.com/two.png' }] },
      { id: 'three', role: 'assistant', kind: 'message', text: '![Third](https://example.com/three.png) ![Duplicate](https://example.com/one.png)' },
      { id: 'four', role: 'assistant', kind: 'message', text: '```md\n![Code](https://example.com/code.png)\n```' }
    ])).toEqual([{ src: 'https://example.com/one.png', alt: 'Attachment' }, { src: 'https://example.com/two.png' }, { src: 'https://example.com/three.png', alt: 'Third' }]);
  });
  it('does not mix sessions or include unsafe markdown sources', () => {
    expect(collectSessionImages([])).toEqual([]);
    expect(collectSessionImages([{ id: 'other', role: 'assistant', text: '![Unsafe](javascript:alert(1))' }])).toEqual([]);
  });
});

it('hides empty projects and keeps creation in the existing project picker', () => {
  const source = readFileSync('webview-src/dashboard/cliSessionsModal.tsx', 'utf8');
  expect(source).toContain("}).filter(({ sessions }) => sessions.length > 0);");
  expect(source).not.toContain('class="cli-create-project"');
  expect(source).toContain('onAdd={() => setCreateProject(true)}');
  expect(source).not.toContain('New chat in ${project.label}');
});
