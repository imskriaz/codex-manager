import { FeedbackText } from './feedbackText';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { CodexImportResultSummary } from '../../src/core/types';
import type { DashboardCopy, DashboardNotice, DashboardOAuthSessionDescriptor } from '../../src/domain/dashboard/types';
import { ApiAccountForm } from './apiAccountForm';
import { ImportResultPanel, ModalShell } from './components';
import type { SendAction } from './hookTypes';
import { ProviderSignInForm, signInProviderLabels, type SignInProvider } from './providerSignInForm';
import { CopyIcon, GlobeIcon, ImportIcon, SuccessIcon } from './icons';

type Method = 'sign-in' | SignInProvider | 'api' | 'file' | 'current';
const signInProviderOf = (method?: Method): SignInProvider | undefined => method === 'claude' || method === 'antigravity' ? method : undefined;

export function AccountKeyIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="9" r="4"/><path d="m11 12 8 8m-3-3 2-2m0 4 2-2"/></svg>;
}

function MethodButton(props: { title: string; detail?: string; icon: ComponentChildren; onClick: () => void; primary?: boolean }) {
  return <button class={`account-flow-method${props.primary ? ' is-primary' : ''}`} type="button" onClick={props.onClick}>
    <span class="account-flow-icon" aria-hidden="true">{props.icon}</span>
    <span><strong>{props.title}</strong>{props.detail ? <small>{props.detail}</small> : null}</span>
    <span class="account-flow-chevron" aria-hidden="true">›</span>
  </button>;
}

