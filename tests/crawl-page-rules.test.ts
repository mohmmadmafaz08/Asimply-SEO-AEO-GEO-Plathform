import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFailedPageRecord } from '../supabase/functions/_shared/crawl/failed-page.ts';
import { buildPageRecord, type SourceObservation } from '../supabase/functions/_shared/crawl/page-builder.ts';
import type { ProviderPage } from '../supabase/functions/_shared/crawl/provider.ts';
import { evaluatePageRules, PAGE_RULE_CATALOG } from '../supabase/functions/_shared/crawl/rules/engine.ts';
import type { PageFinding, PageRuleRecord } from '../supabase/functions/_shared/crawl/rules/types.ts';
import { createCrawlScope } from '../supabase/functions/_shared/crawl/scope.ts';

// Page audit rules (M4.5a): every rule is checked against a positive, a negative, an unavailable
// and a truncated (or otherwise inconclusive) observation. Records come from the real page builder
// where possible, so the rules are tested against what is actually stored.

const URL_ = 'https://example.com/page';
const scope = createCrawlScope('https://example.com/');
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
const GOOD_TITLE = 'A clear page title here';
const GOOD_DESCRIPTION = 'A meta description that is long enough to describe the page well in results.';
const ATTRIBUTIONS: string[] = ['website', 'provider', 'crawler_policy', 'unknown'];

type HtmlOptions = { title?: string | null; description?: string | null; head?: string; body?: string; canonical?: string | null };
function html(options: HtmlOptions = {}): string {
  const title = options.title === undefined ? GOOD_TITLE : options.title;
  const description = options.description === undefined ? GOOD_DESCRIPTION : options.description;
  const canonical = options.canonical === undefined ? URL_ : options.canonical;
  return '<!doctype html><html lang="en"><head>'
    + (title === null ? '' : `<title>${title}</title>`)
    + (description === null ? '' : `<meta name="description" content="${description}">`)
    + (canonical === null ? '' : `<link rel="canonical" href="${canonical}">`)
    + (options.head ?? '')
    + `</head><body><main>${options.body ?? `<h1>Main</h1><h2>Section</h2><p>${words(300)}</p>`}</main></body></html>`;
}

const provider = (rawHtml: string | null, overrides: Partial<ProviderPage> = {}): ProviderPage => ({
  httpStatus: 200, finalUrl: URL_, contentType: 'text/html', creditsUsed: 1, markdown: words(300), rawHtml, ...overrides,
});
const collected = (body: string | null, overrides: Partial<Extract<SourceObservation, { status: 'collected' }>> = {}): SourceObservation => ({
  status: 'collected', httpStatus: 200, finalUrl: URL_, redirectChain: [], xRobotsTag: null, linkHeader: null,
  contentType: 'text/html', html: body, ...overrides,
});

type BuildOptions = { status?: number; source?: SourceObservation; inSitemap?: boolean; markdown?: string };
async function build(rawHtml: string | null, options: BuildOptions = {}): Promise<Record<string, unknown>> {
  const record = await buildPageRecord({
    url: URL_, finalUrl: URL_, scope, inSitemap: options.inSitemap ?? false,
    provider: provider(rawHtml, { httpStatus: options.status ?? 200, ...(options.markdown === undefined ? {} : { markdown: options.markdown }) }),
    source: options.source ?? collected(rawHtml),
  });
  return record.page;
}
const findings = (page: Record<string, unknown>) => page.findings as PageFinding[];
const ids = (page: Record<string, unknown>) => findings(page).map((f) => f.rule_id);
const find = (page: Record<string, unknown>, id: string) => findings(page).find((f) => f.rule_id === id);
const asRule = (page: Record<string, unknown>) => page as unknown as PageRuleRecord;
/** Re-evaluates a stored record after changing some of its fields (status edge cases). */
const evaluate = (page: Record<string, unknown>, changes: Record<string, unknown>, inSitemap = false) =>
  evaluatePageRules({ ...asRule(page), ...changes } as PageRuleRecord, { inSitemap }).map((f) => f.rule_id);
const withSignals = (page: Record<string, unknown>, signals: Record<string, string>) =>
  ({ signal_status: { ...(page.signal_status as Record<string, string>), ...signals } });

