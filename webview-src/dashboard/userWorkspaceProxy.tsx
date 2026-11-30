import { useEffect, useRef, useState } from 'preact/hooks';
import { OFFICE_PROXY_DEFAULTS, type OfficeProxyAlias, type OfficeProxySnapshot, type OfficeProxySettings, type OfficeProxyKey } from '../../src/domain/officeProxy';
import { officeProfileLabel } from '../../src/domain/officeModels';
import { CLAUDE_PROXY_MODEL_OVERRIDES, CLAUDE_PROXY_MODELS, claudeProxyContextConfig, DEFAULT_CLAUDE_PROXY_CONTEXT_WINDOW, MAX_CLAUDE_PROXY_CONTEXT_WINDOW, MIN_CLAUDE_PROXY_CONTEXT_WINDOW } from '../../src/domain/dashboard/apiProxy';
import { claudeContextWindowDraft, readClaudeContextWindowDraft } from './apiProxyModelMapping';
import { request } from './teamSettingsRequest';
import { handleTabKeyDown, ModalShell } from './primitives';
import { ToolIcon, CopyIcon, renderRefreshIcon } from './icons';
import { ApiChoicePicker } from './apiChoicePicker';

type Snapshot = OfficeProxySnapshot & { key?: {id: string; value: string}; message?: string };
const CLAUDE_ROUTES = Object.entries(CLAUDE_PROXY_MODELS) as [keyof typeof CLAUDE_PROXY_MODELS, typeof CLAUDE_PROXY_MODELS[keyof typeof CLAUDE_PROXY_MODELS]][];
export function UserWorkspaceProxy({ connected }: { connected: boolean }) {
  const [tab, setTab] = useState('keys'), [snapshot, setSnapshot] = useState<Snapshot>();
  const [mappings, setMappings] = useState<OfficeProxySettings['mappings']>({});
  const [customModels, setCustomModels] = useState<NonNullable<OfficeProxySettings['customModels']>>({});
  const [contextDraft, setContextDraft] = useState(claudeContextWindowDraft);
  const [name, setName] = useState(''), [secret, setSecret] = useState('');
  const [client, setClient] = useState<'codex' | 'claude'>(), [revoking, setRevoking] = useState<OfficeProxyKey>();
  const [busy, setBusy] = useState(false), [status, setStatus] = useState(''), [failed, setFailed] = useState(false);
  const pending = useRef(false), alive = useRef(true), createId = useRef(crypto.randomUUID());
  const run = async (method = 'GET', input?: unknown, automatic = false) => {
    if (pending.current) return;
    pending.current = true; setBusy(true); setFailed(false); setStatus(method === 'GET' ? 'Loading proxy…' : 'Saving…');
    try {
      const result = await request<Snapshot>('/api/workspace/proxy', method, input);
      if (!alive.current) return;
      setSnapshot({ ...result, key: undefined });
      if (!snapshot || method === 'PUT') {
        setMappings(result.settings.mappings);
        setCustomModels(result.settings.customModels ?? {});
        setContextDraft(claudeContextWindowDraft(result.settings.claudeContextWindows));
      }
      setRevoking(undefined);
      if (result.key) { setSecret(result.key.value); setName(''); createId.current = crypto.randomUUID(); }
      if (method === 'DELETE') setSecret('');
      setStatus(automatic ? '' : result.message || (method === 'GET' ? 'Proxy refreshed. Your mapping draft is kept.' : 'Proxy updated.'));
    } catch (error) {
      if (alive.current) { setFailed(true); setStatus(error instanceof Error ? error.message : 'The result could not be confirmed. Reload before retrying.'); }
    } finally { pending.current = false; if (alive.current) setBusy(false); }
  };
  useEffect(() => { alive.current = true; void run('GET', undefined, true); return () => { alive.current = false; }; }, []);
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setFailed(false); setStatus('Copied to clipboard.'); }
    catch { setFailed(true); setStatus('Clipboard is unavailable. Select and copy the displayed text manually.'); }
  };
  const feedback = status ? <p class={`user-proxy-notice${failed ? ' is-error' : ''}`} role={failed ? 'alert' : 'status'}>{status}</p> : null;
  const origin = window.location.origin;
  const config = client === 'claude' ? JSON.stringify({ ...claudeProxyContextConfig(snapshot?.settings.claudeContextWindows), env: {
    ANTHROPIC_BASE_URL: origin, ANTHROPIC_AUTH_TOKEN: '<YOUR_PROXY_KEY>', ANTHROPIC_MODEL: 'claude-sonnet',
    ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus', ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku', ANTHROPIC_DEFAULT_FABLE_MODEL: 'claude-fable'
  }, modelOverrides: CLAUDE_PROXY_MODEL_OVERRIDES }, null, 2) :
    `model = "professional"\nmodel_provider = "workspace_proxy"\n\n[model_providers.workspace_proxy]\nname = "Workspace Proxy"\nbase_url = ${JSON.stringify(`${origin}/v1`)}\nenv_key = "MANAGER_API_KEY"\nwire_api = "responses"\nrequires_openai_auth = false`;
  const closeClient = () => { setClient(undefined); setFailed(false); setStatus('Client configuration closed.'); };
  const autoLabel = (alias: OfficeProxyAlias) => {
    const profile = snapshot?.profiles.find(choice => choice.profile === OFFICE_PROXY_DEFAULTS[alias])?.profile ?? snapshot?.profiles[0]?.profile;
    return profile ? officeProfileLabel(profile) : 'Unavailable';
  };
  const contextWindows = readClaudeContextWindowDraft(contextDraft);
  const dirty = CLAUDE_ROUTES.some(([role, alias]) => mappings[alias] !== snapshot?.settings.mappings[alias] ||
    customModels[alias] !== snapshot?.settings.customModels?.[alias] || contextWindows?.[role] !== snapshot?.settings.claudeContextWindows?.[role]);
  const customCount = CLAUDE_ROUTES.filter(([role, alias]) => mappings[alias] || customModels[alias] !== undefined || snapshot?.settings.claudeContextWindows?.[role] !== undefined).length;
  return <section class="settings-block settings-block-wide user-proxy" aria-label="Proxy">
    <header class="user-proxy-heading"><div><h3 class="settings-block-title">Proxy</h3></div><button class="user-proxy-refresh" type="button" aria-label="Refresh proxy" disabled={busy || !connected} onClick={() => void run()}>{renderRefreshIcon()}<span>Refresh</span></button></header>
    {!connected ? <p class="user-proxy-notice is-error" role="alert">Disconnected. Reconnect before changing Proxy.</p> : null}
    {snapshot && !snapshot.enabled ? <p class="user-proxy-notice" role="alert">Proxy access is disabled by your administrator. You can still review settings and revoke keys.</p> : null}
    <div role="tablist" aria-label="Proxy sections" onKeyDown={handleTabKeyDown} class="user-proxy-tabs">
      {['keys', 'settings'].map(value => <button type="button" role="tab" aria-label={value === 'keys' ? 'Keys' : 'Settings'} id={`user-proxy-tab-${value}`} aria-selected={tab === value} aria-controls={`user-proxy-panel-${value}`} tabIndex={tab === value ? 0 : -1} onClick={() => { setTab(value); if (!failed) setStatus(''); }}>{value === 'keys' ? <>Keys{snapshot ? <span aria-hidden="true">{snapshot.keys.length}</span> : null}</> : 'Settings'}</button>)}
    </div>
    {!client && !revoking ? feedback : null}
    {snapshot ? <>
      <div id="user-proxy-panel-keys" role="tabpanel" aria-labelledby="user-proxy-tab-keys" hidden={tab !== 'keys'}>
        <div class="user-proxy-section-heading"><h4>API keys</h4></div>
        <form class="user-proxy-create" onSubmit={event => { event.preventDefault(); void run('POST', { name, requestId: createId.current }); }}>
          <label>Key name<input required maxLength={80} placeholder="e.g. Work laptop" value={name} disabled={busy || !connected || !snapshot.enabled} onInput={event => setName(event.currentTarget.value)} /></label>
          <button class="user-proxy-primary" type="submit" disabled={busy || !connected || !snapshot.enabled || !name.trim()}><ToolIcon kind="plus" />Generate key</button>
        </form>
        {secret ? <div class="user-proxy-secret"><div class="user-proxy-section-heading"><h4>Save your new key</h4><p>This is the only time it will be shown. Keep it private.</p></div><label>New API key<input readOnly type="text" value={secret} spellcheck={false} autoComplete="off" onFocus={event => event.currentTarget.select()} /></label><div class="user-proxy-actions"><button class="user-proxy-primary" type="button" onClick={() => void copy(secret)}><CopyIcon />Copy key</button><button type="button" onClick={() => { setSecret(''); setStatus('Key hidden. It cannot be shown again.'); }}>Hide key</button></div></div> : null}
        {snapshot.keys.length ? <ul class="user-proxy-keys">{snapshot.keys.map(key => <li key={key.id}><span class="user-proxy-key-icon"><ToolIcon kind="key" /></span><span class="user-proxy-key-name">{key.name}<small>Created {new Date(key.createdAt).toLocaleDateString()}</small></span><button class="user-proxy-danger" type="button" disabled={busy || !connected} aria-label={`Revoke ${key.name}`} onClick={() => setRevoking(key)}>Revoke</button></li>)}</ul> : <div class="user-proxy-empty"><ToolIcon kind="key" /><p>No proxy keys yet.</p></div>}

      </div>
      <div id="user-proxy-panel-settings" role="tabpanel" aria-labelledby="user-proxy-tab-settings" hidden={tab !== 'settings'}>
        <div class="user-proxy-section-heading"><h4>Connect a client</h4></div>
        <div class="user-proxy-clients">{(['claude', 'codex'] as const).map(value => <div class="user-proxy-client" key={value}><span class="user-proxy-client-icon"><ToolIcon kind="terminal" /></span><div><h4>{value === 'claude' ? 'Claude Code' : 'Codex'}</h4></div><button type="button" aria-label={value === 'claude' ? 'Claude settings' : 'Codex settings'} onClick={() => { setStatus(''); setClient(value); }}>Configure</button></div>)}</div>
        <details class="user-proxy-mappings"><summary><span>Claude model mapping<small>{customCount ? `${customCount} custom ${customCount === 1 ? 'mapping' : 'mappings'}` : 'Auto'}</small></span><ToolIcon kind="down" /></summary>
          <p>Choose a model allowed by your plan. Leave context tokens blank to use 200,000.</p>
          {!contextWindows ? <p role="alert">Enter a whole number from 100,000 to 1,000,000 tokens.</p> : null}
          <form onSubmit={event => { event.preventDefault(); if (contextWindows) void run('PUT', { mappings, customModels, claudeContextWindows: contextWindows, expected: snapshot.settings.revision }); }}>
            <div class="user-proxy-mapping-table"><div class="user-proxy-mapping-head" aria-hidden="true"><span>Claude model</span><span>Model</span><span>Context tokens</span></div>{CLAUDE_ROUTES.map(([role, alias]) => <div class="user-proxy-map-row" key={alias}><span>{role.replace(/^./, character => character.toUpperCase())}<code>{alias}</code></span><div class="user-proxy-model-choice"><ApiChoicePicker label={`Map ${alias}`} value={customModels[alias] !== undefined ? '__custom__' : mappings[alias] ?? ''} disabled={busy || !connected} placeholder={mappings[alias] ? `${officeProfileLabel(mappings[alias]!)} (unavailable)` : 'Choose a profile'} choices={[
              {id:'',label:'Auto',detail:autoLabel(alias)},
              ...snapshot.profiles.map(({profile})=>({id:profile,label:officeProfileLabel(profile)})),
              {id:'__custom__',label:'Custom model'}
            ]} onChange={value=>{const next={...mappings},custom={...customModels};if(value==='__custom__'){delete next[alias];custom[alias]='';}else{delete custom[alias];if(value)next[alias]=value as typeof OFFICE_PROXY_DEFAULTS[OfficeProxyAlias];else delete next[alias];}setMappings(next);setCustomModels(custom);}} />
              {customModels[alias] !== undefined ? <input aria-label={`Custom model for ${alias}`} list="user-proxy-model-options" placeholder="Model ID" maxLength={128} value={customModels[alias]} disabled={busy || !connected} onInput={event => setCustomModels(current => ({...current,[alias]:event.currentTarget.value}))} /> : null}
            </div><input type="number" aria-label={`Context tokens for ${alias}`} min={MIN_CLAUDE_PROXY_CONTEXT_WINDOW} max={MAX_CLAUDE_PROXY_CONTEXT_WINDOW} step={1}
              value={contextDraft[role] ?? ''} placeholder={String(DEFAULT_CLAUDE_PROXY_CONTEXT_WINDOW)} disabled={busy || !connected}
              onInput={event => setContextDraft(current => ({ ...current, [role]: event.currentTarget.value }))} /></div>)}</div>
            <datalist id="user-proxy-model-options">{snapshot.models?.map(model => <option value={model} key={model} />)}</datalist>
            <div class="user-proxy-save"><span>{dirty ? 'Unsaved changes' : 'Mappings up to date'}</span><button class="user-proxy-primary" type="submit" disabled={busy || !connected || !dirty || !contextWindows || !Object.values(customModels).every(model => /^[a-z0-9][a-z0-9._:/-]{0,127}$/i.test(model))}>Save mappings</button></div>
          </form>
        </details>
      </div>
    </> : null}
    <ModalShell open={!!client} title={client === 'claude' ? 'Claude settings' : 'Codex settings'} closeLabel="Close client settings" onClose={closeClient} className="office-user-settings user-proxy user-proxy-dialog">
      <p class="user-proxy-dialog-intro">{client === 'claude' ? 'Merge this configuration into your Claude Code settings.' : 'Merge this configuration into your Codex settings.'}</p>
      {client === 'claude' ? <p class="user-proxy-dialog-intro">Remove any earlier <code>CLAUDE_CODE_AUTO_COMPACT_WINDOW</code> override, then restart Claude Code.</p> : null}
      {feedback}
      <div class="user-proxy-code"><div class="user-proxy-code-heading"><code>{client === 'claude' ? 'settings.json' : 'config.toml'}</code><button type="button" aria-label="Copy configuration" onClick={() => void copy(config)}><CopyIcon />Copy</button></div><textarea aria-label="Client configuration" readOnly rows={12} wrap="off" value={config} spellcheck={false} onFocus={event => event.currentTarget.select()} /></div>
      <div class="user-proxy-dialog-help"><ToolIcon kind="key" /><p>{client === 'claude' ? 'Replace <YOUR_PROXY_KEY> with a key from Proxy → Keys.' : 'Set MANAGER_API_KEY in your environment to a key from Proxy → Keys.'} Never share your key.</p></div>

    </ModalShell>
    <ModalShell open={!!revoking} title="Revoke proxy key" closeLabel="Cancel key revocation" closeDisabled={busy} onClose={() => { setRevoking(undefined); setStatus('Key revocation cancelled.'); setFailed(false); }} className="office-user-settings user-proxy user-proxy-dialog user-proxy-confirm">
      {feedback}<p>Revoke <strong>{revoking?.name}</strong>? Clients using this key will lose access immediately.</p><div class="user-proxy-actions"><button type="button" disabled={busy} onClick={() => { setRevoking(undefined); setStatus('Key revocation cancelled.'); setFailed(false); }}>Cancel</button><button class="user-proxy-danger" type="button" disabled={busy || !connected} onClick={() => void run('DELETE', {id: revoking?.id, confirmed: true})}>Confirm revoke</button></div>
    </ModalShell>
  </section>;
}
