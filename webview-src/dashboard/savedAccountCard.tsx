import { useAnchoredPopover } from './anchoredPopover';
import { createPortal } from "preact/compat";
import { useEffect, useRef, useState } from "preact/hooks";
import type {
  DashboardAccountViewModel,
  DashboardActionPayload,
  DashboardCopy,
  DashboardCapacityAccountHistory,
  DashboardSettings,
  DashboardState
} from "../../src/domain/dashboard/types";
import { formatTimestamp, getSensitiveDisplayValue, isAccountAttention } from "./helpers";
import {
  renderDetailsIcon,
  DownloadIcon,
  renderRefreshIcon,
  renderReauthorizeIcon,
  renderReloadIcon,
  renderRemoveIcon,
  renderResyncProfileIcon,
  renderSwitchIcon,
  ResetCreditIcon,
  EditTagsIcon
} from "./icons";
import { ActionButton } from "./primitives";
import { ApiAccountCard } from "./apiAccountCard";
import { MetricRow, renderHealthPill } from "./accountMetricPrimitives";
import { canRunAccountOnThisPc } from "./accountRunPolicy";
import { dashboardLastUsedAt, isDashboardMainQuotaExhausted, isDashboardAccountOutOfQuota } from "./accountSorting";
import { useAccountIssueTooltip } from "./accountIssueTooltip";

export function resolvePrimaryAccountControl(
  account: Pick<DashboardAccountViewModel, "healthKind" | "dismissedHealth">
): "enablement" | "reauthorize" {
  return account.healthKind === "reauthorize" ? "reauthorize" : "enablement";
}

function AccountTagChips(props: { tags?: string[]; onEdit?: () => void }) {
  const tags = props.tags ?? [];
  if (!tags.length) return null;
  return <button type="button" class="saved-account-tags" title={tags.join(', ')} aria-label={`Edit tags: ${tags.join(', ')}`} onClick={event => { event.stopPropagation(); props.onEdit?.(); }}><span class="saved-account-tag">{tags[0]}</span>{tags.length > 1 ? <span class="saved-account-tag-count">+{tags.length - 1}</span> : null}</button>;
}

export function resolveAccountAccessAction(
  account: Pick<DashboardAccountViewModel, "isActive" | "isCurrentWindowAccount">
): "switch" | "unloadAuth" | "reloadPrompt" {
  if (!account.isActive) return "switch";
  return account.isCurrentWindowAccount ? "unloadAuth" : "reloadPrompt";
}

export function resolveCompactIdentityBadge(
  runningDeviceLabel?: string
): { kind: "running-device"; label: string } | undefined {
  return runningDeviceLabel ? { kind: "running-device", label: runningDeviceLabel } : undefined;
}

export function resolveCardPlanBadge(planTypeLabel?: string): "Free" | "Plus" | "Pro" | "Max" | undefined {
  const normalized = planTypeLabel?.trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized.includes("max")) return "Max";
  if (normalized.includes("pro")) return "Pro";
  if (normalized.includes("plus")) return "Plus";
  if (normalized.includes("free")) return "Free";
  return undefined;
}

export function resolveAccountDateDetail(
  account: Pick<DashboardAccountViewModel, "addedAtLabel" | "loginAt" | "lastQuotaAt" | "lastSelectedAt" | "sessionStartedAt">,
  sort: string | undefined,
  lang: DashboardState["lang"]
): string | undefined {
  const zh = lang === "zh", hant = lang === "zh-hant";
  if (sort === "date-added") return `${zh ? "添加日期" : hant ? "新增日期" : "Added"}: ${account.addedAtLabel || "—"}`;
  if (sort === "login-date") return `${zh ? "登录日期" : hant ? "登入日期" : "Login"}: ${formatTimestamp(account.loginAt, "—")}`;
  if (sort === "last-refresh") return `${zh ? "最近刷新" : hant ? "最近重新整理" : "Refreshed"}: ${formatTimestamp(account.lastQuotaAt, "—")}`;
  if (sort === "last-used") return `${zh || hant ? "最近使用" : "Last used"}: ${formatTimestamp(dashboardLastUsedAt(account), "—")}`;
  return undefined;
}

/** A foreign claim needs the rescue explanation only while rescue is locked. */
export function shouldOpenClaimPopover(runningOnOtherDevice: boolean, registryOverrideEnabled: boolean): boolean {
  return runningOnOtherDevice && !registryOverrideEnabled;
}

/** Keep transport/provider details out of the compact card while retaining
 * the actionable health state (for example, "Needs Reauth"). */
export function resolveCardHealthReason(
  account: Pick<DashboardAccountViewModel, "healthKind" | "healthLabel" | "healthMessage">
): string {
  // Raw API responses can contain JSON, request IDs, and internal wording that
  // is both noisy and unsafe to expose in a dense card. The health label is the
  // stable, localized action the user needs.
  if (account.healthKind === "reauthorize" || account.healthKind === "refresh_failed") {
    return account.healthLabel;
  }
  return account.healthLabel || account.healthMessage?.trim() || "Attention required";
}