test('the catalog holds exactly the approved M4.5a page rules, each with a version, category and severity', () => {
  assert.deepEqual(PAGE_RULE_CATALOG.map((rule) => rule.id).sort(), [
    'availability.access_restricted', 'availability.fetch_failed', 'availability.http_error', 'availability.not_found',
    'availability.rate_limited', 'availability.redirect_chain', 'availability.redirect_loop', 'availability.server_error',
    'canonical.invalid', 'canonical.missing', 'canonical.multiple', 'canonical.points_elsewhere',
    'content.thin',
    'headings.h1.missing', 'headings.h1.multiple', 'headings.level_skipped',
    'indexability.noindex_in_sitemap',
    'metadata.description.long', 'metadata.description.missing', 'metadata.description.short',
    'metadata.title.long', 'metadata.title.missing', 'metadata.title.short',
    'structured_data.parse_error',
  ]);
  for (const rule of PAGE_RULE_CATALOG) {
    assert.ok(Number.isInteger(rule.version) && rule.version >= 1, rule.id);
    assert.ok(['critical', 'high', 'medium', 'low'].includes(rule.severity), rule.id);
    assert.ok(rule.id.startsWith(`${rule.category}.`), `${rule.id} is in its category`);
  }
});

test('a healthy page produces no findings', async () => {
  assert.deepEqual(ids(await build(html())), []);
});

test('every finding is complete, bounded and deterministic', async () => {
  const broken = html({ title: null, description: 'short', canonical: 'https://example.com/other',
    body: `<h1>A</h1><h1>B</h1><h4>C</h4><p>${words(20)}</p><script type="application/ld+json">{bad</script>` });
  const first = await build(broken, { inSitemap: true, source: collected(broken, { xRobotsTag: 'noindex',
    redirectChain: [{ url: 'http://example.com/a', status: 301 }, { url: 'https://example.com/a', status: 301 }, { url: 'https://example.com/b', status: 302 }] }) });
  const second = await build(broken, { inSitemap: true, source: collected(broken, { xRobotsTag: 'noindex',
    redirectChain: [{ url: 'http://example.com/a', status: 301 }, { url: 'https://example.com/a', status: 301 }, { url: 'https://example.com/b', status: 302 }] }) });
  assert.deepEqual(findings(first), findings(second), 'the same evidence always gives the same findings');
  assert.ok(findings(first).length >= 8, `found ${ids(first).join(', ')}`);
  const catalog = new Map(PAGE_RULE_CATALOG.map((rule) => [rule.id, rule]));
  for (const finding of findings(first)) {
    const rule = catalog.get(finding.rule_id);
    assert.ok(rule, `${finding.rule_id} is in the catalog`);
    assert.equal(finding.rule_version, rule.version);
    assert.equal(finding.category, rule.category);
    assert.ok(ATTRIBUTIONS.includes(finding.attribution), finding.rule_id);
    assert.equal(finding.severity, finding.attribution === 'website' ? rule.severity : 'low',
      'only website-attributed findings keep the rule severity');
    assert.ok(finding.title.length >= 1 && finding.title.length <= 200, finding.rule_id);
    assert.ok(finding.description.length >= 1 && finding.description.length <= 1000, finding.rule_id);
    assert.ok(finding.recommendation.length >= 1 && finding.recommendation.length <= 1000, finding.rule_id);
    assert.equal(typeof finding.evidence, 'object');
    assert.ok(JSON.stringify(finding.evidence).length <= 32_768, finding.rule_id);
    assert.ok(finding.subject === null || finding.subject.length <= 500, finding.rule_id);
    assert.doesNotMatch(`${finding.title} ${finding.description} ${finding.recommendation}`,
      /guarantee|will rank|ranking boost|has (not )?been indexed|Google (has|will)|featured snippet|AI citation/i, finding.rule_id);
  }
});

test('length and thin-content rules are advisory heuristics, not definitive problems', async () => {
  const page = await build(html({ title: 'x'.repeat(80), description: 'y'.repeat(200), body: `<h1>A</h1><p>${words(20)}</p>` }));
  for (const id of ['metadata.title.long', 'metadata.description.long', 'content.thin']) {
    const finding = find(page, id);
    assert.ok(finding, id);
    assert.equal(finding.evidence.heuristic, true, `${id} is marked as a heuristic`);
    assert.equal(typeof finding.evidence.threshold, 'number', `${id} states its threshold`);
    assert.match(finding.description, /guideline|heuristic|advisory/i, `${id} says it is a guideline`);
  }
});

