import type {
  DashboardAccountViewModel,
  DashboardCapacityAccountHistory,
  DashboardCopy,

  DashboardState
} from "../../src/domain/dashboard/types";
import { useEffect, useRef, useState } from "preact/hooks";

import { normalizeAccountTags, MAX_ACCOUNT_TAGS } from '../../src/domain/accountTags';
import { buildCapacityTimeline } from '../../src/domain/dashboard/capacityTimeline';
import type { CliSubmissionResult } from './cliSessionComposerState';
import { ModalShell } from "./components";
import { createShareFileName, formatTemplate, formatTimestamp, getSensitiveDisplayValue, maskSharedJson } from "./helpers";
import { CopyIcon, DownloadIcon, EditTagsIcon, EyeIcon, EyeOffIcon, SuccessIcon, renderRemoveIcon } from "./icons";

export function TagManagerModal(props: {
  accounts: DashboardAccountViewModel[];
  connected: boolean;
  results: CliSubmissionResult[];
  onClose: () => void;
  onFilter: (tag: string) => void;
  onAction: (tag: string, operation: 'rename' | 'remove' | 'enable' | 'disable', accountIds: string[], replacement?: string) => string;
}) {
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<{ tag: string; operation: 'rename' | 'remove' | 'enable' | 'disable'; replacement: string }>();
  const [requestId, setRequestId] = useState<string>();
  const renameInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing?.operation === 'rename') { renameInput.current?.focus(); renameInput.current?.select(); } }, [editing?.tag, editing?.operation]);
  const result = props.results.find(item => item.requestId === requestId);
  const pending = Boolean(requestId && !result);
  useEffect(() => { if (result?.status === 'completed') setEditing(undefined); }, [result?.status]);
  const groups = new Map<string, { tag: string; accounts: DashboardAccountViewModel[] }>();
  for (const account of props.accounts) for (const tag of new Map((account.tags ?? []).map(tag => [tag.toLowerCase(), tag])).values()) {
    const key = tag.toLowerCase(), group = groups.get(key) ?? { tag, accounts: [] };
    group.accounts.push(account); groups.set(key, group);
  }
  let validation = '';
  if (editing?.operation === 'rename') { try { if (!normalizeAccountTags([editing.replacement]).length) validation = 'Enter a tag name.'; } catch (error) { validation = error instanceof Error ? error.message : String(error); } }
  const visibleGroups = [...groups.values()].filter(group => group.tag.toLowerCase().includes(query.trim().toLowerCase())).sort((a, b) => a.tag.localeCompare(b.tag));
  const taggedCount = props.accounts.filter(account => account.tags?.length).length;
  return <><ModalShell open title="Tags" closeLabel="Close tag management" className="dashboard-modal-compact tag-manager-modal" closeDisabled={pending||!!editing} onClose={props.onClose}>
    <div class="tag-manager-summary"><span>{groups.size} tag{groups.size === 1 ? '' : 's'} · {taggedCount} account{taggedCount === 1 ? '' : 's'}</span><input type="search" aria-label="Find tags" placeholder="Find a tag…" value={query} onInput={event => setQuery(event.currentTarget.value)} /></div>
    <div class="tag-manager-list">{visibleGroups.map(group => <div class="tag-manager-entry" key={group.tag.toLowerCase()}>
      <div class="tag-manager-row"><div class="tag-manager-name"><strong title={group.tag}>{group.tag}</strong><span>{group.accounts.length} account{group.accounts.length === 1 ? '' : 's'} · {group.accounts.filter(account => account.enabled).length} enabled</span></div><div class="tag-manager-tools">
        <button type="button" title={`Filter accounts by ${group.tag}`} aria-label={`Filter accounts by ${group.tag}`} disabled={pending} onClick={() => props.onFilter(group.tag)}><EyeIcon /></button>
        <button type="button" title={`Rename ${group.tag}`} aria-label={`Rename ${group.tag}`} disabled={pending || !props.connected} onClick={() => {setRequestId(undefined);setEditing({ tag: group.tag, operation: 'rename', replacement: group.tag });}}><EditTagsIcon /></button>
        <button type="button" title={`Enable accounts tagged ${group.tag}`} aria-label={`Enable accounts tagged ${group.tag}`} disabled={pending || !props.connected || group.accounts.every(account => account.enabled)} onClick={() => {setRequestId(undefined);setEditing({ tag: group.tag, operation: 'enable', replacement: '' });}}><SuccessIcon /></button>
        <button type="button" title={`Disable accounts tagged ${group.tag}`} aria-label={`Disable accounts tagged ${group.tag}`} disabled={pending || !props.connected || group.accounts.every(account => !account.enabled)} onClick={() => {setRequestId(undefined);setEditing({ tag: group.tag, operation: 'disable', replacement: '' });}}><EyeOffIcon /></button>
        <button type="button" class="danger" title={`Remove tag ${group.tag}`} aria-label={`Remove tag ${group.tag}`} disabled={pending || !props.connected} onClick={() => {setRequestId(undefined);setEditing({ tag: group.tag, operation: 'remove', replacement: '' });}}>{renderRemoveIcon()}</button>
      </div></div>

    </div>)}</div>
    {!groups.size ? <p class="account-tags-help">No tags yet. Add tags from an account's menu.</p> : null}
    {groups.size > 0 && !visibleGroups.length ? <p class="account-tags-help">No matching tags.</p> : null}
    {result?.message || !props.connected ? <div class={result?.status === 'failed' || !props.connected ? 'account-tags-error' : 'tag-manager-status'} role="status">{!props.connected ? 'Offline. Reconnect to change tagged accounts.' : result?.message}</div> : null}
  </ModalShell>
  <ModalShell open={!!editing} title={editing?.operation==='rename'?'Rename tag':editing?.operation==='remove'?'Remove tag?':editing?.operation==='enable'?'Enable tagged accounts?':'Disable tagged accounts?'} closeLabel="Cancel tag action" className="dashboard-modal-compact dashboard-confirm-modal" closeDisabled={pending} onClose={()=>setEditing(undefined)}>
    {editing?<form class="tag-manager-confirm" onSubmit={event=>{event.preventDefault();const group=groups.get(editing.tag.toLowerCase());if(!pending&&props.connected&&!validation&&group)setRequestId(props.onAction(group.tag,editing.operation,group.accounts.map(account=>account.id),editing.replacement));}}>
      {editing.operation==='rename'?<label>New tag name<input ref={renameInput} autoFocus aria-label="New tag name" value={editing.replacement} maxLength={24} readOnly={pending} onInput={event=>setEditing({...editing,replacement:event.currentTarget.value})}/></label>:<p>{editing.operation==='remove'?`Remove this tag from ${groups.get(editing.tag.toLowerCase())?.accounts.length??0} accounts? Accounts are kept.`:`${editing.operation==='enable'?'Enable':'Disable'} ${groups.get(editing.tag.toLowerCase())?.accounts.length??0} tagged accounts?`}</p>}
      <div class="dialog-actions"><button type="button" disabled={pending} onClick={()=>setEditing(undefined)}>Cancel</button><button type="submit" disabled={pending||!props.connected||!!validation||editing.operation==='rename'&&editing.replacement===editing.tag}>{pending?'Applying...':editing.operation==='rename'?'Rename tag':editing.operation==='remove'?'Remove tag':'Confirm'}</button></div>
      {validation?<p role="alert">{validation}</p>:null}{result?.status!=='completed'&&result?.message||!props.connected?<p role="alert">{!props.connected?'Offline. Reconnect to change tagged accounts.':result?.message}</p>:null}
    </form>:null}
  </ModalShell></>;
}

