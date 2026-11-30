import {MobileSectionPicker} from './mobileSectionPicker';
import { CLAUDE_PROXY_MODELS, CLAUDE_PROXY_MODEL_OVERRIDES, claudeProxyContextConfig, claudeProxyModelName, DEFAULT_CLAUDE_PROXY_CONTEXT_WINDOW, MAX_CLAUDE_PROXY_CONTEXT_WINDOW, MIN_CLAUDE_PROXY_CONTEXT_WINDOW, type ClaudeProxyContextWindows, type ClaudeProxyMapping, type SaveClaudeProxyMapping } from "../../src/domain/dashboard/apiProxy";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { handleTabKeyDown, ModalShell } from "./primitives";
import { CopyIcon, renderRefreshIcon } from "./icons";
import { apiTokenProjects, type DashboardApiToken } from "../../src/domain/dashboard/apiActions";
import {
  mapClaudeModels,
  claudeContextWindowDraft,
  readClaudeContextWindowDraft,
  MODEL_PLACEHOLDER,
  type ApiProxyModel
} from "./apiProxyModelMapping";

const NO_MODELS: ApiProxyModel[] = [];

export type ApiProxyKeyAccess = {
  tokens: DashboardApiToken[];
  token?: string;
  tokenId?: string;
  enabled: boolean;
  pending: boolean;
  loading?: boolean;
  uncertain?: boolean;
  error?: string;
  onCreate: (name: string) => void;
  onLoad: (id: string) => void;
  onRefresh: () => void;
  onNotice: (message: string, level?: 'info' | 'warning') => void;
};

