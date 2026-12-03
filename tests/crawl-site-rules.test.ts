import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateSiteRules } from '../supabase/functions/_shared/crawl/site-rules/engine.ts';
import type { SiteFinding } from '../supabase/functions/_shared/crawl/site-rules/types.ts';
import {
  check, completeCoverage, pageTarget, robotsTarget, siteInput, sitePage, target, url,
} from './helpers/site-rule-fixtures.ts';

// M4.5c site-wide rules: positive, negative, unavailable, truncated and partial-crawl cases. Only
// complete, comparable observations are compared; only confirmed evidence makes a definite finding.

const byRule = (findings: SiteFinding[], rule: string) => findings.filter((f) => f.rule_id === rule);
const ids = (finding: SiteFinding | undefined) => [...(finding?.page_ids ?? [])].sort();

test('duplicate titles: normalized whitespace and case group pages; every finding is complete', async () => {
  const pages = [sitePage('/'), sitePage('/a', { title: 'Our  Services ' }), sitePage('/b', { title: 'our services' }),
    sitePage('/c', { title: 'OUR SERVICES' }), sitePage('/d', { title: 'Contact' })];
  const { findings, coverage } = await evaluateSiteRules(siteInput(pages));
  const [finding] = byRule(findings, 'metadata.title.duplicate');
  assert.deepEqual(ids(finding), ['page-a', 'page-b', 'page-c']);
  assert.equal(finding.page_id, null, 'a group finding is site-scoped');
  for (const key of ['rule_version', 'severity', 'title', 'description', 'recommendation', 'subject'] as const) assert.ok(finding[key], key);
  assert.equal(finding.attribution, 'website');
  assert.equal(finding.evidence.pages_total, 3);
  assert.equal(coverage['metadata.title.duplicate'].findings, 1);
});

test('duplicate metadata ignores missing, empty, capped, unobserved, failed, error, noindex and canonicalized pages', async () => {
  const same = { title: 'Same', meta_description: 'Same description' };
  const pages = [
    sitePage('/'), sitePage('/ok', same),
    sitePage('/missing', { title: null, meta_description: null }), sitePage('/empty', { title: '   ', meta_description: '' }),
    sitePage('/capped', { ...same, truncated_fields: ['title', 'meta_description'] }),
    sitePage('/unread', { ...same, signal_status: { rendered_head: 'unavailable', content: 'collected' } }),
    sitePage('/failed', { ...same, fetch_status: 'failed', http_status: null }),
    sitePage('/error', { ...same, http_status: 404 }),
    sitePage('/noindex', { ...same, indexability: 'non_indexable' }),
    sitePage('/variant', { ...same, canonical_kind: 'other', canonical_url: url('/ok') }),
  ];
  const { findings, coverage } = await evaluateSiteRules(siteInput(pages));
  assert.equal(byRule(findings, 'metadata.title.duplicate').length, 0);
  assert.equal(byRule(findings, 'metadata.description.duplicate').length, 0);
  const skipped = coverage['metadata.title.duplicate'].skipped;
  for (const reason of ['missing', 'capped', 'not_observed', 'not_fetched', 'http_error', 'non_indexable', 'canonicalized']) {
    assert.ok((skipped[reason] ?? 0) >= 1, `skipped for ${reason}: ${JSON.stringify(skipped)}`);
  }
});

test('duplicate descriptions are reported separately from titles', async () => {
  const pages = [sitePage('/'), sitePage('/a', { meta_description: 'Shared text' }), sitePage('/b', { meta_description: 'Shared  text' })];
  const { findings } = await evaluateSiteRules(siteInput(pages));
  assert.deepEqual(ids(byRule(findings, 'metadata.description.duplicate')[0]), ['page-a', 'page-b']);
  assert.equal(byRule(findings, 'metadata.description.duplicate')[0].severity, 'low');
});

test('exact duplicate content needs comparable fingerprints: same extractor version, complete HTML content', async () => {
  const hash = 'ab'.repeat(32);
  const pages = [sitePage('/'),
    sitePage('/a', { content_hash: hash }), sitePage('/b', { content_hash: hash }),
    sitePage('/old', { content_hash: hash, extractor_version: 'html-v2' }),
    sitePage('/cut', { content_hash: hash, signal_status: { rendered_head: 'collected', content: 'truncated' } }),
    sitePage('/md', { content_hash: hash, word_count_source: 'provider_markdown' }),
    sitePage('/none', { content_hash: null })];
  const { findings, coverage } = await evaluateSiteRules(siteInput(pages));
  const exact = byRule(findings, 'content.duplicate');
  assert.equal(exact.length, 1);
  assert.deepEqual(ids(exact[0]), ['page-a', 'page-b'], 'mixed extractor versions are never compared');
  assert.equal(exact[0].severity, 'medium');
  assert.ok((coverage['content.duplicate'].skipped.content_incomplete ?? 0) >= 2);
});

