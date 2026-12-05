import type { CapacityInterval, CapacitySeries, DashboardCapacityAccountHistory } from './types';
import { getIntlLocale, type DashboardLanguage } from '../../localization/languages';

export const CAPACITY_INTERVAL_MS: Record<CapacityInterval, number> = {
  minute: 60_000, hour: 3_600_000, day: 86_400_000
};

export function selectCapacitySeries(history: DashboardCapacityAccountHistory | undefined, preference: CapacityInterval | 'auto'): { interval: CapacityInterval; series?: CapacitySeries } {
  if (history?.recent && preference !== 'day') {
    for (const interval of ['minute', 'hour'] as const) {
      const series = history.recent[interval];
      if (preference === interval || (preference === 'auto' && series.buckets.reduce((total, bucket) => total + bucket.count, 0) === history.count)) {
        return { interval, series };
      }
    }
  }
  const timeline = history?.timeline;
  return { interval: 'day', series: timeline && {
    from: timeline.fromDay,
    to: timeline.toDay,
    buckets: timeline.days.map(({ day, count, overloaded }) => ({ slot: day, count, overloaded }))
  } };
}

export function buildCapacityTimeline(history: DashboardCapacityAccountHistory | undefined, lang: DashboardLanguage) {
  const timeline = history?.timeline;
  if (!timeline?.days.length) return undefined;
  const slots = timeline.toDay - timeline.fromDay + 1;
  if (slots < 1 || slots > 91) return undefined;

  const format = new Intl.DateTimeFormat(getIntlLocale(lang), { timeZone: 'UTC', month: 'short', day: 'numeric' });
  const dayMs = 86_400_000;
  const maximum = Math.max(1, ...timeline.days.map(day => day.count));
  return {
    from: format.format(timeline.fromDay * dayMs),
    to: format.format(timeline.toDay * dayMs),
    maximum,
    bars: timeline.days.map(({ day, count }) => ({
      day,
      date: format.format(day * dayMs),
      x: (day - timeline.fromDay + 0.2) / slots * 100,
      width: 60 / slots,
      height: count / maximum * 40,
      count
    }))
  };
}
