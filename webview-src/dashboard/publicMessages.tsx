import { render } from 'preact';
import type { ComponentProps } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import type { DashboardCliSessionMessage, DashboardCliSessionSummary, DashboardNotice } from '../../src/domain/dashboard/types';
import { deferredPanel } from './deferredPanel';
import type { TaskBoard } from './taskBoard';
import { scheduleDashboardToastDismiss, DASHBOARD_INFO_TOAST_DURATION_MS, DASHBOARD_TOAST_DURATION_MS } from './toast';
import { ConversationHeader, SessionTranscript } from './cliSessionsModal';

const SharedTaskBoard = deferredPanel<ComponentProps<typeof TaskBoard>>(
  () => import('./taskBoard').then(module => ({ default: module.TaskBoard })),
  'shared task board'
);

declare global {
  interface Window {
    renderCodexSharedMessages?: (target: HTMLElement, messages: DashboardCliSessionMessage[]) => void;
    renderCodexSharedBoard?: (target: HTMLElement, props: ComponentProps<typeof TaskBoard>) => void;
    renderCodexSharedHeader?: (target: HTMLElement, session: DashboardCliSessionSummary) => void;
    clearCodexSharedMessages?: (target: HTMLElement) => void;
  }
}

/** Public pages reuse the workspace renderer without starting authenticated dashboard polling. */
export function initializePublicMessages(): void {
  window.renderCodexSharedBoard = (target, props) => render(<SharedTaskBoard {...props}/>, target);
  window.renderCodexSharedHeader = (target, session) => render(<ConversationHeader session={session} readOnly />, target);
  window.clearCodexSharedMessages = target => render(null, target);
  window.renderCodexSharedMessages = (target, messages) => {
    render(<SharedTranscript messages={messages}/>, target);
  };
}

function SharedTranscript({ messages }: { messages: DashboardCliSessionMessage[] }) {
  const [notice, setNotice] = useState<DashboardNotice>();
  useEffect(() => notice ? scheduleDashboardToastDismiss(() => setNotice(undefined), notice.level === 'info' ? DASHBOARD_INFO_TOAST_DURATION_MS : DASHBOARD_TOAST_DURATION_MS) : undefined, [notice]);
  return <><div class="cli-workspace cli-message-surface"><div class="cli-session-messages"><SessionTranscript page="Shared conversation" messages={messages.slice(-2000).map((message, index) => ({ ...message, id: message.id ?? String(index) }))} running={messages.some(message => message.status === 'inProgress')} onActionFeedback={next => { if (next.level !== "info") setNotice(next); }}/></div></div>{notice ? createPortal(<div class="dashboard-notice-stack" aria-live="polite"><div class={`dashboard-notice is-${notice.level}`} role={notice.level === 'error' ? 'alert' : 'status'}><span>{notice.message}</span><button type="button" aria-label="Dismiss notification" onClick={() => setNotice(undefined)}>×</button></div></div>, document.body) : null}</>;
}