export function ApiProxyConnection(props: {
  open: boolean;
  baseUrl?: string;
  models?: ApiProxyModel[];
  modelsWarning?: string;
  mapping?: ClaudeProxyMapping;
  contextWindows?: ClaudeProxyContextWindows;
  adaptiveEffort?: string;
  onSaveMapping?: SaveClaudeProxyMapping;
  keyAccess: ApiProxyKeyAccess;
  onClose: () => void;
}) {
  const [client, setClient] = useState<"codex" | "claude">("claude");
  const [selectedId, setSelectedId] = useState("");
  const [waiting, setWaiting] = useState(false);
  const models = props.models ?? NO_MODELS;
  const initial = mapClaudeModels([]);
  const [claudeMapping, setClaudeMapping] = useState<ClaudeProxyMapping>({ opus: initial.opus, sonnet: initial.sonnet, haiku: initial.haiku, fable: initial.fable });
  const [customModels, setCustomModels] = useState<Record<string, boolean>>({});
  const [adaptiveEffort, setAdaptiveEffort] = useState(props.adaptiveEffort ?? "high");
  const [contextDraft, setContextDraft] = useState(() => claudeContextWindowDraft(props.contextWindows));
  const savedContextKey = JSON.stringify(props.contextWindows);
  useEffect(() => setContextDraft(claudeContextWindowDraft(props.contextWindows)), [savedContextKey]);
  useEffect(() => setAdaptiveEffort(props.adaptiveEffort ?? "high"), [props.adaptiveEffort]);
  const savedMappingKey = JSON.stringify(props.mapping);
  useEffect(() => { if (props.mapping) setClaudeMapping(props.mapping); }, [savedMappingKey]);
  const creating = useRef(false);
  const attemptedKey = useRef('');
  const keyAccess = props.keyAccess;
  const proxyKeys = keyAccess.tokens.filter(
    (token) =>
      !apiTokenProjects(token).length && (token.permissions.includes("aiProxy") || token.permissions.includes("*"))
  );
  const selectedKey = proxyKeys.find((token) => token.id === selectedId);
  useEffect(() => {
    if (!props.open) {
      setWaiting(false);
      creating.current = false;
      attemptedKey.current = '';
      return;
    }
    if (
      creating.current &&
      keyAccess.tokenId &&
      proxyKeys.some((token) => token.id === keyAccess.tokenId) &&
      keyAccess.token
    ) {
      setSelectedId(keyAccess.tokenId);
      setWaiting(false);
      creating.current = false;
      keyAccess.onNotice("Proxy key created. Copy its configuration now.");
    } else if (!proxyKeys.some((token) => token.id === selectedId)) {
      setSelectedId(proxyKeys[0]?.id ?? "");
    }
    if (creating.current && !keyAccess.pending && keyAccess.token && proxyKeys.length && !keyAccess.tokenId) {
      setWaiting(false);
      creating.current = false;
      keyAccess.onNotice(
        "The host did not identify the created key. Refresh keys and select it again.", 'warning'
      );
    }
    if ((keyAccess.error || keyAccess.uncertain) && !keyAccess.pending) {
      setWaiting(false);
      creating.current = false;
    }
  }, [
    props.open,
    keyAccess.tokens,
    keyAccess.tokenId,
    keyAccess.token,
    keyAccess.pending,
    keyAccess.error,
    keyAccess.uncertain,
    selectedId
  ]);
  const freshKey = selectedKey && selectedId === keyAccess.tokenId ? keyAccess.token : undefined;
  const keyValue = freshKey || "YOUR_MANAGER_API_KEY";
  const launchCommand = "$env:MANAGER_API_KEY = '" + keyValue.replaceAll("'", "''") + "'\ncodex";
  const busy = keyAccess.pending || waiting;
  const createKey = () => {
    if (creating.current) return;
    creating.current = true;
    setWaiting(true);
    keyAccess.onCreate(selectedKey ? `${selectedKey.name.slice(0, 60)} replacement` : client === 'codex' ? 'Codex proxy' : 'Claude proxy');
  };
  useEffect(() => {
    if (!props.open || !selectedKey || freshKey || busy || !keyAccess.enabled || keyAccess.uncertain || attemptedKey.current === selectedId) return;
    attemptedKey.current = selectedId;
    keyAccess.onLoad(selectedId);
  }, [props.open, selectedId, selectedKey?.id, freshKey, busy, keyAccess.enabled, keyAccess.uncertain]);
  useLayoutEffect(() => {
    if (props.open) setClient("claude");
  }, [props.open]);
  const baseUrl = props.baseUrl?.replace(/\/+$/, "");
  const proxyUrl = baseUrl ? baseUrl + "/v1" : "";
  const modelMapping = mapClaudeModels(models);
  const roles = Object.keys(CLAUDE_PROXY_MODELS) as Array<keyof ClaudeProxyMapping>;
  const contextWindows = readClaudeContextWindowDraft(contextDraft);
  const contextDirty = contextWindows && roles.some(role => contextWindows[role] !== props.contextWindows?.[role]);
  const mappingDirty = roles.some(role => (props.mapping ?? modelMapping)[role] !== claudeMapping[role]);
  const effortDirty = adaptiveEffort !== (props.adaptiveEffort ?? "high");
  useEffect(() => {
    const available = new Set(models.map((model) => model.id));
    setClaudeMapping((current) => {
      const next: ClaudeProxyMapping = { opus: modelMapping.opus, sonnet: modelMapping.sonnet, haiku: modelMapping.haiku, fable: modelMapping.fable };
      for (const key of Object.keys(next) as Array<keyof ClaudeProxyMapping>) {
        if (props.mapping || customModels[key] || available.has(current[key])) next[key] = current[key];
      }
      return next;
    });
  }, [models, savedMappingKey]);
  const copy = (value: string) => {
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(value))
      .then(
        () => keyAccess.onNotice("Copied."),
        () => keyAccess.onNotice("Copy blocked. Select the text and copy it manually.", 'warning')
      );
  };
  const codexConfig = [
    `model = ${JSON.stringify(models[0]?.id ?? MODEL_PLACEHOLDER)}`,
    'model_provider = "manager_proxy"',
    "",
    "[model_providers.manager_proxy]",
    'name = "Manager proxy"',
    "base_url = " + JSON.stringify(proxyUrl || "https://YOUR_MANAGER_HOST/v1"),
    'env_key = "MANAGER_API_KEY"',
    'wire_api = "responses"',
    "requires_openai_auth = false"
  ].join("\n");
  const claudeConfig = JSON.stringify(
    {
      ...claudeProxyContextConfig(props.contextWindows),
      modelOverrides: CLAUDE_PROXY_MODEL_OVERRIDES,
      env: {
        ANTHROPIC_BASE_URL: baseUrl || "https://YOUR_MANAGER_HOST",
        ANTHROPIC_AUTH_TOKEN: keyValue,
        ANTHROPIC_MODEL: CLAUDE_PROXY_MODELS.sonnet,
        ANTHROPIC_DEFAULT_OPUS_MODEL: CLAUDE_PROXY_MODELS.opus,
        ANTHROPIC_DEFAULT_SONNET_MODEL: CLAUDE_PROXY_MODELS.sonnet,
        ANTHROPIC_DEFAULT_HAIKU_MODEL: CLAUDE_PROXY_MODELS.haiku,
        ANTHROPIC_DEFAULT_FABLE_MODEL: CLAUDE_PROXY_MODELS.fable,
        ...Object.fromEntries((Object.keys(CLAUDE_PROXY_MODELS) as Array<keyof ClaudeProxyMapping>).map(role => {
          const id = claudeMapping[role];
          return [`ANTHROPIC_DEFAULT_${role.toUpperCase()}_MODEL_NAME`, claudeProxyModelName(role, models.find(model => model.id === id) ?? { id, name: id })];
        }))
      }
    },
    null,
    2
  );
  return (
    <ModalShell
      open={props.open}
      title="Proxy connection"
      closeLabel="Close proxy connection"
      className="api-docs-modal"
      closeDisabled={busy}
      onClose={props.onClose}
    >
      <div class="api-docs-content api-proxy-connection">
        <div class="api-connection-toolbar">
          <MobileSectionPicker label="Proxy client" value={client} options={[{value:'claude',label:'Claude'},{value:'codex',label:'Codex'}]} onChange={value=>{setClient(value);}}/>
          <div class="api-token-tabs" role="tablist" aria-label="Proxy clients" onKeyDown={handleTabKeyDown}>
            {(["claude", "codex"] as const).map((value) => (
              <span key={value} class={client === value ? "is-active" : undefined}>
                <button
                  type="button"
                  role="tab"
                  id={`proxy-client-${value}`}
                  aria-controls={`proxy-config-${value}`}
                  aria-selected={client === value}
                  tabIndex={client === value ? 0 : -1}
                  onClick={() => {
                    setClient(value);
                  }}
                >
                  {value === "codex" ? "Codex" : "Claude"}
                </button>
              </span>
            ))}
          </div>
          {keyAccess.error ? (
            <p role="alert" class="api-key-error">
              {keyAccess.error}
            </p>
          ) : null}
          {keyAccess.uncertain ? (
            <div role="status">
              The last change was not confirmed. Refresh before trying again.{" "}
              <button type="button" disabled={keyAccess.loading} onClick={keyAccess.onRefresh}>
                Refresh keys
              </button>
            </div>
          ) : null}
        </div>
        <section class="api-connection-keys">
          {proxyKeys.length ? (
            <>
              <label>
                <span>Proxy API key</span>
                <select
                  aria-label="Proxy API key"
                  value={selectedId}
                  disabled={busy}
                  onChange={(event) => {
                    setSelectedId(event.currentTarget.value);
                  }}
                >
                  {proxyKeys.map((token) => (
                    <option key={token.id} value={token.id}>
                      {token.name}
                    </option>
                  ))}
                </select>
              </label>
              {freshKey ? (
                <small role="status">Key ready to copy.</small>
              ) : (
                <>
                  <small role="status">{busy ? 'Loading key…' : 'Key unavailable.'}</small>
                  {!busy ? <div class="api-connection-key-actions">
                    <button type="button" disabled={!keyAccess.enabled || !!keyAccess.uncertain} onClick={() => keyAccess.onLoad(selectedId)}>Retry loading key</button>
                    <button type="button" disabled={!keyAccess.enabled || !!keyAccess.uncertain} onClick={createKey}>Create replacement key</button>
                  </div> : null}
                </>
              )}
            </>
          ) : (
            <div class="api-connection-create">
              <p>{keyAccess.loading ? "Loading available proxy keys…" : "No host-wide key with AI proxy access."}</p>
              <button
                type="button"
                disabled={!keyAccess.enabled || busy || !!keyAccess.uncertain}
                onClick={createKey}
              >
                {busy ? "Creating…" : "Create proxy key"}
              </button>
              <small>Creates one host-wide key with aiProxy permission only.</small>
            </div>
          )}
        </section>
        <div
          role="tabpanel"
          id="proxy-config-codex"
          aria-labelledby="proxy-client-codex"
          hidden={client !== "codex"}
          class="api-connection-guide api-codex-guide"
        >
          <section class="api-connection-section">
            <h3>Base URL</h3>
            <div class="api-connection-field">
              <input
                aria-label="Proxy base URL"
                value={proxyUrl}
                placeholder="Host address unavailable"
                readOnly
                onFocus={(event) => event.currentTarget.select()}
              />
              <button
                type="button"
                class="api-connection-copy"
                aria-label="Copy proxy base URL"
                title="Copy base URL"
                disabled={!proxyUrl}
                onClick={() => copy(proxyUrl)}
              >
                <CopyIcon />
              </button>
            </div>
            <small>Keep <code>/v1</code> in the base URL.</small>
          </section>
          <section class="api-connection-section">
            <header class="api-connection-section-header">
              <h3>~/.codex/config.toml</h3>
              <button type="button" aria-label="Copy Codex configuration" onClick={() => copy(codexConfig)}>Copy configuration</button>
            </header>
            <details>
              <summary>Preview configuration</summary>
              <pre tabIndex={0} aria-label="Codex configuration">{codexConfig}</pre>
            </details>
          </section>
          <section class="api-connection-section">
            <header class="api-connection-section-header">
              <h3>Launch Codex</h3>
              <button type="button" aria-label="Copy Codex launch command" disabled={!freshKey || busy} onClick={() => copy(launchCommand)}>Copy launch command</button>
            </header>
            <details>
              <summary>View terminal commands</summary>
              <pre tabIndex={0} aria-label="Codex PowerShell setup">{launchCommand}</pre>
              <p>For Bash or Zsh, run <code>export MANAGER_API_KEY="YOUR_MANAGER_API_KEY"</code>, then <code>codex</code>.</p>
            </details>
          </section>
          <p>
            <a href="https://developers.openai.com/codex/config-reference/" target="_blank" rel="noreferrer">
              Codex configuration reference
            </a>
          </p>
        </div>
        <div
          role="tabpanel"
          id="proxy-config-claude"
          aria-labelledby="proxy-client-claude"
          hidden={client !== "claude"}
          class="api-connection-guide"
        >
          <section class="api-model-settings" aria-label="Claude model mapping">
            <header class="api-model-settings-toolbar">
              <h3>Model mapping</h3>
              <div class="api-model-settings-controls">
                <div class="api-model-catalogue">
                  <span role="status">{keyAccess.loading ? 'Loading models…' : `${models.length} models`}</span>
                  <button class="api-model-refresh" type="button" aria-label="Refresh Codex models" title="Refresh Codex models" disabled={keyAccess.loading} onClick={keyAccess.onRefresh}>
                    {renderRefreshIcon()}
                  </button>
                </div>
                <label title="Used when Claude requests adaptive thinking without specifying effort.">
                  Adaptive effort
                  <select aria-label="Adaptive thinking effort" value={adaptiveEffort} disabled={busy} onChange={event => setAdaptiveEffort(event.currentTarget.value)}>
                    {['low', 'medium', 'high', 'xhigh', 'max'].map(effort => <option value={effort} key={effort}>{effort}</option>)}
                  </select>
                </label>
              </div>
            </header>
            {props.modelsWarning ? <p role="alert">{props.modelsWarning}</p> : null}
            {!models.length && !keyAccess.loading && !props.modelsWarning ? <p>No Codex models found. Refresh to retry or enter a custom ID.</p> : null}
            {!contextWindows ? <p role="alert">Enter a whole number from 100,000 to 1,000,000 tokens.</p> : null}
            <table class="api-model-mapping">
                  <colgroup><col class="api-model-claude-col" /><col /><col class="api-model-context-col" /></colgroup>
                  <thead>
                    <tr>
                      <th scope="col">Claude model</th>
                      <th scope="col">Codex model</th>
                      <th scope="col" aria-label="Context tokens">Context</th>
                    </tr>
                  </thead>
                  <tbody>
                    {roles.map(key => {
                      const label = CLAUDE_PROXY_MODELS[key];
                      return (
                      <tr key={label}>
                        <th scope="row" aria-label={label} title={label}>{key.charAt(0).toUpperCase() + key.slice(1)}</th>
                        <td>
                          <select
                            aria-label={`Proxy model for ${label}`}
                            value={customModels[key] || !models.some(model => model.id === claudeMapping[key as keyof ClaudeProxyMapping]) ? "__custom__" : claudeMapping[key as keyof ClaudeProxyMapping]}
                            disabled={busy}
                            onChange={(event) => {
                              const value = event.currentTarget.value;
                              setCustomModels(current => ({ ...current, [key]: value === "__custom__" }));
                              if (value === "__custom__") return;
                              setClaudeMapping((current) => ({ ...current, [String(key)]: value }));
                            }}
                          >
                            {models.length ? models.map((model) => (
                              <option key={model.id} value={model.id} title={model.name}>{model.id}</option>
                            )) : <option value="" disabled>No Codex models discovered</option>}
                            <option value="__custom__">Custom model</option>
                          </select>
                          {customModels[key] || !models.some(model => model.id === claudeMapping[key as keyof ClaudeProxyMapping]) ? <input aria-label={`Custom model for ${label}`} title="Custom model access is checked on the first request." value={claudeMapping[key as keyof ClaudeProxyMapping]} disabled={busy} maxLength={128} placeholder="Enter model ID" onInput={event => setClaudeMapping(current => ({ ...current, [key]: event.currentTarget.value }))} /> : null}
                        </td>
                        <td><input aria-label={`Context tokens for ${label}`} type="number" min={MIN_CLAUDE_PROXY_CONTEXT_WINDOW} max={MAX_CLAUDE_PROXY_CONTEXT_WINDOW} step={1}
                          value={contextDraft[key] ?? ''} placeholder={String(DEFAULT_CLAUDE_PROXY_CONTEXT_WINDOW)} disabled={busy}
                          onInput={event => setContextDraft(current => ({ ...current, [key]: event.currentTarget.value }))} /></td>
                      </tr>
                      );
                    })}
                  </tbody>
            </table>
            <footer class="api-model-settings-footer">
              <small>Auto-compaction at 200K by default. Stay below the Codex limit.</small>
              <button type="button" disabled={busy || !!keyAccess.uncertain || !keyAccess.enabled || !props.onSaveMapping || !contextWindows || !(mappingDirty || effortDirty || contextDirty) || (mappingDirty && !Object.values(claudeMapping).every(id => id !== MODEL_PLACEHOLDER && /^[a-z0-9][a-z0-9._:/-]{0,127}$/i.test(id)))} onClick={() => {
                props.onSaveMapping?.(mappingDirty ? claudeMapping : undefined, effortDirty ? adaptiveEffort : undefined, contextWindows);
              }}>
                {keyAccess.pending ? "Saving..." : "Save model mapping"}
              </button>
            </footer>
          </section>
          <section>
            <h3>Host URL</h3>
            <div class="api-connection-field">
              <input aria-label="Claude host URL" value={baseUrl ?? ""} placeholder="Host address unavailable" readOnly onFocus={event => event.currentTarget.select()} />
              <button type="button" aria-label="Copy Claude host URL" disabled={!baseUrl} onClick={() => copy(baseUrl!)}>Copy</button>
            </div>
            <p>Use the host URL without /v1.</p>
          </section>
          <section class="api-connection-section">
            <header class="api-connection-section-header">
              <h3>~/.claude/settings.json</h3>
              <button type="button" aria-label="Copy Claude configuration" disabled={!freshKey || busy} onClick={() => copy(claudeConfig)}>Copy configuration</button>
            </header>
            <p>Merge these settings, remove any earlier <code>CLAUDE_CODE_AUTO_COMPACT_WINDOW</code> override, then restart Claude Code.</p>
            <details>
              <summary>Preview configuration</summary>
              <pre tabIndex={0} aria-label="Claude configuration">{claudeConfig}</pre>
            </details>
          </section>
          <p>
            <a href="https://code.claude.com/docs/en/llm-gateway-connect" target="_blank" rel="noreferrer">
              Claude Code gateway guide
            </a>
          </p>
        </div>
        <p>
          Use a Manager key with host-wide aiProxy permission. Model choices use the same Codex catalogue as sessions;
          Manager controls use /api/message on the same host.
        </p>
      </div>
    </ModalShell>
  );
}
