# Changelog

## 3.0.5-pre.3

- Rebuild the account menu with aligned compact rows, a separated Sign out action and keyboard navigation.
- Restore floating dashboard toasts and readable capacity diagnostics. Add an owner-checked Unlock session action.
- Preserve native capacity errors and live retry notices inside the conversation instead of filtering them out or duplicating them as toasts.
- Include the compiled standalone host and browser assets in Node.js packages with version and help commands.
- Add `codex-manager --restart` to update the shared host using its saved port, credentials and startup launchers.
- Run background hosts from their data directory so their working directory does not lock the installed npm package on Windows.
- Keep notification subscriptions with unknown or expired owners in their existing local store so a host restart cannot misclassify them and block workspace storage migration.
- Redesign the Tools and Queue status dialogs with a compact empty state, readable queue details and inline results.
- Copy message text or delete individual queues from Queue status using compact row icons.

## 3.0.5-pre.2

- Keep the conversation reload icon visible in the mobile header.

## 3.0.5-pre.1

- Show capacity transport warnings as retry notices and identify the capacity wait in the conversation header. Add a reload control and move floating notifications into inline feedback.
- Keep a waiting steer message with Queue so it sends after the active turn. Reorder waiting messages by dragging their handles or using the arrow keys.
- Show the model capacity reason when the Codex app server reports a generic reconnect during a capacity retry.

## 3.0.4

- Show native Codex model-capacity retries in the live browser and VS Code conversation while the turn remains active, with a Stop and model-change path instead of an unexplained Thinking state.
- Redesign the usage reset dialog with a clear account summary, readable expiration dates, and a Reset button on each available credit row.
- Show reset success and cancellation in the dashboard and offer a retry when credit availability cannot be confirmed.
- Download files linked from a session, including outputs saved outside its project, after confirming the exact path and system.

## 3.0.3

- Compact the Codex proxy setup, add a Base URL copy icon, and show configuration and terminal commands on demand.
- Use authenticated peer sync in standalone mode and show manual sync results inline.
- Set the Claude auto-compaction window per model beside the gateway mappings in both admin and User Workspace settings. The generated Claude Code configuration defaults to 200K tokens.
- Use a compact gateway mapping table with inline refresh and effort controls, and preview the Claude configuration on demand.
- Confirm native `/compact` from Claude's completion event and show recovery steps for blocked conversations.
- Keep safely rejected Steer requests visible in the queue with a Stop control. Show queued question answers as readable text and ask for review when delivery cannot be confirmed.
- Retry transient Windows standalone startup failures and begin background recovery as soon as the host is ready. Keep intentional Auto Resume cancellations quiet during manual work.
- Keep healthy dashboard sockets through host stalls and show a compact Interrupted toast during outages.
- Use bounded SQLite lock cooldowns and keep session listings available when an optional project path cache write is delayed.

## 3.0.2

- Keep API key request, token, error, and last-used totals after proxy logs are cleared or the host restarts.
- Show unavailable token history in the existing refresh results while preserving error details and saved data.
- Use regular-weight session titles under bold project names in Folder view.
- Show compact counts and elapsed times in API keys and proxy logs, with left-aligned columns and exact values on hover.
- Open system and proxy logs, request details, maintenance tools, SMTP configuration, and browser install help in separate dialogs.
- Publish Codex model names or masked profiles for User Workspace and allow per-user overrides.
- Support custom Claude mappings and adaptive effort settings, and show the effort sent upstream in proxy logs.
- Refresh models from the live catalog while preserving saved fallback edits.
- Compact master and user settings, API keys, API Explorer, and Proxy.

- Delete stale conversation records after a Codex home migration, clean matching local transcripts and model references, and support database cleanup for idle unarchived chats.
- Label failed, cancelled, and unconfirmed maintenance outcomes accurately while preserving their error details.
- Fix notification controls and the reminder slider sharing an unintended grid column in master Settings.

## 3.0.1

- Keep action feedback in reserved or overlay surfaces so messages do not shift nearby controls.

- Preserve concurrently queued messages when maintenance fails, keep execution settings in duplicate detection, and report queue ownership conflicts immediately.
- Report incomplete saved-queue inspection as a failure instead of a successful empty result.
- Retain session token usage during partial refreshes and reduce repeated transcript matching and dashboard cache scans.
- Correct connection retry status after a successful refresh, share dashboard session watcher rules, and remove an unreachable cleanup branch.

- Allow model discovery with unsaved fallback rows and preserve drafts when discovery fails or returns an incomplete result.
- Add confirmed clear-all icons to user audit, management proxy, API proxy, and system log views, with visible completion and failure feedback.

- Report every manual account selection failure even when the same error was recently logged by automatic switching.
- Preserve Windows batch escaping when updating startup launchers in paths containing percent signs.
- Update existing per-user startup fallbacks alongside the system boot launcher after standalone updates.

- Switch as soon as a pending account passes quota verification. Keep standalone quota sweeps running and preserve ownership and recovery checks when quota warnings are off.
- Update the existing Windows startup launcher after a successful standalone restart so the next boot uses the updated build.

- Bound automatic quota recovery when a resumed turn fails after its start was accepted. Retain saved work and show when recovery needs review.
- Validate email settings and save confirmations, preserve edits on incomplete responses, and report session notification failures.
- Allow eligible sessions to be dragged from the compact sidebar to task boards.
- Keep private app-server connections open until owned process cleanup completes to avoid a Windows shutdown race.
- Correct shutdown diagnostics and refresh goal, document, task-board, and startup regression checks.

## 3.0.0

- Share selected files, HTML previews, existing URLs, and running local apps from session Artifacts. Each link has a unique path on the existing dashboard hostname, expires after 24 hours, and can be revoked individually.
- Open relative Markdown links from the current file's workspace and launch external links in the browser. Fall back to Chromium or Chrome when Edge cannot start the Workspace Browser on Windows.
- Add optional GitHub device sign-in for standalone workspaces and keep Git repository load errors visible inside the Git panel.
- Add private workspace API proxy keys and automatic model mappings. Refresh fallback models from live discovery and show why model requests fail.
- Add connected folder permissions, move Codex and Claude runtimes into optional workspace modules, and support configurable file limits and chunked reads for large files.

- Manage connected systems, account quotas, remote sessions, terminals, files, Git, and task boards from the dashboard.
- Improve session recovery, tool failure feedback, local folder access, browser dictation, and editable fallback models.
- Add User Workspace recovery, saved deliverables, Office document workflows, and administration controls.
- Avoid repeated Claude model discovery and keep optional system information, automatic MCP setup, and workspace presentation disabled by default while preserving saved choices.
- Preserve exhausted-quota borders when an account is active or selected across dashboard themes.
- Keep model and thinking selections independent in new and existing conversations.

- Accept text questions without attempting to load unused image previews. Report invalid visual questions clearly instead of exhausting automatic recovery.
- Apply User Workspace steering to the active request at its next response step, with saved feedback, duplicate protection and active-turn checks.
- Allow optional tool fields to be omitted and assemble PowerPoints from saved slide parts when the model also supplies inline placeholders.

- Save confirmed tool results and task context so User Workspace work resumes automatically after recoverable response failures and host restarts without repeating preparation or completed writes.
- Honor rate-limit retry delays, share the recovery budget across interruptions, preserve failure reasons, and distinguish restarting services from revoked access. Keep saved work available through the Resume action when automatic recovery cannot finish.
- Generate editable PowerPoint charts, comparisons, timelines, processes, metrics and section slides. Assemble larger decks from small saved slide parts and report unavailable visual rendering honestly.

- Use the account email for User Workspace notifications and move the per-session email switch into the three-dot menu.
- Add confirmed clear-all controls for chats and Library files, with ownership, active-work and revision checks.
- Add an administrator Sessions tab with a compact user-session list and refreshable details.
- Preserve useful workspace activity details, show website URLs and skill/MCP calls, and hide credentials and host diagnostics.
- Improve narrow file previews, visible preview failures, and usage refresh after workspace changes.
- Group related settings, restore sidebar scrolling, and default optional modules off while honoring saved choices.

- Automatically resume interrupted User Workspace responses from saved plans and tool results, with two bounded recovery attempts and visible progress.
- Keep pending questions paused and honor cancellation, access checks, allowance limits and unknown action outcomes during recovery.

- Set User Workspace defaults for deliberate tool and skill selection, complete deliverables, evidence-based answers, and self-checks before delivery.
- Add visual design guidance and strengthen the PowerPoint workflow with varied layouts, capability checks, and honest rendering coverage.
- Recommend Elephant-Goldfish review when the task and available reviewer tools support it.
- Add Excel workbook, spreadsheet formula, interface design, and fact-checking workflows with explicit verification limits.
- Use actual Office page renders in file tabs when rendering is configured; otherwise show a download action without extracted content or slide outlines. Report media playback failures in the viewer.

- Open session web links in the user browser by default; keep localhost and explicitly AI-marked links in the workspace Browser.
- Preserve browser-side popup failure feedback without opening links on the session host.

- Show actual generated filenames and folders with separate Open and Download controls, download progress, duplicate-click protection, and offline guidance.
- Open files from older general chats through Library when no project workspace is selected.
- Add direct retry actions for account, instruction, usage, and file-recovery loading failures; avoid showing an empty Library after a failed read.
- Show numbered task steps and clearer current-step progress in User Workspace.
- Keep failure messages truthful without claiming unconfirmed work was saved.
- Reserve time for the verified VS Code runtime during bounded Node.js discovery so slow PATH probes cannot prevent Always Active startup.

- Restore the mobile sidebar toggle when a deferred workspace view finishes loading after the dashboard shell.
- Keep session questions available until answered or resolved, reopen them from reminders, and clear reminders when the conversation moves on.
- Place bulk account actions beside search, show usage loading and failure states, and add a proxy refresh action.
- Start standalone hosting without waiting for account-claim discovery, validate dashboard readiness, and recover stale host records without stopping unrelated processes.
- Bound Windows runtime discovery, hide the per-user startup fallback, and remove obsolete startup launchers and scheduled tasks during cleanup.

- Order Auto queue by reset time before account age and quota score, and forecast exhausted-account recovery from all blocking quota windows.

- Collapse long pasted user messages behind Show more, with Show less to restore the preview and full text preserved for copying and editing.

- Configure SMTP in master Settings and choose ready, needs-answer, and failed session emails in master and user workspaces.
- Add a compact envelope action to watch one conversation without adding a toolbar row.
- Keep SMTP credentials private, make result excerpts optional, avoid duplicate delivery, and surface test and background delivery failures.

- Show only the selected date in account metadata for Date added, Last refreshed, and Login date sorting in grid and list views.

- Hide unidentified or unavailable Claude native logins from account lists, including placeholder entries created while an API account is selected.

- Keep browser Sign out form submissions same-origin so Chromium does not reject logout as Forbidden.

- Place chat availability beneath the welcome heading with clearer return-time text and readable spacing.
- Open Settings directly from the user profile and keep Sign out in the settings dialog.
- Use compact circular account action buttons in cards and lists.

- Automatically give conversations without a selected project a private saved workspace, reuse it on follow-ups, and retain files until explicitly deleted.
- Continue file requests in existing projectless chats and show workspace preparation failures in the conversation.

- Match API accounts to the shared grid and list layout with an API Key title, API badge, persistent stars, icon actions, and recorded input/output token bars with fresh/cached input colors.

- Remember browser sign-ins until sign-out, including across host restarts, and keep older signed-in devices active until explicitly revoked.

- Keep Claude account actions independent from unrelated work and avoid blocking them during background activity.

- Keep account-card actions available independently and report malformed workspace links without throwing.

- Keep standalone startup available for non-admin Windows users with a verified per-user logon or Startup-folder fallback when the pre-login SYSTEM task is denied.

- Open an initialized shared database without schema writes so VS Code can start while standalone holds a write transaction.

- Accept verified VS Code wrapper messages when the runtime masks the parent window, while rejecting embedded preview messages.
- Load document creation libraries on demand so they do not block dashboard startup.
- Resolve Node.js from system PATH, including custom locations, with a bounded startup probe.
- Publish completed VS Code dashboard snapshots even when another refresh is queued.
- Launch the native Codex npm executable hidden on Windows and dispose completed-call pipes.
- Keep direct standalone launches distinct from handoff waits and report supervisor startup failures to the caller.

- Rename the project picker action to Create new.
- Show changed-file totals above the User Workspace composer, with access to Files.
- Remove the leading status dot from connection banners.

- Use the native account-card structure for OpenAI and Anthropic API accounts, with masked key identity, provider endpoint details, token-usage status, and API-specific actions.

- Add compact browser voice dictation to the message composer with language selection, editable transcripts, microphone recovery messages and visible draft feedback.

- Show one notification at a time: action errors replace the connection banner until dismissed or timed out, preserving failure details and restoring connection recovery afterward.

- Add OpenAI and Anthropic API-key accounts through the existing Add Account dialog, with provider details, saved account rows, selection, verification and removal.
- Import current API credentials from Codex auth/configuration, inherited environment variables and Claude settings, preserving native logins and deduplicating saved accounts.
- Keep provider keys out of dashboard snapshots and process arguments, and bind each new turn to its selected credentials across account switches.

- Use PostgreSQL as the only active store for non-master Office records, including conversations, sign-ins, audit and request logs, usage, memory, schedules, preferences, projects and file-history metadata.
- Automatically migrate existing records once, verify them before retiring local copies, and retain a recovery export. Keep master data local and report database failures without falling back to SQLite.

- Keep connected data integrations in their own services and use configured read-only HTTP MCP sources.
- Discover assigned data for related requests and follow-ups without requiring the source name.

- Preserve supplied Codex model names, including GPT prefixes.
- Add native Claude Code models and supported reasoning to the existing picker, with native approvals, conversations, account display and reported usage limits.
- Lock model changes during active turns and confirm native message receipt and completion before reporting success.

- Open the new-chat composer by default and use one screen for starting conversations.

- Show a single Auto label when both the assistant model and thinking are automatic.

- Open conversation website links in the workspace Browser and reuse its selected page.
- Fix duplicate workspace tab controls by restoring desktop and mobile picker styles to their correct scope.
- Keep Browser and AI-opened tabs within their owning conversation, restoring them when that conversation is shown.

- Focus User Workspace on corporate work with configurable planning, document, spreadsheet, meeting, research and operations skills, session retention, and no user archive controls.
- Add confirmed ZIP downloads, generated-file cards, corporate home shortcuts, automatic permitted panel selection and a compact user environment.
- Keep separate confirmations for destructive actions and preserve owner, revision and failure feedback.
- Count active and retained conversation data, uploads, generated files and recovery storage against user allowances.
- Keep chat-only sessions out of project tools; retain deleted conversations and session uploads for the configured support period, then purge only their owned storage while preserving saved projects.

- Open Team users directly in the editor, add a top Delete action, and organize settings with left-side tabs on desktop and a section dropdown on mobile.
- Use mobile section dropdowns across subscriber Settings, API, workspace tools, agents, Git/GitHub, tasks and browser inspector panels.
- Allow administrators to assign configured read-only data sources to selected users.

- Add New folder to the project folder picker with confirmed selection, collision errors, and bounded creation feedback on the selected system.

- Move Scheduled and Library into subscriber Settings and simplify the chat sidebar with a compact account menu at the bottom.
- Add configurable Auto routing and Regular, Professional, and Expert profiles, with optional locked Auto and shared model/thinking controls.
- Show questions in viewport-sized dialogs with scrollable contents and visible answer actions; steer verified active-turn answers ahead of queued follow-ups and compact mobile reminders.
- Start general subscriber chats in My workspace and keep unrelated project files out of greetings and general conversation, including after an unconfirmed response.

- Fix User Workspace chat and model discovery when public API key slots are full; use process-only internal credentials.
- Keep permitted configured and saved models available during discovery delays without changing the selected model. Queue temporary service rejections before any workspace action.
- Match the subscriber Browser to the main navigation, feedback, responsive viewport, and inspector controls, with isolated pages and workspace assets.
- Align sidebar controls and conversation icons, remove duplicate outcome banners and placeholder prose, and show compact environment details.

- Keep User Workspace settings navigation rounded and remove horizontal-tab underlines without changing workspace tool tabs or master settings.

- Add private saved memory to User Workspace with on/off controls and compact add, edit, remove, and clear actions.
- Let the assistant remember or forget details when requested and use saved context across chats; keep disabled memory out of model context and protect concurrent edits.
- Simplify subscriber settings into General, Personalization, Account, and Usage, with searchable saved memories and real allowance indicators.
- Match the subscriber Browser toolbar, controls, and empty states to the workspace theme on desktop and mobile.
- Open subscriber add, edit, and confirmation actions in separate dialogs, including memories, instructions, account security, chat names, and file recovery.

- Keep User Workspace compact with clearer text, consistent labels, stronger secondary-text contrast, and balanced touch controls.
- Respect text-size preferences in subscriber pages, settings, menus, recovery dialogs, and task summaries without changing the master layout.

- Polish compact User Workspace menus, settings, account security, schedule outcomes, and recoverable file actions on mobile and desktop.
- Support uploaded images and Office documents, real spreadsheet/document/PDF exports, file history and Trash, bounded document previews, public website reading, and assigned read-only data connections.
- Keep sign-ins independent per user, revoke old sessions after password resets, enforce manual plan access, show queue positions, and recover interrupted usage without silently discarding unknown consumption.
- Verify subscriber workflows and maintain host isolation. Payment and email integrations remain disabled until configured.

- Hide the Failed badge on activity group summaries in both workspaces while preserving individual failure details inside expanded groups.

- Simplify Scheduled into a compact task management list without templates or creation buttons.
- Compact Library headers, storage, filters and file rows; align accessible download, removal and refresh icons and remove the redundant view switch.

- Keep current questions above plans in both workspaces and bound question forms so mobile users can scroll to every option and the answer action.

- Confirm User Workspace Browser previews with the exact signed-in conversation before reporting them opened, with bounded waits and truthful fallback links.
- Size the User Workspace model picker to its selected label, align composer controls, and balance the compact account row. Return destination revisions for chained file actions and allow safe recovery from stale revisions.
- Keep text attachments separate in subscriber transcripts so delivered CSV/file messages acknowledge correctly and do not leave duplicate pending bubbles.

- Create and update User Workspace schedules through AI chat, with starter ideas and a management list for running, pausing and removing tasks. Persist one-time, daily and weekly runs with selected models, project scope, usage/queue enforcement, revision checks and crash recovery; prevent recursive scheduling from scheduled runs.
- Add a searchable Library for workspace and project files, with storage usage, type filters, list/grid views, right-panel viewing, verified downloads and revision-checked deletion.
- Enable AI file and folder cleanup, folder creation, file copying and moving inside the user workspace, with revision checks, link protection, storage limits and conversation recovery after project deletion.
- Replace the single-item archive menu with a direct button, match the master mobile composer controls, and keep the account footer anchored below navigation.
- Collapse activity details and plans by default in both workspaces, preserve manual expansion, and scroll file tabs without shifting the page.

