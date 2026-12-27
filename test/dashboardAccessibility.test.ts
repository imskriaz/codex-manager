import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";

describe("dashboard accessibility and interaction flow", () => {
  it("shows the master username once in Settings before the password button", () => {
    const settings = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");
    const modal = readFileSync("webview-src/dashboard/browserActionModal.tsx", "utf8");
    expect(modal).not.toContain("MasterUsernameField");
    expect(settings.indexOf("<MasterUsernameField")).toBeLessThan(settings.indexOf("{passwordCopy.configure}"));
  });
  it("does not render implementation comments as dashboard text", () => {
    const source = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(source).not.toContain("// Workspace routes use the single portal recovery banner.");
  });

  it("keeps modal focus contained and supports Escape dismissal", () => {
    const primitives = readFileSync("webview-src/dashboard/primitives.tsx", "utf8");
    expect(primitives).toContain("useLayoutEffect(() => {");
    expect(primitives).not.toContain("const focusFrame");
    expect(primitives).toContain('event.key === "Escape"');
    expect(primitives).toContain('event.key !== "Tab"');
    expect(primitives).toContain('role="dialog"');
    expect(primitives).toContain('aria-modal="true"');
    expect(primitives).toContain("previouslyFocused.focus({ preventScroll: true })");
    expect(primitives).not.toContain("if (open && document.activeElement === document.body)");
  });

  it("does not poll or animate the settings surface while the composer is active", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(main).not.toContain("setInterval(refreshLogConsole");
    expect(main).toContain('if (!logConsoleOpen || !state.settingsOpen) return;');
    expect(main).toContain('onClick={refreshLogConsole}>Refresh');
    expect(css).not.toContain("animation: settings-panel-enter");
    const actions = readFileSync("webview-src/dashboard/actionHooks.ts", "utf8");
    const board = readFileSync("webview-src/dashboard/taskBoard.tsx", "utf8");
    expect(actions).not.toContain("setInterval");
    expect(board).not.toContain("timer = setTimeout(() => { void poll()");
    expect(main).not.toContain('window.setInterval(refresh, session.status');
  });

  it("gives custom settings dialogs names and keyboard handling", () => {
    const settings = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");
    for (const source of [settings]) {
      expect(source).toContain('role="dialog"');
      expect(source).toContain('aria-modal="true"');
      expect(source).toContain("onKeyDown={");
    }
    expect(settings).toContain("aria-label={props.copy.closeModal}");
  });

  it("organizes settings into labelled, keyboard-operable tab panels", () => {
    const settings = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");
    expect(settings).toContain('role="tablist"');
    expect(settings).toContain('role="tab"');
    expect(settings).toContain('role="tabpanel"');
    expect(settings).toContain('handleTabKeyDown');
    const primitives = readFileSync("webview-src/dashboard/primitives.tsx", "utf8");
    expect(primitives).toContain("'ArrowLeft','ArrowRight','Home','End'");
    expect(settings).toContain("aria-selected={activeTab === tab.id}");
  });

  it("announces initial loading and exposes a main landmark and skip link", () => {
    const source = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(source).toContain('role="status"');
    expect(source).toContain('aria-live="polite"');
    expect(source).toContain("Loading…");
    expect(source).toContain('class="loading-screen"');
    expect(source).toContain('class="loading-shine"');
    expect(source).toContain('class="skip-link"');
    expect(source).toMatch(/<main\r?\n\s+id="dashboard-main"/);
  });

  it("retains the saved UI and system picker while a disconnected peer recovers", () => {
    const source = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(source).toContain("const selectedPeerOffline = selectedPeer?.connected === false;");
    expect(source).toContain("if (!snapshot)");
    expect(source).not.toContain("if (!snapshot || selectedPeerOffline)");
    expect(source).toContain("const connectionStage: ConnectionStage | undefined = reloadStatus ?? (selectedPeerOffline ? 'system-offline'");
    expect(source).toContain('notice={notice ?? requestNotice ?? connectionNotice}');
    expect(source).toContain('connectionStatus={null}');
    expect(source).toContain('hostConnected={!connectionUnavailable && !reloadInProgress}');
    expect(source).not.toContain('function BrowserConnectionBanner');
    expect(source).not.toContain('<WorkspaceConnectionBanner');
    expect(source).not.toContain('dashboard-peer-offline');
    expect(source).toContain('hasPendingActions || state.settingsOpen || workspaceHasDrafts');
    expect(source).toContain('onWorkspaceDraftsChange={setWorkspaceHasDrafts}');
    const workspace = readFileSync('webview-src/dashboard/cliSessionsModal.tsx', 'utf8');
    expect(workspace).toContain('entry.draft || entry.commitDraft || Object.keys(entry.fileDrafts ?? {}).length');
  });

  it("uses a labelled login form with password-manager and error semantics", () => {
    const source = readFileSync("src/services/webDashboardServer.ts", "utf8");
    expect(source).toContain('<label for="dashboard-username">Email</label>');
    expect(source).toContain('<label for="dashboard-password">Password</label>');
    expect(source).toContain('autocomplete="current-password"');
    expect(source).toContain('role="alert"');
    expect(source).toContain('<button type="submit">Sign in</button>');
    expect(source).toContain('class="login-card"');
  });

  it("places shared security settings in General", () => {
    const settings = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");
    const generalPanel = settings.indexOf('id="settings-panel-general"');
    const passwordSetting = settings.indexOf('data-setting="shared-password"');
    const dataPanel = settings.indexOf('id="settings-panel-data"');

    expect(generalPanel).toBeGreaterThanOrEqual(0);
    expect(passwordSetting).toBeGreaterThan(generalPanel);
    expect(passwordSetting).toBeLessThan(dataPanel);
    expect(settings.slice(dataPanel)).not.toContain("onClick={props.onConfigureSync}");
  });

  it("preserves visible keyboard focus even where component styles remove outlines", () => {
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(css).toContain("button:focus-visible");
    expect(css).toContain("outline: 2px solid var(--accent-blue) !important");
    expect(css).toContain("overscroll-behavior: contain");
  });

  it("keeps the composer focus ring on its surface instead of the textarea", () => {
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(css).toContain(".cli-workspace .cli-composer:focus-within");
    expect(css).toContain(".cli-workspace .cli-composer textarea:focus-visible");
    expect(css).toContain("outline: none !important;");
  });

  it("labels settings toggles and range controls for assistive technology", () => {
    const controls = readFileSync("webview-src/dashboard/settingsControls.tsx", "utf8");
    expect(controls).toContain("aria-label={props.title}");
    expect(controls).toContain("aria-label={`${props.copy.colorThresholdYellowTitle} threshold`}");
    expect(controls).toContain("aria-label={`${props.copy.colorThresholdGreenTitle} threshold`}");
    expect(controls).toContain("aria-label={props.description(currentValue)}");
  });

  it("keeps the compact account surface within the viewport", () => {
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(css).toContain("/* Utility console polish:");
    expect(css).toContain(".account-count-badges { width: 100%; box-sizing: border-box; }");
    expect(css).toContain(".saved-card::before { display: none; }");
  });

  it("removes the redundant live badge and retains email sorting", () => {
    const source = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(source).not.toContain('class="dashboard-live-status"');
    expect(source).toContain('if (sort === "email")');
    expect(source).toContain('"Email Address"');
  });

  it("keeps the announcements bell out of the dashboard toolbar", () => {
    const source = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(source).not.toContain('id="announcementsButton"');
    expect(source).not.toContain("announcement-button-badge");
  });

  it("shows only the newest notification without allowing background result spam", () => {
    const source = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const feedback = readFileSync("webview-src/dashboard/actionFeedback.ts", "utf8");
    expect(source).toContain("<DashboardToastView notice={notice ?? requestNotice ?? connectionNotice}");
    expect(source).toContain("createDashboardToastController(setNotice)");
    expect(source).not.toContain(".slice(-4)");
    expect(feedback).toContain('"listCodexCliSessions"');
    expect(feedback).toContain("done.`");
  });

  it("opens maintenance confirmations separately and keeps results in place", () => {
    const tools = readFileSync("webview-src/dashboard/maintenanceTools.tsx", "utf8");
    const queue = readFileSync("webview-src/dashboard/sessionQueueControl.tsx", "utf8");
    expect(tools).toContain("Archive manager");
    expect(tools).toContain("Codex storage check");
    expect(tools).toContain("MAINTENANCE_TOOLS.map");
    expect(tools).not.toContain('class="settings-inline-confirm"');
    expect(tools).toContain('closeLabel="Cancel maintenance action"');
    expect(tools).toContain('closeLabel="Close item details"');
    expect(tools).toContain('className="dashboard-maintenance-modal"');
    expect(tools).toContain('goals: "Goal manager"');
    expect(queue).toContain("Queue priority for");
    expect(queue).not.toContain("cli-session-control-markers");
    expect(readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8")).toContain("function SessionRowMenu");
    expect(readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8")).toContain("Pause Auto Resume");
    expect(readFileSync("webview-src/dashboard/main.tsx", "utf8")).toContain("cli-icon-button is-auto-resume ${autoResume ? \"is-enabled is-active\" : \"is-disabled\"}");
    expect(readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8")).toContain("canConfigureCodexSessionAutoResume(session)");
    const settingsSource = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");
    expect(settingsSource).toContain('data-setting="webview-zoom"');
    expect(settingsSource).toContain('description={(value) => `Dashboard zoom ${value}%`}');
    expect(settingsSource).toContain('scaleValues={[80, 100, 120, 140]}');
    expect(settingsSource).toContain('Reset zoom');
    expect(readFileSync("webview-src/dashboard/main.tsx", "utf8")).toContain("!running && (session.interrupted || session.queueEnabled || session.queueError)");
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(main).toContain('cli-sessions-running-row ${running ? "is-running" : "is-interrupted"}');
    expect(css).toContain(".cli-sessions-running-row.is-running .cli-sessions-running-title");
    expect(tools).toContain('class={`maintenance-report${storage ? " has-storage" : ""}`}');
    const settings = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");
    const modules = settings.indexOf('id="settings-panel-modules"');
    const dashboard = settings.indexOf('id="settings-panel-dashboard"');
    expect(settings.indexOf('title="Web Dashboard"')).toBeGreaterThan(modules);
    expect(settings.indexOf('title="Dashboard API"')).toBeLessThan(dashboard);
    expect(settings.indexOf('title="Always Active"')).toBeGreaterThan(dashboard);
    expect(settings).not.toContain('title="Project task board"');
    expect(tools.indexOf('class="maintenance-sort"')).toBeLessThan(tools.indexOf('class="maintenance-selected-count"'));
    expect(tools).not.toContain('aria-label="Sessions Management"');
    expect(tools).toContain("projectEntries");
    expect(tools).toContain("dismissMaintenanceProject");
    expect(tools).toContain("The project folder, its files, and linked conversations will stay unchanged.");
  });
});
