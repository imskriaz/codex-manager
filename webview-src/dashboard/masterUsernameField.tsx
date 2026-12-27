import { ModalShell } from './primitives';
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { DashboardHostMessage } from "../../src/domain/dashboard/types";
import type { SendAction } from "./hookTypes";
import { CopyIcon, EditTagsIcon, ToolIcon } from "./icons";

const MASTER_USERNAME = /^[a-z0-9][a-z0-9._-]{1,63}$/i;

export function MasterUsernameField(props: { sendAction: SendAction; authenticatedMaster?: boolean }) {
  const id = useId();
  const local = document.documentElement.dataset['dashboardHost'] !== "browser" || document.documentElement.dataset['dashboardRemote'] === "false";
  const available = local || props.authenticatedMaster === true;
  const [username, setUsername] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
  const [managed, setManaged] = useState(false);
  const [confirmRotation, setConfirmRotation] = useState(false);
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<{ id: string; action: "getMasterUsername" | "rotateMasterUsername"; timer: number }>();
  const send = useRef(props.sendAction); send.current = props.sendAction;

  const chosen = draft.trim();
  const run = (action: "getMasterUsername" | "rotateMasterUsername", next?: string) => {
    if (request.current) return;
    setPending(true); if(action==="getMasterUsername")setConfirmRotation(false);
    setStatus(action === "getMasterUsername" ? "Loading username…" : next ? "Saving username…" : "Creating a random username…");
    const id = send.current(action, undefined, { targetDeviceId: "local", ...(action === "rotateMasterUsername" ? { masterUsername: username, confirmed: true, ...(next ? { newMasterUsername: next } : {}) } : {}) });
    const timer = window.setTimeout(() => {
      request.current = undefined; setPending(false); setNeedsReload(true);
      setStatus(action === "rotateMasterUsername" ? "The new username was not confirmed. Reload it before retrying." : "The username could not be loaded. Reconnect and retry.");
    }, 10_000);
    request.current = { id, action, timer };
  };

  useEffect(() => {
    if (!available) return;
    const receive = (event: MessageEvent<DashboardHostMessage>) => {
      const result = event.data, current = request.current;
      if (result?.type === "dashboard:action-result" && result.action === "rotateMasterUsername" && result.status === "completed" && result.payload?.masterUsername) {
        setUsername(result.payload.masterUsername); setManaged(result.payload.masterUsernameManaged === true); setNeedsReload(false);setConfirmRotation(false);
        setStatus("Username saved. Use it at your next sign-in.");
      }
      if (result?.type !== "dashboard:action-result" || !current || result.requestId !== current.id) return;
      window.clearTimeout(current.timer); request.current = undefined; setPending(false);
      if (result.status === "completed" && result.payload?.masterUsername) {
        setUsername(result.payload.masterUsername); setManaged(result.payload.masterUsernameManaged === true); setNeedsReload(false);setConfirmRotation(false);
        setStatus(current.action === "rotateMasterUsername" ? "Username saved. Use it at your next sign-in." : "");
      } else {
        setNeedsReload(true);
        setStatus(result.error || "The username was not confirmed. Reload it before retrying.");
      }
    };
    window.addEventListener("message", receive);
    run("getMasterUsername");
    return () => {
      window.removeEventListener("message", receive);
      if (request.current) window.clearTimeout(request.current.timer);
    };
  }, [available]);

  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(username);
      else {
        input.current?.focus(); input.current?.select();
        if (!document.execCommand("copy")) throw new Error("Clipboard access denied");
      }
      setStatus("Master username copied.");
    } catch {
      input.current?.focus(); input.current?.select();
      setStatus("Copy was blocked. The username is selected; copy it with Ctrl+C or your device’s Copy command.");
    }
  };

  if (!available) return null;
  return <div class="master-username-field">
    <label for={id}>Master username</label>
      <div class="master-username-input">
        <input id={id} ref={input} class="modal-input" readOnly value={username} autoComplete="off" spellcheck={false} placeholder={pending ? "Loading…" : "Username unavailable"} />
        <button type="button" title="Copy master username" aria-label="Copy master username" disabled={!username || pending || needsReload} onClick={() => void copy()}><CopyIcon /></button>
        {local && !managed || needsReload ? <button type="button" title={needsReload ? "Reload master username" : "Change master username"} aria-label={needsReload ? "Reload master username" : "Change master username"} disabled={pending} onClick={() => {if(needsReload)run("getMasterUsername");else{setStatus("");setDraft(username);setConfirmRotation(true);}}}>{needsReload?<ToolIcon kind="key" />:<EditTagsIcon />}</button> : null}
      </div>
    <small>{managed ? 'Set by this host’s environment file. Change it there.' : 'Required with your password for master sign-in. Choose your own or create a random one.'}</small>
    <ModalShell open={confirmRotation} title="Change master username" closeLabel="Cancel username change" className="dashboard-modal-compact dashboard-confirm-modal" closeDisabled={pending} onClose={() => { setConfirmRotation(false); setStatus(''); }}>
      <form class="account-flow-fields" onSubmit={event => { event.preventDefault(); if (!pending && !needsReload && MASTER_USERNAME.test(chosen) && chosen !== username) run('rotateMasterUsername', chosen); }}>
        <label>New username<input class="modal-input" autoComplete="off" autoCapitalize="none" spellcheck={false} maxLength={64} value={draft} disabled={pending} onInput={event => setDraft(event.currentTarget.value)} /></label>
        <p>{chosen && !MASTER_USERNAME.test(chosen) ? 'Use 2–64 letters, numbers, dots, dashes or underscores, starting with a letter or number.' : 'The current username stops working for new sign-ins. Your password stays the same.'}</p>
        <p role="status">{status}</p>
        <div class="dialog-actions">
          <button type="button" disabled={pending || needsReload} onClick={() => run('rotateMasterUsername')}>Use a random one</button>
          <button type="submit" disabled={pending || needsReload || !MASTER_USERNAME.test(chosen) || chosen === username}>{pending ? 'Saving…' : 'Save username'}</button>
        </div>
      </form>
    </ModalShell>
    <div class="master-username-status" role="status" aria-live="polite">{status}</div>
  </div>;
}
