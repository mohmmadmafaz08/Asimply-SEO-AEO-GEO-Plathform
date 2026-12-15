// Side-by-side technical observations. Every website is read with the same crawler, the same limits and the same checks
// on its source HTML, so a cell is "pages that pass / pages inspected" of two small samples. The rendered full-site
// Website Audit is never mixed in. No score is computed.
import { DESCRIPTION_MAX, TITLE_MAX, TITLE_MIN } from '../../analysis/rules.ts';
import { inspected } from './sites.ts';
import type { CompetitorPage, CompetitorSnapshot } from '../snapshot.ts';

export type TechnicalCell = { met: number; of: number } | { text: string } | null;
export type TechnicalRow = { key: string; label: string; note: string; cells: { id: string; cell: TechnicalCell }[] };

type Check = { key: string; label: string; note: string; test: (page: CompetitorPage) => boolean };
const between = (value: string | null, min: number, max: number) => value !== null && value.length >= min && value.length <= max;
/** Fewer words than this in the source HTML usually mean that the text is added by JavaScript. */
const MIN_WORDS = 50;

const CHECKS: Check[] = [
  { key: 'https', label: 'Served over HTTPS', note: 'The address the page was read from.', test: (page) => page.url.startsWith('https://') },
  { key: 'title', label: `Title of ${TITLE_MIN} to ${TITLE_MAX} characters`, note: 'The same limits as the Website Audit.', test: (page) => between(page.title, TITLE_MIN, TITLE_MAX) },
  { key: 'description', label: `Meta description, up to ${DESCRIPTION_MAX} characters`, note: 'The same limits as the Website Audit.', test: (page) => between(page.description, 1, DESCRIPTION_MAX) },
  { key: 'h1', label: 'Exactly one main heading (H1)', note: 'Counted in the source HTML.', test: (page) => page.h1_count === 1 },
  { key: 'canonical', label: 'Canonical names the page itself', note: 'One canonical link to the same address.', test: (page) => page.canonical === 'self' },
  { key: 'indexable', label: 'No noindex directive', note: 'Meta robots and X-Robots-Tag. Not proof that Google indexed the page.', test: (page) => !page.robots_directives.some((word) => word === 'noindex' || word === 'none') },
  { key: 'structured_data', label: 'Has structured data', note: 'JSON-LD, microdata or RDFa in the source HTML. It does not guarantee any search feature.', test: (page) => page.structured_data_types.length > 0 },
  { key: 'extractable', label: 'Text readable without JavaScript', note: `At least ${MIN_WORDS} words in the source HTML. Fewer can mean the page is built in the browser.`, test: (page) => (page.word_count ?? 0) >= MIN_WORDS },
  { key: 'linked', label: 'Linked from another inspected page', note: 'Within the sample only; the homepage is left out.', test: () => false },
];

function cell(snapshot: CompetitorSnapshot, check: Check): TechnicalCell {
  const pages = inspected(snapshot);
  if (check.key !== 'linked') return { met: pages.filter(check.test).length, of: pages.length };
  const linked = new Set(snapshot.pages.flatMap((page) => page.links_to_sample));
  const others = snapshot.pages.flatMap((page, index) => (page.outcome === 'ok' && page.role !== 'homepage' ? [index] : []));
  return others.length === 0 ? null : { met: others.filter((index) => linked.has(index)).length, of: others.length };
}

function sitemapText(snapshot: CompetitorSnapshot): string {
  if (snapshot.sitemap.files_fetched === 0) return 'Not found';
  return snapshot.sitemap.listed_complete ? `${snapshot.sitemap.candidates} page${snapshot.sitemap.candidates === 1 ? '' : 's'} listed` : `${snapshot.sitemap.candidates}+ pages listed`;
}

export type TechnicalSite = { id: string; snapshot: CompetitorSnapshot | null };

export function buildTechnical(sites: TechnicalSite[]): TechnicalRow[] {
  const usable = sites.map((site) => ({ ...site, snapshot: site.snapshot && inspected(site.snapshot).length > 0 ? site.snapshot : null }));
  if (!usable.some((site) => site.snapshot)) return [];
  const row = (key: string, label: string, note: string, value: (snapshot: CompetitorSnapshot) => TechnicalCell): TechnicalRow =>
    ({ key, label, note, cells: usable.map((site) => ({ id: site.id, cell: site.snapshot ? value(site.snapshot) : null })) });
  return [
    ...CHECKS.map((check) => row(check.key, check.label, check.note, (snapshot) => cell(snapshot, check))),
    row('robots', 'robots.txt', 'Asimply follows it, so a page it disallows is never read.', (snapshot) => ({ text: snapshot.robots.status === 'found' ? 'Found' : 'Not found' })),
    row('sitemap', 'XML sitemap', 'Candidate pages in the sitemaps that were read. A longer list is not a better website.', (snapshot) => ({ text: sitemapText(snapshot) })),
  ];
}
