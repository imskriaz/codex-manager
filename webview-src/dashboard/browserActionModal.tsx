import { useAnchoredPopover } from './anchoredPopover';
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { DashboardAccountViewModel, DashboardActionName, DashboardState } from "../../src/domain/dashboard/types";
import type { CodexResetCreditsSnapshot } from "../../src/core/types";
import { ModalShell } from "./components";
import { getSensitiveDisplayValue } from "./helpers";
import { useModalAccessibility } from "./primitives";
import type { SendAction } from "./hookTypes";

export type BrowserActionRequest =
  | {
      kind: "switch";
      accountIds: string[];
      targetDeviceId?: string;
    }
  | {
      kind: "quotaWarning";
      notificationId?: string;
      targetDeviceId?: string;
      action: "switch";
      accountId: string;
      switchAccountId?: string;
      switchLabel?: string;
      resetLabel?: string;
      selectLabel: string;
      title: string;
      message: string;
    }
  | {
      kind: "notification";
      notificationId: string;
      level: "info" | "warning" | "error";
      message: string;
      actions: string[];
    }
  | {
      kind: "disabledActiveAccount";
      targetDeviceId?: string;
      accountId: string;
      title: string;
      message: string;
      unloadLabel: string;
      keepUsingLabel: string;
    }
  | {
      kind: "confirm";
      targetDeviceId?: string;
      action: Extract<DashboardActionName, "remove" | "batchRemove" | "consumeResetCredit">;
      accountId?: string;
      accountIds?: string[];
      title: string;
      message: string;
      confirmLabel: string;
      danger?: boolean;
      resetAccountLabel?: string;
      resetCredits?: CodexResetCreditsSnapshot;
      resetCreditsLoading?: boolean;
      resetCreditsError?: string;
    }
  | {
      kind: "password";
      action: Extract<DashboardActionName, "configureEncryptedSync" | "setEncryptedSyncRegistryOverride" | "switch">;
      accountId?: string;
      targetDeviceId?: string;
      enabled?: boolean;
      title: string;
      message: string;
      confirmPassword: boolean;
      requireCurrentPassword?: boolean;
    };

