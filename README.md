# Codex Manager

**Manage Codex on all your connected PCs from one browser.**

Follow live sessions, control remote work, edit project files, review Git changes, and use terminals from desktop or mobile. Codex Manager brings accounts, quota, project boards, and **Auto Resume** into one local-first VS Code extension and secure browser dashboard.

Auto Resume restores eligible unfinished parent sessions after a VS Code restart when Auto Switch is enabled. Completed conversations stay completed, and explicitly paused goals stay paused.

It is an independent, community project. It is not an official OpenAI product.

Open **+ → Browser** or **+ → Terminal** in the workspace panel for browser feedback and native terminals. Manager configures its local MCP connection when the host starts.

## Releases

Download the VSIX from the [latest GitHub release](https://github.com/imskriaz/codex-manager/releases/latest). See the [changelog](CHANGELOG.md) for release history.

## What it provides

| Area | What you can do |
| --- | --- |
| Accounts and quota | Add OAuth accounts, import `auth.json`, restore backups, compare 5-hour/weekly/review usage, and see reset times and history. |
| Switching and automation | Switch manually or by quota thresholds, wait for every running session before switching, resume eligible conversations, and keep automatic switching safe when inspection is unavailable. |
| Sessions and goals | See all running parent sessions across projects and PCs, keep list order stable, inspect transcripts, view native goals above the composer, start/stop/fork turns, and continue from another VS Code window. |
| Remote dashboard | Open the password-protected dashboard from any desktop or mobile browser through HTTPS and Cloudflare Tunnel. Live WebSocket updates, PC labels, session counts, account claims, and remote actions stay in one interface. |
| Sync and claims | Authenticate peer connections, sync encrypted account state, reserve accounts current in live windows on a PC, and show which PC owns a claim. Other saved accounts remain free in current-account-only mode. VS Code Settings Sync remains the durable fallback. |
| Notifications and PWA | Receive major switches, reloads, failures, and completed sessions with the source system name; send a delivery test; install the dashboard as a PWA; and recover to an offline shell while the host is unavailable. |
| Sharing and workspace | Create expiring read-only conversation links with the workspace transcript and full tool activity, browse project files, review Git changes, run project terminals, and keep actions visibly successful, cancelled, or failed. |
| Project task management | Plan ideas and tasks, use Board, List, Gantt, and Calendar views, group session subtasks under top-level custom tasks, create prompted session subtasks, inspect recorded running time, follow live activity, review conversation files and recorded changes, and share a project with feature permissions and optional embedding. |
| Dashboard API | Create multiple named API tokens, restrict projects and operations, revoke access, explore actions, and test requests. API access is off by default. |
| Offline browser | Reload a saved dashboard, read cached task/session views, keep task drafts and comments, and resolve reconnect conflicts without replaying live-only actions. |
| Privacy and diagnostics | Keep credentials local, redact persistent logs, enforce bounded requests, and expose no account controls through a share link. |

Use the dashboard settings for feature descriptions and configuration defaults. Manual switches use valid saved credentials immediately; expired credentials require successful renewal, with the same request retained for up to 30 seconds. Short auth commits serialize safely for up to two seconds. Optional token rotation and shared confirmation stay in the background.

The API Test tab checks the supplied token before enabling requests, lists only its permitted operations, and fills its allowed host project. Responses are formatted JSON. Host account actions such as `refreshAll` require an all-project token granting that exact operation. A `403` means permission or project scope was denied; `503` means scope ownership or a folder is temporarily unavailable and no action started. Requests are sent once; verify current state before retrying a timed-out write.

## Support development

To donate, open [Xoom for Bangladesh (BDT)](https://www.xoom.com/en-us/usd/send-money/transfer?countryCode=BD&destinationCurrencyCode=BDT), sign in with your PayPal account, enter your donation amount (USD 11 suggested), choose **Mobile Wallet → bKash**, and send to **Codex Manager** at `01628301525`. Review Xoom’s fee and exchange rate before confirming.

## See it in action

Eight views in two rows. Click an image for the full-size screenshot. All identities and account data shown here are fictional.

<table>
<tr>
<td align="center" width="25%"><a href="media/docs-dashboard.png"><img src="media/docs-dashboard.png" width="200" height="125" alt="Desktop dashboard with account quota and connected systems"></a><br><strong>Accounts and quota</strong></td>
<td align="center" width="25%"><a href="media/docs-remote.png"><img src="media/docs-remote.png" width="200" height="125" alt="Browser workspace viewing a session on another connected PC"></a><br><strong>Remote PC workspace</strong></td>
<td align="center" width="25%"><a href="media/docs-board.png"><img src="media/docs-board.png" width="200" height="125" alt="Project board with planned, running, and completed work"></a><br><strong>Project boards</strong></td>
<td align="center" width="25%"><a href="media/docs-workspace.png"><img src="media/docs-workspace.png" width="200" height="125" alt="Chat file link opened in the workspace Files sidebar"></a><br><strong>Files, Git and tools</strong></td>
</tr>
<tr>
<td align="center"><a href="media/docs-settings.png"><img src="media/docs-settings.png" width="200" height="125" alt="Automation settings including Auto Resume and account switching"></a><br><strong>Auto Resume</strong></td>
<td align="center"><a href="media/docs-api.png"><img src="media/docs-api.png" width="200" height="125" alt="Named API tokens and scoped project access controls"></a><br><strong>Scoped API access</strong></td>
<td align="center"><a href="media/docs-mobile.png"><img src="media/docs-mobile.png" width="58" height="125" alt="Mobile account and quota dashboard"></a><br><strong>Mobile dashboard</strong></td>
<td align="center"><a href="media/docs-session-mobile.png"><img src="media/docs-session-mobile.png" width="58" height="125" alt="Mobile session conversation and workspace controls"></a><br><strong>Mobile workspace</strong></td>
</tr>
</table>

### Connect your PCs

1. Install Codex Manager on each PC. Keep VS Code open, or enable **Always Active** with Node.js installed to keep the standalone host running after VS Code closes.
2. Enable **Web Dashboard** and **WS Cross System**, configure the same shared dashboard password, and use the same HTTPS dashboard domain on your PCs.
3. Open the dashboard in your browser and choose a PC in the sidebar. Its sessions, projects, and enabled accounts load in that system's context.
4. Use the workspace tabs for **Env, Files, Git, Reviews, Agents, and Terminal**. Chat file links open in the Files panel, keeping the conversation visible.

Choose **Add Project…** from the Workspace or Tasks project dropdown, then select an existing folder on the selected system. Its folder name becomes the project name, and existing files are preserved. Workspace tab actions use compact icon buttons with tooltips and accessible labels.

In **User Workspace**, Add Project shows **Project name**, followed by **Local folder (optional)**. Choose a folder on your computer to connect it through Chrome or Edge over HTTPS or localhost, or leave it empty for a hosted project. This selects a folder rather than uploading files. Keep that browser open: project reads and saves go through its granted folder permission, and requested file contents are sent to the workspace service for the assistant. **Settings → Workspace → Workspace file limit** controls connected-folder files, saved workspace files, and Office documents from 1 to 1024 MB; it defaults to 100 MB. Large reads transfer in chunks. Chat uploads allow up to 32 files totaling 100 MB per message. Office documents have separate limits on expanded archive data and returned content; large workbooks can be read by worksheet and row/column range. Visual previews retain their 10 MB limit. Remembered permissions reconnect after reload when the browser allows it; use the project's **Reconnect folder** button if permission expires. Message settings provides **Read only**, **Write** (the initial permission), and **Full**. Full also allows moving, renaming and permanent deletion within the selected folder; the selected root remains protected. Disconnected or unconfirmed actions fail visibly and are not replayed. Local file versions, Trash recovery, external rendering and code execution remain unavailable.

Selecting an exhausted or unverified account manually applies a **15-minute Auto Switch lock**. Use **More → Unlock** to resume sooner; expiry and unlocking recheck selection within five seconds, even with periodic quota refresh disabled. Selecting an account with available quota removes the lock. Auto Switch must remain enabled, and all quota, enablement, session-wait, and ownership checks still apply.

Click an account's **Locked** badge to open its **Unlock Auto Switch** action. Browser/PWA push also receives important events from connected PCs through the authenticated relay, retaining each event's system name. Recent notices replay once after reconnect within a five-minute window; the dashboard host must be running to deliver push to its registered browsers.

Enable **Auto Switch → Auto resume sessions** to recover eligible work after a restart. Live actions require the selected PC to be connected; offline views keep saved data visible, and write actions retain authorization and ownership checks.

## Requirements

- VS Code 1.106 or newer for the extension, or Node.js 22.13 or newer for standalone.
- Node.js 22.13 or newer for **Always Active** background hosting and source builds.
- A writable `CODEX_HOME` and saved signed-in accounts. Workspace sessions use the official Codex app-server/CLI; the AI proxy uses saved accounts directly.
- Claude sessions are optional and use Claude Code installed on the host PC. Manager does not bundle Claude Code. Without it, Claude models are unavailable; install and sign in separately to enable them. Set `CLAUDE_CLI_PATH` for a custom executable location. Native Claude discovery excludes custom endpoints and cloud providers configured in Claude Code; add those separately through **Add API key**.
- A signed-in VS Code Settings Sync account for optional cross-PC claim checks.
- `cloudflared` only when publishing the browser dashboard outside the local machine.

## Install

### Marketplace

Install **Codex Manager** from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=imskriaz.codex-manager).

### VSIX

Download a release VSIX, then run **Extensions: Install from VSIX...** in VS Code. From a terminal:

```bash
code --install-extension path/to/codex-manager.vsix
```

### Build from source

```bash
git clone https://github.com/imskriaz/codex-manager.git
cd codex-manager
npm ci
npm run compile
```

### Standalone PC (without VS Code)

Install a built Node.js package without VS Code or a VSIX:

```sh
npm install -g ./codex-manager-<version>.tgz
npm install -g @openai/codex
codex-manager --background
```

To upgrade, install the newer package and restart the running host.

```sh
npm install -g ./codex-manager-<version>.tgz
codex-manager --restart
```

Use `codex-manager --version` to check the installed build. The browser dashboard provides account sign-in and runtime setup. A standalone installation can also discover the Codex desktop app CLI. The VS Code extension is optional.

In **Settings > Workspace > Session modules**, use the compact icon beside each module switch to check for runtime updates. When a newer version is confirmed, the icon becomes a download action. Codex and Claude update independently of their editor extensions and desktop apps. New Manager processes use the verified runtime; existing processes keep their current version. Manager keeps the previous runtime if downloading or verification fails. Updating does not enable a disabled module. Check status after a disconnect or uncertain update before retrying, then refresh models. A successful live model list takes priority over the unverified offline fallback catalog.

**Settings > System > Runtime** shows installed and latest versions, update availability, the selected default CLI and native executable, the Codex app-server command, and host sign-in commands. System PATH installations are separate from Manager's selected runtime.

When the Codex extension is unavailable, Manager opens Workspace beside Chat in VS Code's Secondary Side Bar. Workspace uses VS Code's native editor, Explorer, Source Control, terminal, and external browser instead of embedding its own tools pane.

The workspace **Information** tab combines system, project, repository, and session details in three compact, collapsible groups: **System**, **Session**, and **Repository**. All three start expanded, and browser storage remembers each group's open or closed state. Icon rows use responsive columns and keep accessible field names and tooltips. Available system readings are always collected in the background without an enable switch; missing readings remain unavailable and offline readings are marked as saved.

The browser, Node host and VS Code share port `39875` and the same storage. When a Node host is already running, use `codex-manager --restart` after installing a newer package. This confirms an authorized shutdown, preserves the saved port and configuration, and moves existing startup launchers to the installed package. A VS Code owned host must hand off before Node can take over; another host is never started on a fallback port.

Windows and macOS can run a cloned checkout directly with Node.js. In Windows PowerShell use `npm.cmd` in place of `npm` in the commands below; on macOS use Terminal and `npm`.

Node.js 22.13 or newer can run Codex Manager directly on a PC. From the checkout:

```bash
npm install
npm run compile
npm start -- --background
```

Open `http://127.0.0.1:39875` in a browser. The host uses the same `.codex` storage as the extension by default; pass `--data-dir <path>` to use another storage directory. To install a newer checkout and reload the running standalone host without opening VS Code, run:

```bash
git pull --ff-only
npm run standalone:update
```

That command runs `npm install`, compiles the current source, then starts an independent restart worker before gracefully stopping the old Node host. The worker starts the updated host in the background even if the initiating terminal or dashboard disconnects. Startup is confirmed before success is reported. Run the update on each PC; browser clients reconnect to that PC's host.

Use `npm run standalone:update -- --data-dir <path>` for a custom data directory, or `--config <path>` for an existing host configuration. The saved port is retained; `--port <number>` overrides it. A failed install or compile leaves the current host running. Restart outcomes and startup errors are saved in `standalone-update.log` beside `manager.sqlite`.

Removing an older extension version after an upgrade preserves the shared standalone host and startup settings while another registered Manager installation remains. With System Log enabled, authenticated shutdown requests record whether they came from standalone restart, VS Code host control, or extension uninstall.

**Start with system** works with both the VS Code extension and standalone Node.js. On Windows, run the host as administrator to register startup before sign-in; Windows may otherwise permit only startup at sign-in. On macOS, choose **Verify and enable** from your normal signed-in user account, without `sudo`. Manager validates and saves a LaunchAgent in `~/Library/LaunchAgents` for the next user sign-in. Keep Node.js and the checkout at their registered paths and allow the background item in macOS Settings if prompted. Disabling startup removes the next sign-in trigger while active sessions continue running.

To reload an already compiled checkout without reinstalling dependencies or opening VS Code:

```bash
npm run standalone:restart
```

Direct launches save the credentials required for authenticated restart. An older unmanaged host needs to be stopped manually once before running `npm start -- --background`; the updater leaves any host it cannot authenticate running. Updating a checkout changes that standalone installation. To update an installed VS Code extension as well, install the matching VSIX with `code --install-extension codex-manager-<version>.vsix --force`; the command does not require opening an editor window.

Press `F5` in VS Code to open an Extension Development Host. Use `npm test` and `npm run verify` before distributing a build. Packaging is intentionally not part of the normal setup flow; run `npm run package` only when you are preparing a VSIX.

## First run

In standalone mode, open the browser dashboard and use **Add Account** to sign in, or import the existing Codex credentials. Configure the shared password in Settings for remote browser access. The Command Palette steps below apply to the VS Code extension.

Use an account's **More actions → Tags** to edit up to 10 labels. Tags appear beside subscription days in a single compact row, with additional tags summarized in a tooltip. **All tags** filters the account list; search also matches tag labels. Edits apply to the selected system and remain outside credential sharing.

The header eye icon controls masking. **More → Tags** manages the selected system's tags: search, filter accounts, rename/merge labels, remove a label, or enable/disable its accounts. Group actions show confirmation and preserve the accounts themselves; enablement retains credential and ownership checks. Partial failures and unconfirmed operations remain visible in the modal.

1. Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).
2. Run **Codex Manager: Add Account via OAuth** and finish the browser login. For an already configured Codex installation, use **Import Current auth.json** instead.
3. Open the Codex Manager dashboard from the status-bar item or **Codex Manager: Show Quota Summary**.
4. Select an account and run **Switch Account**. The extension updates the machine-wide Codex `auth.json`; restart the Codex desktop app when prompted.
5. Use **Refresh Quota** after login or account changes. Enable scheduled refresh only if you want background requests.