// Availability ---------------------------------------------------------------------------

/** A page whose rendering-service status is `status` and whose own request saw `own` (null: not checked). */
const withStatus = (status: number, own: number | null, body: string | null = html()) => build(body, { status,
  source: own === null ? { status: 'not_checked', reason: 'crawl_delay' } : collected(body, { httpStatus: own }) });

test('HTTP errors are classified by status with matching severity, wording and remediation', async () => {
  const cases: Array<[number, string, string]> = [
    [404, 'availability.not_found', 'high'], [410, 'availability.not_found', 'high'],
    [401, 'availability.access_restricted', 'medium'], [403, 'availability.access_restricted', 'medium'],
    [429, 'availability.rate_limited', 'low'], [500, 'availability.server_error', 'high'],
    [503, 'availability.server_error', 'high'], [400, 'availability.http_error', 'medium'], [451, 'availability.http_error', 'medium'],
  ];
  for (const [status, rule, severity] of cases) {
    const page = await withStatus(status, status);
    assert.deepEqual(ids(page), [rule], `HTTP ${status}`);
    const finding = find(page, rule);
    assert.equal(finding?.severity, severity, `HTTP ${status} severity`);
    assert.equal(finding?.attribution, 'website', `HTTP ${status} confirmed by our own request`);
    assert.deepEqual([finding?.evidence.http_status, finding?.evidence.own_request_status, finding?.evidence.confirmed_by_own_request],
      [status, status, true]);
  }
  for (const status of [401, 403, 404, 410]) {
    const finding = findings(await withStatus(status, status))[0];
    assert.doesNotMatch(finding.recommendation, /HTTP 200|return 200/i, `HTTP ${status}: restricted or removed pages are not told to return 200`);
  }
  assert.match(findings(await withStatus(410, 410))[0].description, /removed|gone/i);
  assert.match(findings(await withStatus(403, 403))[0].description, /intentional|on purpose/i);
  assert.match(findings(await withStatus(429, 429))[0].description, /limitation/i);
});

test('HTTP errors seen only by the rendering service are not confirmed website problems', async () => {
  const blocked = findings(await withStatus(403, 200))[0];
  assert.equal(blocked.rule_id, 'availability.access_restricted');
  assert.equal(blocked.attribution, 'provider', 'our own request got 200: the response was specific to the provider');
  assert.equal(blocked.severity, 'low');
  assert.equal(blocked.evidence.confirmed_by_own_request, false);
  assert.match(blocked.description, /rendering service/);
  const unconfirmed = findings(await withStatus(404, null))[0];
  assert.equal(unconfirmed.attribution, 'unknown', 'not checked by our own request: unconfirmed');
  assert.equal(unconfirmed.severity, 'low');
  assert.equal(unconfirmed.evidence.own_request_status, null);
  const noHtml = await build(null, { status: 503, source: collected(null, { httpStatus: 503 }) });
  assert.deepEqual(ids(noHtml), ['availability.server_error'], 'availability is reported when HTML extraction is impossible');
  assert.ok(!ids(await build(html(), { status: 200 })).some((id) => id.startsWith('availability.')));
  assert.deepEqual(evaluate(await build(html()), { http_status: null }), [], 'an unknown status is not an error');
});

test('error pages are not audited for metadata, headings, canonical or content', async () => {
  const notFound = await withStatus(404, 404, html({ title: null, description: null, canonical: null, body: '<p>gone</p>' }));
  assert.deepEqual(ids(notFound), ['availability.not_found']);
});