- Anchor the compact User Workspace account row to the bottom of the sidebar.
- Open saved HTML websites in the right panel Browser with sandboxed inline interactions, refresh, and a verified preview action. Keep file editing available in Files.
- Create nested deliverable folders safely and include confirmed file open/download links in assistant replies.
- Default new User Workspace chats to gpt-6-luna while retaining manual model selection and master configuration.

- Compact User Workspace plans into a collapsed progress row with clear SVG status icons and shorter expanded steps.
- Keep the current unanswered question above the plan and composer, with bounded scrolling, preserved answers during plan updates, and no duplicate question card in the transcript.

- Balance the User Workspace mobile composer and model picker, and replace raw tool envelopes with readable action outcomes.
- Open newly saved files in the workspace panel without interrupting unsaved edits. Preview HTML alongside existing image, document and media previews.
- Add editable default guidance for workspace-only access and clickable deliverables, with explicit download links for every file type.

- Harden User Workspace turn updates, bounded live history, timeout and recovery handling. Stop dependent queued work visibly when an earlier result is uncertain.
- Preserve file-conflict failures, mask host paths in plans, questions and replies, reject oversized chat attachments, and prevent stale settings responses. Keep active plans visible while follow-ups wait and present questions without duplicate replies.

- Restore ESLint project coverage for session plans and scale dashboard plan markers with browser text settings.

- Restore manual refresh controls on the dashboard, saved accounts and token history while keeping workspace refresh icons removed.

- Pin live task checklists above the composer in User Workspace and native Codex sessions, with completed counts, current steps, paused states and saved plan history.
- Add User Workspace planning, progress updates and answerable questions; record confirmed file changes and retain unfinished steps after cancellation, failure and reload.
- Read native update_plan history and turn/plan/updated notifications. Show hook, model-routing, response-check and standalone tool-output activities; keep completed thinking summaries and accurate failed-activity badges.

- Show a short offline notice with the next local availability time and remaining days, hours and minutes, checking blocking 5-hour and weekly/monthly windows across enabled accounts. Share only aggregate availability with User Workspace.

- Show file activity in bold with action prefixes such as Edited, Created and Deleted; preserve file and review controls and expandable diffs.

- Replace Automatic in User Workspace with explicit model selection and a master-configured default for new chats. Keep existing conversation choices and queued requests tied to their selected model.
- Add a default model picker in master User Workspace settings. Model-list failures preserve saved choices and do not silently select another model.

- Block host shell, Git, GitHub, external URL launching, and host browser execution for User Workspace accounts until an isolated runtime is configured. Add adversarial access tests.
- Add a master-controlled Global User Workspace Prompt applied to new messages in every user conversation.
- Introduce User Workspace with compact navigation, a visible model picker, personal response instructions, and a simple environment view. Preserve the master workspace controls.
- Create new files without approval prompts, keep revision checks for edits, and surface conflicts in the conversation.
- Add a shared active-request slider and persistent queues with generic busy messages and local retry times.
- Allocate per-user storage, daily tokens, and daily requests, with personal usage and reset times. Storage checks cover managed file saves; runtime isolation is required before enabling host execution.

- Remove manual refresh icons throughout the dashboard and workspace; retain automatic updates and error recovery actions.

- Keep Windows standalone restarts independent of the initiating terminal's process tree, preserving hidden windows, startup confirmation, authorization checks, and failure logs when that terminal closes.

- Show the weekly or monthly reset date and countdown in the 5-hour dashboard metric when the main quota is exhausted.

- Match the account menu to the account card width and join their borders and background as one expanded container, including narrow screens.
- Rename the automatic theme option to Match System.

- Suppress duplicate browser pushes while a dashboard, workspace, or VS Code window is being viewed. Recheck queued delivery, expire disconnected viewers, and preserve in-app notices and explicit notification tests.
- Carry foreground suppression through authenticated peer notice relays.

- Route dashboard Send, steering and Stop to the same Codex process used by the official VS Code conversation, including versions that no longer expose the legacy IPC channel. Preserve custom CLI choices and restrict owner controls to the matching loaded conversation and Codex home.
- Confirm the source is idle before handover, use the destination owner when its writer is already loaded, and retain uncertain delivery without replaying a turn.

- Use compact searchable project pickers across the composer, task board, session move dialog, and API host controls. Keep only the cross removal icon and confirm removal from recents using the session-deletion dialog style.
- Preserve project folders, sessions, and selection, share recent preferences per system, and keep removed entries searchable.

- Verify Windows byte-range writer locks and their Codex process identity. Restoring an old conversation no longer marks its interrupted turn as running; preserve recovery, ownership checks, and long active turns.

- Use compact single-row Settings tables with detail dialogs for users, connections, activity, proxy requests, and system logs. Open new data connections in a separate form dialog.
- Keep one sidebar search, find collapsed options, focus required module switches, and preserve local zoom while a target is offline.
- Show the master username before the password button and remove it from the password dialog. Correct activity-load errors and tab scroll position.

- Reduce outer padding, section spacing, chart and quota insets, and account card padding in the workspace right-panel dashboard.

- Compact mobile queue rows to 32px, with smaller text, spacing and 24px Steer and recovery controls. Preserve inline expansion, background visibility and delivery safeguards.
- Update steering UI checks for live history snapshots, HTTP fallback, editable offline drafts and compact controls.

- Size connection warnings to their contents on desktop and mobile.
- Supervise standalone hosts and restart unexpected exits without reopening VS Code; preserve intentional shutdown and ownership checks.
- Default Auto approve to On for fresh sessions and unset preferences, preserving explicit Off choices.

- Reconcile running indicators by runtime observation time rather than transcript modification time, so recent cached live events cannot override fresh status checks.
- Stop renewing cached running state when the transcript confirms completion and a native refresh is unavailable.

- Hide the dashboard header row inside the workspace right panel while keeping it visible on dashboard home.

- Rename Access to Modules, move feature options into their sections, and hide sections when their module is disabled.
- Search individual settings with one compact search field in browser and VS Code; fix touch toggle sizing and responsive layout.
- Default automatic account switching to 0% while preserving configured thresholds.

- Bound cached running indicators to 30 seconds without fresh confirmation, prefer current native status, and prevent old live snapshots from reviving stopped sessions. Keep history visible and show unverified status when checks remain inconclusive.

- Bring Users, Workspace, MCP data access, Database, Logs, and Proxy into Settings; redirect legacy management links while retaining administrator checks.
- Use the same compact Settings layout in VS Code and the browser. Hide Team tabs when Team workspace or Web Dashboard is off, and keep Access available to enable them again.
- Keep user editors, maintenance previews, confirmations, results, logs, and startup setup in place. Remove duplicate tools and align the dashboard title with its action icons.
- Restore the Settings gear at the top of every workspace sidebar.
- Replace capacity failure count and retry-delay number fields with compact slider rows below their toggle.

- Make the Codex workspace logo open Dashboard home directly, including keyboard activation, while retaining the compact account menu on the bottom card.

- Keep queued messages visible across focus and background changes, retain sending rows until confirmation, and expand messages only when requested. Replace routine queue notices and duplicate delivery toasts with compact status controls and detailed queue tools.
- Persist a bounded recovery journal before dispatch, mirror it to IndexedDB in the background, recover browser storage failures, and retry only verified unsent owner failures with backoff. Preserve uncertain delivery and ownership checks.
- Add Tools and Queue status to the account menu, with saved queue inspection, safe repair and confirmed clearing that preserves in-flight sends and composer drafts.

- Add a 1 to 30 day slider in Browser notifications settings for dismissed notification and app-install reminders, defaulting to one day. Save the preference per browser, show save failures, and use it for future dismissals.

- Remember dismissed notification and app-install offers for 24 hours on this browser, including cancelled permission and installation prompts. Keep cancellation feedback and manual Settings controls available.

- Open the compact Dashboard, Account center, Settings and Sign out menu from the bottom account card. Keep the workspace logo as a heading and omit the account avatar.
- Hide the current-account details card on narrow dashboard panels while retaining the usage chart, quotas and account controls.

- Restore individual queued message rows above the composer with inline Steer, Edit, Delete and recovery controls. Remove the queue dialog and keep full send errors visible beside the affected message.

- Consolidate session quota, retry, capacity, and failure notices into one line with optional diagnostics. Remove duplicate quota recovery status, move task conversation access into a header icon, and use the workspace title for the compact dashboard/settings/sign-out menu without an account avatar.

- Shorten Team activity paths to the project folder and relative file location, hide system directory prefixes, and use readable PowerShell command summaries. Preserve commands, output, grouping, and expansion; label file changes Added or Edited. Administrator activity remains unchanged.

- Keep the master session renderer and tool grouping for Team members, including every recorded call, command and output. Mask the execution folder while preserving conversation content and retaining activity after reload.

- Give Team members the shared session interface with private workspaces, conversations and message history, generic waiting states, persistent capacity queues and completion feedback. Model calls use the shared proxy without creating native Codex threads.
- Restrict account, quota, provider and administrative data to administrators; reject overlapping user folders and workspace escapes, and filter private live updates and notifications by user. Remove session ownership labels from the UI.

- Remove the dark background from installed app and notification icons, preserving transparency around and inside the Codex logo. Declare the transparent app icons for ordinary use instead of maskable display.

- Prefill the donation amount with USD 10.11 in the Donate dialog and onboarding.

- Give Team members the shared session interface with private workspaces, conversations and message history, generic waiting states, persistent capacity queues and completion feedback. Model calls use the shared proxy without creating native Codex threads.
- Restrict account, quota, provider and administrative data to administrators; reject overlapping user folders and workspace escapes, and filter private live updates and notifications by user. Remove session ownership labels from the UI.

- Keep the message queue in one compact row with a short failure status; preserve full errors in its tooltip and dialog without a duplicate warning line.

- Hide the title, subtitle, and current account details in the Dashboard tab while preserving its toolbar, quota graph, and actions.

- Always show the master username in password settings and the Change password dialog for signed-in master administrators, including remote browsers; retain local-only rotation and deny Team users, API tokens, and peer requests.

- Keep session running indicators and counts on one shared confirmed cache, retain display state during refresh, and update the cache after status checks while operations verify fresh ownership.

- Show the browser sign-in form when a session no longer resolves to an enabled user, preserving the return page and avoiding the expired-session JSON screen and login redirect loop.

- Run scheduled storage cleanup in both VS Code and the standalone host, including unused task/comment uploads, abandoned startup uploads, expired shares/title bridges, deleted-session metadata, and confirmed-deleted shell snapshots.
- Retain archive and native-fork attachment references, retry only committed transcript deletions, and warn when task deletion succeeds but attachment cleanup remains pending.
- Add MCP session discovery, work status, scoped peer mailboxes, explicit acknowledgements, retry-safe message IDs, bounded retention, and automatic cleanup on confirmed session deletion.

- Use a top section picker on mobile for General settings and Team management, while keeping searchable left navigation on desktop.

- Wait for native turn identity during status refresh and allow a message to start when the previous turn finishes during send verification.
- Keep full send failures visible above the composer and inside the queue dialog; let task conversations recheck stale status through the host like workspace chats.
- Recheck the current connection before syncing saved task drafts so an earlier online sync cannot send after disconnecting.

- Show MCP approvals, typed forms, URL requests, and verification handoffs in browser and VS Code dashboards; inherit session Auto approve for MCP approvals that need no user input.
- Preserve completed MCP request outcomes in chat history, clear requests resolved elsewhere, and show stdin/network approval context while retaining required human review.

- Redesign sign-in with Email and Password fields. Team members sign in with their email; master sign-in requires a one-time random username and the shared password.
- Show the read-only master username below Password in VS Code and the trusted local dashboard, with inline Copy and Rotate controls and conflict feedback.
- Add administrator Logs and Proxy views under `/manage`, with initiating user, action outcome, request status, timing, and token use. Show signed-in and session-starting users without exposing the master sign-in value.

- Add a role-gated Team settings page at `/manage`, with user editing, permissions, workspace defaults, MCP access, and SQLite/PostgreSQL configuration; redirect `/admin` to `/manage`.
- Match the searchable settings sidebar across Team and main Settings, compact the editor tabs, and align Dashboard controls in columns.

- Improve compact tab spacing by context: tighter workspace and Inspector tools, roomier task/API navigation, clearer counts, and clean task selection underlines.
- Preserve separate settings and maintenance layouts, horizontal scrolling, keyboard focus, and visible close controls on touch screens.

- Redesign the responsive sign-in page with generic Username and Password fields; require a random master username saved in the shared local environment file for VS Code and standalone hosts.
- Align the Team enable toggle with the Dashboard settings grid and add the role-gated `/manage` Team administration route (`/admin` redirects there).

- Add a Team workspace enable toggle under Settings → General → Dashboard; Team routes remain role-gated and separate from regular user settings.
- Hide Dashboard, environment, terminal, Git, and GitHub workspace tools from users unless their assigned features allow them.

- Add office users, role-aware workspaces, per-user folders, admin feature/MCP controls, General proxy chat, and reduced Task work for users.
- Add office workspace root and SQLite/PostgreSQL settings with SQLite fallback, generic quota recovery notices, and Windows-style user workspace theming.

## 2.0.7

- Refine the shared browser with a Windows-style AI pointer, visible typing caret, natural tool cursors, stable tab order, and descriptive tab tooltips.
- Add right-aligned Inspector controls, double-click CSS editing, resizable storage details, and reliable Inspector polling and Console drafts.
- Deliver page-link and automation downloads to the viewer; prevent repeated blank tabs.
- Add compact encrypted credential dialogs with saved-login tables and separate Add/Edit forms.
- Move Comments into the browser menu and use a minimal feedback composer with an embedded send icon, Escape and outside-click dismissal.
- Improve modal keyboard handling, terminal focus exit, task feedback, clipboard acknowledgements, project controls, and shared-board import consistency.
- Keep agent subtabs transparent with a bottom-border active state, condense queued session messages into a one-line modal entry point, and prevent CSS edits from shifting the Inspector layout.

## 2.0.6

- Match workspace tabs and subtabs across tasks, agents, Git/GitHub, API, and Browser Inspector to the compact square Git tab strip, preserving dashboard navigation.

- Fix file-delete view preservation, settings tab keys, terminal focus exit (Shift+Escape), task completion feedback, acknowledged clipboard copying, shared-board configuration, import-read races, and reachable local-host actions.
- Preserve per-page Browser Console drafts and history, serialize Inspector polling, honor source wrapping and Info filtering, expose Inspector controls, and retain new-page intents until dispatch.
- Scope typography regression checks to dashboard text while retaining fixed Browser control sizing.

- Record first client output timing for tool calls and final-only responses, and avoid reporting buffered or omitted output as already delivered.

- Keep the AI pointer visible between actions, follow focused fields and drag destinations, and clear it when the user takes control.
- Align inspector pane controls to the right, keep overflowing tabs scrollable, and show selected storage values in a resizable detail panel below each table.

- Use natural page cursors, editable draggable/resizable marks, Escape cancellation, and compact comment tables with icon actions.
- Move zoom, responsive emulation, inspector visibility and encrypted project credentials into the browser menu; show page and preview scrollbars.
- Fix inspector docking/resizing, compact storage and network tables, inline diagnostics without toast popups, long tab titles and dashboard manifest loading.
- Expose browser operations consistently through MCP, including credential filling without returning passwords.

- Remove the proxy route panel, expand request logs to full width, and place connection settings after All logs.
- Add Clear logs with visible feedback and remove redundant Claude connection explanations.

- Remove the exhausted-usage upsell banner and compact message settings into two columns, with session Auto Resume and queue priority controls.

- Keep blocking Codex questions visible in the browser until the owning session resolves them, and deliver async question answers immediately to a verified waiting turn.

- Hide filenames beside composer image thumbnails while preserving accessible preview and remove controls.

- Give API keys, API Explorer, and Proxy dedicated URLs that survive refresh and browser history.
- Accept Claude Desktop one-token Haiku inference probes by applying the backend minimum of sixteen output tokens and reporting the adjustment in a response header.

- Show newly opened browser tabs before navigation and preserve completed actions with a warning when preview capture fails.
- Automatically show AI activity and its pointer in the shared browser, recover closed tabs, and prioritize direct tab commands in MCP and the browser skill.
- Match inspector controls to compact top tabs and keep only control/element selection, pointer, rectangle, and freehand tools. Remove redundant typing/scrolling controls and the Comments shortcut; support direct keyboard input, paste, and wheel scrolling in the preview.
- Avoid an expired-request warning for questions already confirmed as answered.

- Place Claude first in Proxy connection and select it whenever the dialog opens.
- Accept Claude classifier stop sequences with matching streaming and JSON response behavior, preserving prompts, tools, model routes, and reasoning settings.
- Keep Claude aliases alongside their Codex targets in compact single-line request logs; expose safe failure details, stream error codes, and first-output timing.
- Refresh request activity while connection settings are open and omit unavailable-account nodes from the route diagram.
- Avoid duplicate final-response translation for streaming requests.

- Keep the mobile Browser URL field readable with compact controls and no automatic input scaling.

- Keep browser pages and feedback scoped to the owning session while mirroring changes to every client viewing that session over the authenticated WebSocket.
- Make panel reads and reconnects immediate, preserve exact requester and session targeting, and add a close control for the base Browser tab.
- Bundle and verify the browser runtime for both VS Code and standalone hosts.

- Recover standalone dashboard requests for stale hashed lazy chunks after an extension update by resolving them through the current dashboard manifest.

- Recognize gateway aliases as Opus, Sonnet, and Haiku 5.5 and Fable 5.2 in copied Claude configuration.

- Keep host browser tabs and feedback separate for each session, shared by clients viewing that session. Push browser changes over authenticated WebSockets for immediate mirror refresh.
- Publish workspace panel changes immediately with a stable command listener. Remove frame waits from reads, unregister closed views immediately, and report changed or background views without replaying commands.

- Preserve the shared standalone host and startup settings during cleanup of an older extension version when a replacement remains installed. Refuse cleanup if installation registration cannot be verified.
- Record the source of authenticated shutdown requests and honor the saved host port during uninstall cleanup. Verify independent restart and browser reconnection without VS Code.

