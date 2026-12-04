import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { ModalShell } from './primitives';
import { copyWorkspaceText } from './clipboard';
import { maintainCliQueues, readCliQueueStatuses, type CliQueuedMessage, type CliQueueStatus } from './cliMessageQueue';
import { SessionArtifactsModal, type ArtifactManagerRequest } from './sessionArtifacts';

const messageStates: Record<CliQueuedMessage['state'], string> = {
  queued: 'Waiting',
  sending: 'Sending',
  sent: 'Sent',
  failed: 'Failed',
  uncertain: 'Needs confirmation'
};

function queueState(queue: CliQueueStatus) {
  if (queue.error || queue.items.some(item => item.state === 'failed' || item.state === 'uncertain')) {
    return { label: 'Needs attention', tone: 'warning' };
  }
  if (queue.items.some(item => item.state === 'sending')) {
    return { label: 'Sending', tone: 'info' };
  }
  return queue.ready ? { label: 'Ready', tone: 'ready' } : { label: 'Loading', tone: 'neutral' };
}

function messageText(item: CliQueuedMessage) {
  return item.draft.text.trim() ? item.draft.text : item.draft.attachments[0]?.name ?? 'Attachment';
}

type QueueNotice = { text: string; tone: 'neutral' | 'success' | 'warning' | 'error' };

function QueueGlyph() {
  return <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M7 5h9M7 10h9M7 15h6M4 5h.01M4 10h.01M4 15h.01" /></svg>;
}

