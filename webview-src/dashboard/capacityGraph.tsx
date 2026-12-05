import type { DashboardAccountViewModel, DashboardState } from '../../src/domain/dashboard/types';
import type { RefObject } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { useAnchoredPopover } from './anchoredPopover';
import { AccountQuota } from './accountQuota';
import { formatTimestamp, formatTokenCount, getSensitiveDisplayValue } from './helpers';

export function CapacityGraph({ accounts, history, privacyMode, scrollRef }: {
  accounts: readonly DashboardAccountViewModel[];
  history: DashboardState['capacityHistory'];
  privacyMode: boolean;
  scrollRef: RefObject<HTMLDivElement>;
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const tooltipId = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();
  const keepOpen = () => clearTimeout(closeTimer.current);
  const closeLater = () => { keepOpen(); closeTimer.current = setTimeout(() => setSelectedId(undefined), 200); };
  useEffect(() => {
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
      if (event instanceof PointerEvent && (panel.current?.contains(event.target as Node) || anchor.current?.contains(event.target as Node))) return;
      keepOpen(); setSelectedId(undefined);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { keepOpen(); document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);
  const available = Boolean(history && !history.unavailable);
  const saved = new Map(available ? history?.accounts.map(entry => [entry.accountId, entry]) : []);
  const rows = accounts.map(account => ({
    account,
    label: getSensitiveDisplayValue(account.displayName || account.email, privacyMode, 'name', 'Account'),
    entry: saved.get(account.id)
  }));
  const selected = rows.find(row => row.account.id === selectedId);
  useEffect(() => {
    if (selectedId && !selected) setSelectedId(undefined);
  }, [selectedId, Boolean(selected)]);
  useAnchoredPopover(Boolean(selected), anchor, panel, 'center', false, selected?.account.id);

  const largest = rows.reduce((max, row) => Math.max(max, row.entry?.count ?? 0), 1);
  const maximum = Math.ceil(largest / 2) * 2;
  const count = selected?.entry?.count ?? 0;
  return <section class="usage-graph-stage" aria-label="Capacity by account">
    {available && rows.length > 0 ? <div class="usage-graph-axis" aria-hidden="true">
      {[maximum, maximum / 2, 0].map((value, index) => <span key={index} style={{ top: `${[10, 31, 52][index]! / 56 * 100}%` }}>{formatTokenCount(value)}</span>)}
    </div> : null}
    <div class="usage-graph-scroll capacity-graph-backdrop" aria-hidden="true">
      <div class="usage-graph-scroll-content">
        <svg class="usage-graph" viewBox="0 0 100 56" preserveAspectRatio="none">
          {[10, 31, 52].map(y => <line key={y} x1="0" y1={y} x2="100" y2={y} class="usage-graph-gridline" />)}
        </svg>
      </div>
    </div>
    {available && !rows.length ? <p class="capacity-graph-empty capacity-graph-empty-plot">No capacity errors recorded.</p> : null}
    <div ref={scrollRef} class="usage-graph-scroll capacity-graph-columns" role="group" aria-label="Account capacity errors" onScroll={event => {
      const bounds = event.currentTarget.getBoundingClientRect();
      const active = anchor.current?.getBoundingClientRect();
      if (active && (active.right <= bounds.left || active.left >= bounds.right)) setSelectedId(undefined);
    }}>
      {rows.map(({ account, entry, label }) => {
        const total = entry?.count ?? 0;
        const overloaded = entry?.overloaded ?? 0;
        const detail = `${total} ${total === 1 ? 'error' : 'errors'} · ${total - overloaded} model at capacity · ${overloaded} server overloaded`;
        return <button key={account.id} type="button" class={account.id === selectedId ? 'capacity-graph-column is-active' : 'capacity-graph-column'}
          aria-describedby={account.id === selectedId ? tooltipId : undefined}
          aria-label={`${label} · ${detail}`} onPointerEnter={event => {
            if (event.pointerType === 'mouse') { keepOpen(); anchor.current = event.currentTarget; setSelectedId(account.id); }
          }}
          onFocus={event => { keepOpen(); anchor.current = event.currentTarget; setSelectedId(account.id); }}
          onPointerLeave={event => { if (event.pointerType === 'mouse') closeLater(); }} onBlur={closeLater}
          onClick={event => { keepOpen(); anchor.current = event.currentTarget; setSelectedId(account.id); }}>
          <span class="capacity-graph-plot" aria-hidden="true">
            <span class="capacity-graph-segments" style={{ height: `${total / maximum * 75}%` }}>
              <i class="capacity-graph-server" style={{ flexGrow: overloaded }} />
              <i class="capacity-graph-model" style={{ flexGrow: total - overloaded }} />
            </span>
          </span>
          <span class="capacity-graph-column-label">{label}</span>
        </button>;
      })}
    </div>
    {selected ? createPortal(<div id={tooltipId} role="tooltip" ref={panel} class="usage-graph-tooltip capacity-graph-detail" key={selected.account.id} onMouseEnter={keepOpen} onMouseLeave={closeLater} onFocus={keepOpen} onBlur={closeLater}>
      <div class="capacity-graph-account">
        <strong title={selected.label}>{selected.label}</strong>
        <AccountQuota account={selected.account} />
      </div>
      {selected.entry?.errors.length ? <section class="capacity-graph-stack" aria-label="Recent capacity errors">
        <div><strong>Error timeline</strong><small>{selected.entry.errors.length < count ? `Latest ${selected.entry.errors.length} of ${count}` : count}</small></div>
        <ol role="list">{selected.entry.errors.map((error, index) => <li key={`${error.at}:${index}`}>
          <time dateTime={new Date(error.at).toISOString()}>{formatTimestamp(error.at, 'Unknown')}</time>
          <span>{error.message}</span>
        </li>)}</ol>
      </section> : <p class="capacity-graph-empty">No recent error details available.</p>}
    </div>, document.body) : null}
  </section>;
}
