import { useState } from 'preact/hooks';
import { renderRemoveIcon } from './icons';
import { ModalShell } from './primitives';
import { useDashboardNotice } from './toastView';

export function ClearLogsButton(props: { label: string; disabled?: boolean; onClear: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const notify = useDashboardNotice();
  const cancel = () => { setConfirming(false); notify({ level: 'info', message: 'Log clearing cancelled.' }, true); };
  return <>
    <button class="settings-action-btn clear-logs-button" type="button" aria-label={props.label} title={props.label} disabled={props.disabled} onClick={() => setConfirming(true)}>
      {renderRemoveIcon()}
    </button>
    <ModalShell open={confirming} title={`${props.label}?`} closeLabel="Cancel log clearing" className="dashboard-modal-compact" onClose={cancel}>
      <p>Delete all recorded entries in this log? This cannot be undone. New activity will continue to be recorded.</p>
      <footer class="dialog-actions">
        <button type="button" onClick={cancel}>Cancel</button>
        <button type="button" disabled={props.disabled} onClick={() => { setConfirming(false); props.onClear(); }}>Clear all</button>
      </footer>
    </ModalShell>
  </>;
}
