// Synthetic Search Console data for the local algorithm-update validation workspace (scripts/updates-local.ts).
// Deterministic: the same scenario, target update and end date always give the same rows. Each scenario describes a
// situation the impact engine must handle (docs/architecture/m8-algorithm-updates.md). The REAL official update is only
// a date anchor: the change around it is synthetic and says nothing about what that update did to any real website.
import { COUNTRY_SHARES, DEVICE_SHARES, type Item, type ItemDay, siteTotals, split, STANDARD_ITEMS } from './monitoring-seed-data.ts';

export type Scenario = 'decline' | 'improvement' | 'stable' | 'mixed' | 'missing_days' | 'short_history' | 'no_traffic';
export type Anchor = { start: string; end: string };
export type Day = { date: string; rows: ItemDay[] };

const WEEKDAY = [0.65, 1.05, 1.1, 1.1, 1.05, 0.95, 0.7];
/** About 14 months: enough for the 364-day seasonality check on the anchor update's windows. */
export const HISTORY_DAYS = 430;

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function noise(seed: string): number {
  let hash = 2166136261;
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return ((hash >>> 0) % 2001) / 1000 - 1;
}

type Shape = { clicks: number; impressions: number; position: number };
const SAME: Shape = { clicks: 1, impressions: 1, position: 1 };

/** The change after the anchor update's rollout (from the day after its end); the rollout itself moves halfway. */
function shape(scenario: Scenario, item: Item, date: string, anchor: Anchor): Shape {
  const after = date > anchor.end;
  const during = date >= anchor.start && date <= anchor.end;
  const full = (s: Shape): Shape => (after ? s : during ? { clicks: (1 + s.clicks) / 2, impressions: (1 + s.impressions) / 2,
    position: (1 + s.position) / 2 } : SAME);
  if ((scenario === 'decline' || scenario === 'missing_days') && item.path === '/pricing') return full({ clicks: 0.3, impressions: 0.5, position: 1.5 });
  if ((scenario === 'decline' || scenario === 'missing_days') && item.path === '/services') return full({ clicks: 0.6, impressions: 0.75, position: 1.2 });
  if (scenario === 'improvement' && item.path === '/services') return full({ clicks: 2.4, impressions: 1.8, position: 0.75 });
  if (scenario === 'improvement' && item.path === '/blog/choosing-a-web-designer') return full({ clicks: 1.5, impressions: 1.3, position: 0.9 });
  if (scenario === 'mixed' && item.path === '/pricing') return full({ clicks: 0.4, impressions: 0.4, position: 1.5 });
  if (scenario === 'mixed' && item.path === '/blog/choosing-a-web-designer') return full({ clicks: 2.2, impressions: 1.6, position: 0.7 });
  return SAME;
}

function itemDay(scenario: Scenario, item: Item, date: string, anchor: Anchor): ItemDay {
  const weekday = WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()];
  const m = shape(scenario, item, date, anchor);
  const jitter = (key: string, spread: number) => 1 + noise(`${scenario}:${item.path}:${date}:${key}`) * spread;
  const impressions = Math.max(0, Math.round(item.impressions * weekday * m.impressions * jitter('i', 0.07)));
  const clicks = Math.min(impressions, Math.max(0, Math.round(item.clicks * weekday * m.clicks * jitter('c', 0.07))));
  return { item, clicks, impressions, position: impressions > 0 ? Number((item.position * m.position * jitter('p', 0.03)).toFixed(2)) : null };
}

/** The collected days of a scenario ending at `end`: missing days are absent, never zero. */
export function daysFor(scenario: Scenario, anchor: Anchor, end: string): Day[] {
  const first = scenario === 'short_history' ? addDays(anchor.start, -10) : addDays(end, -(HISTORY_DAYS - 1));
  const gaps = scenario === 'missing_days' ? new Set([addDays(anchor.start, -12), addDays(anchor.end, 4), addDays(anchor.end, 9), addDays(anchor.end, 15)])
    : new Set<string>();
  const out: Day[] = [];
  for (let date = first; date <= end; date = addDays(date, 1)) {
    if (gaps.has(date)) continue;
    out.push({ date, rows: scenario === 'no_traffic' ? [] : STANDARD_ITEMS.map((item) => itemDay(scenario, item, date, anchor)) });
  }
  return out;
}

export { COUNTRY_SHARES, DEVICE_SHARES, siteTotals, split, STANDARD_ITEMS };