export function AddAccountModal(props: {
  sendAction: SendAction;
  open: boolean;
  inline?: boolean;
  connected: boolean;
  targetDeviceId?: string;
  title: string;
  reauthorizeIdentity?: string;
  tab: 'oauth' | 'import';
  recoveryImport: boolean;
  copy: DashboardCopy;
  oauthSession?: DashboardOAuthSessionDescriptor;
  oauthCallbackUrl: string;
  oauthError?: string;
  importFileReady: boolean;
  importJsonError?: string;
  importResult?: CodexImportResultSummary;
  currentImportFeedback?: DashboardNotice;
  currentImportFinished: boolean;
  copyFeedbackKey: string | null;
  prepareOAuthPending: boolean;
  startOAuthAutoPending: boolean;
  completeOAuthPending: boolean;
  importCurrentPending: boolean;
  importSharedPending: boolean;
  saveApiPending: boolean;
  onClose: () => void;
  onCreateOauthLink: () => void;
  onResetOAuth: () => void;
  onCopyOauthLink: () => void;
  onOpenInBrowser: () => void;
  onOauthCallbackChange: (value: string) => void;
  onCompleteOAuth: () => void;
  onImportCurrent: () => void;
  onImportFileSelected: (file: File) => void;
  onSubmitImport: () => void;
}) {
  const reconnect = props.reauthorizeIdentity !== undefined;
  const initial = props.tab === 'import' ? 'file' : reconnect ? 'sign-in' : undefined;
  const [method, setMethod] = useState<Method | undefined>(initial);
  const [fileName, setFileName] = useState('');
  const [manual, setManual] = useState(false);
  const [apiSaved, setApiSaved] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const options = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const link = props.oauthSession?.authUrl;
  const mutationPending = props.importCurrentPending || props.importSharedPending || props.saveApiPending;
  const busy = props.prepareOAuthPending || props.completeOAuthPending || mutationPending;
  const signInProvider = signInProviderOf(method);
  const headingText = method === 'sign-in' ? (link ? 'Authorize in your browser' : reconnect ? 'Sign in again' : 'Sign in with ChatGPT')
    : signInProvider ? `Sign in with ${signInProviderLabels[signInProvider]}`
    : method === 'api' ? (apiSaved ? 'API account saved' : 'Add an API key')
    : method === 'current' ? 'Import current sign-in'
    : method === 'file' ? (props.importResult ? 'Import results' : props.recoveryImport ? 'Recover accounts from JSON' : 'Import a JSON file')
    : 'Choose how to connect';
  useEffect(() => {
    if (!moved.current) return;
    if (method) heading.current?.focus();
    else options.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [method]);
  const choose = (next?: Method) => { moved.current = true; setMethod(next); };
  const back = () => { choose(); setFileName(''); setManual(false); setApiSaved(false); };
  const primary = (label: string, run: () => void, disabled = false) =>
    <button class="modal-primary-btn" type="button" disabled={disabled || !props.connected} onClick={run}>{label}</button>;
  const feedback = (notice: DashboardNotice) => <div class={`account-flow-feedback is-${notice.level}`} role={notice.level === 'error' ? 'alert' : 'status'}>{notice.level === 'info' ? <SuccessIcon /> : null}<FeedbackText message={notice.message} /></div>;
  const error = (message?: string) => message ? feedback({ level: 'error', message }) : null;

  const content = <div class="account-flow">
    {reconnect && props.reauthorizeIdentity ? <p class="account-flow-identity">{props.reauthorizeIdentity}</p> : null}
    {method ? <div class="account-flow-stage" aria-label="Connection progress">
      <span>{method === 'sign-in' ? (link ? '2 of 2' : '1 of 2') : 'Selected method'}</span>
      <span>{method === 'sign-in' ? (link ? 'Authorize' : 'Create link') : signInProvider ? 'Provider sign-in' : method === 'api' ? 'API key' : method === 'file' ? 'JSON import' : 'Current sign-in'}</span>
    </div> : null}
    <h2 ref={heading} tabIndex={-1}>{headingText}</h2>
    {!props.connected ? feedback({ level: 'warning', message: 'Offline. Reconnect to continue. Your details are kept while this panel is open.' }) : null}
    {!method ? <div ref={options} class="account-flow-methods">
      <MethodButton title="Sign in with ChatGPT" detail="Connect your ChatGPT subscription" icon={<GlobeIcon />} primary onClick={() => { choose('sign-in'); if (props.connected && !link && !props.prepareOAuthPending) props.onCreateOauthLink(); }} />
      <MethodButton title="Sign in with Claude" detail="Connect a Claude subscription" icon={<GlobeIcon />} onClick={() => choose('claude')} />
      <MethodButton title="Sign in with Antigravity" detail="Connect a Google account" icon={<GlobeIcon />} onClick={() => choose('antigravity')} />
      <MethodButton title="Add an API key" detail="OpenAI or Anthropic" icon={<AccountKeyIcon />} onClick={() => choose('api')} />
      <MethodButton title="Import a JSON file" detail="Restore from an account export" icon={<ImportIcon />} onClick={() => choose('file')} />
      <MethodButton title="Import current sign-in" detail="Codex, Claude and Antigravity logins on this system" icon={<ImportIcon />} onClick={() => choose('current')} />
    </div> : null}
    {method === 'sign-in' ? <>
      <p>{link ? 'Open the sign-in page and finish authorization there. Keep this panel open so Manager can detect it.' : reconnect ? 'Use the same ChatGPT account to renew its sign-in.' : 'Create a link to authorize Codex Manager with your ChatGPT account.'}</p>
      {error(props.oauthError)}
      {link ? <>
        <div class="account-flow-actions">
          <button class="modal-secondary-btn" type="button" onClick={props.onCopyOauthLink}><CopyIcon />{props.copyFeedbackKey === 'oauth-link' ? 'Link copied' : 'Copy link'}</button>
          <button class="modal-primary-btn" type="button" onClick={props.onOpenInBrowser}><GlobeIcon />Open sign-in</button>
        </div>
        {props.startOAuthAutoPending ? <p class="account-flow-wait" role="status"><span class="account-flow-dot" aria-hidden="true" />Waiting for authorization</p> : null}
        <details class="account-flow-fallback" open={manual} onToggle={event => setManual(event.currentTarget.open)}>
          <summary>Finish with a callback URL</summary>
          <form class="account-flow-fields" onSubmit={event => { event.preventDefault(); if (props.connected && !props.completeOAuthPending && props.oauthCallbackUrl.trim()) props.onCompleteOAuth(); }}>
            <label>Callback URL<textarea class="modal-input" rows={2} autoComplete="off" spellcheck={false} placeholder={props.oauthSession?.redirectUri} value={props.oauthCallbackUrl} readOnly={props.completeOAuthPending} onInput={event => props.onOauthCallbackChange(event.currentTarget.value)} /></label>
            <p>After signing in, copy the full redirect URL from your browser’s address bar and paste it here.</p>
            <div class="account-flow-actions"><button class="modal-primary-btn" type="submit" disabled={!props.connected || props.completeOAuthPending || !props.oauthCallbackUrl.trim()}>{props.completeOAuthPending ? 'Verifying…' : 'Verify and connect'}</button></div>
            {props.oauthError ? <label>Sign-in link<input class="modal-input" value={link} readOnly onFocus={event => event.currentTarget.select()} /></label> : null}
          </form>
        </details>
      </> : primary(props.prepareOAuthPending ? 'Creating link…' : 'Create sign-in link', props.onCreateOauthLink, busy)}
      <div class="account-flow-footer">
        {!reconnect ? <button type="button" class="account-flow-back" disabled={busy} onClick={back}>← Methods</button> : null}
        {link ? <button type="button" class="account-flow-back" disabled={busy || !props.connected} onClick={() => { setManual(false); props.onResetOAuth(); }}>Start over</button> : null}
      </div>
    </> : null}
    {signInProvider ? <ProviderSignInForm key={signInProvider} provider={signInProvider} connected={props.connected} targetDeviceId={props.targetDeviceId} sendAction={props.sendAction} onBack={back} onDone={props.inline ? back : props.onClose} /> : null}
    {method === 'api' ? apiSaved ? <>
      {feedback({ level: 'info', message: 'The provider verified your key and the account was saved.' })}
      <div class="account-flow-actions"><button type="button" class="modal-primary-btn" onClick={props.inline ? back : props.onClose}>Done</button></div>
    </> : <ApiAccountForm sendAction={props.sendAction} connected={props.connected} onBack={back} onSaved={() => setApiSaved(true)} /> : null}
    {method === 'file' ? <>
      {props.importResult ? <ImportResultPanel copy={props.copy} summary={props.importResult} /> : <p>Choose the JSON export you want to import. Manager will show what was added, updated, or skipped.</p>}
      {error(props.importJsonError)}
      <label class="account-flow-file"><ImportIcon /><span><strong>{fileName || 'Choose JSON file'}</strong><small>{fileName && !props.importJsonError ? (props.importFileReady ? 'Ready to import' : 'Reading file…') : 'JSON account export'}</small></span><input type="file" aria-label="Choose JSON file" accept=".json,application/json" disabled={props.importSharedPending} onChange={event => {
        const file = event.currentTarget.files?.[0];
        if (file) { setFileName(file.name); props.onImportFileSelected(file); }
        event.currentTarget.value = '';
      }} /></label>
      <div class="account-flow-actions">
        <button type="button" class="modal-secondary-btn" disabled={busy} onClick={props.tab === 'import' && !props.inline ? props.onClose : back}>{props.tab === 'import' && !props.inline ? 'Close' : 'Back'}</button>
        {primary(props.importSharedPending ? 'Importing…' : 'Import accounts', props.onSubmitImport, busy || !fileName || !props.importFileReady || Boolean(props.importResult))}
      </div>
    </> : null}
    {method === 'current' ? <>
      <p>Import the Codex, Claude and Antigravity logins, or the API keys, already used on this system.</p>
      {props.currentImportFeedback ? feedback(props.currentImportFeedback) : null}
      <div class="account-flow-actions">
        <button class="modal-secondary-btn" type="button" disabled={busy} onClick={back}>Back</button>
        {props.currentImportFinished ? <button type="button" class="modal-primary-btn" onClick={props.inline ? back : props.onClose}>Done</button>
          : primary(props.importCurrentPending ? 'Importing…' : 'Import sign-in', props.onImportCurrent, busy)}
      </div>
    </> : null}
  </div>;

  if (props.inline) return content;
  return <ModalShell open={props.open} title={props.title} closeLabel={props.copy.closeModal} className="dashboard-modal-compact account-flow-dialog" closeDisabled={mutationPending || props.prepareOAuthPending} closeOnBackdrop={false} onClose={props.onClose}>{content}</ModalShell>;
}