export function SavedAccountCard(props: {
  account: DashboardAccountViewModel;
  lang: DashboardState["lang"];
  copy: DashboardCopy;
  settings: DashboardSettings;
  now: number;
  privacyMode: boolean;
  issueHistory?: DashboardCapacityAccountHistory;
  issueHistoryAvailable?: boolean;
  busy: boolean;
  lockPending?: boolean;
  connected?: boolean;
  unloadAuthPending: boolean;
  reloadPromptPending: boolean;
  switchPending: boolean;
  reauthorizePending: boolean;
  resyncProfilePending: boolean;
  refreshPending: boolean;
  detailsPending: boolean;
  removePending: boolean;
  enabledPending: boolean;
  queuePriorityPending: boolean;
  tokenRefreshPending: boolean;
  manualTokenRefreshPending: boolean;
  consumeResetCreditPending: boolean;
  exportPending: boolean;
  selected: boolean;
  metricPriority: string;
  accountSort?: string;
  compactRow?: boolean;
  onToggleSelected: () => void;
  onExportAuth: () => void;
  onEditTags?: () => void;
  sendAction?: import('./hookTypes').SendAction;
  onAction: (
    action:
      | "details"
      | "switch"
      | "unloadAuth"
      | "reloadPrompt"
      | "reauthorize"
      | "resyncProfile"
      | "refresh"
      | "remove"
      | "toggleAccountEnabled"
      | "setAccountQueuePriority"
      | "setAccountTokenRefreshEnabled"
      | "setAccountAutoResetAllowed"
      | "setAutoSwitchLock"
      | "refreshToken"
      | "consumeResetCredit"
      | "syncNow"
      | "setEncryptedSyncRegistryOverride"
      | "openExternalUrl",
    accountId?: string,
    payload?: DashboardActionPayload
  ) => void;
}) {
  const { account, copy, settings, now, onAction, privacyMode } = props;
  const zh = props.lang === "zh";
  const hant = props.lang === "zh-hant";
  const exportLabel = zh ? "导出 auth" : hant ? "匯出 auth" : "Export auth";
  const infoLabel = zh ? "账号信息" : hant ? "帳號資訊" : "Account info";
  const dateDetail = resolveAccountDateDetail(account, props.accountSort, props.lang);
  const moreLabel = zh ? "更多操作" : hant ? "更多操作" : "More account actions";
  const queuePriorityLabel = account.queuePriority
    ? zh
      ? "取消队列优先"
      : hant
        ? "取消佇列優先"
        : "Remove queue priority"
    : zh
      ? "置顶自动队列"
      : hant
        ? "置頂自動佇列"
        : "Prioritize in auto queue";
  const tokenRefreshLabel = account.tokenRefreshEnabled
    ? zh
      ? "关闭令牌自动刷新"
      : hant
        ? "關閉權杖自動重新整理"
        : "Disable token refresh"
    : zh
      ? "启用令牌自动刷新"
      : hant
        ? "啟用權杖自動重新整理"
        : "Enable token refresh";
  const manualTokenRefreshLabel = zh ? "立即刷新令牌" : hant ? "立即重新整理權杖" : "Refresh token now";
  const queuedLabel = zh ? "排队中" : hant ? "排隊中" : "Queued";
  const unloadLabel = zh ? "卸载" : hant ? "卸載" : "Unload";
  const resetLabel = copy.resetCreditsBtn ?? (zh ? "重置配额" : hant ? "重置配額" : "Reset quota");
  const runningOnOtherDevice = Boolean(
    account.runningDeviceName && !account.runningOnThisDevice && account.runningDeviceOnline !== false
  );
  const claimedByOtherDevice = Boolean(account.runningDeviceName && !account.runningOnThisDevice);
  const runningDeviceDisplay = getSensitiveDisplayValue(account.runningDeviceName, privacyMode, "name", "another system");
  const registryOverrideEnabled = settings.encryptedSyncRegistryOverrideEnabled;
  const claimIsLocked = shouldOpenClaimPopover(runningOnOtherDevice, registryOverrideEnabled);
  const runningDeviceLabel = claimedByOtherDevice
    ? resolveRunningDeviceLabel(runningDeviceDisplay)
    : undefined;
  const compactIdentityBadge = resolveCompactIdentityBadge(runningDeviceLabel);
  const cardPlanBadge = resolveCardPlanBadge(account.planTypeLabel);
  const enablementToggleLabel =
    runningOnOtherDevice && !registryOverrideEnabled
      ? resolveClaimedToggleLabel(runningDeviceDisplay, props.lang)
      : runningOnOtherDevice
        ? resolveOverrideToggleLabel(runningDeviceDisplay, props.lang)
        : account.enabled
          ? copy.accountDisableTip
          : copy.accountEnableTip;
  const userIdDisplay = getSensitiveDisplayValue(account.userId, privacyMode, "id", "-");
  const emailDisplay = getSensitiveDisplayValue(account.email, privacyMode, "email");
  const backEmailDisplay = getSensitiveDisplayValue(account.email, privacyMode, "email");
  const selectionLabel = props.selected ? copy.deselectAccount : copy.selectAccount;
  const showReauthorizeButton = resolvePrimaryAccountControl(account) === "reauthorize";
  const [flipped, setFlipped] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [claimPopoverOpen, setClaimPopoverOpen] = useState(false);
  const issues = useAccountIssueTooltip({
    email: emailDisplay, history: props.issueHistory,
    available: Boolean(props.issueHistoryAvailable), status: account.healthLabel
  }, flipped || actionsOpen || claimPopoverOpen);
  const actionsMenuRef = useRef<HTMLDivElement>(null);
  const actionsAnchor = useRef<HTMLElement>();
  const editTags = (): void => {
    setActionsOpen(false);
    actionsMenuRef.current?.querySelector<HTMLButtonElement>('.saved-overflow-trigger')?.focus();
    props.onEditTags?.();
  };
  const actionsMenuContentRef = useRef<HTMLDivElement>(null);
  const claimPopoverRef = useRef<HTMLDivElement>(null);
  const claimPopoverContentRef = useRef<HTMLDivElement>(null);
  useAnchoredPopover(claimPopoverOpen, claimPopoverRef, claimPopoverContentRef);
  useAnchoredPopover(actionsOpen, actionsAnchor, actionsMenuContentRef);
  useEffect(() => {
    // A rescue-enabled foreign claim is warning-only and should never leave
    // the locked-claim dialog open after the override state changes.
    if (!claimIsLocked) {
      setClaimPopoverOpen(false);
    }
  }, [claimIsLocked]);
  useEffect(() => {
    if (!actionsOpen) return;
    const closeOutside = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (!actionsAnchor.current?.contains(target) && !actionsMenuRef.current?.contains(target) && !actionsMenuContentRef.current?.contains(target)) {
        setActionsOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") { setActionsOpen(false); (actionsAnchor.current ?? actionsMenuRef.current?.querySelector<HTMLButtonElement>('.saved-overflow-trigger'))?.focus(); }
    };
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [actionsOpen]);
  useEffect(() => {
    if (!claimPopoverOpen) return;
    const closeOutside = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (!claimPopoverRef.current?.contains(target) && !claimPopoverContentRef.current?.contains(target))
        setClaimPopoverOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setClaimPopoverOpen(false);
    };
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [claimPopoverOpen]);
  const showResyncButton = account.healthKind !== "reauthorize";
  const isLocked = Boolean(account.autoSwitchLockedUntil && account.autoSwitchLockedUntil > now);
  const lockBadge = isLocked ? <button type="button" class="pill warning saved-lock-badge" aria-label="Auto Switch locked. Show unlock option" aria-expanded={actionsOpen} disabled={props.lockPending || props.connected === false} title={`Auto Switch locked until ${new Date(account.autoSwitchLockedUntil!).toLocaleTimeString()}. Show unlock option.`} onClick={event => { event.stopPropagation(); actionsAnchor.current = event.currentTarget; setActionsOpen(open => !open); }}>🔒 Locked</button> : null;
  const unlockAction = isLocked ? <button type="button" disabled={props.lockPending || props.connected === false} onClick={() => { setActionsOpen(false); onAction('setAutoSwitchLock', account.id, { lockMinutes: 0 }); }}><span aria-hidden="true">◇</span><span>Unlock Auto Switch</span></button> : null;
  const hasResetCredit = account.resetCreditsAvailable != null && account.resetCreditsAvailable > 0;
  const subscriptionRemaining = formatSubscriptionRemaining(account.subscriptionExpiresAt, now, props.lang);
  const resyncButtonLabel =
    (account.healthKind === "disabled" || account.healthKind === "quota") && !account.dismissedHealth
      ? copy.resyncProfileBtn
      : copy.syncProfileBtn;
  const hasErrorHealth = isAccountAttention(account);
  // The card background reflects only an exhausted primary quota window.
  // The 5-hour window and auto-switch thresholds keep their own indicators.
  const primaryQuotaExhausted = isDashboardMainQuotaExhausted(account);
  const accessAction = resolveAccountAccessAction(account);
  const accessActionLabel =
    accessAction === "switch" ? copy.switchBtn : accessAction === "reloadPrompt" ? copy.reloadBtn : unloadLabel;
  const accessActionIcon = accessAction === "switch" ? renderSwitchIcon() : renderReloadIcon();
  const accessActionPending =
    accessAction === "switch"
      ? props.switchPending
      : accessAction === "reloadPrompt"
        ? props.reloadPromptPending
        : props.unloadAuthPending;
  const accessActionDisabled =
    props.connected === false || (accessAction === "switch" ? !canRunAccountOnThisPc(account, accessActionPending, registryOverrideEnabled) : accessActionPending);
  const runAccessAction = (): void => {
    onAction(accessAction, accessAction === "unloadAuth" ? undefined : account.id);
  };
  const cardStateClass = [
    account.isActive ? "active" : "",
    !account.enabled ? "account-disabled" : "",
    props.busy ? "is-busy" : "",
    props.selected ? "selected" : "",
    hasErrorHealth ? "health-error" : "",
    primaryQuotaExhausted ? "out-of-quota" : "",
    isDashboardAccountOutOfQuota(account) ? "quota-exhausted" : "",
    runningOnOtherDevice ? "remote-device" : ""
  ]
    .filter(Boolean)
    .join(" ");
  const visibleMetrics = [...account.metrics.filter((metric) => metric.visible)].sort((left, right) => {
    const normalize = (metricKey: string): string =>
      metricKey === "five_hour" ? "hourly" : metricKey === "seven_day" ? "weekly" : metricKey;
    const priority = (metricKey: string): number => {
      const normalized = normalize(metricKey);
      return normalized.includes(props.metricPriority)
        ? 0
        : normalized.includes("weekly")
          ? 1
          : normalized.includes("hourly")
            ? 2
            : 3;
    };
    return priority(left.key) - priority(right.key);
  });
  const cardMetrics = visibleMetrics.filter((metric) => metric.key === "hourly" || metric.key === "weekly");
  // A newly switched-in account keeps its previous quota summary until the
  // first refresh for the new session. Do not style that stale snapshot as a
  // live low-quota warning.
  const quotaFreshForSession =
    !account.isActive ||
    account.sessionStartedAt == null ||
    (account.lastQuotaAt != null && account.lastQuotaAt >= account.sessionStartedAt);
  const lowQuota =
    quotaFreshForSession &&
    visibleMetrics.some(
      (metric) => typeof metric.percentage === "number" && metric.percentage <= settings.quotaYellowThreshold
    );
  const stopFlip = (event: Event): void => {
    event.stopPropagation();
  };
  const handleFlipKey = (event: KeyboardEvent, nextFlipped: boolean): void => {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    event.preventDefault();
    setFlipped(nextFlipped);
  };
  const handleEnablementToggle = (): void => {
    if (claimIsLocked) {
      setClaimPopoverOpen((open) => !open);
      return;
    }
    // Send the intended value instead of asking the host to infer it from a
    // potentially newer synchronized snapshot. This is especially important
    // under Rescue, where a foreign claim remains visible while local
    // enablement is allowed to diverge from the shared registry.
    onAction("toggleAccountEnabled", account.id, { enabled: !account.enabled });
  };
  const claimPopover =
    claimIsLocked && claimPopoverOpen
      ? createPortal(
          <div
            ref={claimPopoverContentRef}
            class="claim-popover claim-popover-portal"
            role="dialog"
            aria-label={resolveClaimPopoverText("title", runningDeviceDisplay, props.lang)}
            onClick={stopFlip}

          >
            <div class="claim-popover-head">
              <div class="claim-popover-title">
                {resolveClaimPopoverText("title", runningDeviceDisplay, props.lang)}
              </div>
              <button
                class="claim-popover-close"
                type="button"
                aria-label={resolveClaimPopoverText("close", "", props.lang)}
                onClick={() => setClaimPopoverOpen(false)}
              >
                ×
              </button>
            </div>
            <div class="claim-popover-body">
              {resolveClaimPopoverText("body", runningDeviceDisplay, props.lang)}
            </div>
            <div class="claim-popover-actions">
              <button
                class="claim-popover-action is-primary"
                type="button"
                onClick={() => {
                  setClaimPopoverOpen(false);
                  onAction("setEncryptedSyncRegistryOverride", undefined, { enabled: !registryOverrideEnabled });
                }}
              >
                {resolveClaimPopoverText("rescue", "", props.lang)}
              </button>
              <button
                class="claim-popover-action is-secondary"
                type="button"
                onClick={() => {
                  setClaimPopoverOpen(false);
                  onAction("syncNow");
                }}
              >
                {resolveClaimPopoverText("sync", "", props.lang)}
              </button>
            </div>
          </div>,
          document.body
        )
      : null;
  const renderPrimaryAccountControl = () =>
    showReauthorizeButton ? (
      <ActionButton
        class="saved-control saved-reauthorize-control"
        icon={renderReauthorizeIcon()}
        iconOnly
        label={copy.reauthorizeBtn}
        pending={props.reauthorizePending}
        disabled={props.reauthorizePending}
        onClick={() => onAction("reauthorize", account.id)}
      />
    ) : (
      <div class="saved-enabled-control-wrap" ref={claimPopoverRef}>
        <button
          class={`saved-control saved-enabled-toggle ${account.enabled ? "is-checked" : ""} ${runningOnOtherDevice ? "is-remote-claimed" : ""} ${account.enablementSyncPending ? "is-sync-pending" : ""} ${runningOnOtherDevice && registryOverrideEnabled ? "is-claim-bypassed" : ""}`}
          type="button"
          title={enablementToggleLabel}
          aria-label={enablementToggleLabel}
          aria-pressed={account.enabled}
          aria-haspopup={claimIsLocked ? "dialog" : undefined}
          aria-expanded={claimIsLocked ? claimPopoverOpen : undefined}
          disabled={props.enabledPending}
          onClick={handleEnablementToggle}
        >
          {props.enabledPending ? (
            <span class="saved-toggle-spinner" aria-hidden="true"></span>
          ) : (
            <span class="saved-enabled-toggle-indicator" aria-hidden="true">
              <span></span>
            </span>
          )}
        </button>
        {claimPopover}
      </div>
    );

  if (account.authMode === 'apiKey') return <ApiAccountCard {...props} />;

  if (account.provider === 'claude' || account.provider === 'antigravity') {
    const providerLabel = account.provider === 'claude' ? 'Claude' : 'Antigravity';
    const managedBy = account.provider === 'claude' ? 'Claude Code' : 'Antigravity CLI';
    const subscriptionDetail =
      account.subscriptionText && account.subscriptionText.trim().toLowerCase() !== providerLabel.toLowerCase()
        ? account.subscriptionText
        : undefined;
    const selectionToggle = (
      <button
        class={`saved-select-toggle ${props.selected ? "selected" : ""}`}
        type="button"
        aria-pressed={props.selected}
        aria-label={selectionLabel}
        title={selectionLabel}
        onClick={(event) => {
          stopFlip(event);
          props.onToggleSelected();
        }}
      >
        <span class="saved-select-toggle-mark" aria-hidden="true"></span>
      </button>
    );
    const providerMeta = (
      <>
        <span class="pill plan saved-plan-badge" title={providerLabel}>{providerLabel}</span>
        {subscriptionDetail ? <span class="saved-credits-line" title={account.subscriptionTitle}>{subscriptionDetail}</span> : null}
        {account.healthKind !== 'healthy' ? <span class="saved-credits-line" title={account.healthMessage ?? account.healthLabel}>{account.healthLabel}</span> : null}
        <AccountTagChips tags={account.tags} onEdit={props.onEditTags} />
      </>
    );
    const sortedMetrics = visibleMetrics.slice(0, 2);
    const metrics = sortedMetrics.length
      ? sortedMetrics.map((metric) => <MetricRow key={metric.key} metric={metric} lang={props.lang} settings={settings} copy={copy} now={now} />)
      : props.compactRow
        ? <span role="status">Quota not reported by {providerLabel}</span>
        : <div class="quota-empty-placeholder">Quota not reported by {providerLabel}</div>;
    const offline = props.connected === false;
    const signedOut = account.healthKind === 'reauthorize';
    const inUse = account.isActive;
    const starLabel = account.queuePriority ? `Unstar ${providerLabel} account` : `Star ${providerLabel} account`;
    const enableLabel = account.enabled ? `Disable ${providerLabel} account` : `Enable ${providerLabel} account`;
    const switchLabel = inUse ? `Active ${providerLabel} account` : `Switch ${providerLabel} to this account`;
    const switchDisabled = offline || props.switchPending || inUse || signedOut || !account.enabled;
    const nativePrimaryControls = (
      <>
        <button
          class={`saved-control saved-queue-priority-toggle ${account.queuePriority ? "is-prioritized" : ""}`}
          type="button"
          title={starLabel}
          aria-label={starLabel}
          aria-pressed={account.queuePriority}
          aria-busy={props.queuePriorityPending}
          disabled={offline || props.queuePriorityPending}
          onClick={() => onAction('setAccountQueuePriority', account.id, { queuePriority: !account.queuePriority })}
        >
          <span aria-hidden="true">{account.queuePriority ? "★" : "☆"}</span>
        </button>
        {signedOut ? (
          <ActionButton
            class="saved-control saved-reauthorize-control"
            icon={renderReauthorizeIcon()}
            iconOnly
            label={`Sign in to this ${providerLabel} account again`}
            pending={false}
            disabled={offline}
            onClick={() => onAction('reauthorize', account.id)}
          />
        ) : (
          <div class="saved-enabled-control-wrap">
            <button
              class={`saved-control saved-enabled-toggle ${account.enabled ? "is-checked" : ""}`}
              type="button"
              title={enableLabel}
              aria-label={enableLabel}
              aria-pressed={account.enabled}
              aria-busy={props.enabledPending}
              disabled={offline || props.enabledPending}
              onClick={() => onAction('toggleAccountEnabled', account.id, { enabled: !account.enabled })}
            >
              {props.enabledPending ? <span class="saved-toggle-spinner" aria-hidden="true"></span> : <span class="saved-enabled-toggle-indicator" aria-hidden="true"><span></span></span>}
            </button>
          </div>
        )}
      </>
    );
    const nativeSecondaryControls = (
      <>
        <ActionButton
          icon={renderSwitchIcon()}
          iconOnly
          label={switchLabel}
          pending={props.switchPending}
          disabled={switchDisabled}
          onClick={() => onAction('switch', account.id)}
        />
        <ActionButton
          icon={renderRefreshIcon()}
          iconOnly
          label={`Refresh ${providerLabel} quota`}
          pending={props.refreshPending}
          disabled={offline || props.refreshPending || signedOut}
          onClick={() => onAction('refresh', account.id)}
        />
        <div class="saved-overflow-wrap" ref={actionsMenuRef}>
          <button
            class={`saved-overflow-trigger ${actionsOpen ? "active" : ""}`}
            type="button"
            aria-label={moreLabel}
            aria-haspopup="menu"
            aria-expanded={actionsOpen}
            onClick={(event) => {
              actionsAnchor.current = event.currentTarget;
              setActionsOpen((open) => !open);
            }}
          >
            •••
          </button>
          {actionsOpen
            ? createPortal(
                <div
                  ref={actionsMenuContentRef}
                  class={`saved-overflow-menu ${props.compactRow ? "saved-table-overflow-menu" : ""} saved-overflow-menu-portal`}
                  role="menu"
                  onClick={stopFlip}
                >
                  <div class="saved-api-details">
                    {providerLabel} · {account.healthLabel}<br />
                    {emailDisplay}<br />
                    Used by {managedBy}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={switchDisabled}
                    onClick={() => {
                      setActionsOpen(false);
                      onAction('switch', account.id);
                    }}
                  >
                    {renderSwitchIcon()} <span>{switchLabel}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={offline || props.refreshPending || signedOut}
                    onClick={() => {
                      setActionsOpen(false);
                      onAction('refresh', account.id);
                    }}
                  >
                    {renderRefreshIcon()} <span>Refresh quota</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={offline}
                    onClick={() => {
                      setActionsOpen(false);
                      onAction('reauthorize', account.id);
                    }}
                  >
                    {renderReauthorizeIcon()} <span>Sign in again</span>
                  </button>
                  <button type="button" role="menuitem" disabled={offline || !props.onEditTags} onClick={editTags}><EditTagsIcon /><span>Tags</span></button>
                  <button
                    class="danger"
                    type="button"
                    role="menuitem"
                    disabled={offline || props.removePending}
                    onClick={() => {
                      setActionsOpen(false);
                      onAction('remove', account.id);
                    }}
                  >
                    {renderRemoveIcon()} <span>{copy.removeBtn}</span>
                  </button>
                </div>,
                document.body
              )
            : null}
        </div>
      </>
    );
    const cardClass = `saved-card-provider-${account.provider}`;
    return props.compactRow ? (
      <article class={`saved-table-row ${cardStateClass} ${cardClass} ${actionsOpen ? "has-open-menu" : ""}`} aria-label={emailDisplay}>
        <div class="saved-table-identity">
          {selectionToggle}
          <div class="saved-table-name-block">
            <div class="saved-table-name-line">
              <strong title={emailDisplay}>{emailDisplay}</strong>
            </div>
            <div class="saved-table-meta">{providerMeta}</div>
          </div>
        </div>
        <div class="saved-table-metrics">{metrics}</div>
        <div class="saved-table-actions" onClick={stopFlip}>{nativePrimaryControls}{nativeSecondaryControls}</div>
      </article>
    ) : (
      <article class={`saved-card-container ${cardStateClass} ${cardClass} ${actionsOpen ? "has-open-menu" : ""}`} aria-label={emailDisplay}>
        <section class={`saved-card saved-card-front ${cardStateClass}`} aria-label={emailDisplay}>
          <div class="saved-head">
            <div class="saved-title">
              <div class="saved-identity-line">
                <h3>
                  {selectionToggle}
                  <span class="saved-title-text" title={emailDisplay}>{emailDisplay}</span>
                </h3>
              </div>
            </div>
            <div class="saved-top-actions" onClick={stopFlip}>{nativePrimaryControls}</div>
          </div>
          <div class="saved-progress">{metrics}</div>
          <div class="saved-card-footer">
            <div class="saved-credit-summary">{providerMeta}</div>
            <div class="saved-actions" onClick={stopFlip}>{nativeSecondaryControls}</div>
          </div>
        </section>
      </article>
    );
  }
  if (props.compactRow) {
    return (
      <>
        {issues.tooltip}
        <article
          class={`saved-table-row ${cardStateClass} ${lowQuota ? "low-quota" : ""} ${actionsOpen ? "has-open-menu" : ""}`}
          aria-label={emailDisplay}
          {...issues.trigger}
        >
          <div class="saved-table-identity">
            <button
              class={`saved-select-toggle ${props.selected ? "selected" : ""}`}
              type="button"
              aria-pressed={props.selected}
              aria-label={selectionLabel}
              title={selectionLabel}
              onClick={props.onToggleSelected}
            >
              <span class="saved-select-toggle-mark" aria-hidden="true"></span>
            </button>
            <div class="saved-table-name-block">
              <div class="saved-table-name-line">
                <strong title={emailDisplay}>{emailDisplay}</strong>
              </div>
              <div class="saved-table-meta">
                {dateDetail ? <span class="saved-sort-detail" title={dateDetail}>{dateDetail}</span> : <>
                  {compactIdentityBadge ? (
                    <span class="pill saved-running-device" title={compactIdentityBadge.label}>
                      {compactIdentityBadge.label}
                    </span>
                  ) : null}
                  {account.switchQueued ? (
                    <button
                      class="pill warning saved-queued-badge"
                      type="button"
                      title={copy.reloadBtn}
                      aria-label={`${queuedLabel}: ${copy.reloadBtn}`}
                      disabled={props.reloadPromptPending}
                      onClick={(event) => {
                        stopFlip(event);
                        onAction("reloadPrompt", account.id);
                      }}
                    >
                      {props.reloadPromptPending ? <span class="saved-toggle-spinner" aria-hidden="true"></span> : null}
                      {queuedLabel}
                    </button>
                  ) : null}
                  {renderHealthPill(account)}
                  {subscriptionRemaining ? (
                    <span
                      class={`saved-subscription-remaining ${subscriptionRemaining.expiring ? "is-expiring" : ""}`}
                      title={account.subscriptionTitle}
                    >
                      {subscriptionRemaining.label}
                    </span>
                  ) : null}
                  <AccountTagChips tags={account.tags} onEdit={props.onEditTags} />
                  {cardPlanBadge ? (
                    <span class="pill plan saved-plan-badge" title={account.planTypeLabel}>
                      {cardPlanBadge}
                    </span>
                  ) : null}
                  {lockBadge}
                  {account.creditsText ? <span class="saved-table-credit">{account.creditsText}</span> : null}
                  {hasResetCredit ? (
                    <button
                      class={`saved-table-credit saved-reset-badge ${props.consumeResetCreditPending ? "is-pending" : ""}`}
                      type="button"
                      title={formatResetCreditsTitle(
                        account.resetCreditsAvailable,
                        account.resetCreditsNextExpiresAt,
                        props.lang
                      )}
                      aria-label={`${resetLabel}: ${account.resetCreditsAvailable}`}
                      disabled={props.consumeResetCreditPending}
                      onClick={() => onAction("consumeResetCredit", account.id)}
                    >
                      {props.consumeResetCreditPending ? (
                        <span class="saved-toggle-spinner" aria-hidden="true"></span>
                      ) : null}
                      <ResetCreditIcon />
                      <span class="saved-reset-count">{account.resetCreditsAvailable}</span>
                    </button>
                  ) : null}
                </>}
              </div>
            </div>
          </div>

          <div class="saved-table-metrics">
            {visibleMetrics.slice(0, 2).map((metric) => (
              <MetricRow key={metric.key} metric={metric} lang={props.lang} settings={settings} copy={copy} now={now} />
            ))}
          </div>

          <div class="saved-table-actions" onClick={stopFlip}>
            <button
              class={`saved-control saved-queue-priority-toggle ${account.queuePriority ? "is-prioritized" : ""}`}
              type="button"
              title={queuePriorityLabel}
              aria-label={queuePriorityLabel}
              aria-pressed={account.queuePriority}
              aria-busy={props.queuePriorityPending}
              disabled={props.queuePriorityPending}
              onClick={() => onAction("setAccountQueuePriority", account.id, { queuePriority: !account.queuePriority })}
            >
              <span aria-hidden="true">{account.queuePriority ? "★" : "☆"}</span>
            </button>
            {renderPrimaryAccountControl()}
            <ActionButton
              icon={accessActionIcon}
              iconOnly
              label={accessActionLabel}
              pending={accessActionPending}
              disabled={accessActionDisabled}
              onClick={runAccessAction}
            />
            <ActionButton
              icon={renderRefreshIcon()}
              iconOnly
              label={copy.refreshBtn}
              pending={props.refreshPending}
              disabled={props.refreshPending}
              onClick={() => onAction("refresh", account.id)}
            />
            <div class="saved-overflow-wrap" ref={actionsMenuRef}>
              <button
                class={`saved-overflow-trigger ${actionsOpen ? "active" : ""}`}
                type="button"
                aria-label={moreLabel}
                aria-expanded={actionsOpen}
                onClick={event => { actionsAnchor.current = event.currentTarget; setActionsOpen((open) => !open); }}
              >
                •••
              </button>
              {actionsOpen
                ? createPortal(
                    <div
                      ref={actionsMenuContentRef}
                      class="saved-overflow-menu saved-table-overflow-menu saved-overflow-menu-portal"
                      onClick={stopFlip}

                    >
                      <button
                        type="button"
                        disabled={props.exportPending}
                        onClick={() => {
                          setActionsOpen(false);
                          props.onExportAuth();
                        }}
                      >
                        <DownloadIcon /> <span>{exportLabel}</span>
                      </button>
                      {unlockAction}
                      <button type="button" disabled={!props.onEditTags} onClick={editTags}><EditTagsIcon /><span>Tags</span></button>
                      {showResyncButton ? (
                        <button
                          type="button"
                          disabled={props.resyncProfilePending}
                          onClick={() => {
                            setActionsOpen(false);
                            onAction("resyncProfile", account.id);
                          }}
                        >
                          {renderResyncProfileIcon()} <span>{resyncButtonLabel}</span>
                        </button>
                      ) : null}
                      {account.canRefreshToken ? (
                        <button
                          type="button"
                          disabled={props.manualTokenRefreshPending}
                          onClick={() => {
                            setActionsOpen(false);
                            onAction("refreshToken", account.id);
                          }}
                        >
                          {props.manualTokenRefreshPending ? (
                            <span class="saved-toggle-spinner" aria-hidden="true"></span>
                          ) : (
                            renderRefreshIcon()
                          )}
                          <span>{manualTokenRefreshLabel}</span>
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={props.tokenRefreshPending}
                        onClick={() => {
                          setActionsOpen(false);
                          onAction("setAccountTokenRefreshEnabled", account.id, {
                            tokenRefreshEnabled: !account.tokenRefreshEnabled
                          });
                        }}
                      >
                        {props.tokenRefreshPending ? (
                          <span class="saved-toggle-spinner" aria-hidden="true"></span>
                        ) : (
                          <span
                            class={`saved-menu-check ${account.tokenRefreshEnabled ? "is-checked" : ""}`}
                            aria-hidden="true"
                          >
                            {account.tokenRefreshEnabled ? "✓" : "○"}
                          </span>
                        )}
                        <span>{tokenRefreshLabel}</span>
                      </button>
                      <button type="button" role="menuitemcheckbox" aria-checked={account.autoResetAllowed === true} title="Allow automatic resets for this account. Global Auto Reset never resets accounts without this permission. Requires Auto Switch." onClick={() => { setActionsOpen(false); onAction('setAccountAutoResetAllowed', account.id, { autoResetAllowed: !account.autoResetAllowed }); }}><span class={`saved-menu-check ${account.autoResetAllowed ? 'is-checked' : ''}`} aria-hidden="true">{account.autoResetAllowed ? '✓' : '○'}</span><span>Allow auto reset</span></button>
                      <button
                        type="button"
                        disabled={props.detailsPending}
                        onClick={() => {
                          setActionsOpen(false);
                          onAction("details", account.id);
                        }}
                      >
                        {props.detailsPending ? (
                          <span class="saved-toggle-spinner" aria-hidden="true"></span>
                        ) : (
                          renderDetailsIcon()
                        )}{" "}
                        <span>{infoLabel}</span>
                      </button>
                      <button
                        class="danger"
                        type="button"
                        disabled={props.removePending}
                        onClick={() => {
                          setActionsOpen(false);
                          onAction("remove", account.id);
                        }}
                      >
                        {renderRemoveIcon()} <span>{copy.removeBtn}</span>
                      </button>
                    </div>,
                    document.body
                  )
                : null}
            </div>
          </div>
        </article>
      </>
    );
  }

  return (
    <>
      {issues.tooltip}
      <article
        class={`saved-card-container ${cardStateClass} ${lowQuota ? "low-quota" : ""} ${actionsOpen ? "has-open-menu" : ""}`}
        aria-label={emailDisplay}
        {...issues.trigger}
      >
        <div class={`saved-card-inner ${flipped ? "flipped" : ""}`}>
          <section
            class={`saved-card saved-card-front ${cardStateClass}`}
            aria-label={account.isActive ? `${emailDisplay}: ${copy.current}` : emailDisplay}
            aria-hidden={flipped}
            inert={flipped}
          >
            <div class="saved-head">
              <div class="saved-title">
                <div class="saved-identity-line">
                  <h3>
                    <button
                      class={`saved-select-toggle ${props.selected ? "selected" : ""}`}
                      type="button"
                      aria-pressed={props.selected}
                      aria-label={selectionLabel}
                      title={selectionLabel}
                      onClick={(event) => {
                        stopFlip(event);
                        props.onToggleSelected();
                      }}
                    >
                      <span class="saved-select-toggle-mark" aria-hidden="true"></span>
                    </button>
                    <span class="saved-title-text" title={emailDisplay}>{emailDisplay}</span>
                    {account.switchQueued ? (
                      <button
                        class="pill warning saved-queued-badge"
                        type="button"
                        title={copy.reloadBtn}
                        aria-label={`${queuedLabel}: ${copy.reloadBtn}`}
                        disabled={props.reloadPromptPending}
                        onClick={(event) => {
                          stopFlip(event);
                          onAction("reloadPrompt", account.id);
                        }}
                      >
                        {props.reloadPromptPending ? (
                          <span class="saved-toggle-spinner" aria-hidden="true"></span>
                        ) : null}
                        {queuedLabel}
                      </button>
                    ) : null}
                    {renderHealthPill(account)}
                  </h3>
                </div>
              </div>
              <div class="saved-top-actions" onClick={stopFlip}>
                <button
                  class={`saved-control saved-queue-priority-toggle ${account.queuePriority ? "is-prioritized" : ""}`}
                  type="button"
                  title={queuePriorityLabel}
                  aria-label={queuePriorityLabel}
                  aria-pressed={account.queuePriority}
              aria-busy={props.queuePriorityPending}
                  disabled={props.queuePriorityPending}
                  onClick={() =>
                    onAction("setAccountQueuePriority", account.id, { queuePriority: !account.queuePriority })
                  }
                >
                  <span aria-hidden="true">{account.queuePriority ? "★" : "☆"}</span>
                </button>
                {renderPrimaryAccountControl()}
              </div>
            </div>

            <div class="saved-progress">
              {cardMetrics.length > 0 ? (
                cardMetrics.map((metric) => (
                  <MetricRow
                    key={metric.key}
                    metric={metric}
                    lang={props.lang}
                    settings={settings}
                    copy={copy}
                    now={now}
                  />
                ))
              ) : (
                <div class="quota-empty-placeholder">{copy.resetUnknown}</div>
              )}
            </div>
            <div class="saved-card-footer">
              <div class="saved-credit-summary">
                {dateDetail ? <span class="saved-credits-line saved-sort-detail" title={dateDetail}>{dateDetail}</span> : <>
                  {cardPlanBadge ? (
                    <span class="pill plan saved-plan-badge" title={account.planTypeLabel}>
                      {cardPlanBadge}
                    </span>
                  ) : null}
                  {runningDeviceLabel ? (
                    <span class="saved-credits-line saved-running-device" title={runningDeviceLabel}>
                      {runningDeviceLabel}
                    </span>
                  ) : null}
                  {lockBadge}
                  {subscriptionRemaining ? (
                    <span
                      class={`saved-credits-line saved-subscription-remaining ${subscriptionRemaining.expiring ? "is-expiring" : ""}`}
                      title={account.subscriptionTitle}
                    >
                      {subscriptionRemaining.label}
                    </span>
                  ) : null}
                  <AccountTagChips tags={account.tags} onEdit={props.onEditTags} />
                  {account.creditsText ? <span class="saved-credits-line">{account.creditsText}</span> : null}
                  {hasResetCredit ? (
                    <button
                      class={`saved-credits-line saved-reset-credits-line saved-reset-badge ${props.consumeResetCreditPending ? "is-pending" : ""}`}
                      type="button"
                      title={formatResetCreditsTitle(
                        account.resetCreditsAvailable,
                        account.resetCreditsNextExpiresAt,
                        props.lang
                      )}
                      aria-label={`${resetLabel}: ${account.resetCreditsAvailable}`}
                      disabled={props.consumeResetCreditPending}
                      onClick={() => onAction("consumeResetCredit", account.id)}
                    >
                      {props.consumeResetCreditPending ? (
                        <span class="saved-toggle-spinner" aria-hidden="true"></span>
                      ) : null}
                      <ResetCreditIcon />
                      <span class="saved-reset-count">{account.resetCreditsAvailable}</span>
                    </button>
                  ) : null}
                </>}
              </div>
              <div class="saved-actions" onClick={stopFlip}>
                <ActionButton
                  icon={accessActionIcon}
                  iconOnly
                  label={accessActionLabel}
                  pending={accessActionPending}
                  disabled={accessActionDisabled}
                  onClick={runAccessAction}
                />
                <ActionButton
                  icon={renderRefreshIcon()}
                  iconOnly
                  label={copy.refreshBtn}
                  pending={props.refreshPending}
                  disabled={props.refreshPending}
                  onClick={() => onAction("refresh", account.id)}
                />
                <div class="saved-overflow-wrap" ref={actionsMenuRef}>
                  <button
                    class={`saved-overflow-trigger ${actionsOpen ? "active" : ""}`}
                    type="button"
                    aria-label={moreLabel}
                    aria-expanded={actionsOpen}
                    onClick={event => { actionsAnchor.current = event.currentTarget; setActionsOpen((open) => !open); }}
                  >
                    •••
                  </button>
                  {actionsOpen
                    ? createPortal(
                        <div
                          ref={actionsMenuContentRef}
                          class="saved-overflow-menu saved-overflow-menu-portal"
                          onClick={stopFlip}

                        >
                          <button
                            type="button"
                            disabled={props.exportPending}
                            onClick={() => {
                              setActionsOpen(false);
                              props.onExportAuth();
                            }}
                          >
                            <DownloadIcon /> <span>{exportLabel}</span>
                          </button>
                          {unlockAction}
                      <button type="button" disabled={!props.onEditTags} onClick={editTags}><EditTagsIcon /><span>Tags</span></button>
                          {showResyncButton ? (
                            <button
                              type="button"
                              disabled={props.resyncProfilePending}
                              onClick={() => {
                                setActionsOpen(false);
                                onAction("resyncProfile", account.id);
                              }}
                            >
                              {renderResyncProfileIcon()} <span>{resyncButtonLabel}</span>
                            </button>
                          ) : null}
                          {account.canRefreshToken ? (
                            <button
                              type="button"
                              disabled={props.manualTokenRefreshPending}
                              onClick={() => {
                                setActionsOpen(false);
                                onAction("refreshToken", account.id);
                              }}
                            >
                              {props.manualTokenRefreshPending ? (
                                <span class="saved-toggle-spinner" aria-hidden="true"></span>
                              ) : (
                                renderRefreshIcon()
                              )}
                              <span>{manualTokenRefreshLabel}</span>
                            </button>
                          ) : null}
                          <button
                            type="button"
                            disabled={props.tokenRefreshPending}
                            onClick={() => {
                              setActionsOpen(false);
                              onAction("setAccountTokenRefreshEnabled", account.id, {
                                tokenRefreshEnabled: !account.tokenRefreshEnabled
                              });
                            }}
                          >
                            {props.tokenRefreshPending ? (
                              <span class="saved-toggle-spinner" aria-hidden="true"></span>
                            ) : (
                              <span
                                class={`saved-menu-check ${account.tokenRefreshEnabled ? "is-checked" : ""}`}
                                aria-hidden="true"
                              >
                                {account.tokenRefreshEnabled ? "✓" : "○"}
                              </span>
                            )}
                            <span>{tokenRefreshLabel}</span>
                          </button>
                          <button type="button" role="menuitemcheckbox" aria-checked={account.autoResetAllowed === true} title="Allow automatic resets for this account. Global Auto Reset never resets accounts without this permission. Requires Auto Switch." onClick={() => { setActionsOpen(false); onAction('setAccountAutoResetAllowed', account.id, { autoResetAllowed: !account.autoResetAllowed }); }}><span class={`saved-menu-check ${account.autoResetAllowed ? 'is-checked' : ''}`} aria-hidden="true">{account.autoResetAllowed ? '✓' : '○'}</span><span>Allow auto reset</span></button>
                          <button
                            type="button"
                            disabled={props.detailsPending}
                            onClick={() => {
                              setActionsOpen(false);
                              onAction("details", account.id);
                            }}
                          >
                            {props.detailsPending ? (
                              <span class="saved-toggle-spinner" aria-hidden="true"></span>
                            ) : (
                              renderDetailsIcon()
                            )}{" "}
                            <span>{infoLabel}</span>
                          </button>
                          <button
                            class="danger"
                            type="button"
                            disabled={props.removePending}
                            onClick={() => {
                              setActionsOpen(false);
                              onAction("remove", account.id);
                            }}
                          >
                            {renderRemoveIcon()} <span>{copy.removeBtn}</span>
                          </button>
                        </div>,
                        document.body
                      )
                    : null}
                </div>
              </div>
            </div>
          </section>

          <div
            class={`saved-card saved-card-back ${cardStateClass}`}
            role="button"
            tabIndex={flipped ? 0 : -1}
            aria-hidden={!flipped}
            inert={!flipped}
            aria-label={copy.detailsBtn}
            onClick={() => setFlipped(false)}
            onKeyDown={(event) => handleFlipKey(event, false)}
          >
            <div class="saved-back-body">
              <div class="saved-back-header">
                <div class="saved-back-icon" aria-hidden="true"></div>
                <span class="saved-back-email">{backEmailDisplay}</span>
              </div>
              <div class="saved-detail-list">
                <CardDetailRow label={resolveBackLabel("workspace", props.lang)} value={account.workspaceLabel} />
                <CardDetailRow
                  label={resolveBackLabel("subscription", props.lang)}
                  value={account.subscriptionText}
                  title={account.subscriptionTitle}
                  color={account.subscriptionColor}
                />
                <CardDetailRow label={resolveBackLabel("addMethod", props.lang)} value={account.addMethodLabel} />
                <CardDetailRow label={resolveBackLabel("createdAt", props.lang)} value={account.addedAtLabel} />
                <CardDetailRow
                  label={resolveBackLabel("status", props.lang)}
                  value={resolveBackStatus(account, props.lang)}
                  color={account.statusColor}
                />
                <CardDetailRow label={copy.userId} value={userIdDisplay} />
              </div>
              <div class="saved-back-hint">{resolveBackHint(props.lang)}</div>
            </div>
          </div>
        </div>
      </article>
    </>
  );
}

export function resolveClaimPopoverText(
  key: "title" | "body" | "close" | "rescue" | "sync",
  deviceName: string,
  lang: DashboardState["lang"]
): string {
  const values = {
    en: {
      title: `Enabled on ${deviceName}`,
      body: `Sync after disabling this account on ${deviceName}, or use rescue to unlock it only on this device.`,
      close: "Close",
      rescue: "Rescue override",
      sync: "Sync & check"
    },
    zh: {
      title: `已在 ${deviceName} 启用`,
      body: `请在 ${deviceName} 停用账号后同步，或使用救援覆盖仅在本机解锁。`,
      close: "关闭",
      rescue: "救援覆盖",
      sync: "同步并检查"
    },
    "zh-hant": {
      title: `已在 ${deviceName} 啟用`,
      body: `請在 ${deviceName} 停用帳號後同步，或使用救援覆寫僅在本機解鎖。`,
      close: "關閉",
      rescue: "救援覆寫",
      sync: "同步並檢查"
    }
  } as const;
  const locale = lang === "zh" || lang === "zh-hant" ? lang : "en";
  return values[locale][key];
}

function resolveBackLabel(
  key: "workspace" | "subscription" | "addMethod" | "createdAt" | "status",
  lang: DashboardState["lang"]
): string {
  const zh = lang === "zh" || lang === "zh-hant";
  const labels = {
    workspace: zh ? "工作空间" : "Workspace",
    subscription: zh ? "订阅到期" : "Subscription",
    addMethod: zh ? "添加方式" : "Added by",
    createdAt: zh ? "创建时间" : "Created at",
    status: zh ? "状态" : "Status"
  };
  return labels[key];
}

function resolveBackStatus(account: DashboardAccountViewModel, lang: DashboardState["lang"]): string {
  if (account.isActive) {
    return lang === "zh" ? "当前激活" : lang === "zh-hant" ? "目前啟用" : "Current active";
  }
  return account.healthLabel;
}

function resolveBackHint(lang: DashboardState["lang"]): string {
  switch (lang) {
    case "zh":
      return "点击卡片任意区域返回配额监控";
    case "zh-hant":
      return "點擊卡片任意區域返回配額監控";
    default:
      return "Click anywhere to return to quota monitor";
  }
}

function formatSubscriptionRemaining(
  expiresAt: number | undefined,
  now: number,
  lang: DashboardState["lang"]
): { label: string; expiring: boolean } | undefined {
  if (expiresAt == null || !Number.isFinite(expiresAt)) {
    return undefined;
  }
  const remainingMs = expiresAt - now;
  if (remainingMs <= 0) {
    // This entitlement timestamp can be stale while the account remains usable.
    // Show it as neutral information and never as an account error.
    return {
      label: lang === "zh" || lang === "zh-hant" ? "剩 0天" : "0d left",
      expiring: false
    };
  }
  const days = Math.max(1, Math.ceil(remainingMs / 86_400_000));
  return {
    label: lang === "zh" || lang === "zh-hant" ? `剩 ${days}天` : `${days}d left`,
    expiring: days <= 7
  };
}

function CardDetailRow(props: { label: string; value: string; title?: string; color?: string }) {
  return (
    <div class="saved-detail-row">
      <span class="saved-detail-label">{props.label}:</span>
      <span
        class="saved-detail-value"
        title={props.title ?? props.value}
        style={props.color ? { color: props.color } : undefined}
      >
        {props.value}
      </span>
    </div>
  );
}

function formatResetCreditsExpiry(epochSeconds: number, lang: DashboardState["lang"]): string {
  const d = new Date(epochSeconds * 1000);
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const h = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  const s = String(d.getSeconds()).padStart(2, "0");
  const label = lang === "zh" ? "最近到期" : lang === "zh-hant" ? "最近到期" : "Expires";
  return `${label}: ${y}/${mo}/${day} ${h}:${mi}:${s}`;
}

function resolveCompactResetLabel(lang: DashboardState["lang"]): string {
  return lang === "zh" ? "重置" : lang === "zh-hant" ? "重設" : "Reset";
}

function resolveRunningDeviceLabel(deviceName: string): string {
  return deviceName;
}

function resolveClaimedToggleLabel(deviceName: string, lang: DashboardState["lang"]): string {
  if (lang === "zh") return `已由 ${deviceName} 启用；请先在该电脑上停用`;
  if (lang === "zh-hant") return `已由 ${deviceName} 啟用；請先在該電腦上停用`;
  return `Enabled on ${deviceName}; sync the registry after it is disabled there`;
}

function resolveOverrideToggleLabel(deviceName: string, lang: DashboardState["lang"]): string {
  if (lang === "zh") return `紧急绕过已启用；${deviceName} 的占用仅作警告`;
  if (lang === "zh-hant") return `緊急略過已啟用；${deviceName} 的佔用僅作警告`;
  return `Rescue override active; the claim by ${deviceName} is warning-only`;
}

function formatResetCreditsTitle(
  available: number | undefined,
  expiresAt: number | undefined,
  lang: DashboardState["lang"]
): string {
  const count = available ?? "—";
  const expiry = expiresAt != null && expiresAt > 0 ? ` · ${formatResetCreditsExpiry(expiresAt, lang)}` : "";
  return `${resolveCompactResetLabel(lang)}: ${count}${expiry}`;
}
