import type { CapacityInterval, CapacitySeries, DashboardAccountViewModel, DashboardState } from '../../src/domain/dashboard/types';
import { CAPACITY_INTERVAL_MS } from '../../src/domain/dashboard/capacityTimeline';
import { getIntlLocale } from '../../src/localization/languages';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { useAnchoredPopover } from './anchoredPopover';
import { formatTokenCount, getSensitiveDisplayValue } from './helpers';

export function CapacityGraph({ account, timeline, interval, available, privacyMode, lang }: {
  account?: DashboardAccountViewModel;
  timeline?: CapacitySeries;
  interval: CapacityInterval;
  available: boolean;
  privacyMode: boolean;
  lang: DashboardState['lang'];
}) {
  const [selectedSlot, setSelectedSlot] = useState<number>();
  const tooltipId = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout>>();
  const keepOpen = () => clearTimeout(closeTimer.current);
  const closeLater = () => { keepOpen(); closeTimer.current = setTimeout(() => setSelectedSlot(undefined), 200); };
  useEffect(() => {
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
      if (event instanceof PointerEvent && (panel.current?.contains(event.target as Node) || anchor.current?.contains(event.target as Node))) return;
      keepOpen(); setSelectedSlot(undefined);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => { keepOpen(); document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, []);
  const slots = timeline ? timeline.to - timeline.from + 1 : 0;
  const rows = timeline && slots > 0 ? timeline.buckets : [];
  const selected = rows.find(row => row.slot === selectedSlot);
  useAnchoredPopover(Boolean(selected), anchor, panel, 'center', false, selected && String(selected.slot));
  const maximum = Math.ceil(rows.reduce((max, row) => Math.max(max, row.count), 1) / 2) * 2;
  const email = getSensitiveDisplayValue(account?.email, privacyMode, 'email', 'Account');
  const format = new Intl.DateTimeFormat(getIntlLocale(lang), {
    timeZone: 'UTC', month: interval === 'minute' ? undefined : 'short', day: interval === 'minute' ? undefined : 'numeric',
    ...(interval === 'day' ? {} : { hour: '2-digit', minute: '2-digit' })
  });
  const date = (slot: number) => format.format(slot * CAPACITY_INTERVAL_MS[interval]);
  return <section class="usage-graph-stage" data-interval={interval} aria-label="Current account issue timeline">
    {rows.length ? <div class="usage-graph-axis" aria-hidden="true">
      {[maximum, maximum / 2, 0].map((value, index) => <span key={index} style={{ top: [10, 31, 52][index]! / 56 * 100 + '%' }}>{formatTokenCount(value)}</span>)}
    </div> : null}
    <div class="usage-graph-scroll">
      <div class="usage-graph-scroll-content">
        <div class="capacity-graph-plot">
          <svg class="usage-graph" viewBox="0 0 100 56" preserveAspectRatio="none" aria-hidden="true">
            {[10, 31, 52].map(y => <line key={y} x1="0" y1={y} x2="100" y2={y} class="usage-graph-gridline" />)}
          </svg>
          {rows.map(row => {
            const overloaded = row.overloaded ?? 0;
            return <button key={row.slot} type="button" class={row.slot === selectedSlot ? 'capacity-graph-column is-active' : 'capacity-graph-column'}
              style={{ left: (row.slot - timeline!.from) / slots * 100 + '%', width: 100 / slots + '%' }}
              aria-describedby={row.slot === selectedSlot ? tooltipId : undefined}
              aria-label={date(row.slot) + ' UTC · ' + (row.count - overloaded) + ' capacity · ' + overloaded + ' overload'}
              onPointerEnter={event => { if (event.pointerType === 'mouse') { keepOpen(); anchor.current = event.currentTarget; setSelectedSlot(row.slot); } }}
              onFocus={event => { keepOpen(); anchor.current = event.currentTarget; setSelectedSlot(row.slot); }}
              onPointerLeave={event => { if (event.pointerType === 'mouse') closeLater(); }} onBlur={closeLater}
              onClick={event => { keepOpen(); anchor.current = event.currentTarget; setSelectedSlot(row.slot); }}>
              <span class="capacity-graph-segments" aria-hidden="true" style={{ height: row.count / maximum * 75 + '%' }}>
                <i class="capacity-graph-server" style={{ flexGrow: overloaded }} />
                <i class="capacity-graph-model" style={{ flexGrow: row.count - overloaded }} />
              </span>
            </button>;
          })}
        </div>
        {timeline && rows.length ? <div class="usage-graph-time-axis" aria-hidden="true">
          <span class="is-start">{date(timeline.from)}</span>
          <span class="is-end" style={{ left: '100%' }}>{date(timeline.to)}</span>
        </div> : null}
      </div>
    </div>
    {available && !rows.length ? <p class="capacity-graph-empty capacity-graph-empty-plot">{account ? 'No issues in this period.' : 'No current Codex account.'}</p> : null}
    {selected ? createPortal(<div id={tooltipId} role="tooltip" ref={panel} class="usage-graph-tooltip capacity-graph-detail" onMouseEnter={keepOpen} onMouseLeave={closeLater}>
      <strong>{email}</strong>
      <span>{date(selected.slot)} UTC</span>
      <span>{selected.count - (selected.overloaded ?? 0)} Capacity · {selected.overloaded ?? 0} Overload</span>
    </div>, document.body) : null}
  </section>;
}