- Add MCP discovery and control of live workspace panels, including mobile dashboards, with browser snapshots and terminal screen reads.
- Route commands to the selected dashboard and execution PC separately. Require that view's acknowledgement; report disconnected, changed, background, or unconfirmed views without substituting a local browser.
- Preserve project scopes and custom token grants; upgrade the unchanged automatic MCP grant for workspace panel control.

- Require the Start with system setup dialog to register and verify Windows boot startup before enabling it; report permission errors and unconfirmed timeouts in the dialog. Confirm task removal before switching startup off.
- Record VS Code and standalone shutdown progress, handoff, completion, and failures. Detect unconfirmed closes on the next startup without flagging other running windows.
- Keep test startup traces in disposable storage instead of the user's diagnostic log.

- Separate Always Active (keep running after VS Code closes) from Start with system (Windows boot). Boot-task failures report their error without blocking the shutdown handoff; no sign-in fallback replaces Windows boot.

- Load the selected saved API key into ready-to-paste proxy configuration, with retry and replacement controls.
- Display versionless Claude aliases with their mapped Codex model names and include Claude recognition overrides.
- Translate mid-conversation Claude system messages; verify all four aliases using the installed Claude CLI with both auth schemes.

- Focus interactive terminals on open and click, route prompt keys and shell shortcuts to the terminal, and keep Escape in terminal search from closing workspace tools.

- Keep the prepared Always Active host available for VS Code shutdown handoff when optional Windows startup-task registration is slow or unavailable.

- Commit the browser install, compact workspace monitor, inspector, and responsive UI changes together with their regression checks.

- Make Claude CLI and Claude Desktop model discovery use recognized Claude IDs while routing each saved model to its selected Codex target.
- Persist Claude-to-Codex mappings with conflict checks and visible save, failure, and retry states.

- Compact and polish the browser reset-usage dialog with tighter spacing and clearer reset actions.

- Keep usage-limit failures in the originating chat instead of showing them as a global notification over another chat.

- Keep usage-limit failures in the originating chat instead of showing them as a global notification over another chat.

- Show model-capacity errors as one compact red line, with the original error and diagnostics under Debug details.
- Keep successful tool output mentioning capacity in its original activity instead of displaying a false capacity error.

- Load proxy mapping choices from the same Codex model catalogue used by sessions, without requiring a key secret.
- Save host-wide Claude-to-Codex model routes and expose recognized Claude IDs in discovery, configuration, and responses.
- Report discovery timeouts and mapping conflicts in the connection dialog, with refresh and retry controls.

- Hide the browser app install control when the current browser cannot offer installation.
- Remove the floating workspace's separate install row; use the main conversation toolbar to open the browser install prompt directly.
- Show install acceptance, cancellation, and failure beside the initiating control.

- Show Claude-compatible mapping fields first and map them to selectable Codex models.

- Keep Claude model names in the `claude-*` namespace while mapping each one to a selectable backend model.

- Polish the Tools panel with clearer Manage data and Inspect system groups, compact cards, and unclipped action affordances.

- Clarify the installed PWA always-on-top workflow: open it, then choose Keep on top.

- Add an installable PWA entry point for the workspace, with install controls and visible browser menu guidance when a prompt is unavailable.

- Add an installable PWA entry point for the workspace, with install controls and visible browser menu guidance when a prompt is unavailable.
- Make session search results bounded and readable, keep tool arguments copyable while previewing multiline patches, remove repeated Reviews actions, and compact the General settings controls.

- Improve session search and tool argument formatting, and show one shared Reviews action for grouped file changes.

- Load proxy models into Codex and Claude connection setup, show Claude role mappings including Fable, and expose Claude-compatible discovery aliases that map back to 9router/provider-qualified models.

- Keep only the original close button on dashboard toasts; remove the added copy, cancel, and clear icons.

- Attempt manual sends without waiting on cached running status or background actions, honor explicit Queue mode, and preserve visible Send/Steer errors with Retry.

- Keep terminal actions in one toolbar, refresh the list and shell screens together, and make the trash button close the selected terminal with confirmation.

- Enable the interactive Terminal tool in standalone workspaces while preserving standalone chat settings and hiding the VS Code terminal action on the local Node host.

- Block identical follow-up sends while a new-session prompt or recent transcript entry is still pending, coalesce duplicate session action requests across request IDs, and refresh stale running/disconnected conversations with bounded status reads.

- Prevent rapid duplicate message submissions with synchronous new-chat and queue dispatch fences, and disable the new-chat send control while a start request is being created.

- Open Xoom and copy the bKash donation number together, with a visible copied or failure toast.

- Keep standalone restarts independent of the initiating dashboard or terminal, retain restart credentials on direct launches, and document setup and updates without opening VS Code.
- Read current restart configuration from SQLite, preserve custom ports, and invoke npm directly on Windows. Add regression checks for interrupted restart, failed builds, and refused shutdown.
- Keep recovery notices compact on desktop and mobile with icon-only Cancel, Copy, and Clear actions, accessible labels, and bounded automatic status retries.
- Preserve queued messages when cancellation or clipboard writes fail, and verify the exact queued item before removing it.
- Verify Claude proxy credentials concurrently before model discovery and retain the active-account ownership guard.

- Size compact account cards, list rows, and search controls by dashboard pane width, with uniform quota text and no horizontal overflow.
- Align account actions beside the name and plan rows, and reveal project editing on hover or keyboard focus.

- Compact saved-account cards and list rows across desktop and mobile, with bounded metric text and aligned controls.
- Keep project folders visible in the session rail and show edit only on hover or focus.

- Keep Claude tool results compatible with the Responses backend, including image attachments and explicit tool errors.
- Stream backend reasoning deltas as Claude thinking blocks so Claude Code can continue sending messages after a tool turn.

- Preserve structured model-capacity failures for automatic recovery and map serialized tool results to readable activity output.
- Add a standalone update command that installs, compiles, restarts, and documents running Codex Manager without VS Code.

- Discover shared Browser pages while the workspace is on Env and select the visible Browser tab automatically.

- Show saved-account quota meters side by side when each has enough width, with stacked meters on narrow cards.
- Increase conversation titles by 2px and project/path metadata by 1px.

- Keep Browser available for opening multiple workspace tabs and expand the URL field after removing the redundant new-page icon.
- Match the inspector's DevTools styling, docking menu, Elements and Console layout, and responsive viewport controls.
- Align inspector tabs with centered viewport controls and add phone, tablet and desktop presets.
- Show browser action results as dismissible toasts without adding a status row.

- Keep Saved Accounts search, filters and view controls on one row; use separate sort, quota and tag icons in narrow dashboards while keeping the search input visible.

- Show codex-manager as the local standalone session surface instead of the original Codex origin.
- Refresh CPU, RAM, disk, network and uptime readings on a five-second cadence, including CPU in the first completed sample; keep battery discovery bounded and less frequent.

- Fill the Saved Accounts toolbar width with aligned search, sort, tag, quota and view controls; adapt to narrow Dashboard panels and larger touch targets.

- Keep the running spinner visible in the session sidebar while row actions are available.

- Keep the running spinner visible in the session sidebar and show row action icons on hover.

- Reuse the full dashboard in the Workspace Dashboard tab with the shared Dashboard icon and compact responsive layout from 320px phones through wide panels.
- Keep project folder icons visible, show the edit pencil on hover/focus, and drag idle session rows between projects without a separate drag icon. List view has no drag controls.

- Compact empty project rows and open project rename/removal from the folder's hover edit icon.
- Drag idle session rows in folder view to move their working folder with native confirmation and visible failures; list view has no drag controls.

- Order sidebar sessions by running, interrupted, stopped or incomplete, then completed, preserving order within each group.
- Use semibold session titles and bold only the selected session title in compact and project lists.

- Reuse the full dashboard in the workspace Dashboard tab with compact responsive layout and the shared Dashboard icon.

- Add edit and copy icons to API keys, preserve key values when editing, and reject stale edits. Save new key values in the existing local credential store for copying; explain recovery limits for older hash-only keys.
- Show separate Requests, In, Out, Cached, Errors, and Last used columns for the latest 100 host proxy requests, with unavailable usage distinguished from zero.

- Keep verified positive quota usable below proactive switch thresholds in VS Code and standalone Auto Resume.
- Follow configured Auto Switch and Auto Reset thresholds during recovery, without hidden fallback overrides or cycling between usable accounts.
- Distinguish unknown quota from exhaustion in recovery messages; ignore code-review quota and preserve fractional remaining quota.

- Run Auto Switch or the configured reset plan before Auto Resume in VS Code and standalone mode, and resume only after the replacement account is verified usable.

- Keep the local Always Active Node host running after VS Code closes even when WS Cross System is disabled.

- Replace wide endpoint tabs with a searchable picker above Operation in the API request editor.
- Add a searchable operation picker with readable names, full identifiers, keyboard navigation, and permission-aware choices.

- Keep the API workspace within the viewport, with scrolling inside keys, forms, requests, responses, and proxy logs.
- Remove duplicate header rows and place key, Explorer, and proxy actions alongside their content.
- Tighten spacing while preserving readable text, keyboard access, and mobile layouts.
- Reuse workspace tab styling and add selected-endpoint Docs guides beside the payload examples.
- Use a two-row horizontally scrollable endpoint picker and keep base URLs, authentication guidance, and client examples behind the Proxy connection icon.
- Separate Codex and Claude connection guides with copyable client-specific configuration and base URLs.
- Pick eligible proxy keys in the connection guide, or create and select an aiProxy-only key when none exist; fill client examples from a new or pasted key without storing its secret.
- Show account emails and API key names in proxy routes and logs, with live activity refresh and animated running connections.

- Switch away from accounts rejected by quota or expired authentication immediately in VS Code mode, using the same ownership and account verification rules as standalone.
- Recover capacity failures reported through structured error details and recognize explicit model, server, and provider capacity messages.
- Leave verified running native sessions alone during recovery, including sessions without an open VS Code conversation tab.

- Open API access at `/api` from the sidebar icon immediately after Tasks, with the task workspace preserved.
- Redesign API keys, API Explorer, and Proxy as full-page tabs with inline key management and request details.
- Balance the Explorer fields and response panels; show the proxy route beside recent or full external request logs, with responsive light and dark layouts.

- Keep the enabled API shortcut in the persistent Workspace Tools header after opening task pages, and remove it from the account footer.

- Move API access out of the primary dashboard actions and expose it as an enabled-only icon in the secondary account tools.
- Give the API workspace a larger task-style surface for Explorer, Proxy, Logs, and key management.

- Split the API Proxy tab into a route diagram and recent external API logs side by side; the Logs tab keeps the full request table.

- Keep the empty Browser tab available after page discovery and background refresh, with live coverage for opening and closing pages.
- Show connection recovery first in the top notification stack, above workspace panels, while keeping mobile feedback compact and limited to two lines.
- Exercise real disconnect/reconnect in the responsive toast check and refresh the isolated restart fixture's account before testing recovery.

- Add Proxy and Logs tabs to the API modal with a routing diagram and recent request status, token usage, duration, and safe failure details.
- Keep the latest 100 proxy request metadata records in host memory without prompts, responses, or credentials.
- Make the API key manager easy to open with a labeled header button and refresh its token list on entry.

- Hide standalone Terminal controls when the host does not support terminals.

- Keep owner-only task column controls and success feedback out of shared project boards.

- Show CPU, RAM, battery, network, disk, and uptime readings in the Environment panel when system information is enabled.

- Keep Browser optional, close browser pages cleanly, and label page tabs with their document titles.
- Open session links in separate tabs and download file links directly instead of routing them through Browser.
- Keep mobile failure and connection notices compact, two-line toasts.

- Resolve deferred dashboard module preloads relative to their asset location in browsers and VS Code webviews.
- Preserve Browser, Terminal, and Editor loading errors and offer retry and dashboard reload recovery.
- Automatically register MCP for new Codex sessions with workspace permissions, preserving user-managed entries and explicit opt-outs.

- Read native Codex protocol 13 status and canonical turn IDs for VS Code sends, steering, and reload recovery.

- Auto-steer workspace prompts when Codex reports an active writer despite stale idle UI state.

- Allow workspace sends when native status is unknown while preserving blocking for other actions.

- Route workspace sends to native steering for active turns and allow fresh idle sends through stale cache state.

- Refresh native session status before sending workspace prompts.

- Verify native Codex status freshly before reporting running sessions or resuming work.

- Keep running session spinners in the right side status column.

- Fix session rail status dots and running spinners overlapping conversation titles.

- Include recent verified native-running sessions during VS Code startup recovery, even when a plain reload did not finish persisting its recovery list.

- Join an Auto Resume already in progress for the same VS Code session instead of opening or continuing it again.

- Reduce VS Code Auto Resume readiness waiting from two minutes to forty seconds while keeping the official-tab safety check.

- Keep confirmed dashboard data visible during progressive updates and improve binary file downloads with a clear file summary and responsive download action.

- Open the workspace Account Center from the account footer even when no conversation is selected, including the dashboard and task board, and keep its mobile content within the panel.

- Start the VS Code quota scheduler with an immediate active-account check and reopen missing Codex tabs when the native session survived a host restart.

- Fix VS Code queue ownership without Web Locks, unify browser pages with the workspace tab track, normalize bare URLs, and dock a visual Inspector panel in the workspace.

- Route conversation links to the selected system: workspace links open in the right Browser panel, downloads return to the dashboard, and external links open in the remote system browser.

- Match the Browser workspace chrome more closely: one address row, Chrome-order navigation, and a right-docked DevTools-style Inspector with Elements, Console, Sources, and Network tabs.

- Refine the Browser workspace panel with shared themed icon controls and an anchored Browser actions flyout.

- Add page DevTools commands for HTML/CSS, script injection, console/events, network interception and response inspection, cookies and storage.
- Add the System Info setting, compact two-row host readings, and a system picker with account/session counts.
- Prioritize running-session indicators over status dots while retaining the hover menu, and show gray interruption dots until seen.

- Prefer older-added eligible accounts in Auto Queue after priority and urgent expiry checks; retain subscription timing and leave date/expiry displays unchanged.
- Highlight only the session account email for configured low-quota warnings or briefly after Auto Switch; avoid Workspace quota-warning modals.

- Add Browser to the right workspace menu: shared isolated Playwright pages,
  responsive previews, console/network diagnostics and saved pointer/area/pen/text
  feedback with design references and Add to instruction.
- Add a scoped stdio MCP bridge and bundled skill for Manager actions, settings,
  browser control and native terminal screens.
- Enable native terminals and their list in standalone without a VS Code process;
  preserve terminal ownership, input sequencing and visible error reporting.

## 2.0.4

- Offer repository initialization and GitHub origin setup in the Git panel.
- Download original project files, including binaries and files larger than the editor limit, from their open panel.
- Mark unseen completed sessions green, new unseen sessions blue, and questions or approvals red. Flash account and quota changes with reduced-motion support.
- Start standalone quota-rejection account selection immediately, preserve recovery guards, and make the standalone capacity retry delay configurable in Settings (default 5 seconds, with exponential backoff).
- Show an inline quota waiting message on interrupted standalone sessions until automatic recovery resumes work.
- Add Date added sorting (newest first within account groups) and show the added date on cards while selected.

## 2.0.3

- Hand off the saved session message queue to the focused tab when another tab moves to the background, without replaying in-flight sends.
- Fill task detail panels consistently and make mobile tabs compact and horizontally scrollable.

## 2.0.2

- Keep offline dashboard navigation, cached views and local drafts usable while blocking server execution; preserve disconnected account snapshots.
- Compact task details with newest activity first, grouped file edits, direct actions, clearer offline states, and saved agent and scroll preferences.

- Keep live conversations updating when tool output or hydrated images exceed live snapshot limits; preserve full saved history.
- Recover verified disconnected work through Auto Resume in VS Code and standalone, with durable dispatch and newer-turn guards.
- Capture first-turn quota failures in both hosts and resume after refreshed quota or a verified account replacement becomes available.
- Open Windows drive-letter links from chat inside the project while preserving file and symlink boundaries.
- Raise the workspace text editor limit to 10 MB and add a 1–16 MB setting shared by file reads and saves.
- Delete large and binary files from the project tree without applying editor limits, while checking revisions with bounded reads.
- Clear answered question banners across dashboards and reloads while retaining unanswered questions during disconnects.
- Preserve the original request error when cleanup also fails, and distinguish confirmed actions from unconfirmed process cleanup.
- Copy inline code silently on success or failure, without changing the text or showing feedback.
- Place an icon copy control inside the top-right corner of each Markdown code block.
- Match Account Center's search row to the dashboard toolbar and place More beside the account counts.
- Keep agent activity in Agents and show only file changes in Reviews.
- Move Account Center by its desktop header or arrow keys, keep it within the window, and close it with its close button. Sidebar Account Center stays open after account switches and outside clicks until dismissed.
- Open individual files and reviews without automatically adding their Files or Reviews tool tabs.
- Ignore hidden menus when handling Escape so dialogs still close after using mobile navigation.
- Compact command and skill suggestions and show them only for matching names.
- Resize the browser workspace when the mobile keyboard opens.
- Shorten connection banners and add a page Reload action; informational toasts remain hidden.

## 2.0.1

- Keep account keyboard shortcuts out of Workspace, Tasks, editors, menus, and dialogs so they cannot open account modals or steal focus while working.
- Remove an implementation comment that appeared as visible text below the VS Code dashboard.
- Remove the redundant Open workspace icon from the Codex sidebar toolbar.
- Copy inline code text with a click or keyboard activation, with visible copy confirmation and clipboard failure feedback.
- Start independent Codex sessions concurrently, keep background completions from changing the selected chat, and show sent prompts directly in the conversation.
- Preserve unconfirmed session starts across tab reloads with explicit recovery and storage failure feedback.
- Return accepted session creation without waiting for transcript discovery.
- Remove model-discovery warnings and session-list error blocks from the sessions sidebar; keep manual-action failure notifications.

## 2.0.0

- Rename the Workspace and Tasks project dialog to Add Project and remove the project name field; use the selected folder directly with its folder name as the label.
- Allow existing project folders, preserve their files, and reuse saved projects when retrying or selecting the same folder again.
- Preserve folder and storage errors, including recovery after a folder was created but could not be saved.

## 1.7.9

- Rebuild the dashboard with the release version and reject stale dashboard bundles during packaging.
- Defer standalone startup recovery quietly while the active account has missing, stale, exhausted or unavailable quota; retain saved work for recovery after quota returns. Preserve manual Play and VS Code recovery.
- Show session errors and capacity messages directly, with optional debug details.
- Prefer live paginated model discovery, refresh after credential/provider changes, and show a warning when only the saved catalog is available.
- Keep projects visible before their first session and select parent folders in a separate folder browser from the existing project pickers.
- Reflect successful changes in the UI silently; use toasts for action warnings and errors instead of inline banners.
- Retain opened subagent tabs until closed, show model details in each tab and preserve messages during refresh.
- Resume after a verified standalone account switch without inheriting the previous account’s retry delay or pending quota refresh.
- Keep the Account Center search row to Search and More, with sorting, filters and view selection inside More.

