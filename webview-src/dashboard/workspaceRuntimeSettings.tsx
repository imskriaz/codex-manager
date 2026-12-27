import { useEffect, useRef, useState } from 'preact/hooks';
import type { DashboardActionPayload, DashboardHostMessage, DashboardSettings, WorkspaceRuntime, WorkspaceSessionProvider } from '../../src/domain/dashboard/types';
import { SettingsToggleBlock } from './components';
import { ModalShell } from './primitives';
import type { SendAction } from './hookTypes';
import { DownloadIcon, renderRefreshIcon } from './icons';

function runtimeFailureMessage(error: unknown, fallback = 'Runtime setup could not be confirmed.'): string {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : fallback;
  if (!/unconfirmed/i.test(text) && /timed? ?out|aborted due to timeout|operation was aborted/i.test(text)) return 'Runtime download timed out. Check your connection and retry.';
  return text.length > 220 ? `${text.slice(0, 217)}...` : text;
}

export function requestWorkspaceRuntime(send: SendAction, request: NonNullable<DashboardActionPayload['runtimeRequest']>, signal?: AbortSignal): Promise<WorkspaceRuntime> {
  return new Promise((resolve, reject) => {
    let id: string;
    const finish = () => { clearTimeout(timer); window.removeEventListener('message', receive); signal?.removeEventListener('abort', cancel); };
    const cancel = () => { finish(); reject(new Error('Stopped waiting for runtime setup. Its outcome is unconfirmed; check the host before retrying.')); };
    const receive = (event: MessageEvent<DashboardHostMessage>) => {
      const message = event.data;
      if (message?.type !== 'dashboard:action-result' || message.action !== 'manageWorkspaceRuntime' || message.requestId !== id) return;
      finish();
      if (message.status !== 'completed' || message.payload?.workspaceRuntime?.provider !== request.provider) reject(new Error(runtimeFailureMessage(message.error, 'Runtime setup was not confirmed. Check the host before retrying.')));
      else resolve(message.payload.workspaceRuntime);
    };
    const timer = setTimeout(() => { finish(); reject(new Error('Runtime setup timed out. Check the host; outcome is unconfirmed.')); }, request.operation === 'check' || request.operation === 'checkUpdate' ? 20_000 : 600_000);
    if (signal?.aborted) { cancel(); return; }
    signal?.addEventListener('abort', cancel, { once: true });
    window.addEventListener('message', receive);
    try {
      id = send('manageWorkspaceRuntime', undefined, { runtimeRequest: request });
      if (!id) { finish(); reject(new Error('Runtime action was not sent. Reconnect and check the host before retrying.')); }
    }
    catch (error) { finish(); reject(error instanceof Error ? error : new Error(String(error))); }
  });
}

