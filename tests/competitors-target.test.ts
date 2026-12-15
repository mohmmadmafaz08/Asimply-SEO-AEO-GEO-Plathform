import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maskUrl } from '../supabase/functions/_shared/competitors/display.ts';
import { MAX_COMPETITORS_PER_PROJECT } from '../supabase/functions/_shared/competitors/limits.ts';
import { isLowValuePath, isPrivatePath, pageKind } from '../supabase/functions/_shared/competitors/page-kind.ts';
import { parseCompetitorTarget, planCompetitorTargets } from '../supabase/functions/_shared/competitors/target.ts';

const OWN = { projectDomain: 'https://www.mysite.com/' };
const code = (raw: string, options = OWN) => {
  const result = parseCompetitorTarget(raw, options);
  return result.ok ? 'ok' : result.code;
};

test('a public competitor domain becomes a target: HTTPS first, the host and its www/apex counterpart only', () => {
  const result = parseCompetitorTarget('http://Competitor.example.com/some/path?q=1#x', OWN);
  assert.ok(result.ok);
  assert.deepEqual(result.target, {
    host: 'competitor.example.com',
    domain: 'competitor.example.com',
    allowedHosts: ['competitor.example.com', 'www.competitor.example.com'],
    homepageUrls: ['https://competitor.example.com/', 'http://competitor.example.com/'],
  });
  const www = parseCompetitorTarget('www.rival.co.uk', OWN);
  assert.ok(www.ok);
  assert.equal(www.target.domain, 'rival.co.uk');
  assert.deepEqual(www.target.allowedHosts, ['rival.co.uk', 'www.rival.co.uk']);
  assert.deepEqual(www.target.homepageUrls, ['https://www.rival.co.uk/', 'http://www.rival.co.uk/']);
});

test('private, loopback, link-local and reserved addresses are refused, as are IP literals of any kind', () => {
  for (const raw of ['http://127.0.0.1/', 'http://10.0.0.5', 'http://169.254.169.254/latest/meta-data', 'http://192.168.1.1',
    'http://[::1]/', 'http://[fd00::1]/', 'http://[::ffff:127.0.0.1]/', 'https://8.8.8.8/', 'http://0.0.0.0/']) {
    assert.equal(code(raw), 'ip_address', raw);
  }
});

test('localhost and internal names are refused', () => {
  for (const raw of ['http://localhost/', 'http://localhost:3000/', 'https://intranet/', 'https://app.localhost/',
    'https://printer.local/', 'https://db.internal/', 'https://router.lan', 'https://x.corp', 'https://site.test',
    'https://abc.onion', 'https://1.0.0.127.in-addr.arpa']) {
    const result = code(raw);
    assert.ok(result === 'non_public_host' || result === 'port', `${raw}: ${result}`);
  }
  assert.equal(code('http://localhost/'), 'non_public_host');
});

test('credentials, non-default ports and other schemes are refused', () => {
  assert.equal(code('https://user:pass@competitor.com/'), 'credentials');
  assert.equal(code('https://user@competitor.com/'), 'credentials');
  assert.equal(code('https://competitor.com:8443/'), 'port');
  assert.equal(code('http://competitor.com:443/'), 'port');
  assert.equal(code('https://competitor.com:443/'), 'ok', 'the default port is not a port');
  assert.equal(code('ftp://competitor.com/'), 'unsupported_scheme');
  assert.equal(code('file:///etc/passwd'), 'unsupported_scheme');
  assert.equal(code('javascript:alert(1)'), 'invalid_url');
  assert.equal(code(''), 'invalid_url');
  assert.equal(code('   '), 'invalid_url');
  assert.equal(code(`https://${'a'.repeat(2050)}.com`), 'invalid_url');
  assert.equal(code('https://bad_label.com/'), 'non_public_host');
});

test('the project\'s own domain, its www twin, its subdomains and its parent domain are refused', () => {
  for (const raw of ['mysite.com', 'https://www.mysite.com/pricing', 'http://MYSITE.com', 'https://blog.mysite.com/',
    'https://www.shop.mysite.com/']) {
    assert.equal(code(raw), 'own_domain', raw);
  }
  assert.equal(code('https://mysite.com', { projectDomain: 'shop.mysite.com' }), 'own_domain');
  assert.equal(code('https://mysite.com.evil.example/'), 'ok', 'a lookalike suffix is another site');
  assert.equal(code('https://notmysite.com/'), 'ok');
  assert.throws(() => parseCompetitorTarget('rival.com', { projectDomain: '' }));
});

test('a competitor list keeps one target per domain and at most five', () => {
  assert.equal(MAX_COMPETITORS_PER_PROJECT, 5);
  const plan = planCompetitorTargets(['a.com', 'https://www.a.com/x', 'b.com', 'localhost', 'c.com', 'd.com', 'e.com', 'f.com',
    'mysite.com'], OWN);
  assert.deepEqual(plan.targets.map((target) => target.domain), ['a.com', 'b.com', 'c.com', 'd.com', 'e.com']);
  assert.deepEqual(plan.rejected, [
    { index: 1, code: 'duplicate' }, { index: 3, code: 'non_public_host' }, { index: 7, code: 'over_limit' },
    { index: 8, code: 'own_domain' },
  ]);
});

