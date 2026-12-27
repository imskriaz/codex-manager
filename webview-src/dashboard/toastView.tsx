import { createContext } from 'preact';
import { createPortal } from 'preact/compat';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { createDashboardToastController, type DashboardToast, type DashboardLocalNotice } from './toast';
import { shortenNotificationText } from '../../src/domain/dashboard/notificationText';

export const DashboardToastContext = createContext<(notice: DashboardLocalNotice, showInfo?: boolean) => void>(() => {});

export function useDashboardNotice() {
  return useContext(DashboardToastContext);
}

export function useDashboardToast() {
  const [notice, setNotice] = useState<DashboardToast>();
  const controller = useRef<ReturnType<typeof createDashboardToastController>>();
  controller.current ??= createDashboardToastController(setNotice);
  useEffect(() => () => controller.current?.dispose(), []);
  return { notice, controller: controller.current };
}

export function DashboardToastView({ notice, onDismiss, kind }: {
  notice?: DashboardLocalNotice & { id?: number | string; actionError?: string };
  onDismiss: () => void;
  kind?: 'session-request' | 'connection';
}) {
  if (!notice) return null;
  const action = notice.toastAction;
  const message = shortenNotificationText(notice.message);
  return createPortal(
    <div class="dashboard-notice-stack" aria-label="Notifications" aria-live="polite">
      <div key={notice.id} class={`dashboard-notice is-${notice.level}${action ? ' has-action' : ''}`} data-kind={kind} role={notice.level === 'error' ? 'alert' : 'status'}>
        <span title={message !== notice.message ? notice.message : undefined}>{message}{notice.actionError ? <small class="dashboard-notice-action-error" role="alert">{notice.actionError}</small> : null}</span>
        {action ? <button type="button" class="dashboard-toast-action" disabled={action.disabled} onClick={action.run}>{action.label}</button> : null}
        <button type="button" aria-label="Dismiss notification" onClick={onDismiss}>×</button>
      </div>
    </div>, document.body
  );
}
