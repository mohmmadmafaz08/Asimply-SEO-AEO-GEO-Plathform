import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { LinkOutcomeBadge } from '../src/features/audit/components/LinkOutcomeBadge.tsx';
import { PageInspection } from '../src/features/audit/components/PageDetail.tsx';
import { TargetInspection } from '../src/features/audit/components/TargetDetail.tsx';
import { linkStages } from '../src/features/audit/linkCoverage.ts';
import { groupOutcomeCounts, linkExplanation } from '../src/features/audit/linkOutcomes.ts';
import type { LinkTarget } from '../src/lib/api/auditLinkSchemas.ts';
import type { AuditPageDetail } from '../src/lib/api/auditSchemas.ts';
import { latestPages, PROJECT_ID } from './fixtures/audit-fixtures.ts';
import { siteOverview } from './fixtures/audit-site-overview.ts';
import { plainText } from './helpers/audit-render.ts';
import { renderAudit } from './helpers/render-audit.tsx';

// M4.8 Part A: link coverage stages and request-aware wording; truncated addresses are never links.

const site = siteOverview();

const html = (node: ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
const rulesHref = () => '#';
const target = (overrides: Partial<LinkTarget>): LinkTarget => ({
  id: 7, url: 'https://x.example/old', state: 'done', outcome: 'reachable', error_code: null, http_status: 200,
  final_url: 'https://x.example/old', broken_via_redirect: null, requests: 1, observations: 1, referring_pages: 1, ...overrides,
});

test('a robots-blocked target reached through a redirect is not described as never requested', () => {
  const viaRedirect = plainText(html(<TargetInspection target={target({ outcome: 'robots_blocked', http_status: 301,
    final_url: 'https://x.example/private/new' })} rulesHref={rulesHref} />));
  assert.doesNotMatch(viaRedirect, /so it was not requested/);
  assert.match(viaRedirect, /The target was requested and redirects to an address robots\.txt disallows; that address was not requested\./);
  assert.match(viaRedirect, /Request attempts 1/);
  const direct = plainText(html(<TargetInspection target={target({ outcome: 'robots_blocked', http_status: null, final_url: null,
    requests: 0, observations: 0 })} rulesHref={rulesHref} />));
  assert.match(direct, /robots\.txt disallows the target, so it was not requested\./);
  assert.match(direct, /Request attempts 0/);
});

test('out-of-scope and check-limit explanations depend on whether a request was attempted', () => {
  assert.match(linkExplanation('out_of_scope', 0), /so it was not requested/);
  assert.match(linkExplanation('out_of_scope', 1), /^A request was attempted/);
  assert.doesNotMatch(linkExplanation('out_of_scope', 1), /not requested/);
  assert.match(linkExplanation('budget_skipped', 0), /before this target was requested/);
  assert.match(linkExplanation('budget_skipped', 2), /before this target's check could finish/);
  assert.equal(linkExplanation('reachable', 0), linkExplanation('reachable', 3), 'other outcomes do not depend on requests');
  assert.match(renderToStaticMarkup(<LinkOutcomeBadge outcome="robots_blocked" requests={1} describe />), /The target was requested and redirects/);
  assert.match(renderToStaticMarkup(<LinkOutcomeBadge outcome="robots_blocked" describe />), /so it was not requested/);
});

test('link coverage stages come from exact counts; "Not checked" is one set everywhere', () => {
  const overview = { ...site, link_targets: { total: 3, checked: 2, unchecked: 1, requested: 2,
    by_outcome: { budget_skipped: 1, out_of_scope: 1, reachable: 1 } },
    summary: site.summary && { ...site.summary, link_targets_eligible: 5, link_targets_planned: 3 } };
  const stages = Object.fromEntries(linkStages(overview).map((stage) => [stage.key, stage.value]));
  assert.deepEqual(stages, { eligible: 5, not_planned: 2, planned: 3, requested: 2, not_requested: 1, broken: 0, not_checked: 2 });
  assert.equal(stages.not_checked, groupOutcomeCounts(overview.link_targets.by_outcome).not_checked, 'the same count as the Not checked filter');
});

test('stages a run or an older server did not record are "not recorded", never zero', () => {
  const older = { ...site, summary: null, link_targets: { total: 2, checked: 2, unchecked: 0, by_outcome: { reachable: 2 } } };
  const stages = Object.fromEntries(linkStages(older).map((stage) => [stage.key, stage.value]));
  assert.equal(stages.eligible, null);
  assert.equal(stages.not_planned, null);
  assert.equal(stages.requested, null);
  assert.equal(stages.not_requested, null);
  assert.equal(stages.planned, 2);
});

test('the Links tab shows the stages, with "Not checked" matching its filter chip', async () => {
  const { text } = await renderAudit(`/app/p/${PROJECT_ID}/audit/links`);
  assert.match(text, /Eligible targets 12 .* Eligible but not planned 0 .* Planned for checking 12 .* Requested 10 .* Planned but not requested 2 .* Confirmed broken 2 .* Not checked 1 /);
  assert.match(text, /a target refused by robots\.txt or the scope rules before its first request was not requested/);
  assert.match(text, /Not checked 1 Inconclusive 1/, 'the chip shows the same count');
});

// Server cuts end in "…" (mask_url at 2047 characters, mask_hreflang at 299): such a value is not a valid address.
const CUT = `https://fixture.example/${'a'.repeat(40)}…`;

test('truncated addresses from the server are shown as text and never as links', () => {
  const page: AuditPageDetail = {
    ...latestPages[0], final_url: CUT, canonical_kind: 'other', canonical_url: CUT, redirect_chain: [{ url: CUT, status: 301 }],
    hreflang: [{ hreflang: 'de', href: CUT }], hreflang_total: 1, hreflang_invalid: 0, truncated_fields: [],
    signal_status: { rendered_head: 'collected', source_head: 'collected', response_headers: 'collected', redirects: 'collected',
      headings: 'collected', links: 'collected', content: 'collected', structured_data: 'collected', images: 'collected' },
  };
  const pageHtml = html(<PageInspection page={page} flagged={new Set()} findings={null} siteFindings={null} />);
  const targetHtml = html(<TargetInspection target={target({ url: CUT, final_url: CUT })} rulesHref={rulesHref} />);
  for (const [name, markup] of [['page', pageHtml], ['target', targetHtml]]) {
    assert.ok(markup.includes('a'.repeat(40)), `${name}: the cut value is shown`);
    assert.doesNotMatch(markup, /href="https:\/\/fixture\.example\/a{40}/, `${name}: never a link`);
  }
  assert.equal((pageHtml.match(/a{40}…/g) ?? []).length >= 4, true, 'final URL, redirect hop, canonical and hreflang are all shown');
});
