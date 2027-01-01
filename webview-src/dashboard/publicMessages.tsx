import { render } from 'preact';
import type { ComponentChildren, ComponentProps } from 'preact';
import type { DashboardCliSessionMessage, DashboardCliSessionSummary } from '../../src/domain/dashboard/types';
import { deferredPanel } from './deferredPanel';
import type { TaskBoard } from './taskBoard';
import { DashboardToastContext, DashboardToastView, useDashboardNotice, useDashboardToast } from './toastView';
import { ConversationHeader, projectDisplayName, SessionTranscript } from './cliSessionsModal';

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
  window.renderCodexSharedBoard = (target, props) => render(<SharedNotices><SharedTaskBoard {...props}/></SharedNotices>, target);
  window.renderCodexSharedHeader = (target, session) => render(<ConversationHeader session={session} readOnly showProjectPath={false} projectLabel={session.projectPath ? projectDisplayName(session.projectPath) : undefined} />, target);
  window.clearCodexSharedMessages = target => render(null, target);
  window.renderCodexSharedMessages = (target, messages) => {
    render(<SharedNotices><SharedTranscript messages={messages}/></SharedNotices>, target);
  };
}

function SharedNotices({ children }: { children: ComponentChildren }) {
  const { notice, controller } = useDashboardToast();
  return <DashboardToastContext.Provider value={controller.show}>
    {children}
    <DashboardToastView notice={notice} onDismiss={() => notice && controller.dismiss(notice.id)} />
  </DashboardToastContext.Provider>;
}

function SharedTranscript({ messages }: { messages: DashboardCliSessionMessage[] }) {
  const notify = useDashboardNotice();
  return <div class="cli-workspace cli-message-surface"><div class="cli-session-messages"><SessionTranscript page="Shared conversation" messages={messages.slice(-2000).map((message, index) => ({ ...message, id: message.id ?? String(index) }))} running={messages.some(message => message.status === 'inProgress')} onActionFeedback={notify}/></div></div>;
}