export function QueueToolsMenuItem(props: { icon?: ComponentChildren; artifactRequest?: ArtifactManagerRequest } = {}) {
  const [view, setView] = useState<'tools' | 'queues' | 'artifacts'>();
  const [queues, setQueues] = useState<CliQueueStatus[]>();
  const [loadError, setLoadError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<QueueNotice>();
  const [clearTarget, setClearTarget] = useState<'all' | { scope: string; preview: string }>();
  const generation = useRef(0);
  const working = useRef(false);
  const toolsEntry = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const clearDescriptionId = useId();
  const selectedQueue = typeof clearTarget === 'object' ? clearTarget : undefined;

  useLayoutEffect(() => {
    if (view === 'queues') backButton.current?.focus();
    if (view === 'tools') toolsEntry.current?.focus();
  }, [view]);

  useEffect(() => {
    if (view !== 'queues') {
      return;
    }
    let disposed = false;
    const refresh = () => {
      if (working.current) return;
      const epoch = generation.current;
      void readCliQueueStatuses().then(value => {
        if (!disposed && epoch === generation.current) {
          setQueues(value);
          setLoadError(undefined);
        }
      }, error => {
        if (!disposed && epoch === generation.current) {
          setLoadError(String(error));
        }
      });
    };
    refresh();
    const timer = setInterval(refresh, 2_000);
    return () => { disposed = true; clearInterval(timer); };
  }, [view]);

  const maintain = async (clear: boolean, scope?: string) => {
    if (working.current) {
      return;
    }
    working.current = true;
    setBusy(true);
    setNotice({ text: scope ? 'Deleting saved messages…' : clear ? 'Clearing saved queues…' : 'Checking queues…', tone: 'neutral' });
    setClearTarget(undefined);
    const epoch = ++generation.current;
    try {
      const result = scope === undefined ? await maintainCliQueues(clear) : await maintainCliQueues(true, scope);
      const updated = await readCliQueueStatuses();
      if (epoch !== generation.current) {
        return;
      }
      setQueues(updated);
      setLoadError(undefined);
      if (scope !== undefined) {
        setNotice(result.updated
          ? { text: 'Saved messages removed from the selected queue. Sends already in progress continue.', tone: 'success' }
          : { text: 'Could not delete this queue. It may be in use or storage may be unavailable.', tone: 'warning' });
        return;
      }
      const summary = `${clear ? 'Cleared' : 'Checked'} ${result.updated} queue${result.updated === 1 ? '' : 's'}.`;
      const warning = result.skipped ? ` Could not update ${result.skipped} due to an active sender or unavailable storage.` : '';
      const detail = clear ? ' Sends already in progress continue.' : ' Unconfirmed deliveries are preserved for review.';
      setNotice({ text: summary + warning + detail, tone: result.skipped ? 'warning' : 'success' });
    } catch (error) {
      if (epoch === generation.current) {
        setNotice({ text: `Queue operation failed: ${String(error)}`, tone: 'error' });
      }
    } finally {
      working.current = false;
      if (epoch === generation.current) {
        setBusy(false);
      }
    }
  };

  const cancelClear = () => {
    setClearTarget(undefined);
    setNotice({ text: selectedQueue ? 'Queue deletion cancelled.' : 'Queue clearing cancelled.', tone: 'neutral' });
  };
  const copyQueue = async (queue: CliQueueStatus) => {
    const epoch = generation.current;
    try {
      const text = queue.items.map(({ draft }) => [draft.text, ...draft.attachments.map(file => `Attachment: ${file.name}`)].filter(Boolean).join('\n')).join('\n\n');
      await copyWorkspaceText(text);
      if (epoch === generation.current) setNotice({ text: 'Queue text copied to the clipboard.', tone: 'success' });
    } catch {
      if (epoch === generation.current) setNotice({ text: 'Could not copy queue text. Clipboard access may be blocked.', tone: 'error' });
    }
  };
  const rows = queues?.map(queue => ({ queue, state: queueState(queue) }))
    .sort((left, right) => Number(right.state.tone === 'warning') - Number(left.state.tone === 'warning'));
  const total = queues?.reduce((count, queue) => count + queue.items.length, 0) ?? 0;
  const attention = rows?.filter(({ state }) => state.tone === 'warning').length ?? 0;

  return <>
    <button type="button" role="menuitem" onClick={() => {
      setQueues(undefined);
      setLoadError(undefined);
      setNotice(undefined);
      setView('tools');
    }}>{props.icon}Tools</button>
    <ModalShell
      open={view === 'tools' || view === 'queues'}
      title={view === 'queues' ? 'Queue status' : 'Tools'}
      closeLabel={view === 'queues' ? 'Close queue status' : 'Close tools'}
      className={`dashboard-modal-compact queue-tools-modal${view === 'tools' ? ' queue-tools-home' : ''}`}
      closeDisabled={busy}
      onClose={() => { generation.current++; setView(undefined); setClearTarget(undefined); }}
    >
      {view === 'tools' ? <>
        <button ref={toolsEntry} type="button" class="queue-tools-entry" onClick={() => setView('queues')}>
          <span class="queue-tools-glyph"><QueueGlyph /></span>
          <span class="queue-tools-row-copy"><strong>Queue status</strong><small>Review and manage messages saved in this browser</small></span>
        </button>
        {props.artifactRequest ? <button type="button" class="queue-tools-entry" onClick={() => setView('artifacts')}>
          <span class="queue-tools-glyph" aria-hidden="true"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M8 12l4-4M7 13l-1 1a2.8 2.8 0 0 1-4-4l3-3a2.8 2.8 0 0 1 4 0m4 0 1-1a2.8 2.8 0 0 1 4 4l-3 3a2.8 2.8 0 0 1-4 0" /></svg></span>
          <span class="queue-tools-row-copy"><strong>Artifact Manager</strong><small>Create and revoke public links on this system</small></span>
        </button> : null}
      </> : (
        <div class="queue-tools-content">
          <div class="queue-tools-overview">
            <div class="queue-tools-summary" role="status">
              {rows ? <>
                <span><strong>{rows.length}</strong> {rows.length === 1 ? 'queue' : 'queues'}</span>
                <span><strong>{total}</strong> {total === 1 ? 'message' : 'messages'}</span>
                {attention > 0 ? <span class="is-warning"><strong>{attention}</strong> {attention === 1 ? 'needs attention' : 'need attention'}</span> : null}
              </> : loadError ? <span>Queue status unavailable</span> : <span>Loading queues…</span>}
            </div>
            <span class="queue-tools-location">This browser</span>
          </div>
          <div class="queue-tools-feedback" role="status">
            {notice ? <p class={`queue-tools-notice is-${notice.tone}`}>{notice.text}</p> : null}
            {loadError ? <p class="queue-tools-notice is-error" role="alert">Could not read saved queues: {loadError}</p> : null}
          </div>
          {rows?.length ? <div class="queue-tools-list">
            {rows.map(({ queue, state }) => (
              <div class="queue-tools-row" key={queue.scope}>
                <details>
                  <summary tabIndex={0}>
                    <span class="queue-tools-row-copy">
                      <span class="queue-tools-preview" title={queue.scope}>
                        {queue.items[0] ? messageText(queue.items[0]) : queue.error ? 'Queue unavailable' : 'Empty queue'}
                      </span>
                      <span class="queue-tools-meta">
                        {queue.active ? 'Open queue' : 'Saved queue'} · {queue.items.length} {queue.items.length === 1 ? 'message' : 'messages'}
                      </span>
                    </span>
                    <span class={`queue-tools-state is-${state.tone}`}>{state.label}</span>
                  </summary>
                  <div class="queue-tools-details">
                    {queue.error ? <p class="queue-tools-notice is-error" role="alert">{queue.error}</p> : null}
                    {queue.items.map(item => (
                      <article key={item.id}>
                        <strong class={`queue-tools-item-state is-${item.state}`}>{messageStates[item.state]}</strong>
                        <p>{messageText(item)}</p>
                        {item.error ? <p class="queue-tools-item-error">{item.error}</p> : null}
                      </article>
                    ))}
                  </div>
                </details>
                <div class="queue-tools-row-actions" role="group" aria-label="Queue actions">
                  <button type="button" aria-label="Copy queue text" title="Copy queue text" disabled={busy || !queue.items.length} onClick={() => { void copyQueue(queue); }}>
                    <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" /><path d="M5 13a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2" /></svg>
                  </button>
                  <button type="button" class="queue-tools-delete" aria-label="Delete queue" title="Delete queue" disabled={busy || !!loadError || (!!queue.items.length && queue.items.every(item => item.state === 'sending'))} onClick={() => setClearTarget({ scope: queue.scope, preview: queue.items[0] ? messageText(queue.items[0]).slice(0, 160) : 'Queue unavailable' })}>
                    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M8 8v6m4-6v6" /></svg>
                  </button>
                </div>
              </div>
            ))}
          </div> : rows && !loadError ? <div class="queue-tools-empty">
            <span class="queue-tools-glyph"><QueueGlyph /></span>
            <div><strong>No saved message queues</strong><p>Messages waiting to send will appear here.</p></div>
          </div> : null}
          <footer class="queue-tools-footer">
            <button ref={backButton} type="button" class="modal-secondary-btn queue-tools-back" disabled={busy} onClick={() => { setNotice(undefined); setView('tools'); }}>Back to Tools</button>
            <div class="queue-tools-actions">
              <button type="button" class="modal-secondary-btn queue-tools-clear" disabled={busy || !!loadError || !rows?.length} onClick={() => setClearTarget('all')}>Clear all</button>
              <button type="button" class="modal-primary-btn" disabled={busy || (!loadError && !rows?.length)} onClick={() => { void maintain(false); }}>{busy ? 'Working…' : 'Fix queues'}</button>
            </div>
          </footer>
        </div>
      )}
    </ModalShell>
    {view === 'artifacts' && props.artifactRequest ? <SessionArtifactsModal request={props.artifactRequest} onClose={() => setView(undefined)} onBack={() => setView('tools')} /> : null}
    <ModalShell
      open={!!view && !!clearTarget}
      title={selectedQueue ? 'Delete this queue?' : 'Clear all saved queues?'}
      closeLabel="Cancel clearing queues"
      className="dashboard-modal-compact dashboard-confirm-modal"
      closeDisabled={busy}
      onClose={cancelClear}
    >
      <p class="dialog-description" id={clearDescriptionId}>{selectedQueue ? 'Remove saved messages from this queue. ' : 'Remove waiting and saved messages in this browser. '}Sends already in progress continue.</p>
      {selectedQueue ? <p class="queue-tools-delete-preview">{selectedQueue.preview}</p> : null}
      <div class="dialog-actions">
        <button type="button" class="modal-secondary-btn" disabled={busy} onClick={cancelClear}>Cancel</button>
        <button type="button" class="modal-primary-btn queue-tools-confirm-clear" aria-describedby={clearDescriptionId} disabled={busy} onClick={() => { void maintain(true, selectedQueue?.scope); }}>{selectedQueue ? 'Delete queue' : 'Clear all'}</button>
      </div>
    </ModalShell>
  </>;
}
