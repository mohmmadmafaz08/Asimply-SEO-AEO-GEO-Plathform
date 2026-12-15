// What changed on a competitor's website between two analyses. Only pages read successfully both times are compared.
// A page that was not read this time is "not reassessed", never "removed"; a page is reported as new only when the
// earlier sitemap was read completely and did not list it. A change says what a website did, never what it caused.
import { normalizeUrl } from '../../crawl/url-normalize.ts';
import { maskUrl } from '../display.ts';
import type { CompetitorPage, CompetitorSnapshot } from '../snapshot.ts';

export const CHANGE_KINDS = ['title', 'description', 'heading', 'positioning', 'sections', 'structured_data', 'structure', 'new_page', 'new_service_topic',
  'sitemap_added', 'sitemap_removed', 'page_unavailable'] as const;
export type ChangeKind = typeof CHANGE_KINDS[number];
export type CompetitorChange = { fingerprint: string; kind: ChangeKind; page_url: string | null; before: string | null; after: string | null; summary: string };
export type ChangeReport = { comparable: boolean; reason: 'first_analysis' | 'reader_changed' | null; changes: CompetitorChange[]; compared: number; not_reassessed: number; newly_inspected: number };

const MAX_CHANGES = 60;
const MAX_LISTED = 10;
/** A page's text must move by both, so a rotating teaser or a date is not reported. */
const WORDS_SHARE = 0.4;
const WORDS_MIN = 150;

const key = (url: string) => {
  const result = normalizeUrl(url);
  return result.ok ? result.normalizedUrl : url;
};
const clean = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();
const clip = (text: string | null) => (text === null ? null : text.slice(0, 600));

/** FNV-1a, 64 bit: an identifier for repeated jobs, not a security boundary. */
function fingerprint(parts: (string | null)[]): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(JSON.stringify(parts))) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return hash.toString(16).padStart(16, '0');
}

const change = (kind: ChangeKind, url: string | null, before: string | null, after: string | null, summary: string): CompetitorChange =>
  ({ fingerprint: fingerprint([kind, url, before, after]), kind, page_url: url, before: clip(before), after: clip(after), summary });

const diff = (before: string[], after: string[]) => ({ added: after.filter((item) => !before.includes(item)), removed: before.filter((item) => !after.includes(item)) });
const list = (items: string[]) => (items.length === 0 ? null : `${items.slice(0, MAX_LISTED).join(' · ')}${items.length > MAX_LISTED ? ` · and ${items.length - MAX_LISTED} more` : ''}`);
const sectionTexts = (page: CompetitorPage) => page.headings.filter((item) => item.level > 1).map((item) => clean(item.text));

function pageChanges(before: CompetitorPage, after: CompetitorPage): CompetitorChange[] {
  const url = after.url_display;
  const home = after.role === 'homepage';
  const texts: [ChangeKind, string | null, string | null, string][] = [
    ['title', before.title, after.title, 'The page title changed.'],
    ['description', before.description, after.description, 'The meta description changed.'],
    [home ? 'positioning' : 'heading', before.h1, after.h1, home ? 'The main statement of the homepage changed.' : 'The main heading changed.'],
  ];
  if (home) texts.push(['positioning', before.lead, after.lead, 'The introduction of the homepage changed.']);
  const out = texts.filter(([, old, now]) => clean(old) !== clean(now)).map(([kind, old, now, summary]) => change(kind, url, old, now, summary));
  // Lists of articles change with every post, so their subheadings say nothing about the business.
  if (after.kind !== 'article') {
    const sections = diff(sectionTexts(before), sectionTexts(after));
    if (sections.added.length + sections.removed.length > 0) {
      out.push(change('sections', url, list(sections.removed), list(sections.added), `Section headings: ${sections.added.length} added, ${sections.removed.length} removed.`));
    }
  }
  const types = diff(before.structured_data_types, after.structured_data_types);
  if (types.added.length + types.removed.length > 0) out.push(change('structured_data', url, list(before.structured_data_types), list(after.structured_data_types), 'The declared structured data types changed.'));
  if (before.word_count !== null && after.word_count !== null) {
    const moved = Math.abs(after.word_count - before.word_count);
    if (moved >= WORDS_MIN && moved >= before.word_count * WORDS_SHARE) {
      out.push(change('structure', url, `About ${before.word_count} words`, `About ${after.word_count} words`, `The page became much ${after.word_count > before.word_count ? 'longer' : 'shorter'}.`));
    }
  }
  return out;
}

const fullList = (snapshot: CompetitorSnapshot) => snapshot.sitemap.listed_complete && snapshot.sitemap.files_fetched > 0 && snapshot.sitemap.files_failed === 0;

function sitemapChanges(before: CompetitorSnapshot, after: CompetitorSnapshot, reported: Set<string>): CompetitorChange[] {
  if (!fullList(before) || !fullList(after)) return [];
  const moved = diff(before.sitemap.listed.map(key), after.sitemap.listed.map(key));
  const added = moved.added.filter((url) => !reported.has(url)).map(maskUrl);
  const removed = moved.removed.map(maskUrl);
  const out: CompetitorChange[] = [];
  if (added.length > 0) out.push(change('sitemap_added', null, null, `Pages: ${list(added)}`, `${added.length} more page${added.length === 1 ? '' : 's'} listed in the sitemap.`));
  if (removed.length > 0) out.push(change('sitemap_removed', null, `Pages: ${list(removed)}`, null, `${removed.length} page${removed.length === 1 ? ' is' : 's are'} no longer listed in the sitemap. ${removed.length === 1 ? 'It' : 'They'} may still exist.`));
  return out;
}

const nothing = (reason: 'first_analysis' | 'reader_changed'): ChangeReport => ({ comparable: false, reason, changes: [], compared: 0, not_reassessed: 0, newly_inspected: 0 });

export function compareSnapshots(before: CompetitorSnapshot | null, after: CompetitorSnapshot): ChangeReport {
  if (!before) return nothing('first_analysis');
  if (before.crawler_version !== after.crawler_version || before.extractor_version !== after.extractor_version) return nothing('reader_changed');
  const earlier = new Map(before.pages.filter((page) => page.outcome === 'ok').map((page) => [key(page.url), page]));
  const known = new Set([...before.pages.map((page) => page.url), ...before.sitemap.listed].map(key));
  const changes: CompetitorChange[] = [];
  const reported = new Set<string>();
  let compared = 0;
  let newly = 0;
  for (const page of after.pages) {
    const id = key(page.url);
    const old = earlier.get(id);
    if (page.outcome !== 'ok') {
      if (!old || (page.http_status !== 404 && page.http_status !== 410)) continue;
      earlier.delete(id);
      changes.push(change('page_unavailable', page.url_display, old.title, null, `The address now answers with status ${page.http_status}.`));
    } else if (old) {
      earlier.delete(id);
      compared += 1;
      changes.push(...pageChanges(old, page));
    } else {
      newly += 1;
      if (known.has(id) || !fullList(before)) continue;
      reported.add(id);
      const service = page.kind === 'service';
      changes.push(change(service ? 'new_service_topic' : 'new_page', page.url_display, null, page.h1 ?? page.title, service ? 'A service page appeared that was not listed before.' : 'A page appeared that was not listed before.'));
    }
  }
  changes.push(...sitemapChanges(before, after, reported));
  return { comparable: true, reason: null, changes: changes.slice(0, MAX_CHANGES), compared, not_reassessed: earlier.size, newly_inspected: newly };
}