Every user-started action ends with a visible success, warning, cancellation, or failure message. If an action fails, open **Codex Manager: Open Persistent Logs** and include the operation ID when reporting it.

Regular users manage their own **Settings → Proxy → Keys** when the administrator enables Team workspace and API access. Generate a named key, copy its one-time value, or revoke it. These keys authorize only AI proxy endpoints, never dashboard administration. **Proxy → Settings** provides Claude Code and Codex configuration dialogs and a searchable Claude model mapper. Claude mappings start on **Auto**: Haiku, Sonnet and Opus/Fable use Regular, Professional and Expert respectively. Codex uses configured workspace profiles without extra mapping controls here. Auto falls back to an available plan profile if necessary; explicit unavailable mappings fail visibly. Requests use the actual configured backend models and share the user's plan, daily request allowance and token accounting. Keys stop working when revoked, the user is disabled, or their plan expires or pauses. No upstream API credentials are entered here.

In User Workspace, **Generated files** shows each file's actual name, type, and folder. Select its name to open it, or use **Download** to save the original file. Downloads show progress and retain failure feedback for retry. Files from older general chats open through Library. Account, usage, instructions, and file-recovery views offer retry controls when loading fails. If custom instructions changed in another window, use **Reload instructions** to update the saved version while keeping your draft for review.

