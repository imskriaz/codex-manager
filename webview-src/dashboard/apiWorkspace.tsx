import {MobileSectionPicker} from './mobileSectionPicker';
import { ProjectPicker } from './projectPicker';
import { useEffect, useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import type { DashboardCliProject, DashboardNotice } from "../../src/domain/dashboard/types";
import type { DashboardApiToken } from "../../src/domain/dashboard/apiActions";
import { DASHBOARD_API_ACTIONS, PROJECT_API_ACTIONS, apiTokenProjects } from "../../src/domain/dashboard/apiActions";
import { formatApiResponse, readApiResponse } from "./apiResponse";
import {
  API_ENDPOINTS,
  apiPayloadExample,
  buildApiTestRequest,
  canTestApiEndpoint,
  type ApiEndpointId,
  type ApiInspection
} from "./apiPlayground";
import { handleTabKeyDown, ModalShell } from "./primitives";
import { formatElapsedMs, formatTokenCount } from "./helpers";
import { ApiProxyPanel } from "./apiProxyPanel";
import { ApiDocsModal } from "./apiDocs";
import { ApiChoicePicker } from "./apiChoicePicker";
import { apiKeyUsage } from "../../src/domain/dashboard/apiProxy";
import type { ApiView } from '../../src/domain/dashboard/apiRoutes';
export function ApiWorkspace(props: {
  open: boolean;
  view?: ApiView;
  onViewChange?: (view: ApiView) => void;
  token?: string;
  tokenId?: string;
  tokens: DashboardApiToken[];
  projects?: DashboardCliProject[];
  baseUrl?: string;
  privacyMode?: boolean;
  proxy?: import("../../src/domain/dashboard/apiProxy").ApiProxySnapshot;
  error?: string;
  notice?: string;
  uncertain?: boolean;
  loading?: boolean;
  onRefresh: () => void;
  onClearProxyLogs?: () => void;
  clearingProxyLogs?: boolean;
  onSaveMapping?: (mapping: import("../../src/domain/dashboard/apiProxy").ClaudeProxyMapping, adaptiveEffort?: string) => void;
  enabled: boolean;
  connected: boolean;
  pending: boolean;
  onGenerate: (name: string, projectPaths: string[] | undefined, permissions: string[]) => void;
  onRevoke: (id: string) => void;
  onEdit: (token: DashboardApiToken, name: string, projectPaths: string[] | undefined, permissions: string[]) => void;
  onCopy: (id: string) => void;
}) {
  const [projectInput, setProjectInput] = useState("");
  const [localTab, setTab] = useState<ApiView>('keys');
  const tab = props.view ?? localTab;
  const [createOpen, setCreateOpen] = useState(false),
    [name, setName] = useState("");
  const [editing, setEditing] = useState<DashboardApiToken>();
  const [copyTarget, setCopyTarget] = useState<string>();
  const [keyCopyStatus, setKeyCopyStatus] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [allProjects, setAllProjects] = useState(true),
    [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [permissions, setPermissions] = useState<string[]>(["state", "getProjectBoard", "getProjectTaskDetails"]);
  const [operation, setOperation] = useState("getProjectBoard");
  const [endpoint, setEndpoint] = useState<ApiEndpointId>("action");
  const [payloads, setPayloads] = useState<Partial<Record<ApiEndpointId, string>>>({ action: "{}" });
  const payload = payloads[endpoint] ?? apiPayloadExample(endpoint);
  const setPayload = (value: string) => setPayloads((current) => ({ ...current, [endpoint]: value }));
  const [model, setModel] = useState(""),
    [models, setModels] = useState<string[]>([]);
  const [requestMeta, setRequestMeta] = useState<{ status?: number; duration: number; bytes?: number }>();
  const [requestCopy, setRequestCopy] = useState("");
  const selectedEndpoint = API_ENDPOINTS.find((item) => item.id === endpoint)!;
  const [credential, setCredential] = useState(""),
    [result, setResult] = useState(""),
    [testing, setTesting] = useState(false);
  const bearer = credential.trim() || props.token?.trim() || "";
  const [access, setAccess] = useState<ApiInspection & { credential: string; name: string }>();
  const [inspection, setInspection] = useState(""),
    [inspectRetry, setInspectRetry] = useState(0);
  const [testProject, setTestProject] = useState("");
  const requestRef = useRef<AbortController>();
  const requestGeneration = useRef(0);
  const checked = access?.credential === bearer ? access : undefined;
  const [createdToken, setCreatedToken] = useState<string>(),
    [copyStatus, setCopyStatus] = useState("");
  const [visibleNotice, setVisibleNotice] = useState<DashboardNotice>();
  const showNotice = (message: string, level: DashboardNotice['level'] = 'info') => {
    setVisibleNotice({ message, level });
  };
  useEffect(() => {
    if (props.open && props.notice) showNotice(props.notice);
  }, [props.open, props.notice]);
  useEffect(() => {
    if (!visibleNotice) return;
    const timer = window.setTimeout(() => setVisibleNotice(undefined), visibleNotice.level === 'info' ? 4500 : 10000);
    return () => window.clearTimeout(timer);
  }, [visibleNotice]);
  useEffect(() => {
    if (props.token && createOpen && !editing && !copyTarget) setCreatedToken(props.token);
  }, [props.token]);
  useEffect(() => {
    if (!copyTarget || !props.token || props.tokenId !== copyTarget) return;
    let active = true;
    void Promise.resolve().then(() => navigator.clipboard.writeText(props.token!)).then(
      () => { if (active) { setKeyCopyStatus(''); setCopyTarget(undefined); showNotice('API key copied.'); } },
      () => { if (active) setKeyCopyStatus('Copy blocked. Select the key below and copy it manually.'); }
    );
    return () => { active = false; };
  }, [props.token, props.tokenId, copyTarget]);
  useEffect(() => {
    const saved = props.tokens.find(token => token.id === editing?.id);
    if (saved && saved.name === name && JSON.stringify(saved.permissions) === JSON.stringify(permissions) && JSON.stringify(apiTokenProjects(saved)) === JSON.stringify(allProjects ? [] : selectedProjects)) setEditing(saved);
  }, [props.tokens]);
  useEffect(() => {
    if (!props.open) {
      requestGeneration.current++;
      setCreatedToken(undefined);
      setCredential("");
      setCreateOpen(false);
      setEditing(undefined);
      setCopyTarget(undefined);
      setKeyCopyStatus('');
      setVisibleNotice(undefined);
      setTab("keys");
      setDetailsOpen(false);
      setDocsOpen(false);
      setCopyStatus("");
      setAccess(undefined);
      setInspection("");
      setResult("");
      setModels([]);
      setModel("");
      setRequestMeta(undefined);
      requestRef.current?.abort();
      requestRef.current = undefined;
      setTesting(false);
    }
  }, [props.open]);
  const allowedPermissions = [
    "state",
    ...(allProjects ? ["settings", "aiProxy"] : []),
    ...DASHBOARD_API_ACTIONS.filter((action) => allProjects || PROJECT_API_ACTIONS.has(action))
  ];
  const browser = location.protocol === "http:" || location.protocol === "https:";
  const baseUrl = browser ? location.origin : props.baseUrl;
  const canUse = props.enabled && props.connected && !props.pending && !props.uncertain;
  const changeModel = (value: string) => {
    setModel(value);
    if (selectedEndpoint.method === "GET") return;
    try {
      const current: unknown = JSON.parse(payload);
      if (!current || typeof current !== "object" || Array.isArray(current)) throw new Error("Invalid payload");
      setPayload(JSON.stringify({ ...current, model: value }, null, 2));
    } catch {
      setRequestCopy("Fix the JSON payload or load an example before changing its model.");
    }
  };
  useEffect(() => {
    setAccess(undefined);
    if (!props.open || tab !== 'explorer' || createOpen || !browser || !props.connected || !props.enabled || !bearer) {
      setInspection("");
      return;
    }
    const controller = new AbortController();
    let active = true;
    setInspection("Checking token permissions…");
    const timeout = setTimeout(() => controller.abort(), 10000);
    const debounce = setTimeout(() => {
      void (async () => {
        try {
          const response = await fetch("/api/schema", {
            headers: { Authorization: `Bearer ${bearer}` },
            signal: controller.signal,
            cache: "no-store"
          });
          const body = await readApiResponse(response);
          if (!active) return;
          if (!response.ok) {
            setInspection(formatApiResponse(response.status, body));
            return;
          }
          const schema = JSON.parse(body.text) as {
            actions?: unknown;
            token?: { name?: unknown; projectPaths?: unknown; permissions?: unknown };
          };
          if (
            body.truncated ||
            !Array.isArray(schema.actions) ||
            !schema.actions.every(
              (action) => typeof action === "string" && DASHBOARD_API_ACTIONS.includes(action as never)
            ) ||
            !schema.token ||
            typeof schema.token.name !== "string" ||
            !Array.isArray(schema.token.projectPaths) ||
            !schema.token.projectPaths.every((path) => typeof path === "string")
          )
            throw new Error("Invalid permission response. Recheck the token.");
          const actions = schema.actions as string[],
            projects = schema.token.projectPaths as string[];
          const permissions = schema.token.permissions;
          if (
            permissions !== undefined &&
            (!Array.isArray(permissions) || !permissions.every((item) => typeof item === "string"))
          )
            throw new Error("Invalid token permissions. Recheck the token.");
          setAccess({
            credential: bearer,
            actions,
            projects,
            permissions: (permissions as string[] | undefined) ?? [],
            name: schema.token.name
          });
          setOperation((current) => (actions.includes(current) ? current : (actions[0] ?? "")));
          setTestProject((current) => (projects.includes(current) ? current : (projects[0] ?? "")));
          setInspection("");
        } catch (error) {
          if (active) setInspection(`Token check failed: ${(error as Error).message}. No action was sent.`);
        } finally {
          clearTimeout(timeout);
        }
      })();
    }, 300);
    return () => {
      active = false;
      clearTimeout(debounce);
      clearTimeout(timeout);
      controller.abort();
    };
  }, [props.open, tab, createOpen, bearer, props.connected, props.enabled, inspectRetry]);
  useEffect(() => () => requestRef.current?.abort(), []);
  useEffect(() => {
    if (!props.connected) requestRef.current?.abort("Connection lost");
  }, [props.connected]);
  const test = async (target = endpoint) => {
    if (!canUse || !browser || !canTestApiEndpoint(target, checked, operation) || requestRef.current) return;
    setTesting(true);
    setResult("Sending once…");
    setRequestMeta(undefined);
    setRequestCopy("");
    const controller = new AbortController();
    requestRef.current = controller;
    const generation = requestGeneration.current;
    const started = performance.now();
    const timer = setTimeout(() => controller.abort("Request timed out"), 60000);
    try {
      const request = buildApiTestRequest(
        target,
        payload,
        operation,
        checked!.projects.length ? testProject : "",
        "api-" + crypto.randomUUID()
      );
      const response = await fetch(request.path, {
        method: request.method,
        signal: controller.signal,
        cache: "no-store",
        headers: { Authorization: "Bearer " + bearer, ...(request.body ? { "Content-Type": "application/json" } : {}) },
        ...(request.body ? { body: request.body } : {})
      });
      const body = await readApiResponse(response);
      if (generation !== requestGeneration.current) return;
      setResult(formatApiResponse(response.status, body));
      setRequestMeta({
        status: response.status,
        duration: Math.round(performance.now() - started),
        bytes: new TextEncoder().encode(body.text).length
      });
      if (target === "models" && response.ok && !body.truncated) {
        try {
          const data = JSON.parse(body.text) as { data?: Array<{ id?: unknown }> };
          const ids = Array.isArray(data.data)
            ? data.data.flatMap((item) => (item && typeof item.id === "string" ? [item.id] : [])).slice(0, 200)
            : [];
          setModels(ids);
          setModel((current) => (ids.includes(current) ? current : (ids[0] ?? "")));
        } catch {
          setRequestCopy(
            "The response is not a valid model catalogue. Review the response before sending a generation."
          );
        }
      }
    } catch (error) {
      if (generation !== requestGeneration.current) return;
      setRequestMeta({ duration: Math.round(performance.now() - started) });
      setResult(
        "Request not confirmed: " +
          (controller.signal.aborted ? String(controller.signal.reason) : (error as Error).message) +
          ". Check current state before retrying a write."
      );
    } finally {
      clearTimeout(timer);
      if (requestRef.current === controller) {
        requestRef.current = undefined;
        setTesting(false);
      }
    }
  };
  const copy = (value: string) => {
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(value))
      .then(
        () => { setRequestCopy(""); showNotice("Copied."); },
        () => setRequestCopy("Copy blocked. Select the text and copy it manually.")
      );
  };
  let requestPreview = "";
  try {
    const request = buildApiTestRequest(
      endpoint,
      payload,
      operation,
      checked?.projects.length ? testProject : "",
      "unique-request-id"
    );
    requestPreview = JSON.stringify(
      { ...request, ...(request.body ? { body: JSON.parse(request.body) as unknown } : {}) },
      null,
      2
    );
  } catch {
    requestPreview = "Enter a valid request payload to see the complete request.";
  }
  const closeKeyEditor = () => {
    setCreateOpen(false);
    if (!createdToken) showNotice(editing ? 'Key editing closed.' : 'Key creation cancelled.');
  };
  if (!props.open) return null;
  return (
    <>
      {visibleNotice ? createPortal(
        <div class="dashboard-notice-stack api-workspace-toast" aria-label="API notifications" aria-live="polite">
          <div class={`dashboard-notice is-${visibleNotice.level}`} role={visibleNotice.level === 'error' ? 'alert' : 'status'}>
            <span>{visibleNotice.message}</span>
            <button type="button" aria-label="Dismiss API notification" onClick={() => setVisibleNotice(undefined)}>×</button>
          </div>
        </div>,
        document.body
      ) : null}
      <section class="api-workspace-screen" aria-label="API access">
        {requestCopy && !detailsOpen ? (
          <p class="api-inline-feedback" role="status">
            {requestCopy}
          </p>
        ) : null}
        {!props.enabled ? <p role="status">Enable Dashboard API in Settings to create and use tokens.</p> : null}
        {!props.connected ? <p role="status">Offline. Reconnect before managing API keys.</p> : null}
        {props.error ? (
          <p class="share-outcome is-error" role="alert">
            {props.error}
          </p>
        ) : null}
        {props.uncertain ? (
          <p role="status">Refresh the list to verify the previous request before creating another token.</p>
        ) : null}
        <div class="api-topbar">
          <span id="api-sidebar-toggle-slot" class="content-sidebar-slot" />
          <h1 class="sr-only">API</h1>
          <MobileSectionPicker label="API view" value={tab} options={(['keys','explorer','proxy'] as const).map(value=>({value,label:value==='keys'?'API keys':value==='explorer'?'API Explorer':'Proxy'}))} disabled={testing || props.pending} onChange={value=>{setTab(value);props.onViewChange?.(value);setRequestCopy('');if(value!=='explorer' && props.connected && !props.loading)props.onRefresh();}}/>
          <div class="api-token-tabs" role="tablist" aria-label="API views" onKeyDown={handleTabKeyDown}>
            {(["keys", "explorer", "proxy"] as const).map((item) => (
              <span key={item} class={tab === item ? "is-active" : undefined}>
                <button
                  type="button"
                  role="tab"
                  id={`api-tab-${item}`}
                  aria-controls={`api-panel-${item}`}
                  aria-selected={tab === item}
                  tabIndex={tab === item ? 0 : -1}
                  disabled={testing || props.pending}
                  onClick={() => {
                    setTab(item);
                    props.onViewChange?.(item);
                    setRequestCopy("");
                    if (item !== "explorer" && props.connected && !props.loading) props.onRefresh();
                  }}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                    {item === "keys" ? (
                      <>
                        <circle cx="8" cy="9" r="4" />
                        <path d="m11 12 9 9m-3-3 3-3m-6 0 3-3" />
                      </>
                    ) : item === "explorer" ? (
                      <>
                        <path d="m8 6-6 6 6 6m8-12 6 6-6 6m-3-14-2 16" />
                      </>
                    ) : (
                      <>
                        <rect x="8" y="2" width="8" height="6" rx="1" />
                        <rect x="2" y="16" width="7" height="6" rx="1" />
                        <rect x="15" y="16" width="7" height="6" rx="1" />
                        <path d="M12 8v4H5v4m7-4h7v4" />
                      </>
                    )}
                  </svg>
                  {item === "keys" ? "API keys" : item === "explorer" ? "API Explorer" : "Proxy"}
                </button>
              </span>
            ))}
          </div>
        </div>
        {tab === "proxy" ? (
          <div role="tabpanel" id="api-panel-proxy" aria-labelledby="api-tab-proxy">
            <ApiProxyPanel
              onClear={props.onClearProxyLogs}
              clearing={props.clearingProxyLogs}
              snapshot={props.proxy}
              onSaveMapping={props.onSaveMapping}
              baseUrl={baseUrl}
              keyAccess={{
                tokens: props.tokens,
                token: props.token,
                tokenId: props.tokenId,
                enabled: canUse,
                pending: props.pending,
                loading: props.loading,
                uncertain: props.uncertain,
                error: props.error,
                onCreate: (name) => props.onGenerate(name, undefined, ["aiProxy"]),
                onLoad: (id) => { setCopyTarget(undefined); setKeyCopyStatus(''); props.onCopy(id); },
                onRefresh: props.onRefresh,
                onNotice: showNotice
              }}
              privacyMode={props.privacyMode}
              connected={props.connected}
              loading={props.loading}
              onRefresh={props.onRefresh}
            />
          </div>
        ) : null}

        <div role="tabpanel" id="api-panel-keys" aria-labelledby="api-tab-keys" hidden={tab !== "keys"}>
          <div class="api-keys-layout">
            <div class="api-token-workspace">
              <section class="api-token-pane api-token-list-pane" aria-label="API keys">
                <div class="api-pane-heading">
                  <h2>
                    Keys{" "}
                    <span class="api-key-count" role="status">
                      {props.loading ? "Loading…" : props.tokens.length}
                    </span>
                  </h2>
                  <span>
                    <button
                      type="button"
                      disabled={!props.connected || props.loading || props.pending}
                      onClick={props.onRefresh}
                    >
                      Refresh
                    </button>
                    <button
                      type="button"
                      class="modal-primary-btn"
                      disabled={!canUse}
                      onClick={() => {
                        setCreatedToken(undefined);
                        setCopyStatus("");
                        setName("");
                        setEditing(undefined);
                        setProjectInput("");
                        setAllProjects(true);
                        setSelectedProjects([]);
                        setPermissions(['state', 'getProjectBoard', 'getProjectTaskDetails']);
                        setCreateOpen(true);
                      }}
                    >
                      Create API key
                    </button>
                  </span>
                </div>
                <div class="api-table-scroll" role="region" aria-label="API keys" tabIndex={0}>
                  {props.tokens.length ? (
                    <table class="api-token-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Project scope</th>
                          <th>Permissions</th>
                          <th>Created</th>
                          <th title="Proxy requests in the latest 100 host requests">Requests</th>
                          <th title="Reported input tokens, including cached input">In</th>
                          <th title="Reported output tokens">Out</th>
                          <th title="Reported cached input tokens (included in In)">Cached</th>
                          <th>Errors</th>
                          <th>Last used</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {props.tokens.map((token) => {
                          const usage = apiKeyUsage(props.proxy, token.id);
                          const stat = (value?: number) => <td class="api-key-stat" title={value?.toLocaleString()}>{value === undefined ? '—' : formatTokenCount(value)}</td>;
                          return (
                          <tr key={token.id}>
                            <td>{token.name}</td>
                            <td title={apiTokenProjects(token).join("\n")}>
                              {apiTokenProjects(token)
                                .map((path) => path.split(/[\\/]/).pop())
                                .join(", ") || "All projects"}
                            </td>
                            <td title={token.permissions.join(", ")}>
                              {token.permissions.includes("*")
                                ? "All operations"
                                : `${token.permissions.length} operations`}
                            </td>
                            <td>{new Date(token.createdAt).toLocaleDateString()}</td>
                            {stat(usage?.requests)}
                            {stat(usage?.input)}
                            {stat(usage?.output)}
                            {stat(usage?.cached)}
                            {stat(usage?.errors)}
                            <td>{usage?.lastUsed ? new Date(usage.lastUsed).toLocaleString() : '—'}</td>
                            <td>
                              <span class="api-key-actions">
                              <button type="button" disabled={!canUse} aria-label={`Edit ${token.name}`} title="Edit API key" onClick={() => {
                                setEditing(token); setName(token.name); setAllProjects(!apiTokenProjects(token).length); setSelectedProjects(apiTokenProjects(token));
                                setPermissions(token.permissions);
                                setProjectInput(''); setCreatedToken(undefined); setCopyStatus(''); setCreateOpen(true);
                              }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14v6Z" /></svg></button>
                              <button type="button" disabled={!canUse} aria-label={`Copy key for ${token.name}`} title="Copy API key" onClick={() => { setKeyCopyStatus('Loading key…'); setCopyTarget(token.id); props.onCopy(token.id); }}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M15 8V4H4v11h4" /></svg></button>
                              <button type="button" disabled={!canUse} onClick={() => props.onRevoke(token.id)}>
                                Revoke
                              </button>
                              </span>
                            </td>
                          </tr>
                        );})}
                      </tbody>
                    </table>
                  ) : null}
                  {!props.tokens.length ? (
                    <p class="task-board-empty">
                      {props.loading
                        ? "Loading tokens…"
                        : props.error
                          ? "Token list unavailable. Refresh to retry."
                          : "No API keys yet. Create a key to connect your tools."}
                    </p>
                  ) : null}
                </div>
              {props.tokens.length ? <p class="api-key-usage-note">{props.proxy?.usageByKey ? "Saved totals for finished proxy requests on this host. Clearing logs keeps these totals." : "Usage from recent proxy logs on this host."} In includes Cached.</p> : null}
              {keyCopyStatus && !keyCopyStatus.startsWith('Copy blocked') ? <p class="api-key-usage-note" role="status">{props.error && copyTarget ? 'Key was not copied. See the error above.' : keyCopyStatus}</p> : null}
              </section>
            </div>
            <ModalShell
              open={tab === "keys" && Boolean(copyTarget && props.tokenId === copyTarget && props.token && keyCopyStatus.startsWith('Copy blocked'))}
              title="Copy API key"
              closeLabel="Close copy key"
              className="dashboard-modal-compact"
              onClose={() => { setKeyCopyStatus(''); setCopyTarget(undefined); }}
            >
              <p role="alert">{keyCopyStatus}</p>
              <input class="modal-input" aria-label="API key to copy manually" type="text" readOnly autoComplete="off" value={props.token} onFocus={event => event.currentTarget.select()} />
            </ModalShell>
            {createOpen ? (
              <ModalShell
                open
                title={editing ? "Edit API key" : "Create API key"}
                closeLabel={createdToken ? "Done" : "Close form"}
                className="api-create-modal"
                closeDisabled={props.pending}
                onClose={closeKeyEditor}
              >
                <section class="api-key-create-panel" aria-label={editing ? "Edit API key" : "Create API key"} tabIndex={0}>
                {props.error ? <p class="share-outcome is-error" role="alert">{props.error}</p> : null}
                {props.uncertain ? <p role="status">Refresh the list to verify the previous request before creating another token.<button type="button" disabled={!props.connected || props.loading || props.pending} onClick={props.onRefresh}>Refresh keys</button></p> : null}
                {!props.connected ? <p role="status">Offline. Your draft is kept; reconnect before saving.</p> : null}
                <fieldset
                  hidden={!!createdToken}
                  disabled={props.pending || !!createdToken}
                  class="api-key-form-fields"
                >
                  {" "}
                  <form
                    class="api-token-create"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (canUse && !createdToken && (allProjects || selectedProjects.length)) {
                        if (editing) props.onEdit(editing, name, allProjects ? undefined : selectedProjects, permissions);
                        else props.onGenerate(name, allProjects ? undefined : selectedProjects, permissions);
                      }
                    }}
                  >
                    <section class="api-token-identity">
                      <label>
                        Token name
                        <input
                          value={name}
                          maxLength={80}
                          required
                          onInput={(event) => setName(event.currentTarget.value)}
                          placeholder="Build pipeline"
                        />
                      </label>
                      <fieldset class="api-project-scope">
                        <legend>Project scope</legend>
                        <label class="api-check-all">
                          <input
                            type="checkbox"
                            checked={allProjects}
                            onChange={(event) => {
                              const all = event.currentTarget.checked;
                              setAllProjects(all);
                              if (!all)
                                setPermissions((current) =>
                                  current.filter(
                                    (permission) =>
                                      permission === "state" ||
                                      PROJECT_API_ACTIONS.has(
                                        permission as import("../../src/domain/dashboard/types").DashboardActionName
                                      )
                                  )
                                );
                            }}
                          />
                          All projects
                        </label>
                        <div class="api-project-options">
                          {props.projects?.map((item) => (
                            <label key={item.path} title={item.path}>
                              <input
                                type="checkbox"
                                checked={allProjects || selectedProjects.includes(item.path)}
                                onChange={(event) => {
                                  const checked = event.currentTarget.checked;
                                  const current = allProjects
                                    ? (props.projects ?? []).map((project) => project.path)
                                    : selectedProjects;
                                  setSelectedProjects(
                                    checked
                                      ? [...new Set([...current, item.path])]
                                      : current.filter((path) => path !== item.path)
                                  );
                                  setAllProjects(false);
                                  setPermissions((current) =>
                                    current.filter(
                                      (permission) =>
                                        permission === "state" ||
                                        PROJECT_API_ACTIONS.has(
                                          permission as import("../../src/domain/dashboard/types").DashboardActionName
                                        )
                                    )
                                  );
                                }}
                              />
                              {item.label || item.path.split(/[\\/]/).pop()}
                            </label>
                          ))}
                        </div>
                        {!props.projects?.length ? (
                          <small>No open project folders on this host. Enter an existing host folder below.</small>
                        ) : null}
                        <label>
                          Additional host project folder
                          <input
                            value={projectInput}
                            placeholder="Absolute folder path on this host"
                            onInput={(event) => setProjectInput(event.currentTarget.value)}
                          />
                        </label>
                        <button
                          type="button"
                          disabled={!projectInput.trim() || props.pending || selectedProjects.length >= 32}
                          onClick={() => {
                            setSelectedProjects((current) => [...new Set([...current, projectInput.trim()])]);
                            setAllProjects(false);
                            setProjectInput("");
                            setPermissions((current) =>
                              current.filter(
                                (permission) =>
                                  permission === "state" ||
                                  PROJECT_API_ACTIONS.has(
                                    permission as import("../../src/domain/dashboard/types").DashboardActionName
                                  )
                              )
                            );
                          }}
                        >
                          Add folder
                        </button>
                        {selectedProjects
                          .filter((path) => !props.projects?.some((project) => project.path === path))
                          .map((path) => (
                            <label key={path}>
                              <input
                                type="checkbox"
                                checked
                                onChange={() =>
                                  setSelectedProjects((current) => current.filter((value) => value !== path))
                                }
                              />
                              {path}
                            </label>
                          ))}
                      </fieldset>
                    </section>
                    <section class="api-token-permission-column">
                      <label class="api-check-all">
                        <input
                          type="checkbox"
                          checked={permissions.includes("*") || allowedPermissions.every((action) => permissions.includes(action))}
                          onChange={(event) =>
                            setPermissions(event.currentTarget.checked ? [...allowedPermissions] : [])
                          }
                        />
                        Check all permissions
                      </label>
                      <details class="api-permissions" open>
                        <summary>{permissions.length} permissions selected</summary>
                        <div>
                          {allowedPermissions.map((action) => (
                            <label key={action}>
                              <input
                                type="checkbox"
                                checked={permissions.includes("*") || permissions.includes(action)}
                                onChange={(event) =>
                                  setPermissions((current) =>
                                    event.currentTarget.checked
                                      ? [...current, action]
                                      : (current.includes("*") ? allowedPermissions : current).filter((value) => value !== action)
                                  )
                                }
                              />
                              {action}
                            </label>
                          ))}
                        </div>
                      </details>
                    </section>
                    <div class="dialog-actions">
                      <button
                        type="button"
                        class="modal-secondary-btn"
                        disabled={props.pending}
                        onClick={closeKeyEditor}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        class="modal-primary-btn"
                        disabled={
                          !canUse ||
                          !!createdToken ||
                          !name.trim() ||
                          !permissions.length ||
                          (!allProjects && (!selectedProjects.length || selectedProjects.length > 32))
                        }
                      >
                        {props.pending ? "Saving…" : editing ? "Save changes" : createdToken ? "Token created" : "Create token"}
                      </button>
                    </div>
                  </form>
                </fieldset>
                {createdToken ? (
                  <div class="api-token-result">
                    <strong>Copy this token now</strong>
                    <textarea
                      readOnly
                      value={createdToken}
                      rows={2}
                      aria-label="New API token"
                      onFocus={(event) => event.currentTarget.select()}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        void Promise.resolve()
                          .then(() => navigator.clipboard.writeText(createdToken))
                          .then(
                            () => { setCopyStatus(''); showNotice("Token copied."); },
                            () => setCopyStatus("Copy blocked. Select the token and copy it manually.")
                          );
                      }}
                    >
                      Copy token
                    </button>
                    <p role="status">{copyStatus}</p>
                  </div>
                ) : null}
                </section>
              </ModalShell>
            ) : null}
          </div>
        </div>
        <div
          class="api-playground"
          aria-label="Explorer and Test"
          role="tabpanel"
          id="api-panel-explorer"
          aria-labelledby="api-tab-explorer"
          hidden={tab !== "explorer"}
        >
          <div class="api-playground-layout">
            <section class="api-test-form" aria-label="Request editor" tabIndex={0}>
              <div class="api-section-heading">
                <h4>Request</h4>
                <div class="api-send-row">
                  {selectedEndpoint.method === "GET" ? (
                    <button type="button" aria-label="Endpoint documentation" onClick={() => setDocsOpen(true)}>
                      Docs
                    </button>
                  ) : null}
                  <button
                    type="button"
                    class="api-details-button"
                    aria-label="Request details"
                    aria-haspopup="dialog"
                    onClick={() => setDetailsOpen(true)}
                  >
                    Details
                  </button>

                  <button
                    type="button"
                    class="modal-primary-btn api-send-icon"
                    title={testing ? "Waiting for response" : "Send request once"}
                    aria-label={testing ? "Waiting…" : "Send request once"}
                    disabled={!canUse || !browser || testing || !canTestApiEndpoint(endpoint, checked, operation)}
                    onClick={() => {
                      void test();
                    }}
                  >
                    {testing ? (
                      <span class="cli-live-spinner" aria-hidden="true" />
                    ) : (
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          d="m4 3 17 9-17 9 3-9-3-9Zm3 9h14"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.7"
                          stroke-linejoin="round"
                        />
                      </svg>
                    )}
                    {testing ? "Sending" : "Send"}
                  </button>
                  {testing ? (
                    <button type="button" onClick={() => requestRef.current?.abort("Cancelled by user")}>
                      Cancel request
                    </button>
                  ) : null}
                </div>
              </div>
              <div class="api-auth-bar">
                <label>
                  Bearer token
                  <input
                    type="password"
                    autoComplete="off"
                    value={credential}
                    placeholder={props.token ? "Uses the newly created token" : "Paste an API token"}
                    disabled={testing}
                    onInput={(event) => {
                      setCredential(event.currentTarget.value);
                      setAccess(undefined);
                      setModels([]);
                      setModel("");
                      setResult("");
                      setRequestMeta(undefined);
                    }}
                  />
                </label>
                <div class="api-access-check">
                  <button
                    type="button"
                    disabled={!browser || !props.connected || !props.enabled || !bearer || testing}
                    onClick={() => setInspectRetry((current) => current + 1)}
                  >
                    Recheck token
                  </button>
                  {checked ? (
                    <small>
                      {checked.name} · {checked.actions.length} operations ·{" "}
                      {checked.projects.length ? checked.projects.length + " project folders" : "Host-wide"}
                    </small>
                  ) : null}
                </div>
                {inspection ? (
                  <p class="settings-note" role="status">
                    {inspection}
                  </p>
                ) : null}
                {!browser ? <p role="status">Open the browser dashboard to test HTTP API requests.</p> : null}
              </div>

              <ApiChoicePicker
                label="Endpoint"
                value={endpoint}
                choices={API_ENDPOINTS.map((item) => ({
                  id: item.id,
                  label: item.label,
                  detail: item.method + " " + item.path,
                  group: item.group
                }))}
                disabled={testing}
                onChange={(value) => {
                  setEndpoint(value as ApiEndpointId);
                  setResult("");
                  setRequestMeta(undefined);
                  setRequestCopy("");
                }}
              />
              {endpoint === "action" ? (
                <>
                  <ApiChoicePicker
                    label="Operation"
                    value={checked ? operation : ""}
                    choices={(checked?.actions ?? []).map((action) => ({
                      id: action,
                      label: action.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (letter) => letter.toUpperCase()),
                      detail: action
                    }))}
                    disabled={!checked?.actions.length || testing}
                    placeholder="Check a token to see permitted operations"
                    onChange={setOperation}
                  />
                  {checked?.projects.length ? (
                    <div>Host project<ProjectPicker label="Host project" value={testProject} projects={checked.projects.map(path => ({ path, label: path }))} scope={`api:${baseUrl}`} allowEmpty={false} disabled={testing} onChange={setTestProject} /></div>
                  ) : null}
                </>
              ) : null}
              {selectedEndpoint.permission === "aiProxy" && selectedEndpoint.method === "POST" ? (
                <div class="api-model-controls">
                  <label>
                    Model ID
                    <input
                      list="api-proxy-models"
                      value={model}
                      disabled={testing}
                      placeholder="Discover or enter a model ID"
                      onInput={(event) => changeModel(event.currentTarget.value)}
                    />
                    <datalist id="api-proxy-models">
                      {models.map((id) => (
                        <option key={id} value={id} />
                      ))}
                    </datalist>
                  </label>
                  <button
                    type="button"
                    disabled={!canUse || !browser || testing || !canTestApiEndpoint("models", checked, operation)}
                    onClick={() => {
                      void test("models");
                    }}
                  >
                    Load models
                  </button>
                </div>
              ) : null}
              <label>
                Request URL
                <div class="api-endpoint-field">
                  <span class={selectedEndpoint.method === "GET" ? "api-method is-get" : "api-method"}>
                    {selectedEndpoint.method}
                  </span>
                  <input
                    aria-label="Request URL"
                    readOnly
                    value={(baseUrl ?? "<host>") + selectedEndpoint.path}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <button
                    type="button"
                    aria-label="Copy endpoint"
                    title="Copy endpoint"
                    onClick={() => copy((baseUrl ?? "<host>") + selectedEndpoint.path)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <rect
                        x="8"
                        y="8"
                        width="12"
                        height="12"
                        rx="2"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.7"
                      />
                      <path d="M15 8V4H4v11h4" fill="none" stroke="currentColor" stroke-width="1.7" />
                    </svg>
                  </button>
                </div>
              </label>
              {selectedEndpoint.method === "POST" ? (
                <>
                  <div class="api-payload-heading">
                    <label for="api-request-body">Payload (JSON)</label>
                    <span class="api-payload-actions">
                      <button type="button" aria-label="Endpoint documentation" onClick={() => setDocsOpen(true)}>
                        Docs
                      </button>
                      <button
                        type="button"
                        disabled={testing}
                        onClick={() => setPayload(apiPayloadExample(endpoint, model || undefined))}
                      >
                        Load example
                      </button>
                    </span>{" "}
                  </div>
                  <textarea
                    id="api-request-body"
                    aria-label="Payload (JSON)"
                    rows={8}
                    spellcheck={false}
                    value={payload}
                    disabled={testing}
                    onInput={(event) => setPayload(event.currentTarget.value)}
                  />
                </>
              ) : null}

              {checked && !canTestApiEndpoint(endpoint, checked, operation) ? (
                <p role="status" class="settings-note">
                  This token does not grant access to this endpoint.
                </p>
              ) : null}
              <ModalShell open={detailsOpen && tab === "explorer"} title="Request details" closeLabel="Close request details" className="settings-record-modal" onClose={() => { setDetailsOpen(false); setRequestCopy(""); }}>
                <section class="api-request-reference">
                  <p>{selectedEndpoint.description}</p>
                  <pre>{requestPreview}</pre>
                  <button type="button" onClick={() => copy(requestPreview)}>
                    Copy request
                  </button>
                  {requestCopy ? <p role="alert">{requestCopy}</p> : null}
                </section>
              </ModalShell>
            </section>
            <section class="api-response-pane" aria-label="Response">
              <div class="api-section-heading">
                <h4>Response</h4>
                {requestMeta ? (
                  <span
                    class={
                      requestMeta.status && requestMeta.status < 400
                        ? "api-response-meta is-success"
                        : "api-response-meta"
                    }
                  >
                    {requestMeta.status ? "HTTP " + requestMeta.status + " · " : ""}
                    {formatElapsedMs(requestMeta.duration)}{requestMeta.bytes !== undefined ? " · " + formatTokenCount(requestMeta.bytes) + " B" : ""}
                  </span>
                ) : (
                  <small>Ready when you are</small>
                )}
                {result && !testing ? (
                  <button
                    type="button"
                    class="api-copy-response"
                    title="Copy response"
                    aria-label="Copy response"
                    onClick={() => copy(result)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <rect
                        x="8"
                        y="8"
                        width="12"
                        height="12"
                        rx="2"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.7"
                      />
                      <path d="M15 8V4H4v11h4" fill="none" stroke="currentColor" stroke-width="1.7" />
                    </svg>
                  </button>
                ) : null}
              </div>
              {result ? (
                <pre class="api-test-result" role="status" tabIndex={0}>
                  {result}
                </pre>
              ) : (
                <div class="api-response-empty">Response appears here.</div>
              )}
            </section>
          </div>
        </div>
      </section>
      <ApiDocsModal
        endpoint={docsOpen ? endpoint : undefined}
        baseUrl={baseUrl}
        operation={operation}
        model={model}
        onClose={() => setDocsOpen(false)}
      />
    </>
  );
}
