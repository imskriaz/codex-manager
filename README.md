# Codex Manager

Run Codex, Claude, and Antigravity sessions from a standalone Node.js host or VS Code, with accounts, quotas, recovery, projects, files, Git, terminals, browser tools, and connected PCs.

Codex Manager is an independent community project.

[Marketplace](https://marketplace.visualstudio.com/items?itemName=imskriaz.codex-manager) / [Releases](https://github.com/imskriaz/codex-manager/releases) / [Changelog](CHANGELOG.md)

## Included

- Codex, Claude Code, and Antigravity session modules with live model discovery.
- Native and API accounts, account switching, quota tracking, Auto Switch, and Auto Resume.
- Provider handoff between Codex, Claude, and Antigravity.
- Several saved accounts each for ChatGPT, Claude and Antigravity, with the same cards, switching and bulk actions.
- Claude and Antigravity can delegate child work through Manager MCP to Codex, Hydrogen, or Helium models.
- Projects, tasks, files, Git, terminals, browser automation, connected PCs, API access, and encrypted sync.
- Responsive browser dashboard, PWA support, offline saved views, and compact connection recovery.

## Install

### Standalone

Requires Node.js 22.13 or newer.

```sh
npm install -g ./codex-manager-<version>.tgz
codex-manager --background
```

Open `http://127.0.0.1:39875`.

Use **Settings > Workspace > Session modules** to enable the providers you need. Antigravity uses the installed `agy` CLI and its native Google login. Claude uses its native Claude Code login. Codex can import the current signed-in credentials.

Update a running standalone host:

```sh
npm install -g ./codex-manager-<version>.tgz
codex-manager --restart
```

### VS Code

Requires VS Code 1.106 or newer.

```sh
code --install-extension ./codex-manager-<version>.vsix --force
```

Open the Codex Manager dashboard and enable the required session modules. **Always Active** can hand off to the standalone Node.js host when VS Code closes.

### From source

```sh
git clone https://github.com/imskriaz/codex-manager.git
cd codex-manager
npm ci
npm run compile
npm start -- --background
```

For an already compiled checkout:

```sh
npm run standalone:restart
```

## Accounts and recovery

Enable **Auto Switch** and **Auto Resume** to recover eligible interrupted work. Manager verifies ownership, quota, permissions, completion, and account state before continuing. Explicit Stop or Pause prevents automatic continuation.

Quota recovery uses the fixed provider order **Codex -> Claude -> Antigravity** when the current provider cannot continue and another enabled provider has an eligible model. Claude and Antigravity first try their other saved accounts.

### Claude and Antigravity accounts

Choose **Add account > Sign in with Claude** or **Sign in with Antigravity**, create the link, open it, and paste the code the page shows. The page uses the account your browser is already signed in to; to add another, switch account there or open the copied link in a private window. Manager also lists the login each CLI already uses. Signing in to another Claude account does not affect the active one. Antigravity keeps one login per Windows user, so Manager saves it, signs in to the new account, then puts the previous login back; saved Antigravity accounts need Windows.

Each provider's CLI has one active login. **Switch** saves it and writes the chosen account's login in its place, so the CLI, and any other app that uses that login, moves to that account too. Wait for the provider's running turns to finish first. With Auto Switch on, a new turn leaves an account that is disabled or out of quota: starred accounts go first, then the one with the most quota left.

Logins are stored in Manager's local database, as ChatGPT logins are, and are not included in encrypted sync. Claude quota refreshes for every saved account. Antigravity reports quota only for the active login. To remove the active account, unload it or switch to another first. **Unload** signs the provider's CLI out, keeps the login saved, and disables the account until you switch to it again. Models are hidden when all of a provider's accounts are disabled.

## MCP and delegation

Manager includes an MCP server, `codex-manager-mcp`, for Claude Code, Codex and Antigravity. It talks to the running host on this PC and needs no API token.

On Windows, run Manager and the MCP client under the same Windows account and point both at the same Manager storage folder. Use **Start with Windows** for sign-in startup under that account.

Register it in every installed client:

```sh
npm run mcp:setup
```

Add `claude`, `codex` or `antigravity` after `--` to choose one, for example `npm run mcp:setup -- claude`. The command is safe to repeat. It refreshes entries Manager created and leaves entries you manage, or have disabled, unchanged. In VS Code, run **Codex Manager: Set Up MCP** instead, or enable `codexManager.mcpAutoSetupEnabled` to keep the entries current at every start. Open a new session in the client to load the server.

| Tool | Purpose |
| --- | --- |
| `delegate_to_codex`, `delegate_to_claude`, `delegate_to_antigravity` | Start a child session with a project, model, effort and sandbox. |
| `manager_session` | List sessions and models, then read, wait, send, steer, stop, answer requests, rename, fork, archive or delete. |
| `manager_schema` | Look up every permitted action, its exact payload, and the setting keys. |
| `manager_action` | Run any permitted action: accounts, usage, projects, files, Git, GitHub, terminal, tasks, sync, backup and maintenance. |
| `manager_state`, `manager_setting` | Read state and change settings. |
| `manager_coordination`, `manager_workspace`, `manager_browser`, `manager_session_artifact` | Coordinate sessions, control visible workspace panels and browser tabs, and share deliverables. |

Start a read-only worker, then wait for its answer:

```json
{"tool": "delegate_to_codex", "arguments": {"projectPath": "C:/Projects/example", "prompt": "Read package.json and report the version.", "model": "gpt-6.2-sol", "reasoningEffort": "low", "sandboxMode": "read-only"}}
{"tool": "manager_session", "arguments": {"operation": "wait", "sessionId": "<cliSession.id>"}}
```

When a session reaches a usage limit, `manager_session` returns `quotaLimit` and `finished: false`. Tell the user which session and model are affected and whether recovery is underway. `quotaLimit.availability` reports the combined availability of other enabled accounts in the same provider lane. It says whether another account has quota now or is expected back by `availableAt`, in Unix seconds. Never present the rejected account's own reset as shared availability. Keep the session ID so you can check the same work again. Let the user decide whether to wait or change the model, account, or recovery settings.

`sandboxMode` is `read-only`, `workspace-write` or `danger-full-access`. It applies to every later turn. Without it the child has full access to this PC. `wait` returns `finished: false` when its time runs out; call it again to keep waiting.

On Windows, Codex runs `read-only` and `workspace-write` commands through its own sandbox. If they fail with `CreateProcessWithLogonW failed: 1385`, Windows policy is blocking the sandbox account. As an administrator, open `secpol.msc`, then **Local Policies > User Rights Assignment**. Make sure **Allow log on locally** includes `Users`, and **Deny log on locally** does not list `CodexSandboxOffline`, `CodexSandboxOnline`, `CodexSandboxUsers` or `Users`.

## API

Enable **Dashboard API** and create a scoped key.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/state` | Read permitted dashboard state. |
| `GET /api/schema` | List permitted actions. |
| `POST /api/message` | Run a permitted Manager action. |
| `GET /v1/models` | Discover proxy models. |
| `POST /v1/chat/completions` | OpenAI-compatible requests. |
| `POST /v1/messages` | Claude Messages-compatible requests. |

Use `Authorization: Bearer <MANAGER_KEY>`. Proxy function calls are returned to the client and are not executed automatically.

## Development checks

```sh
npm run typecheck:webview
npx tsc -p ./ --noEmit
npm run compile
npm test
```

Credentials remain in host-side storage. Keep the same data directory when updating a running installation.