test('failed pages carry an explicit attribution; only website failures keep website severity', () => {
  const cases: Array<[Parameters<typeof buildFailedPageRecord>[0], string, string]> = [
    [{ code: 'FIRECRAWL_SCRAPE_FAILED', source: null }, 'provider', 'low'],
    [{ code: 'FIRECRAWL_SCRAPE_FAILED', source: collected(null, { httpStatus: 200 }) }, 'provider', 'low'],
    [{ code: 'FIRECRAWL_SCRAPE_FAILED', source: collected(null, { httpStatus: 503 }) }, 'website', 'high'],
    [{ code: 'FIRECRAWL_TIMEOUT', source: { status: 'unavailable', reason: 'WEBSITE_TIMEOUT' } }, 'unknown', 'low'],
    [{ code: 'REDIRECTED_OFF_SITE', source: collected(null) }, 'crawler_policy', 'low'],
    [{ code: 'UNSAFE_DESTINATION', source: null }, 'crawler_policy', 'low'],
    [{ code: 'DNS_RESOLUTION_FAILED', source: null }, 'unknown', 'low'],
    [{ code: 'SOMETHING_NEW', source: null }, 'unknown', 'low'],
  ];
  for (const [input, attribution, severity] of cases) {
    const failed = buildFailedPageRecord(input);
    assert.equal(failed.failure_attribution, attribution, input.code);
    const finding = (failed.findings as PageFinding[]).find((f) => f.rule_id === 'availability.fetch_failed');
    assert.equal(finding?.attribution, attribution, input.code);
    assert.equal(finding?.severity, severity, input.code);
    assert.equal(finding?.evidence.attribution, attribution);
  }
  const offSite = (buildFailedPageRecord({ code: 'REDIRECTED_OFF_SITE', source: null }).findings as PageFinding[])[0];
  assert.match(offSite.description, /not necessarily a problem/i, 'crawler restrictions are not website defects');
});

test('availability.fetch_failed: a page that could not be fetched still gets a finding', () => {
  const failed = buildFailedPageRecord({ code: 'FIRECRAWL_SCRAPE_FAILED', source: null });
  const finding = (failed.findings as PageFinding[]).find((f) => f.rule_id === 'availability.fetch_failed');
  assert.ok(finding);
  assert.equal(finding.evidence.error_code, 'FIRECRAWL_SCRAPE_FAILED');
  assert.equal(finding.severity, 'low', 'a provider failure does not count as a high website issue');
  assert.match(finding.description, /during this crawl/);
  assert.deepEqual((failed.findings as PageFinding[]).map((f) => f.rule_id), ['availability.fetch_failed'],
    'nothing else is inferred from a page that was never read');
  assert.equal(failed.fetch_status, 'failed');
  assert.equal(failed.fetch_error_code, 'FIRECRAWL_SCRAPE_FAILED');
  assert.ok(Object.values(failed.signal_status as Record<string, string>).every((s) => s !== 'collected'));
});

test('availability.fetch_failed is never reported for a fetched page', async () => {
  assert.ok(!ids(await build(null, { status: 200 })).includes('availability.fetch_failed'));
});

test('availability.redirect_chain: more than two hops on the server, from our own fetch only', async () => {
  const hops = (n: number) => Array.from({ length: n }, (_, i) => ({ url: `https://example.com/r${i}`, status: 301 }));
  const long = await build(html(), { source: collected(html(), { redirectChain: hops(3) }) });
  const finding = find(long, 'availability.redirect_chain');
  assert.equal(finding?.evidence.hops, 3);
  assert.equal(finding?.evidence.observed_in, 'source');
  assert.deepEqual(finding?.evidence.chain, hops(3));
  assert.ok(!ids(await build(html(), { source: collected(html(), { redirectChain: hops(2) }) })).includes('availability.redirect_chain'));
  assert.ok(!ids(await build(html(), { source: { status: 'not_checked', reason: 'crawl_delay' } })).includes('availability.redirect_chain'),
    'an unchecked chain is not assumed to be short or long');
  const capped = await build(html(), { source: { status: 'unavailable', reason: 'TOO_MANY_REDIRECTS' } });
  assert.equal(find(capped, 'availability.redirect_chain')?.evidence.hops_at_least, 6, 'a chain over the cap is a lower bound');
  assert.ok(!ids(await build(html(), { source: { status: 'unavailable', reason: 'WEBSITE_TIMEOUT' } })).includes('availability.redirect_chain'));
});

test('availability.redirect_loop: a revisited URL on the server, also when the page could not be fetched', async () => {
  const looped = await build(html(), { source: { status: 'unavailable', reason: 'REDIRECT_LOOP' } });
  assert.equal(find(looped, 'availability.redirect_loop')?.severity, 'high');
  assert.ok(!ids(looped).includes('availability.redirect_chain'));
  const failed = buildFailedPageRecord({ code: 'FIRECRAWL_SCRAPE_FAILED', source: { status: 'unavailable', reason: 'REDIRECT_LOOP' } });
  assert.deepEqual((failed.findings as PageFinding[]).map((f) => f.rule_id), ['availability.fetch_failed', 'availability.redirect_loop']);
  assert.ok(!ids(await build(html(), { source: { status: 'unavailable', reason: 'TOO_MANY_REDIRECTS' } })).includes('availability.redirect_loop'));
  assert.ok(!ids(await build(html())).includes('availability.redirect_loop'));
});