The default Global User Workspace Prompt selects relevant skills automatically, completes authorized work without repeated approval, checks the result before delivery, and qualifies unsupported factual claims. Questions that need an answer still appear with options. Administrators can customize the shared prompt and skill catalog in Settings. Built-in workflows include visual design, Excel workbooks, spreadsheet formulas, interface refinement, and fact checking.

Interrupted User Workspace responses resume the same saved request automatically, with up to two recovery attempts. Recovery preserves the plan and completed tool results, checks saved work before continuing, and remains visible in the conversation. Pending questions still wait for an answer; cancellation, access failures, allowance limits and exhausted recovery attempts stop the work with a visible outcome.

File tabs preview supported images, audio/video, PDF, Markdown, and HTML. Word, Excel, and PowerPoint page previews use the configured document renderer and show up to three pages. When a visual preview is unavailable or exceeds its limit, the tab offers the original download without an extracted-text or slide-outline substitute. Media playback failures retain a download option.

In **Add Account → Add API key**, choose OpenAI or Anthropic/Claude and enter an account name, API key and optional base URL. The entry appears in Saved Accounts with **Select account**, **Verify API key** and **Remove account**. Selection applies to new Manager turns for that provider; running turns retain their credentials. Native logins remain available. API accounts show provider-managed billing and limits instead of subscription quota bars.

**Import Current** also recognizes API-only Codex `auth.json`, API keys inherited by the Manager host, the selected Codex provider's `env_key`/`base_url`, and API keys in Claude user/project settings. Reimporting the same key and endpoint updates the existing entry. Import does not run credential helpers, read another terminal's environment, or overwrite native login files. Keys are stored locally in the credential namespace and are excluded from dashboard snapshots and account sharing. Use **Verify API key** after saving or importing to check provider access.

## Behavior and recovery

Session cards offer **Hide from boards** without stopping or archiving the conversation. Use the board menu → **Hidden sessions** to search and restore them. This choice is saved per project on its system and applies to all board views and public project links. Existing downloaded copies cannot be recalled.

Action feedback uses brief success/info toasts (3 seconds); warnings and failures remain for 10 seconds. Background data reads stay quiet.

Token history retains its account name after account removal; the credentials are deleted and historical names follow the masking setting. Older anonymous history keeps a stable identity until its original label is available.

Manager automatically follows the latest valid Codex OAuth login: it adds missing accounts and updates existing credentials. Removing its saved Manager entry does not sign out of Codex, so the active login is added back automatically. If Codex changes the login during an import, the next sync reads the new login; importing never writes older credentials back to Codex. Temporary failures retry, and incomplete auth-file writes preserve the last saved credentials.

WS Cross System uses the shared dashboard password independently of account Sync and Claim. While the dashboard host starts or hands over its port, browsers show a compact starting screen, then an offline retry state after a bounded wait. Session counts refresh in the background and do not delay dashboard state. The PC reached by the configured HTTPS domain prepares the shared relay after a host-proof check; domain changes are reconciled automatically. Other PCs connect as clients. Account credential synchronization follows its separate settings.

Reopening or restoring the VS Code dashboard closes previous Manager tabs and creates one fresh panel. Other editors remain open; unsaved Manager tabs or a failed cleanup stop replacement with an error.

## Commands

Open the Command Palette and search for `Codex Manager`.

| Command | Use |
| --- | --- |
| Add Account via OAuth | Authorize and save a new account. |
| Import Current auth.json | Save the account currently used by Codex. |
| Switch Account | Write a saved account to the active Codex credential file. |
| Refresh Quota / Refresh All Quotas | Refresh one account or every enabled account. |
| Restore Accounts from Backup | Restore the extension’s native backup format. |
| Restore Accounts from auth.json | Import accounts from a Codex credential file. |
| Restore Accounts from Shared JSON | Import a JSON export created on another machine. |
| Remove Account | Delete a saved account after confirmation. |
| Open Details | Show account identity, subscription, quota, and usage history. |
| Open Codex Home | Open the configured `CODEX_HOME` folder. |
| Show Quota Summary | Open the VS Code dashboard. |
| Keyboard Shortcuts & Help | View dashboard shortcuts and help. |
| Open Latest Session in VS Code | Open the newest local CLI session. |
| Sync Cross-PC Claims Now | Synchronize encrypted account ownership claims using the shared password configured in General. |
| Open Persistent Logs | View the latest 1,000 redacted diagnostic records from SQLite. |

## Browser dashboard and Cloudflare

Optional modules start disabled on fresh installs; saved module choices are retained. Keep **Modules** separate to enable the features you need. Their options appear in the related **Connections**, **Workspace**, **Data & logs**, and **User Workspace** settings sections.

The browser dashboard listens on `http://127.0.0.1:39875` when enabled. In the dashboard Settings:

1. Turn on **Web Dashboard** in **Modules**.
2. Set the shared **Password** in General; remote dashboard login and optional cross-PC claim checks use that same password.
3. For a public HTTPS address, enable **WS Cross System**, enter the final URL (for example `https://codex.example.com`), and configure the tunnel to forward to `http://127.0.0.1:39875`.
4. The manager automatically prepares the relay on the system verified to host that tunnel. Other systems connect without preparing a detached host.

Enable **Always Active** in the same Settings panel to keep the local Node host and SQLite-backed dashboard running after VS Code closes. The detached host uses the same port (`39875`) and database as VS Code, so the browser, standalone Node process, and later VS Code takeover see the same sessions, accounts, settings, and queued work.

**Start with system** is a separate setting: it starts the local host when Windows boots, before sign-in. Turning it on opens setup instructions. Reopen VS Code as administrator, then choose **Verify and enable**; the switch stays off until task registration and verification succeed. Registering or removing the boot task requires administrator permission. If registration fails, the warning keeps the original error; Always Active can still hand off the host when VS Code closes. Windows boot is never replaced by sign-in startup.

The background host prefers an installed Node.js 22.13+ runtime and falls back to VS Code's compatible runtime. Runtime discovery is limited to five seconds. When a per-user startup task cannot be registered, the standalone fallback uses a hidden Startup-folder launcher. Windows handoff and login startup run with hidden windows. The browser uses the same shared password and retains its login when hosts change; SQLite stores the shared login configuration, a salted password verifier, and session fingerprints. Password changes revoke existing logins. After upgrading from an older version, reload VS Code once before closing it so the shared login state can migrate. Handoff can briefly reconnect while the previous host releases the port; a competing launch never stops the active host.

