import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { AuditPageDetail } from '../src/lib/api/auditSchemas.ts';
import { PageInspection } from '../src/features/audit/components/PageDetail.tsx';
import {
  EMPTY_PAGE_FILTERS, indexabilityReason, observationState, pageQuery, parsePageFilters, writePageFilters,
} from '../src/features/audit/pageModel.ts';
import { latestPages } from './fixtures/audit-fixtures.ts';
import { plainText } from './helpers/audit-render.ts';

// M4.7d Pages and page intelligence: filters, plain-language observations and the four observation states.

const render = (node: ReactNode) => plainText(renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>));

const SITE_PAGE: AuditPageDetail = {
  ...latestPages[0], http_status: 200, title: 'Pricing', word_count: 640, word_count_source: 'html', depth: 2, in_sitemap: true,
  indexability: 'non_indexable', indexability_reasons: ['noindex_header', 'canonical_points_elsewhere'],
  canonical_kind: 'other', canonical_url: 'https://fixture.example/plans', inlinks_internal: 4, h1_count: 1, lang: 'en',
  redirect_chain: [{ url: 'http://fixture.example/pricing', status: 301 }],
  hreflang: [{ hreflang: 'en', href: 'https://fixture.example/pricing' }, { hreflang: '***', href: 'https://fixture.example/de/***' }],
  hreflang_total: 120, hreflang_invalid: 3, structured_data_types: ['Organization', 'Product'], structured_data_types_unrecognized: 2,
  truncated_fields: ['hreflang'],
  signal_status: { rendered_head: 'truncated', source_head: 'collected', response_headers: 'collected', redirects: 'collected', headings: 'collected',
    links: 'collected', content: 'collected', structured_data: 'collected', images: 'not_checked' },
};

test('the pages query sends every filter to the server and keeps equal filters in one cache entry', () => {
  assert.deepEqual(pageQuery({ ...EMPTY_PAGE_FILTERS, query: ' blog ', statuses: ['4xx', '2xx'], indexability: ['unknown', 'indexable'], sitemap: 'out', withFindings: true }), {
    q: 'blog', status_class: ['2xx', '4xx'], indexability: ['indexable', 'unknown'], in_sitemap: false, has_findings: true,
  });
  assert.deepEqual(pageQuery(EMPTY_PAGE_FILTERS), { q: undefined, status_class: [], indexability: [], in_sitemap: undefined, has_findings: undefined });
});

test('pages filters round-trip through prefixed URL parameters that never collide with the issue filters', () => {
  const filters = { query: 'blog', statuses: ['5xx' as const], indexability: ['non_indexable' as const], sitemap: 'in' as const, withFindings: true, sort: 'http_status' as const };
  const params = new URLSearchParams('q=title&sort=title');
  writePageFilters(params, filters);
  assert.deepEqual(parsePageFilters(params), filters);
  assert.equal(params.get('q'), 'title', 'the issue search is untouched');
  const empty = new URLSearchParams();
  writePageFilters(empty, EMPTY_PAGE_FILTERS);
  assert.equal(empty.toString(), '', 'defaults are omitted');
});

test('indexability reasons and observation states are explained in plain language', () => {
  assert.equal(indexabilityReason('http_status_404'), 'The page answered with HTTP 404 (not 2xx)');
  assert.equal(indexabilityReason('noindex_header'), 'The X-Robots-Tag response header says noindex');
  assert.equal(indexabilityReason('future_reason'), 'future_reason', 'unknown codes are shown as stored');
  assert.equal(observationState({ links: 'collected' }, false, 'links'), 'measured');
  assert.equal(observationState({ links: 'truncated' }, false, 'links'), 'truncated');
  assert.equal(observationState({ links: 'unavailable' }, false, 'links'), 'unavailable');
  assert.equal(observationState({}, false, 'links'), 'not_checked');
  assert.equal(observationState({ links: 'collected' }, true, 'links'), 'unavailable', 'nothing is measured on a page that was not fetched');
  assert.equal(observationState(null, false, 'links'), 'measured', 'homepage-only pages were read in full');
});

test('page intelligence shows fetch, indexability reasons, canonical, links, content and signal states', () => {
  const plain = render(<PageInspection page={SITE_PAGE} flagged={new Set()} findings={null} siteFindings={null} inlinks={<p>inlinks list</p>} />);
  assert.match(plain, /Redirects 301 http:\/\/fixture\.example\/pricing/);
  assert.match(plain, /Click depth 2 In the sitemap Yes/);
  assert.match(plain, /Indexability Not indexable Reasons The X-Robots-Tag response header says noindex The canonical link names another page/);
  assert.match(plain, /Canonical link Points to another page https:\/\/fixture\.example\/plans/);
  assert.match(plain, /not search engine index status/);
  assert.match(plain, /Pages linking here 4 inlinks list/);
  assert.match(plain, /Words in main content 640 Source Counted in the main content of the rendered HTML/);
  assert.match(plain, /Title Pricing 7 characters Truncated/, 'a partly read head is labelled');
  assert.match(plain, /Language \(lang\) en Truncated/);
  assert.match(plain, /Signal collection Page head \(rendered\) Truncated/);
  assert.match(plain, /Images Not checked/);
});

test('hreflang and structured data show masked, allowlisted values and count what is not shown', () => {
  const plain = render(<PageInspection page={SITE_PAGE} flagged={new Set()} findings={null} siteFindings={null} />);
  assert.match(plain, /Language versions \(hreflang\) \(120\) en https:\/\/fixture\.example\/pricing/);
  assert.match(plain, /\*\*\* https:\/\/fixture\.example\/de\/\*\*\*/);
  assert.match(plain, /Showing the first 2 of 120 stored alternates/);
  assert.match(plain, /declared more alternates than are stored \(at most 200\)/);
  assert.match(plain, /3 declarations had an invalid language code or address and were not stored/);
  assert.match(plain, /Structured data types Organization Product 2 further types are not on the recognised schema\.org list and are not shown/);
  const html = renderToStaticMarkup(<MemoryRouter><PageInspection page={SITE_PAGE} flagged={new Set()} findings={null} siteFindings={null} /></MemoryRouter>);
  assert.doesNotMatch(html, /href="https:\/\/fixture\.example\/de\/\*\*\*"/, 'a masked address is never a link');
});

test('a homepage-only page says what was not checked instead of showing empty values', () => {
  const plain = render(<PageInspection page={latestPages[0]} flagged={new Set()} findings={null} siteFindings={null} />);
  assert.match(plain, /Language versions \(hreflang\) Not checked/);
  assert.match(plain, /Structured data types Not checked/);
  assert.match(plain, /did not record collection states/);
});
