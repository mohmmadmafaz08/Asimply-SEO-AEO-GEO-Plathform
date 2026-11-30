import { normalizeUrl } from '../url-normalize.ts';
import { attr, descendants, type ParsedDocument, textOf } from './document.ts';

// Head signals, read from the document's own <head> only. Values are whitespace-collapsed and
// length-capped to the database limits; a capped field is listed in truncatedFields.

export type HeadSignals = {
  title: string | null;
  titleCount: number;
  metaDescription: string | null;
  metaDescriptionCount: number;
  metaRobots: string | null;
  metaGooglebot: string | null;
  /** Distinct canonical targets (absolute, as declared), in order. */
  canonicals: string[];
  canonicalInvalid: number;
  hreflang: Array<{ hreflang: string; href: string }>;
  hreflangInvalid: number;
  social: Record<string, string>;
  socialInvalidUrls: number;
  lang: string | null;
  baseUrl: string;
  truncatedFields: string[];
};

const SOCIAL_KEYS = new Set(['og:title', 'og:description', 'og:image', 'og:url', 'og:type', 'og:site_name', 'og:locale',
  'twitter:card', 'twitter:title', 'twitter:description', 'twitter:image', 'twitter:site', 'twitter:creator']);
const SOCIAL_URL_KEYS = new Set(['og:image', 'og:url', 'twitter:image']);
const HREFLANG = /^(x-default|[a-z]{2,3}(-[a-z0-9]{2,8})*)$/i;
const LIMITS = { title: 1000, metaDescription: 2000, robots: 500, social: 500, hreflang: 200, lang: 35 };

const collapse = (value: string | null) => value?.replace(/\s+/g, ' ').trim() || null;

function relTokens(value: string | null): string[] {
  return (value ?? '').toLowerCase().split(/\s+/).filter(Boolean);
}

export function canonicalKind(canonicals: string[], invalid: number, pageUrl: string): 'missing' | 'self' | 'other' | 'multiple' | 'invalid' {
  const distinct = [...new Set(canonicals.map((url) => {
    const normalized = normalizeUrl(url);
    return normalized.ok ? normalized.normalizedUrl : url;
  }))];
  if (distinct.length > 1) return 'multiple';
  if (distinct.length === 1) {
    const page = normalizeUrl(pageUrl);
    return page.ok && page.normalizedUrl === distinct[0] ? 'self' : 'other';
  }
  return invalid > 0 ? 'invalid' : 'missing';
}

export function extractHead(document: ParsedDocument): HeadSignals {
  const elements = document.head ? descendants(document.head) : [];
  const truncatedFields: string[] = [];
  const cap = (field: string, value: string | null, limit: number) => {
    if (value && value.length > limit) {
      truncatedFields.push(field);
      return value.slice(0, limit);
    }
    return value;
  };
  const metaContents = (name: string) => elements
    .filter((element) => element.tagName === 'meta' && attr(element, 'name')?.trim().toLowerCase() === name)
    .map((element) => collapse(attr(element, 'content')))
    .filter((value): value is string => value !== null);

  const titles = elements.filter((element) => element.tagName === 'title');
  const descriptions = metaContents('description');
  const robots = metaContents('robots');
  const googlebot = metaContents('googlebot');

  const canonicals: string[] = [];
  const seenCanonicals = new Set<string>();
  let canonicalInvalid = 0;
  const hreflang: HeadSignals['hreflang'] = [];
  let hreflangInvalid = 0;
  for (const link of elements.filter((element) => element.tagName === 'link')) {
    const rel = relTokens(attr(link, 'rel'));
    const href = attr(link, 'href');
    if (rel.includes('canonical')) {
      const resolved = href === null ? null : normalizeUrl(href, document.baseUrl);
      if (!resolved?.ok) canonicalInvalid += 1;
      else if (!seenCanonicals.has(resolved.normalizedUrl)) {
        seenCanonicals.add(resolved.normalizedUrl);
        canonicals.push(resolved.url);
      }
    }
    if (rel.includes('alternate') && link.attrs.some((attribute) => attribute.name === 'hreflang')) {
      const code = attr(link, 'hreflang')?.trim() ?? '';
      const resolved = href === null ? null : normalizeUrl(href, document.baseUrl);
      if (!HREFLANG.test(code) || !resolved?.ok) hreflangInvalid += 1;
      else if (hreflang.length < LIMITS.hreflang) hreflang.push({ hreflang: code.toLowerCase(), href: resolved.url });
      else if (!truncatedFields.includes('hreflang')) truncatedFields.push('hreflang');
    }
  }

  const social: Record<string, string> = {};
  let socialInvalidUrls = 0;
  for (const meta of elements.filter((element) => element.tagName === 'meta')) {
    const key = (attr(meta, 'property') ?? attr(meta, 'name'))?.trim().toLowerCase();
    const content = collapse(attr(meta, 'content'));
    if (!key || !SOCIAL_KEYS.has(key) || content === null || key in social) continue;
    if (SOCIAL_URL_KEYS.has(key)) {
      const resolved = normalizeUrl(content, document.baseUrl);
      if (!resolved.ok) {
        socialInvalidUrls += 1;
        continue;
      }
      social[key] = resolved.url;
    } else {
      social[key] = cap(key, content, LIMITS.social) as string;
    }
  }

  return {
    title: cap('title', titles[0] ? collapse(textOf(titles[0])) : null, LIMITS.title),
    titleCount: titles.length,
    metaDescription: cap('meta_description', descriptions[0] ?? null, LIMITS.metaDescription),
    metaDescriptionCount: descriptions.length,
    metaRobots: cap('meta_robots', robots.length ? robots.join(', ') : null, LIMITS.robots),
    metaGooglebot: cap('meta_googlebot', googlebot.length ? googlebot.join(', ') : null, LIMITS.robots),
    canonicals,
    canonicalInvalid,
    hreflang,
    hreflangInvalid,
    social,
    socialInvalidUrls,
    lang: cap('lang', document.lang, LIMITS.lang),
    baseUrl: document.baseUrl,
    truncatedFields,
  };
}
