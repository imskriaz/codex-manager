# Codex Manager

One dashboard for Codex, Claude Code, and Antigravity. Manage saved accounts and quotas, recover interrupted sessions, and work in projects on this PC or a connected PC.

**[Quick start](#quick-start)** · **[Watch the narrated demo (MP4)](media/docs-walkthrough.mp4)** · [MCP](#mcp-and-delegation) · [API](#dashboard-api-and-model-proxy)

![Account Center showing two saved accounts each for ChatGPT, Claude, and Antigravity](media/docs-dashboard.png)

*The video and screenshots use demo accounts and projects.*

## Quick start

### Standalone

Install [Node.js](https://nodejs.org/) 22.13 or newer. Download the `.tgz` from [GitHub Releases](https://github.com/imskriaz/codex-manager/releases), then run these commands from the download directory with the version in the filename.

```sh
npm install -g ./codex-manager-<version>.tgz
codex-manager --background
```

Open [the local dashboard](http://127.0.0.1:39875). To update, install the new package and run `codex-manager --restart`. Use the same data directory. On Windows, use **Start with Windows** if Manager should start at sign-in.

### VS Code

Requires VS Code 1.106 or newer. Install from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=imskriaz.codex-manager), or download the `.vsix` and run `code --install-extension ./codex-manager-<version>.vsix --force`. Open the Codex Manager dashboard. **Always Active** can hand off to the standalone Node.js host when VS Code closes.

### Manager updates

Open **Settings → Updates** to see the installed version and the latest stable GitHub release notes. Check manually or enable **Automatic updates** separately for each host. With automatic updates enabled, Manager checks every six hours when idle and verifies the package against GitHub’s SHA-256 digest. Standalone stages the new build with Node.js, npm and tar, then restarts on the same port. VS Code installs the VSIX and activates it when you reload the window.

<details>
<summary>Run from source</summary>

```sh
git clone https://github.com/imskriaz/codex-manager.git
cd codex-manager
npm ci
npm run compile
npm start -- --background
```

After pulling source updates, apply them to a running host with `npm run standalone:update`. Restart an already compiled checkout with `npm run standalone:restart`.

</details>

### Start your first session

1. Open **Settings → Workspace → Session modules** and enable the providers you use.
2. Add or import an account. Codex can import the current ChatGPT login. Claude Code uses its native login. Antigravity uses the installed `agy` CLI and its Google login.
3. Open **Workspace**, select a project and model, then send a message. Use the session list to reopen, steer, stop, or review work. Goals, child sessions, approval requests, and artifacts appear with the conversation when available.

<details>
<summary>See the provider module settings</summary>

![Session module settings for Codex, Claude Code, and Antigravity](media/docs-providers.png)

</details>

## Workspace

![Project workspace with a session conversation and the source editor open to a project file](media/docs-workspace.png)

The **Workspace tools** icon in the conversation header opens the right sidebar in both the browser and VS Code.
Open **Info** to see the selected session’s artifacts, file access, and Auto approve setting. Auto approve starts On for new Antigravity sessions. Switch it off to review tool permissions as they arrive. Use the workspace menu to open **Artifacts Manager**, **Queue Manager**, and privacy controls.

<details>
<summary>See session artifacts and approval settings</summary>

![Workspace Info with session artifacts and the Auto approve setting](media/docs-info.png)

</details>

<details>
<summary>See the VS Code Workspace view</summary>

![VS Code Workspace view with the header toggle and right-side file editor](media/docs-vscode.png)

</details>

<details>
<summary>Projects, tasks, and workspace tools</summary>

Use the **Project task board** to track work and share projects with collaborators. Open the workspace tools to edit files, inspect Git changes, work with GitHub, run a project terminal, or open a browser tab for interactive work and automation. The Chrome side panel can inspect and act on a tab you grant access to. See the [Chrome extension installation instructions](chrome-extension/README.md).

![Project task board with planned, running, and completed work](media/docs-board.png)

![Git panel showing working tree changes and staging controls beside the session](media/docs-git.png)

![Development browser showing a demo release page beside the session](media/docs-browser.png)

</details>

## Accounts, quotas, and recovery

Use **Add account** in Account Center to save multiple logins for each provider or add API accounts. The dashboard above shows two saved accounts each for ChatGPT, Claude, and Antigravity. Cards show quota, account health, and the active login. Use **Switch** to change a provider's native CLI login after its running turns finish.

Enable **Auto Switch** to choose an eligible account if the active one is disabled or out of quota. Enable **Auto Resume** to continue eligible interrupted work. Stopping or pausing a session prevents automatic continuation. Quota recovery tries saved alternatives on Claude and Antigravity, and provider handoff follows the order **Codex → Claude → Antigravity** when an enabled provider has an eligible model.

<details>
<summary>Native sign-in, switching, and recovery settings</summary>

For Claude or Antigravity, choose the provider's sign-in option under **Add account**, create the sign-in link, open it, and paste the returned code. The browser uses its current login. To add another account, switch the browser account or open the link in a private window. Saving multiple Antigravity logins requires Windows.

**Unload** signs the native CLI out and keeps the saved account disabled until you switch to it again. To remove the active account, unload it or switch first. Claude quota can refresh for every saved login. Antigravity reports quota for its active login. Provider credentials stay in local storage and are excluded from encrypted sync.

![Automation settings for quota switching and session recovery](media/docs-settings.png)

</details>

## Connected PCs and mobile

Select a connected PC from the **System** picker to open its projects and sessions. Open **Settings → Connections → Sync & claim** to configure encrypted sync and account reservations across PCs. See the [operations guide](OPERATIONS.md) for host and storage details.

The browser dashboard adapts to phones and can be installed as a PWA. Saved views remain available offline, and connection status shows when live actions can resume.

<details>
<summary>See connected-PC and mobile views</summary>

![Workspace with the Build laptop selected and its remote session open](media/docs-remote.png)

![Sync and claim settings for connected PCs](media/docs-sync.png)

<img src="media/docs-mobile.png" width="300" alt="Account dashboard on a phone">
<img src="media/docs-session-mobile.png" width="300" alt="Session conversation and composer on a phone">

</details>

## MCP and delegation

With Manager running, register its local MCP server for Claude Code, Codex, and Antigravity. Use the same Windows account and Manager data directory for the host and MCP client. The local transport requires no API token.

```sh
npm run mcp:setup           # all detected clients
npm run mcp:setup -- claude # Claude Code only
```

Use **Codex Manager: Set Up MCP** in VS Code, or enable `codexManager.mcpAutoSetupEnabled` to register on startup. Open a new client session after setup. In Claude Code, use `/mcp` or `claude mcp get codex-manager` to check the connection.

If you use Claude Desktop on Windows and Manager cannot find Claude Code, set `CLAUDE_CLI_PATH` to the full path of its bundled Claude Code executable before running setup.

```powershell
$env:CLAUDE_CLI_PATH = 'C:\path\to\claude.exe'
npm run mcp:setup -- claude
& $env:CLAUDE_CLI_PATH mcp get codex-manager
```

| Tools | What they do |
| --- | --- |
| `delegate_to_codex`, `delegate_to_claude`, `delegate_to_antigravity` | Start child work with a project, model, effort, and sandbox. |
| `manager_session`, `manager_coordination` | List models, read or wait for sessions, send or steer work, and coordinate sessions. |
| `manager_state`, `manager_schema`, `manager_action`, `manager_setting` | Read Manager state, discover actions and their inputs, run actions, and update settings. |
| `manager_workspace`, `manager_browser`, `manager_session_artifact` | Control workspace panels and browser tabs or share deliverables. |

For read-only delegation, explicitly set `sandboxMode` to `read-only`. Use the returned session ID with `manager_session` and operation `wait`. A timed-out wait or a quota-limited session can return `finished: false`. Quota details include the affected model and the shared availability of eligible accounts. See the [MCP and API control guide](docs/ai-control.md).

<details>
<summary>See the project terminal and MCP connection check</summary>

![Project terminal checking the user-scoped Codex Manager MCP connection in Claude Code](media/docs-terminal.png)

</details>

<details>
<summary>Windows sandbox error 1385</summary>

If Codex reports `CreateProcessWithLogonW failed: 1385`, check the Windows logon rights for the sandbox accounts. In `secpol.msc`, open **Local Policies → User Rights Assignment**. Check that **Allow log on locally** includes `Users` and that **Deny log on locally** excludes `CodexSandboxOffline`, `CodexSandboxOnline`, and `Users`. On a managed PC, ask the administrator to review the policy.

</details>

## Dashboard API and model proxy

Enable **Dashboard API**, open **API access**, and create a scoped key. Send it as `Authorization: Bearer <MANAGER_KEY>`.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/state`, `GET /api/schema` | Read permitted state and list permitted actions. |
| `POST /api/message` | Run a permitted dashboard action. |
| `GET /v1/models` | Discover proxy models. |
| `POST /v1/chat/completions`, `POST /v1/messages` | Send OpenAI-compatible or Claude Messages-compatible requests. |

Proxy function calls are returned to the client for execution. See the [API guide](docs/ai-control.md).

<details>
<summary>See API access and key scopes</summary>

![API access showing scoped keys and endpoint options](media/docs-api.png)

</details>

## Troubleshooting and development

Use **Settings → Data & logs → System log** to inspect diagnostics. The [operations guide](OPERATIONS.md) covers backups, maintenance, and host recovery.

Run `npm run compile` to type-check and build the extension and dashboard, then `npm test`.

Codex Manager is an independent community project. See the [changelog](CHANGELOG.md) for release history.
