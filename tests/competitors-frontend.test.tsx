import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { competitorChangeListSchema, competitorOverviewSchema, competitorReportSchema } from '../src/lib/api/competitorSchemas.ts';
import { evidenceHref } from '../src/features/ai/links.ts';
import { sourceLink } from '../src/features/ai/plan/taskLinks.ts';
import { applyCompetitorChange, competitorPath, isCompetitorTab, parseCompetitorSearch } from '../src/features/competitors/competitorParams.ts';
import { ChangeItem } from '../src/features/competitors/components/ChangeItem.tsx';
import { KeywordSuggestions } from '../src/features/competitors/components/KeywordSuggestions.tsx';
import { OpportunityCard } from '../src/features/competitors/components/OpportunityCard.tsx';
import { analysisStatus, coverageText, runText } from '../src/features/competitors/format.ts';
import { canAddMore, type CompetitorView, pendingSuggestions } from '../src/features/competitors/view.ts';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const SITE = '44444444-4444-4444-8444-444444444444';
// Real responses of the competitor_* read functions for the synthetic validation project (scripts/competitors-local.ts).
// The websites are synthetic (.example domains).
const RAW = JSON.parse(readFileSync(new URL('./fixtures/competitors/synthetic.json', import.meta.url), 'utf8'));
const overview = competitorOverviewSchema.parse(RAW.overview);
const data = competitorReportSchema.parse(RAW.report);
const report = data.report!;

const view = (canEdit: boolean): CompetitorView => ({
  projectId: PROJECT, organizationId: PROJECT, domain: 'harbour-pixel.example', canEdit, overview, search: parseCompetitorSearch(new URLSearchParams()),
  update: () => undefined, href: (tab, change) => competitorPath(PROJECT, tab, change), onAdd: () => undefined, onEdit: () => undefined,
});
const render = (node: ReactNode) => renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>);

test('URL state: filters survive a reload, invalid values fall back and defaults are left out', () => {
  const search = parseCompetitorSearch(new URLSearchParams(`site=${SITE}&with=${SITE},nope&compare=technical&view=keywords&decision=past&show=all`));
  assert.deepEqual(search, { site: SITE, with: [SITE], compare: 'technical', view: 'keywords', decision: 'past', from: null, show: 'all' });
  const bad = parseCompetitorSearch(new URLSearchParams('site=x&compare=score&view=rank&decision=maybe&from=1&show=2'));
  assert.deepEqual(bad, { site: null, with: [], compare: 'topics', view: 'plan', decision: 'open', from: null, show: 'new' });
  assert.equal(applyCompetitorChange(new URLSearchParams(`compare=technical&site=${SITE}`), { compare: 'topics', site: null }).toString(), '');
  assert.equal(competitorPath(PROJECT, 'opportunities', { view: 'keywords' }), `/app/p/${PROJECT}/competitors/opportunities?view=keywords`);
  assert.equal(isCompetitorTab('settings'), false);
});

test('real responses parse completely', () => {
  assert.equal(overview.competitors.length, 4);
  assert.equal(data.opportunities.length, RAW.report.opportunities.length);
  assert.equal(report.topics.length, RAW.report.report.topics.length);
  assert.equal(report.keywords.length, RAW.report.report.keywords.length);
  assert.equal(competitorChangeListSchema.parse(RAW.changes).changes.length, RAW.changes.changes.length);
});

test('a malformed entry is dropped and never shown half-parsed', () => {
  const broken = structuredClone(RAW.report);
  broken.opportunities.push({ key: 'x', priority: 'urgent' });
  broken.report.topics = 'nope';
  const parsed = competitorReportSchema.parse(broken);
  assert.equal(parsed.opportunities.length, data.opportunities.length);
  assert.deepEqual(parsed.report!.topics, []);
});

test('wording: a website that was tried and failed is not called unanalysed, and coverage gives the real counts', () => {
  const site = (domain: string) => report.sites.find((item) => item.domain === domain)!;
  assert.equal(coverageText(site('closed-door-labs.example')), 'No page could be read');
  assert.equal(coverageText({ ...site('closed-door-labs.example'), last_failed: false }), 'Not analysed yet');
  assert.match(coverageText(site('lattice-forge.example')), /^7 pages read · 6 listed in the sitemap$/);
  // A page that was never tried is not called unreadable.
  assert.match(coverageText({ ...site('lattice-forge.example'), pages_not_read: 2, stop_reason: 'time_limit' }), / · 2 not read \(stopped at the time limit\)$/);
  assert.match(coverageText({ ...site('lattice-forge.example'), pages_not_read: 1, stop_reason: 'completed' }), / · 1 not read$/);
  assert.equal(analysisStatus({ ...overview.competitors[0], last: null }).text, 'Not analysed yet');
  assert.equal(runText(overview.runs[0]), '4 of 5 websites read, 1 could not be read.');
});

test('suggestions: only unlisted addresses from the business context, once each, never the own website', () => {
  const suggested = ['https://www.lattice-forge.example/', 'new-rival.example', 'https://new-rival.example/about', 'https://harbour-pixel.example', 'not a url'];
  assert.deepEqual(pendingSuggestions({ competitors: overview.competitors, suggested }, 'harbour-pixel.example'), [{ url: 'new-rival.example', domain: 'new-rival.example' }]);
  assert.equal(canAddMore(overview), true);
  assert.equal(canAddMore({ competitors: [...overview.competitors, overview.competitors[0]] }), false);
});

test('an opportunity shows evidence, limits and verification; only editors get decisions', () => {
  const item = data.opportunities.find((entry) => entry.title === 'Create a page for AI Solutions')!;
  const editor = render(<OpportunityCard view={view(true)} item={item} />);
  for (const text of ['lattice-forge.example', 'How to verify', 'Limits', 'Add to Action Plan', 'Dismiss']) assert.ok(editor.includes(text), text);
  const viewer = render(<OpportunityCard view={view(false)} item={item} />);
  assert.ok(viewer.includes('How to verify') && !viewer.includes('Add to Action Plan') && !viewer.includes('Dismiss'));
});

test('keyword suggestions say where the words come from and carry no measured or estimated figures', () => {
  const html = render(<KeywordSuggestions view={view(true)} items={report.keywords} />);
  assert.match(html, /does not know which keywords a competitor ranks for/);
  assert.match(html, /Where the words come from/);
  assert.doesNotMatch(html, /volume|difficulty|CPC/i);
});

test('website text is rendered as text, never as markup', () => {
  const [change] = competitorChangeListSchema.parse(RAW.changes).changes;
  const html = render(<ChangeItem change={{ ...change, after: '<img src=x onerror=alert(1)>' }} />);
  assert.ok(html.includes('&lt;img') && !html.includes('<img'));
});

test('no text calls a page removed or explains a result', () => {
  const html = competitorChangeListSchema.parse(RAW.changes).changes.map((change) => render(<ChangeItem change={change} />)).join('');
  assert.doesNotMatch(html, /page (was )?(removed|deleted)|because|caused/i);
  assert.match(html, /It may still exist/);
});

test('AI evidence and tasks link back to the competitor areas', () => {
  assert.equal(evidenceHref(PROJECT, { kind: 'competitors', view: 'changes' }), `/app/p/${PROJECT}/competitors/changes`);
  assert.equal(sourceLink(PROJECT, { source: 'competitor', source_ref: { key: 'x' }, evidence: [], page_key_hex: null } as never)?.href, `/app/p/${PROJECT}/competitors/opportunities`);
});
