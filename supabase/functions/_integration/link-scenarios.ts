// Scenarios for the local link-verification integration (link-replay.ts). Each scenario is one site
// run whose home page links to `links`; the status fetcher answers from `answers` (per "METHOD /path"
// or "/path", an array answers successive calls), and `crash` injects one worker crash.

export type Answer = { status: number; location?: string };

/** A fixture page (served to the page provider fixture and the own fetcher); status 200 unless set. */
export type FixturePage = {
  title?: string; words?: string; links?: string[]; canonical?: string; status?: number;
  hreflang?: Array<{ lang: string; path: string }>;
};

export type Scenario = {
  /** Links on the home page (link-only scenarios); ignored when `pages` defines the home page. */
  links: string[];
  answers: Record<string, Answer | Answer[]>;
  pages?: Record<string, FixturePage>;
  robots?: string;
  sitemap?: string[];
  /** organization_usage_limits.max_pages_per_site_run for the run (default 1). */
  pageLimit?: number;
  crash?: 'after_429_recorded' | 'after_first_record';
  cancelWhileAwaiting?: boolean;
  expect: {
    run: string;
    checks: Record<string, string>;
    sends?: string[];
    viaRedirect?: string[];
    twoObservationsApart?: string[];
    /** Site-rule findings: rule id → "count:affected pages" (affected pages over all findings of the rule). */
    findings?: Record<string, string>;
  };
};

const words = (seed: string, count = 120) =>
  Array.from({ length: count }, (_, i) => `${seed}${i % 17} word${(i * 7) % 23}`).join(' ');
const ABOUT = `${words('studio')} we design and build websites and apps for small businesses`;

export const SCENARIOS: Record<string, Scenario> = {
  'confirm-404': {
    links: ['/gone'],
    answers: { '/gone': { status: 404 } },
    expect: {
      run: 'succeeded', checks: { '/gone': 'confirmed_broken:-' },
      sends: ['HEAD /gone', 'GET /gone', 'HEAD /gone', 'GET /gone'], twoObservationsApart: ['/gone'],
    },
  },
  'recover-200': {
    links: ['/flaky'],
    answers: { '/flaky': [{ status: 404 }, { status: 200 }] },
    expect: { run: 'succeeded', checks: { '/flaky': 'reachable:-' }, sends: ['HEAD /flaky', 'GET /flaky', 'HEAD /flaky'] },
  },
  'cancel-awaiting': {
    links: ['/gone'],
    answers: { '/gone': { status: 404 } },
    cancelWhileAwaiting: true,
    expect: { run: 'failed:RUN_CANCELLED', checks: { '/gone': 'unchecked:RUN_ENDED' }, sends: ['HEAD /gone', 'GET /gone'] },
  },
  'replay-429': {
    links: ['/a', '/b', '/c'],
    answers: { '/a': { status: 429 } },
    crash: 'after_429_recorded',
    expect: {
      run: 'succeeded', sends: ['HEAD /a'],
      checks: { '/a': 'rate_limited:-', '/b': 'unchecked:RATE_LIMITED', '/c': 'unchecked:RATE_LIMITED' },
    },
  },
  'crash-after-record': {
    links: ['/a', '/b'],
    answers: {},
    crash: 'after_first_record',
    expect: { run: 'succeeded', sends: ['HEAD /a', 'HEAD /b'], checks: { '/a': 'reachable:-', '/b': 'reachable:-' } },
  },
  'redirects': {
    links: ['/old', '/loop', '/out', '/moved', '/fallback'],
    answers: {
      '/old': { status: 301, location: '/missing' }, '/missing': { status: 404 },
      '/loop': { status: 301, location: '/loop2' }, '/loop2': { status: 301, location: '/loop' },
      '/out': { status: 302, location: 'https://elsewhere.example/landing?token=secret' },
      'HEAD /moved': [{ status: 301, location: '/x' }, { status: 301, location: '/y' }], '/x': { status: 404 }, '/y': { status: 404 },
      'HEAD /fallback': { status: 405 }, 'GET /fallback': { status: 302, location: '/landing' }, 'GET /landing': { status: 200 },
    },
    expect: {
      run: 'succeeded', viaRedirect: ['/old'], twoObservationsApart: ['/old'],
      checks: {
        '/old': 'confirmed_broken:-', '/loop': 'inconclusive:REDIRECT_LOOP', '/out': 'out_of_scope:-',
        '/moved': 'inconclusive:DESTINATION_CHANGED', '/fallback': 'redirected:-',
      },
    },
  },
  // M4.5c: a complete crawl (every discovered page fetched) with site-wide issues on purpose.
  'site-rules': {
    links: [],
    answers: {},
    pageLimit: 10,
    robots: 'User-agent: *\nDisallow: /private\nSitemap: https://mafazstudios.netlify.app/sitemap.xml',
    sitemap: ['/', '/about', '/orphan'],
    pages: {
      '/': { title: 'Mafaz Studios', words: words('home'), links: ['/about', '/about-copy', '/about-near', '/services', '/de', '/private'],
        hreflang: [{ lang: 'en', path: '/' }, { lang: 'de', path: '/de' }] },
      '/about': { title: 'About us', words: ABOUT, links: ['/'] },
      '/about-copy': { title: 'About us', words: ABOUT, links: ['/'] },
      '/about-near': { title: 'About the studio', words: `${ABOUT} today`, links: ['/'] },
      '/services': { title: 'Services', words: words('service'), links: ['/', '/retired'], canonical: '/retired' },
      '/retired': { status: 404, title: 'Not found', words: 'This page no longer exists.' },
      '/de': { title: 'Startseite', words: words('start'), links: ['/'] },
      '/orphan': { title: 'Old campaign', words: words('campaign') },
    },
    expect: {
      run: 'succeeded', checks: { '/private': 'robots_blocked:-' }, sends: [],
      findings: {
        'metadata.title.duplicate': '1:2', 'content.duplicate': '1:2', 'canonical.points_to_non_200': '1:1',
        'international.hreflang_missing_return_link': '1:2', 'links.orphan_in_sitemap': '1:1',
        'indexability.blocked_by_robots_but_linked': '1:1', 'links.internal.broken': '0:0',
        // /services links to the crawled 404 page /retired: its referring page is named, as one observation.
        'links.internal.to_unavailable_page': '1:1',
      },
    },
  },
  // M4.5c: a crawl capped at two pages; the targets left out are link-checked and become link findings.
  'site-links': {
    links: [],
    answers: {
      '/gone': { status: 404 }, '/old': { status: 301, location: '/missing' }, '/missing': { status: 404 },
      '/moved': { status: 301, location: '/new' }, '/new': { status: 200 },
    },
    pageLimit: 2,
    pages: {
      '/': { title: 'Home', words: words('home'), links: ['/a', '/gone', '/old', '/moved'] },
      '/a': { title: 'Page A', words: words('alpha'), links: ['/gone', '/'] },
    },
    expect: {
      run: 'succeeded', checks: { '/gone': 'confirmed_broken:-', '/old': 'confirmed_broken:-', '/moved': 'redirected:-' },
      viaRedirect: ['/old'],
      findings: {
        'links.internal.broken': '1:2', 'links.internal.redirects_to_broken': '1:1', 'links.internal.redirected': '1:1',
        'links.orphan_in_sitemap': '0:0',
      },
    },
  },
};