## 1.7.8

- Redesign API access as one compact workspace: key creation beside token entry, header key-management button, three balanced endpoint/request/response panels, a copyable selected endpoint below Model ID, header Send control, and separate Details modal. Include proxy model discovery, all three AI formats, status/timing and cancellation.
- Keep standalone starts and recovered sessions on confirmed Full access. Add a separate Auto approve toggle, enabled by default, with explicit On/Off choices saved for later turns.
- Recover confirmed sandbox execution failures quietly with bounded retries and Stop protection.
- Align sidebar Play with composer recovery eligibility, and coordinate standalone capacity retries with account selection. Persist automatic tag expiry before tagging and preserve foreign account ownership during expiry.
- Keep normal API proxy calls free of quota checks; after a rejected request, check quota and retry through normal switching rules only when the active account actually changes.
- Treat a confirmed backend 429 as an account rejection even when quota inspection is stale or unavailable; select a verified replacement while preserving enablement, locks, ownership and session guards.
- Keep the main dashboard layout unchanged and refine only Account Center for small screens: smaller action icons, shorter cards, side-by-side quotas even in narrow panels, one search/icon toolbar row without the redundant Saved Accounts title, and a compact single-row footer.
- Close Account Center after the selected system confirms a different active account; keep it open on switch failure or an unconfirmed result.
- Verified standalone reload restores unfinished work automatically through the private app-server without a manual prompt.
- Keep standalone automatic switch/recovery feedback in live account/session state and diagnostics, without toasts or editor reload prompts; retain manual-action errors.

- Create projects from the Workspace and Tasks project dropdowns with a name, parent folder, and visible creation result.
- Refresh standalone account state immediately and recover interrupted work after account switches and quota failures; allow explicit Play after a manual stop.
- Hydrate live image previews and retain readable unavailable-image feedback.
- Merge mirrored questions and answers once across live and saved history.
- Fix standalone account reauthorization by providing the missing OAuth cancellation adapter.
- Polish workspace tabs with accessible icon action buttons.
- Match Account Center to compact dashboard cards with aligned actions and side-by-side quota bars.
- Open absolute project file links while retaining project and symlink boundary checks.

## 1.7.7

- Retry verified standalone capacity interruptions with bounded backoff and SQLite recovery state; resume goals without requiring the official VS Code webview.
- Add labelled Previous/Next controls to the image viewer alongside keyboard and swipe navigation.
- Show renamed conversations immediately, retain the title through stale updates and restore it on failure; reuse the active private connection without waiting for the turn to finish.
- Match project and conversation text in the sidebar and keep agent navigation visible while scrolling.
- Use the same manifest configuration defaults in standalone and VS Code, while preserving saved overrides.
- Hide inherited parent context in forked agent views, group completed agent activity with completed tools, and reconcile repeated image uploads without duplicate live echoes.
- Keep standalone Play, session opens and goal recovery on the private app-server; never send Node users to an unavailable VS Code webview. Verify unknown session state in the background while queued prompts wait.

- Fall back to the connected local workspace when a selected remote PC stays offline; preserve in-flight remote action outcomes without replaying them locally.

- Count native capacity rejections before turn acceptance, retain the Capacity flag when switching is deferred, and refresh stale replacement accounts before capacity switching.

- Improve narrow Account Center cards with container-based layout, readable quota rows, wrapping filters and reachable controls. Automatically clear verified completed goals and suppress stale failure pushes after session recovery.
- Add a saved-account AI proxy on the dashboard port with OpenAI Chat Completions, Responses and Claude Messages formats, streaming, images, client function tools and live model discovery. Reuse Manager API keys, SQLite credentials, token renewal, account ownership and normal switch rules.
- Bound API concurrency, body and output sizes, deadlines and retries. Cancel upstream work on disconnect or shutdown; never replay a partial generation.
- Keep proxy account switches from restarting the host during an HTTP response.
- Include the standalone restart, recovery, account, real-time and layout fixes verified in the 1.7.7 development builds.
- Save a final bounded recovery snapshot before a standalone host releases its storage, so a restart during an active turn does not rely on the last background refresh. Retain previous recovery and log a warning if the save cannot complete.
- Include the running build version in standalone readiness diagnostics.
- Hide answered question banners immediately, recognize formatted reply IDs and replies with follow-up text, and restore editable questions when their queued answers fail.
- Let archive and delete wait for a completed private turn to release its writer; keep active writers protected.
- Increase dashboard text by 5%, apply Dashboard Zoom to browser workspaces and task boards, and default missing zoom preferences to 100%.
- Preserve exhausted-account borders across themes, selection and hover in both account layouts, and merge mirrored compaction/image events without hiding separate activities.
- Keep acknowledged Stop requests marked cancelled when their private app-server connection closes before the turn promise settles.
- Accept an immediate follow-up while the completed turn releases its writer, using a bounded wait while retaining conflicts for active turns.
- Verify Windows writer ownership instead of treating a recently orphaned lock as an active turn during standalone Auto Resume.
- Hide Open in Codex and the dashboard Codex command in standalone while retaining browser session actions.
- Extend live browser checks to verify optimistic session creation and session/title updates in a second connected browser without reloading.
- Publish session-list changes promptly to peers without rebuilding account views or syncing the vault for each transcript write. Replay live snapshots and force vault delivery only when a peer connects, avoiding repeated heartbeat traffic behind live responses.
- Use the shared SQLite account vault as the primary credential store for VS Code and standalone Node.
- Migrate existing VS Code credentials without deleting the legacy copy, so account switching, automatic switching, and project-task Play remain available after the editor closes.
- Add standalone checks for project-task Play and account switching without a VS Code reload.
- Register the shared manual and scheduled quota commands in Node, initialize its provider connection settings, and keep account ownership checks active for automation.
- Hide the Terminal tab and its add/overview controls in standalone. Reload refreshes account state without attempting an editor restart.
- Provide standalone shared-terminal lifecycle support and retain cancelled status when an acknowledged Stop closes its private app-server.
- Start the existing session queue, recording, Auto Resume, quota and token refresh services in standalone Node after it owns the dashboard port.
- Resume directly through the private app-server in Node and avoid VS Code reload prompts after standalone account switches.
- Stop background services and flush session recording before closing standalone storage.
- Discover the installed Codex extension's CLI independently of VS Code, prefer npm's direct launcher on Windows, and install a verified local CLI for explicit turns when none is present.
- Use the Windows system PowerShell path for writer checks so standalone follow-ups work with a minimal PATH.
- Start the prepared background host before VS Code closes shared storage, and release the dashboard port during shutdown.
- Preserve the local device ID across VS Code and Node; keep local selection during temporary remote-only discovery.
- Record standalone startup, port waits, readiness, shutdown, and failures in the existing SQLite system log when enabled.

## 1.7.6

- Preserve the shared dashboard password and browser login across VS Code and standalone Node handoff, using a salted verifier and session fingerprints in SQLite.
- Revoke shared browser sessions on password changes, preserve logout across hosts, and surface authentication storage failures.
- Prefer a compatible installed Node runtime, hide Windows startup windows, and add a confirmed `--background` standalone launch.
- Retry the shared port during handoff, retain the originating settings scope, and track the background PID in SQLite for clean takeover.

## 1.7.5

- Fix browser and standalone Node persistence for the **Always Active** machine setting.
- Keep the project task board always available and remove its redundant Settings toggle.
- Document the shared SQLite database, port handoff, and standalone Node launch workflow.

## 1.7.4

- Prefer the native Codex App Server and automatically retry through the detected Codex CLI when its proxy or WebSocket transport is unavailable.
- Add a standalone Node host that uses the shared SQLite database and refuses to start when another Codex Manager host already owns the dashboard port.
- Keep an always-active local Node host on the shared SQLite database and dashboard port after VS Code closes, with clean VS Code takeover and standalone account switching.
- Keep queued steering feedback compact and immediate, including an inline sending spinner and shared keyboard behavior in browser and VS Code dashboards.
- Keep account and quota together above the composer, hide quota labels on small screens, and use the goal row layout for queued messages, with editing hidden while steering is in progress.
- Expose Auto approval in task conversations and recover unconfirmed approval responses without losing answers or sending automatic retries.
- Show mobile task warnings inside the board or open task form when floating notifications are hidden.
- Display session token counts with compact K, M, and B suffixes while retaining exact values on hover.
- Keep elapsed goal time compact with M, H, and D units.
- Let explicit Steer send during queue mode, show processing immediately, and keep queue action icons distinct and closely spaced.
- Apply confirmed Auto approval to pending and future permission requests in the active turn, while keeping questions manual and failed responses visible.

## 1.7.3

- Keep queued steer prompts compact and inline above the composer, with direct edit controls and no secondary queue status blocks.
- Stack queued steer-or-queue messages directly above the composer with inline steer, edit, delete, and queue controls.
- Keep offline and reconnect explanations in the focused connection surface, including known HTTP, timeout, system-offline, reload-slow, reload-failed, and unknown-cause states.
- Propagate account-switch reload state across connected dashboard hosts without replaying the switch, and keep compact recovery controls out of toast notifications.
- Use the task conversation footer for its session title (or project name) when no account is available, keeping changed-file stats alongside it.
- Fill the image viewer with the preview and compact download/close icons; open composer image thumbnails in the same viewer with wheel and pinch zoom.
- Compact modal and notification surfaces, with explicit browser-offline, selected-system-offline, unreachable-host, reconnecting, and account-switch reload guidance.
- Show the active account transition before reload and keep offline recovery inline without action toast spam.
- Finish realtime recovery verification and the Node host storage/lint fixes for the workspace reliability changes below.
- Remove the floating monitor header and make the full account/quota footer open Account Center from one click target.
- Blend conversation toolbar icons and the workspace tools close button into their containers, retaining hover and keyboard focus feedback.
- Keep Full access selected when new Codex sessions open, reconnect, or resume by preserving the explicit permission profile instead of a legacy sandbox override.
- Confirm both the selected profile and effective permissions before reporting success, and report recovery storage failures before starting a new turn.
- Replay saved live activity and prompts before loading dashboard accounts, with a bounded snapshot wait that preserves the live connection on failure.
- Preserve healthy sockets on focus and network events, share repeated connection retries, and reject sends immediately when the transport buffer is full.
- Keep session rows stable during token updates and skip redundant transcript reads while complete live history is authoritative. Ignore stale completion events without triggering refreshes.
- Correct first-live and reconnect timings, include timing summaries in read-only UI checks, and fix the standalone host's storage regression.
- Report bounded socket, first-live, and reconnect timings so workspace realtime performance can be measured safely.
- Hide fixed dashboard notification toasts on mobile; action feedback remains available in the initiating control.
- Add bounded host timing telemetry for socket open, first live event, and reconnect recovery.
- Hide question prompts once every answer is confirmed, including answers from another client; keep partial questions and queued-answer status visible.
- Add a Send now icon to move a queued message to the front, save its priority across reconnects, and send as soon as the session is ready.
- Let a resized Account Center use multiple account columns and remove the reserved footer strip while keeping the resize control accessible.
- Flatten Account Center cards and workspace session rows into square, borderless list items.
- Open the complete mobile browser dashboard in Keep on top, including the conversation list, full available activity and tool calls, composer, approvals, queue, and workspace tools.
- Preserve the original workspace, reuse the existing authenticated dashboard and send safeguards, and show blocked-window, opening-timeout, and loading/retry feedback.
- Keep the narrow Account Center search, filters, and view switch on one compact row on small screens, with consistent body typography and spacing.
- Add the Capacity tag only after a successful automatic switch, clear auto-managed tags after two hours, and lower tagged accounts in the automatic queue.

## 1.7.2

- Mirror dashboard account features in a narrow, resizable Account Center that remembers its size and stays open beneath action dialogs.
- Open new prompts directly in the conversation queue, preserve unconfirmed sends, and merge image-message mirrors without duplicating prompts.
- Support mouse-wheel zoom and dragging in image previews.
- Default new browser sessions to Full permissions and add a confirmed, per-session Auto approval setting.
- Switch accounts after a configurable number of consecutive model-capacity failures when no other session is running. Preserve the count across reloads, require another verified capable account, and tag affected accounts Capacity.
- Keep Auto Switch safety refreshes and refresh timers working independently of Quota Warning.
- Show acknowledged steering messages immediately in the browser conversation and reconcile later transcript echoes without duplicating them.

## 1.7.1

- Reuse dashboard account cards in a compact Account Center grid, with manual switching for disabled and exhausted accounts and the same automatic queue order.
- Apply account tags, favorites and automation toggles immediately while saving in the background, with visible failures and saved tag drafts. Keep tags and favorites consistent across browser and VS Code updates, account refreshes, and restart.
- Offer app installation and a compact work monitor, improve conversation menus and touch targets, and preserve explicit access choices while defaulting new session access to Full.
- Restore named agent links, merge mirrored image prompts, and verify silent long-running turns before marking the connection interrupted without replaying messages.
- Explain connection and sync failures with the affected page and the setting or action that can resolve them.
- Show existing shared links with all board stages, including Idea, with per-view column controls; collapse queued steering messages into a compact list with retry, error, and delete actions.

## 1.7.0

- Match the Account Center system selector to the surrounding small text. List all accounts with quota remaining and separate quota bars, keep disabled accounts gray, and place claimed accounts last with a red border and status label.
- Remove generic connection-closed and Stop-requested toasts while retaining action errors and unconfirmed message states in their initiating controls.
- Recover closing browser database connections automatically and read durable queues from storage across tab ownership changes, preserving drafts and preventing send replay. Keep Retry text-only with visible keyboard focus.
- Keep question notifications in Workspace until dismissed, including across reconnects and reloads, without showing the banner on Dashboard. Preserve question push delivery and deduplicate transcript question pushes across owner reconnects.
- Show named sent-message and completed subagent activity links that open the recipient conversation, while keeping activity details separately expandable.

## 1.6.10

- Reopen closing browser database connections before cache transactions so saved queues and message sending recover without losing drafts or replaying sends. Always reload durable queues from storage across tab ownership changes.
- Make the saved-queue Retry action text-only with visible keyboard focus.

## 1.6.9

- Fixed steering and queued messages that stayed in a processing state when confirmation arrived before the request ID was recorded.

## 1.6.8

- Delete empty browser queues directly and reclaim legacy empty records that consumed queue capacity. Keep storage failures with their message or composer settings instead of duplicate toasts; restore unconfirmed removals in place.
- Suppress all workspace information toasts and routine saved-session inspection notices, including progress mislabeled as warnings by older hosts. Preserve actionable failures.
- Detect modern disabled and managed Codex permission profiles from native storage. Preserve effective folder and network restrictions across resume and restart.
- Default new workspace sessions to Full access. Verify actual applied permissions before sending the first turn or confirming a change, and apply native permission patches in realtime.
- Show model-capacity interruptions as one compact line across session activity types. Keep guidance in the tooltip and diagnostic details collapsed until opened.
- Keep retry errors separate from active tool calls and bind delayed errors to their original turn. Deduplicate capacity errors within a turn.
- Render terminal errors immediately, preserve structured capacity diagnostics, and match live and saved error rows to prevent duplicate failures.
- Recognize the native `usageLimitExceeded` error code for quota recovery without treating temporary rate limits as exhausted quota.
- Show Codex automatic retry and reconnect attempts in the same compact row. Clear the live retry notice when output resumes or the turn ends; retryable capacity errors no longer mark an active turn as failed.

## 1.6.7

- Wrap and format tool arguments, results, commands, and debug output; preserve original copy text and diff alignment. Show model capacity failures as readable notices and open agent conversations by clicking their activity titles, with the chevron reserved for details.
- Discover enabled project skills with `/`, insert skill mentions without sending, and open model or access settings from the command picker.
- Keep independent session actions available, reject duplicate operations, and run archive/restore from session storage without waiting for project discovery. Archived bulk cleanup uses direct SQLite deletion with foreign-key cleanup and restart-safe transcript cleanup.
- Keep questions on their conversation messages with an Answer button. Only a new question with no later activity opens automatically, for up to two minutes; old questions do not generate push notifications.
- Queue answers immediately, close their form on submission, preserve composer drafts, and prevent duplicate answers across the queue, push actions, reconnects, and unconfirmed delivery.
- Keep browser requests inside their owning session and remove the VS Code prompt modal. Preserve answer drafts and show failures with reviewed retry feedback.
- Keep “Message Codex” as the composer placeholder and remove shifting status rows and message-card outlines. Use a single floating workspace connection banner and a centered, masked dashboard offline panel; disable actions until reconnected.
- Open Account Center from the composer account name, trim the Environment header, preserve review counts beside long paths, add custom-task deletion, and apply session archive/restore/delete optimistically with failure rollback.

## 1.6.6

- Keep dismissed or answered request notifications hidden across reconnects and reloads; retain the actual prompt in its session and notify for new requests.
- Add the missing Delete goal icon with confirmation, native Codex deletion and guarded feedback, preserving the conversation.
- Identify browser tabs as System Name - Screen - Item, updating for selected sessions, tasks and shared views while respecting privacy mode.
- Delete obsolete-project and already-missing conversations through Codex storage, reconcile confirmed stale Manager records, and diagnose Windows sandbox logon errors without changing access settings.
- Revalidate native session ownership so a missed stop event cannot leave the session locked until a PC restart.
- Recover from active-account reauthorization by selecting a verified eligible account, preserving session recovery and account ownership guards.
- Share task actions across Board, List, Gantt and Calendar views; retain disconnected messages locally until confirmation and clear confirmed send records.
- Dock task details beside the board with a compact single-line title; hide the duplicate project title in shared boards. Keep composer feedback inside its border and routine background checks quiet.
- Slide through images across the session, including earlier and collapsed messages; keep one top toolbar, image-only zoom and keyboard navigation. Keep short message bubbles on one line when they fit.
- Show Play in an empty composer for interrupted, unfinished sessions, with confirmed Resume feedback and duplicate prevention.
- Balance composer controls at 32px on desktop and 30px on mobile, with smaller mobile icons and model text while retaining the context indicator size.
- Make View original an accessible icon in image previews and close previews by clicking outside the image, including workspace files.
- Sync session access changes in both directions with the Codex owner, preserve inherited permissions on sends, and show permission push actions as Approve and Reject.
- Use a compact two-row composer on every screen, including the empty state, with the full-width message field above its controls.
- Allow 32 files or documents totaling 50 MB; give Codex documents and large text as saved files, with compact previews and inline Resend.
- Fall back to private Auto Resume after native UI failure, retaining ownership, pause and duplicate-send checks.
- Keep session sends and steering visible immediately, with a saved local FIFO queue and inline Resend for failures.
- Show Codex question prompts, session usage and context fill, editable access settings, and line change counts.
- Add image gallery navigation and a compact task conversation with the shared composer and a clean activity timeline.
- Keep public project views selectable and refreshed, and notify subscribed devices about questions and permissions.

