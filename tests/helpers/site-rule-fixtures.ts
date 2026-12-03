// Builders for site-rule snapshots (site_rule_input): a page is fetched, 2xx, fully observed and unique
// unless a test overrides it.
import type {
  SiteCheck, SiteCoverageInput, SiteLinkTarget, SitePage, SiteRuleInput,
} from '../../supabase/functions/_shared/crawl/site-rules/types.ts';

export const url = (path: string) => `https://example.com${path}`;

let counter = 0;
const uniqueHash = () => (counter += 1).toString(16).padStart(64, '0');

export function sitePage(path: string, overrides: Partial<SitePage> = {}): SitePage {
  const id = `page${path === '/' ? '-home' : path.replace(/\W+/g, '-')}`;
  counter += 1;
  return {
    id, url: url(path), normalized_url: url(path), fetch_status: 'fetched', http_status: 200, source: path === '/' ? 'seed' : 'link',
    depth: path === '/' ? 0 : 1, in_sitemap: false, inlinks: 1, title: `Title of ${path}`, meta_description: `Description of ${path}`,
    canonical_url: url(path), canonical_kind: 'self', indexability: 'indexable', hreflang: [], hreflang_invalid: 0,
    // No SimHash unless a test sets one: arbitrary values could fall within distance 3 by chance.
    content_hash: uniqueHash(), simhash: null, word_count: 300, extractor_version: 'html-v3',
    word_count_source: 'html', truncated_fields: [], signal_status: { rendered_head: 'collected', content: 'collected', links: 'collected' },
    unavailable: null,
    ...overrides,
  };
}

export const check = (path: string, outcome: string, overrides: Partial<SiteCheck> = {}): SiteCheck => ({
  url: url(path), outcome, error_code: null, http_status: outcome === 'confirmed_broken' ? 404 : 200, final_url: url(path),
  broken_via_redirect: outcome === 'confirmed_broken' ? false : null, ...overrides,
});

export const target = (checked: SiteCheck, sources: string[]): SiteLinkTarget => ({
  url: checked.url, kind: 'check', check: checked, source_page_ids: sources, source_pages_total: sources.length,
});

export const robotsTarget = (path: string, sources: string[]): SiteLinkTarget => ({
  url: url(path), kind: 'robots', check: null, source_page_ids: sources, source_pages_total: sources.length,
});

export const pageTarget = (page: SitePage, sources: string[]): SiteLinkTarget => ({
  url: page.url, kind: 'page', check: null, page_id: page.id, source_page_ids: sources, source_pages_total: sources.length,
});

export const completeCoverage = (fetched: number): SiteCoverageInput =>
  ({ fetched, failed: 0, pending: 0, leased: 0, skipped: {}, partial: false, sitemap_truncated: false, frontier_limit_reached: false });

export function siteInput(pages: SitePage[], extra: Partial<SiteRuleInput> = {}): SiteRuleInput {
  const checks = extra.checks ?? extra.link_targets?.flatMap((t) => (t.check ? [t.check] : [])) ?? [];
  return { seed_url: url('/'), pages, link_targets: [], coverage: completeCoverage(pages.length), ...extra, checks };
}
