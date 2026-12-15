// Word matching for the competitor comparison: the stems of seo/insights/text.ts plus two small fixed lists, so
// "Website Development Services" and "Web development" are one topic. English only, like the rest of the text rules.
import { brandFromDomain, normalizeText, significantStems } from '../../seo/insights/text.ts';

const ALIASES: Record<string, string> = { website: 'web', site: 'web', application: 'app', ecommerce: 'commerce', optimisation: 'optimization' };
/** Words that name no topic on their own; they are ignored when another word remains. */
const GENERIC = new Set(['service', 'solution', 'company', 'agency', 'provider', 'expert', 'professional', 'best', 'top', 'leading', 'custom',
  'our', 'firm', 'consulting', 'business', 'inc', 'llc', 'ltd', 'offer', 'what', 'overview', 'studio']);

const alias = (stem: string) => ALIASES[stem] ?? stem;

/** Every topical stem of a text, generic words included. */
export function allStems(...values: (string | null | undefined)[]): Set<string> {
  return new Set(values.flatMap((value) => (value ? significantStems(value).map(alias) : [])));
}

/** The stems that identify a topic: generic words are dropped unless nothing else is left. */
export function topicStems(value: string): string[] {
  const stems = [...allStems(value)];
  const specific = stems.filter((stem) => !GENERIC.has(stem));
  return specific.length > 0 ? specific : stems;
}

export const isGenericTopic = (value: string) => [...allStems(value)].every((stem) => GENERIC.has(stem));

export function hasAll(haystack: Set<string>, wanted: string[]): boolean {
  return wanted.length > 0 && wanted.every((stem) => haystack.has(stem));
}

/** The share of wanted stems present (0 to 1); used only against fixed thresholds, never shown. */
export function share(haystack: Set<string>, wanted: string[]): number {
  return wanted.length === 0 ? 0 : wanted.filter((stem) => haystack.has(stem)).length / wanted.length;
}

/** Shared stems over all stems of two topics. */
export function similarity(a: string[], b: string[]): number {
  const union = new Set([...a, ...b]);
  return union.size === 0 ? 0 : a.filter((stem) => b.includes(stem)).length / union.size;
}

/** A stable identifier part: the sorted topic stems, or a checksum when they hold no Latin letters or digits. */
export function slug(value: string): string {
  const text = [...new Set(topicStems(value))].sort().join('-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 70);
  if (text) return text;
  let hash = 5381;
  for (const char of value) hash = ((hash * 33) ^ (char.codePointAt(0) ?? 0)) >>> 0;
  return `x${hash.toString(36)}`;
}

/** Names a website uses for itself, normalized, longest first: its domain label and the names it declares. */
export function brandTerms(domain: string, names: string[]): string[] {
  const label = domain.split('.')[0].replace(/[^a-z0-9]/gi, '').toLowerCase();
  const terms = [brandFromDomain(domain), label, ...names.map(normalizeText)].filter((term) => term.length >= 3 && !isGenericTopic(term));
  return [...new Set(terms)].sort((a, b) => b.length - a.length);
}

export function mentionsBrand(text: string, brands: string[]): boolean {
  const normalized = ` ${normalizeText(text)} `;
  const joined = normalized.replace(/ /g, '');
  return brands.some((brand) => normalized.includes(` ${brand} `) || (brand.length >= 6 && joined.includes(brand.replace(/ /g, ''))));
}

/** The topic part of a page heading or title: the first segment without the site's own name, 2 to 9 words or one long word. */
export function topicLabel(h1: string | null, title: string | null, brands: string[]): string | null {
  const candidates = [h1, ...(title ?? '').split(/\s+[|–—:·-]\s+|\s*\|\s*/)];
  for (const raw of candidates) {
    const text = raw?.replace(/\s+/g, ' ').trim();
    if (!text || text.endsWith('?') || mentionsBrand(text, brands)) continue;
    const words = normalizeText(text).split(' ');
    if (words.length > 7 || text.length > 70 || isGenericTopic(text) || topicStems(text).length === 0) continue;
    if (words.length === 1 && words[0].length < 4) continue;
    return text;
  }
  return null;
}