## 1.6.5

- Keep wide session tables, task columns, API tables and workspace tabs readable with local horizontal scrolling on small screens.
- Compact mobile dashboard branding, sidebar identity, tabs, dialogs and the single-line empty composer; increase browser text by 10% while preserving responsive layouts.
- Show one send or stop action, clear acknowledged follow-ups without losing newer drafts, and guard repeated submissions.
- Keep the composer stable through running, checking and reconnecting states, and enable steering through a verified main Codex owner.
- Keep the sidebar footer to account/plan and quota rows without provider or saved-data labels.
- Reuse the session transcript in task activities and agent views, keep compaction status visible, and consolidate command copying.
- Show context usage beside attachments and a compact account/quota row above the composer, with usage details in Env.
- Keep quota in the usage row without repeating it in the running status.
- Show the current turn's changed-file count beside View usage, with direct access to Reviews.
- Keep informational outcomes inline; restrict push to attention, approvals, questions and errors, with replay and delivery deduplication.
- Release owned private-server processes and writer handles safely, and surface requests from the official Codex owner.

## 1.6.4

- Read project folders concurrently, keep readable files when a subtree is slow or unavailable, and show incomplete-list warnings instead of discarding the tree. Preserve confirmed file deletions when refreshing fails.
- Polish workspace tool tabs, distinguish Git and Agents icons, reflect folder expansion, and improve file-path readability, mobile touch targets, and empty states.
- Route passive extension notices to dashboard toasts instead of VS Code's status bar, retaining Command Palette feedback and actionable prompts.
- Keep the centered scroll-to-latest button stationary on hover and focus, and hide it at the bottom even while a session is running.
- Make running dots visibly bounce while the button is shown, retaining static dots for reduced motion.
- Open existing conversation history without waiting for optional runtime inspection, preserve late model catalogs, and restore the conversation's model and reasoning settings.
- Answer short, non-secret single questions with up to two choices directly from push notifications; review longer or private questions in the session.
- Wait three seconds before showing passive connection warnings, clear recovered offline notices, and prevent stale HTTP failures from overriding a healthy realtime connection.
- Renew claims for accounts current in every live local window, release unused saved-account claims in current-account-only mode, and keep temporary peer disconnects consistent with the ownership lease.
- Stop showing account reauthorization for temporary OAuth, credential-storage, or refresh delays; retain genuine credential rejection and missing-token warnings.
- Release Manager-owned native turns after exact Stop confirmation even when the transcript lags, update native status immediately, and preserve newer owners and goal-pause failures.
- Preserve exact secret question answers, including surrounding whitespace.
- Show session permission approvals and question answers in a compact session panel, retain answer drafts across navigation and reconnects, and report unconfirmed responses before retrying.
- Keep mobile running-session quota inline with the model, reasoning, and access settings as percentages, without a second quota row.
- Consolidate workspace message settings so model, reasoning, and access remain readable on small screens.
- Keep message settings above the composer and within the visible viewport while resizing, and restore keyboard focus when dismissed.
- Keep optional notification offers clear of saved-change recovery controls.
- Standardize workspace SVG icons and composer touch targets, including attachment, send, stop, Kanban, goal, and queue controls.

## 1.6.3

- Clear sent composer text and attachments immediately. A late success after a disconnect or timeout clears the restored submitted draft while preserving newer edits, with storage failures reported visibly.
- Compact the account center and mobile dashboard spacing, keep account selection in a bounded scroll area, and use clearer attachment, send, and switch icons.
- Show separate account quota bars in the sidebar footer and running-session status bar. Two available limits share the row; a single available limit fills it, with saved and unavailable states preserved.
- Keep WS Cross System connections and the verified startup relay working independently of Sync and Claim, without restarting peer connections when account sync is toggled.
- Answer browser-session questions with suggested choices or custom text, and receive push notifications that open the waiting session. Respond to short approval requests from notifications and review longer requests in the dashboard.
- Restore pending question and approval prompts after reconnects, keep answer drafts during temporary disconnections, and prevent duplicate responses.
- Reduce workspace action overhead and resolve recorded project folders without unnecessary transcript discovery.
- Speed up archive and conversation cleanup with one shared storage connection and metadata-based writer checks, while preserving running conversations and reporting failures.
- Fix resuming stopped goals and reactivate verified interrupted paused goals before continuing. Retry incomplete startup Auto Resume up to three times, cancelling retries for manual actions.
- Show both available quota percentages in the compact workspace footer, hide account identity on mobile, and keep saved-account search and tag filters in one row.

## 1.6.2

- Show cached browser views immediately and refresh them in the background, keeping content and progress visible through reconnects.
- Speed up Files tabs by avoiding repeated tree scans and duplicate reads. Keep cached editors usable and show file-specific failures with retry controls.
- Preserve task-board archive visibility and shared display settings. Re-sharing updates the same public link, which shows the project name.
- Fix Stop for native private-server sessions and preserve confirmed session preferences, titles and goals across stale updates.
- Keep the current account first, followed by available, claimed and exhausted accounts, while retaining the chosen sort within each set.
- Require each account’s Allow auto reset permission and add bulk enable/disable actions.
- Use one full-width Auto Resume toggle in the queue flyout and retry queues blocked by temporary ownership conflicts.
- Improve WebSocket completion, settings failure recovery and dashboard startup handoff between VS Code windows.
- Reduce background storage writes and quota checks, bound slow-client buffers, and stop cross-PC connection and relay work when Sync and Claim is off.
- Keep notification prompts clear of task controls on small screens.

## 1.6.1

- Show Idea by default on task boards and remember Board, List, Gantt, or Calendar display choices across browser reloads.
- Remove the project selector from shared boards and compact their toolbar and spacing.
- Resume saved unfinished conversations when verified quota returns to the active account with Auto Resume enabled, including after a restart. Retain failed recovery for a bounded retry.
- Reopen a stuck reconnecting VS Code dashboard panel without restarting VS Code. Preserve pending actions and prevent repeated reopen loops.
- Leave verified running conversations and ready tabs untouched during Auto Resume; resetting quota on the current account no longer reloads VS Code.
- Keep the system awake while eligible Auto Resume work remains, release sleep prevention when it finishes, and show Auto Resume controls for interrupted sessions with on/off choices in queue options.
- Read session preferences and title overrides by indexed session ID instead of scanning saved history on every refresh.
- Clear the composer as soon as sending starts, retain its submitted draft until confirmation, and restore failed sends without overwriting newer edits. Show draft-storage failures once as a toast.
- Preserve archive metadata and running-row positions across partial or uncertain session refreshes, and reject older session snapshots.
- Route workspace follow-ups through the native Codex owner when it owns the running turn, retaining drafts on failed or unconfirmed steering.

## 1.6.0

- Expand the workspace with chat, goals, files, shared terminals, Git, worktrees, Reviews, and Agents, with clearer action outcomes and recovery handling.
- Remove the experimental Resume in background setting. Auto Resume uses official Codex conversation tabs after restart, with bounded shutdown capture and retained recovery on failure.
- Add a persisted dashboard zoom slider in General settings.
- Keep running sessions first, with running spinners replaced by contextual actions on hover or focus. Show Start/Resume, Stop, queue, archive, restore, and delete where applicable.
- Compact turn usage into code-style rows, remove duplicate copy controls, restore send-icon contrast in both themes, and keep session menus above scrolling content.
- Improve bounded recovery, stale running-state checks, duplicate-send protection, reconnect handling, and Windows stash operations.

## 1.5.9

- Keep About Codex reports two-column only when storage metrics exist; startup and project tabs remain single-column and compact.
- Move Project Task Board and Dashboard API settings under Web Dashboard.
- Keep Archive Management as a single compact tool with sorting alongside selection controls.
- Present Queue and Auto Resume markers as a compact, non-overlapping state cluster.
- Switch the main trigger icon to the selected play state when Auto Resume is enabled; keep queue priority as an absolute bordered badge.
- Give running session titles a distinct active color in the session flyout.
- Restore the Queue and Auto Resume icon behavior used in the 1.5.8 release.
- Show Auto Resume only for running sessions; show the Queue flyout for interrupted non-running sessions.
- Route archive, restore, and delete actions through the official Codex CLI so confirmed maintenance actions complete without a private app server.
- Make the Codex Manager Projects tab a complete project inventory with a confirmed remove-entry action that keeps files and conversations intact.

## 1.5.8

- Show the per-session Auto Resume toggle for interrupted work in both session lists; retain explicit queue priorities and unconfirmed-start review controls.
- Keep manual switch requests pending through required credential renewal and short auth commits instead of requiring a premature Retry. Valid credentials switch immediately; optional rotation and shared confirmation stay in the background.
- Use the current portable preferences as defaults: enable Workspace, browser dashboard, automatic switching, quota refresh before switching, reload, Auto Resume, reset credits and warnings. Default all-account polling and Settings Sync saves to ten minutes, and desktop restart mode to automatic when enabled. Keep dashboard API access, System Log and Wait for running sessions off by default. Preserve explicit saved settings and keep private domains and executable paths unset.
- Replay confirmed account releases after lost replies or restarts. Release previous claims before reserving the current account; failed cleanup retries without adding another reservation.
- Open official VS Code conversation tabs directly for Auto Resume, removing the background attempt and separate window preference. Keep readiness, Pause/Stop and saved recovery protections, and accurately report the overall recovery deadline.
- Remove empty space between Automation options in expanded, collapsed and phone layouts. Keep account identity visible in narrow dashboard overviews and reset stale grid placement so quota panels fill their column.

## 1.5.7

- Remove the fixed quota-history record cap from SQLite, migration, and fallback storage. Keep configured time retention and bounded graph queries without discarding saved samples.
- Replace the raw bootstrap message with a compact loading state and remove it when the dashboard mounts. Keep loaded session counts visible during remote refreshes while preserving offline and error feedback.
- Make Largest conversations a selectable list ordered by file size, with confirmed deletion, partial-inspection warnings, progress, and fresh running-session and child-conversation protection.
- Compact all Tools into a consistent list with a single title and system context, tighter report rows, and accessible search and refresh controls.
- Show selection actions only when needed, keep whole-storage cleanup under More actions, and preserve explicit confirmations and progress feedback.
- Add page selection with partial-state feedback, preserve selections across pages, and keep long titles readable through full-text labels and tooltips.
- Run native database health checks in bounded read-only workers; preserve partial results, cancel timed-out work, and include all versioned databases, reusable pages, WAL and shared-memory bytes in Storage Management.
- Merge queued account backups, skip unchanged authenticated ciphertext, retain failed saves for bounded retry, and protect password changes from stale writes. Move compression off the extension thread.
- Refresh active session status with targeted checks and use file notifications plus a slower idle inventory fallback. Keep fresh native checks before session mutations and automation.
- Load editor, language and terminal modules when their panels open. Preserve browser, VS Code, shared-page and offline loading, with bounded loading errors and retry feedback.

## 1.5.6

- Require official runtime activity for recovery decisions. A retained writer lock or recent interrupted transcript can no longer consume saved recovery as an already running turn.
- Open and verify the official conversation when readiness is absent, and retain recovery when native activity cannot be checked. Goals remain prompt-free.
- Ignore empty temporary vault writes left by interrupted saves without discarding canonical account files or complete recovery snapshots. Startup recovery and background backup diagnostics honor System Log and no longer produce routine push notifications; explicit recovery actions retain warnings.
- Restore tab-first Auto Resume by default for goals and non-goal sessions, continue goals without a new prompt, and send “Continue if not completed” only for interrupted non-goal chats through the ready official owner. No private server or unsupported goal-activation calls.
- Retry temporary startup IPC disconnects within the readiness deadline; retain failed and uncertain recovery without duplicate sends.
- Keep quota, capacity, and system-interrupted paused goals eligible while respecting explicit Pause, Stop, completion, and session policies. Preserve already running owners at startup.
- Improve recovery-path, readiness, goal-transition, Stop, and native-turn diagnostics; synchronize native session names and preserve compact per-reset actions.

## 1.5.5

- Restore the compact Auto Resume icon toggle for running sessions, with distinct play/pause states. Hide resume-policy controls on idle sessions; use a clock-and-list queue icon, priority badges, and a visible warning for unconfirmed queue starts.
- Use the existing session-count position for startup status, then show only the running count once ready. Remove the separate status badge and redundant server-status card from the session popover.
- Consolidate Tools into Storage Management with storage summaries, project heatmap data, and one compact operation surface. Keep server status, running-session Auto Resume controls, and existing queue priorities compact.
- Resume saved Codex work in the background through the existing native/app-server path without opening conversation editor windows or waiting for the Codex sidebar. The app-server initialize handshake remains the readiness check; existing tab cleanup and per-session state checks remain active. Open a conversation manually when you want its editor.

## 1.5.4

- Open reset details and require confirmation only for irreversible reset or cleanup actions; ordinary reloads start immediately.
- Clear accepted workspace messages and restore them after failed or uncertain delivery.
- Open every Settings > Tools action in a larger modal, enumerate all native Codex storage databases, and rate-limit duplicate Auto Resume startup warnings.

## 1.5.3

- Wait for the main Codex sidebar startup trace before Auto Resume opens conversation tabs. Use a visible three-minute fallback when readiness cannot be confirmed, and retain recovery on an explicit sidebar startup failure or cancellation.
- Close all existing Codex conversation and panel tabs before a VS Code reload so restored tabs cannot race Auto Resume into duplicates.

## 1.5.2

- Add Codex UI startup diagnostics and a fresh-panel recovery action to Settings > Tools for native renderer startup failures.
- Make archive cleanup independent of goal storage and native renderer IPC, with targeted archive and writer-lock checks before deletion.
- Delete selected child conversations before their parents to prevent native cascade deletion races during cleanup.

## 1.5.1

- API testing checks the bearer token and shows only allowed operations and host projects, with formatted, bounded JSON responses. Host-wide `refreshAll` permission is covered directly; unavailable scope checks report retryable errors instead of misleading permission failures.
- Flyouts follow the clicked control across scroll, resize, dynamic content, and the mobile keyboard; menus flip above when needed and stay within the visible viewport, with nested menus above their parent surfaces.
- Make Locked account badges open the shared Unlock action in both list and card layouts, keeping failed unlocks visible and disabling offline actions.
- Forward signed remote switch/reload/Auto Resume notices and warnings to browser/PWA push with their existing system names, bounded reconnect replay, duplicate rejection, and passive remote notices. Reject stale or duplicate session completion updates before notifying.
- Replace the separate indefinite manual-selection pause with the existing visible 15-minute Auto Switch lock. More → Unlock resumes selection, lock expiry triggers a retry even when periodic refresh is off, and other windows read the current lock before switching. Retired pause metadata no longer blocks accounts.
- Restore recently viewed system lists before paint while IndexedDB refreshes; bound the memory cache, preserve device isolation, invalidate removed data, and reject older responses after newer realtime updates.
- Retain saved board content while its tab is hidden and restore recently viewed project boards before paint, without reusing another system's board.
- Share composer and project discovery, limit folder checks and storage waits, and avoid unrelated project discovery before starting work in an already authorized project.
- Run independent workspace Git reads together without optional index locks. Report failed remote or change-total inspections instead of showing false empty results.
- Use the same action-route status in native and browser dashboards. Keep cached remote data on disconnect and avoid native view refreshes for unchanged heartbeats.
- Open chat file links in the workspace Files panel, including native paths, file URLs and line references. Keep normal web links external and preserve project containment checks.
- Add a dashboard version badge, compact draft recovery and running-session controls, and refreshed documentation screenshots for browser management across connected PCs. Present Workspace and Auto Resume without experimental labels.
- Authenticate dashboard interest in detached relay signatures consistently with current clients; reject malformed or tampered targets while retaining legacy peers. Show cached peers as disconnected when no action route exists.
- Read large transcript snapshots in bounded 1 MB chunks and coalesce simultaneous reads, preserving byte limits, partial reads, fixed snapshot boundaries, and the five-second storage deadline.
- Close previous Codex Manager tabs before reopening or restoring a dashboard, then create one fresh panel. Preserve other editors, reject dirty tabs and failed cleanup, coalesce concurrent opens, and keep recovery pending after failures.

## 1.4.3

