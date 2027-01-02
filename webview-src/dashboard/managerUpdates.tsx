import { useEffect, useRef, useState } from 'preact/hooks';
import type { DashboardHostMessage, ManagerUpdateRequest, ManagerUpdateStatus } from '../../src/domain/dashboard/types';
import type { SendAction } from './hookTypes';
import { SettingsToggleBlock } from './settingsControls';

export function ManagerUpdates(props: { active: boolean; connected: boolean; remote: boolean; send: SendAction }) {
  const [status, setStatus] = useState<ManagerUpdateStatus>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const pending = useRef<{ id: string; operation: string; timer: number }>();
  function finish() {
    window.clearTimeout(pending.current?.timer);
    pending.current = undefined;
    setBusy('');
  }
  function request(action: ManagerUpdateRequest) {
    if (pending.current || !props.connected || props.remote) {return;}
    setError('');
    setBusy(action.operation);
    const id = props.send('manageManagerUpdate', undefined, { managerUpdateRequest: action });
    if (!id) { finish(); setError('Reconnect to check Manager updates.'); return; }
    pending.current = { id, operation: action.operation, timer: window.setTimeout(() => {
      finish();
      setError('Manager did not confirm the result. Reconnect and check again.');
    }, action.operation === 'install' ? 600000 : 30000) };
  }
  useEffect(() => {
    if (!props.active || !props.connected || props.remote) {return;}
    const receive = (event: MessageEvent<DashboardHostMessage>) => {
      const data = event.data;
      if (data?.type !== 'dashboard:action-result' || data.action !== 'manageManagerUpdate' ||
          !data.requestId || data.requestId !== pending.current?.id) {return;}
      const operation = pending.current.operation;
      finish();
      if (data.status !== 'completed' || !data.payload?.managerUpdate) {
        setError(data.error ?? 'Update could not be confirmed.');
        return;
      }
      const result = data.payload.managerUpdate;
      setStatus(previous => previous?.current === result.current && previous.host === result.host ? { ...previous, ...result } : result);
      if (operation === 'status') {request({ operation: 'check' });}
    };
    window.addEventListener('message', receive);
    setStatus(undefined);
    request({ operation: 'status' });
    return () => { window.removeEventListener('message', receive); finish(); };
  }, [props.active, props.connected, props.remote]);
  const unavailable = !props.connected || props.remote;
  const standalone = status?.host === 'standalone';
  return <div class="settings-layout">
    {props.remote ? <p class="settings-note">Open that system’s own dashboard to manage updates.</p> : <>
      <section class="settings-block settings-block-wide" aria-label="Codex Manager updates">
        <h3 class="settings-block-title">Codex Manager</h3>
        <dl class="settings-runtime-details">
          <div><dt>Installed</dt><dd>{status ? 'v' + status.current + (standalone ? ' · Standalone' : ' · VS Code (VSIX)') : '—'}</dd></div>
          <div><dt>Latest on GitHub</dt><dd>{status?.latest ? 'v' + status.latest : '—'}</dd></div>
        </dl>
        <div class="settings-actions">
          <button type="button" class="settings-action-btn" disabled={!!busy || unavailable} onClick={() => request({ operation: 'check' })}>Check for updates</button>
          {status?.available && !error && <button type="button" class="settings-action-btn" disabled={!!busy || unavailable}
            onClick={() => request({ operation: 'install', version: status.latest })}>{standalone ? 'Update and restart' : 'Install VSIX'} v{status.latest}</button>}
        </div>
        <p class="settings-note" role={error ? 'alert' : 'status'}>{unavailable ? 'Reconnect to manage updates.' : error ||
          (busy === 'install' ? 'Downloading and verifying the update…' : busy === 'check' ? 'Checking GitHub…' : busy ? 'Loading…' : status?.message)}</p>
      </section>
      <SettingsToggleBlock className="settings-block-wide" title="Automatic updates" enabled={!!status?.enabled}
        disabled={!status || !!busy || unavailable} onToggle={enabled => request({ operation: 'configure', enabled })}
        sub={standalone ? 'Check GitHub every 6 hours. Install and restart standalone when idle.' : 'Check GitHub every 6 hours. Install the VSIX when idle and reload VS Code to activate it.'} />
      <section class="settings-block settings-block-wide" aria-label="GitHub changelog">
        <h3 class="settings-block-title">Changelog{status?.latest ? ' · v' + status.latest : ''}</h3>
        <div class="settings-note" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.55 }}>{status?.notes?.trim() ? status.notes : status?.latest ? 'No release notes were published.' : ''}</div>
        <a class="settings-note" href="https://github.com/imskriaz/codex-manager/releases" target="_blank" rel="noopener noreferrer">All releases on GitHub ↗</a>
      </section>
    </>}
  </div>;
}