// Metadata ---------------------------------------------------------------------------------

test('metadata.title: missing, long and short from the rendered head', async () => {
  const missing = await build(html({ title: null }));
  assert.ok(ids(missing).includes('metadata.title.missing'));
  const empty = await build(html({ title: '   ' }));
  assert.equal(find(empty, 'metadata.title.missing')?.evidence.title_elements, 1, 'an empty <title> is missing, and says so');
  const long = await build(html({ title: 'Long title '.repeat(7) }));
  assert.equal(find(long, 'metadata.title.long')?.evidence.length, 76);
  const short = await build(html({ title: 'Home' }));
  assert.equal(find(short, 'metadata.title.short')?.evidence.length, 4);
  const unicode = await build(html({ title: '😀'.repeat(30) }));
  assert.ok(!ids(unicode).some((id) => id.startsWith('metadata.title')), 'length counts characters, not UTF-16 units');
  assert.ok(!ids(await build(html())).some((id) => id.startsWith('metadata.title')));
});

test('metadata.title: unavailable or truncated heads are never read as missing or short', async () => {
  const noHtml = await build(null, { source: { status: 'not_checked', reason: 'crawl_delay' } });
  assert.ok(!ids(noHtml).some((id) => id.startsWith('metadata.')), 'no rendered head, no metadata findings');
  const tooComplex = await build(`<html><head></head><body>${'<i>w</i>'.repeat(210_000)}</body></html>`);
  assert.ok(!ids(tooComplex).some((id) => id.startsWith('metadata.')), 'a refused document is not "missing" anything');
  const capped = await build(html({ title: 'T'.repeat(1200) }));
  assert.ok(ids(capped).includes('metadata.title.long'), 'a capped title is still definitely long');
  assert.deepEqual(evaluate(capped, { title: 'Tiny' }).filter((id) => id.startsWith('metadata.title')), [],
    'a title marked as capped is never reported short');
  const otherFieldCapped = await build(html({ title: null, head: `<meta name="robots" content="${'x'.repeat(600)}">` }));
  assert.equal((otherFieldCapped.signal_status as Record<string, string>).rendered_head, 'truncated');
  assert.ok(ids(otherFieldCapped).includes('metadata.title.missing'), 'capping another head field does not hide a missing title');
});

test('metadata.description: missing, long and short; unavailable and capped values are inconclusive', async () => {
  assert.ok(ids(await build(html({ description: null }))).includes('metadata.description.missing'));
  assert.ok(ids(await build(html({ description: '  ' }))).includes('metadata.description.missing'));
  assert.equal(find(await build(html({ description: 'd'.repeat(170) })), 'metadata.description.long')?.evidence.length, 170);
  assert.equal(find(await build(html({ description: 'Too short.' })), 'metadata.description.short')?.evidence.length, 10);
  assert.ok(!ids(await build(html())).some((id) => id.startsWith('metadata.description')));
  const noHtml = await build(null);
  assert.ok(!ids(noHtml).some((id) => id.startsWith('metadata.description')));
  const capped = await build(html({ description: 'd'.repeat(2500) }));
  assert.ok(ids(capped).includes('metadata.description.long'));
  assert.deepEqual(evaluate(capped, { meta_description: 'x' }).filter((id) => id.startsWith('metadata.description')), []);
});

// Headings ---------------------------------------------------------------------------------

test('headings.h1: missing and multiple; unavailable and truncated outlines', async () => {
  const none = await build(html({ body: `<h2>Only</h2><p>${words(300)}</p>` }));
  assert.equal(find(none, 'headings.h1.missing')?.evidence.h1_count, 0);
  const two = await build(html({ body: `<h1>A</h1><h1>B</h1><p>${words(300)}</p>` }));
  assert.equal(find(two, 'headings.h1.multiple')?.evidence.h1_count, 2);
  assert.ok(!ids(await build(html())).some((id) => id.startsWith('headings.h1')));
  assert.ok(!ids(await build(null)).some((id) => id.startsWith('headings.')), 'no outline, no heading findings');
  const truncated = withSignals(none, { headings: 'truncated' });
  assert.ok(!evaluate(none, truncated).includes('headings.h1.missing'), 'a truncated outline may hide the H1');
  const truncatedTwo = withSignals(two, { headings: 'truncated' });
  assert.ok(evaluate(two, truncatedTwo).includes('headings.h1.multiple'), 'two H1s seen are two H1s, even if more were cut');
  const multiple = evaluatePageRules({ ...asRule(two), ...truncatedTwo } as PageRuleRecord, { inSitemap: false })
    .find((f) => f.rule_id === 'headings.h1.multiple');
  assert.equal(multiple?.evidence.lower_bound, true);
});

