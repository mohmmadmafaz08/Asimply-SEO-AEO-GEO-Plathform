import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  authorizeStartAnalysis,
  buildVerifiedHomepageUrl,
  siteScopeEnabled,
} from '../supabase/functions/_shared/start-analysis.ts';
import {
  extractMarkdownHeadings,
  normalizePageLinks,
} from '../supabase/functions/_shared/website-analysis.ts';

const verifiedProject = {
  domain: 'example.com',
  normalizedUrl: 'https://example.com/products?ref=onboarding',
  verificationStatus: 'verified',
  verifiedAt: '2026-01-01T00:00:00.000Z',
  archived: false,
};

test('allows an active verified project for an editor', () => {
  const result = authorizeStartAnalysis(verifiedProject, { role: 'editor' });

  assert.equal(result.allowed, true);
});

test('does not disclose or allow projects without membership', () => {
  const result = authorizeStartAnalysis(verifiedProject, null);

  assert.equal(result.allowed, false);
  if (!result.allowed) assert.equal(result.code, 'PROJECT_NOT_FOUND');
});

test('rejects members without project write permission', () => {
  const result = authorizeStartAnalysis(verifiedProject, { role: 'viewer' });

  assert.equal(result.allowed, false);
  if (!result.allowed) assert.equal(result.code, 'INSUFFICIENT_PROJECT_PERMISSION');
});

test('requires a current verified ownership status and a non-archived project', () => {
  for (const project of [
    { ...verifiedProject, verificationStatus: 'pending' },
    { ...verifiedProject, verifiedAt: null },
    { ...verifiedProject, archived: true },
  ]) {
    const result = authorizeStartAnalysis(project, { role: 'owner' });

    assert.equal(result.allowed, false);
  }
});

test('uses the stored project URL but scrapes only its homepage', () => {
  assert.equal(
    buildVerifiedHomepageUrl(verifiedProject.normalizedUrl, verifiedProject.domain),
    'https://example.com/',
  );
});

test('rejects a stored URL whose host differs from the verified project domain', () => {
  assert.throws(() =>
    buildVerifiedHomepageUrl('https://other.example/path', verifiedProject.domain)
  );
});

test('extracts actual Markdown headings in document order', () => {
  assert.deepEqual(
    extractMarkdownHeadings('# Home\n\nText\n\n## Services\n### Support'),
    [
      { level: 1, text: 'Home' },
      { level: 2, text: 'Services' },
      { level: 3, text: 'Support' },
    ],
  );
});

test('normalizes and filters extracted links before returning them to the UI', () => {
  assert.deepEqual(
    normalizePageLinks(
      ['/about', 'https://example.com/about', 'javascript:alert(1)', 'mailto:team@example.com'],
      'https://example.com/',
    ),
    ['https://example.com/about'],
  );
});

test('full-site analysis is enabled only by the explicit local flag against a local Supabase stack', () => {
  assert.equal(siteScopeEnabled(undefined, 'http://kong:8000'), false);
  assert.equal(siteScopeEnabled('true', 'http://kong:8000'), false);
  assert.equal(siteScopeEnabled('local', 'http://kong:8000'), true);
  assert.equal(siteScopeEnabled(' local ', 'http://127.0.0.1:55321'), true);
  assert.equal(siteScopeEnabled('local', 'https://abcdefghijklmnop.supabase.co'), false);
  assert.equal(siteScopeEnabled('local', 'https://kong.example.com'), false);
  assert.equal(siteScopeEnabled('local', undefined), false);
  assert.equal(siteScopeEnabled('local', 'not a url'), false);
});