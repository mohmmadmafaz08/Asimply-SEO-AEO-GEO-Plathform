// How each website presents itself. "stated" values are quoted from the page they were read on; "inferred" values are
// fixed-rule readings of those quotes and say which rule produced them. Nothing here judges quality or success.
import { normalizeText } from '../../seo/insights/text.ts';
import type { AnalysisInputs, Quote, Site, Topic } from './types.ts';
import { quote } from './topics.ts';
import { topicLabel } from './words.ts';

export type Positioning = {
  id: string;
  /** The homepage's own words. */
  statements: Quote[];
  value_propositions: Quote[];
  services: Quote[];
  audiences: Quote[];
  industries: Quote[];
  locations: { name: string; target: boolean; source: Quote }[];
  trust: (Quote & { kind: string })[];
  questions: number;
  structured_data: { type: string; pages: number }[];
  page_kinds: { kind: string; pages: number }[];
  inferred: { label: string; value: string; rule: string }[];
};

const AUDIENCE = /\b(?:for|helping|help|empowering)\s+([a-z][a-z0-9&,' -]{3,60}?)(?=$|[.|:;!?(–—]|\s(?:to|with|that|who|in|by|through|grow|build|launch|reach|we|our)\b)/i;
/** Words after "for" that name no audience ("for free", "for more"). */
const NOT_AUDIENCE = /^(you|your|the|a|an|free|more|all|every|this|that|it|us|better|any|life|sale|hire|success|less|example|instance|details|good)\b/i;

function audiences(site: Site): Quote[] {
  const found = new Map<string, Quote>();
  for (const page of site.pages.filter((item) => item.kind === 'homepage' || item.kind === 'service' || item.kind === 'industry')) {
    const texts: [string | null, string][] = [[page.h1, 'Main heading'], [page.title, 'Page title'], [page.description, 'Meta description'], [page.lead, 'Introduction']];
    for (const [text, where] of texts) {
      const match = text ? AUDIENCE.exec(text)?.[1]?.trim() : null;
      if (!text || !match || NOT_AUDIENCE.test(match) || match.split(' ').length > 8) continue;
      const key = normalizeText(match);
      if (key && !found.has(key) && found.size < 6) found.set(key, quote(site, page, text, where));
    }
  }
  return [...found.values()];
}

function locations(site: Site, targets: string[]): Positioning['locations'] {
  const found = new Map<string, Positioning['locations'][number]>();
  for (const page of site.pages) {
    for (const name of page.places) {
      const key = normalizeText(name);
      if (key && !found.has(key) && found.size < 12) found.set(key, { name, target: false, source: quote(site, page, name, 'Structured data') });
    }
  }
  for (const target of targets) {
    const key = normalizeText(target);
    if (key.length < 2) continue;
    for (const page of site.pages) {
      const texts: [string | null, string][] = [[page.title, 'Page title'], [page.h1, 'Main heading'], [page.description, 'Meta description'],
        [page.lead, 'Introduction'], ...page.headings.map((text): [string, string] => [text, 'Heading'])];
      const hit = texts.find(([text]) => text && ` ${normalizeText(text)} `.includes(` ${key} `));
      if (hit) {
        found.set(key, { name: target, target: true, source: quote(site, page, hit[0] ?? '', hit[1]) });
        break;
      }
    }
    const declared = found.get(key);
    if (declared) declared.target = true;
  }
  return [...found.values()];
}

const count = (values: string[]) => [...values.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map<string, number>())]
  .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));

function inferred(site: Site, topics: Topic[], places: Positioning['locations']): Positioning['inferred'] {
  const out: Positioning['inferred'] = [];
  const focus = topics.filter((topic) => topic.kind === 'offering').map((topic) => {
    const cell = site.own ? topic.own : topic.competitors.find((item) => item.id === site.id);
    return cell?.state === 'dedicated' ? topic.label : null;
  }).filter((label): label is string => label !== null);
  if (focus.length > 0) out.push({ label: 'Overlaps with your offer in', value: focus.join(', '), rule: 'It has a page that names this offering in its title, main heading or address.' });
  const named = places.filter((place) => place.target).map((place) => place.name);
  if (named.length > 0) out.push({ label: 'Addresses your target locations', value: named.join(', '), rule: 'A title, heading, description or structured-data address names the location.' });
  return out;
}

export function buildPositioning(site: Site, topics: Topic[], inputs: AnalysisInputs): Positioning {
  const home = site.pages.find((page) => page.kind === 'homepage');
  // Side-by-side counts use the sample only, so an audited own site is never compared with a competitor's 11 pages.
  const sample = site.pages.filter((page) => page.source === 'sample');
  const statements: [string | null | undefined, string][] = [[home?.h1, 'Main heading'], [home?.title, 'Page title'], [home?.description, 'Meta description'], [home?.lead, 'Introduction']];
  const places = locations(site, inputs.business?.targetLocations ?? []);
  const services = new Map<string, Quote>();
  for (const page of site.pages.filter((item) => item.kind === 'service')) {
    const label = topicLabel(page.h1, page.title, site.brands);
    if (label && !services.has(normalizeText(label)) && services.size < 12) services.set(normalizeText(label), quote(site, page, label, 'Service page'));
  }
  return {
    id: site.id,
    statements: home ? statements.flatMap(([text, where]) => (text ? [quote(site, home, text, where)] : [])) : [],
    value_propositions: home ? home.headings.filter((text) => !text.endsWith('?') && text.split(' ').length >= 3).slice(0, 6).map((text) => quote(site, home, text, 'Homepage heading')) : [],
    services: [...services.values()],
    audiences: audiences(site),
    industries: site.pages.filter((page) => page.kind === 'industry').slice(0, 6).flatMap((page) => (page.h1 ?? page.title ? [quote(site, page, page.h1 ?? page.title ?? '', 'Industry page')] : [])),
    locations: places,
    trust: (site.snapshot?.pages ?? []).filter((page) => page.outcome === 'ok').flatMap((page) => page.trust.map((item) => ({ competitor_id: site.own ? null : site.id,
      domain: site.domain, text: item.text, where: 'Heading', url: page.url_display, kind: item.kind }))).filter((item, index, all) => all.findIndex((other) => other.kind === item.kind) === index),
    questions: sample.reduce((sum, page) => sum + page.questions.length, 0),
    structured_data: count(sample.flatMap((page) => [...new Set(page.types)])).slice(0, 15).map(([type, pages]) => ({ type, pages })),
    page_kinds: count(sample.map((page) => page.kind)).map(([kind, pages]) => ({ kind, pages })),
    inferred: inferred(site, topics, places),
  };
}