The dashboard login requires a username and password. Codex Manager generates a random master username in `~/.codex/codex-manager.env` (or your `--data-dir` directory) as `CODEX_MANAGER_ADMIN_USERNAME`. VS Code and the standalone host read the same file; an explicitly set environment variable takes precedence. View the read-only master username below Password in Settings ? General or in the password dialog, with inline Copy and Rotate controls in VS Code and the trusted local dashboard. Rotation takes effect immediately for new sign-ins. Set or change the shared **Password** in Codex Manager → Settings → General. Team users have an Email field and use that email as their sign-in username, with the password assigned by their administrator.

VS Code and Node retain the same local device ID. Temporary discovery gaps keep the selected system. If a remote PC stays offline for five seconds while the local host is connected, the browser returns to the local workspace. Pending remote actions are never replayed locally. With System log enabled, standalone startup, readiness, port waits, shutdown, and failures appear in the same SQLite log as VS Code diagnostics. Close records include the host PID, shutdown progress, handoff request, and confirmed completion or failure. At the next startup, a dead host without a completed close record produces a possible abnormal termination warning; other running windows are left alone.

For a standalone Node launch from a source checkout, run `npm run compile` first, then `npm start` (or `node tools/start-node.cjs`). The host serves `http://127.0.0.1:39875` and refuses a second process on the same port. Stop it with Ctrl+C; VS Code can take over the same database and port on its next start.

Standalone hides the Terminal tab and its add/overview controls. Files, Git, reviews, agents, sessions, and account controls remain available.

VS Code and standalone retry verified disconnected, capacity and execution-policy interruptions up to four times with increasing delays, retaining the attempt count in SQLite. Recovery checks that the session is idle and honors global/per-session Auto Resume; capacity retries also require Auto Switch and Model Capacity Auto Switch. Deleted sessions, manual Stop, explicit goal pause, ownership conflicts and uncertain recovery launches prevent replay. Goal Resume in Node uses the private app-server without opening a VS Code tab.

The workspace editor opens and saves text files up to 10 MB by default. Change **Settings → General → Enable workspace → Text file limit** to choose 1–16 MB. File-version conflicts and project/symlink boundaries remain enforced.

Node also starts the shared queue, session recording, Auto Resume, quota refresh, token refresh, and model-capacity recovery services. Recovery uses a private app-server connection without opening VS Code. Account changes apply to new turns without a VS Code reload. Account automation uses the shared ownership coordinator in both hosts. Authenticated peer synchronization works in standalone; the VS Code Settings Sync transport requires VS Code.

The standalone quota recovery pilot requires a dedicated, existing Codex home. Launch the Node host with both `CODEX_HOME` and `CODEX_MANAGER_STANDALONE_QUOTA_HOME` pointing to that same absolute directory. Reserve it for this host. Keep Desktop, VS Code, and other Codex processes on a different home. Turn on Auto Switch and Auto Resume. The optional machine setting `codexManager.standaloneQuotaFastResume` defaults off. When enabled, Manager checks one backup account in the background at the configured quota warning level, which defaults to 10% for the 5-hour window. The current turn keeps running while its backup is checked. Only conversations created by that standalone host and turns it actually dispatched qualify. Quota recovery waits for confirmed writer release, a verified account and matching saved permissions. It holds an unconfirmed continuation for review.

Use `npm start -- --background` to launch standalone without keeping a terminal window open. It confirms the background PID and URL only after startup succeeds. Use the same `--data-dir` as the extension when overriding the default storage directory. Enabling Always Active in VS Code prepares the shared password and automatic handoff. Activate the updated extension once to migrate legacy VS Code credentials before using standalone.

Standalone discovers Codex in the official extension, desktop installation, npm installation, `CODEX_CLI_PATH`, and the **Codex CLI path** setting. Claude detection checks the native installation, npm installation, `PATH`, and `CLAUDE_CLI_PATH`. Manager's VSIX does not include either provider's executable.

On Windows, to steer a ChatGPT desktop turn from the Manager browser, finish any active work and quit ChatGPT. Launch it with **Codex Manager: Open Connected ChatGPT Desktop** from the VS Code Command Palette, or run `codex-manager open-desktop` on the desktop host. Open the same local Codex conversation in ChatGPT and in the browser, then use **Steer now** during a turn. Use the connected launch each time you want browser control. This works with local Codex conversations that share the Manager host's Codex home. Cloud conversations are managed by ChatGPT.

Open **Settings > Workspace > Session modules** on the host's own dashboard to enable **Codex** or **Claude** independently. Enabling opens a setup modal that checks and verifies an existing installation. If missing, Manager downloads only that runtime into its shared data folder and verifies it before enabling the module. Fresh installs start with both modules off. Previously enabled workspaces retain verified existing providers without startup downloads. Browser setup requires the local dashboard or a signed-in master account; for another connected PC, open that PC's own dashboard.

Downloads require Node.js with npm, internet access and free disk space on the host. A failed setup leaves the module off and shows its error and Retry. Sending a message does not install a missing runtime; open module setup to install or repair it. Disabling a provider prevents new turns and automatic resumes without removing installed files or conversations. Active turns retain their runtime and Stop remains available. Files and terminals work independently of the provider switches.

