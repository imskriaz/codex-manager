# Codex Manager

**Run a Codex and Claude workspace as a standalone app or a VS Code extension, and manage connected PCs from your browser.**

Work with sessions, goals, accounts, quota, project tasks, files, Git, terminals, and browser tools from desktop or mobile. The Node.js host works without VS Code. **Always Active** can keep the same dashboard running after VS Code closes.

Codex Manager is an independent community project, not an official OpenAI or Anthropic product.

[Marketplace](https://marketplace.visualstudio.com/items?itemName=imskriaz.codex-manager) · [GitHub releases](https://github.com/imskriaz/codex-manager/releases) · [Changelog](CHANGELOG.md)

## Features

| Area | Included |
| --- | --- |
| Hosting | Standalone Node.js, VS Code integration, shared local storage and dashboard port, background launch, Always Active handoff, authenticated restart, and system-startup setup. |
| Accounts | ChatGPT OAuth, API-key accounts, current-login import, JSON import/export, backups, reconnect, account details, tags, search, filters, enablement, and priority selection. |
| Quota and usage | Quota windows and reset times, scheduled refresh, usage charts, capacity/overload history, account reset credits, and separate retention/clear controls. Verified VS Code token history remains after account removal. |
| Automation | Manual and quota-based account switching, session-aware switching guards, capacity tags and recovery, per-account token renewal, Auto Resume, goal continuation, and session queues. |
| Codex and Claude | Independently enabled runtimes, runtime installation/update checks, live model discovery, model/effort selection, and access controls. Provider sign-in is required. |
| Conversations | Start, follow, steer, stop, rename, fork, archive, and delete supported conversations; inspect paged history, tool activity, files, goals, and child agents. Actions follow the session's verified owner. |
| Approvals | In-session command, file, permission, and question prompts. Untrusted or changed Codex hooks follow the session’s Auto approve setting before private turns. |
| Project tasks | Board, List, Gantt, and Calendar views; ideas, tasks, session subtasks, comments, attachments, priorities, activities, recorded running time, and file/change review. |
| Workspace tools | Project/file browsing, text editing, previews/downloads, Git diffs, Reviews, Agents, system/session/repository information, and project-specific tool state. |
| Terminals and browser | Host-owned terminals with reconnectable output, control handoff, resize, search, and split views; shared browser pages with screenshots, feedback, and debugging tools. Availability depends on the host/runtime. |
| Git and GitHub | Stage, commit, fetch, pull, push, branches, merges and stashes; GitHub pull requests, reviews, issues, checks, workflows, and releases through the host's authentication. |
| Connected PCs | Authenticated cross-system dashboards, remote sessions and workspaces, encrypted account synchronization, account ownership claims, and optional VS Code Settings Sync. |
| Sharing and artifacts | Read-only conversation links, project links with feature permissions and optional embedding, uploaded artifacts, expiration, and revocation. Shared links do not grant account or terminal administration. |
| User Workspace | Separate user projects and assistant conversations, hosted files or browser-connected local folders, document/spreadsheet/presentation/PDF tools, memory, schedules, sources, and optional external services. Team administration controls users, access, and quotas. |
| API and MCP | Named API keys with operation/project scopes, an action explorer and request tester, local MCP tools, and OpenAI/Claude-format AI proxy endpoints. |
| Browser app | Responsive desktop/mobile views, installable PWA, browser notifications, optional email notifications, floating workspace, saved read views, and offline task/comment drafts. |
| Privacy and diagnostics | Account masking, redacted diagnostic exports, configurable logs, bounded caches, storage maintenance, and visible action outcomes. Credentials stay in host-side storage. |

Enable the optional modules you need in Settings. A running, connected host is required for live actions, automation, remote access, and scheduled work.

## Screenshots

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

## Install and start

### Standalone — no VS Code required

Install Node.js **22.13 or newer**. Download the standalone `.tgz` for the version you want from GitHub Releases when that release provides one, then run:

```sh
npm install -g ./codex-manager-<version>.tgz
codex-manager --background
```

Open **http://127.0.0.1:39875**. Use **Add Account** and **Settings → Workspace → Session modules** to configure and sign in to the runtimes you need. Codex and Claude executables are separate from Manager; module setup can discover or install a supported runtime. Existing signed-in Codex credentials can be imported. Use `codex-manager --version` to check the installed Manager version.

To update a packaged installation:

```sh
npm install -g ./codex-manager-<version>.tgz
codex-manager --restart
```

### VS Code extension

Requires VS Code **1.106 or newer**. Install **Codex Manager** from the Marketplace, or download a release VSIX and use **Extensions: Install from VSIX…**:

```sh
code --install-extension ./codex-manager-<version>.vsix --force
```

Open the Codex Manager dashboard or run **Codex Manager: Show Quota Summary** from the Command Palette. Add an account or choose **Import Current auth.json**, then enable the desired session modules. Search the Command Palette for `Codex Manager` to find account, quota, recovery, workspace, and diagnostic commands.

Enable **Always Active** to hand off to Node.js when VS Code closes. **Start with system** separately configures automatic startup. Windows boot-task registration may require administrator access; macOS uses a user LaunchAgent. Keep the registered Node.js and installation paths available.

On Windows, use **Codex Manager: Open Connected ChatGPT Desktop** or `codex-manager open-desktop` to attach Manager to the official desktop app. Open the same local Codex conversation in both apps to follow or steer a supported running turn. ChatGPT cloud conversations stay in ChatGPT.

### Run from source

```sh
git clone https://github.com/imskriaz/codex-manager.git
cd codex-manager
npm ci
npm run compile
npm start -- --background
```

On Windows PowerShell, use `npm.cmd` if script-execution policy blocks `npm`. Open the loopback URL above. To update a checkout and its running standalone host:

```sh
git pull --ff-only
npm run standalone:update
```

Use `npm run standalone:restart` for an already compiled checkout. `--data-dir <path>` selects different Manager storage; `--config <path>` uses an existing host configuration; `--port <number>` changes the selected port. Retain the same data directory when updating. VS Code and standalone share local storage and the configured port by default; a competing host does not silently start on another port.

Updates stage a candidate and preflight startup before handoff. A verified compatible prior build can be restored after candidate failure. Legacy hosts may lack a verified rollback build. If startup or ownership cannot be confirmed, inspect the reported error before retrying.

## Connect browsers and other PCs

1. Start Manager on each PC, as standalone or inside VS Code.
2. Enable **Web Dashboard**, set the shared **Password**, and use the generated master username shown in local Settings. Team users sign in with their assigned email and password.
3. For access beyond localhost, configure HTTPS through your tunnel or reverse proxy. Cloudflare Tunnel can forward to `http://127.0.0.1:39875`.
4. Enable **WS Cross System** and configure the shared HTTPS dashboard address/password on the PCs you want to connect. Select a system in the browser sidebar before working on its projects or accounts.

Cross-system access and encrypted account sync are separate settings. Known foreign ownership and stale revisions still block conflicting writes. A disconnected system retains saved views; pending remote actions are not replayed on a different PC. VS Code Settings Sync requires VS Code and its own sign-in.

Choose **Install app** for the PWA or **Keep on top** for a floating workspace where supported. Notifications require browser/OS permission and a running host; HTTPS or localhost is required for supported secure browser features. Notification delivery can be tested in Settings.

## Sessions, recovery, and account safety

Manual switches prioritize your latest selection and preserve required credential checks. An expired login needs successful renewal. Optional profile details load in the background; use **Resync Account Info** for an explicit refresh.

Enable **Auto Switch** and **Auto Resume** for eligible interrupted work. Recovery rechecks ownership, completion, goals, and saved permissions. Completed work stays completed. Explicit Stop or goal Pause suppresses automatic continuation. An uncertain send stays held for review instead of being sent twice. **Wait for running sessions** can defer automatic switching until all verified local turns finish.

Capacity history shows reconnect observations and terminal failures. Only confirmed terminal capacity failures count toward automatic Capacity tags and account switches. Capacity switching respects **Wait for running sessions**.

After a confirmed failed turn with a stream HTTP 429, Manager waits at least five seconds before an eligible Auto Resume continuation, up to four attempts. Longer verified provider deadlines take priority; unknown retry advice or an unconfirmed send holds recovery for review. Codex controls its own in-turn “Reconnecting” attempts; Manager does not change those internal delays. Model changes recorded in native turn contexts also appear in the conversation timeline.

Use **Copy link** or **Open in browser** in the conversation menu for a browser URL, including when working in the VS Code webview. A loopback link opens on the same PC; cross-PC access still requires the configured browser connection and permissions.

### Standalone quota-recovery pilot

The optional `codexManager.standaloneQuotaFastResume` machine setting defaults off. It requires a dedicated existing Codex home different from the default `~/.codex`: set **both** `CODEX_HOME` and `CODEX_MANAGER_STANDALONE_QUOTA_HOME` to that same absolute directory, reserved for this standalone host. Desktop, VS Code, and other Codex processes must use another home. Enable Auto Switch and Auto Resume.

At the configured quota-warning threshold, Manager checks a backup account without interrupting the current turn. It prefers a backup with both usable credentials and a matching quota check. Only original standalone-created conversations and quota-failed turns dispatched by that host qualify for this path. Switching and continuation require verified replacement credentials, matching permissions, and confirmed writer release. Missing or ambiguous evidence keeps recovery on hold. Imported Desktop/VS Code originals do not enter this fast path.

### Approvals and hooks

Review forwarded command, file, or permission requests in the conversation. Questions support suggested choices and custom answers. With **Auto approve** on, Manager approves eligible hooks for the session automatically. With it off, approve or decline each hook. Manager verifies the source and hash and saves trust for that exact hook in the host’s Codex configuration. SessionStart hooks apply when the session next starts. Requests owned by an official runtime that are not forwarded must be answered there.

## Projects, files, and sharing

Use the project selector to add an existing project or open its task board. Custom tasks can contain session subtasks. Moving a task between stages changes its classification; it does not itself start or stop a session. Open task details for Activities, Files, and Changes.

The workspace tools operate on the selected host/project and preserve file versions and path boundaries. Git/GitHub writes retain confirmations and stale-view checks. Terminal input is live and is not replayed after uncertain delivery. Browser tools are available from **+ → Browser** and through MCP, with visible pages, screenshots, feedback, and page revision checks.

**User Workspace** is separate from host project tools. Add a hosted project or connect a local folder from a supported Chrome/Edge browser over HTTPS or localhost. The browser must stay open with folder permission for local reads and writes. Choose Read only, Write, or Full access; Full includes deletion inside the selected root. Document and large-file operations have their own configured limits. Optional rendering, search, or execution services must be configured before the features that depend on them can run.

Share a conversation for read-only access, or share a project with separate permissions for activities, files, changes, comments, and ideas. Embedding is opt-in. Anyone holding a public link can use its granted permissions until it expires or is revoked. Review those permissions before sharing private content.

## API, AI proxy, and MCP

Codex workspace turns run through OpenAI's [Codex App Server](https://developers.openai.com/codex/app-server/). Private App Server connections use the compatibility client name and title `openai.chatgpt` with version `26.1209.32027`. OAuth, account and quota lookups, API-key connection checks, and the optional AI proxy use separate HTTPS requests with the same client name where a client label is set.

Enable **Dashboard API**, then create a named key with the required operation and project scope. Keys can be edited and revoked. **Explorer** lists permitted actions; **Test** sends a request once. Preserve action confirmations and verify current state before retrying a timed-out write.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/state` | Dashboard state, filtered to the key's granted project scope. |
| `GET /api/schema` | The key's permitted action catalogue. |
| `POST /api/message` | Run a permitted Manager action or setting change. |
| `GET /v1/models`, `GET /v1/models/{id}` | Discover available proxy models. |
| `POST /v1/chat/completions`, `POST /v1/responses` | OpenAI-format requests and SSE streaming. |
| `POST /v1/messages` | Claude Messages format using the discovered Codex backend models. |

Authenticate with `Authorization: Bearer <MANAGER_KEY>`. The AI proxy needs an all-project key granting **aiProxy**; a project-scoped key cannot use it. An OpenAI client uses base URL `http://127.0.0.1:39875/v1`; Claude-format clients use `http://127.0.0.1:39875` and may use `x-api-key`. Discover models first. Function calls are returned to the client, not executed by the proxy. Partial responses and uncertain network failures are not automatically replayed. Proxy responses are separate from workspace conversations.

Automatic local MCP setup is opt-in through `codexManager.mcpAutoSetupEnabled`; in VS Code, **Codex Manager: Set Up MCP** also runs setup explicitly. Local setup uses the installed Codex CLI and a host-local transport without an API token. The packaged `codex-manager-mcp` command exposes Manager actions, browser tools, and workspace terminals. A custom HTTP-connected MCP process uses `CODEX_MANAGER_URL` and a scoped `CODEX_MANAGER_TOKEN`; keep keys out of prompts and repositories.

## Offline data, logs, and backups

After an online visit, the browser can show bounded saved read views and keep task/comment drafts offline. Conflicting drafts stay available for review. Session starts, account changes, file writes, Git mutations, terminal input, and administration require a live authenticated host and are not queued for offline replay. An offline browser cache does not keep Codex or the host running.

**Settings → Data & logs** controls usage recording, System Log, and History & backups. Capacity history has its own retention and confirmed Clear action, separate from diagnostic logs and quota graphs. Log downloads are redacted and size-bounded. Background maintenance handles supported expired caches and unreferenced temporary files; it preserves unresolved recovery.

For Auto Switch or Auto Resume issues, enable **System Log** and set its recording level to **Debug** before reproducing the issue. In the log entry details, check the trigger, matched rules, runtime, delay reason, and outcome. Match `traceId` across related events in one host run, and match `sessionRef` across an extension-host reload. `durationMs` shows elapsed time. Export the System Log to inspect or share the full records.

Export accounts/settings/backups before moving PCs. Account credentials and settings use shared host-side storage rather than an extension-version folder. Removing an account deletes its saved credentials while retaining verified historical usage. The active native Codex login can be imported again automatically; removing a Manager entry is not the same as signing out of Codex.

## Troubleshooting

- **No models or sessions:** enable the provider module, complete sign-in on the host, and check the selected runtime in **Settings → System → Runtime**.
- **Standalone misses migrated accounts:** activate the updated VS Code extension once so older credentials can migrate, then use the same Manager data directory.
- **Browser cannot connect:** check the running host, configured port, HTTPS route, username/password, and selected system. Only one host may own a port.
- **Recovery is held:** inspect the original conversation and pending approval or ownership warning before retrying. Do not assume an unconfirmed send failed.
- **A remote write timed out:** inspect the target's state before repeating it. Reconnection does not authorize a duplicate action.
- **Profile or quota is unavailable:** saved local details remain usable. Try an explicit refresh and inspect redacted diagnostic logs for the reported error.

## Development and contributions

Use `npm test` for regression tests and `npm run verify` for lint/type checks. `npm run package` builds a VSIX; standalone distribution uses `npm pack` after compilation. Test packaged runtimes before distribution. Bug reports and pull requests are welcome on [GitHub](https://github.com/imskriaz/codex-manager).

## License

[MIT](LICENSE).