export function BrowserActionModal(props: {
  request?: BrowserActionRequest;
  anchor?: DOMRect;
  accounts: DashboardAccountViewModel[];
  lang: DashboardState["lang"];
  privacyMode: boolean;
  closeLabel: string;
  onCancel: (request: BrowserActionRequest) => void;
  onConfirm: (request: BrowserActionRequest, submittedValues?: string[]) => void;
  onRetry?: (request: BrowserActionRequest) => void;
  presentation?: "modal" | "popover";
  sendAction?: SendAction;
  authenticatedMaster?: boolean;
}) {
  const request = props.request;
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");

  useEffect(() => {
    setPassword("");
    setPasswordConfirmation("");
    setCurrentPassword("");
  }, [request]);

  if (!request) {
    return null;
  }

  const cancelLabel = props.lang === "zh" ? "取消" : props.lang === "zh-hant" ? "取消" : "Cancel";
  // Confirmation and choice dialogs need a stable, viewport-level placement.
  // Keeping them in the action popover makes a reset/remove prompt overlap the
  // quota cards (and can move it off-screen when the dashboard is scrolled).
  // Lightweight pickers and forms can still use the compact action popover.
  const useModalShell =
    request.kind === "confirm" ||
    request.kind === "quotaWarning" ||
    request.kind === "disabledActiveAccount" ||
    request.kind === "notification" ||
    request.kind === "password";
  const Shell = useModalShell || props.presentation !== "popover" ? ModalShell : ActionPopoverShell;
  if (request.kind === "switch") {
    const candidates = request.accountIds
      .map((id) => props.accounts.find((account) => account.id === id))
      .filter((account): account is DashboardAccountViewModel => Boolean(account));
    const title = props.lang === "zh" ? "切换账号" : props.lang === "zh-hant" ? "切換帳號" : "Switch account";
    const empty =
      props.lang === "zh"
        ? "没有可切换的账号。"
        : props.lang === "zh-hant"
          ? "沒有可切換的帳號。"
          : "No account is available to switch to.";
    return (
      <Shell
        {...(Shell === ActionPopoverShell ? { anchor: props.anchor } : {})}
        open
        title={title}
        closeLabel={props.closeLabel}
        className="dashboard-modal-compact browser-action-modal"
        onClose={() => props.onCancel(request)}
      >
        <div class="modal-stack">
          {candidates.length ? (
            <div class="browser-account-picker" role="listbox" aria-label={title}>
              {candidates.map((account) => (
                <button
                  key={account.id}
                  class="browser-account-picker-item"
                  type="button"
                  role="option"
                  onClick={() => props.onConfirm({ ...request, accountIds: [account.id] })}
                >
                  <span>{getSensitiveDisplayValue(account.email, props.privacyMode, "email")}</span>
                  <small>
                    {account.planTypeLabel} · {account.workspaceLabel}
                  </small>
                </button>
              ))}
            </div>
          ) : (
            <div class="modal-note">{empty}</div>
          )}
          <div class="modal-actions">
            <button class="modal-secondary-btn" type="button" onClick={() => props.onCancel(request)}>
              {cancelLabel}
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  if (request.kind === "password") {
    const submitLabel = props.lang === "zh" ? "继续" : props.lang === "zh-hant" ? "繼續" : "Continue";
    const mismatch = request.confirmPassword && passwordConfirmation !== password;
    return (
      <Shell
        open
        title={request.title}
        closeLabel={props.closeLabel}
        className="dashboard-modal-compact browser-action-modal"
        onClose={() => props.onCancel(request)}
      >
        <form
          class="modal-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (!password || mismatch || (request.requireCurrentPassword && !currentPassword)) {
              return;
            }
            props.onConfirm(
              request,
              request.requireCurrentPassword
                ? [currentPassword, password, passwordConfirmation]
                : [password, passwordConfirmation]
            );
          }}
        >
          <div class="modal-note">{request.message}</div>
          {request.requireCurrentPassword ? (
            <input
              class="modal-input"
              type="password"
              name="codex-manager-current-password"
              autoComplete="current-password"
              spellcheck={false}
              value={currentPassword}
              placeholder="Current password"
              aria-label="Current password"
              autoFocus
              onInput={(event) => setCurrentPassword(event.currentTarget.value)}
            />
          ) : null}
          <input
            class="modal-input"
            type="password"
            name="codex-manager-password"
            autoComplete={request.confirmPassword ? "new-password" : "current-password"}
            spellcheck={false}
            value={password}
            placeholder="Password"
            aria-label="Password"
            autoFocus={!request.requireCurrentPassword}
            onInput={(event) => setPassword(event.currentTarget.value)}
          />
          {request.confirmPassword ? (
            <input
              class="modal-input"
              type="password"
              name="codex-manager-password-confirmation"
              autoComplete="new-password"
              spellcheck={false}
              value={passwordConfirmation}
              placeholder="Confirm password"
              aria-label="Confirm password"
              onInput={(event) => setPasswordConfirmation(event.currentTarget.value)}
            />
          ) : null}
          {mismatch && passwordConfirmation ? <div class="modal-error">The passwords do not match.</div> : null}
          <div class="modal-actions">
            <button class="modal-secondary-btn" type="button" onClick={() => props.onCancel(request)}>
              {cancelLabel}
            </button>
            <button
              class="modal-primary-btn"
              type="submit"
              disabled={!password || mismatch || (request.requireCurrentPassword && !currentPassword)}
            >
              {submitLabel}
            </button>
          </div>
        </form>
      </Shell>
    );
  }

  if (request.kind === "quotaWarning") {
    return (
      <Shell
        open
        title={request.title}
        closeLabel={props.closeLabel}
        className="dashboard-confirm-modal"
        onClose={() => props.onCancel(request)}
      >
        <div class="modal-stack">
          <div class="modal-note">{request.message}</div>
          <div class="modal-actions action-popover-choice-grid">
            {request.switchAccountId && request.switchLabel ? (
              <button class="modal-primary-btn" type="button" onClick={() => props.onConfirm(request, ["switch"])}>
                {request.switchLabel}
              </button>
            ) : null}
            {request.resetLabel ? (
              <button class="modal-primary-btn" type="button" onClick={() => props.onConfirm(request, ["reset"])}>
                {request.resetLabel}
              </button>
            ) : null}
            <button class="modal-secondary-btn" type="button" onClick={() => props.onConfirm(request, ["select"])}>
              {request.selectLabel}
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  if (request.kind === "notification") {
    const title =
      props.lang === "zh" ? "VS Code 通知" : props.lang === "zh-hant" ? "VS Code 通知" : "VS Code notification";
    return (
      <Shell
        open
        title={title}
        closeLabel={props.closeLabel}
        className="dashboard-confirm-modal"
        onClose={() => props.onCancel(request)}
      >
        <div class="modal-stack">
          <div class="modal-note">{request.message}</div>
          <div class="modal-actions action-popover-choice-grid">
            {request.actions.map((action) => (
              <button
                key={action}
                class="modal-primary-btn"
                type="button"
                onClick={() => props.onConfirm(request, [action])}
              >
                {action}
              </button>
            ))}
            <button class="modal-secondary-btn" type="button" onClick={() => props.onCancel(request)}>
              {cancelLabel}
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  if (request.kind === "disabledActiveAccount") {
    return (
      <Shell
        open
        title={request.title}
        closeLabel={props.closeLabel}
        className="dashboard-confirm-modal"
        onClose={() => props.onCancel(request)}
      >
        <div class="modal-stack">
          <div class="modal-note">{request.message}</div>
          <div class="modal-actions action-popover-choice-grid">
            <button class="modal-primary-btn danger" type="button" onClick={() => props.onConfirm(request, ["unload"])}>
              {request.unloadLabel}
            </button>
            <button class="modal-secondary-btn" type="button" onClick={() => props.onConfirm(request, ["keep"])}>
              {request.keepUsingLabel}
            </button>
          </div>
        </div>
      </Shell>
    );
  }

  if (request.action === "consumeResetCredit") {
    const credits = request.resetCredits?.credits ?? [];
    const availableCount = request.resetCredits?.availableCount ?? 0;

    return (
      <Shell
        open
        title={request.title}
        closeLabel={props.closeLabel}
        className="dashboard-confirm-modal reset-usage-modal"
        onClose={() => props.onCancel(request)}
      >
        <div class="reset-usage-content">
          <div class="reset-usage-account">
            <span>Account</span>
            <strong>{request.resetAccountLabel}</strong>
          </div>
          <p class="reset-usage-description">{request.message}</p>
          <section class="reset-credit-list" aria-label="Reset credits" aria-live="polite">
            <div class="reset-credit-list-heading">
              <h3>Reset credits</h3>
              {request.resetCredits ? <span>{availableCount} available</span> : null}
            </div>
            {request.resetCreditsLoading ? (
              <div class="modal-note">Checking reset availability…</div>
            ) : request.resetCreditsError ? (
              <div class="modal-error" role="alert">{request.resetCreditsError}</div>
            ) : credits.length ? (
              <ul>
                {credits.map((credit, index) => {
                  const expiry = formatResetExpiry(credit.expires_at);
                  const available = credit.status === undefined || credit.status === "available";
                  return (
                    <li key={credit.id ?? index}>
                      <div class="reset-credit-details">
                        <strong>{credit.reset_type === "codex_rate_limits" ? "Codex usage reset" : credit.reset_type?.replaceAll("_", " ") || "Usage reset"}</strong>
                        <span>{expiry}</span>
                      </div>
                      {available ? (
                        <button
                          aria-label={`${request.title}. ${expiry}`}
                          class="modal-secondary-btn"
                          type="button"
                          disabled={availableCount <= 0}
                          onClick={() => props.onConfirm(request)}
                        >
                          {request.confirmLabel}
                        </button>
                      ) : (
                        <span class="reset-credit-status">{credit.status?.replaceAll("_", " ")}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div class="modal-note">{availableCount ? "Individual reset credit details are unavailable." : "No reset credits are available."}</div>
            )}
          </section>
        </div>
        <div class="reset-usage-footer">
          <button class="modal-secondary-btn" type="button" onClick={() => props.onCancel(request)}>{cancelLabel}</button>
          {request.resetCreditsError && props.onRetry ? (
            <button class="modal-primary-btn" type="button" onClick={() => props.onRetry?.(request)}>Retry availability check</button>
          ) : null}
        </div>
      </Shell>
    );
  }

  return (
    <Shell
      open
      title={request.title}
      closeLabel={props.closeLabel}
      className="dashboard-modal-compact browser-action-modal dashboard-confirm-modal"
      onClose={() => props.onCancel(request)}
    >
      <div class="modal-stack">
        <div class="modal-note">{request.message}</div>
        <div class="modal-actions">
          <button class="modal-secondary-btn" type="button" onClick={() => props.onCancel(request)}>{cancelLabel}</button>
          <button class={`modal-primary-btn ${request.danger ? "danger" : ""}`} type="button" onClick={() => props.onConfirm(request)}>{request.confirmLabel}</button>
        </div>
      </div>
    </Shell>
  );
}

function formatResetExpiry(value: number | undefined): string {
  const expiry = new Date((value ?? NaN) * 1000);
  if (Number.isNaN(expiry.getTime())) return "Expiry unavailable";
  return `Expires ${expiry.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
}

function ActionPopoverShell(props: {
  anchor?: DOMRect;
  open: boolean;
  title: string;
  closeLabel: string;
  className?: string;
  onClose: () => void;
  children: ComponentChildren;
}) {
  const anchor = useRef(props.anchor ? { isConnected: true, getBoundingClientRect: () => props.anchor! } : document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const accessibility = useModalAccessibility(props.open, props.onClose);
  useAnchoredPopover(props.open, anchor, accessibility.modalRef);
  return (
    <div class="action-popover-layer" aria-hidden={!props.open}>
      <div
        ref={accessibility.modalRef}
        class={`dashboard-action-popover ${props.className ?? ""}`.trim()}
        role="dialog"
        aria-modal="false"
        aria-label={props.title}
        tabIndex={-1}
        onKeyDown={accessibility.onKeyDown}
      >
        <div class="action-popover-head">
          <div class="action-popover-title">{props.title}</div>
          <button class="action-popover-close" type="button" aria-label={props.closeLabel} onClick={props.onClose}>
            ×
          </button>
        </div>
        <div class="action-popover-body">{props.children}</div>
      </div>
    </div>
  );
}