function RuntimeModule(props: { provider: WorkspaceSessionProvider; enabled: boolean; connected: boolean; parentOpen: boolean; sendAction: SendAction; onEnabled: () => void; onDisable: () => void }) {
  const [runtime, setRuntime] = useState<WorkspaceRuntime>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [latestVersion, setLatestVersion] = useState<string>();
  const [notice, setNotice] = useState<{ error: boolean; message: string }>();
  const controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (props.connected) return;
    controller.current?.abort();
    setUpdateAvailable(false);
    setBusy(false);
    if (busy) setNotice({ error: true, message: 'Connection lost. The runtime action outcome is unconfirmed; reconnect and check its status before retrying.' });
  }, [props.connected]);
  const label = props.provider === 'codex' ? 'Codex' : props.provider === 'claude' ? 'Claude' : 'Antigravity';
  const enable = async () => {
    if (busy) return;
    setUpdating(false);
    setOpen(true); setRuntime(undefined);
    if (!props.connected) { setNotice({ error: true, message: 'Reconnect to this host before enabling this module.' }); return; }
    const active = new AbortController(); controller.current = active;
    setBusy(true); setNotice({ error: false, message: `Checking ${label}. Downloading if needed...` });
    try {
      const detected = await requestWorkspaceRuntime(props.sendAction, { provider: props.provider, operation: 'check' }, active.signal);
      if (active.signal.aborted) return;
      setNotice({ error: false, message: detected.available ? `${label} found. Enabling...` : `Downloading the official ${label} CLI...` });
      const result = await requestWorkspaceRuntime(props.sendAction, { provider: props.provider, operation: 'enable' }, active.signal);
      if (active.signal.aborted) return;
      if (!result.enabled) throw new Error('The host did not confirm the module was enabled. Check Settings before retrying.');
      setRuntime(result); setNotice({ error: false, message: result.message }); props.onEnabled();
    } catch (error) {
      if (!active.signal.aborted) setNotice({ error: true, message: runtimeFailureMessage(error) });
    } finally { if (!active.signal.aborted) setBusy(false); }
  };
  const update = async () => {
    if (busy || !props.connected) return;
    setOpen(true); setRuntime(undefined); setBusy(true); setUpdating(true);
    const active = new AbortController(); controller.current = active;
    setNotice({ error: false, message: `Updating ${label}. Current runtime stays active until verified...` });
    try {
      const result = await requestWorkspaceRuntime(props.sendAction, { provider: props.provider, operation: 'update' }, active.signal);
      if (!active.signal.aborted) { setRuntime(result); setUpdateAvailable(false); setLatestVersion(result.latestVersion); setNotice({ error: false, message: result.message }); }
    } catch (error) {
      if (!active.signal.aborted) { setUpdateAvailable(false); setNotice({ error: true, message: runtimeFailureMessage(error, 'Runtime update could not be confirmed.') }); }
    } finally { if (!active.signal.aborted) setBusy(false); }
  };
  const checkUpdate = async () => {
    if (busy || !props.connected) return;
    const active = new AbortController(); controller.current = active;
    setBusy(true); setNotice({ error: false, message: `Checking ${label} for updates...` });
    try {
      const result = await requestWorkspaceRuntime(props.sendAction, { provider: props.provider, operation: 'checkUpdate' }, active.signal);
      if (!active.signal.aborted) { setRuntime(result); setUpdateAvailable(result.updateAvailable === true); setLatestVersion(result.latestVersion); setNotice({ error: false, message: result.message }); }
    } catch (error) {
      if (!active.signal.aborted) { setUpdateAvailable(false); setNotice({ error: true, message: error instanceof Error ? error.message : 'The update check could not be confirmed.' }); }
    } finally { if (!active.signal.aborted) setBusy(false); }
  };
  const updateLabel = busy ? `${label} runtime action in progress` : updateAvailable ? `Update ${label} runtime${latestVersion ? ` to ${latestVersion}` : ''}` : `Check ${label} runtime for updates`;
  const close = () => {
    if (busy) return;
    setOpen(false);
    if (!runtime?.enabled && !updating) setNotice({ error: false, message: `${label} setup closed. Check the switch before retrying.` });
  };
  return <>
    <SettingsToggleBlock className="settings-runtime-module" title={label} sub={`Optional ${label} sessions. Uses an existing runtime or downloads one separately. Requires Node.js, npm, internet and disk space.`} enabled={props.enabled} disabled={busy || !props.connected}
      action={<button type="button" class={`settings-runtime-update${updateAvailable ? ' is-available' : ''}`} title={updateLabel} aria-label={updateLabel} aria-busy={busy} disabled={busy || !props.connected} onClick={() => void (updateAvailable ? update() : checkUpdate())}>{updateAvailable ? <DownloadIcon /> : renderRefreshIcon()}</button>}
      onToggle={enabled => { if (enabled) void enable(); else props.onDisable(); }} />
    {!open && notice ? <p class="settings-note" role={notice.error ? 'alert' : 'status'}>{notice.message}</p> : null}
    <ModalShell open={props.parentOpen && open} title={`Set up ${label} module`} closeLabel={`Close ${label} setup`} className="dashboard-modal-compact dashboard-confirm-modal" closeDisabled={busy} onClose={close}>
      <p>Manager uses {label} on the host PC. Existing installations are reused; missing runtimes are downloaded into Manager's data folder. The module stays off until verification succeeds.</p>
      <p>Authentication is separate from installation. Use the host PC, even when viewing this dashboard from another device.</p>
      <a href={props.provider === 'codex' ? 'https://developers.openai.com/codex/cli/' : props.provider === 'claude' ? 'https://code.claude.com/docs/en/setup' : 'https://antigravity.google/docs/getting-started/?tab=cli'} target="_blank" rel="noopener noreferrer">Official {label} installation instructions</a>
      {notice ? <p class={`settings-note ${notice.error ? 'settings-notice-warning' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.message}</p> : null}
      {runtime?.loginCommand ? <p class="settings-note">Sign in on this host (PowerShell on Windows, a terminal on macOS/Linux): <code style={{ overflowWrap: 'anywhere' }}>{runtime.loginCommand}</code>. Then refresh the model list. Existing API-key accounts can also authenticate new turns.</p> : null}
      <div class="modal-actions"><button type="button" disabled={busy} onClick={close}>{runtime?.enabled ? 'Done' : 'Close'}</button>
        {notice?.error ? <button type="button" class="primary" disabled={busy || !props.connected} onClick={() => void (updating ? checkUpdate() : enable())}>{updating ? 'Check update status' : 'Retry setup'}</button> : null}</div>
    </ModalShell>
  </>;
}

export function WorkspaceRuntimeSettings(props: { settings: DashboardSettings; connected: boolean; parentOpen: boolean; targetDeviceId?: string; sendAction: SendAction; onEnabled: (provider: WorkspaceSessionProvider) => void; onDisable: (provider: WorkspaceSessionProvider) => void }) {
  const remote = !!props.targetDeviceId && props.targetDeviceId !== 'local';
  return <section class="settings-block settings-block-wide" aria-label="Session modules">
    <div class="settings-block-head"><h3 class="settings-block-title">Session modules</h3><p class="settings-block-sub">Enable Codex, Claude, and Antigravity separately. Workspace files and terminals work independently.</p></div>
    {remote ? <p class="settings-note" role="status">Open this system's own dashboard and sign in as master to set up its modules.</p> : null}
    {(['codex', 'claude', 'antigravity'] as const).map(provider => <RuntimeModule key={`${props.targetDeviceId ?? 'local'}-${provider}`} provider={provider} enabled={props.settings[`${provider}ModuleEnabled`] === true} parentOpen={props.parentOpen} connected={props.connected && !remote} sendAction={props.sendAction} onEnabled={() => props.onEnabled(provider)} onDisable={() => props.onDisable(provider)} />)}
  </section>;
}

function RuntimeDetails(props: { provider: WorkspaceSessionProvider; enabled: boolean; connected: boolean; sendAction: SendAction }) {
  const [runtime, setRuntime] = useState<WorkspaceRuntime>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController>();
  const label = props.provider === 'codex' ? 'Codex' : props.provider === 'claude' ? 'Claude' : 'Antigravity';
  const inspect = async (operation: 'check' | 'checkUpdate' | 'update', reconnect = false) => {
    if ((busy && !reconnect) || !props.connected) return;
    const active = new AbortController(); controller.current = active;
    setBusy(true); setError(undefined);
    try {
      const result = await requestWorkspaceRuntime(props.sendAction, { provider: props.provider, operation }, active.signal);
      if (!active.signal.aborted) setRuntime(result);
    } catch (failure) { if (!active.signal.aborted) { setRuntime(current => current ? { ...current, updateAvailable: undefined } : current); setError(runtimeFailureMessage(failure, 'Runtime details could not be confirmed.')); } }
    finally { if (!active.signal.aborted) setBusy(false); }
  };
  useEffect(() => {
    controller.current?.abort();
    if (props.connected) void inspect('check', true);
    else {
      setBusy(false); setRuntime(undefined);
      setError('Reconnect to inspect runtime status. Any interrupted action has an unconfirmed outcome.');
    }
    return () => controller.current?.abort();
  }, [props.provider, props.connected]);
  const action = runtime?.updateAvailable ? `Update ${label} runtime to ${runtime.latestVersion}` : `Check ${label} runtime for updates`;
  return <section class="settings-block" aria-label={`${label} runtime details`} aria-busy={busy}>
    <div class="settings-toggle-head"><h4 class="settings-block-title">{label}</h4><button type="button" class={`settings-runtime-update${runtime?.updateAvailable ? ' is-available' : ''}`} title={action} aria-label={action} disabled={busy || !props.connected} onClick={() => void inspect(runtime?.updateAvailable ? 'update' : 'checkUpdate')}>{runtime?.updateAvailable ? <DownloadIcon /> : renderRefreshIcon()}</button></div>
    {error ? <p class="settings-note settings-notice-warning" role="alert">{error}</p> : null}
    {busy ? <p class="settings-note" role="status">Checking or updating {label} runtime…</p> : null}
    <dl class="settings-runtime-details">
      <div><dt>Module</dt><dd>{props.enabled ? 'Enabled' : 'Disabled'}</dd></div>
      <div><dt>Installed version</dt><dd>{runtime?.version ?? (busy ? 'Checking…' : runtime?.available === false ? 'Not installed' : 'Not verified')}</dd></div>
      <div><dt>Latest version</dt><dd>{runtime?.latestVersion ?? 'Not checked'}</dd></div>
      <div><dt>Update</dt><dd>{runtime?.updateAvailable === true ? 'Available' : runtime?.updateAvailable === false ? 'Up to date' : 'Not checked'}</dd></div>
      {props.provider === 'codex' ? <div><dt>Release notes</dt><dd><a href="https://learn.chatgpt.com/docs/changelog" target="_blank" rel="noreferrer">Official Codex changelog</a></dd></div> : null}
      <div><dt>Manager default CLI</dt><dd>{runtime?.executable ?? 'Not verified'}</dd></div>
      {props.provider === 'codex' ? <><div><dt>Native executable</dt><dd>{runtime?.executable ?? 'Not verified'}</dd></div><div><dt>App server</dt><dd>{runtime?.executable ? `${runtime.executable} app-server` : 'Uses the selected Codex CLI'}</dd></div></> : null}
      {runtime?.loginCommand ? <div><dt>Sign in</dt><dd>{runtime.loginCommand}</dd></div> : null}
    </dl>
    {runtime?.message ? <p class="settings-note" role="status">{runtime.message}</p> : null}
  </section>;
}

export function WorkspaceRuntimeDetails(props: { connected: boolean; targetDeviceId?: string; settings: DashboardSettings; sendAction: SendAction }) {
  const remote = !!props.targetDeviceId && props.targetDeviceId !== 'local';
  return <section class="settings-block settings-block-wide" aria-label="Runtime details"><h3 class="settings-block-title">Runtime</h3>
    <p class="settings-note">Manager's default CLI, native executable, and Codex app-server update together. New Manager processes use the selected version; existing processes keep their current version. System PATH installations and editor-owned processes are managed separately.</p>
    {remote ? <p class="settings-note" role="status">Open this system's own dashboard to inspect its runtime details.</p> : (['codex', 'claude', 'antigravity'] as const).map(provider => <RuntimeDetails key={provider} provider={provider} enabled={props.settings[`${provider}ModuleEnabled`] === true} connected={props.connected} sendAction={props.sendAction} />)}
  </section>;
}
