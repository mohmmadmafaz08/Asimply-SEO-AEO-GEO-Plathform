// What a public page is likely to be, from its URL path alone (fixed word lists, English). Used to pick competitor
// pages deterministically and to pair comparable pages; never a statement about the page's content.

export const PAGE_KINDS = ['homepage', 'service', 'pricing', 'about', 'case_study', 'faq', 'industry', 'process', 'comparison', 'contact',
  'location', 'article', 'other'] as const;
export type PageKind = typeof PAGE_KINDS[number];

const SERVICE = new Set(['service', 'services', 'product', 'products', 'solution', 'solutions', 'offering', 'offerings',
  'features', 'treatments', 'menu', 'courses']);
const PRICING = new Set(['pricing', 'prices', 'price', 'plans', 'cost', 'costs', 'packages', 'rates']);
const CASE_STUDY = new Set(['case', 'portfolio', 'work', 'works', 'projects', 'clients', 'customers', 'testimonials', 'reviews', 'stories']);
const INDUSTRY = new Set(['industry', 'industries', 'sectors', 'verticals']);
const PROCESS = new Set(['process', 'approach', 'methodology', 'works']);
const COMPARISON = new Set(['vs', 'versus', 'compare', 'comparison', 'alternative', 'alternatives']);
const CONTACT = new Set(['contact', 'quote', 'consultation']);
const LOCATION = new Set(['locations', 'location', 'branches', 'areas']);
const ARTICLE = new Set(['blog', 'blogs', 'news', 'insights', 'guides', 'guide', 'articles', 'article', 'resources']);
const ABOUT = new Set(['about', 'company', 'team', 'story', 'who', 'mission', 'history']);
const FAQ = new Set(['faq', 'faqs', 'questions', 'help', 'support']);
/** Whole path segments for sign-in, account, cart and admin areas: never requested (no authenticated content). */
const PRIVATE_SEGMENTS = new Set(['login', 'log-in', 'logout', 'signin', 'sign-in', 'signup', 'sign-up', 'register',
  'account', 'accounts', 'my-account', 'cart', 'basket', 'checkout', 'admin', 'administrator', 'dashboard', 'portal',
  'auth', 'oauth', 'password', 'reset-password', 'lost-password', 'wishlist', 'orders', 'user', 'users', 'members']);
/** Whole path segments for listings and utilities: requested only after every other candidate. */
const LISTING_SEGMENTS = new Set(['tag', 'tags', 'category', 'categories', 'author', 'authors', 'feed', 'search', 'page',
  'archive', 'archives', 'attachment']);
/** Words of legal boilerplate pages, also requested last. */
const LEGAL_WORDS = new Set(['privacy', 'terms', 'cookie', 'cookies', 'legal', 'policy', 'gdpr', 'disclaimer', 'imprint']);

const segments = (path: string) =>
  path.toLowerCase().split('/').filter(Boolean).map((segment) => segment.replace(/\.(php|aspx?|jsp|html?)$/, ''));
const words = (path: string) => path.toLowerCase().split(/[/\-_.]+/).filter(Boolean);

export function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
}

export function isPrivatePath(path: string): boolean {
  return segments(path).some((segment) => PRIVATE_SEGMENTS.has(segment) || segment.startsWith('wp-'));
}

export function isLowValuePath(path: string): boolean {
  return segments(path).some((segment) => LISTING_SEGMENTS.has(segment)) || words(path).some((word) => LEGAL_WORDS.has(word));
}

/** A short address that is about the subject ("/pricing", "/web-design-cost"), not a long title that contains the word. */
const names = (parts: string[], set: Set<string>) => parts.some((part) => {
  const list = words(part);
  return list.length <= 3 && list.some((word) => set.has(word));
});

export function pageKind(url: string): PageKind {
  const path = pathOf(url);
  if (path === '' || path === '/') return 'homepage';
  const list = words(path);
  const parts = segments(path);
  const has = (set: Set<string>) => list.some((word) => set.has(word));
  // An article section first: "/blog/web-design-cost" is an article about cost, not a price page.
  if (ARTICLE.has(list[0])) return 'article';
  if (parts.length > 1 && CASE_STUDY.has(words(parts[0])[0])) return 'case_study';
  // Inside a service section the section decides: "/services/cost-optimization" is a service, "/services/pricing" is not.
  const last = parts[parts.length - 1];
  if (parts.length > 1 && SERVICE.has(parts[0]) && !PRICING.has(last) && !COMPARISON.has(last) && !FAQ.has(last)) return 'service';
  if (has(COMPARISON)) return 'comparison';
  if (names(parts, PRICING)) return 'pricing';
  if (names(parts, FAQ)) return 'faq';
  if (list.includes('how') && list.includes('works')) return 'process';
  if (has(SERVICE)) return 'service';
  if (has(CASE_STUDY)) return 'case_study';
  if (has(INDUSTRY)) return 'industry';
  if (has(PROCESS)) return 'process';
  if (has(CONTACT)) return 'contact';
  if (has(LOCATION)) return 'location';
  if (has(ABOUT)) return 'about';
  return has(ARTICLE) ? 'article' : 'other';
}
