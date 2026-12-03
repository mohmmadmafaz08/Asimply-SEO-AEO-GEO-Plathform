import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evaluateSiteRules } from '../supabase/functions/_shared/crawl/site-rules/engine.ts';
import type { SiteFinding } from '../supabase/functions/_shared/crawl/site-rules/types.ts';
import {
  check, completeCoverage, robotsTarget, siteInput, sitePage, target, url,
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

test('canonical targets: confirmed problems only; external, unassessed and inconclusive targets are skipped', async () => {
  const pages = [sitePage('/'),
    sitePage('/dead', { http_status: 404, unavailable: 'availability.not_found' }),
    sitePage('/to-dead', { canonical_kind: 'other', canonical_url: url('/dead') }),
    sitePage('/to-broken', { canonical_kind: 'other', canonical_url: url('/gone') }),
    sitePage('/to-flaky', { canonical_kind: 'other', canonical_url: url('/flaky') }),
    sitePage('/to-external', { canonical_kind: 'other', canonical_url: 'https://other.example/page' }),
    sitePage('/to-unknown', { canonical_kind: 'other', canonical_url: url('/never-seen') }),
    sitePage('/to-ok', { canonical_kind: 'other', canonical_url: url('/') })];
  const checks = [check('/gone', 'confirmed_broken'), check('/flaky', 'temporarily_unreachable', { http_status: 503 })];
  const { findings, coverage } = await evaluateSiteRules(siteInput(pages, { checks }));
  const canonical = byRule(findings, 'canonical.points_to_non_200');
  assert.deepEqual(canonical.map((f) => f.page_id).sort(), ['page-to-broken', 'page-to-dead']);
  assert.deepEqual(coverage['canonical.points_to_non_200'].skipped, { external_target: 1, not_assessed: 1, inconclusive: 1 });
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
