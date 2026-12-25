import type { DashboardHostMessage, DashboardPeerView } from '../../src/domain/dashboard/types';
import { HOST_RELOAD_WAIT_MS, isDashboardHostReload, type DashboardHostReload } from '../../src/domain/dashboard/hostReload';

export type ReloadProgress = DashboardHostReload & { disconnected?: boolean; receivedAt: number };
export type Reloads = Record<string, ReloadProgress>;
export type HostStatus = Extract<DashboardHostMessage, { type: 'dashboard:host-status' }>;
export type ConnectionStage = HostStatus['stage'] | 'system-offline' | 'reloading' | 'reload-slow' | 'reload-failed' | 'reload-cancelled';

export function receiveReload(current: Reloads, message: DashboardHostReload, now = Date.now()): Reloads {
  if (!isDashboardHostReload(message, now)) return current;
  const key = message.deviceId ?? 'local', previous = current[key];
  const previousPhase = previous?.phase as string | undefined, messagePhase = message.phase as string;
  if (previous && previous.startedAt > message.startedAt) return current;
  if (previous && previous.startedAt === message.startedAt) {
    if (previousPhase !== 'reloading' || messagePhase === 'reloading') return current;
  }
  return Object.fromEntries(Object.entries({ ...current, [key]: { ...message, disconnected: previous?.startedAt === message.startedAt && previous.disconnected, receivedAt: previous?.startedAt === message.startedAt ? previous.receivedAt : now } })
    .sort((a, b) => b[1].receivedAt - a[1].receivedAt).slice(0, 32));
}

export function reconcileReloads(current: Reloads, peers: DashboardPeerView[], transportLost = false): Reloads {
  let changed = false;
  const next: Reloads = {};
  for (const [key, reload] of Object.entries(current)) {
    const peer = key === 'local' ? peers.find(item => item.local) : peers.find(item => item.id === key);
    const disconnected = transportLost || peer?.connected === false;
    if (!transportLost && peer?.connected && reload.disconnected) { changed = true; continue; }
    next[key] = disconnected && !reload.disconnected ? { ...reload, disconnected: true } : reload;
    changed ||= next[key] !== reload;
  }
  return changed ? next : current;
}

export function reloadStage(reload: ReloadProgress, now: number): ConnectionStage {
  return reload.phase === 'failed' ? 'reload-failed' : reload.phase === 'cancelled' ? 'reload-cancelled'
    : now - reload.receivedAt >= HOST_RELOAD_WAIT_MS ? 'reload-slow' : 'reloading';
}

export function connectionCopy(stage: ConnectionStage, system = 'Selected system', transition?: string) {
  switch (stage) {
    case 'offline': return { title: 'Offline', detail: 'Retrying automatically' };
    case 'system-offline': return { title: 'System offline', detail: `Open Codex Manager on ${system}.` };
    case 'reloading': return { title: transition ? 'Switching accounts · reloading' : 'Reloading VS Code', detail: `${transition ? `${transition} ` : ''}A brief disconnect is expected. We’ll reconnect automatically.` };
    case 'reload-slow': return { title: 'Reload is taking longer than expected', detail: `${transition ? `${transition} ` : ''}The system has not reconnected after 90 seconds. Check VS Code there, then check the connection again. The account switch will not be repeated.` };
    case 'reload-failed': return { title: 'VS Code could not reload', detail: `${transition ? `${transition} ` : ''}Run Developer: Reload Window on that system to finish applying the change. Check the current account before switching again.` };
    case 'reload-cancelled': return { title: 'Automatic reload was cancelled', detail: 'Automatic reload is disabled. Reload VS Code on that system to apply the pending account change.' };
    case 'degraded': return { title: 'Connection degraded', detail: 'Saved data may be stale. Retrying live updates.' };
    case 'connecting': return { title: 'Connecting', detail: 'Waiting for the dashboard host.' };
    case 'reconnecting': return { title: 'Reconnecting', detail: 'Restoring live updates.' };
    default: return { title: 'Host unreachable', detail: 'Retrying automatically' };
  }
}

function connectionReason(stage: ConnectionStage): string {
  switch (stage) {
    case 'offline':
    case 'system-offline': return 'Offline';
    case 'unreachable': return 'Unreachable';
    case 'reloading': return 'Reloading';
    case 'reload-slow': return 'Delayed';
    case 'reload-failed': return 'Failed';
    case 'reload-cancelled': return 'Cancelled';
    case 'degraded': return 'Degraded';
    case 'connecting': return 'Connecting';
    case 'reconnecting': return 'Reconnecting';
    default: return 'Unavailable';
  }
}

export function ConnectionRecovery(props: {
  stage: ConnectionStage; compact?: boolean; floating?: boolean; system?: string; transition?: string; lastSyncAt?: number;
  status?: HostStatus; onRetry: () => void; onDismiss?: () => void;
}) {
  const copy = props.stage === 'degraded' && props.status?.stage === 'live'
    ? { title: 'Displayed data may be stale', detail: 'The live connection is available. Check the connection to refresh saved data.' }
    : connectionCopy(props.stage, props.system, props.transition);
  const pending = props.status?.retrying === true;
  const progress = props.stage === 'reloading' || pending;
  const statusLabel = connectionReason(props.stage);
  const diagnostic = props.stage === props.status?.stage ? props.status?.detail : undefined;
  const detail = diagnostic || copy.detail;
  const httpStatus = diagnostic?.match(/\bHTTP \d{3}\b/)?.[0];
  const shortDetail = props.floating && httpStatus ? `${httpStatus} · Retrying` : detail;
  return <section class={`dashboard-connection-recovery ${props.compact ? 'is-inline' : ''} ${props.floating ? 'is-floating' : ''} is-${props.stage}`} aria-label="Connection status" role={props.floating ? 'region' : undefined}>
    <div class="connection-heading" role="status" aria-live="polite" aria-atomic="true">
      <span class={progress ? 'dashboard-connection-progress' : 'connection-state-mark'} aria-hidden="true" />
      <div class="connection-text">
        <h1 title={props.system}>{copy.title}</h1>
        <div class="connection-subline" title={detail}>{shortDetail}</div>
      </div>
      {!props.floating ? <span class="connection-status-label">{statusLabel}</span> : null}
      <button type="button" class="connection-reload" disabled={pending} aria-busy={pending} aria-label="Reload dashboard" title="Reload dashboard" onClick={props.onRetry}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 11a8 8 0 1 0 1 4" /><path d="M20 5v6h-6" /></svg>
      </button>
    </div>
    {(props.onDismiss || (!props.floating && props.system)) ? <div class="connection-footer">
      {props.onDismiss ? <button type="button" class="connection-dismiss" onClick={props.onDismiss}>Continue</button> : null}
      {!props.floating && props.system ? <span class="connection-device" title={props.system}>{props.system}</span> : null}
    </div> : null}
  </section>;
}