After setup, follow the displayed sign-in command in a terminal on that host (PowerShell on Windows), then refresh the model list. Installation verifies the executable, not account access. For manual installation, follow the [official Codex CLI instructions](https://developers.openai.com/codex/cli/) or [official Claude Code setup](https://code.claude.com/docs/en/setup). Saved API-key accounts can also authenticate new turns.

PDF features remain available: native sessions receive the original file for their provider's harness, browser file views use the browser PDF viewer, and User Workspace retains its document reading, page rendering and creation tools.


The **Tools** tab opens focused maintenance panels for archives, conversations, goals, and old shell snapshots. Review the selected system and affected items before confirming deletion. Search with Enter or the Search button. Progress arrives through bounded events; reopening a running operation or reconnecting checks its current status without polling. Use Refresh status if the host cannot stream updates. A missing start reply can be checked without resending cleanup. Inspection tools report missing projects, large conversations, and native database health without changing data. **System Log** stays in Data & sync; its console contains download and clear controls, and startup and recovery diagnostics use this same toggle. Switching logging off clears saved manager history and stops saving startup logs.

Read Cloudflare’s [Tunnel overview](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/), [downloads](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/), [remotely-managed tunnel guide](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/), and [Quick Tunnels guide](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/) first.

Cloudflare Tunnel exposes the dashboard’s HTTPS and secure WebSocket endpoints. It does **not** expose raw MQTT/TCP; devices that use MQTT still need a separately reachable broker. Install the same stable VSIX on every PC that should appear in the PC picker; the dashboard cannot discover a PC whose extension host is offline or running an older build.

### Share session artifacts

On the dashboard host, open **Account menu → Tools → Artifact Manager**. Use **File** to upload a file up to 8 MiB from your device, **Existing URL** for an HTTP or HTTPS redirect, or **Running app** for a loopback HTTP server such as a Node.js development app. A self-contained HTML snapshot opens in the browser. Other files download. A running app must stay online and its routes are accessible to anyone with the link.

New links stay active until revoked. Artifact Manager lists the host's active links and lets you revoke them individually. Previously created links keep their original expiry. Codex can use the local MCP tool `manager_session_artifact` when asked to share a deliverable. For work that only needs a local preview, use the workspace Browser.

All share links use the public HTTPS dashboard address and a unique `/artifacts/<id>` path. The ID starts with a slug based on the title and ends with a random suffix. HTML and running app pages open in a browser sandbox. Running apps should use relative asset and API URLs or honor the `X-Forwarded-Prefix` header for links rooted at the artifact path. Browser cookies and service workers are unavailable inside shared apps. The dashboard reports when it saves an artifact but cannot verify that its public URL is reachable.

### Remote and mobile workflow

1. Install Codex Manager on each PC and enable CLI integration where sessions should be visible.
2. Configure the same dashboard password and Cloudflare HTTPS domain on the participating PCs.
3. Open the dashboard on desktop or mobile. The PC picker shows online devices, their session totals, and the selected device’s account view.
4. Enable **Browser notifications** on each device if you want switch, reload, failure, completion, or action prompts delivered while the page is closed.
5. Use **Install app** or **Add to Home Screen** on mobile for a standalone PWA. The offline page preserves the shell and reconnects when the host returns; authenticated data and actions still require a live host.

The dashboard’s session count is based on parent conversations and native runtime state. Child-agent rows and retained idle writer handles are excluded, so the count represents turns that are actually running.

## Settings

All settings use the `codexManager.*` namespace. The dashboard explains each control and its configuration defaults.

Important combinations:

- **CLI integration** enables dashboard session discovery and controls. It does not perform automatic CLI resume.
- **Encrypted sync** uses authenticated peer WebSockets when available and VS Code Settings Sync as its durable cross-PC fallback. Use the same password value on each machine; the password is never uploaded by the extension.
- **Automatic switching** is on by default, with quota refresh before switching, reload, Auto Resume, quota reset and warnings enabled. The 5-hour quota always participates in switching and status-bar warnings.
- **Switch after model-capacity failures** is on under Auto Switch. Its configurable threshold defaults to three consecutive failures across local sessions. A failure counts only when no other session is running; success resets the count. Switching requires another verified capable account and a final check that every session has stopped. A successful automatic switch adds the **Capacity** account tag without removing existing tags; that automatic tag clears after two hours and lowers the account's automatic queue priority while present.
- **Quota Warning** controls notifications independently of Auto Switch. Turning it off keeps switch safety refreshes and scheduled checks running.
- **Always Active** keeps the shared local Node host alive after VS Code closes; it is machine-wide and uses the same SQLite database and dashboard port for clean handoff.
- **WS Cross System** controls cross-PC WebSocket connections using the configured HTTPS origin. Manager prepares the detached relay only after verifying that the configured tunnel reaches this system. Local dashboard WebSockets work independently. The `cloudflared` process and DNS route are managed by you.
- A visible browser dashboard subscribes to its selected system: one initial load, then file-change updates without recurring session scans. Switching systems or hiding/closing the dashboard releases that subscription. Idle VS Code instances retain lightweight authenticated presence for discovery and account ownership. Update both PCs together for the signed subscription protocol.

## Privacy and security

- Account tokens use the shared SQLite vault and the Codex credential file so VS Code and standalone Node can switch accounts without a running editor. The one-time 1.7.7 migration copies existing VS Code SecretStorage entries without deleting their source. All subsequent reads and writes use SQLite; local credentials have no additional encryption layer, while optional cross-PC sync retains its encrypted transport. They are not sent to a Codex Manager server.
- Account metadata, settings, session recovery, usage history, and other extension state share that SQLite database, using WAL and full synchronous commits. Existing state is migrated without deleting its source files. VS Code Settings remains the editing interface and stays synchronized with SQLite. Process locks, diagnostic logs, Codex-owned files, and browser offline caches keep their platform formats.
- Sync and Claim synchronizes encrypted account IDs and PC ownership claims through VS Code Settings Sync and authenticated peer connections. **Sync account logins** is a separate setting and defaults off, so account sessions and tokens stay local unless the user explicitly enables it. Usage, quota data, and schedules are never synchronized. Turning Sync and Claim off stops new reservations and releases this PC’s previous claims; an offline release is retained for retry. Claims owned by other PCs remain unchanged. Sync Cross-PC Claims Now forces a download/merge/upload pass for the enabled sync mode.
- Remote browsers authenticate with the password at login, then a session cookie authorizes the WebSocket upgrade. Incoming actions reject expired sessions or a changed password. PCs authenticate through signed shared-password proofs before actions are accepted; the raw password is not attached to every message. Direct loopback requests remain trusted local access.
- The browser dashboard is local-only until enabled. Never expose port `39875` without the shared password and HTTPS access control.
- Persistent logs redact tokens and account identifiers. Open **System Log** in **Data & sync** for live console history, filters, details, Download, and Clear. The console and download include up to 1,000 recent records within 512 KiB. Saved diagnostics additionally obey the configured retention and a 10,000-record or 32 MiB cap.
- Manager automatically expires expendable caches and confirmed deleted-session metadata, and reclaims database space in the background. Session catalogues and token points use individual SQLite rows; SQL filters cache metadata and log exports before loading data into memory. Shared read results use an indexed `manager_cache` table in `manager.sqlite`, capped at 128 entries / 16 MiB with 2 MiB entries and a 60-second maximum lifetime. Cache failures fall back to source data; completed results are not retained in a separate memory map. Accounts, credentials, settings, native Codex history, and pending recovery are preserved.
- Review the [MIT License](LICENSE) and only manage accounts you own or are authorized to use.

## Troubleshooting

- **Account credentials are missing in standalone after upgrading:** activate the extension in VS Code once so existing logins can migrate into `~/.codex/manager.sqlite`. Migration keeps the old credentials and retries incomplete copies. Local SQLite logins do not require a vault password. Optional older encrypted recovery still uses its original password.
- **Quota refresh fails:** run **Refresh Quota**, check your network/proxy settings, and inspect **Open Persistent Logs** for the operation ID.
- **Switch did not affect Codex:** close/restart the Codex desktop app or enable the extension’s app-restart setting. Verify the active `auth.json` in **Open Codex Home**.
- **Browser dashboard cannot connect:** confirm Web dashboard is enabled, the shared Password is configured in General, and the Cloudflare route points to `http://127.0.0.1:39875`.
- **Sessions are missing:** enable CLI integration, verify the Codex CLI installation, and confirm the Codex session index exists.

## Documentation map

- [`CHANGELOG.md`](CHANGELOG.md) — human-focused notes for the current release.

## License

Codex Manager is available under the [MIT License](LICENSE). The project was originally based on [codex-manager](https://github.com/wannanbigpig/codex-manager).

[PandaCode](https://github.com/aicodeking/pandacode) is a design reference for the workspace and task-board experience. Source reuse is subject to its [PandaCode License](https://github.com/aicodeking/pandacode/blob/main/LICENSE), which includes an additional attribution requirement for forks.


### Session-aware switching and current-account claims

Auto Resume captures verified running parent conversations across projects and restores saved unfinished work as persistent native Codex tabs. Interrupted or quota-limited work stays eligible only when a previous running snapshot recorded it. Before opening saved sessions, recovery rechecks archive, parent, completion, and goal state; archived conversations and successfully completed non-goal work are discarded. A finished turn does not finish an active goal: saved active or usage-limited goals continue in the same conversation with a short message that keeps the existing goal. Interrupted non-goal work receives “Continue if not completed”. Native starts require a confirmed turn ID; uncertain replies retain recovery without a duplicate request. A native completion event carrying a provider error remains unfinished work. Unavailable metadata retains recovery for retry without opening uncertain sessions. Idle goal history does not add sessions to recovery. Explicitly paused, completed, blocked, and budget-limited goals are excluded with either goal-only setting. A pause recorded as part of an interruption remains eligible for recovery when the user did not explicitly pause the goal. The goal-only toggle filters the saved running set to active or usage-limited goals. In the browser chat, use Pause to hold continuation or Resume goal to start another turn, including when an active goal is idle or its last turn was stopped. Native running checks still report actual activity, so retained writer handles cannot block an account switch indefinitely.

Automatic token history is on by default and preserves an explicit Off preference. All-account quota polling and Settings Sync saves default to ten minutes; current-account polling stays at one minute. Workspace and the browser dashboard are enabled; API access, System Log and Wait for running sessions remain off by default. Desktop restart mode is automatic when desktop restart management is enabled. Existing saved preferences are preserved. Default switching thresholds remain 5% for the 5-hour quota and 0% for weekly/monthly quota.

**Wait for running sessions** under Automation delays Auto Switch and automatic resets until every local turn finishes. If session inspection fails or times out, automatic switching waits with a warning and retries. Manual account switching remains available immediately.

Account Center mirrors the dashboard's saved accounts in a narrow panel, including filters, sorting, selection, and account actions. Its resize handle supports dragging and arrow keys, and remembers the size in the browser. Account dialogs open above the panel and leave it open.

New browser sessions default to **Full** permissions. **Message settings → Approval → Auto approval** uses Codex's `never` approval policy; turning it off restores `on-request`. Once Codex confirms the setting, Manager also approves pending and future permission requests in the active turn. User questions still require an answer. Access changes apply to the next turn. Sending a new prompt opens the conversation immediately and keeps the prompt in its queue until its transcript arrives. Explicit **Steer** sends to the running turn even when **Queue until turn completes** is selected, with one processing spinner while delivery is pending. Accepted steering messages appear immediately and reconcile with later transcript updates without duplication. Image previews support mouse-wheel zoom and dragging while zoomed.

**Reserve all accounts** under Data & sync is off by default, so Sync and Claim reserves only the account currently selected on this PC and frees every other saved account. Turn it on to claim every enabled saved account. Configure the same shared HTTPS dashboard domain and password on every PC. Ownership is confirmed in the background after local account switches, releasing previous reservations before claiming the current account. Lost release replies replay the confirmed release; failed cleanup retries after reconnecting. Parallel window mode retains each live window's current account. Account cards show the owning PC.

Browser conversations show the saved native Codex goal above the composer, including its objective, state, and elapsed time. This remains available when the goal creation event has scrolled out of the message history.

### Browser notifications and PWA

In the browser dashboard, open General settings and choose **Enable notifications** on each device. Major account changes, warnings, failures, completed sessions, and available notification actions use background Web Push. Delivery requires the dashboard host and network to be available; subscriptions are local to that host and expire after 30 days unless renewed. Logging out revokes that login's subscriptions.

Notification titles start with the originating system name. Session notifications also keep the conversation title, so notifications from multiple systems are easy to distinguish.

Choose **Install app** in the chat toolbar, floating workspace, or **Settings → General** to install Codex Manager. The installed app opens directly in the workspace, can be resized, and stays open when normal browser windows close. Launch it again from your apps or taskbar. It still uses the browser engine. In the installed app, choose **Keep on top** in the conversation header to keep the workspace above other windows. If no installation prompt is available, the action shows browser-menu instructions. Live work requires a running dashboard host; enable **Always Active** to keep it running after VS Code closes. On iPhone and iPad, open the installed Home Screen app before enabling notifications. The offline recovery screen reconnects automatically after a host restart. Saved read views remain available offline after a successful visit. Live actions require an authenticated connection; notifications never automatically repeat an uncertain action.

Browser notification setup appears when an unsubscribed device opens the HTTPS dashboard. Choose **Enable notifications**, then allow the browser permission prompt. You can also use **Settings → General → Browser notifications**. Major Codex Manager notices in VS Code, including account switches and reloads, are mirrored to subscribed devices; delivery attempts run in parallel and are drained before managed reloads.

Choose **Send test notification** in those settings to test all subscribed devices. The result reports push-service acceptance and failures; confirm receipt on your phone, since the browser and OS control notification display.

Running counts, Auto Resume capture, and the wait-before-switch preference share session verification. Native runtime status overrides retained writer handles, so loaded idle conversations do not count as running. A manual Stop is durable and suppresses replay until the user resumes or sends a new message; provider capacity and other interruption failures remain eligible. New chat lists existing local Codex projects, and session positions remain stable through background refreshes.

Auto Resume uses official Codex conversation tabs when available and waits for their runtime before sending. Without the official extension, Manager can use its configured CLI transport after ownership and readiness checks. While the host is running, eligible idle active goals continue after a successful turn. If Codex fails to confirm a start, Manager keeps the recovery record for review before sending again. Existing conversation tabs are reused, and already running work receives no extra prompt. Unverified readiness or an uncertain send keeps recovery pending.

### Shared session checks

Session inspection is demand-driven. Overlapping consumers share bounded running-session snapshots and matching per-session status reads; cancelling one consumer does not cancel the others, while the last cancellation stops the scan.

| Consumer | Required condition | Check |
| --- | --- | --- |
| Wait for running sessions | Auto Switch and Wait for running sessions enabled | All local running session IDs |
| Auto Resume at managed reload | Auto Resume enabled | Recent verified running IDs (up to 30 seconds old), otherwise a fresh check; then goal filter |
| Auto Resume background save | Auto Resume enabled | Verified running parents and previously recorded interrupted work; saved on status changes and every 30 seconds |
| Auto Resume restore and goal continuation | Saved recovery exists or an eligible active goal is idle, with Auto Resume enabled | Saved IDs and goal filter, or idle active goals after a completed turn |
| Running indicators and workspace lists | Dashboard/session view requests status | Per-session native/transcript status |
| Explicit session actions | A session command needs ownership | Per-session status |

Manual account switching and ownership renewal do not request session inspection. Turning Auto Resume off clears saved recovery once and stops future checks.

Browser Share creates an explicit read-only snapshot link. Anyone with its token can view the conversation messages without signing in; it grants no dashboard access. Links expire after 30 days. Create a replacement or use **Revoke shared link** to invalidate the previous link. The session-share endpoint can refresh available saved messages. Project sharing below provides separate feature permissions and optional submissions.


### Session approvals and questions

Requests forwarded by the owning Codex system appear inside their session. Review command, file, or permission details, then choose **Approve once** or **Decline**. Questions support suggested choices, custom answers, and secret inputs. No response is sent automatically.

Answer drafts stay in memory while navigating between sessions or reconnecting; secret answers are not saved to browser storage. An unconfirmed response requires **Check request** before retrying. Closed or expired prompts are removed. Requests that the owning system does not forward must be answered in its Codex window.

Push notifications include the question and suggested answers. A short, non-secret single question with up to two choices can be answered directly from supported notification actions. Longer, private, or multi-part questions open the session for review. Browser and OS support determines which actions appear.

### Workspace inspector

**Keep on top** opens the full browser dashboard in a phone-sized floating window.
Use its sessions sidebar to switch conversations, inspect the available transcript
and tool calls, and use the normal composer, approvals, queue, and workspace tools.
The original window keeps its current conversation and draft. The floating view
has its own saved drafts and message queues, using the dashboard's existing send
safeguards. Keep the original
dashboard open while using the floating workspace. To work with that browser window closed, choose **Install app**, open the installed app, and use its **Keep on top** control.

Desktop Chrome and Edge can keep this window above other apps. Other browsers
open a normal resizable pop-up and show a warning. Blocked windows and loading
failures offer visible recovery; the floating dashboard uses the same sign-in
and connection handling as the main browser dashboard.

The header's workspace-tools icon shows or hides the right sidebar. **Env** stays
first and cannot be closed; it summarizes the selected project, system, session,
repository, goal, Auto Resume and queue. **Git**, Files, Reviews, Agents and
Terminal are closable tabs. The **+** follows the open tabs and opens a floating
tool menu. Terminal profiles and terminal-close controls stay inside Terminal.
Session rows use a compact two-line layout, with the title above project
metadata and time. Goal and queue controls use slim rows above the composer.
Project-grouped sessions use one-line system/project headings and show status/time
under each title rather than repeating their parent context.
Narrow screens retain larger session touch targets. Env's tools overview includes
Git state, recorded file edits, unsaved drafts, observed terminals, and agent
counts/status, with direct access to recorded agents. Unavailable information is
marked explicitly; the overview does not scan every project file in the background.

Each project and system keeps its own tool tabs, commit draft and file edits. Git actions retain their pending outcome when a tab closes or the selected project changes. A late commit confirmation clears only the submitted draft, keeping newer edits.

**Terminal** uses xterm.js with a host-owned pseudoterminal. New shared terminals use the same shell process in VS Code and the workspace: ANSI colours, cursor movement, keyboard input, shell history, Ctrl+C, resize, find, copy, rename and split views. Reconnecting restores a bounded screen and scrollback; input is never cached, queued offline or replayed after an uncertain confirmation. An explicit control handoff protects concurrent browser views. Existing native terminals remain available through **Show in VS Code** because VS Code’s public API cannot attach their existing raw screen. Windows and macOS native binaries are bundled; other hosts use VS Code’s matching terminal backend when available and report unavailable support clearly.

**Git** groups Changes, History, Branches, Stashes and GitHub into compact views. Stage or unstage individual files/all changes, inspect diffs, commit staged work, fetch, pull with fast-forward checks, push, manage local branches, merge/abort and save/apply/pop/drop stashes. Destructive actions require review; stale repository views are rejected. Repository-wide actions require the repository root project. Git conflicts and uncertain outcomes remain visible for resolution.

**GitHub** reads the selected system’s canonical GitHub origin and uses that system’s VS Code sign-in or Git credential manager. Credentials never go to the browser. Browse paged pull requests, issues, workflow runs and releases; inspect comments, file patches, checks and job steps; create/comment/close/reopen items, submit reviews, merge a verified PR head, dispatch/cancel/rerun workflows, and create/publish/delete releases. Writes require confirmation and are not replayed automatically. Large reviews, full logs, artifacts and repository administration remain available through **Open on GitHub**. Scoped project API tokens cannot invoke the repository-wide Git/GitHub or terminal actions.

Use **Git → Repository actions → Add GitHub remote** to set the repository’s `origin`. Local Git and remote setup work without a GitHub account. If Git rejects the checkout because it belongs to another user, the Git panel shows the error and offers **Refresh Git**.

For HTTPS operations, use **Git → Repository actions → Authorize GitHub HTTPS** on a system with Git Credential Manager. The panel shows a device code and waits for approval. On standalone hosts with GitHub CLI installed, **Git → GitHub → Connect GitHub** also offers device sign-in. Enter the displayed code on [GitHub](https://github.com/login/device), then select **Connect GitHub** again to finish the GitHub CLI flow. In VS Code, **Connect GitHub** uses its GitHub sign-in.

### Project Kanban and task details

**Task view**, beside Dashboard in the browser workspace, opens the selected project's **Idea, Planned, Running, Completed** board. The project board is always available. Choose a discovered project or add an existing project folder, including a closed worktree.

Each discovered parent session has one database task. Create custom tasks or ideas without starting Codex. Group a session beneath a custom task using **Parent task** and **Move under task**; **Move to board** makes the session standalone again. Custom tasks stay at the top level and cannot be nested. **Subtask** starts a new session beneath a custom task. Board moves change classification without starting, pausing, resuming or stopping Codex. Child agents remain session activity. Running descendants mark their parent as running; idle work alone does not complete a task.

Open a task or subtask in the right panel for **Activities**, **Files**, and **Changes**. Activities combine messages, tool calls, command output, reasoning, and provider failures. Older transcript pages remain reachable without loading an entire conversation at once. Files includes supported uploaded text snapshots, conversation images, and recorded edit paths; upload previews read the conversation snapshot rather than a same-named project file. Changes shows recorded edits and current project state. Archived sessions remain in **Completed** and are also available through the **Archive** filter. Comments support offline drafting. **Start in Codex** runs a saved Planned task and attaches its session as a subtask; an unconfirmed start requires review before another attempt.

In the **Running Sessions** flyout, use the Auto Resume toggle beside running and interrupted sessions. Explicitly queued sessions retain their priority control, including warnings that need review. Global Auto Resume supplies the default; a session can opt in or out independently. Auto Resume restores unfinished work at startup or reload and continues eligible active goals after normal turn completion. Queue priorities run in ascending order; equal priorities are dispatched together once other work finishes. Startup checks are limited to eight at a time; the existing 30-turn limit keeps excess sessions queued until capacity is released. Later priorities wait for active work. Each accepted queue request is consumed once; queue the session again to request another run. Unknown activity or an unconfirmed queue start waits for verification. Recovery rechecks completion immediately before starting and sends no continuation when the session has finished. Explicitly paused goals stay paused. Recording and scheduling run in the extension host even when no dashboard window is open; VS Code must remain running.

### Public projects and embedding

Choose **Share project** to open the permission modal. Task titles, prompts, stages, and subtask structure are shared by the link. Choose whether visitors may read activities, conversation files, or changes, add comments, or submit ideas. Public views use the workspace message renderer and open task details in a right panel. New project links default to **Never Expire**; optional limits of 1, 7, or 30 days remain available. Existing timed links keep their original expiry. **Revoke all project links** disables every link for that project. Server checks apply to direct API requests as well as the visible controls.

Public boards and activity update from scoped change events while visible. Hidden and offline pages release their live connections and refresh on return. Expiry and revocation close open views; pending older responses cannot restore them. Streams carry change notices, and every content read still checks the link's permissions.

Public attachment and image previews require **Conversation files** permission. Uploaded text is removed from public Activities message text and remains available through its permitted file preview. Unavailable attachments show a failure without reading an unrelated project path. Open image viewers survive live activity updates and close with their task or revoked link.

**Allow embedding** is separate and off by default. Enable it when creating a link to receive iframe code for another website. Embedded views have exactly the link's feature permissions and expiry. Shared links never grant account, terminal, session execution, or token administration access.

### API tokens, scopes, and requests

Enable **Dashboard API** in Settings, then open **API** from the account center or dashboard. The token table supports up to 32 named tokens. Open **Create token** to choose all projects or check up to 32 existing project folders and select operation permissions. **Check all permissions** checks individual operations so you can uncheck any afterward. Use the edit icon to change a key?s name, project scope, or permissions without rotating its value. New key values are saved in the shared local credential store and can be copied with the copy icon; older hash-only keys need a replacement if their original value is lost. Separate Requests, In, Out, Cached, Errors, and Last used columns summarize the latest 100 proxy requests on this host and clear on restart. In includes Cached, and token totals include only usage reported by the backend. Revoke individual tokens when access is no longer needed. Turning API access off disables every bearer token.

Use **Explorer** for the action catalogue and **Test** in the browser dashboard to send a request once. Reads and writes use the existing dashboard operations and their validation/confirmation requirements. Project tokens can access only their project's sessions and workspace; account administration, global settings, remote-system targets, and global terminal operations require an all-project token with the corresponding permission.

| Endpoint | Permission and behavior |
| --- | --- |
| `GET /api/state` | `state`; returns the dashboard, or only a scoped project. Multi-project tokens require `?projectPath=` with a granted folder. |
| `GET /api/schema` | Returns the token's permitted operation catalogue. |
| `POST /api/message` | Requires permission for the requested action; settings require `settings`. |

Send `Authorization: Bearer <token>`. For example:

```json
{
  "type": "dashboard:action",
  "requestId": "unique-request-id",
  "action": "getProjectBoard",
  "payload": { "projectPath": "/absolute/project/folder" }
}
```

API tokens use HTTP endpoints; they cannot open an unrestricted dashboard WebSocket. Project-scoped responses exclude other projects' session lists and account/credential payloads. Operation-only tokens covering all projects do not receive appended dashboard snapshots unless they also grant `state`. A timeout is an unconfirmed outcome: inspect current state before retrying a live operation.

Completed goals are removed automatically after their turn releases its writer. Active, paused and replacement goals are preserved; unavailable storage or a busy writer retains the goal for retry.

### AI proxy: OpenAI and Claude formats

Use the same host and port as the dashboard, in VS Code or standalone. Enable
**Dashboard API** and use an existing all-operations Manager key, or grant
**aiProxy** to an all-project key. Project-scoped keys cannot use the AI proxy.
The key stays the same when Always Active hands the port between hosts.

| Endpoint | Purpose |
| --- | --- |
| `GET /v1/models` | Discover models available to the active saved account. |
| `GET /v1/models/{id}` | Read one available model. |
| `POST /v1/chat/completions` | OpenAI Chat Completions, including SSE streaming. |
| `POST /v1/responses` | OpenAI Responses, including SSE streaming. |
| `POST /v1/messages` | Claude Messages format, including SSE streaming. |

Set an OpenAI client's base URL to `http://127.0.0.1:39875/v1` and API key to your
Manager key. For a Claude client, use `http://127.0.0.1:39875` and the same key;
`x-api-key` and Bearer authentication are accepted. Discover a model before using
it. Claude format uses the discovered Codex models; it does not add Claude models.

```bash
curl http://127.0.0.1:39875/v1/models -H "Authorization: Bearer <MANAGER_KEY>"
curl http://127.0.0.1:39875/v1/chat/completions \
  -H "Authorization: Bearer <MANAGER_KEY>" -H "Content-Type: application/json" \
  -d '{"model":"<DISCOVERED_MODEL>","messages":[{"role":"user","content":"Hello"}],"stream":true}'
```

Text, image inputs, function tools and tool results are translated. Function calls
are returned to the client and never execute on the host. Unsupported features
return explicit errors. The saved-account backend may reject model-specific
parameters. Responses are not stored as workspace sessions.

Requests use the active saved account and the existing token-renewal opt-in.
Quota/auth rejection can invoke normal Auto Switch, preserving locks, account
ownership, enabled state and session-wait settings. Partial output and uncertain
network failures are never automatically replayed. Revoking a Manager key or
turning Dashboard API off blocks subsequent requests. At most eight requests run
at once; excess requests return HTTP 429. Client disconnect and host shutdown
cancel upstream work. Use HTTPS for access beyond the local machine.

### Offline cache and reconnect

After visiting the browser dashboard online, supported browsers cache its data-free shell and bounded read views. Offline reload shows saved data with a stale/offline indicator. New host state replaces cached views after reconnect. A worker update activates only after its required shell assets are saved; an incomplete update preserves the working worker. Older workers never substitute their cached bundle for an explicitly newer asset version. Browser storage access and available space depend on the browser; a storage failure is visible and leaves an open draft intact.

Switching systems restores recently viewed lists before paint while IndexedDB and the live connection refresh them. This temporary cache holds at most eight lists, each limited to 4 MB, and keeps device identities separate. Saved activity older than five seconds is unverified until live data arrives. Late responses cannot replace newer realtime list updates. Unchanged peer heartbeats do not rebuild native session views; disconnects retain saved content while marking the action route offline.

Browser account read views use separate IndexedDB records for each system, including the active PC. Local cache and draft keys use the stable system ID, so changing the domain host cannot mix PCs. Drafts from earlier builds without a verified owner stay saved and require explicit restoration or system assignment before syncing. Sessions and composer catalogues are cached by owner; only the selected system’s session list and remote accounts stay in the visible application state. Switching systems restores its saved view and immediately requests current data. A missing PC remains selected as offline rather than silently switching to local data. Heartbeats carry a compact session summary; partial summaries cannot delete saved catalogue rows.

New tasks use a focused dialog. Tasks, comments and sessions accept up to 32 files totaling 50 MiB per message, including documents, spreadsheets, archives, images and text/code files. PNG/JPEG/WebP images have previews. Documents and large text uploads are supplied to Codex as private file references rather than binary prompt content. Attachment-only comments are supported. Files are saved on the owning PC in the manager attachments folder; SQLite and board responses retain references and metadata. Contents load on demand for preview/download and when starting a task in Codex. Public links require Files permission to read attachments, plus Comments permission for comment files. Task attachment storage per project is bounded to 64 MiB and 1,024 files. Session file batches use a separate content-addressed folder and survive turn completion. Failed saves keep browser drafts and clean up unreferenced files when their ownership can be verified.

Only **task drafts and comments** enter the durable offline outbox. They use stable IDs and expected revisions; acknowledged writes are removed only after host confirmation. Conflicting edits stay local for review and copying, with an explicit discard option. Unsynced entries are never evicted automatically. The outbox holds up to 100 entries or 8 MiB; ordinary read caches are bounded to 80 records and 24 MiB, with individual browser records limited to 2 MiB.

Session start/resume/stop, terminal commands, file writes/deletes, Git mutations, account changes, API tokens, public links, and host settings require a live connection and are never queued for later execution. Files cached offline are read-only saved views. Cached data does not keep the extension host or Codex running while VS Code is closed.

**Allow auto reset** in an account's menu opts that account into emergency resets even when global Auto Reset is off. Auto Switch must be enabled, and every enabled account eligible on this PC must have fresh, exhausted weekly quota. Among opted-in accounts with usable credits, the largest reserve wins, then the earliest expiry. Disabled/unowned accounts and unconfirmed prior resets cannot be redeemed. This option is local to the PC.


### Diagnostic logs

In **Settings → Data & sync**, enable **Save diagnostic logs** and choose **Log level**: Debug includes detailed decisions, Info records normal operations, Warnings records warnings and errors, and Errors records failures only. The level applies immediately and is shared across local windows. Logging stays off until enabled, and retention remains adjustable from 1 to 30 days.

**Download logs** exports recent redacted JSON in the browser or opens a save dialog in VS Code, including when logging has been turned off. Each download includes at most 1,000 recent records and 512 KiB of record data; a warning and `limited` field identify a partial export. Secret fields and emails are redacted. Operation and trace IDs, host-run IDs, timestamps, durations, recovery counts, and Debug session decisions help connect events across windows and reloads. Slow or unavailable log storage reports a failure without blocking unrelated actions; logging queues remain bounded and report skipped records.

Manual account selection respects your choice: selecting an account with no quota
pauses automatic switching for that Codex home, including automatic reset-credit
redemption. Select an account with available quota to resume. If quota is unknown,
a fresh quota check must verify it before automatic switching can resume.

Daily usage records verified VS Code tokens in SQLite and reads only the selected chart window. Disabled or removed accounts remain in historical totals. Quota changes are recorded separately for the quota graph, with retention and confirmed clearing in Settings → Data & sync. Usage log provides the automatic token-history toggle and check interval; verified token records remain available after disabling or removing accounts. Other-client token usage is not counted. Account colors identify the token bars. Usage requests retain saved data through provider failures, respect retry delays and share guarded token renewal with account details.

The sidebar owns system switching, with a count badge when more than one system is available. Task workspaces place the project selector beside responsive Board/List/Gantt/Calendar tabs. Compact cards show age, available model and recorded runtime below the title; task details retain the full metadata. The conversation header keeps title and project together, and welcome/new-chat screens keep workspace tools closed. Search filters grouped sessions as well as top-level tasks. Overview contains environment metadata; Activities presents a focused timeline. The Agents tab keeps the main model and subagent transcripts inside the task, using the same panel as the workspace sidebar. The all-account quota refresh cadence remains independent of optional pre-switch safety refreshes.