test('near-duplicate content: SimHash distance ≤ 3 and ≥ 50 HTML words; advisory; exact pairs not repeated', async () => {
  const pages = [sitePage('/'),
    sitePage('/a', { simhash: '0' }), sitePage('/b', { simhash: '7' }), // distance 3
    sitePage('/far', { simhash: '240' }), // 0b11110000: distance 4 from /a, 7 from /b
    sitePage('/short', { simhash: '1', word_count: 49 }),
    sitePage('/x', { simhash: '-1', content_hash: 'cd'.repeat(32) }), sitePage('/y', { simhash: '-1', content_hash: 'cd'.repeat(32) })];
  const { findings } = await evaluateSiteRules(siteInput(pages));
  const near = byRule(findings, 'content.near_duplicate');
  assert.equal(near.length, 1);
  assert.deepEqual(ids(near[0]), ['page-a', 'page-b']);
  assert.equal(near[0].severity, 'low');
  assert.equal(near[0].evidence.heuristic, true);
  assert.match(near[0].description, /may/i, 'advisory wording, not a definitive claim');
  assert.deepEqual(ids(byRule(findings, 'content.duplicate')[0]), ['page-x', 'page-y'], 'the exact pair is reported once, as exact');
});

test('near-duplicate clusters are connected components: A~B and B~C group A, B, C without claiming A~C', async () => {
  // A=0b0, B=0b111 (distance 3 from A), C=0b111111 (distance 3 from B, 6 from A).
  const pages = [sitePage('/'), sitePage('/a', { simhash: '0' }), sitePage('/b', { simhash: '7' }), sitePage('/c', { simhash: '63' })];
  const { findings } = await evaluateSiteRules(siteInput(pages));
  const [near] = byRule(findings, 'content.near_duplicate');
  assert.deepEqual(ids(near), ['page-a', 'page-b', 'page-c']);
  assert.deepEqual(near.evidence.pairs, [
    { a: url('/a'), b: url('/b'), distance: 3 }, { a: url('/b'), b: url('/c'), distance: 3 },
  ], 'only direct similarity pairs are evidence');
  assert.equal(near.evidence.pairs_total, 2);
  assert.equal(near.evidence.pairs_capped, false);
  assert.match(near.description, /not every pair/i);
  assert.doesNotMatch(near.description, /pages may have very similar main content \(content fingerprints differ in at most/i);
});

test('near-duplicate pair evidence is capped and says so', async () => {
  const pages = [sitePage('/'), ...Array.from({ length: 12 }, (_, i) => sitePage(`/n${i}`, { simhash: '0' }))];
  const { findings } = await evaluateSiteRules(siteInput(pages));
  const [near] = byRule(findings, 'content.near_duplicate');
  assert.equal(near.evidence.pairs_total, 66);
  assert.equal((near.evidence.pairs as unknown[]).length, 50);
  assert.equal(near.evidence.pairs_capped, true);
});

test('canonicalized duplicate pages are not reported as duplicates', async () => {
  const hash = 'ef'.repeat(32);
  const pages = [sitePage('/'), sitePage('/a', { title: 'Same', content_hash: hash }),
    sitePage('/a-print', { title: 'Same', content_hash: hash, canonical_kind: 'other', canonical_url: url('/a') })];
  const { findings } = await evaluateSiteRules(siteInput(pages));
  assert.equal(byRule(findings, 'metadata.title.duplicate').length, 0);
  assert.equal(byRule(findings, 'content.duplicate').length, 0);
});

test('broken links: only confirmed_broken; every linking page is affected; direct vs through a redirect', async () => {
  const pages = [sitePage('/'), sitePage('/a'), sitePage('/b')];
  const sources = ['page-home', 'page-a', 'page-b'];
  const targets = [
    target(check('/gone', 'confirmed_broken'), sources),
    target(check('/old', 'confirmed_broken', { broken_via_redirect: true, final_url: url('/missing') }), ['page-a']),
    target(check('/moved', 'redirected', { final_url: url('/new?token=secret1&p=2') }), ['page-b']),
    ...['temporarily_unreachable', 'rate_limited', 'access_restricted', 'unchecked', 'inconclusive', 'budget_skipped', 'out_of_scope']
      .map((outcome) => target(check(`/${outcome}`, outcome, { http_status: null }), ['page-a'])),
  ];
  const { findings, coverage } = await evaluateSiteRules(siteInput(pages, { link_targets: targets }));
  const broken = byRule(findings, 'links.internal.broken');
  assert.equal(broken.length, 1);
  assert.deepEqual(ids(broken[0]), [...sources].sort());
  assert.equal(broken[0].severity, 'high');
  assert.deepEqual(ids(byRule(findings, 'links.internal.redirects_to_broken')[0]), ['page-a']);
  const redirected = byRule(findings, 'links.internal.redirected')[0];
  assert.equal(redirected.severity, 'low');
  assert.ok(!JSON.stringify(redirected).includes('secret1'), 'sensitive query values are redacted in evidence');
  assert.equal(findings.filter((f) => f.rule_id.startsWith('links.')).length, 3, 'inconclusive outcomes are never broken links');
  assert.equal(coverage['links.internal.broken'].skipped.not_confirmed, 7);
});

test('internal links to robots-blocked pages', async () => {
  const pages = [sitePage('/'), sitePage('/a')];
  const { findings } = await evaluateSiteRules(siteInput(pages, { link_targets: [robotsTarget('/private', ['page-home', 'page-a'])] }));
  const [finding] = byRule(findings, 'indexability.blocked_by_robots_but_linked');
  assert.deepEqual(ids(finding), ['page-a', 'page-home']);
  assert.match(finding.description, /intentional/);
});

test('canonical targets: specific failure reasons with evidence-appropriate severity; inconclusive evidence is skipped', async () => {
  const pages = [sitePage('/'),
    sitePage('/dead', { http_status: 404, unavailable: 'availability.not_found' }),
    sitePage('/locked', { http_status: 403, unavailable: 'availability.access_restricted' }),
    sitePage('/crashing', { http_status: 500, unavailable: 'availability.server_error' }),
    sitePage('/to-dead', { canonical_kind: 'other', canonical_url: url('/dead') }),
    sitePage('/to-locked', { canonical_kind: 'other', canonical_url: url('/locked') }),
    sitePage('/to-crashing', { canonical_kind: 'other', canonical_url: url('/crashing') }),
    sitePage('/to-broken', { canonical_kind: 'other', canonical_url: url('/gone') }),
    sitePage('/to-flaky', { canonical_kind: 'other', canonical_url: url('/flaky') }),
    sitePage('/to-slow', { canonical_kind: 'other', canonical_url: url('/slow') }),
    sitePage('/to-limited', { canonical_kind: 'other', canonical_url: url('/limited') }),
    sitePage('/to-external', { canonical_kind: 'other', canonical_url: 'https://other.example/page' }),
    sitePage('/to-unknown', { canonical_kind: 'other', canonical_url: url('/never-seen') }),
    sitePage('/to-ok', { canonical_kind: 'other', canonical_url: url('/') })];
  const checks = [check('/gone', 'confirmed_broken'), check('/flaky', 'temporarily_unreachable', { http_status: 503 }),
    check('/slow', 'temporarily_unreachable', { http_status: null, error_code: 'WEBSITE_TIMEOUT' }),
    check('/limited', 'rate_limited', { http_status: 429 })];
  const { findings, coverage } = await evaluateSiteRules(siteInput(pages, { checks }));
  const canonical = byRule(findings, 'canonical.points_to_non_200');
  assert.deepEqual(canonical.map((f) => `${f.page_id}:${f.evidence.target_problem}:${f.severity}`).sort(), [
    'page-to-broken:missing:high', 'page-to-crashing:server_error:low', 'page-to-dead:missing:high',
    'page-to-flaky:server_error:low', 'page-to-locked:restricted:medium',
  ]);
  const broken = canonical.find((f) => f.page_id === 'page-to-broken');
  assert.equal(broken?.evidence.observations, 2, 'a link check confirmed twice');
  assert.equal(canonical.find((f) => f.page_id === 'page-to-dead')?.evidence.observations, 1, 'a crawled page observed once');
  assert.match(canonical.find((f) => f.page_id === 'page-to-crashing')?.description ?? '', /temporary/);
  assert.notEqual(canonical.find((f) => f.page_id === 'page-to-locked')?.recommendation, broken?.recommendation, 'remediation fits the reason');
  assert.deepEqual(coverage['canonical.points_to_non_200'].skipped,
    { external_target: 1, not_assessed: 1, inconclusive_timeout_or_network: 1, inconclusive_rate_limited: 1 });
});

test('links to crawled pages with an observed HTTP problem name every referring page, as one observation', async () => {
  const dead = sitePage('/dead', { http_status: 404, unavailable: 'availability.not_found' });
  const busy = sitePage('/busy', { http_status: 503, unavailable: 'availability.server_error' });
  const unconfirmed = sitePage('/maybe', { http_status: 404 }); // only the rendering service saw 404
  const pages = [sitePage('/'), sitePage('/a'), dead, busy, unconfirmed];
  const targets = [pageTarget(dead, ['page-home', 'page-a']), pageTarget(busy, ['page-a']), pageTarget(unconfirmed, ['page-a'])];
  const { findings, coverage } = await evaluateSiteRules(siteInput(pages, { link_targets: targets }));
  const observed = byRule(findings, 'links.internal.to_unavailable_page');
  assert.deepEqual(observed.map((f) => `${f.evidence.target_problem}:${f.severity}:${ids(f).join('+')}`).sort(),
    ['missing:medium:page-a+page-home', 'server_error:low:page-a']);
  for (const finding of observed) {
    assert.equal(finding.evidence.observations, 1);
    assert.equal(finding.evidence.confirmed_twice, false);
    assert.doesNotMatch(finding.description, /two checks|confirmed/i, 'a single observation is never called confirmed');
  }
  assert.equal(byRule(findings, 'links.internal.broken').length, 0, 'not a twice-confirmed broken link');
  assert.equal(coverage['links.internal.to_unavailable_page'].skipped.unconfirmed_status, 1);
});

test('orphan evaluation needs complete outgoing-link extraction and unbounded discovery', async () => {
  const base = () => [sitePage('/', { in_sitemap: true }), sitePage('/orphan', { in_sitemap: true, inlinks: 0 })];
  const run = async (pages: ReturnType<typeof base>, coverage = {}) => {
    const result = await evaluateSiteRules(siteInput(pages, { coverage: { ...completeCoverage(pages.length), ...coverage } }));
    return result.coverage['links.orphan_in_sitemap'];
  };
  assert.equal((await run(base())).findings, 1, 'complete evidence: evaluated');
  for (const status of ['truncated', 'unavailable', 'not_checked']) {
    const pages = base();
    pages[0].signal_status = { ...pages[0].signal_status, links: status };
    const result = await run(pages);
    assert.equal(`${result.status}:${result.reason}`, 'not_evaluated:incomplete_link_extraction', `links ${status}`);
    assert.equal(result.skipped.pages_with_incomplete_links, 1);
  }
  assert.equal((await run(base(), { sitemap_truncated: true })).reason, 'sitemap_truncated');
  assert.equal((await run(base(), { frontier_limit_reached: true })).reason, 'discovery_limit_reached');
  const blocked = await run(base(), { skipped: { robots: 3 } });
  assert.equal(blocked.status, 'evaluated', 'pages blocked by robots.txt are not followed by search engines either');
  assert.equal(blocked.skipped.robots_blocked_pages_not_read, 3, 'and they are recorded');
});

test('finding totals: detected = stored + omitted, matching the finding_limit accounting', async () => {
  const pages = Array.from({ length: 300 }, (_, i) => sitePage(i === 0 ? '/' : `/p${i}`, {
    hreflang: Array.from({ length: 10 }, (__, j) => ({ hreflang: `l${j}`, href: url(`/p${(i + j + 1) % 300 || 1}`) })),
  }));
  const result = await evaluateSiteRules(siteInput(pages));
  const omittedByRule = Object.values(result.coverage).reduce((sum, entry) => sum + (entry.skipped.finding_limit ?? 0), 0);
  assert.equal(result.totals.stored, result.findings.length);
  assert.equal(result.totals.stored, 1000);
  assert.ok(result.totals.omitted > 0);
  assert.equal(result.totals.omitted, omittedByRule);
  assert.equal(result.totals.detected, result.totals.stored + result.totals.omitted);
  const reported = Object.values(result.coverage).reduce((sum, entry) => sum + entry.findings, 0);
  assert.equal(reported, result.totals.stored, 'coverage counts stored findings, never twice');
});

test('hreflang: reciprocity only between completely observed pages; invalid and unavailable alternates', async () => {
  const alt = (path: string, lang = 'de') => ({ hreflang: lang, href: url(path) });
  const pages = [sitePage('/'),
    sitePage('/en', { hreflang: [alt('/de'), alt('/fr', 'fr')] }),
    sitePage('/de', { hreflang: [alt('/en', 'en')] }), // returns the link
    sitePage('/fr', { hreflang: [] }), // no return link
    sitePage('/es', { hreflang: [alt('/it', 'it'), alt('/pt', 'pt'), { hreflang: 'x', href: 'https://other.example/x' }, alt('/gone', 'nl')] }),
    sitePage('/it', { hreflang: [alt('/de')], truncated_fields: ['hreflang'], signal_status: { rendered_head: 'truncated', content: 'collected' } }),
    sitePage('/bad', { hreflang_invalid: 2 })];
  const checks = [check('/gone', 'confirmed_broken')];
  const { findings, coverage } = await evaluateSiteRules(siteInput(pages, { checks }));
  const missing = byRule(findings, 'international.hreflang_missing_return_link');
  assert.deepEqual(missing.map((f) => `${f.page_id}->${f.evidence.alternate_url}`), [`page-en->${url('/fr')}`]);
  assert.deepEqual(byRule(findings, 'international.hreflang_invalid').map((f) => f.page_id), ['page-bad']);
  assert.deepEqual(byRule(findings, 'international.hreflang_target_unavailable').map((f) => f.page_id), ['page-es']);
  const skipped = coverage['international.hreflang_missing_return_link'].skipped;
  assert.equal(skipped.alternate_incomplete, 1, '/it was truncated: reciprocity is not judged');
  assert.equal(skipped.alternate_not_crawled, 2, '/pt and /gone were not crawled');
  assert.equal(skipped.external_alternate, 1);
});

test('potential orphans need complete crawl coverage; the seed and failed pages are never orphans', async () => {
  const pages = [sitePage('/', { in_sitemap: true, inlinks: 0 }), sitePage('/linked', { in_sitemap: true, inlinks: 2 }),
    sitePage('/orphan', { in_sitemap: true, inlinks: 0 }), sitePage('/unlisted', { inlinks: 0 }),
    sitePage('/failed', { in_sitemap: true, inlinks: 0, fetch_status: 'failed', http_status: null })];
  const complete = { ...completeCoverage(4), failed: 0 };
  const { findings } = await evaluateSiteRules(siteInput(pages.filter((p) => p.fetch_status === 'fetched'), { coverage: complete }));
  const orphans = byRule(findings, 'links.orphan_in_sitemap');
  assert.deepEqual(orphans.map((f) => f.page_id), ['page-orphan']);
  assert.equal(orphans[0].evidence.heuristic, true);
  assert.match(orphans[0].description, /no other crawled page/i);

  const partial = await evaluateSiteRules(siteInput(pages, { coverage: { ...complete, skipped: { limit: 12 }, partial: true, failed: 1 } }));
  assert.equal(byRule(partial.findings, 'links.orphan_in_sitemap').length, 0, 'a limited crawl never yields orphan findings');
  assert.equal(partial.coverage['links.orphan_in_sitemap'].status, 'not_evaluated');
  assert.equal(partial.coverage['links.orphan_in_sitemap'].reason, 'insufficient_crawl_coverage');
});

test('findings are deterministic: input order does not change subjects, order or affected pages', async () => {
  const pages = [sitePage('/'), sitePage('/a', { title: 'Dup' }), sitePage('/b', { title: 'Dup' }), sitePage('/c', { title: 'Dup' })];
  const one = await evaluateSiteRules(siteInput(pages));
  const two = await evaluateSiteRules(siteInput([...pages].reverse()));
  assert.deepEqual(two.findings, one.findings);
  assert.match(one.findings[0].subject, /^title:[0-9a-f]{64}$/);
});

test('the largest supported crawl (300 pages, 200 checked targets linked from every page) is bounded', async () => {
  const pages = Array.from({ length: 300 }, (_, i) => sitePage(i === 0 ? '/' : `/p${i}`, {
    title: `Same title ${i % 2}`, simhash: String(i % 3), hreflang: Array.from({ length: 20 }, (__, j) => ({ hreflang: `l${j}`, href: url(`/p${(i + j) % 300}`) })),
  }));
  const all = pages.map((p) => p.id);
  const targets = Array.from({ length: 200 }, (_, i) => target(check(`/t${i}`, i % 2 ? 'confirmed_broken' : 'redirected'), all));
  const started = performance.now();
  const { findings } = await evaluateSiteRules(siteInput(pages, { link_targets: targets }));
  assert.ok(performance.now() - started < 5000, `took ${Math.round(performance.now() - started)} ms`);
  assert.ok(findings.length <= 1000);
  assert.ok(findings.every((f) => f.page_ids.length <= 300));
  assert.ok(JSON.stringify(findings).length < 8_000_000, 'the save payload stays bounded');
});
