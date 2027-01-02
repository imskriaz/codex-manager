import type { DashboardCapacityAccountHistory } from '../../src/domain/dashboard/types';
import { createPortal } from 'preact/compat';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useAnchoredPopover } from './anchoredPopover';
import { formatTimestamp } from './helpers';

export function AccountIssueTooltipContent({ email, history, available, status, limits }: {
  email: string;
  history?: DashboardCapacityAccountHistory;
  available: boolean;
  status?: string;
  limits?: () => import('preact').VNode;
}) {
  const count = history?.count ?? 0;
  const overloaded = history?.overloaded ?? 0;
  const latest = history?.errors[0];
  return <>
    <div class="account-issue-tooltip-head">
      <strong>{email}</strong>
      {available ? <span>{count} {count === 1 ? 'issue' : 'issues'}</span> : null}
    </div>
    {status ? <span class="account-issue-tooltip-meta">{status}</span> : null}
    {limits?.()}
    {available ? count > 0 ? <div class="capacity-graph-key account-issue-tooltip-breakdown">
      <span><i class="usage-graph-color-chip capacity-graph-model" />{count - overloaded} capacity</span>
      <span><i class="usage-graph-color-chip capacity-graph-server" />{overloaded} overload</span>
    </div> : <span class="account-issue-tooltip-meta">No capacity errors recorded.</span>
      : <span class="account-issue-tooltip-meta">Issue history unavailable.</span>}
    {latest ? <div class="account-issue-tooltip-latest">
      <span>{latest.message}</span>
      <time dateTime={new Date(latest.at).toISOString()}>{formatTimestamp(latest.at, 'Unknown')}</time>
    </div> : null}
  </>;
}

export function useAccountIssueTooltip(
  details: Parameters<typeof AccountIssueTooltipContent>[0],
  disabled: boolean
) {
  const id = useId();
  const anchor = useRef<HTMLElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [open, setOpen] = useState(false);
  const visible = open && !disabled;
  const clear = () => clearTimeout(timer.current);
  const close = () => { clear(); setOpen(false); };
  const closeLater = () => { clear(); timer.current = setTimeout(close, 220); };
  useEffect(() => clear, []);
  useEffect(() => { if (disabled) close(); }, [disabled]);
  useLayoutEffect(() => {
    if (!visible) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close(); }
    };
    const outside = (event: PointerEvent) => { if (!panel.current?.contains(event.target as Node)) close(); };
    document.addEventListener('keydown', dismiss, true);
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('keydown', dismiss, true);
      document.removeEventListener('pointerdown', outside);
    };
  }, [visible]);
  useAnchoredPopover(visible, anchor, panel, 'center');
  return {
    trigger: {
      tabIndex: disabled ? undefined : 0,
      'aria-describedby': visible ? id : undefined,
      onPointerEnter: (event: PointerEvent & { currentTarget: HTMLElement }) => {
        if (event.pointerType !== 'mouse' || disabled) return;
        clear();
        anchor.current = event.currentTarget;
        timer.current = setTimeout(() => setOpen(true), 300);
      },
      onPointerLeave: (event: PointerEvent) => { if (event.pointerType === 'mouse') closeLater(); },
      onPointerDown: close,
      onClick: (event: MouseEvent & { currentTarget: HTMLElement }) => {
        if (disabled || !details.limits || !(event.target instanceof Element) ||
          !event.target.closest('.saved-progress, .saved-table-metrics')) return;
        clear();
        anchor.current = event.currentTarget;
        setOpen(true);
      },
      onFocus: (event: FocusEvent & { currentTarget: HTMLElement }) => {
        if (event.target !== event.currentTarget || disabled) return;
        clear();
        anchor.current = event.currentTarget;
        setOpen(true);
      },
      onBlur: closeLater
    },
    tooltip: visible ? createPortal(
      <div id={id} ref={panel} role="tooltip" class="usage-graph-tooltip capacity-graph-detail"
        onMouseEnter={clear} onMouseLeave={closeLater}>
        <AccountIssueTooltipContent {...details} />
      </div>, document.body
    ) : null
  };
}