test('headings.level_skipped: first skip is reported with the heading; complete outlines only', async () => {
  const skipped = await build(html({ body: `<h1>Main</h1><h3>Detail</h3><h2>Back</h2><h5>Deep</h5><p>${words(300)}</p>` }));
  const finding = find(skipped, 'headings.level_skipped');
  assert.deepEqual([finding?.evidence.from_level, finding?.evidence.to_level, finding?.evidence.heading, finding?.evidence.skips],
    [1, 3, 'Detail', 2]);
  assert.ok(!ids(await build(html({ body: `<h1>A</h1><h2>B</h2><h3>C</h3><h2>D</h2><p>${words(300)}</p>` }))).includes('headings.level_skipped'));
  assert.ok(!ids(await build(html({ body: `<h2>Start</h2><h3>Next</h3><p>${words(300)}</p>` }))).includes('headings.level_skipped'),
    'starting below H1 is the missing-H1 finding, not a skip');
  assert.ok(!evaluate(skipped, withSignals(skipped, { headings: 'truncated' })).includes('headings.level_skipped'),
    'a cut outline can hide the bridging heading');
  assert.ok(!evaluate(skipped, withSignals(skipped, { headings: 'unavailable' })).includes('headings.level_skipped'));
});

// Canonical ---------------------------------------------------------------------------------

test('canonical.missing needs both the rendered head and the response headers', async () => {
  const none = await build(html({ canonical: null }));
  assert.ok(ids(none).includes('canonical.missing'));
  assert.equal(find(none, 'canonical.missing')?.severity, 'low');
  const headersUnknown = await build(html({ canonical: null }), { source: { status: 'not_checked', reason: 'crawl_delay' } });
  assert.ok(!ids(headersUnknown).includes('canonical.missing'), 'a Link header canonical cannot be ruled out');
  const viaHeader = await build(html({ canonical: null }), { source: collected(html({ canonical: null }), { linkHeader: `<${URL_}>; rel="canonical"` }) });
  assert.ok(!ids(viaHeader).some((id) => id.startsWith('canonical.')), 'a Link header canonical counts');
  assert.ok(!ids(await build(null)).some((id) => id.startsWith('canonical.')), 'no rendered head, no canonical verdict');
});

test('canonical.multiple, invalid and points_elsewhere', async () => {
  const multiple = await build(html({ canonical: null, head: `<link rel="canonical" href="${URL_}"><link rel="canonical" href="https://example.com/b">` }));
  assert.deepEqual(find(multiple, 'canonical.multiple')?.evidence.candidates, [URL_, 'https://example.com/b']);
  const invalid = await build(html({ canonical: 'javascript:alert(1)' }));
  assert.equal(find(invalid, 'canonical.invalid')?.evidence.invalid_count, 1);
  const elsewhere = await build(html({ canonical: 'https://example.com/other' }));
  const finding = find(elsewhere, 'canonical.points_elsewhere');
  assert.equal(finding?.evidence.canonical_url, 'https://example.com/other');
  assert.equal(finding?.severity, 'low');
  assert.match(finding?.description ?? '', /intended|intentional/i, 'a canonical elsewhere may be deliberate');
  const self = await build(html());
  assert.ok(!ids(self).some((id) => id.startsWith('canonical.')));
  const headerOnly = await build(null, { source: collected(null, { linkHeader: '<https://example.com/x>; rel="canonical"' }) });
  assert.ok(ids(headerOnly).includes('canonical.points_elsewhere'), 'a header canonical is evidence even without HTML');
  assert.ok(!ids(headerOnly).includes('canonical.missing'));
});

// Structured data, content and indexability ---------------------------------------------------