export function AccountTagsModal(props: {
  account: DashboardAccountViewModel;
  initialTags?: string[];
  privacyMode: boolean;
  connected: boolean;
  results: CliSubmissionResult[];
  onSave: (tags: string[], expectedTags: string[]) => string;
  onClose: () => void;
}) {
  const [text, setText] = useState(() => (props.initialTags ?? props.account.tags ?? []).join(', '));
  const [requestId, setRequestId] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const result = props.results.find(item => item.requestId === requestId);
  const pending = Boolean(requestId && !result);
  let tags: string[] = [], validation = '';
  try { tags = normalizeAccountTags(text.split(/[,\n]/)); }
  catch (error) { validation = error instanceof Error ? error.message : String(error); }
  useEffect(() => { if (result?.status === 'completed') props.onClose(); }, [result?.status]);
  const changed = JSON.stringify(tags) !== JSON.stringify(props.account.tags ?? []);
  return <ModalShell open title="Account tags" closeLabel="Close tags" className="dashboard-modal-compact account-tags-modal" closeDisabled={pending} onClose={props.onClose}>
    <form onSubmit={event => {
      event.preventDefault();
      if (!pending && props.connected && !validation && changed) setRequestId(props.onSave(tags, props.account.tags ?? []));
    }}>
      <div class="account-tags-identity" title={getSensitiveDisplayValue(props.account.email, props.privacyMode, 'email')}>{getSensitiveDisplayValue(props.account.email, props.privacyMode, 'email')}</div>
      <label class="account-tags-field"><span>Tags <small>{tags.length}/{MAX_ACCOUNT_TAGS}</small></span><input ref={input} aria-label="Tags" value={text} maxLength={512} autoComplete="off" readOnly={pending} placeholder="Work, Personal, Team…" onInput={event => setText(event.currentTarget.value)} aria-describedby="account-tags-help" aria-invalid={Boolean(validation)} /></label>
      <p id="account-tags-help" class="account-tags-help">Separate with commas · Up to 10 tags, 24 characters each</p>
      {tags.length ? <div class="account-tags-preview">{tags.map(tag => <button type="button" key={tag.toLowerCase()} disabled={pending} title={`Remove ${tag}`} aria-label={`Remove tag ${tag}`} onClick={() => setText(tags.filter(value => value !== tag).join(', '))}><span>{tag}</span><span aria-hidden="true">×</span></button>)}</div> : null}
      {validation || result?.status === 'failed' || result?.status === 'cancelled' || !props.connected ? <div class="account-tags-error" role="alert">{validation || result?.message || (!props.connected ? 'Offline. Your draft is kept; reconnect to save.' : 'Tags were not saved. Your draft is kept.')}</div> : null}
      <div class="account-tags-actions"><button type="button" disabled={pending} onClick={props.onClose}>Cancel</button><button type="submit" disabled={pending || !props.connected || !!validation || !changed}>{pending ? 'Saving…' : 'Save tags'}</button></div>
    </form>
  </ModalShell>;
}