- Replace the command-log terminal panel with a shared pseudoterminal and xterm screen: native/browser shell parity for newly created shared terminals, ANSI and cursor handling, interactive input, screen restoration, sequence-fenced input, control handoff, resize, find, copy, rename and split views. Keep unsupported native-screen attachment explicit and do not cache or replay terminal input.
- Expand Git into staged/working changes, diffs, paged history, branch and stash tools, fetch, fast-forward pull and push. Reject stale snapshots, preserve conflicts and deduplicate confirmed operations.
- Add host-authenticated GitHub pull requests, issues, Actions and release panels, with detail views and confirmed writes. Keep credentials host-only, validate origin repositories, fence PR merge heads and release revisions, retain partial read warnings and report uncertain confirmations without replay.
- Use a focused New task dialog with title, description, stage and attachments. Add attachments to comments, including attachment-only comments. Store payloads under the owning manager's `manager/attachments` folder beside its database; board responses and SQLite hold metadata only. Reuse session upload validation, retain offline drafts, support bounded on-demand preview/download, and enforce shared Files/Comments permissions. Reject invalid drafts before filesystem writes, recheck permissions after uploads, and clean up unreferenced failed uploads without removing confirmed files.
- Keep small-screen task search inside the toolbar with an explicit close action that preserves the filter; Escape clears it. Size the project tab to its name.
- Keep one system switcher in the sidebar, with a count badge only for multiple systems. Remove duplicate board/dashboard selectors, expose useful task metadata directly beneath titles, and reclaim the info-button space.
- Tighten conversation title/project spacing, restore the workspace tools close button, and keep the right sidebar closed on welcome and new-chat screens.
- Stop obsolete session-list refreshes from keeping controls disabled or replacing newer results with timeout errors. Remove the persistent checking-status block, show one appropriate automation control per sidebar session, and report manual flyout refresh results through the same feedback path as sidebar refresh.
- Use stable system IDs for local browser caches, drafts, task boards and offline changes. Keep unverified legacy drafts for explicit recovery instead of automatically assigning them to the current PC. Reject late confirmations when the browser origin changes host.
- Retire saved queue entries after confirmed native archive/delete actions, preserve uncertain claims, and report bookkeeping failures without replaying the native mutation. Keep open task metadata current without overwriting edits.
### Workspace layout
- Replace the Environment flyout with a fixed first Env tab and one header toggle for the right inspector. Add a compact Git tab for branch/status, changed files, commit, push review and comparison; keep terminal profiles in Terminal and tool selection in a floating menu.
- Keep Git closable, place the add button immediately after open tabs, and summarize every inspector tool in Env's aligned list, including agent status and unsaved file drafts. Compact session rows and goal/queue strips, including smaller unboxed pause controls, without shrinking phone session touch targets.
- Rebuild the project session hierarchy as a flat, dense tree: single-row system/project headings, one collapse control per project, inline counts, minimal indentation and status/time below each title. Remove duplicated project/system metadata, stacked selection cards and tree-divider clutter.
- Apply terminal-close acknowledgements immediately and exclude the disposed terminal while VS Code updates its native list. Keep inspector content inside its width and mobile viewport height.
- Keep optional notification-subscription prompts behind active sidebars and modal flows so they cannot cover account controls; retain action errors and warnings.
- Keep inspector responses and drafts scoped to their project and system. Reject replies from an earlier context or replaced read, retain commit/file drafts through failures, and advance file revisions only after an acknowledged save without dropping newer edits. Clear terminal drafts on accepted streaming starts.
- Parse bounded NUL-delimited Git status so renamed files and names with spaces/newlines remain accurate. Limit status and commits to the selected subproject, retaining staged work elsewhere in the repository.
### Compact task workspace and public parity
- Use compact, full-height task columns with two-line cards, subtask counts, floating actions and information, and functional Board, List, Gantt, and Calendar views. Read dates and durations from observed session runs in the existing manager.sqlite database; show unavailable historical duration explicitly.
- Move cards between columns to change board classification only. Moving never starts, pauses, resumes, or stops Codex; execution controls stay explicit. Archive and restore custom tasks independently, preserving session children and their running work. Custom tasks remain top-level containers; their New subtask action creates a session with its initial prompt as the description.
- Render public project links with the main TaskBoard and task-detail code, conditionally restricting operations to the link's permissions. Reuse the session header and grouped transcript for public session links, hide both sidebars and private controls, and include tool calls, arguments, output, edits and images on newly created full-activity links. Existing message-only links keep their original grant. Local full-activity links bind their original source home instead of uploading and repeatedly persisting large transcript snapshots.
- Remove the saved-history availability block from the conversation; retain actual history loading and action errors.
- Move session and project sharing into their icon-only three-dot action menus. Keep sharing unavailable during conflicting work or offline project access, and omit private sharing from public views.
- Redesign both share dialogs with content/access/expiry summaries, shared link-copy controls, editable permission check-all, and in-place revoke confirmation. Keep pending actions visible, preserve focus and choices, and report clipboard, offline, timeout, authentication and incomplete-response failures in the initiating dialog.
- Keep task action feedback in a dismissible toast without inserting board or detail rows. Tighten two-line cards, omit empty subtask counts, reserve mobile logo clearance, and compact modal headers, task details, API tables and sharing controls.
- Unify dialog typography, surfaces and action rows; split token creation into identity/project scope and operation permissions. Keep sharing checkboxes next to their descriptions. Use the common dialog shell for session links and preserve pending-request close protection. Reorganize task details with aligned properties, contextual conversation access and a compact comment composer.
### Sessions, recovery, and workspace
- Keep account-warning choices in the browser dashboard, including warnings returned by another PC. Remove the warning's Later button, preserve the originating system for switching and reset confirmation, and dismiss mirrored native choices without opening a VS Code account picker.
- Record verified native sessions and goals in SQLite in the background while the dashboard is closed. Keep running counts stable during partial discovery, preserve newer activity under recording-queue pressure, and retain recovery across reloads, storage contention, and unconfirmed starts.
- Resume eligible recorded interruptions and unfinished active goals after native readiness is verified. Respect explicit Pause actions and exclude archived, child, completed, blocked, and budget-limited work. Treat model-capacity failures as interruptions and preserve provider errors until a later successful turn.
- Keep a user Stop durable across delayed recording and reloads so it cannot be mistaken for recoverable interruption work; an explicit resume or new message clears that suppression.
- Add per-session Auto Resume and queue controls to the Running Sessions flyout. Global Auto Resume supplies the default; each session can opt in or out independently. Deferred sessions wait for other active work, follow positive numeric priorities, and start equal priorities together in bounded groups. Durable claims prevent blind replay after an uncertain start or restart.
- Consume accepted queue requests once so later status updates cannot send another continuation. Recheck the saved turn after native startup and before recovery starts; completed work stays idle, while explicit new user messages remain available. Auto Resume restoration runs at startup or reload, independently of status recording.
- Keep priority controls in a viewport-bounded top-layer flyout, beside the session list where space permits. Standardize session action icons, provide priority presets and custom-number validation, preserve keyboard focus, and distinguish queue creation from priority editing.
- Reuse one scoped Codex app-server connection throughout archive cleanup, restore and goal cleanup instead of starting a process for every item. Retain per-session locks, running-state checks, selection/home restrictions, bounded concurrency and explicit failure reporting; close the process when the job finishes.
- Update externally changed session titles and retire temporary rename overrides after native confirmation. Reapply current preferences to cached lists across windows.
- Validate closed-project paths asynchronously for files, terminals, and Git operations. Preserve symlink containment, file revisions, ownership checks, cancellation, and timeout safeguards. Automatically create a terminal in the session project when the selected terminal has a different or unverifiable folder.
### Project tasks and sharing
- Add project Kanban with **Idea, Planned, Running, Completed**, enabled by default. Store custom tasks, discovered sessions, and comments in indexed Manager SQLite tables with revision checks and idempotent retries.
- Keep custom tasks on the top-level board and group session subtasks beneath them, or return a session to the board. Preserve session identity and history; grouped sessions appear once. Reject cycles, cross-project parents, missing tasks, and conflicting edits.
- Open task details in a right panel for combined Activities, conversation files, and recorded changes. Keep archived sessions in Completed with an additional Archive filter. Read tabs on demand, keep history pages bounded, preserve saved views when refreshes fail, and push committed task/comment updates to connected dashboards.
- Include uploaded text snapshots and conversation images in task Files alongside recorded edits. Preserve complete supported text uploads before display truncation, preview attachments without filesystem lookups, and keep saved attachment hydration through partial live updates. Reject stale preview responses and show unavailable files explicitly.
- Hydrate local conversation images sequentially within the page budget so concurrent buffers cannot multiply memory use. Count failed image decoding against the read budget to bound disk work as well as successful previews.
- Apply Files permission to public attachment/image previews, omit upload contents from public message text, and reject unlisted or unavailable attachments without falling back to project files. Keep saved views and open image viewers during live updates or partial history failures, and clean up viewers on task close/revocation. Version public assets so an older worker cannot serve a stale renderer.
- Create expiring public project links with selectable activity, conversation file, change, comment, and submission permissions. Visitors can submit ideas and comment when allowed. Revoke project links and enforce permissions on the server. A separate embedding permission enables iframe integration with the same access rules.
- Preserve public submission drafts and retry identities across reloads; use a new identity for edited retries. Prevent duplicate submissions and edits during pending writes, disable offline actions immediately, and keep revoked boards cleared after search or filtering.
- Update focused public boards and activity from scoped change events. Recheck permissions on every content read, close expired/revoked streams, coalesce bursts and overlapping refreshes, and release hidden/offline viewers. Bound connections and slow-client buffers without adding browser polling.
- Make nested task cards their own drop targets, reject cyclic grouping, and catch up once when task-board changes arrive during a pending read. Preserve sidebar drag identity and revision checks.
- Update legacy conversation shares through bounded event streams with expiry, revocation, slow-viewer limits and hidden/offline cleanup. Recovery screens recheck on focus, reconnect and return events instead of polling.
### API and offline behavior
- Prevent slow HTTP reads from replacing newer live snapshots. Bound and deduplicate HTTP fallback actions alongside WebSocket actions; report missing confirmations and network failures as uncertain outcomes without replaying writes.
- Add optional dashboard API access, off by default. Manage multiple named tokens in a compact table with a separate creation modal, scope them to selected projects or all projects, check all permissions and uncheck individual operations, revoke tokens, browse operations, and test requests in the browser dashboard. Store token hashes and filter every scoped request and result.
- Require the state permission for appended dashboard snapshots even when an API token covers all projects; an operation-only token receives its action result without unrelated dashboard state.
- Cache the data-free browser shell and bounded saved read views for offline reload. Reconcile task drafts and comments on reconnect with stable request IDs and visible conflict review. Preserve unsynced outbox entries when storage fills; never silently evict them.
- Disable live-only actions offline. Session execution, terminal commands, filesystem and Git mutations, account changes, tokens, and public links are never queued for later execution.
- Keep a working offline worker when an update cannot save its required shell assets. Let explicitly newer asset versions reach the network instead of serving an older controlling worker's bundle. Read only queued outbox entries during sync, and tolerate malformed or future-dated read-cache rows without deleting drafts.
### Dashboard and account automation
- Keep Settings tabs in one row. On narrow screens, show the active label and other tabs as icons. Compact task, account, API, notification, and Running Sessions surfaces, with bounded columns and ellipsized titles.
- Suppress the redundant post-action session-refresh notice and live-history display-limit banner. Remove confirmed missing conversations from the browser list/cache while retaining drafts and transient read failures.
- Stop hidden task-view polling, avoid unchanged board/detail cache writes and rerenders, load static detail tabs on demand, and cache unchanged native title indexes. Preserve fast live activity refresh and offline drafts.
- Move shared read results into an indexed, bounded `manager_cache` table in `manager.sqlite`: at most 128 entries / 16 MiB, 2 MiB per entry, and 60-second expiry. Query one payload at a time without retaining completed results in memory. Cache failures preserve source results and never authorize writes or alter durable work.
- Keep refresh events received during a task read and coalesce them into one follow-up read. Show useful partial live activity when saved history warns, and expose older conversation-file pages in task details.
- Pin the sidebar account footer, separate identity/system selection from compact navigation, keep the system switcher visible, and remove the redundant Live badge. Reuse rich workspace messages in public shares with permission checks for conversation files.
- Improve account Auto Queue ordering and credential checks. Add **Allow auto reset** per account: after all eligible accounts exhaust weekly quota, opted-in accounts can reset even with global Auto Reset off. Auto Switch, ownership, fresh quota, valid credits, and uncertain-outcome checks still apply; selection prefers the largest reserve, then earliest expiry.
- Open donation links in the requesting browser and use USD 11 as the suggested amount.
- Allow manual OAuth callback submission while the automatic listener waits, retain duplicate-submit protection after listener failures, and keep interruption-paused capacity goals in recovery snapshots.
- Prefix browser push titles with the originating system name and preserve session subjects in mobile notifications. Refresh task/session views from state, live, reconnect and focus events instead of independent browser polling; load System Log on demand and avoid refocusing dialogs during background renders.

## 1.4.1

- Track fresh completion events when native goals resume themselves during editor loading, without sending a duplicate prompt or claiming control of the native turn.
- Prevent backdrop pointer-down dismissal and modal click-through, including stacked dialogs and touch input. Keep pointer drags from dismissing a dialog accidentally, contain keyboard shortcuts, and preserve focus when dialogs reopen.
- Exclude routine dashboard, transcript, workspace, console and relay-health polling from System Log, remove duplicate request auditing and successful backup/render/refresh-sweep noise, and record recovery snapshots only when their session selection changes. Preserve meaningful actions and failures, and honor logging changes from other windows without overwriting them.
- Move session catalogues to individual SQLite rows, remove confirmed deleted-session cache entries, and preserve newer scans and pending recovery. Query shared-cache metadata, token points, account recovery candidates, and log byte limits directly in SQLite instead of deserializing bulk snapshots. Bound live-recording memory and reduce retained transcript caches.
- Automatically prune expired Manager caches and diagnostics, cap noisy logs at 10,000 records or 32 MiB, and reclaim unused Manager database space in bounded background maintenance. Preserve accounts, credentials, settings, unknown recovery data, and native Codex conversations and goals; defer busy storage safely.
- Run large diagnostic purges outside the extension host after startup, so old logs cannot hold up Codex loading. Apply retention and byte budgets directly to console/export queries before loading selected records.
- Stop browser-initiated native-owner turns through the verified owning window using the accepted turn ID, coalesce duplicate Stop requests, and report unconfirmed or changed-turn outcomes without blind retries.
- Enable Automatic token history by default while preserving explicit Off choices. Keep default account switching thresholds at 5% for the 5-hour quota and 0% for weekly/monthly quota.
- Add a compact Tools tab with dedicated Codex management dialogs: search and select archived conversations, restore or delete selected archives, clear conversations or goals, and remove inactive shell snapshots older than seven days. Preview the selected system, confirm deletion, preserve running work and unselected children, and report progress, cancellation, and partial failures.
- Add read-only tools to find missing project folders, rank large conversation files, and check native Codex databases. Keep existing dashboard features in their original locations.
- Use App Server for all composers and session lifecycle operations. Remove the Workspace connection choice and migrate retired CLI selections automatically.
- Resume opened native conversations through their verified owner connection. Use native goal continuation without a user prompt, or exactly `Continue if not completed` for eligible interrupted non-goal sessions. Keep uncertain requests for verification instead of blindly resending.
- Wait for late native session owners before continuing, avoiding competing writers during tab startup. Preserve active goals and verify committed goal state after a native writer conflict before continuing.
- Rediscover native readiness after a cached not-loaded snapshot, accept the resumed owner's fresh revision sequence, and keep opening tabs pinned during status-cache pressure. Reject turn dispatch while a known owner is still loading.
- Allow cold native tabs up to 40 seconds to become ready within bounded 45-second open and 60-second recovery budgets. Manual native actions cancel optional startup restoration while retaining queued work. Reload the full VS Code window when Codex is installed so native webviews reconnect cleanly.
- Limit automatic recovery to verified running sessions and their saved unfinished work. Keep paused goals paused with either goal-only setting; exclude idle goal history. Add compact Pause and Resume goal controls beside the goal in browser chats, with confirmed status changes and visible failures.
- Return confirmed goal Pause/Resume results immediately without waiting for unrelated session discovery or replacing their success message with a refresh warning.
- Make startup recovery optional background work after the dashboard loads. Persist bounded recovery IDs, titles, recorded projects, and timestamps in SQLite; prune stale runtime caches without losing pending work or token statistics.
- Resolve each session's recorded project automatically for workspace actions across closed projects, worktrees, and remote systems. Normalize native Windows paths and preserve explicit project and terminal ownership checks.
- Rename the existing connection control to WS Cross System and add a working toggle. Remove Keep connections online; prepare the detached relay only when a fresh host proof confirms the configured tunnel reaches this system.
- Repair browser notification registration quietly after login or key changes, rotating only this browser's subscription when needed.
- Wait for opened Codex conversations to finish loading before recovery continues, with a short pause between automatic opens and retained recovery when readiness cannot be confirmed. Honor native restore flags even while transcripts remain in archive folders.
- Use current local conversation titles for completion and recovery notifications; keep session IDs out of notification titles when metadata is unavailable.
- Replace diagnostic log settings with System Log and a dated console: level summaries, expandable details, filters, follow-bottom scrolling, and Download and Clear actions inside the dialog. Turning logging off clears saved manager logs and prevents stale writers from restoring old entries.
- Keep browser downloads in the requesting browser and open running-session View actions in its browser workspace.
- Open external links on the requesting browser's device, report blocked pop-ups locally, and keep native continuation completion notifications connected to the session title lookup.
- Keep older project conversations in the browser session list beyond the previous global 200-session cutoff. Read older native entries from local metadata while limiting detailed transcript reads.
- Cache project/session metadata in Manager SQLite across reloads, refresh stale activity in the background, and invalidate old scans after session changes. Bound retained cache entries and expire unused history snapshots automatically.
- Retry transient storage startup failures before giving up. Keep a compact recovery screen and command access available when storage still cannot open, with reload, copied diagnostic details, and guidance for unsupported runtimes; preserve all existing database files.
- Redesign More with compact groups, aligned icons, a single-line Mask control, keyboard navigation, and a scrollable mobile layout. Remove Show All Sessions from More and keep the dashboard link in the sessions flyout.
- Verify Lock and Unlock storage changes before reporting success. Keep background discovery and project failures quiet while explicit actions retain visible failures and retry guidance.

## 1.3.5

- Open the account dashboard at the home URL and chats under `/workspace/<session-id>`, preserving existing bookmarks and remote-session links.
- Switch systems from the dashboard icon in both the browser and VS Code. Show the system count and hide the icon when only one system is available.
- Show compact running-session rows with their title, system, project, elapsed time, and recorded model; keep goal and thinking details in the tooltip. Count only confirmed running parent sessions and retain interrupted conversations after reload with View or Resume actions for the owning VS Code editor.
- Add Codex, Resume, and Show All Sessions to More, alongside the privacy control. Open all sessions in the browser workspace.
- Keep password configuration in Settings and highlight its icon and Password block until a shared password is set.
- Redesign the sidebar account center with quota meters, system selection, account search, direct account choices, and Dashboard and Settings shortcuts. Keep switching confirmation, offline states, keyboard navigation, and browser sign-out accessible.
- Keep mobile account controls compact with a horizontal quota strip and dense account rows. Fit the panel to the visible viewport as the keyboard opens and preserve drawer focus and navigation in portrait and landscape.
- Continue stopped conversations in their recorded project even when its VS Code folder is closed or native project metadata is unavailable. Preserve the chosen App Server or CLI transport and composer settings, and report missing folders without silently changing projects.
- Keep session discovery on the local index so opening Codex Manager does not start a competing App Server or replay large histories while Codex is loading.
- Open App Server backed conversations from their recorded project folder and fail clearly when that folder is unavailable.
- Keep startup and background session or token-history failures out of toasts. Preserve inline errors, retry controls, diagnostics, and feedback for explicit actions.
- Remove usage-chart message overlays and badges; keep diagnostics and retries in Graph settings.
- Hide accounts without data from daily token tooltips and abbreviate large token totals as K, M, or B, keeping exact values available on hover.
- Default Automatic token history to off, place it last in Automation, and persist a collection interval from one minute to one day for successful and failed checks while respecting provider retry delays.

## 1.3.4

- Keep recoverable daily usage check failures in logs instead of showing them as dashboard or push notices.

## 1.3.3

