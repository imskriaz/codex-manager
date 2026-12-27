import { createContext } from 'preact';
import { createPortal } from 'preact/compat';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { createDashboardToastController, type DashboardToast, type DashboardLocalNotice } from './toast';
import { notificationSummary, shortenNotificationText } from '../../src/domain/dashboard/notificationText';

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
  notice?: DashboardLocalNotice & { id?: number | string; actionError?: string; detail?: string };
  onDismiss: () => void;
  kind?: 'session-request' | 'connection';
}) {
  if (!notice) return null;
  const action = notice.toastAction;
  const message = shortenNotificationText(notificationSummary(notice.actionError ?? notice.message));
  const level = notice.actionError ? 'error' : notice.level;
  const detail = notice.actionError ? `${notice.actionError} — ${notice.message}` : notice.detail || notice.message;
  return createPortal(
    <div class="dashboard-notice-stack" aria-label="Notifications" aria-live="polite">
      <div key={notice.id} class={`dashboard-notice is-${level}${action ? ' has-action' : ''}`} data-kind={kind} role={level === 'error' ? 'alert' : 'status'}>
        <span class="dashboard-notice-message" title={detail}>{message}</span>
        {action ? <button type="button" class="dashboard-toast-action" aria-label={action.ariaLabel} disabled={action.disabled} onClick={action.run}>{action.label}</button> : null}
        <button type="button" aria-label="Dismiss notification" onClick={onDismiss}>×</button>
      </div>
    </div>, document.body
  );
}
