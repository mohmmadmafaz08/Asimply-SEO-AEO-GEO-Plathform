import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractHtml, type HtmlObservation } from '../supabase/functions/_shared/crawl/html/extract.ts';
import { canonicalKind } from '../supabase/functions/_shared/crawl/html/head.ts';

const HOSTS = new Set(['example.com', 'www.example.com']);

async function head(markup: string, documentUrl = 'https://example.com/page'): Promise<HtmlObservation['head']> {
  const result = await extractHtml(`<!doctype html><html lang="en-GB"><head>${markup}</head><body></body></html>`,
    { documentUrl, hosts: HOSTS, observedIn: 'rendered' });
  assert.ok(!('error' in result));
  return result.head;
}

test('title and meta description come from the head, whitespace-collapsed, with their counts', async () => {
  const signals = await head('<title>  Studio \n  Home </title><title>Second</title><meta name="Description" content=" We build apps. ">');
  assert.equal(signals.title, 'Studio Home');
  assert.equal(signals.titleCount, 2);
  assert.equal(signals.metaDescription, 'We build apps.');
  assert.equal(signals.metaDescriptionCount, 1);
  const empty = await head('');
  assert.equal(empty.title, null);
  assert.equal(empty.metaDescription, null);
  assert.equal(empty.lang, 'en-GB');
});

test('canonical declarations are resolved and classified: missing, self, other, multiple, invalid', async () => {
  assert.equal(canonicalKind([], 0, 'https://example.com/page'), 'missing');
  const self = await head('<link rel="canonical" href="/page?utm_source=x">');
  assert.deepEqual(self.canonicals, ['https://example.com/page?utm_source=x']);
  assert.equal(canonicalKind(self.canonicals, self.canonicalInvalid, 'https://example.com/page'), 'self');
  const other = await head('<link rel="Canonical" href="https://www.example.com/other">');
  assert.equal(canonicalKind(other.canonicals, other.canonicalInvalid, 'https://example.com/page'), 'other');
  const multiple = await head('<link rel="canonical" href="/a"><link rel="canonical" href="/b">');
  assert.equal(canonicalKind(multiple.canonicals, multiple.canonicalInvalid, 'https://example.com/page'), 'multiple');
  const same = await head('<link rel="canonical" href="/page"><link rel="canonical" href="https://example.com/page">');
  assert.equal(canonicalKind(same.canonicals, same.canonicalInvalid, 'https://example.com/page'), 'self', 'repeats of one URL are one canonical');
  const invalid = await head('<link rel="canonical" href="javascript:void(0)">');
  assert.equal(invalid.canonicalInvalid, 1);
  assert.equal(canonicalKind(invalid.canonicals, invalid.canonicalInvalid, 'https://example.com/page'), 'invalid');
});

test('robots directives: robots and googlebot metas are kept separately and combined when repeated', async () => {
  const signals = await head('<meta name="robots" content="noindex, follow"><meta name="ROBOTS" content="noarchive">'
    + '<meta name="googlebot" content="nosnippet"><meta name="bingbot" content="noarchive">');
  assert.equal(signals.metaRobots, 'noindex, follow, noarchive');
  assert.equal(signals.metaGooglebot, 'nosnippet');
});

test('hreflang alternates are resolved; invalid values and URLs are counted, not stored', async () => {
  const signals = await head('<link rel="alternate" hreflang="de" href="/de/"><link rel="alternate" hreflang="x-default" href="https://example.com/">'
    + '<link rel="alternate" hreflang="" href="/empty"><link rel="alternate" hreflang="fr" href="javascript:x">'
    + '<link rel="alternate" type="application/rss+xml" href="/feed">');
  assert.deepEqual(signals.hreflang, [
    { hreflang: 'de', href: 'https://example.com/de/' },
    { hreflang: 'x-default', href: 'https://example.com/' },
  ]);
  assert.equal(signals.hreflangInvalid, 2);
});

test('Open Graph and Twitter metadata are read from property and name attributes', async () => {
  const signals = await head('<meta property="og:title" content="Studio"><meta property="og:image" content="/og.png">'
    + '<meta name="twitter:card" content="summary_large_image"><meta property="twitter:site" content="@studio">'
    + '<meta property="og:unknown" content="ignored"><meta property="og:url" content="javascript:x">');
  assert.deepEqual(signals.social, {
    'og:title': 'Studio', 'og:image': 'https://example.com/og.png', 'twitter:card': 'summary_large_image', 'twitter:site': '@studio',
  });
  assert.equal(signals.socialInvalidUrls, 1);
});

test('values are length-capped and the cap is reported', async () => {
  const signals = await head(`<title>${'t'.repeat(1500)}</title>`);
  assert.equal(signals.title?.length, 1000);
  assert.equal(signals.truncatedFields.includes('title'), true);
});