function resolveAccountInfoCopy(lang: DashboardState["lang"]): {
  title: string;
  workspace: string;
  subscription: string;
  addedBy: string;
  created: string;
  status: string;
  userId: string;
  accountId: string;
  organizationId: string;
} {
  if (lang === "zh") {
    return {
      title: "账号信息",
      workspace: "工作区",
      subscription: "订阅",
      addedBy: "添加方式",
      created: "创建时间",
      status: "状态",
      userId: "用户 ID",
      accountId: "账号 ID",
      organizationId: "组织 ID"
    };
  }
  if (lang === "zh-hant") {
    return {
      title: "帳號資訊",
      workspace: "工作區",
      subscription: "訂閱",
      addedBy: "新增方式",
      created: "建立時間",
      status: "狀態",
      userId: "使用者 ID",
      accountId: "帳號 ID",
      organizationId: "組織 ID"
    };
  }
  return {
    title: "Account info",
    workspace: "Workspace",
    subscription: "Subscription",
    addedBy: "Added by",
    created: "Created",
    status: "Status",
    userId: "User ID",
    accountId: "Account ID",
    organizationId: "Organization ID"
  };
}

export function AccountInfoModal(props: {
  account?: DashboardAccountViewModel;
  issueHistory?: DashboardCapacityAccountHistory;
  issueHistoryAvailable: boolean;
  lang: DashboardState["lang"];
  privacyMode: boolean;
  closeLabel: string;
  onClose: () => void;
}) {
  const account = props.account;
  const copy = resolveAccountInfoCopy(props.lang);
  const history = props.issueHistory;
  const timeline = buildCapacityTimeline(history, props.lang);
  return (
    <ModalShell
      open={Boolean(account)}
      title={
        account ? `${copy.title}: ${getSensitiveDisplayValue(account.email, props.privacyMode, "email")}` : copy.title
      }
      closeLabel={props.closeLabel}
      className="dashboard-modal-compact account-info-modal"
      onClose={props.onClose}
    >
      {account ? <>
        <div class="account-info-grid">
          <InfoRow label={copy.workspace} value={account.workspaceLabel || "—"} />
          <InfoRow label={copy.subscription} value={account.subscriptionText} title={account.subscriptionTitle} />
          <InfoRow label={copy.addedBy} value={account.addMethodLabel} />
          <InfoRow label={copy.created} value={account.addedAtLabel} />
          <InfoRow label={copy.status} value={account.healthLabel} />
          <InfoRow
            label={copy.userId}
            value={getSensitiveDisplayValue(account.userId, props.privacyMode, "id", "—")}
            mono
          />
          <InfoRow
            label={copy.accountId}
            value={getSensitiveDisplayValue(account.accountId, props.privacyMode, "id", "—")}
            mono
          />
          <InfoRow
            label={copy.organizationId}
            value={getSensitiveDisplayValue(account.organizationId, props.privacyMode, "id", "—")}
            mono
          />
        </div>
        {account.provider !== 'claude' ? <section class="account-issue-history" aria-label="Issues">
          <div class="account-issue-history-head">
            <strong>Issues</strong>
            {props.issueHistoryAvailable ? <span>{history?.count ?? 0} recorded</span> : null}
          </div>
          {timeline ? <figure class="account-issue-timeline">
            <svg viewBox="0 0 100 48" preserveAspectRatio="none" role="img" aria-label={`Daily issues in UTC, up to ${timeline.maximum} per day`}>
              {[4, 24, 44].map(y => <line key={y} x1="0" y1={y} x2="100" y2={y} />)}
              {timeline.bars.map(bar => <rect key={bar.day} x={bar.x} y={44 - bar.height} width={bar.width} height={bar.height}>
                <title>{bar.date} · {bar.count} {bar.count === 1 ? 'issue' : 'issues'}</title>
              </rect>)}
            </svg>
            <figcaption><span>{timeline.from}</span><span>Issues per day · UTC</span><span>{timeline.to}</span></figcaption>
          </figure> : null}
          {history?.errors.length ? <table aria-label="Recent capacity errors">
            <thead><tr><th scope="col">Time</th><th scope="col">Error</th></tr></thead>
            <tbody>{history.errors.map((error, index) => <tr key={`${error.at}:${index}`}>
              <td><time dateTime={new Date(error.at).toISOString()}>{formatTimestamp(error.at, 'Unknown')}</time></td>
              <td>{error.message}</td>
            </tr>)}</tbody>
          </table> : <p>{!props.issueHistoryAvailable ? 'Issue history unavailable for this system.'
            : history?.count ? 'No recent error details available.' : 'No capacity errors recorded.'}</p>}
          {history && history.errors.length < history.count && history.errors.length > 0 ? <p>Latest {history.errors.length} of {history.count}</p> : null}
        </section> : null}
      </> : null}
    </ModalShell>
  );
}

