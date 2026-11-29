import { useEffect, useRef, useState } from "preact/hooks";
import { ClearLogsButton } from "./clearLogsButton";
import { request } from "./teamSettingsRequest";
import { SettingsRecordList, SettingsRecordDetails } from "./settingsRecordList";
import type { OfficeAuditEntry } from "../../src/services/officeAudit";
import type { ApiProxySnapshot } from "../../src/domain/dashboard/apiProxy";

export function TeamActivity(props: { view: "logs" | "proxy"; open?: boolean }) {
  const [audit, setAudit] = useState<OfficeAuditEntry[]>([]);
  const [proxy, setProxy] = useState<ApiProxySnapshot>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [updated, setUpdated] = useState("");
  const [notice, setNotice] = useState("");
  const requestVersion = useRef(0);
  const load = async (clear = false) => {
    const version = ++requestVersion.current;
    setBusy(true); setError(""); setNotice("");
    try {
      const body = await request<ApiProxySnapshot & { entries?: OfficeAuditEntry[]; message?: string }>(`/api/office/${props.view}`, clear ? "DELETE" : "GET");
      if (version !== requestVersion.current) return;
      if (!Array.isArray(props.view === "logs" ? body.entries : body.requests)) throw new Error("The host did not confirm the log contents. Refresh before retrying.");
      if (props.view === "logs") setAudit(body.entries ?? []); else setProxy(body);
      setUpdated(new Date().toLocaleTimeString());
      if (clear) setNotice(body.message || "Logs cleared.");
    } catch (value) {
      if (version === requestVersion.current) setError(value instanceof Error ? value.message : "The log request could not be confirmed.");
    }
    finally { if (version === requestVersion.current) setBusy(false); }
  };
  useEffect(() => { void load(); return () => { requestVersion.current++; }; }, [props.view]);
  const query = filter.toLowerCase();
  const rows = props.view === "logs" ? audit.map(entry => ({ id: entry.id, at: entry.at, actor: entry.actor.email || entry.actor.name, action: entry.action, status: entry.status, detail: entry.sessionId ? `Session ${entry.sessionId}` : "" }))
    : (proxy?.requests ?? []).map(entry => ({ id: entry.id, at: entry.startedAt, actor: entry.actor?.email || entry.actor?.name || entry.apiKeyName || "Unidentified request", action: `${entry.method} ${entry.path}`, status: entry.status, detail: [entry.upstreamModel || entry.model, entry.durationMs === undefined ? undefined : `${entry.durationMs} ms`, entry.inputTokens === undefined ? undefined : `${entry.inputTokens} input tokens`, entry.outputTokens === undefined ? undefined : `${entry.outputTokens} output tokens`, entry.error].filter(Boolean).join(" · ") }));
  const filtered = rows.filter(row => `${row.actor} ${row.action} ${row.status} ${row.detail}`.toLowerCase().includes(query));
  return <div class="team-activity">
    <div class="team-list-toolbar"><input type="search" aria-label={`Filter ${props.view}`} placeholder="Filter by user, action, or status…" value={filter} onInput={event => setFilter(event.currentTarget.value)} /><button class="team-button" type="button" disabled={busy} onClick={() => void load()}>{busy ? "Refreshing…" : "Refresh"}</button><ClearLogsButton key={props.view} label={props.view === "logs" ? "Clear all user audit logs" : "Clear all proxy logs"} disabled={busy || !rows.length} onClear={() => void load(true)} /></div>
    <p class="team-activity-note">{props.view === "logs" ? "Recent user actions and outcomes. Master sign-in credentials and message contents are excluded. Up to 500 events are retained." : "Recent proxy requests, who initiated them, running status, models, timing, and token use. Request history covers this host process."}{updated ? ` Updated ${updated}.` : ""}</p>
    <div class="team-activity-feedback feedback-slot" aria-live="polite">
      {error ? <div class="team-notice is-error" role="alert">{error} Previously loaded records are kept.</div>
        : <div role="status">{notice || (busy ? "Updating activity…" : query ? `${filtered.length} of ${rows.length} records match.` : `${rows.length} records loaded.`)}</div>}
    </div>
    <SettingsRecordList label={props.view === "logs" ? "User audit log" : "Proxy requests"} open={props.open} columns={["Action", "User", "Status", "Time"]} rows={filtered.map(row => ({ id: row.id, label: row.action, cells: [row.action, row.actor, row.status, new Date(row.at).toLocaleTimeString()], details: <SettingsRecordDetails fields={[["Action",row.action],["User",row.actor],["Status",row.status],["Time",new Date(row.at).toLocaleString()],["Details",row.detail]]} /> }))} />
    {!filtered.length && !busy && !error ? <p class="team-empty">{query && rows.length ? "No activity matches your filter." : "No activity has been recorded yet."}</p> : null}
  </div>;
}