test('display URLs follow the audit masking rules (shared vectors with audit_privileges_test.sql)', () => {
  const cases: Array<[string, string]> = [
    ['https://user:pw@q.example/a?token=abc&page=2&lang=en&id=123#access_token=xyz', 'https://q.example/a?token=***&page=***&lang=***&id=***'],
    ['https://q.example/a?%74oken=1&token=2&TOKEN=3', 'https://q.example/a?***=***&token=***&TOKEN=***'],
    ['https://q.example/p?next=https://evil.example/?sig=1', 'https://q.example/p?next=***'],
    ['https://q.example/a?flag&=x&a b=1&x=', 'https://q.example/a?***&***=***&***=***&x=***'],
    ['https://q.example/invite/3f2a9c8e7d6b5a4f3e2d1c0b9a8f7e6d/accept', 'https://q.example/invite/***/accept'],
    ['https://q.example/u/john.doe@example.com/x', 'https://q.example/u/***/x'],
    ['https://q.example/o/550e8400-e29b-41d4-a716-446655440000', 'https://q.example/o/***'],
    ['https://q.example/r/Ab12Cd34Ef56Gh78Ij90Kl', 'https://q.example/r/***'],
    ['https://q.example/n/4111111111111111', 'https://q.example/n/***'],
    ['https://q.example/page;jsessionid=ABC123?x=1', 'https://q.example/page;***?x=***'],
    ['https://q.example/blog/my-long-post-title-2024-12-03', 'https://q.example/blog/my-long-post-title-2024-12-03'],
    ['/relative/path?q=secret#frag', '/relative/path?q=***'],
    ['//cdn.q.example/x?k=v', '//cdn.q.example/x?k=***'],
    ['not a url', 'not a url'],
    ['%zz?%%=1&a=%', '%zz?***=***&a=***'],
    ['https://q.example/u/john%40example.com/x', 'https://q.example/u/***/x'],
    ['https://q.example/u/JOHN%40EXAMPLE.COM', 'https://q.example/u/***'],
    ['https://q.example/u/a%2540b.example', 'https://q.example/u/***'],
    ['https://q.example/u/john＠example.com', 'https://q.example/u/***'],
    ['https://q.example/u/john%EF%BC%A0example.com', 'https://q.example/u/***'],
    ['https://q.example/k/AB12-CD34-EF56-GH78', 'https://q.example/k/***'],
    ['https://q.example/k/k7Fq-9xPz-Lm2W-8vRt-Qa4N', 'https://q.example/k/***'],
    ['https://q.example/t/aBcDeFgHiJkLmNoPqRsTuVwXyZ', 'https://q.example/t/***'],
    ['https://q.example/t/%zz%40x', 'https://q.example/t/***'],
    ['https://q.example/t/%E0%A4%A/%/x', 'https://q.example/t/%E0%A4%A/%/x'],
    ['https://q.example/menu/caf%C3%A9-menu', 'https://q.example/menu/caf%C3%A9-menu'],
    ['https://q.example/blog/top-10-tips-for-2024', 'https://q.example/blog/top-10-tips-for-2024'],
    ['https://q.example/docs/ProductCategoryOverview', 'https://q.example/docs/ProductCategoryOverview'],
    ['https://q.example/p/iphone-15-pro-max', 'https://q.example/p/iphone-15-pro-max'],
  ];
  for (const [input, expected] of cases) assert.equal(maskUrl(input), expected, input);
  assert.equal(maskUrl(`https://q.example/${'z/'.repeat(2500)}`).length, 2048, 'display URLs are capped');
});

test('page kinds and private paths come from whole words and segments of the path', () => {
  assert.equal(pageKind('https://a.com/'), 'homepage');
  assert.equal(pageKind('https://a.com/our-services/web-design'), 'service');
  assert.equal(pageKind('https://a.com/products'), 'service');
  assert.equal(pageKind('https://a.com/about-us'), 'about');
  assert.equal(pageKind('https://a.com/faq'), 'faq');
  assert.equal(pageKind('https://a.com/blog/hello'), 'article');
  assert.equal(isPrivatePath('/my-account/orders'), true);
  assert.equal(isPrivatePath('/wp-admin/'), true);
  assert.equal(isPrivatePath('/wp-login.php'), true);
  assert.equal(isPrivatePath('/cart'), true);
  assert.equal(isPrivatePath('/shopping-cart-software'), false, 'a product named after a cart is public');
  assert.equal(isPrivatePath('/company-profile'), false);
  assert.equal(isLowValuePath('/tag/seo'), true);
  assert.equal(isLowValuePath('/privacy-policy'), true);
  assert.equal(isLowValuePath('/landing-page-design'), false);
});