function InfoRow(props: { label: string; value: string; title?: string; mono?: boolean }) {
  return (
    <div class="account-info-row">
      <span class="account-info-label">{props.label}</span>
      <span class={`account-info-value ${props.mono ? "is-mono" : ""}`} title={props.title}>
        {props.value}
      </span>
    </div>
  );
}

export function ConfirmCancelOauthModal(props: {
  open: boolean;
  title: string;
  copy: DashboardCopy;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <ModalShell
      open={props.open}
      title={props.title}
      closeLabel={props.copy.closeModal}
      className="dashboard-modal-compact dashboard-confirm-modal account-flow-dialog"
      onClose={props.onClose}
    >
      <div class="account-flow">
        <p>{props.copy.cancelOauthConfirm}</p>
        <div class="account-flow-actions">
          <button class="modal-secondary-btn" type="button" onClick={props.onClose}>
            {props.copy.continueOauthBtn}
          </button>
          <button class="modal-primary-btn" type="button" onClick={props.onConfirm}>
            {props.copy.cancelOauthBtn}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function ShareTokenModal(props: {
  open: boolean;
  copy: DashboardCopy;
  selectedCount: number;
  shareModalJson: string;
  shareModalFilename?: string;
  sharePreviewExpanded: boolean;
  copyFeedbackKey: string | null;
  downloadSharePending: boolean;
  onClose: () => void;
  onTogglePreview: () => void;
  onCopyJson: () => void;
  onDownloadJson: (filename: string, text: string) => void;
}) {
  const previewValue = props.sharePreviewExpanded ? props.shareModalJson : maskSharedJson(props.shareModalJson);

  return (
    <ModalShell
      open={props.open}
      title={props.copy.shareTokenModalTitle}
      closeLabel={props.copy.closeModal}
      className="dashboard-modal-wide"
      onClose={props.onClose}
    >
      <div class="modal-stack">
        <div class="modal-toolbar">
          <button
            class={`modal-toolbar-btn ${props.sharePreviewExpanded ? "active" : ""}`}
            type="button"
            onClick={props.onTogglePreview}
          >
            <span class="modal-btn-icon" aria-hidden="true">
              {props.sharePreviewExpanded ? <EyeOffIcon /> : <EyeIcon />}
            </span>
            {props.copy.jsonPreview}
          </button>
          <button
            class={`modal-toolbar-btn ${props.copyFeedbackKey === "share-json" ? "is-success" : ""}`}
            type="button"
            onClick={props.onCopyJson}
          >
            <span class="modal-btn-icon" aria-hidden="true">
              {props.copyFeedbackKey === "share-json" ? <SuccessIcon /> : <CopyIcon />}
            </span>
            {props.copyFeedbackKey === "share-json" ? props.copy.copySuccess : props.copy.copyJson}
          </button>
          <button
            class="modal-toolbar-btn"
            type="button"
            disabled={props.downloadSharePending}
            onClick={() =>
              props.onDownloadJson(props.shareModalFilename ?? createShareFileName(), props.shareModalJson)
            }
          >
            <span class="modal-btn-icon" aria-hidden="true">
              <DownloadIcon />
            </span>
            {props.copy.downloadJson}
          </button>
        </div>
        <div class="modal-note">
          {formatTemplate(props.copy.shareSelectedCount, {
            count: props.selectedCount
          })}
        </div>
        <div class="modal-note">{props.copy.shareTokenModeHint}</div>
        <textarea class="modal-textarea share-preview" readOnly value={previewValue} />
      </div>
    </ModalShell>
  );
}
