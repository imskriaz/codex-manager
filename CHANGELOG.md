# Changelog
## 3.0.10
- Prepare a backup account at the quota warning threshold and resume verified standalone conversations after a confirmed quota rejection.
- Manage capacity and overload history in Settings under History & backups, with independent retention and confirmed clearing.
- Load recent conversation history and saved task boards sooner, and show confirmed account selections without waiting for a dashboard refresh.
- Preflight standalone updates before handoff and restore a verified prior build when startup fails and storage is compatible.

## 3.0.9
- Restore model-switch notices in saved and live session history, keeping them visible after turn completion.
- Open ChatGPT desktop with a local owner connection on Windows so the browser dashboard can steer its running Codex turns.
- Control capacity tags and capacity switching independently. View current-account issues by minute, hour, day, or automatic grouping.
- Recover previously delivered desktop continuations without repeating prompts. Give the original runtime five seconds before standalone fallback.
- Auto Resume saves the original runtime and confirms desktop continuations from history. Manual runtime choices cancel background verification, and notification checks stop retrying missing transcripts until the file changes.
- Add Enable Caps, Disable Caps and Clear Caps to More. Hide Clear Caps while disabled and preserve issue history when clearing tags and counters. Show automatic C1 and C2 tags during retries and let users set when they clear.
- Move Artifact Manager under Tools with session-free uploads and links that stay active until revoked. Show Session queue when idle and Follow-up during a turn. Remove Reload conversation.
- Show the current account’s email and daily Capacity and Overload in the compact Issues chart. Show recent errors in account card tooltips and Account Info.
- Make account switch recovery follow the running desktop app and active Codex extension. Remove restart and reload toggles, preserve model changes in session history, use Agents panel names in session activity, and redesign the Session artifacts dialog.
- Preserve desktop chat ownership during Auto Resume and show the writer lock even when the chat is idle. Show when a continuation was queued and report progress from the owner's journal when available.
- Use readable agent names in activity and group the Agents panel by current status.
## 3.0.8
- Rebuild Add account and Reconnect account with compact stages for ChatGPT sign-in, API key verification, JSON import, and importing the current sign-in.
- Fix Windows native owner launcher stream forwarding and rebuild managed launchers when their source changes (#1).
- Recover interrupted desktop conversations through the desktop queue when native ownership cannot be reached, with duplicate-dispatch protection and visible fallback warnings.
- Continue idle private goals when goal restoration alone does not start work, and route capacity retries through the correct runtime.
- Retry quota account selection when a rejected turn has not yet released its writer, while preserving switch guards and bounded recovery.
- Avoid VS Code reloads in standalone and Manager-only sidebar modes.
- Use consistent compact activity spacing and show agent names in activity rows.

## 3.0.7
- Keep runtime module controls on one row. Show numbered capacity tags with a one-hour failure window, preserve capacity ordering and switch guards, and limit the switch threshold slider to 1–10.
- Use compact icon controls for file downloads, editing, and saving.
- Simplify session headers by removing the app-install shortcut and hiding the workspace-tools toggle in VS Code.
- Rename right-panel tabs to Info and Accounts and remove the duplicate Information heading.
- Wait for delayed VS Code Workspace sidebar initialization and allow retrying without a window reload.

## 3.0.6

- Add a Codex-free Workspace sidebar, independently update and verify Codex and Claude runtimes, merge system and session details into Information, and prefer live model catalogs over unverified fallbacks.
- Preserve runtime selections changed during updates, verify versions before saving readiness atomically, and refresh status after disconnects or uncertain updates. Keep Queue text-only.
- Present Information as compact icon rows in responsive columns, with System, Session, and Repository groups expanded by default. Browser storage remembers each group's open or closed state, and icons retain accessible field names.

## 3.0.5

- Remember Env section expansion across projects, sessions, and reloads, and simplify the Queue button.

- Support the Windows ChatGPT desktop app and prefer verified native session owners, with app-server and CLI fallbacks.
- Align capacity retries with settings, protect manual tags, clear automatic tags on recovery or expiry, and skip capacity-tagged replacement accounts.
- Restore mobile pull-to-refresh and add immediate download feedback, clickable file links, and clear remote-host errors.
- Keep agent activity visible, retain Stop, and move conversation reload into the session menu.
- Improve Windows startup, standalone switching, queue feedback, and background notification recovery.

## 3.0.4

- Add native model-capacity recovery, usage-credit reset feedback, and confirmed session-file downloads.

## 3.0.3

- Improve Claude gateway configuration, Codex recovery, proxy setup, encrypted peer sync, queues, workspace terminals, and dashboard reconnect behavior.

## 3.0.2

- Preserve proxy usage and API-key metrics, improve maintenance cleanup, compact settings and metrics, add Claude model mappings, and harden account and session storage.

## 3.0.1

- Improve account switching, queues, session recovery, quota handling, workspace tools, browser controls, and action feedback.

## 3.0.0

- Introduce the unified browser workspace, live Codex sessions, project boards, files, terminals, Git tools, account management, quota controls, encrypted sync, API access, MCP tools, and standalone hosting.

## 2.0.7-2.0.0

- Expand workspace collaboration, session controls, account ownership, recovery, synchronization, browser automation, API proxy features, and settings administration.
- Improve security boundaries, storage migrations, notifications, and responsive dashboard behavior.

## 1.7.9-1.7.0

- Add richer session history, task and project workflows, account filters, quota automation, peer coordination, browser tools, and recovery safeguards.

## 1.6.10-1.6.0

- Improve dashboard layout, account cards, quota history, session rendering, settings, sync reliability, and mobile presentation.

## 1.5.9-1.5.1

- Add account import, OAuth recovery, subscription and usage details, project context, file actions, responsive layouts, and safer background refresh.

## 1.4.3-1.4.1

- Add encrypted cross-PC sync, workspace sessions, task boards, browser workspace improvements, and clearer account and quota workflows.

## 1.3.5-1.2.0

- Harden account storage, token refresh, quota checks, session persistence, dashboard navigation, and import/export flows.

## 1.1.9-1.1.0

- Add account switching, session browsing, quota summaries, browser dashboard access, setup recovery, and initial synchronization features.

## 1.0.9-1.0.0

- Launch Codex account management and the browser dashboard, then improve account cards, peer updates, terminal and file workflows, and startup reliability.