- Read verified absolute token counts from daily analytics, consolidate accounts into a VS Code + Other stacked chart, and exclude legacy percentage values from token totals.
- Reposition chart tooltips when their size changes and keep them within the viewport.
- Reuse the bounded local transcript index during session list and chat opens, while invalidating on Codex state changes.
- Stable repackaging of the audited dashboard, reload recovery, chart persistence, zero-token tooltip filtering, logging, and non-blocking operation fixes.
- Hide accounts with zero tokens in chart tooltips while preserving totals and missing-data indicators.
- Remember chart mode, time ranges, and period navigation on this device across reloads. Show each day's combined token total above its per-account usage, including missing and stale data.
- Keep dashboard startup responsive when local session discovery, desktop app detection, credential reads, or optional usage-history saving is slow. Return a retryable error instead of leaving the state endpoint pending indefinitely.
- Resolve restored conversation editors before closing all existing Codex session tabs, then reopen saved active and quota-paused goal sessions sequentially. Preserve unsaved tabs and durable recovery on cancellation, timeout, or failure.
- Capture tab and sidebar goal recovery directly before reload instead of scanning the entire running-session history within the short reload budget.
- Close Codex conversation tabs, extra Codex panels, and restored Codex Manager duplicates before managed reloads; seal eligible recovery before tab-close events can replace it.
- Keep the newest diagnostic records when downloads hit their count or byte limit, and avoid rebuilding account state while polling the log console.
- Keep notices short and plain, and send recoverable background failures to logs while automatic retries continue quietly.

## 1.3.2

- Preserve restored Codex custom documents during Auto Resume to avoid editor-load races, focus each recovered conversation, and restore the dashboard without stealing focus.
- Add a live diagnostic console with recent retained history, automatic retry, and log downloads.
- Nest connection controls inside Web Dashboard, remove the CLI path control, give desktop restart and parallel accounts equal width, and move reload beside Auto Resume.
- Capture running sidebar goals even without a conversation tab. Add shared log levels, redacted recent-log downloads, host-run correlation, and detailed capture/filter/restore decisions.
- Make all dashboard settings compact with short, plain descriptions and remove stretched cards with empty space. Keep warnings and action results readable.
- Look up goals for visible sessions directly so large goal histories cannot hide their status. Verify goal-only capture and restore with native goal storage, including quota-limited parents, paused goals, archived sessions, sub-agents, and failed storage.
- Keep pending shared-account confirmation and background retry failures out of desktop, dashboard, and push notifications. Preserve background retries, diagnostics, known ownership conflicts, and explicit sync failures.
- Coordinate account credentials, token renewal, provider request budgets, browser sessions, OAuth completion, file edits, and Git mutations across local windows through shared SQLite leases. Share compatible quota, credit, profile, subscription, and local-session reads; use one batch runner. Preserve newer credentials and metadata, reject stale reset-credit snapshots, and retain completed reads when their optional result cache cannot be saved.
- Reduce the automatic token-history gap to one hour, preserve provider retry delays, and collect missing account history when the token chart loads.
- Show VS Code token usage only, add a one-day range alongside seven and thirty days, and open a compact account-usage tooltip from the chart total and account colors.
- Switch accounts locally without waiting for the shared claim host, while ownership confirmation retries quietly in the background. Retain known ownership conflicts and local storage checks. Continue independent claim cleanup after a failed confirmation, and distinguish HTTP 401 authentication rejection from an unsupported endpoint.
- Keep unrelated dashboard and account-card controls available during pending operations; disable only the action already running. Document the complete operation inventory and its required dependencies in OPERATIONS.md.
- Retry optional WebSocket connections quietly, without live-channel warning banners or reconnect notices. Preserve explicit action failures and host-unavailable recovery.
- Keep compact chart menus within the viewport, show account quota usage and last check times, and add per-account and bulk token-history refresh with bounded concurrency and visible results. Enable automatic token history by default while preserving explicit choices, and move quota and token retention controls into Data & Sync.
- Close the VS Code dashboard tab before reload recovery storage can stall, preserve its reopen state where available, and restore it after cancelled or failed reloads.
- Return expired browser sessions to sign-in with a terminal result for pending actions and no automatic replay. Distinguish incompatible shared claim hosts from browser login failures during account switching.
- Push committed claim changes over authenticated peer connections, refresh claim views across local windows, and read the current registry when sending peer snapshots. Retain reconciliation for reconnects and missed events.
- Let manual operations interrupt optional background ownership and sync waits. Bound VS Code Settings Sync acknowledgement, share pending sync commands, and retain unsynchronized changes after cancellation or timeout.

## 1.3.1

- Store account metadata, quota and token history, recovery snapshots, session statistics, and cross-window coordination in indexed SQLite rows. Keep only visible graph ranges and required runtime data in memory, write changed rows incrementally, and share committed changes between hosts.
- Migrate legacy databases, JSON, logs, and recovery snapshots into `~/.codex/manager.sqlite` and `manager_logs.sqlite`. Verify committed copies before removing retired storage, preserve unknown recovery data, and retain sources when storage errors or older hosts prevent a safe move.
- Consolidate saved daily token usage across accounts. Add optional collection when the current account loads, limited to one attempt per account every 24 hours, with saved history retained after failed or incomplete checks.
- Redesign quota and token charts with matching heights, linear scales, grouped account bars, and keyboard and touch tooltips showing exact values, daily totals, and history freshness. Let the desktop chart fill the account column height and keep stacked charts compact. Keep saved data visible during loading or failure and remove continuous chart animations.
- Reduce account validation copies, stream legacy migration, and query recent session state without loading historical turns. Avoid rebuilding snapshots after read-only queries, pause workspace inspection and viewer heartbeats on the dashboard, and retain runtime caches and recovery records.
- Recover quota-interrupted parents and usage-limited goals after native running status stops. Transfer Auto Resume snapshots atomically into SQLite, preserve peer captures and recovery during storage or Codex home changes, and save eligible open tabs without scanning unrelated sessions.
- Wait for restored conversation tabs with bounded cancellation and timeout handling. Preserve unacknowledged captures during reload and retry incomplete recovery safely.
- Bound shared-conversation refresh storage, preserve revocation, serialize writes across hosts, and save session/project bindings in one transaction. Retain retryable failed batches and discard stale cache completions.
- Reject account claims before isolated-window startup completes. Place accounts claimed by another online PC after other accounts in dashboard sorts and the automatic queue.
- Keep account card plan, reset credit, device, and subscription expiry on one line, with long device names shortened. Remove the retired announcements feature and redundant eligibility and import wrappers.
- Fix activation with VS Code's frozen settings object, update runtime and packaging dependencies, run the packaged relay script directly, and use the Windows startup registry instead of generated launchers.

## 1.2.23

- Suppress the generic cross-PC sync notice when no sync transport is available.
- Suppress the routine local-history reconnect notice and keep session discovery retries at a shared 30-second minimum.
- Release cross-PC account claims after 30 minutes without a sync heartbeat when the owning PC is offline, while connected peers remain authoritative.
- Keep dashboard snapshots responsive while cached credentials refresh in the background, bound slow expired-token account switches, and move optional vault, relay, document, and push startup work off the critical path.
- Prevent session inspection timeouts caused by sequential native status checks and premature Windows lock-probe deadlines.
- Keep session history readable when running state cannot be verified, show the inspection error, and require a successful retry before sending or changing the session.
- Nest workspace controls under Web Dashboard with dependent visibility, pair the host and domain cards and the CLI path and desktop restart cards, and give parallel window accounts a full-width row.
- Group reset, session waiting, auto resume, and refresh-before-switch settings in a responsive two-column grid inside Automatic Account Switching.

## 1.2.22

- Share on-demand Codex session checks between Auto Resume, Wait for running sessions, indicators, and explicit session actions. Account switching now joins duplicate requests, recovers abandoned locks, and cancels optional startup recovery and renewal before manual actions.
- Close cross-PC peer sockets and settle unconfirmed work when the shared domain changes; ignore stale responses and resend encrypted state after relay reconnection.
- Use the configured Cloudflared HTTPS origin for cross-PC WebSockets, disable peer connections without a valid domain, and retain local dashboard WebSockets independently.
- Simplify Auto Sync settings, claim only the current account by default, and release stale saved-account claims. Keep WebSocket changes real time and batch VS Code Settings Sync writes with a configurable gap.
- Save eligible open Codex tabs without scanning unrelated running sessions. Keep automatic save failures in diagnostics and retry quietly without desktop or browser push notifications.
- Keep refresh-all work parallel with manual actions and retain bounded network request handling.
- Keep account card metadata on one line and prevent mobile search inputs from zooming on focus.
- Fix overview quota percentages on compact mobile panels and tighten narrow-screen spacing for controls, metrics, and account cards.

## 1.2.21

- Deliver dashboard switch and reload results before restarting, apply automatic reload in isolated windows, and allow reload retries for already-selected accounts.
- Keep automatic selection moving past unanswered reload prompts. Respect running-session safety when inspection fails, and report cancelled or failed reloads as pending account changes.
- Save and close the existing dashboard before session capture; reopen one panel after reload or failed recovery, and keep manually closed dashboards closed.
- Bound optional reload preparation to one 500 ms budget and persist account selection before reload. Refresh known expired credentials before applying them.
- Refresh expired quota countdowns even when periodic polling is disabled. Retry still-zero provider snapshots with backoff and reuse successful post-reset checks.
- Replay early browser snapshots when the UI becomes ready, preventing startup from getting stuck on Loading.
- Bound optional profile, initial quota, dashboard snapshot, desktop restart, session discovery, and Git status work so completed manual actions can report promptly.
- Refresh subscription details and evaluate quota automation without holding manual refresh completion. Keep reset verification and account ownership checks required.
- Report provider errors accurately in single and batch refreshes; preserve successful chat and Git actions when follow-up reads fail.
- Keep unrelated dashboard controls usable during sync, exports, and quota batches. Reject offline browser actions immediately and warn about unknown outcomes before retrying timed-out requests.
- Preserve concurrent account edits during profile refresh and keep Command Palette errors visible during overlapping dashboard requests.

## 1.2.20

- Prioritize manual Auto Select when it overlaps a background session wait, without duplicating account mutations.
- Let manual Reload interrupt optional preparation and notification waits already started by automatic reload.
- Keep manual and account-change reloads moving when session preservation fails or times out, with a warning about incomplete recovery. Preserve saved recovery and cancel late capture results.
- Run manual Auto Select without the automatic running-session wait, and allow dashboard Reload when no account is selected.
- Recover from Windows PowerShell initialization failures during writer inspection with a bounded hidden-window retry.
- Revalidate account identity, quota, ownership, and automation settings after session inspection so delayed checks cannot override newer choices.
- Re-evaluate automatic account switching immediately when its settings or thresholds change, so cached quota state takes effect without waiting for the next refresh interval.
- Ignore and remove the tracked `docs` folder from the extension repository.
- Update the MIT copyright attribution to imskriaz.

## 1.2.19

- Open Auto Resume sessions sequentially with per-window focus and settle time; a slow window no longer blocks or drops later sessions, and failed windows remain queued for retry.
- Allow workspace tools to use existing Codex project folders that are not open in VS Code, avoiding repeated dashboard errors while preserving path validation.
- Polish public read-only share pages with responsive conversation cards, snapshot metadata, and mobile-friendly typography; expand README coverage and refreshed desktop/mobile screenshots for remote use.
- Permit secure dashboard WebSockets explicitly and reconnect stale mobile connections after network changes, returning from suspension, or manual retry. Tighten mobile session title and metadata spacing.
- Keep remote PCs visible in the picker when their session catalog arrives before peer presence metadata.
- Polish browser notification cards, add provider-confirmed test notifications, standardize mobile text, and keep account search/filter/view controls on one row with one clear button.
- Hide the desktop overview account-details block on small screens while retaining usage, quotas, and actions.
- Compact small dashboard headers: remove the empty top spacer, use the logo as the left sidebar button, and omit the unrelated right floating workspace toggle.
- Add explicit, expiring, revocable read-only conversation snapshot links that work without dashboard sign-in.
- Add **Claim only the current account** with authenticated shared-host ownership checks, serialized switching, fenced releases, and PC labels. Preserve queued claims through conflicting sync updates.
- Restore only verified running parent conversations across projects, preserve distinct native tabs, and use native runtime state to distinguish idle conversations from retained writer handles.
- Discover concurrent running sessions from shared local evidence, including duplicate transcripts and sessions without writer locks or complete indexes, and keep browser and VS Code counts consistent.
- Add the always-visible **Wait for running sessions** setting under Auto Switch. Wait for confirmed active sessions, then switch after completion; continue with a warning when inspection fails or times out.
- Offer browser notification subscription on page load, mirror major VS Code switches and reloads to subscribed devices in parallel, support mobile notification actions, and automatically recover the installed PWA after offline use.
- Show native goal objectives, status, and elapsed time above the composer on desktop and mobile. Anchor running spinners on the right without hover movement and hide them while row actions are visible.
- Keep session order stable across refreshes, remove completion ticks and project plus buttons, group sidebar controls, list all available projects for new chats, and repair delete confirmation sizing and contrast.
- Refresh newly installed settings contributions through a full VS Code reload when required.
- Hide the redundant header overflow menu on desktop while retaining mobile actions.
- Confirm realtime vault delivery only after the receiving PC applies it, and reject stale or conflicting claim updates.
- Group changelog entries by release and normalize license formatting while preserving the MIT terms and attribution.

## 1.2.18

- Capture open Codex conversation tabs synchronously before managed reloads so the old tabs can be closed and resumed reliably.
- Drain bounded diagnostic queues through flush() without mutating the active write promise while it settles.
- Correct running-session detection and auto-resume selection for long turns, completed conversations with retained writer locks, and partial or duplicate transcript events.
- Serialize dashboard usage persistence across VS Code and browser surfaces, reject future-dated cache entries, and make history appends linear for large datasets.
- Keep provider deadlines active through response bodies, bound stalled browser actions and cache transactions, and preserve completed actions when dashboard refresh fails.
- Recover from storage and refresh failures, reject malformed credentials and preferences, and preserve window account isolation through initialization and disposal.
- Report relay launch and shutdown failures accurately, handle subprocess stream errors, and stop failed batches after active work settles.
- Avoid excessive diagnostic-redaction work for long values and serialize overlapping window account lifecycle operations.
- Bound transcript retention and diagnostic write queues, reduce live-stream serialization, and avoid redundant transcript polling after session-list updates.
- Ensure running-session spinners render visibly in compact and mobile lists.

## 1.2.17

- Keep the mobile dashboard header on one row with secondary actions under a compact overflow menu.
- Preserve two-line session list rows when hover actions appear.
- Ensure running-session spinners render visibly in compact and mobile lists.

## 1.2.16

- Fix live session reconciliation and writer-lock handling so running state, spinners, and composer locking stay accurate.
- Keep message actions compact and click-driven, remove the redundant active badge, and add Ctrl/Cmd+mouse-wheel zoom for VS Code webviews.

## 1.2.15

- Detect an actively held Codex writer lock on Windows, keep the running spinner authoritative, and reject sends while another writer owns the session.
- Keep session titles and project metadata on two stable lines when hover actions appear, center destructive delete confirmations in the workspace, and keep Codex question answers in a focused modal. Message actions now open from a compact click target instead of hover.
- Require active transcript evidence for leftover writer locks, restore the composer after completed live turns, retain renamed session titles, and dismiss approvals when their turn stops or the request expires.
- Route duplicate terminal names by stable IDs, reject closed selections, and make uncertain status after a host restart explicit. Invalidate cached browser assets when the installed build changes.
- Keep terminal Stop controls active until execution finishes, recover bounded terminal activity after browser reload or reconnection, and prevent duplicate or delayed output from restarting completed commands. Settle closed, interrupted, timed out, and broken terminal streams visibly.
- Extend real browser checks to mobile chat creation and disposable file, terminal, session, and Git actions.
- Make Compare branch fetch the actual Git diff against the upstream or local base, with bounded previews, empty states, and retry. Preserve the turn review view and use an icon for scrolling to the latest terminal output.
- Prevent stale session project paths from being reused by new chats; new sessions now choose only currently open workspace folders.
- Fit mobile session headers into two compact title/meta rows with status and a single actions menu. Remove the duplicate Sessions button and compact composer, goal, and live status rows while preserving their controls.
- Keep browser session links compact by resolving the project from the session record; legacy project query links are cleaned up when opened.
- Tighten mobile workspace spacing across the session rail, transcript, composer, tool panels, and tabs while preserving touch targets and horizontal scrolling.
- Add a direct empty-state new-chat action so compact browser layouts can start a session without opening the hidden sidebar first.
- Keep Environment and workspace tools single-surface on compact screens, move Agents into Environment, make file image previews open in a lightbox, clear deleted editors, and keep stale terminal/session state from showing a false running spinner.
- Redesign the Codex chat workspace with compact transcript grouping, inline tool details, scrollable code and diff surfaces, copy controls, image previews, completed-turn summaries, and compact session metadata.
- Remove routine browser success toasts while keeping actionable failures, reconnect status, and storage or send warnings visible in context.
- Keep live session state authoritative across delayed history/list responses so completed turns cannot reappear as running; align PC, quota, search, and filter counts with the rows they display.
- Improve reconnect, stale, duplicate, agent, goal, attachment, retry, and image handling across browser and VS Code views.

## 1.2.14

