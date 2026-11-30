import type { ApiProxySnapshot, ApiProxyRequestLog } from "../../src/domain/dashboard/apiProxy";
import { useEffect, useRef, useState } from "preact/hooks";
import { ApiProxyConnection, type ApiProxyKeyAccess } from "./apiProxyConnection";
import { formatElapsedMs, formatTokenCount, getSensitiveDisplayValue } from "./helpers";
import { ClearLogsButton } from "./clearLogsButton";
import { ModalShell } from "./primitives";

function RequestTable({
  requests,
  detailed,
  privacyMode
}: {
  requests: ApiProxyRequestLog[];
  detailed: boolean;
  privacyMode: boolean;
}) {
  const tokens = (value?: number) => (value === undefined ? "—" : formatTokenCount(value));
  return (
    <div
      class="api-proxy-table-scroll"
      role="region"
      aria-label={detailed ? "Proxy request logs" : "Recent proxy requests"}
      tabIndex={0}
    >
      <table class="api-proxy-table">
        <thead>
          <tr>
            <th scope="col">Model / request</th>
            <th scope="col">Account / API key</th>
            <th scope="col">Effort</th>
            <th scope="col">In / Out</th>
            <th scope="col">Status</th>
            <th scope="col">Duration</th>
            <th scope="col">When</th>
            {detailed ? <th scope="col">Details</th> : null}
          </tr>
        </thead>
        <tbody>
          {requests.map((row) => (
            <tr key={row.id}>
              <td>
                <strong>{row.model ?? "Model discovery / validation"}</strong>{" "}
                {row.upstreamModel && row.upstreamModel !== row.model ? <small>→ {row.upstreamModel}</small> : null}{" "}
                <small>
                  {row.method} {row.path}
                </small>
              </td>
              <td class="api-proxy-route-cell">
                <strong>
                  {row.accountEmail
                    ? getSensitiveDisplayValue(row.accountEmail, privacyMode, "email")
                    : row.path === "/v1/messages/count_tokens" ? "Local estimate" : "Account unavailable"}
                </strong>{" "}
                <small>{row.apiKeyName ?? "Unknown API key"}</small>
              </td>
              <td title="Reasoning effort sent upstream; default means no explicit effort was sent.">{row.reasoningEffort ?? "Not recorded"}</td>
              <td class="api-proxy-tokens">
                <span title={(row.estimatedInputTokens ?? row.inputTokens)?.toLocaleString()}>{row.estimatedInputTokens === undefined ? tokens(row.inputTokens) : `~${tokens(row.estimatedInputTokens)} estimated`} ↑</span> <span title={row.outputTokens?.toLocaleString()}>{tokens(row.outputTokens)} ↓</span>
              </td>
              <td>
                <span class={`api-proxy-status is-${row.status}`} title={row.errorDetail ?? row.error}>{row.status}</span>
                {row.errorStatus && row.errorStatus !== row.httpStatus ? <small title={`Transport HTTP ${row.httpStatus}`}> Error {row.errorStatus}</small> : row.httpStatus ? <small> HTTP {row.httpStatus}</small> : null}
              </td>
              <td title={[
                row.durationMs === undefined ? undefined : `${row.durationMs.toLocaleString()} ms`,
                row.firstOutputMs === undefined ? undefined : `First output: ${row.firstOutputMs.toLocaleString()} ms`
              ].filter(Boolean).join(" · ") || undefined}>{row.durationMs === undefined ? row.status === 'running' ? "In progress" : "—" : formatElapsedMs(row.durationMs)}</td>
              <td>
                <time dateTime={new Date(row.startedAt).toISOString()}>{new Date(row.startedAt).toLocaleString()}</time>
              </td>
              {detailed ? (
                <td>
                  {row.error ? <span title={row.errorDetail ?? row.error}>{row.errorDetail ?? row.error}</span> : null}{" "}
                  <small>Request ID: {row.id}</small>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
      {!requests.length ? (
        <div class="api-empty-state">
          <strong>No requests yet</strong>
          <p>External /v1 requests will appear here.</p>
        </div>
      ) : null}
    </div>
  );
}

export function ApiProxyPanel(props: {
  snapshot?: ApiProxySnapshot;
  onSaveMapping?: import("../../src/domain/dashboard/apiProxy").SaveClaudeProxyMapping;
  connected: boolean;
  baseUrl?: string;
  keyAccess: ApiProxyKeyAccess;
  privacyMode?: boolean;
  loading?: boolean;
  onRefresh: () => void;
  onClear?: () => void;
  clearing?: boolean;
  clearNotice?: string;
}) {
  const [allLogs, setAllLogs] = useState(false);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const requests = props.snapshot?.requests ?? [];
  const refresh = useRef(props.onRefresh);
  refresh.current = props.onRefresh;
  useEffect(() => {
    if (!props.connected || props.loading || props.keyAccess.error || props.keyAccess.uncertain || props.keyAccess.pending) return;
    const timer = setInterval(() => {
      if (!document.hidden) refresh.current();
    }, 3000);
    return () => clearInterval(timer);
  }, [props.connected, props.loading, props.keyAccess.error, props.keyAccess.uncertain, props.keyAccess.pending]);
  return (
    <section class="api-proxy-panel" aria-label="API proxy overview">
      <section class="api-proxy-log-pane" aria-label="Recent proxy logs">
        <div class="api-section-heading">
          <div class="api-log-title">
            <h4 title="Latest 100 external requests. Cleared on host restart.">
              Recent logs
            </h4>
            <span class="api-proxy-update" role="status">
              {props.loading
                ? "Loading proxy activity…"
                : props.snapshot
                  ? `Updated ${new Date(props.snapshot.capturedAt).toLocaleTimeString()}`
                  : "Proxy activity unavailable. Refresh to retry; the host may need an update."}
            </span>
          </div>
          <div class="api-log-actions">
            <ClearLogsButton
              label="Clear all proxy logs"
              disabled={!props.connected || props.keyAccess.pending || props.keyAccess.uncertain || props.clearing || !requests.length || !props.onClear}
              onClear={() => props.onClear?.()}
            />

            <button
              type="button"
              aria-label="Show all logs"
              aria-haspopup="dialog"
              onClick={() => setAllLogs(true)}
            >
              All logs
            </button>
            <button
              type="button"
              aria-label="Refresh proxy"
              title="Refresh proxy"
              disabled={!props.connected || props.loading || props.keyAccess.pending}
              onClick={props.onRefresh}
            >
              Refresh
            </button>
            <button
              type="button"
              aria-label="Proxy connection settings"
              title="Proxy connection settings"
              onClick={() => setConnectionOpen(true)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7">
                <path d="m9 3 6 0 1 4 4 1v7l-4 1-1 4H9l-1-4-4-1V8l4-1 1-4Z" />
                <circle cx="12" cy="11.5" r="3" />
              </svg>
            </button>
          </div>
        </div>
        <p class="api-proxy-clear-notice feedback-slot" role="status">{props.clearNotice}</p>
        {props.snapshot ? (
          <RequestTable
            requests={requests.slice(0, 8)}
            detailed={false}
            privacyMode={props.privacyMode ?? false}
          />
        ) : null}
      </section>
      <ModalShell open={allLogs} title="All request logs" closeLabel="Close all request logs" className="dashboard-log-modal" onClose={() => setAllLogs(false)}>
        <RequestTable requests={requests} detailed privacyMode={props.privacyMode ?? false} />
      </ModalShell>
      <ApiProxyConnection
        open={connectionOpen}
        models={props.snapshot?.models}
        modelsWarning={props.snapshot?.modelDiscoveryWarning}
        mapping={props.snapshot?.claudeMapping}
        contextWindows={props.snapshot?.claudeContextWindows}
        adaptiveEffort={props.snapshot?.adaptiveEffort}
        onSaveMapping={props.onSaveMapping}
        baseUrl={props.baseUrl}
        keyAccess={props.keyAccess}
        onClose={() => setConnectionOpen(false)}
      />
    </section>
  );
}
