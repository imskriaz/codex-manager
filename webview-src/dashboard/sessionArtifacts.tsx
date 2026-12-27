import { useEffect, useRef, useState } from 'preact/hooks';
import type { SessionArtifact, SessionArtifactKind, SessionArtifactRequest } from '../../src/domain/sessionArtifacts';
import { MAX_SESSION_ARTIFACT_FILE_BYTES } from '../../src/domain/sessionArtifacts';
import type { DashboardNotice } from '../../src/domain/dashboard/types';
import { ModalShell } from './primitives';
import { ShareLinkField } from './shareControls';
import type { useWorkspaceRequest } from './workspaceRequest';
import { FeedbackText } from './feedbackText';

const sources = {
  file: {
    name: 'File', label: 'Choose file', placeholder: '',
    help: 'Up to 8 MiB. HTML previews. Other files download.'
  },
  app: {
    name: 'Running app', label: 'Local HTTP URL or port', placeholder: 'http://localhost:3000',
    help: 'Keep the app running on this host. Use relative URLs.'
  },
  link: { name: 'Existing URL', label: 'Public URL', placeholder: 'https://example.com/report', help: '' }
} satisfies Record<SessionArtifactKind, { name: string; label: string; placeholder: string; help: string }>;
const sourceKinds = Object.keys(sources) as SessionArtifactKind[];
type ArtifactChange = Exclude<SessionArtifactRequest, { operation: 'list' }>;

export type ArtifactManagerRequest = ReturnType<typeof useWorkspaceRequest>;

function readFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const timer = setTimeout(() => reader.abort(), 10_000);
    reader.onload = () => {
      clearTimeout(timer);
      const result = typeof reader.result === 'string' ? reader.result : '';
      const separator = result.indexOf(',');
      if (separator < 0) reject(new Error('The file could not be read. Choose it again.'));
      else resolve(result.slice(separator + 1));
    };
    reader.onerror = reader.onabort = () => {
      clearTimeout(timer);
      reject(new Error('The file could not be read. Choose it again.'));
    };
    reader.readAsDataURL(file);
  });
}

