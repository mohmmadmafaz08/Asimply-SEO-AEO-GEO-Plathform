import { crawlCompetitor } from '../../supabase/functions/_shared/competitors/crawl.ts';
import { ownSiteTarget } from '../../supabase/functions/_shared/competitors/target.ts';
import type { AnalysisInputs, CompetitorInput, Relevance } from '../../supabase/functions/_shared/competitors/analysis/types.ts';
import { fakeSite, type FakeRoute, sitemapXml } from './competitor-site.ts';

// SYNTHETIC websites on reserved .example domains, read by the real crawler through the fake transport. They are used by
// the unit tests and by the labelled validation organization (scripts/competitors-local.ts); no such company exists.

export const OWN_DOMAIN = 'harbour-pixel.example';
export const RIVAL_A = 'lattice-forge.example';
export const RIVAL_B = 'quill-copper.example';
export const RIVAL_LOW = 'pine-street-bakery.example';
export const RIVAL_BLOCKED = 'closed-door-labs.example';

export const BUSINESS = {
  industry: 'Software Development and IT Services', productsServices: ['Mobile App Development', 'Web Development', 'UI/UX Design', 'AI Solutions'],
  targetLocations: ['Bengaluru', 'UAE'], targetAudience: 'Startup founders, healthcare teams and small businesses',
};

type Page = { path: string; title: string; description?: string; h1: string; lead?: string; h2?: string[]; faq?: string[]; words?: number; types?: Record<string, unknown>[]; links?: string[]; head?: string };

const FILLER = 'We plan the work with you, agree what success means, build it in small steps and show you the result every week before we continue. ';
const filler = (words: number) => FILLER.repeat(Math.ceil(words / 24)).split(' ').slice(0, words).join(' ');

function html(origin: string, page: Page): string {
  const types = (page.types ?? []).map((data) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...data })}</script>`).join('');
  return `<!doctype html><html lang="en"><head><title>${page.title}</title>${page.description ? `<meta name="description" content="${page.description}">` : ''}`
    + `<link rel="canonical" href="${origin}${page.path}">${page.head ?? ''}${types}</head><body><nav>${(page.links ?? []).map((path) => `<a href="${path}">Page ${path}</a>`).join('')}</nav><main>`
    + `<h1>${page.h1}</h1><p>${page.lead ?? 'This page explains what we do and how we can help you with the next step of your project.'}</p>`
    + (page.h2 ?? []).map((text) => `<h2>${text}</h2><p>${filler(page.words ?? 20)}</p>`).join('')
    + (page.faq?.length ? `<section><h2>Frequently asked questions</h2>${page.faq.map((text) => `<h3>${text}</h3><p>${filler(20)}</p>`).join('')}</section>` : '')
    + '</main><footer><p>Contact us</p></footer></body></html>';
}

function routes(domain: string, pages: Page[]): Record<string, FakeRoute> {
  const origin = `https://${domain}`;
  return {
    [`${origin}/robots.txt`]: { body: `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`, contentType: 'text/plain' },
    [`${origin}/sitemap.xml`]: { body: sitemapXml(...pages.map((page) => `${origin}${page.path}`)), contentType: 'application/xml' },
    ...Object.fromEntries(pages.map((page) => [`${origin}${page.path}`, { body: html(origin, page) }])),
  };
}

const organization = (name: string, city: string) => ({ '@type': 'Organization', name, address: { '@type': 'PostalAddress', addressLocality: city } });

const own: Page[] = [
  { path: '/', title: 'Harbour Pixel | Ideas into products', h1: 'Ideas into products', lead: 'A small team that turns early ideas into things people can use every day.', h2: ['Mobile app development on request', 'Why clients come back'], links: ['/web-development', '/about', '/contact'] },
  { path: '/web-development', title: 'Web Development | Harbour Pixel', description: 'Websites built to be fast and easy to edit.', h1: 'Web Development', h2: ['What you get'], links: ['/'] },
  { path: '/ui-ux-design', title: 'UI/UX Design | Harbour Pixel', description: 'Interfaces people understand.', h1: 'UI/UX Design', h2: ['Research first', 'Prototypes you can click'], links: ['/'] },
  { path: '/about', title: 'About Harbour Pixel', h1: 'About us', h2: ['Our team'], links: ['/'] },
  { path: '/contact', title: 'Contact Harbour Pixel', h1: 'Contact', links: ['/'] },
];

