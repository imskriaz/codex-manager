import { useEffect, useRef, useState } from 'preact/hooks';
import type { SessionArtifact, SessionArtifactKind, SessionArtifactRequest } from '../../src/domain/sessionArtifacts';
import type { DashboardNotice } from '../../src/domain/dashboard/types';
import { ModalShell } from './primitives';
import { ShareLinkField } from './shareControls';
import type { useWorkspaceRequest } from './workspaceRequest';

const sources = {
  file: {
    name: 'Project file', label: 'Path relative to the project', placeholder: 'dist/report.html',
    help: 'HTML opens as a single-file preview. Other files download.'
  },
  app: {
    name: 'Running app', label: 'Local HTTP URL or port', placeholder: 'http://localhost:3000',
    help: 'Keep the app running. Use relative URLs for its routes and assets.'
  },
  link: { name: 'Existing URL', label: 'Public URL', placeholder: 'https://example.com/report', help: '' }
} satisfies Record<SessionArtifactKind, { name: string; label: string; placeholder: string; help: string }>;
const sourceKinds = Object.keys(sources) as SessionArtifactKind[];
type ArtifactChange = Exclude<SessionArtifactRequest, { operation: 'list' }>;

export function SessionArtifactsModal(props: { request: ReturnType<typeof useWorkspaceRequest>; onClose: () => void }) {
  const [items, setItems] = useState<SessionArtifact[]>([]);
  const [kind, setKind] = useState<SessionArtifactKind>('file');
  const [title, setTitle] = useState('');
  const [source, setSource] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string>();
  const [listAttempt, setListAttempt] = useState(0);
  const [pending, setPending] = useState<ArtifactChange>();
  const [notice, setNotice] = useState<DashboardNotice>();
  const mounted = useRef(false);
  const revision = useRef(0);
  const running = useRef(false);

  useEffect(() => {
    mounted.current = true;
    const initialRevision = revision.current;
    let current = true;
    setLoading(true);
    setListError(undefined);
    void props.request('sessionArtifact', { artifactRequest: { operation: 'list' } }).then(result => {
      if (!result.sessionArtifacts) throw new Error('The system did not return the active links.');
      if (current && initialRevision === revision.current) setItems(result.sessionArtifacts);
    }).catch((error: unknown) => {
      if (current && initialRevision === revision.current) setListError(error instanceof Error ? error.message : String(error));
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; mounted.current = false; };
  }, [props.request, listAttempt]);

  const change = async (operation: ArtifactChange) => {
    if (running.current) return;
    running.current = true;
    setPending(operation);
    setNotice(undefined);
    try {
      const result = await props.request('sessionArtifact', { artifactRequest: operation, confirmed });
      if (!mounted.current) return;
      if (!result.sessionArtifacts) throw new Error('The system did not return the updated links. Refresh the list before retrying.');
      revision.current++;
      setItems(result.sessionArtifacts);
      setListError(undefined);
      setLoading(false);
      if (operation.operation === 'create') {
        setTitle('');
        setSource('');
        setConfirmed(false);
      }
      setNotice(result.notice ?? { level: 'info', message: operation.operation === 'create' ? 'Artifact link created.' : 'Artifact link revoked.' });
    } catch (error) {
      if (mounted.current) setNotice({ level: 'error', message: error instanceof Error ? error.message : String(error) });
    } finally {
      running.current = false;
      if (mounted.current) setPending(undefined);
    }
  };

  const busy = pending !== undefined;
  const selected = sources[kind];
  return <ModalShell open title="Session artifacts" closeLabel="Close session artifacts" className="dashboard-modal-compact share-dialog artifact-dialog" closeDisabled={busy} onClose={props.onClose}>
    <form class="artifact-form" onSubmit={event => {
      event.preventDefault();
      if (confirmed && title.trim() && source.trim()) void change({ operation: 'create', kind, title: title.trim(), source: source.trim() });
    }}>
      <fieldset class="artifact-sources" disabled={busy}>
        <legend>What do you want to share?</legend>
        <div>{sourceKinds.map(value => <label key={value}>
          <input type="radio" name="artifact-source-kind" checked={kind === value} onChange={() => {
            setKind(value);
            setSource('');
            setConfirmed(false);
          }} />
          {sources[value].name}
        </label>)}</div>
      </fieldset>
      <label class="artifact-field">Link title
        <input type="text" required value={title} maxLength={120} disabled={busy} placeholder="Name shown in the link list" onInput={event => setTitle(event.currentTarget.value)} />
      </label>
      <div class="artifact-source">
        <label class="artifact-field">{selected.label}
          <input type="text" required value={source} maxLength={2048} disabled={busy} placeholder={selected.placeholder}
            spellcheck={false} autoCapitalize="off" aria-describedby={selected.help ? 'artifact-source-help' : undefined}
            onInput={event => { setSource(event.currentTarget.value); setConfirmed(false); }} />
        </label>
        {selected.help ? <p id="artifact-source-help">{selected.help}</p> : null}
      </div>
      <div class="artifact-publish">
        <label class="artifact-consent">
          <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.currentTarget.checked)} />
          <span><strong>Allow public access</strong><small>Anyone with the link can open it for up to 24 hours.</small></span>
        </label>
        <button type="submit" class="modal-primary-btn" disabled={busy || !confirmed || !title.trim() || !source.trim()}>
          {pending?.operation === 'create' ? 'Creating link…' : 'Create share link'}
        </button>
      </div>
    </form>
    {notice ? <p class={`share-outcome is-${notice.level}`} role={notice.level === 'error' ? 'alert' : 'status'}>{notice.message}</p> : null}
    <section class="artifact-links" aria-labelledby="artifact-links-title">
      <div class="artifact-links-heading">
        <h2 id="artifact-links-title">Active links{items.length ? ` (${items.length})` : ''}</h2>
        <button type="button" class="artifact-refresh" disabled={busy || loading} onClick={() => setListAttempt(attempt => attempt + 1)}>Refresh</button>
      </div>
      {loading ? <p class="artifact-list-status" role="status">Loading active links…</p> : null}
      {listError ? <p class="share-outcome is-error" role="alert">{listError}</p> : null}
      {!loading && !listError && !items.length ? <p class="artifact-list-status">No active links for this session.</p> : null}
      {items.length ? <ul class="artifact-link-list">{items.map(item => <li key={item.id} class="artifact-link-card">
        <ShareLinkField url={item.url} label={item.title} disabled={busy} onFeedback={feedback => { if (!running.current) setNotice(feedback); }} />
        <div class="artifact-link-footer">
          <small>{sources[item.kind].name}<span aria-hidden="true"> · </span><span>Expires <time dateTime={new Date(item.expiresAt).toISOString()}>{new Date(item.expiresAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time></span></small>
          <div>
            <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${item.title}`}>Open ↗</a>
            <button type="button" class="artifact-revoke" disabled={busy} onClick={() => void change({ operation: 'revoke', id: item.id })} aria-label={`Revoke ${item.title}`}>
              {pending?.operation === 'revoke' && pending.id === item.id ? 'Revoking…' : 'Revoke'}
            </button>
          </div>
        </div>
      </li>)}</ul> : null}
    </section>
  </ModalShell>;
}
