import type { DashboardCapacityAccountHistory } from './types';
import { getIntlLocale, type DashboardLanguage } from '../../localization/languages';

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
