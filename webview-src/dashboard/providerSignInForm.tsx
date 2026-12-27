import { useEffect, useRef, useState } from 'preact/hooks';
import type { DashboardHostMessage, ProviderSignIn } from '../../src/domain/dashboard/types';
import type { SendAction } from './hookTypes';
import { CopyIcon, GlobeIcon, SuccessIcon } from './icons';

export type SignInProvider = ProviderSignIn['provider'];
export const signInProviderLabels: Record<SignInProvider, string> = { claude: 'Claude', antigravity: 'Antigravity' };
type Operation = 'signIn' | 'status' | 'submitCode' | 'cancel';
const POLL_MS = 2_000;

/** One sign-in flow for every provider with its own CLI login: open the official page, then paste the code it shows. */
export function ProviderSignInForm(props: { provider: SignInProvider; connected: boolean; targetDeviceId?: string; sendAction: SendAction; onBack?: () => void; onDone: () => void }) {
  const label = signInProviderLabels[props.provider];
  const [signIn, setSignIn] = useState<ProviderSignIn>();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [copied, setCopied] = useState(false);
  const requests = useRef(new Map<string, Operation>());
  const link = useRef<HTMLInputElement>(null);
  const latest = useRef({ props, signIn });
  latest.current = { props, signIn };
  const run = (operation: Operation, value?: string) => {
    const { sendAction, provider, targetDeviceId } = latest.current.props;
    const id = sendAction('manageProviderAccount', undefined, { providerAccountRequest: { provider, operation, ...(value ? { code: value } : {}) }, targetDeviceId, automatic: operation === 'status' });
    if (id) requests.current.set(id, operation);
    return Boolean(id);
  };
  const start = () => {
    setError(''); setSignIn(undefined); setCode(''); setSubmitted(false);
    setStarting(run('signIn'));
  };
  const waiting = signIn?.status === 'waiting';

  useEffect(() => {
    const receive = (event: MessageEvent<DashboardHostMessage>) => {
      const message = event.data;
      if (message?.type !== 'dashboard:action-result' || message.action !== 'manageProviderAccount') return;
      const operation = requests.current.get(message.requestId);
      if (!operation) return;
      requests.current.delete(message.requestId);
      if (operation === 'signIn') setStarting(false);
      if (message.status !== 'completed') {
        if (operation === 'submitCode') setSubmitted(false);
        // A missed status check is retried by the next poll.
        if (operation !== 'status') setError(message.error || `${label} sign-in was not confirmed. Try again.`);
        return;
      }
      const next = message.payload?.providerSignIn;
      if (!next) { if (operation === 'status') setError('The host restarted during sign-in. Your accounts were not changed. Start again.'); setSignIn(undefined); return; }
      setSignIn(next);
      if (next.status === 'failed') setError(next.message || `${label} sign-in did not finish. Try again.`);
    };
    window.addEventListener('message', receive);
    if (latest.current.props.connected) start();
    return () => {
      window.removeEventListener('message', receive);
      if (latest.current.signIn?.status === 'waiting') run('cancel');
    };
  }, []);
  useEffect(() => {
    if (!waiting || !props.connected) return;
    const timer = setInterval(() => { if (![...requests.current.values()].includes('status')) run('status'); }, POLL_MS);
    const stale = setInterval(() => requests.current.clear(), 60_000);
    return () => { clearInterval(timer); clearInterval(stale); };
  }, [waiting, props.connected]);

  const copy = async () => {
    try { await navigator.clipboard.writeText(signIn!.url!); setCopied(true); }
    catch { link.current?.focus(); link.current?.select(); setCopied(false); }
  };
  if (signIn?.status === 'completed') return <>
    <p class="account-flow-feedback is-info" role="status"><SuccessIcon /><span>{signIn.message}</span></p>
    <div class="account-flow-actions"><button type="button" class="modal-primary-btn" onClick={props.onDone}>Done</button></div>
  </>;
  return <>
    <p>{waiting ? `Open the official ${label} page, sign in with the account you want to add, then paste the code it shows.` : starting ? `Preparing the official ${label} sign-in page…` : `Create a link to sign in with your ${label} account. Accounts you already added stay saved.`}</p>
    {!props.connected ? <p class="account-flow-feedback is-warning" role="status">Offline. Reconnect to continue.</p> : null}
    {error ? <p class="account-flow-feedback is-error" role="alert">{error}</p> : null}
    {waiting && signIn?.url ? <>
      <div class="account-flow-actions">
        <button class="modal-secondary-btn" type="button" onClick={() => void copy()}><CopyIcon />{copied ? 'Link copied' : 'Copy link'}</button>
        <a class="modal-primary-btn" href={signIn.url} target="_blank" rel="noopener noreferrer"><GlobeIcon />Open sign-in</a>
      </div>
      <form class="account-flow-fields" onSubmit={event => { event.preventDefault(); if (props.connected && !submitted && code.trim()) { setError(''); setSubmitted(run('submitCode', code.trim())); setCode(''); } }}>
        <label>Sign-in link<input ref={link} class="modal-input" readOnly value={signIn.url} onFocus={event => event.currentTarget.select()} /></label>
        <label>Code from the sign-in page<input class="modal-input" autoComplete="off" spellcheck={false} value={code} disabled={submitted} onInput={event => setCode(event.currentTarget.value)} /></label>
        <div class="account-flow-actions"><button class="modal-primary-btn" type="submit" disabled={!props.connected || submitted || !code.trim()}>{submitted ? 'Verifying…' : 'Verify and connect'}</button></div>
      </form>
      <p class="account-flow-wait" role="status"><span class="account-flow-dot" aria-hidden="true" />{submitted ? 'Checking the code' : 'Waiting for the code'}</p>
    </> : <div class="account-flow-actions"><button class="modal-primary-btn" type="button" disabled={starting || !props.connected} onClick={start}>{starting ? 'Creating link…' : error ? 'Try again' : 'Create sign-in link'}</button></div>}
    {props.onBack ? <div class="account-flow-footer"><button type="button" class="account-flow-back" onClick={props.onBack}>← Methods</button></div> : null}
  </>;
}
