// Synthetic Search Console data for the local monitoring validation workspace (scripts/monitoring-local-seed.ts).
// Deterministic: the same scenario and end date always give the same rows. Each scenario describes a situation the
// monitoring rules must handle (docs/architecture/m7-search-monitoring.md §14). Everything here is labelled synthetic.

export type Scenario = 'decline' | 'stable' | 'improvement' | 'low_volume' | 'missing_days' | 'new_site' | 'revoked';
export type Item = { path: string; query: string; clicks: number; impressions: number; position: number };
export type Day = { date: string; index: number };
export type ItemDay = { item: Item; clicks: number; impressions: number; position: number | null };

export const DAYS = 56;
const WEEKDAY = [1.05, 1.1, 1.1, 1.05, 0.95, 0.7, 0.65];

export const STANDARD_ITEMS: Item[] = [
  { path: '/', query: 'asimply demo studio', clicks: 40, impressions: 600, position: 1.4 },
  { path: '/pricing', query: 'web design pricing plans', clicks: 45, impressions: 1400, position: 3.2 },
  { path: '/services', query: 'website maintenance service', clicks: 25, impressions: 1600, position: 8.5 },
  { path: '/blog/choosing-a-web-designer', query: 'how to choose a web designer', clicks: 15, impressions: 2000, position: 11.2 },
];
// Below the default volume minimums (site: 20 clicks, 200 impressions a week), with large day-to-day swings.
const LOW_ITEMS: Item[] = [
  { path: '/', query: 'asimply demo studio', clicks: 2, impressions: 12, position: 2.1 },
  { path: '/contact', query: 'demo studio contact', clicks: 1, impressions: 4, position: 4.5 },
];

export function itemsFor(scenario: Scenario): Item[] {
  return scenario === 'low_volume' ? LOW_ITEMS : STANDARD_ITEMS;
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The days of a scenario ending at `end` (missing and not-yet-collected days are absent, never zero). */
export function daysFor(scenario: Scenario, end: string): Day[] {
  const all = Array.from({ length: DAYS }, (_, index) => ({ date: addDays(end, index - (DAYS - 1)), index }));
  if (scenario === 'new_site') return all.filter((day) => day.index >= DAYS - 9);
  if (scenario === 'missing_days') return all.filter((day) => day.index !== DAYS - 3 && day.index !== DAYS - 10);
  return all;
}

/** A stable pseudo-random value in [-1, 1] for one item and day. */
function noise(seed: string): number {
  let hash = 2166136261;
  for (const char of seed) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return ((hash >>> 0) % 2001) / 1000 - 1;
}

/** Scenario multipliers for one item and day (index 0 = oldest of the 56 days; the last 7 are the current week). */
function shape(scenario: Scenario, item: Item, index: number): { clicks: number; impressions: number; position: number } {
  const current = index >= DAYS - 7;
  if (scenario === 'decline' && item.path === '/pricing') {
    if (current) return { clicks: 0.3, impressions: 0.9, position: 1.3 };
    if (index >= DAYS - 14) return { clicks: 0.9, impressions: 1, position: 1 };
    if (index >= DAYS - 28) return { clicks: 0.75, impressions: 0.95, position: 1.1 };
  }
  if (scenario === 'improvement' && item.path === '/services' && current) return { clicks: 2.2, impressions: 1.8, position: 0.75 };
  return { clicks: 1, impressions: 1, position: 1 };
}

export function itemDay(scenario: Scenario, item: Item, day: Day): ItemDay {
  const weekday = WEEKDAY[new Date(`${day.date}T00:00:00Z`).getUTCDay()];
  const m = shape(scenario, item, day.index);
  const jitter = (key: string, spread: number) => 1 + noise(`${scenario}:${item.path}:${day.date}:${key}`) * spread;
  const spread = scenario === 'low_volume' ? 0.9 : 0.07;
  const impressions = Math.max(0, Math.round(item.impressions * weekday * m.impressions * jitter('i', spread)));
  const clicks = Math.min(impressions, Math.max(0, Math.round(item.clicks * weekday * m.clicks * jitter('c', spread))));
  // A page with no impressions has no position (and CTR is undefined): a zero denominator, never 0%.
  return { item, clicks, impressions, position: impressions > 0 ? Number((item.position * m.position * jitter('p', 0.03)).toFixed(2)) : null };
}

/** Site totals include rows Search Console does not attribute to a query (anonymized queries): about 12% more. */
export function siteTotals(rows: ItemDay[]): { clicks: number; impressions: number; position: number | null } {
  const clicks = rows.reduce((sum, row) => sum + row.clicks, 0);
  const impressions = rows.reduce((sum, row) => sum + row.impressions, 0);
  const weighted = rows.filter((row) => row.position !== null && row.impressions > 0);
  const weight = weighted.reduce((sum, row) => sum + row.impressions, 0);
  return { clicks: Math.round(clicks * 1.12), impressions: Math.round(impressions * 1.12),
    position: weight > 0 ? Number((weighted.reduce((sum, row) => sum + row.position! * row.impressions, 0) / weight).toFixed(2)) : null };
}

export const DEVICE_SHARES: [string, number][] = [['DESKTOP', 0.6], ['MOBILE', 0.37], ['TABLET', 0.03]];
export const COUNTRY_SHARES: [string, number][] = [['usa', 0.5], ['ind', 0.3], ['gbr', 0.2]];

/** Splits a day's totals by shares, rounding so the parts add up to the total. */
export function split(total: number, shares: [string, number][]): [string, number][] {
  let left = total;
  return shares.map(([key, share], index) => {
    const value = index === shares.length - 1 ? left : Math.round(total * share);
    left -= value;
    return [key, Math.max(0, value)];
  });
}