const rivalA = (version: 1 | 2): Page[] => [
  { path: '/', title: version === 1 ? 'Lattice Forge | Mobile App Development in Bengaluru' : 'Lattice Forge | Mobile and AI Product Studio in Bengaluru',
    description: version === 1 ? 'Mobile app development for startups in Bengaluru.' : 'Mobile apps and AI solutions for startups in Bengaluru.',
    h1: version === 1 ? 'Mobile app development for startups' : 'Mobile apps and AI products for startups', lead: 'We design and build mobile products for startups in Bengaluru, from the first sketch to the app store.',
    h2: ['Launch in weeks, not quarters', 'Trusted by 40 clients', 'What our clients say'], types: [organization('Lattice Forge', 'Bengaluru')],
    links: ['/services/mobile-app-development', '/services/web-development', '/services/ai-solutions', '/pricing', ...(version === 2 ? ['/services/app-modernisation'] : [])] },
  { path: '/services/mobile-app-development', title: 'Mobile App Development Services | Lattice Forge', description: 'iOS and Android apps for startups.', h1: 'Mobile App Development', words: 90,
    h2: ['Discovery workshop', 'iOS and Android builds', 'App store launch'], faq: ['How much does mobile app development cost?', 'How long does it take to build a mobile app?', 'Do you support the app after launch?'],
    types: [{ '@type': 'Service', name: 'Mobile App Development' }], links: ['/', '/pricing'] },
  { path: '/services/web-development', title: 'Web Development Company | Lattice Forge', description: 'Web development for growing companies.', h1: 'Web Development', words: 120,
    h2: ['Content migration', 'Accessibility checks', 'Performance budgets', 'Hosting and maintenance'], links: ['/'] },
  { path: '/services/ai-solutions', title: 'AI Solutions for Startups | Lattice Forge', description: 'Practical AI features for products.', h1: 'AI Solutions', words: 60, h2: ['Document search', 'Support assistants'], links: ['/'] },
  ...(version === 2 ? [{ path: '/services/app-modernisation', title: 'Legacy App Modernisation | Lattice Forge', description: 'Move an old app to a current platform.', h1: 'Legacy App Modernisation', h2: ['Audit of the old code'], links: ['/'] }] : []),
  { path: '/pricing', title: 'Pricing | Lattice Forge', description: 'How we price projects.', h1: 'How we price projects', h2: ['Fixed-price discovery'], faq: ['What is included in the fixed price?'], links: ['/'] },
  ...(version === 1 ? [{ path: '/our-process', title: 'Our process | Lattice Forge', h1: 'How we work', h2: ['Week one'], links: ['/'] }] : []),
  { path: '/case-studies/clinic-app', title: 'Clinic booking app | Lattice Forge', h1: 'A booking app for a clinic', h2: ['The problem', 'The result'], links: ['/'] },
];