- Stream live Codex responses, tools, plans, diffs and usage into the shared browser/VS Code workspace. Add fenced active-turn steering, reconnect recovery, bounded peer delivery, and reload-safe drafts without automatically resending uncertain requests.
- Add **Resume goal sessions only**, enabled by default under Auto Switch and Auto Resume. Check active goals before capture and reopening; retain recovery when goal storage cannot be read.
- Keep account cards responsive with natural height and two main quota rows, move plan badges into card footers, and remove the redundant Current badge in cards. Keep table presentation unchanged.
- Save open parent conversations continuously and restore them after ordinary VS Code restarts. Preserve failed recovery until native tabs actually open.
- Refresh Auto Resume by closing previous Codex conversation tabs, then reopening only saved sessions. Preserve file editors and unsaved drafts, and bound retries, storage writes, restoration time, and duplicate requests.
- Make Auto Resume depend on Auto Switch, hide its control while Auto Switch is off, and retain the saved child preference.
- Restore previously open Codex Manager dashboard tabs after ordinary restarts using native VS Code webview persistence. Closed dashboards stay closed; restored and manually opened panels are deduplicated.
- Share account queue ordering across automation, the dashboard, and pickers. Prefer capable starred accounts, retain the current account while usable, balance equal-capacity selection, and verify stale or failed quota before switching.
- Count only usable, nonexpired reset credits when Auto Switch and Auto Reset are enabled. Persist reset attempts before consumption, prevent duplicate redemption after timeouts or restarts, and verify restored quota.
- Respect automation setting dependencies and ownership, recheck preferences before switching or reloading, recover bounded scheduler failures, and reject stale or conflicting peer quota.
- Remove the obsolete 5-hour Quota Control setting; 5-hour quota data is always included in automatic quota handling.
- Auto-resume supports running parent sessions after supported reloads, with an optional goal filter and continued sub-agent exclusion.
- Redesign the composer with a compact single-line draft that grows while typing and shrinks after clearing, plus a settings popover for model, reasoning, and access.
- Include eligible running parent sessions in the workspace, normalize Windows extended paths, and exclude sub-agents.
- Keep delayed archive, delete, rename, restore, and fork results scoped to their original chat; invalidate the correct device cache without disrupting another conversation.
- Show interrupted message/agent loading on connection loss instead of silently clearing its waiting state.
- Keep the session menu within narrow mobile viewports when toolbar actions wrap, with full-width touch targets and scrollable overflow.
- Honor the machine App Server transport despite legacy workspace overrides and acknowledge accepted new chats without extra list/catalog refreshes.
- Preserve chat/device identity in routes, requests, agent data, and message caches; ignore late responses after navigation and cache reads superseded by live messages.
- Recover from unavailable browser storage and aborted cache transactions without leaving background cache operations waiting.
- Keep composer drafts and attachments separate for each chat, device, and new-chat project. Late file reads and send completion update the originating draft.
- Avoid redundant agent-read success toasts covering the mobile composer; retain failure and cancellation feedback.
- Restore code-block copying with visible success/failure feedback, open Markdown links separately, and defer offscreen message images.
- Ignore malformed App Server protocol messages, preserve early turn completions, and report interrupted startup or rejected Stop requests accurately.
- Show the selected next-turn model, reasoning effort, and access mode while the composer is locked by another process.
- Keep Search full-width, balance sidebar action icons, and replace Active/Archive tabs with one toggle. Add a remembered compact chat-list view alongside collapsed Projects; search shows matching chats immediately. Move connection notices to the bottom-right.
- Open newly created chats as soon as Codex accepts them, stream the first response, allow Stop, and report interrupted transports immediately.
- Reopen eligible running parent sessions after Reload or automatic switching, scoped to the current workspace when project metadata is available. Skip sub-agents.
- Keep disabled accounts loaded across reloads and restarts. Authentication is unloaded only when the user explicitly chooses Unload.
- Keep session discovery available during slow app-server initialization using bounded local history reads, shared in-flight refreshes, and automatic retry. Launch JavaScript Codex shims correctly inside the VS Code extension host.
- Recover stalled browser handshakes, replay early connection state to the mounted UI, and catch up after offline/online and visibility changes.
- Refresh selected chat messages directly from local transcripts, including idle sessions that start running elsewhere, and resume polling after returning online or reopening the page.
- Separate sub-agents from the parent chat list and open their messages in Agent tabs in the right sidebar.
- Avoid repeated Markdown parsing and quadratic sidebar membership checks during message polling.
- Handle Windows workspace path casing correctly and inspect only open projects automatically when viewing historical chats.
- Improve sidebar readability with separate project names and paths, a wider default rail and duplicate-project protection. Hide empty projects, collapse populated projects by default, and show running counts without extra path rows.
- Polish responsive browser workspace and dashboard layouts, mobile sidebar focus and scrolling, touch controls, safe areas, and reduced motion.
- Consolidate right-panel tool and terminal creation into one plus menu and keep project expansion controls stable on hover.
- Keep message actions compact and floating, revealed on hover or keyboard/touch focus without adding message height.
- Add image and text/code attachments, message and code copying, quoting, edit-and-resend drafts, and retry prompts. Preserve drafts and attachments after failed sends.
- Treat shared-account windows as one unit when parallel accounts are off: switching schedules reloads across affected windows, with auth reconciliation recovering missed file events.
- Share quota refresh and encrypted sync leases in both window modes; reuse recent background maintenance instead of repeating network calls.
- Remove the global Background Token Refresh setting. Token refresh follows each account’s own control.
- Remove the Codex default surface setting. Workspace enablement and transport configure the embedded chat; explicit Open in Codex remains available.

## 1.2.12

- Show the existing reauthentication icon for saved accounts with Refresh Failed in both card and table layouts.
- Prevent Settings Sync request storms by merging downloaded vaults locally, ignoring equivalent peer snapshots, and batching background writes. Report sync suspension with restart guidance.

## 1.2.11

- Remove the duplicate standalone token-refresh failure line from saved account cards.
- Clear stale token-refresh failures after a valid access token is restored and retry transient dashboard refresh failures after a bounded cooldown.

## 1.2.10

- Fixed Auto Select so dashboard-capable accounts with stale quota snapshots are refreshed before reporting that no account is available.
- Improved the mobile browser workspace layout and moved remote sign-out into the account avatar menu.
- Simplified workspace session transports to App Server and CLI, removed the experimental WebSocket option, and made the selected transport authoritative.
- Updated App Server session operations to use supported thread and turn methods without silently falling back to CLI.

## 1.2.8

- Keep new Codex sessions and activity visible while session indexes catch up.
- Recover startup when another VS Code window owns account auth synchronization.
- Defer startup account reconciliation when another VS Code window owns the nested index save instead of leaving the extension status in an error state.
- Register contributed commands before fallible startup work so quota summary remains callable.
- Keep dashboard and extension-host restart commands available throughout activation, including while encrypted sync is still starting.
- Automatically refresh the extension host once after installation or update so command registrations become active without manual Developer commands.

## 1.2.7

- Keep the current account first in Saved Accounts regardless of quota state or the selected sort order.

## 1.2.5

- Allow manual cross-PC sync to use VS Code Settings Sync when it is active even if VS Code does not expose its signed-in account through the extension authentication API.
- Prevent duplicate Settings Sync requests from the Data settings panel while a sync is running, and show the pending state in the initiating dashboard.
- Keep Reload available in the account More menu at all times so the active account can always be reapplied to the current VS Code window.

## 1.2.4

- Route the overview Sync action through password configuration only when the shared password is missing; otherwise run encrypted cross-PC synchronization directly. Password setup and password changes remain available through their dedicated controls.

## 1.2.3

- Show a red account-card background only when the primary weekly or monthly quota is exhausted. An empty 5-hour quota alone no longer colors the entire card.

## 1.2.2

- Keep each resolved `CODEX_HOME` on its own active saved account while preserving the shared account vault, migrating the former global selection, and preventing one home from overwriting another home's selection.
- Use the configured automatic-switch quota thresholds consistently for both the Over quota filter/count and red account-card treatment.
- Keep quota-warning switch actions compact by showing only the destination email address.
- Present 5-hour, weekly, monthly, code-review, and named additional quotas with the correct window identity across dashboard and account-details surfaces.
- Remove account tags from dashboard controls, details, filtering, mutations, exports, and synchronization while continuing to accept older stored files that contain legacy tag fields.
- Try one automatic refresh of an expired access token while building account cards, so valid refresh credentials recover before the reauthorization control is shown in both the VS Code and browser dashboards.
- Prevent repeated dashboard renders from retrying the same failed refresh token indefinitely, while preserving the reauthorization state when recovery fails.

## 1.2.0

- Judge token refresh and account health by access-token expiry so an older ID token retained after refresh does not cause repeated refresh attempts or a false expiry warning.

## 1.1.9

- Treat 5-hour quota as zero for sorting when the main weekly quota is exhausted, and place accounts with a missing main quota last.
- Revalidate the selected account's quota thresholds immediately before automatic switching so a concurrent quota update cannot switch into an exhausted account.
- Keep accounts with available quota ahead of exhausted accounts while preserving the selected sorting order inside each group.
- Highlight accounts with an exhausted quota window using a light red background in card and table views.
- Serialize local `auth.json` reads, writes, migrations, and unloads so account switches and background token updates cannot interleave within an extension host.
- Validate auth-file structure and outgoing credentials, retry transient read failures, and recover a fully written private staging file when the canonical file is missing after an interrupted atomic replacement.
- Preserve an existing malformed `auth.json` for diagnosis instead of silently replacing or using it as another account.
- Start encrypted sync restoration and relay handoff concurrently so the dashboard waits only for the slower independent startup step.
- Bound provider request timeouts across queue and rate-limit waits, honor caller cancellation, and stop oversized or incomplete dashboard requests promptly.
- Generate cryptographically random relay admin tokens and rotate older tokens while preserving a safe shutdown path for an existing relay.
- Show clear cancellation and timeout results during onboarding and explicit session refreshes instead of leaving the initiating view waiting.
- Close the matching browser OAuth modal as soon as the authorized account is saved, while slower quota and sync follow-up continues with visible final feedback.

## 1.1.8

- Make `~/.codex-manager` the single cross-platform filesystem root for the live account index, validated backups, encrypted per-account vaults, logs, coordination state, announcements, running-turn journal, and always-online relay files, with one-time migration from the former Codex-home files.
- Prevent update-time index and active-auth corruption by removing truncating Windows copy fallbacks, fsyncing unique temporary snapshots, validating and atomically rotating index backups, recovering completed temporary writes, serializing index writers across windows, and avoiding shutdown-time index writes.
- Recover a damaged account index automatically from healthy encrypted per-account files, and allow OAuth, current-account, and JSON imports to rebuild the index instead of being blocked by the corruption fence.
- Start the OAuth callback listener as soon as the authorization link is created, automatically copy the link while keeping the copy button, and expire unattended listeners after ten minutes.
- Import account JSON directly on Submit without a separate validation step, and report full failures or partial successes clearly. Keep encrypted cross-PC sync and its local-only account-enable behavior intact.

## 1.1.7

- Replace passive VS Code info and warning pop-ups with one discreet status-bar notice that disappears after ten seconds and clears when the extension reloads. Keep errors and actionable prompts visible as native notifications.
- Show one dashboard notice at a time, replacing the previous notice and clearing it after ten seconds or on reload; close matching browser push notifications on replacement, timeout, and reload.
- Replace an unanswered VS Code choice when a newer Codex Manager choice arrives, and clear the VS Code notification center when Codex Manager initiates an extension-host or window reload.

## 1.1.6

- Preserve saved account metadata under `~/.codex-manager` and store every account in its own password-encrypted, email-named file so uninstalling and reinstalling the extension does not discard accounts and one damaged file cannot block recovery of the others.
- Allow explicit switching to foreign-claimed accounts through the shared-password Rescue flow. While Rescue is active, enabled accounts immediately resume automation and scheduled quota refresh despite foreign claims.
- Fall back to authenticated peer WebSockets when VS Code Settings Sync is signed out, including direct encrypted-vault delivery to connected peers.

## 1.1.5

- Keep cross-PC ownership claims active while gating encrypted account and token sharing behind a separate Full cross-PC account sync setting that defaults off; also coordinate background provider work through claims, keep one-minute current-account polling configurable, pace provider requests, honor rate-limit cooldowns, and redact diagnostics.

## 1.1.4

- Add an on/off Cross-PC sync toggle in Data Sync, enabled by default, while preserving saved off choices across restarts and keeping first-run setup available.
- Run real VS Code Settings Sync passes from both dashboard hosts and apply newly downloaded vaults while VS Code remains open, so accounts and refreshed credentials converge across PCs without a restart.
- Merge realtime peer vaults instead of selecting a whole vault by PC wall-clock time, preserving concurrent account and credential changes.
- Keep newly received accounts disabled until explicitly enabled on that PC, and prefer server-issued token freshness when device clocks disagree.
- Keep encrypted-sync password entry inside the dashboard, pass in-screen rescue passwords through the VS Code command boundary, and extend the dashboard wait window for complete download/upload passes.
- Keep the vault password and Rescue setting device-local: users enter the same password value separately on each PC, while each PC controls Rescue independently.

## 1.1.3

- Synchronize Privacy Mode across the browser dashboard, VS Code dashboard, and account details, with visible success or failure feedback.
- Show the selected account email in the reauthorization dialog title while preserving the standard add-account title for other entry points.
- Expand the manual OAuth callback field into a multiline editor with a full-width submit action.
- Fence reset credits rejected as ineligible by provider credit ID so they disappear from the dashboard and automatic reset queue without affecting future credits.
- Turn the current-account switch slot into an unload action with a reload icon, while keeping account loading available for other saved accounts.
- Order automatic-queue candidates by capability first so quota-exhausted, invalid, or foreign-claimed accounts stay last without disturbing the remaining priority order.
- Remove the Onboard entry from the More actions menu, show percentage values beside metric labels, and keep reset credits available through compact icon-and-count controls.
- Deliver quota issues through notifications instead of account-card warning badges, and keep the status bar focused on the running account with a Codex Manager fallback.
- Keep local account startup available when optional encrypted sync initialization fails.
- Hide dependent automation controls while their parent toggle is disabled.
- Streamline account add choices with vertical Authorization Link, JSON File, and Import Current alternatives.
- Keep the unloaded status bar useful, with guidance for reading and loading saved accounts.
- Make Add, Sync, Refresh, and More the fixed overview actions; add Set Password and Onboard to More and hide inapplicable bulk actions.
- Respect the auto-reload setting for manual account switches and keep background automation independent of open dashboard tabs.

## 1.1.1

- Preserve cross-PC claim and automatic-switch lock metadata when realtime peer quota snapshots arrive.
- Keep list-view account type and lock badges visible without changing grid-view badges.
- Keep dashboard password labels aligned with configuration state and route missing-password Sync actions through the dashboard modal.
- Use one shared password across PCs for encrypted vault and WebSocket claim signing; browser sync never opens a VS Code password prompt.

## 1.1.0

- Keep the experimental Workspace setting specific to each PC.
- Ask whether to unload the current Codex auth after disabling its account, and automatically unload it after restart when postponed.
- Place dashboard popouts, dialogs, and toast feedback on a consistent elevation scale so feedback remains visible.
- Show each unchanged low-quota VS Code warning only once until the quota recovers or its threshold changes.

## 1.0.9

- Render the `/dash` center dashboard above the workspace conversation layer while preserving both workspace side panels.
- Keep collapsed PC groups packed together at the top of the session rail.
- Keep the left rail visible on `/dash`, hide the right tools panel on dashboard and New Chat surfaces, and reopen tools for selected desktop chat sessions.
- Keep `/dash` session, presence, environment, and terminal data live through the same workspace-shell lifecycle as chat routes.
- Preserve array/object command payloads and show command names, tool arguments, results, working directories, and output in expanded activity details.

## 1.0.8

- Keep each grid-card account name and its badges on one header row, with the current-account badge before the account-type badge.
- Keep the browser workspace's left session rail and right tools panel visible on `/dash`, with the dashboard filling the center panel.

## 1.0.7

- Apply the freshest account changes and quota snapshots reported by authenticated WebSocket peers while preserving each PC's local account state.
- Refine saved-account cards with compact plan badges and a single-line footer for reset, computer, and subscription details.

## 1.0.6

- Pause active-session transcript polling while the dashboard is hidden, then refresh immediately when it becomes visible again.
- Prevent disposed quota-reset schedulers from recreating timers or performing stale background work.
- Improve account status filtering, quota badge presentation, and reset-credit styling.

## 1.0.5

- Add a Claimed account filter after Disabled and hide status filters whose count is zero.
- Skip accounts claimed by another PC during quota refresh and automatic queue work.
- Improve event-driven automatic queue efficiency.
- Preserve project context when opening linked Codex sessions.
- Keep public documentation free of private deployment details.

## 1.0.4

- Update the extension description to refer to Codex/ChatGPT account management.
- Safely validate Codex resume working directories before starting resumed sessions.
- Keep the extension manifest regression coverage synchronized with the release package metadata.
- Keep the session sidebar and chat workspace on the canonical root dashboard, while `/dash` opens the account overview.
- Strengthen the blurred backdrop for all dashboard confirmation and input modals.
- Use centered modal dialogs for password entry in the VS Code dashboard.
- Make the root Web Dashboard home show the session sidebar and chat workspace, with the account dashboard available at `/dash`.
- Serve the Web Dashboard home page at the root URL as the canonical entry point.
- Relay authenticated realtime encrypted-vault events across all connected peer PCs, not only the first receiving host.
- Mirror encrypted vault changes over the authenticated realtime peer WebSocket without consuming Settings Sync requests.
- Coalesce durable vault uploads for five seconds, merge incoming snapshots through the normal conflict-safe path, and retry when a competing vault update is detected.
- Keep manual Settings Sync as the receiving-PC fallback and report inconclusive empty-vault background attempts as failures for retry.

## 1.0.3

- Removed blocking Settings Sync and immediate quota/token refresh work from extension activation.
- Fixed a browser workspace feedback loop that generated thousands of repeated environment requests.
- Prevented overlapping peer heartbeat work, bounded HTTP heartbeats, and made relay shutdown deterministic.
- Added uninstall cleanup for the detached Windows Startup relay.
- Made account enable/disable, additions/imports, removals, credential replacements, reauthorization, and token-refresh settings durable encrypted-sync triggers.
- Coalesced background VS Code Settings Sync writes for five minutes, persisted pending work, and added bounded retry backoff without coupling realtime peer heartbeats to durable sync.
- Kept signed WebSocket presence authoritative while connected and increased offline detection to three missed heartbeats.
- Simplified account ownership labels and made realtime peer claims more dependable.
- Keep the workspace session rail on Active by default when returning to the session list.
- Ensure Active and Archive tabs remain mutually exclusive.
- Run CLI session monitoring only while a browser workspace viewer is present; account-only pages stay idle.
- Ignore hidden browser tabs when maintaining the workspace viewer lease.

## 1.0.2

- No separate changelog entry was recorded for this version.

## 1.0.1

Codex Manager now provides a cleaner, more dependable way to manage accounts and work with Codex sessions from VS Code or the browser dashboard.
### Highlights
- A compact, responsive dashboard with balanced account and quota panels.
- A simpler layered account setup flow for OAuth, callback completion, current-account import, and JSON files.
- Clear separation between active and archived Codex sessions.
- Live thinking and tool activity, with completed tool calls grouped into compact expandable summaries.
- Tighter conversation spacing for easier reading without reducing line height.
- Full-height Files and Reviews tabs with wrapped content, clear selection, and polished context menus.
- File actions for opening, copying paths, and confirmed deletion; review actions for opening reviews or source files.
- Real VS Code terminal integration, including running-terminal selection and profile-based terminal creation.
- Visible success, warning, cancellation, and error feedback for user-started actions.
### Reliability
- Improved browser-dashboard reconnect behavior and Cloudflare-hosted login handling.
- Safer workspace file access and more dependable PowerShell command execution on Windows.
- Packaging excludes local browser-test artifacts.

## 1.0.0

- Initial release.
