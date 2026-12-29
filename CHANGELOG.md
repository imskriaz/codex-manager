# Changelog
## 5.0.2
- Fix Windows startup registration so the Task Scheduler action launches the generated relay script.
- Add separate Start with Windows sign-in and Start at boot settings, plus a Manager host restart action for stale Codex owners and unconfirmed Stop requests.
- Let dashboard toasts wrap and show their full message on desktop and mobile.

## 4.1.2
- Shorten dashboard and push notifications, dialogs and settings. Remove the duplicate email popup, and show one-line connection notices after three seconds. Fix Always Active handoff and stale PID cleanup.
## 4.1.1
- Use one dismissible top toast across the app, including connection and chat errors with retry controls. Let standalone conversations switch access modes for the next turn. Show live Codex MCP progress in collapsed activity, fix runtime update checks, and link to the [official Codex changelog](https://learn.chatgpt.com/docs/changelog) in runtime settings. Publish peer account updates without waiting for token refreshes, and block fallback startup after an unconfirmed app-server shutdown.
- Resume verified conversations after restart and keep sessions with incomplete metadata. Render project images inline in chats and Markdown previews, including Windows paths. Continue restarting when the old host releases its port before responding.
## 4.1.0
- Automatically import existing Codex, Claude Code, and Antigravity sign-ins available on this PC and show the current account in Accounts.
- Show each native Codex message once when it appears in both the live stream and saved history. Keep separate messages with identical text.
- Use the one account card for ChatGPT, Claude and Antigravity, including Unload, account info and quota sorting. Show an enabled provider with no account as a card instead of a banner. Wait for you to create a sign-in link, let you name the Claude account to add, and say when the browser returned another or an already saved one.
- Clear a completed goal as soon as its turn ends instead of a minute later. Close the More menu on an immediate Escape.
- Return a finished session's answer from `manager_session` read and wait when its saved and live copies differ. Keep the unconfirmed-outcome warning when a runtime check times out.
- Save several Claude and Antigravity accounts and manage them like ChatGPT accounts: sign in from Add account, switch, star, tag, disable, refresh, remove and use bulk actions. Switching replaces the login the provider's CLI uses and restores the previous one if the new login is not accepted.
- Switch a new Claude or Antigravity turn to another saved account when the active one is disabled or out of quota and Auto Switch is on. Quota recovery tries the provider's other accounts before the next provider. Hide a provider's models while all its accounts are disabled or it is signed out. Show a sign-in prompt for an enabled provider with no account.
- Choose your own master username in Settings. Remove the duplicate menu from the accounts toolbar.
- Create project files through the file action and MCP. Read runtime and sign-in status over local MCP.
- Register Manager MCP for Claude Code, Codex and Antigravity with `npm run mcp:setup`, Set Up MCP, or automatic setup. Refresh entries Manager created, including Antigravity entries left on an older build, and keep entries you manage or disabled.
- Add `manager_session` to list, read, wait for, message, steer, stop and manage sessions, and `delegate_to_claude`. Return pending approvals and questions with a session so an MCP client can answer them.
- Describe every permitted action, its payload and each setting key in `manager_schema`. Reject payload fields an action would ignore before sending anything.
- Choose the sandbox when delegating. Keep a read-only or workspace-write session restricted on standalone hosts through later turns and approval changes.
- Let MCP wait for a busy host to connect, and say when nothing was started instead of reporting an unknown outcome.
- Scan Windows writer locks directly, retry a timed-out Claude model check after a minute, and derive vault keys one at a time with a short retry when memory is low.
- Accept this PC's own heartbeat through its public address. Remove browser notifications registered with replaced keys.
- Hold a goal whose earlier start was not confirmed for your review instead of retrying it. Log unavailable daily usage as a warning.
## 4.0.2
- Wait for the local host before loading settings. Hide email and dependent settings until Web Dashboard is enabled. Update Settings tabs and search when modules are turned off.
## 4.0.1
- Add speech to the composer as you dictate and keep the session active through pauses until Stop is pressed. Use Android's built-in microphone capture and show a waveform that responds to speech where live mic levels are unavailable.
- Keep account menu actions beside the filters, simplify mobile toolbar controls, and align Claude and Antigravity account cards with saved Codex cards.
- Refresh each account card after a confirmed quota reset. Skip a 5-hour check when there's no longer quota window or a later weekly or monthly reset still blocks access.
- Shorten the floating connection notice, make it smaller on phones, and raise it above the bottom edge.
## 4.0.0
- Move feedback, comments, viewport controls, and zoom into one Browser menu. Split dashboard JavaScript into smaller chunks and warn when browser storage cannot save a draft.
- Resume quota-interrupted Codex conversations after quota verification. Show a dotted waveform that responds to microphone levels during dictation.
- Add Claude and Antigravity account cards, native quota tracking, provider recovery, compact floating connection status, direct voice-to-composer dictation, and Hydrogen/Helium delegation through Manager MCP.
## 3.2.4
- Show browser connection recovery in the bottom-right notification slot. Add a Check boot setup button and Windows Administrator instructions for pre-login startup.
- Keep agents under a single Agents right-panel tab and open each clicked agent as a sub-tab inside it.
## 3.2.3
- Retry Windows writer inspections, verify question notification retries, and retain account-claim warnings when System Log is disabled. Deduplicate messages, serialize browser cache writes, and shorten recovery notices.
- Extend runtime setup and update deadlines, retry slow npm downloads, and fall back to npm metadata when a scoped registry lookup returns 404.
## 3.2.2
- Log Auto Resume decisions by session reference, preserve verified owners, and give native turns time to record completion. Share concurrent Windows writer checks and reduce repeated warnings.
- Keep verified Daily Usage and attachment data during unavailable reads. Report HTTP status and last verified state for peer and account claim failures.
## 3.2.1
- Record Auto Switch and Auto Resume triggers, runtime choices, delay decisions, and session start and stop outcomes at Debug level.
- Keep standalone quota recovery waiting through a configured switch delay without using up its recovery attempts. Let a restart wait out connection resets while the previous host releases its port.
- Make the desktop Accounts dashboard more compact and keep the header status badge inside the viewport.
- Canonicalize workspace and session paths on Windows short names and macOS symlinks, and stabilize cross-platform CI tests.
## 3.2.0
- Add first-run feature guidance and local username and password setup. Give hook discovery more time at startup, recheck quiet turns and Windows writer locks, and keep quota recovery with the original runtime.
## 3.1.2
- Show retry attempts, capacity countdowns, and last activity. Refresh active conversations every three seconds, clear stale running indicators, and improve older-message loading on mobile. Keep loaded pages across refreshes and load viewed images on demand without a preview size cap.
## 3.1.1
- Enable the local web dashboard automatically on direct standalone launches when no VS Code handoff disabled it. Add a 0 to 60 minute delay before an automatic account switch, plus account sorting and dates based on last use.
- Check only the selected Windows conversation during manual sends and avoid duplicate background account renewals during outages.
- Steer queued messages across local Manager windows and find active conversations on later pages in connected desktop and VS Code sessions.
- Retry unsent guidance when the owner reconnects and hold unconfirmed deliveries for review.
## 3.1.0
- Use a consistent compatibility client identity in Codex App Server and direct OpenAI-facing requests.
- Prefer verified standalone recovery accounts, keep live reconnects separate from terminal switch counts, and respect the running-session switch guard.
- Save account and quota changes before optional profile lookups, and keep a running standalone host in place when its rollback build cannot be verified.
- Return proxy rate limits and provider retry delays without rotating accounts on ambiguous HTTP 429 responses.
- Recover model-change notices from native turn context records, including saved and incrementally loaded history.
- Copy canonical browser conversation links from VS Code and provide an Open in browser action, preserving connected-system routing.
- Wait at least five seconds between Manager continuations after confirmed terminal stream rate limits; honor longer provider waits and hold uncertain outcomes.
- Prepare a backup account at the quota warning threshold and resume verified standalone conversations after a confirmed quota rejection.
- Let slow optional account profiles finish in the background without false timeout warnings or delaying local changes.
- Apply the session’s Auto approve setting to untrusted or changed Codex hooks before private turns, with source and hash verification.
- Manage capacity and overload history in Settings under History & backups, with independent retention and confirmed clearing.
- Preflight standalone updates, restore a verified compatible prior build after startup failure, and preserve confirmed desktop turns.
- Keep recent history, saved task boards, account confirmations, and queue admission responsive during background work.
- Consolidate setup and feature documentation for standalone, VS Code, browser/mobile, API, and MCP use; exclude internal notes from distribution.
## 3.0.9
- Restore model-switch notices and improve session/agent activity, artifacts, and queued-follow-up feedback. Add connected ChatGPT desktop steering on Windows and preserve native runtime ownership during Auto Resume.
- Separate capacity tags from switching, expose account issue history, and preserve history when counters are cleared.
- Confirm desktop continuations from recorded progress, prevent duplicate dispatch, and retain manual runtime choices.
## 3.0.8
- Rebuild account sign-in/reconnect for ChatGPT OAuth, API keys, JSON import, and current-login import. Repair Windows owner launchers and recover interrupted desktop work through verified native or standalone routes.
- Continue eligible idle goals, retain queue/recovery guards, and avoid VS Code reloads in standalone mode.
## 3.0.7
- Keep runtime module controls on one row. Show numbered capacity tags with a one-hour failure window, preserve capacity ordering and switch guards, and limit the switch threshold slider to 1–10.
- Use compact icon controls for file downloads, editing, and saving.
- Simplify session headers by removing the app-install shortcut and hiding the workspace-tools toggle in VS Code. Rename right-panel tabs to Info and Accounts and remove the duplicate Information heading. Wait for delayed VS Code Workspace sidebar initialization and allow retrying without a window reload.
## 3.0.6
- Add a Codex-free Workspace sidebar, independently update and verify Codex and Claude runtimes, merge system and session details into Information, and prefer live model catalogs over unverified fallbacks. Preserve runtime selections changed during updates, verify versions before saving readiness atomically, and refresh status after disconnects or uncertain updates. Keep Queue text-only. Present Information as compact icon rows in responsive columns, with System, Session, and Repository groups expanded by default. Browser storage remembers each group's open or closed state, and icons retain accessible field names.
## 3.0.5
- Remember Env section expansion across projects, sessions, and reloads. Simplify Queue, keep agent activity visible, retain Stop, and move conversation reload into the session menu. Support the Windows ChatGPT desktop app and prefer verified native session owners, with app-server and CLI fallbacks. Improve Windows startup, standalone switching, queue feedback, and background notification recovery. Align capacity retries with settings, protect manual tags, clear automatic tags on recovery or expiry, and skip capacity-tagged replacement accounts. Restore mobile pull-to-refresh and add immediate download feedback, clickable file links, and clear remote-host errors.
## 3.0.4-3.0.1
- Add native model-capacity recovery, usage-credit reset feedback, and confirmed session-file downloads. Improve Claude gateway configuration, Codex recovery, proxy setup, encrypted peer sync, queues, workspace terminals, and dashboard reconnect behavior. Preserve proxy usage and API-key metrics, improve maintenance cleanup, compact settings and metrics, add Claude model mappings, and harden account and session storage. Improve account switching, queues, session recovery, quota handling, workspace tools, browser controls, and action feedback.
## 3.0.0
- Introduce the unified browser workspace, live Codex sessions, project boards, files, terminals, Git tools, account management, quota controls, encrypted sync, API access, MCP tools, and standalone hosting.
## 2.0.7-2.0.0
- Expand workspace collaboration, session controls, account ownership, recovery, synchronization, browser automation, API proxy features, and settings administration.
## 1.7.9-1.1.0
- Add richer session history, task and project workflows, account filters, quota automation, peer coordination, browser tools, and recovery safeguards. Improve dashboard layout, account cards, quota history, session rendering, settings, sync reliability, and mobile presentation. Add account import, OAuth recovery, subscription and usage details, project context, file actions, responsive layouts, and safer background refresh. Add encrypted cross-PC sync, workspace sessions, task boards, browser workspace improvements, and clearer account and quota workflows. Harden account storage, token refresh, quota checks, session persistence, dashboard navigation, and import/export flows. Add account switching, session browsing, quota summaries, browser dashboard access, setup recovery, and initial synchronization features.
## 1.0.9-1.0.0
- Launch Codex account management and the browser dashboard, then improve account cards, peer updates, terminal and file workflows, and startup reliability.
