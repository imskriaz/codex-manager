import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import {
  resolveOverviewContextAction,
  resolveOverviewRefreshMode,
  resolveOverviewToolbarActionCount,
  resolveOverviewToolbarLabel,
  resolveResetCreditBadgeLabel
} from "../webview-src/dashboard/overviewSection";

describe("overview actions", () => {
  it('offers conditional capacity controls through the shared backend action', () => {
    const overview = readFileSync('webview-src/dashboard/overviewSection.tsx', 'utf8');
    expect(overview).toContain('"Enable Caps" : "Disable Caps"');
    expect(overview).toContain('settings.modelCapacityTagsEnabled !== false ? <button');
    expect(overview).toContain('props.onClearCapacityTags()');
    expect(readFileSync('webview-src/dashboard/main.tsx', 'utf8')).toContain('sendAction("clearCapacityTags")');
  });
  it("uses the current account action slot to unload with a reload icon", () => {
    const card = readFileSync("webview-src/dashboard/savedAccountCard.tsx", "utf8");

    expect(card).toContain("const accessAction = resolveAccountAccessAction(account);");
    expect(card).toContain(
      'const accessActionIcon = accessAction === "switch" ? renderSwitchIcon() : renderReloadIcon();'
    );
    expect(card).toContain("onClick={runAccessAction}");
  });

  it("keeps onboarding available without exposing it in the More menu", () => {
    const overview = readFileSync("webview-src/dashboard/overviewSection.tsx", "utf8");

    expect(overview).toContain("overview-more-menu");
    expect(overview).not.toContain('resolveOverviewMenuLabel("onboard", props.lang)');
    expect(overview).not.toContain("onSetPassword");
    expect(overview).toContain("props.onManageTags()");
    expect(overview).not.toContain("props.onPrivacyToggle()");
    expect(overview).toContain("props.onOpenCodex?.()");
    expect(overview).toContain("props.onResumeSessions()");
    expect(overview).not.toContain("Show All Sessions");
    expect(readFileSync("webview-src/dashboard/main.tsx", "utf8")).toContain('id="privacyToggleButton"');
    expect(readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8")).toContain('configured ? "Change Password" : "Set Password"');
  });

  it("keeps one system switcher in the sidebar instead of duplicate content controls", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const workspace = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    const board = readFileSync("webview-src/dashboard/taskBoard.tsx", "utf8");
    expect(main).not.toContain("PcPickerControl");
    expect(main).not.toContain('id="codexDashboardButton"');
    expect(board).not.toContain('aria-label="Task system"');
    expect(workspace).toContain('aria-label="System"');
    expect(workspace).toContain('(props.peers?.length ?? 0) > 1');
  });

  it("lists running sessions with metadata and a session dashboard link", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");

    expect(main).toContain("<CliSessionsMenu");
    expect(main).toContain('aria-haspopup="dialog"');
    expect(main).toContain("sessions={runningCliSessions}");
    expect(main).toContain('session.status === "running"');
    expect(main).toContain('class="cli-session-row-meta"');
    expect(main).toContain("session.runningSince");
    expect(main).toContain("session.interrupted === true");
    expect(main).toContain('"resumeCodexSessions", session, { openInVsCode: true }');
    expect(main).toContain("session.deviceName || peer?.name");
    expect(main).toContain('projectDisplayName(session.projectPath?.trim() || "Workspace")');
    const workspace = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");
    expect(workspace).toContain("activeNewRequestRef.current === result.requestId");
    expect(workspace).toContain("(JSON.parse(submitted.key) as unknown[])[0] === (selectedDevice ?? 'local')");
    expect(main).toContain("setCliSessionMessages(initialMessages ?? history?.recent ?? peekCliSessionMessagesCache(target.id, target.deviceId) ?? [])");
    expect(main).toContain("requestCliSessionMessages(session.id, session.deviceId, false, false)");
    expect(main).toContain('codexModelLabel(session.model) || "Model unavailable"');
    expect(main).toContain(': "Session dashboard"');
    expect(main).toMatch(/setCliSessionsMenuOpen\(false\);\r?\n\s+openCliSessions\(\);/);
    expect(main).not.toContain("onClick={openCliSessions}");
    expect(css).toContain(".cli-sessions-popover");
    expect(css).toContain(".cli-sessions-running-row");
    expect(main).not.toContain("cli-sessions-pc-list");
    expect(css).toContain(".cli-sessions-manage");
  });

  it("opens a picker from Switch and exposes Reload for a queued target", () => {
    const overview = readFileSync("webview-src/dashboard/overviewSection.tsx", "utf8");
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");

    expect(overview).toContain("props.onSwitchAccount();");
    expect(overview).not.toContain("props.onSwitchAccount(switchTarget.id)");
    expect(main).toContain("openBrowserSwitchPicker()");
    expect(main).toContain('setBrowserActionRequest({ kind: "switch"');
    expect(main).toContain('targetDeviceId: resolvedTarget');
    expect(
      resolveOverviewContextAction(
        {
          isActive: false,
          isCurrentWindowAccount: false,
          switchQueued: true,
          runningDeviceName: undefined,
          runningOnThisDevice: undefined
        },
        false
      )
    ).toBe("reload");
  });

  it("uses quota refresh before encrypted sync is enabled", () => {
    expect(resolveOverviewRefreshMode(false)).toBe("quota");
  });

  it("uses sync after passphrase setup enables encrypted sync", () => {
    expect(resolveOverviewRefreshMode(true)).toBe("sync");
  });

  it("opens password setup only when the shared password is missing", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const start = main.indexOf("const handleSyncNow = (): void => {");
    const end = main.indexOf("\n  };", start);

    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const handler = main.slice(start, end);
    expect(handler).toContain("snapshot.encryptedSyncNeedsConfiguration === true");
    expect(handler).toContain("handleConfigureEncryptedSync();");
    expect(handler).toContain('sendAction("syncNow");');

    const overview = readFileSync("webview-src/dashboard/overviewSection.tsx", "utf8");
    expect(overview).toContain("onClick={props.onSyncNow}");
    expect(overview).not.toContain("onClick={settings.encryptedSyncEnabled ? props.onSyncNow : props.onConfigureSync}");
    expect(overview).toContain('{providedAccount ? (');
    expect(overview).not.toContain('{providedAccount && contextAction !== "reload" ? (');

    const settings = readFileSync("webview-src/dashboard/settingsOverlay.tsx", "utf8");
    expect(settings).toContain("props.syncPending");
    expect(settings).toContain("aria-busy={props.syncPending}");
  });

  it("keeps toolbar labels compact", () => {
    expect(
      ["add", "import", "sync", "setup", "refresh", "lock", "disableRescue"].map((action) =>
        resolveOverviewToolbarLabel(
          action as "add" | "import" | "sync" | "setup" | "refresh" | "lock" | "disableRescue",
          "en"
        )
      )
    ).toEqual(["Add", "Import", "Sync", "Set Up", "Refresh", "Lock", "Rescue"]);
  });

  it("distributes the full toolbar across every visible action", () => {
    expect(resolveOverviewToolbarActionCount(true, true, false)).toBe(4);
    expect(resolveOverviewToolbarActionCount(true, true, true)).toBe(4);
    expect(resolveOverviewToolbarActionCount(true, false, true)).toBe(4);
    expect(resolveOverviewToolbarActionCount(false, false, true)).toBe(4);
  });

  it("keeps the overview layout mounted with inline account controls when no account is loaded", () => {
    const overview = readFileSync("webview-src/dashboard/overviewSection.tsx", "utf8");
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(overview).toContain("createBlankOverviewAccount(copy)");
    expect(overview).toContain("placeholder={!providedAccount}");
    expect(overview).toContain("!providedAccount ||");
    expect(overview).toContain("overview-inline-add-panel");
    expect(main).toContain("emptyAccountContent={!overviewAccount && !modals.addAccountModalOpen ? renderAddAccount(true, true) : undefined}");
    expect(main).toContain("{modals.addAccountModalOpen ? renderAddAccount(false, true) : null}");
    expect(overview).toContain('resolveOverviewToolbarLabel("sync", props.lang)');
  });

  it("keeps Lock and Unlock available alongside the Codex workspace actions", () => {
    const source = readFileSync("webview-src/dashboard/overviewSection.tsx", "utf8");

    expect(source).toContain('account.autoSwitchLockedUntil > props.now ? "unlock" : "lock"');
    expect(source).toContain("openLockDialog(event.currentTarget)");
    expect(source).toContain("props.onSetAutoSwitchLock(0)");
    expect(source).toContain("props.onResumeSessions()");
  });

  it("refreshes all account quotas from the overview toolbar", () => {
    const source = readFileSync("webview-src/dashboard/overviewSection.tsx", "utf8");

    expect(source).toContain("props.onRefreshAll();");
    expect(source).toContain("props.copy.refreshAll");
    expect(source).toContain("disabled={props.refreshAllPending || props.disabled || !hasAccounts}");
  });

  it("offers Disable All in More and routes it as a global dashboard action", () => {
    const overview = readFileSync("webview-src/dashboard/overviewSection.tsx", "utf8");
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");

    expect(overview).toContain('resolveOverviewMenuLabel("disableAll", props.lang)');
    expect(overview).toContain("props.onDisableAll();");
    expect(main).toContain('onDisableAll={() => sendAction("disableAll")}');
  });

  it("offers Enable All in More and routes only valid accounts through the bulk action", () => {
    const overview = readFileSync("webview-src/dashboard/overviewSection.tsx", "utf8");
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");

    expect(overview).toContain('resolveOverviewMenuLabel("enableAll", props.lang)');
    expect(overview).toContain("props.onEnableAllValid();");
    expect(overview).toContain("Enable accounts with valid credentials that do not require reauthorization.");
    expect(main).toContain('onEnableAllValid={() => sendAction("enableAllValid")}');
  });

  it("completes switch or unload feedback before scheduling the reload", () => {
    const overview = readFileSync("webview-src/dashboard/overviewSection.tsx", "utf8");
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const panel = readFileSync("src/presentation/dashboard/panel.ts", "utf8");
    const browserServer = readFileSync("src/services/webDashboardServer.ts", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");

    expect(overview).toContain('resolveOverviewMenuLabel("unload", props.lang)');
    expect(overview).toContain("props.onUnloadAuth()");
    expect(main).toContain('onUnloadAuth={() => sendAction("unloadAuth")}');
    expect(main).toContain('handleAccountAction("reloadPrompt", overviewAccount.id, { forceReload: true })');
    expect(panel.indexOf("await this.postActionResult(")).toBeLessThan(panel.indexOf("scheduleExtensionHostReload("));
    expect(browserServer.indexOf("this.sendJson(response, { messages });")).toBeLessThan(
      browserServer.indexOf("if (reloadAfterResponse)")
    );
    expect(panel).toContain("result.payload?.reloadScheduled === true");
    expect(browserServer).toContain("result.payload?.reloadScheduled === true");
    expect(browserServer).toContain('message.action === "switch" ? "The account switched"');
    expect(css).toMatch(/\.overview-more-menu\s*\{[\s\S]*?display:\s*grid;/);
    expect(css).toMatch(/\.overview-more-menu\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2/);
    expect(css).toContain(".overview-more-menu .claim-popover-title");
    expect(css).toContain("white-space: nowrap");
  });

  it("keeps all four account actions in one icon-only row on mobile", () => {
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");

    expect(css).toMatch(
      /\.overview-bottom-row \.overview-actions:not\(\.overview-empty-actions\) \.toolbar \{\r?\n\s+grid-template-columns: repeat\(4, minmax\(0, 1fr\)\) !important;/
    );
    expect(css).toMatch(
      /\.overview-bottom-row \.overview-actions:not\(\.overview-empty-actions\) \.toolbar-btn \.button-label \{\r?\n\s+display: none;/
    );
  });

  it("keeps account badges on one horizontal row and lets search fill the toolbar", () => {
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");

    expect(css).toMatch(/\.account-count-badges \{[\s\S]*?flex-wrap: nowrap;/);
    expect(css).toMatch(/\.dashboard-account-toolbar \.account-search-control \{[\s\S]*?flex: 1 1 140px;/);
    expect(css).toMatch(/\.dashboard-account-toolbar \.dashboard-view-controls \{[\s\S]*?margin-left: 0;/);
    expect(css).toContain(".dashboard-account-toolbar:has(.account-tag-filter)");
  });

  it("keeps reset availability in the compact badge instead of a second quota block", () => {
    const source = readFileSync("webview-src/dashboard/overviewSection.tsx", "utf8");
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");

    expect(source).toContain('class="overview-reset-credit"');
    expect(resolveResetCreditBadgeLabel("en")).toBe("Reset");
    expect(source).toContain("<ResetCreditIcon />");
    expect(source).toContain('class="saved-reset-count"');
    expect(source).not.toContain("overview-quota-notice");
    expect(source).not.toContain("Weekly quota remaining");
    expect(source).not.toContain("Auto-switch is enabled");
    expect(css).not.toContain(".overview-quota-notice");
  });

  it("keeps saved account views compact without horizontal overflow", () => {
    const css = readFileSync("media/webview/quotaSummary.css", "utf8");
    const sessions = readFileSync("webview-src/dashboard/cliSessionsModal.tsx", "utf8");

    expect(css).toContain(".dashboard-content :is(.saved-card, .saved-table-row)");
    expect(css).toContain("grid-template-columns: auto minmax(0, 1fr)");
    expect(css).toContain(".dashboard-content :is(.saved-progress .metric-label");
    expect(css).not.toContain("@media (hover:none) { .cli-workspace .is-dense-tree .cli-project-edit");
    expect(sessions).toContain("<EmptyFolderIcon />");
    expect(sessions).toContain('class="cli-project-edit"');
  });

  it("renders every visible metric and uses an in-app graph tooltip", () => {
    const overview = readFileSync("webview-src/dashboard/overviewSection.tsx", "utf8");
    const state = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(overview).toContain('typeof metric.percentage === "number"');
    expect(overview).toContain("usage-graph-tooltip");
    expect(overview).toContain("onMouseEnter");
    expect(overview).toContain("usage-graph-settings-popover");
    expect(overview).toContain("onLoadUsageGraph");
    expect(overview).toContain('graphMode === "tokens"');
    expect(state).toContain("availableMetrics");
    expect(state).toContain('"login-date"');
    expect(state).toContain('"account-type"');
  });
});