const rivalB: Page[] = [
  { path: '/', title: 'Quill Copper | App studio in the UAE', description: 'Apps and AI solutions for healthcare in the UAE.', h1: 'Apps for healthcare teams in the UAE', lead: 'We build mobile apps and AI solutions for clinics and hospitals across the UAE.',
    h2: ['Private by design', 'ISO 27001 certified'], types: [organization('Quill Copper', 'Dubai'), { '@type': 'WebSite', name: 'Quill Copper' }], links: ['/services/mobile-apps', '/services/ai', '/industries/healthcare'] },
  { path: '/services/mobile-apps', title: 'Mobile app development for clinics | Quill Copper', h1: 'Mobile App Development for clinics', words: 70, h2: ['Patient apps', 'Staff apps'], faq: ['How much does a mobile app development project cost?', 'Is patient data stored in the UAE?'], links: ['/'] },
  { path: '/services/ai', title: 'AI solutions for healthcare | Quill Copper', h1: 'AI solutions for healthcare', words: 60, h2: ['Triage support'], links: ['/'] },
  { path: '/services/app-maintenance', title: 'App Maintenance | Quill Copper', h1: 'App Maintenance', h2: ['Monthly updates'], links: ['/'] },
  { path: '/services/furniture-rental', title: 'Furniture Rental | Quill Copper', h1: 'Furniture Rental', h2: ['Desks and chairs'], links: ['/'] },
  { path: '/industries/healthcare', title: 'Healthcare | Quill Copper', h1: 'Software for healthcare teams', h2: ['Clinics'], links: ['/'] },
  { path: '/case-studies/hospital', title: 'Hospital rota app | Quill Copper', h1: 'A rota app for a hospital', h2: ['The result'], links: ['/'] },
];

const bakery: Page[] = [
  { path: '/', title: 'Pine Street Bakery | Fresh bread', h1: 'Fresh bread every morning', h2: ['Order a cake'], links: ['/services/wedding-cakes'] },
  { path: '/services/wedding-cakes', title: 'Wedding Cakes | Pine Street Bakery', h1: 'Wedding Cakes', h2: ['Tasting sessions'], faq: ['How long before the wedding should I order?'], links: ['/'] },
];

const SITES: Record<string, (version: 1 | 2) => Record<string, FakeRoute>> = {
  [OWN_DOMAIN]: () => routes(OWN_DOMAIN, own),
  [RIVAL_A]: (version) => ({ ...routes(RIVAL_A, rivalA(version)), ...(version === 2 ? { [`https://${RIVAL_A}/our-process`]: { status: 404, body: 'gone' } } : {}) }),
  [RIVAL_B]: () => routes(RIVAL_B, rivalB),
  [RIVAL_LOW]: () => routes(RIVAL_LOW, bakery),
  [RIVAL_BLOCKED]: () => ({ [`https://${RIVAL_BLOCKED}/robots.txt`]: { body: 'User-agent: *\nDisallow: /\n', contentType: 'text/plain' } }),
};

export function scenarioSite(domain: string, version: 1 | 2 = 1, at?: number) {
  if (!SITES[domain]) throw new Error(`No synthetic site for ${domain}`);
  return fakeSite(SITES[domain](version), at);
}

/** The real crawler over a synthetic site. `at` moves the virtual clock so snapshots carry plausible times. */
export async function crawlScenario(domain: string, version: 1 | 2 = 1, at = Date.UTC(2026, 11, 1, 9)) {
  const target = ownSiteTarget(`https://${domain}/`);
  if (!target) throw new Error(`No synthetic site for ${domain}`);
  const fake = scenarioSite(domain, version, at);
  return crawlCompetitor(target, { fetcher: fake.fetcher, clock: fake.clock, offerings: BUSINESS.productsServices });
}

export async function scenarioCompetitor(id: string, domain: string, relevance: Relevance, version: 1 | 2 = 1): Promise<CompetitorInput> {
  const snapshot = await crawlScenario(domain, version);
  const usable = snapshot.pages.some((page) => page.outcome === 'ok');
  return { id, domain, name: null, relevance, snapshot: usable ? snapshot : null, crawledAt: snapshot.finished_at, lastFailed: !usable };
}

export async function scenarioInputs(change: Partial<AnalysisInputs> = {}): Promise<AnalysisInputs> {
  const ownSnapshot = await crawlScenario(OWN_DOMAIN);
  return {
    project: { domain: OWN_DOMAIN, name: 'Harbour Pixel', verified: true }, business: BUSINESS,
    own: { snapshot: ownSnapshot, crawledAt: ownSnapshot.finished_at }, audit: null,
    competitors: [await scenarioCompetitor('a', RIVAL_A, 'high'), await scenarioCompetitor('b', RIVAL_B, 'medium')],
    queries: [], savedKeywords: [], ...change,
  };
}
