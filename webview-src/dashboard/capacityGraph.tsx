import type { DashboardAccountViewModel, DashboardState } from '../../src/domain/dashboard/types';
import { useEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { useAnchoredPopover } from './anchoredPopover';
import { AccountQuota } from './accountQuota';
import { formatTimestamp, getSensitiveDisplayValue } from './helpers';

export function CapacityGraph({ accounts, history, retentionDays, privacyMode }: {
  accounts: readonly DashboardAccountViewModel[];
  history: DashboardState['capacityHistory'];
  retentionDays: number;
  privacyMode: boolean;
}) {
  const [selectedId, setSelectedId] = useState<string>();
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
  useAnchoredPopover(Boolean(selectedId), anchor, panel, 'center', false, selectedId);

  const saved = new Map(history?.accounts.map(entry => [entry.accountId, entry]));
  const rows = accounts.filter(account => account.provider !== 'claude')
    .map(account => ({
      account,
      label: getSensitiveDisplayValue(account.displayName || account.email, privacyMode, 'name', 'Account'),
      entry: saved.get(account.id)
    }));
  const selected = rows.find(row => row.account.id === selectedId);

  const maximum = rows.reduce((max, row) => Math.max(max, row.entry?.count ?? 0), 1);
  const available = Boolean(history && !history.unavailable);
  const count = selected?.entry?.count ?? 0;
  return <section class="capacity-graph-card" aria-label="Capacity by account">
    <div class="capacity-graph-key">
      <span><i class="capacity-graph-model" />Model at capacity</span>
      <span><i class="capacity-graph-server" />Server overloaded</span>
      {available ? <small>{retentionDays} days</small> : null}
    </div>
    {!available ? <span role="status" class="capacity-graph-unavailable">History unavailable</span> : null}
    {!rows.length ? <p class="capacity-graph-empty">No saved Codex accounts.</p> : null}
    <div class="capacity-graph-columns" role="group" aria-label="Account capacity errors">
      {rows.map(({ account, entry, label }) => {
        const total = entry?.count ?? 0;
        const overloaded = entry?.overloaded ?? 0;
        const detail = available ? `${total} ${total === 1 ? 'error' : 'errors'} · ${total - overloaded} model at capacity · ${overloaded} server overloaded` : 'Capacity history unavailable';
        return <button key={account.id} type="button" class="capacity-graph-column" aria-describedby={account.id === selectedId ? 'capacity-account-tooltip' : undefined}
          aria-label={`${label} · ${detail}`} onMouseEnter={event => { keepOpen(); anchor.current = event.currentTarget; setSelectedId(account.id); }}
          onFocus={event => { keepOpen(); anchor.current = event.currentTarget; setSelectedId(account.id); }}
          onMouseLeave={closeLater} onBlur={closeLater}
          onClick={event => { keepOpen(); anchor.current = event.currentTarget; setSelectedId(account.id); }}>
          <span class="capacity-graph-plot" aria-hidden="true">
            <span>{available ? total : '—'}</span>
            <span class="capacity-graph-segments" style={{ height: `${total / maximum * 43}px` }}>
              <i class="capacity-graph-server" style={{ flexGrow: overloaded }} />
              <i class="capacity-graph-model" style={{ flexGrow: total - overloaded }} />
            </span>
          </span>
          <span class="capacity-graph-column-label">{label}</span>
        </button>;
      })}
    </div>
    {selected ? createPortal(<div id="capacity-account-tooltip" role="tooltip" ref={panel} class="usage-graph-tooltip capacity-graph-detail" key={selected.account.id} onMouseEnter={keepOpen} onMouseLeave={closeLater} onFocus={keepOpen} onBlur={closeLater}>
      <div class="capacity-graph-account">
        <strong title={selected.label}>{selected.label}</strong>
        <AccountQuota account={selected.account} />
      </div>
      {available && selected.entry?.errors.length ? <section class="capacity-graph-stack">
        <div>Error stack <small>{selected.entry.errors.length < count ? `Latest ${selected.entry.errors.length} of ${count}` : count}</small></div>
        <ul>{selected.entry.errors.map((error, index) => <li key={`${error.at}:${index}`}>
          <span>{error.message}</span>
          <time dateTime={new Date(error.at).toISOString()}>{formatTimestamp(error.at, 'Unknown')}</time>
        </li>)}</ul>
      </section> : available ? <p class="capacity-graph-empty">No saved capacity errors.</p> : <p class="capacity-graph-empty">Capacity history unavailable.</p>}
    </div>, document.body) : null}
  </section>;
}
