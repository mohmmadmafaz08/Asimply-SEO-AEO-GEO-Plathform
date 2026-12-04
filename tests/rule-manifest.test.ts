import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildRuleManifest } from '../supabase/functions/_shared/crawl/rule-manifest.ts';
import { PAGE_RULE_CATALOG } from '../supabase/functions/_shared/crawl/rules/engine.ts';
import { SITE_RULE_VERSIONS } from '../supabase/functions/_shared/crawl/site-rules/catalog.ts';
import { evaluateSiteRules } from '../supabase/functions/_shared/crawl/site-rules/engine.ts';
import { RULE_CATALOG } from '../src/features/audit/ruleCatalog.ts';
import { driveLinks, linkHarness } from './helpers/link-worker-harness.ts';
import { siteInput, sitePage } from './helpers/site-rule-fixtures.ts';

// M4.6: the executed rule manifest. Historical comparisons trust it to know which rule versions a run
// ran, so it must be complete, match what the engines emit, and be stored before any rule runs.

test('the manifest lists every page and site rule with the version the engines emit', async () => {
  const manifest = buildRuleManifest();
  for (const rule of PAGE_RULE_CATALOG) assert.equal(manifest.rules[rule.id], rule.version, rule.id);
  for (const [id, version] of Object.entries(SITE_RULE_VERSIONS)) assert.equal(manifest.rules[id], version, id);
  assert.equal(manifest.extractor_version, 'html-v3');
  const { coverage } = await evaluateSiteRules(siteInput([sitePage('/')]));
  assert.deepEqual(Object.keys(coverage).sort(), Object.keys(SITE_RULE_VERSIONS).sort(),
    'every site rule the engine evaluates is in the catalog, and nothing else');
});

test('every rule a site run executes has a reassessment requirement, and the table names no other rule', () => {
  const migration = readFileSync(new URL('../supabase/migrations/20261209090000_audit_queries.sql', import.meta.url), 'utf8');
  const inserts = migration.slice(migration.indexOf('insert into audit_internal.rule_evidence'));
  const evidenceRules = [...inserts.matchAll(/^\s+\('([a-z0-9_.-]+)', '([a-z_]+)'/gm)].map((match) => match[1]).sort();
  assert.deepEqual(evidenceRules, Object.keys(buildRuleManifest().rules).sort(),
    'a rule without an entry could never be classified resolved or new; an extra entry would be dead data');
});

test('the dashboard catalog covers exactly the executed rules and the homepage rules (M4.7a)', () => {
  const homepage = readFileSync(new URL('../supabase/functions/_shared/analysis/rules.ts', import.meta.url), 'utf8');
  const homepageRules = [...homepage.matchAll(/finding\('([a-z0-9_.-]+)'/g)].map((match) => match[1]);
  const expected = [...new Set([...Object.keys(buildRuleManifest().rules), ...homepageRules])].sort();
  assert.equal(Object.keys(buildRuleManifest().rules).length, 38);
  assert.deepEqual(Object.keys(RULE_CATALOG).sort(), expected, 'every rule has a name and an explanation; no unknown rule');
  for (const [id, entry] of Object.entries(RULE_CATALOG)) assert.ok(entry.name.length > 3 && entry.whyItMatters.length > 20, id);
});

test('the server evidence levels cover exactly the dashboard rules; only rules with repeated observations can be confirmed', () => {
  const migration = readFileSync(new URL('../supabase/migrations/20261213090000_audit_evidence_levels.sql', import.meta.url), 'utf8');
  const inserts = migration.slice(migration.indexOf('insert into audit_internal.rule_levels'), migration.indexOf('create function audit_internal.evidence_level'));
  const rows = [...inserts.matchAll(/^\s+\('([a-z0-9_.-]+)', '([a-z]+)', (null|\d+)\)/gm)].map((match) => ({ id: match[1], level: match[2], required: match[3] }));
  assert.deepEqual(rows.map((row) => row.id).sort(), Object.keys(RULE_CATALOG).sort(), 'a rule without a level would show as not rated');
  assert.deepEqual(rows.filter((row) => row.level === 'confirmed').map((row) => `${row.id}:${row.required}`).sort(), [
    'canonical.points_to_non_200:2', 'international.hreflang_target_unavailable:2', 'links.internal.broken:2', 'links.internal.redirects_to_broken:2',
  ]);
  // These rules' evidence records the observation count the server compares (site-rules/links.ts, target-problems.ts).
  const sources = ['links.ts', 'target-problems.ts'].map((file) =>
    readFileSync(new URL(`../supabase/functions/_shared/crawl/site-rules/${file}`, import.meta.url), 'utf8')).join('\n');
  assert.match(sources, /observations: 2, via_redirect/);
  assert.match(sources, /observations: problem\.observations/);
  assert.deepEqual(rows.filter((row) => row.level !== 'confirmed' && row.required !== 'null'), []);
});

test('rule titles and recommendations are fixed text without URLs (M4.6.1: they are shown to members as stored)', () => {
  const dirs = ['../supabase/functions/_shared/crawl/rules/', '../supabase/functions/_shared/crawl/site-rules/'];
  const files = [
    ...dirs.flatMap((dir) => readdirSync(new URL(dir, import.meta.url)).filter((file) => file.endsWith('.ts')).map((file) => new URL(dir + file, import.meta.url))),
    new URL('../supabase/functions/_shared/analysis/rules.ts', import.meta.url),
  ];
  const texts = files.flatMap((file) => [...readFileSync(file, 'utf8').matchAll(/(?:title|recommendation):\s*(['`])((?:\\.|(?!\1).)*)\1/g)]
    .map((match) => match[2]));
  assert.ok(texts.length > 40, `found ${texts.length} rule texts`);
  for (const text of texts) assert.doesNotMatch(text, /https?:|\/\/|www\.|\?[a-z_]+=/i, text);
});

test('the manifest is recorded in the first step, before discovery or any rule runs', async () => {
  const h = linkHarness({ targets: [] });
  const order: string[] = [];
  h.store.beforeOperation = (name) => { order.push(name); };
  await driveLinks(h);
  assert.deepEqual(h.store.ruleManifest, buildRuleManifest());
  const manifestAt = order.indexOf('recordRuleManifest');
  assert.ok(manifestAt >= 0 && manifestAt < order.indexOf('saveRobots') && manifestAt < order.indexOf('claim'));
});

test('a run that fails during discovery still has its manifest; a retried start step writes the same one', async () => {
  const h = linkHarness({ targets: [] });
  let crashed = false;
  h.store.beforeOperation = (name) => {
    if (name === 'loadRobots' && !crashed) {
      crashed = true;
      throw new Error('crash in discovery');
    }
  };
  await driveLinks(h);
  assert.ok(h.store.ruleManifest);
  const failed = linkHarness({ targets: [], robots: 'User-agent: *\nCrawl-delay: 120' });
  const result = await driveLinks(failed);
  assert.equal(result.outcome, 'failed', 'a crawl delay above 60 s fails the run in discovery');
  assert.deepEqual(failed.store.ruleManifest, buildRuleManifest(), 'the failed run still records what it would have run');
});
