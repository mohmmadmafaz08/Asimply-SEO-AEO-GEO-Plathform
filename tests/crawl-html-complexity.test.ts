import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HTML_LIMITS, traversal } from '../supabase/functions/_shared/crawl/html/document.ts';
import { extractHtml, type HtmlObservation } from '../supabase/functions/_shared/crawl/html/extract.ts';

// Extraction work must grow linearly with the document. Work is measured as nodes visited by the
// extractors (a deterministic count, not time), so the tests do not depend on the machine.
// Each case is run at n and 10n; quadratic work would grow about 100x, linear about 10x.

const HOSTS = new Set(['example.com']);

async function visits(html: string): Promise<{ visits: number; result: HtmlObservation }> {
  traversal.visits = 0;
  const result = await extractHtml(html, { documentUrl: 'https://example.com/p', hosts: HOSTS, observedIn: 'rendered' });
  assert.ok(!('error' in result));
  return { visits: traversal.visits, result };
}

const cases: Record<string, (n: number) => string> = {
  // The 0.76 MB document from the M4.4 review at n = 20,000.
  'sibling question headings': (n) => `<html><body><div>${'<h2>Is this a question?</h2><p>yes</p>'.repeat(n)}</div></body></html>`,
  'accordion buttons with aria-controls': (n) =>
    `<html><body><main>${Array.from({ length: n }, (_, i) => `<button aria-controls="a${i}">Why ${i}?</button><div id="a${i}">Because.</div>`).join('')}</main></body></html>`,
  'unresolved aria-controls': (n) => `<html><body><main>${'<button aria-controls="nope">Why?</button>'.repeat(n)}</main></body></html>`,
  'FAQ sections': (n) => `<html><body>${'<section class="faq"><h2>FAQ</h2><h3>Q?</h3><p>A.</p></section>'.repeat(n)}</body></html>`,
  'details and definition lists': (n) =>
    `<html><body>${'<details><summary>Open?</summary>Yes.</details><dl><dt>Term?</dt><dd>Def.</dd></dl>'.repeat(n)}</body></html>`,
  'footer copyright notices': (n) => `<html><body><footer>${'<div><span>© 2026 Acme</span></div>'.repeat(n)}</footer></body></html>`,
  'nested footer notices': (n) => `<html><body><footer>${'<div>© Acme '.repeat(n)}</footer></body></html>`,
  'nested microdata items': (n) => `<html><body>${'<div itemscope itemtype="https://schema.org/Thing"><span itemprop="name">x</span>'.repeat(n)}</body></html>`,
  'nested details': (n) => `<html><body>${'<details><summary>Why?'.repeat(n)}</body></html>`,
};

for (const [name, build] of Object.entries(cases)) {
  test(`linear extraction work: ${name}`, async () => {
    const small = await visits(build(1_000));
    const large = await visits(build(10_000));
    const ratio = large.visits / small.visits;
    assert.ok(ratio < 12, `10x input caused ${ratio.toFixed(1)}x work (${small.visits} -> ${large.visits} visits)`);
  });
}

// The visit counter sees tree walks but not plain array scans (the M4.4 defect also came from
// Array.slice/find per question). A relative timing check covers those: the same machine runs both
// sizes, best of three, so only the growth rate matters (quadratic is about 100x, linear about 10x).
async function bestMs(html: string): Promise<number> {
  let best = Infinity;
  for (let i = 0; i < 3; i += 1) {
    const start = performance.now();
    await extractHtml(html, { documentUrl: 'https://example.com/p', hosts: HOSTS, observedIn: 'rendered' });
    best = Math.min(best, performance.now() - start);
  }
  return best;
}

for (const name of ['sibling question headings', 'unresolved aria-controls', 'accordion buttons with aria-controls']) {
  test(`linear extraction time growth: ${name}`, async () => {
    await bestMs(cases[name](500)); // warm up the JIT so the small case is not inflated
    const small = await bestMs(cases[name](1_000));
    const large = await bestMs(cases[name](10_000));
    assert.ok(large / small < 40, `10x input took ${(large / small).toFixed(1)}x time (${small.toFixed(0)} -> ${large.toFixed(0)} ms)`);
  });
}

test('the 0.76 MB question document stays within a fixed amount of work per parsed node', async () => {
  const html = cases['sibling question headings'](20_000);
  assert.ok(html.length > 750_000);
  const { visits: work, result } = await visits(html);
  assert.equal(result.questions.length, 100);
  assert.deepEqual(result.truncation.questions, { kept: 100, total: 20_000 }, 'the cap is reported, not hidden');
  // 20,000 x (h2 + text + p + text) nodes; the bound allows a small constant number of passes.
  assert.ok(work < 20 * 80_000, `${work} visits`);
});

test('documents nested deeper than the depth limit are cut there and reported as truncated', async () => {
  const depth = HTML_LIMITS.maxDepth + 50;
  const { result } = await visits(`<html><body>${'<div>'.repeat(depth)}<p>deep text</p></body></html>`);
  assert.equal(result.truncation.nodes?.total, null);
  assert.equal(result.content.wordCount, 0, 'content below the limit is not observed');
});

test('answers are measured for stored questions only, and their total is still counted', async () => {
  const { result } = await visits(`<html><body><main>${'<h3>Why?</h3><p>Because it works well.</p>'.repeat(150)}</main></body></html>`);
  assert.equal(result.questions.length, 100);
  assert.ok(result.questions.every((q) => q.answerWords === 4));
  assert.deepEqual(result.truncation.questions, { kept: 100, total: 150 });
});