test('structured_data.parse_error: syntax errors in either observation; none when unavailable', async () => {
  const bad = '<script type="application/ld+json">{"@type": "Organization",</script>';
  const page = await build(html({ body: `<h1>A</h1><p>${words(300)}</p>${bad}` }));
  const finding = find(page, 'structured_data.parse_error');
  assert.equal(finding?.evidence.invalid_count, 2, 'rendered and source observations are both counted');
  assert.deepEqual(finding?.evidence.observed_in, ['rendered', 'source']);
  assert.equal(finding?.evidence.format, 'json-ld');
  const good = '<script type="application/ld+json">{"@type":"Organization","name":"X"}</script>';
  assert.ok(!ids(await build(html({ body: `<h1>A</h1><p>${words(300)}</p>${good}` }))).includes('structured_data.parse_error'));
  assert.ok(!ids(await build(null)).includes('structured_data.parse_error'));
});

test('content.thin: HTML-derived word counts only; markdown fallback and truncated content are not judged', async () => {
  const thin = await build(html({ body: `<h1>A</h1><p>${words(40)}</p>` }));
  assert.equal(find(thin, 'content.thin')?.evidence.word_count, 41);
  assert.ok(!ids(await build(html())).includes('content.thin'));
  const markdownOnly = await build(null, { markdown: 'only five words here now' });
  assert.ok(!ids(markdownOnly).includes('content.thin'), 'provider markdown is not HTML evidence');
  assert.equal((markdownOnly.content_stats as Record<string, unknown>).word_count_source, 'provider_markdown');
  assert.equal((markdownOnly.signal_status as Record<string, string>).content, 'unavailable',
    'markdown does not make the HTML content family collected');
  assert.ok(!evaluate(thin, withSignals(thin, { content: 'truncated' })).includes('content.thin'));
  assert.equal((thin.content_stats as Record<string, unknown>).word_count_source, 'html');
});

test('indexability.noindex_in_sitemap: noindex signals on a page the sitemap lists', async () => {
  const meta = html({ head: '<meta name="robots" content="noindex">' });
  const listed = await build(meta, { inSitemap: true });
  const finding = find(listed, 'indexability.noindex_in_sitemap');
  assert.deepEqual(finding?.evidence.signals, ['noindex_meta_rendered', 'noindex_meta_source']);
  assert.equal(finding?.severity, 'high');
  assert.match(finding?.description ?? '', /technical signals/i);
  assert.ok(!ids(await build(meta, { inSitemap: false })).includes('indexability.noindex_in_sitemap'),
    'not listed (or not known to be listed): no finding');
  assert.ok(!ids(await build(html(), { inSitemap: true })).includes('indexability.noindex_in_sitemap'));
  const header = await build(html(), { inSitemap: true, source: collected(html(), { xRobotsTag: 'noindex' }) });
  assert.deepEqual(find(header, 'indexability.noindex_in_sitemap')?.evidence.signals, ['noindex_header']);
  const unchecked = await build(null, { inSitemap: true, source: { status: 'not_checked', reason: 'crawl_delay' } });
  assert.ok(!ids(unchecked).includes('indexability.noindex_in_sitemap'), 'unchecked directives are not noindex');
  const canonicalOnly = await build(html({ canonical: 'https://example.com/other' }), { inSitemap: true });
  assert.ok(!ids(canonicalOnly).includes('indexability.noindex_in_sitemap'), 'a canonical elsewhere is not a noindex');
});

test('extractor version html-v3 is stored; fingerprints of different versions are not comparable', async () => {
  const { fingerprintsComparable } = await import('../supabase/functions/_shared/crawl/html/extract.ts');
  const page = await build(html());
  assert.equal((page.content_stats as Record<string, unknown>).extractor_version, 'html-v3');
  const a = { extractorVersion: 'html-v3', contentHash: 'aa' };
  assert.equal(fingerprintsComparable(a, { extractorVersion: 'html-v3', contentHash: 'bb' }), true);
  assert.equal(fingerprintsComparable(a, { extractorVersion: 'html-v2', contentHash: 'aa' }), false);
  assert.equal(fingerprintsComparable(a, { extractorVersion: 'html-v3', contentHash: null }), false, 'a missing fingerprint never matches');
  assert.equal(fingerprintsComparable({ extractorVersion: null, contentHash: 'aa' }, { extractorVersion: null, contentHash: 'aa' }), false);
});
