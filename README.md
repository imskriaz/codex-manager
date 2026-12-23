# Codex Manager

Run Codex, Claude, and Antigravity sessions from a standalone Node.js host or VS Code, with accounts, quotas, recovery, projects, files, Git, terminals, browser tools, and connected PCs.

Codex Manager is an independent community project.

[Marketplace](https://marketplace.visualstudio.com/items?itemName=imskriaz.codex-manager) / [Releases](https://github.com/imskriaz/codex-manager/releases) / [Changelog](CHANGELOG.md)

## Included

- Codex, Claude Code, and Antigravity session modules with live model discovery.
- Native and API accounts, account switching, quota tracking, Auto Switch, and Auto Resume.
- Provider handoff between Codex, Claude, and Antigravity.
- Claude and Antigravity cards share the saved-account layout with provider-specific colors.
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

Quota recovery uses the fixed provider order **Codex -> Claude -> Antigravity** when the current provider cannot continue and another enabled provider has an eligible model.

Native Antigravity and Claude logins expose one active native identity each. Change those identities through `agy logout`/`agy login` or Claude Code’s login flow.

## MCP and delegation

Enable `codexManager.mcpAutoSetupEnabled` or run **Codex Manager: Set Up MCP**. The packaged `codex-manager-mcp` server exposes Manager actions and delegation tools.

Claude and Antigravity can use:

- `delegate_to_codex`
- `delegate_to_antigravity` with models such as `antigravity/gemini-4-hydrogen-medium` or `antigravity/gemini-helium-medium`

Use `manager_action` to read the child session messages after delegation.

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