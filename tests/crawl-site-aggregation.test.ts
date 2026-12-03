import assert from 'node:assert/strict';
import { test } from 'node:test';
import { driveLinks, linkHarness } from './helpers/link-worker-harness.ts';
import { siteInput, sitePage } from './helpers/site-rule-fixtures.ts';

// M4.5c aggregation inside the site crawl: the summarize step evaluates the site rules from one stored
// snapshot and saves findings, affected pages and coverage once, whatever retries or replays happen.

function withDuplicates() {
  const h = linkHarness({ targets: [] });
  h.store.siteRuleInput = siteInput([sitePage('/'), sitePage('/a', { title: 'Same' }), sitePage('/b', { title: 'Same' })]);
  return h;
}

const stored = (h: ReturnType<typeof withDuplicates>) =>
  [...h.store.siteFindings.values()].map(({ finding, pages }) => `${finding.rule_id}:${[...pages].sort().join('+')}`);

test('aggregation stores site findings with every affected page, and coverage for every rule', async () => {
  const h = withDuplicates();
  const result = await driveLinks(h);
  assert.equal(result.outcome, 'succeeded');
  assert.deepEqual(stored(h), ['metadata.title.duplicate:page-a+page-b']);
  assert.ok(h.store.siteCoverage && Object.keys(h.store.siteCoverage).length >= 12, 'coverage is recorded for every rule');
  assert.equal(h.store.summaries, 1);
});

test('a crash after saving findings and before the summary repeats the save without duplicating anything', async () => {
  const h = withDuplicates();
  let crashed = false;
  h.store.beforeOperation = (name) => {
    if (name === 'writeSummary' && !crashed) {
      crashed = true;
      throw new Error('connection reset');
    }
  };
  await driveLinks(h);
  assert.equal(h.store.siteSaves, 2, 'the retried step saved again');
  assert.deepEqual(stored(h), ['metadata.title.duplicate:page-a+page-b'], 'nothing was stored twice');
});

test('replaying a finished run evaluates and saves nothing again', async () => {
  const h = withDuplicates();
  await driveLinks(h);
  await driveLinks(h);
  assert.equal(h.store.siteSaves, 1);
});

test('cancellation during aggregation ends the run without site findings', async () => {
  const h = withDuplicates();
  h.store.beforeOperation = (name) => {
    if (name === 'saveSiteFindings') void h.store.cancel();
  };
  const result = await driveLinks(h);
  assert.equal(result.outcome, 'ended');
  assert.equal(h.store.run.errorCode, 'RUN_CANCELLED');
  assert.equal(h.store.siteFindings.size, 0);
});

test('a sitemap read cut at a discovery limit is recorded and keeps orphan candidates from being evaluated', async () => {
  const sitemaps = Array.from({ length: 11 }, (_, i) => `Sitemap: https://example.com/sitemap-${i}.xml`).join('\n');
  const h = linkHarness({ targets: [], robots: `User-agent: *\nAllow: /\n${sitemaps}` });
  await driveLinks(h);
  assert.equal(h.store.run.sitemapTruncated, true, 'eleven sitemap files exceed the ten-file limit');
  const orphan = h.store.siteCoverage?.['links.orphan_in_sitemap'];
  assert.equal(`${orphan?.status}:${orphan?.reason}`, 'not_evaluated:sitemap_truncated');
});

test('the aggregation step returns counts only', async () => {
  const h = withDuplicates();
  await driveLinks(h);
  const summarize = h.steps.memo.get('summarize') ?? '';
  assert.ok(summarize.length <= 200, summarize);
  assert.doesNotMatch(summarize, /Same|page-/);
});