export function SessionArtifactsModal(props: { request: ArtifactManagerRequest; onClose: () => void; onBack: () => void }) {
  const [items, setItems] = useState<SessionArtifact[]>([]);
  const [creating, setCreating] = useState(false);
  const [kind, setKind] = useState<SessionArtifactKind>('file');
  const [title, setTitle] = useState('');
  const [source, setSource] = useState('');
  const [file, setFile] = useState<File>();
  const fileInput = useRef<HTMLInputElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string>();
  const [listAttempt, setListAttempt] = useState(0);
  const [pending, setPending] = useState<{ operation: 'create' } | { operation: 'revoke'; id: string }>();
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
      if (!result.sessionArtifacts) throw new Error('Links unavailable. Refresh to retry.');
      if (current && initialRevision === revision.current) setItems(result.sessionArtifacts);
    }).catch((error: unknown) => {
      if (current && initialRevision === revision.current) setListError(error instanceof Error ? error.message : String(error));
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; mounted.current = false; };
  }, [props.request, listAttempt]);

  const change = async (operation: { operation: 'create' } | { operation: 'revoke'; id: string }) => {
    if (running.current) return;
    running.current = true;
    setPending(operation);
    setNotice(undefined);
    try {
      let artifactRequest: ArtifactChange;
      if (operation.operation === 'revoke') artifactRequest = operation;
      else if (kind === 'file') {
        if (!file) throw new Error('Choose a file to upload.');
        artifactRequest = { operation: 'create', kind, title: title.trim(), upload: { name: file.name, base64: await readFileBase64(file) } };
      } else artifactRequest = { operation: 'create', kind, title: title.trim(), source: source.trim() };
      if (!mounted.current) return;
      const result = await props.request('sessionArtifact', { artifactRequest, confirmed });
      if (!mounted.current) return;
      if (!result.sessionArtifacts) throw new Error('Change unconfirmed. Refresh before retrying.');
      revision.current++;
      setItems(result.sessionArtifacts);
      setListError(undefined);
      setLoading(false);
      if (operation.operation === 'create') {
        setTitle('');
        setSource('');
        setFile(undefined);
        if (fileInput.current) fileInput.current.value = '';
        setConfirmed(false);
        setCreating(false);
      }
      setNotice(result.notice ?? { level: 'info', message: operation.operation === 'create' ? 'Link created.' : 'Link revoked.' });
    } catch (error) {
      if (mounted.current) setNotice({ level: 'error', message: error instanceof Error ? error.message : String(error) });
    } finally {
      running.current = false;
      if (mounted.current) setPending(undefined);
    }
  };

  const busy = pending !== undefined;
  const selected = sources[kind];
  const canCreate = confirmed && !!title.trim() && (kind === 'file' ? !!file : !!source.trim());
  const status = notice ? <p class={`artifact-feedback is-${notice.level}`} role={notice.level === 'error' ? 'alert' : 'status'}><FeedbackText message={notice.message} /></p> : null;
  return <ModalShell open title="Artifact Manager" closeLabel="Close Artifact Manager" className="dashboard-modal-compact share-dialog artifact-dialog" closeDisabled={busy} onClose={props.onClose}>
    {creating ? <form class="artifact-form" onSubmit={event => {
      event.preventDefault();
      if (canCreate) void change({ operation: 'create' });
    }}>
      <div class="artifact-toolbar">
        <h2>New share link</h2>
        <button type="button" class="artifact-quiet" disabled={busy} onClick={() => { setCreating(false); setFile(undefined); setConfirmed(false); setNotice(undefined); }}>Back to links</button>
      </div>
      <fieldset class="artifact-sources" disabled={busy}>
        <legend class="sr-only">Source type</legend>
        <div>{sourceKinds.map(value => <label key={value}>
          <input type="radio" name="artifact-source-kind" checked={kind === value} onChange={() => {
            setKind(value);
            setSource('');
            setFile(undefined);
            setConfirmed(false);
          }} />
          {sources[value].name}
        </label>)}</div>
      </fieldset>
      <label class="artifact-field">Link title
        <input type="text" required value={title} maxLength={120} disabled={busy} placeholder="e.g. Release notes" onInput={event => setTitle(event.currentTarget.value)} />
      </label>
      <div class="artifact-source">
        <label class="artifact-field">{selected.label}
          {kind === 'file' ? <input ref={fileInput} type="file" disabled={busy} required aria-describedby="artifact-source-help" onChange={event => {
            const selectedFile = event.currentTarget.files?.[0];
            setConfirmed(false);
            if (selectedFile && selectedFile.size > MAX_SESSION_ARTIFACT_FILE_BYTES) {
              event.currentTarget.value = '';
              setFile(undefined);
              setNotice({ level: 'error', message: 'Choose a file of up to 8 MiB.' });
            } else {
              setFile(selectedFile);
              setNotice(undefined);
            }
          }} /> : <input type="text" required value={source} maxLength={2048} disabled={busy} placeholder={selected.placeholder}
            spellcheck={false} autoCapitalize="off" aria-describedby={selected.help ? 'artifact-source-help' : undefined}
            onInput={event => { setSource(event.currentTarget.value); setConfirmed(false); }} />}
        </label>
        {selected.help ? <p id="artifact-source-help">{selected.help}</p> : null}
      </div>
      {status}
      <div class="artifact-publish">
        <label class="artifact-consent">
          <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.currentTarget.checked)} />
          <span><strong>Allow public access</strong><small>Anyone with the link can open it.</small></span>
        </label>
        <button type="submit" class="modal-primary-btn" disabled={busy || !canCreate}>
          {pending?.operation === 'create' ? 'Creating…' : 'Create link'}
        </button>
      </div>
    </form> : <section class="artifact-links" aria-labelledby="artifact-links-title">
      <div class="artifact-toolbar">
        <h2 id="artifact-links-title">Active links{items.length ? ` (${items.length})` : ''}</h2>
        <div class="artifact-actions">
          <button type="button" class="artifact-quiet" disabled={busy || loading} onClick={() => setListAttempt(attempt => attempt + 1)}>Refresh</button>
          <button type="button" class="modal-primary-btn" disabled={busy} onClick={() => { setNotice(undefined); setCreating(true); }}>New link</button>
        </div>
      </div>
      {status}
      {loading ? <p class="artifact-list-status" role="status">Loading links…</p> : null}
      {listError ? <p class="artifact-feedback is-error" role="alert"><FeedbackText message={listError} /></p> : null}
      {!loading && !listError && !items.length ? <p class="artifact-list-status">No active links.</p> : null}
      {items.length ? <ul class="artifact-link-list">{items.map(item => <li key={item.id} class="artifact-link-card">
        <ShareLinkField url={item.url} label={item.title} disabled={busy} onFeedback={feedback => { if (!running.current) setNotice(feedback); }} />
        <div class="artifact-link-side">
          <small>{sources[item.kind].name}<span aria-hidden="true"> · </span>{item.expiresAt === 0 ? <span>No expiry</span> : <span>Expires <time dateTime={new Date(item.expiresAt).toISOString()}>{new Date(item.expiresAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time></span>}</small>
          <div class="artifact-actions">
            <a class="artifact-quiet" href={item.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${item.title}`}>Open ↗</a>
            <button type="button" class="artifact-quiet artifact-revoke" disabled={busy} onClick={() => void change({ operation: 'revoke', id: item.id })} aria-label={`Revoke ${item.title}`}>
              {pending?.operation === 'revoke' && pending.id === item.id ? 'Revoking…' : 'Revoke'}
            </button>
          </div>
        </div>
      </li>)}</ul> : null}
      <footer class="artifact-footer"><button type="button" class="artifact-quiet" disabled={busy} onClick={props.onBack}><span aria-hidden="true">←</span> Back to Tools</button></footer>
    </section>}
  </ModalShell>;
}
