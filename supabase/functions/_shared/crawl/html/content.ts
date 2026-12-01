import { ancestorMatcher, attr, collectText, type Element, isElement, type ParsedDocument, SECTIONING_TAGS, type TextFilter } from './document.ts';

// Main-content text, its statistics, an exact hash and a 64-bit SimHash over word 3-shingles for
// near-duplicates. The text itself is never stored.
//
// Content region (deterministic):
//  1. the first eligible <main> or role="main" element (see contentRegion) whose text has words;
//  2. otherwise the <body>.
// Inside the region these subtrees are not content: script, style, template, noscript and
// Firecrawl-inlined frames (always); hidden elements (see isHidden); nav, aside and role
// navigation/complementary/banner/contentinfo; header and footer that are page chrome (not inside
// article, aside, main, nav or section); form option lists (select, datalist); and embedded
// non-text media (svg, canvas, iframe, object, embed).
// Paragraph, list, table, form and image counts are taken over the same region.
// Fingerprints are produced only from complete observations: not when the text was capped at
// MAX_CONTENT_CHARS, and not when the document was cut at the node or depth limit.

export type ContentObservation = {
  wordCount: number;
  /** The text reached MAX_CONTENT_CHARS; wordCount is then a lower bound. */
  textTruncated: boolean;
  contentHash: string | null;
  /** Signed 64-bit integer as a decimal string (fits Postgres bigint). */
  simhash: string | null;
  paragraphs: number;
  lists: number;
  listItems: number;
  tables: number;
  forms: number;
  images: number;
  landmarks: Record<'header' | 'nav' | 'main' | 'aside' | 'footer', number>;
};

/**
 * Characters of main-content text read per page. Longer content is truncated: the word count is a
 * lower bound and no fingerprint is produced, so a prefix can never pass for the whole page.
 */
export const MAX_CONTENT_CHARS = 1_000_000;
const WORD = /[\p{L}\p{N}]/u;

function words(text: string): string[] {
  return text.toLowerCase().normalize('NFKC').split(/\s+/).filter((word) => WORD.test(word));
}

const NOT_CONTENT_TAGS = new Set(['nav', 'aside', 'select', 'datalist', 'svg', 'canvas', 'iframe', 'object', 'embed']);
const NOT_CONTENT_ROLES = new Set(['navigation', 'complementary', 'banner', 'contentinfo']);

const role = (element: Element) => attr(element, 'role')?.trim().toLowerCase() ?? null;

/**
 * Static visibility policy (markup only; CSS, scripts and computed styles are not evaluated):
 * an element with the `hidden` attribute is not presented, except hidden="until-found", which
 * browsers reveal for find-in-page and fragment navigation. aria-hidden is not a visibility signal
 * (the text is still shown to sighted readers) and is kept.
 */
export function isHidden(element: Element): boolean {
  const hidden = attr(element, 'hidden');
  return hidden !== null && hidden.trim().toLowerCase() !== 'until-found';
}

/** Subtrees that are not main content (see the region rules above). */
export const notContent: TextFilter = (element, sectioned) => {
  if (isHidden(element) || NOT_CONTENT_TAGS.has(element.tagName)) return true;
  const elementRole = role(element);
  if (elementRole && NOT_CONTENT_ROLES.has(elementRole)) return true;
  return (element.tagName === 'header' || element.tagName === 'footer') && !sectioned;
};

type Region = { root: Element; text: string; truncated: boolean };

/**
 * The content region: the first eligible <main>/role="main" whose text has words, else the body.
 * A main is eligible when neither it nor an ancestor is hidden, and no ancestor is excluded
 * chrome (nav, aside, landmark roles, page-level header or footer).
 */
function contentRegion(document: ParsedDocument): Region | null {
  const excludedAncestor = ancestorMatcher((node) => notContent(node, false), () => false);
  for (const { element } of document.elements) {
    if (element.tagName !== 'main' && role(element) !== 'main') continue;
    const parent = element.parentNode;
    if (isHidden(element) || (parent && isElement(parent) && excludedAncestor(parent))) continue;
    const { text, truncated } = collectText(element, MAX_CONTENT_CHARS, notContent);
    if (WORD.test(text)) return { root: element, text, truncated };
  }
  if (!document.body) return null;
  return { root: document.body, ...collectText(document.body, MAX_CONTENT_CHARS, notContent) };
}

/** Elements of the content region, after the same exclusions as its text. */
function regionElements(document: ParsedDocument, root: Element): Element[] {
  const inRegion = new Set<Element>([root]);
  const sectioned = new Map<Element, boolean>([[root, SECTIONING_TAGS.has(root.tagName)]]);
  const out: Element[] = [];
  for (const { element } of document.elements) {
    const parent = element.parentNode as Element | null;
    if (!parent || !inRegion.has(parent)) continue;
    const parentSectioned = sectioned.get(parent) ?? false;
    if (notContent(element, parentSectioned)) continue;
    inRegion.add(element);
    sectioned.set(element, parentSectioned || SECTIONING_TAGS.has(element.tagName));
    out.push(element);
  }
  return out;
}

// FNV-1a, 64-bit.
function fnv64(value: string): bigint {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(value)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash;
}

export function simhash(tokens: string[]): string | null {
  if (tokens.length === 0) return null;
  const shingles = new Set<string>();
  if (tokens.length < 3) shingles.add(tokens.join(' '));
  for (let i = 0; i + 3 <= tokens.length; i += 1) shingles.add(tokens.slice(i, i + 3).join(' '));
  const weights = new Array<number>(64).fill(0);
  for (const shingle of shingles) {
    const hash = fnv64(shingle);
    for (let bit = 0; bit < 64; bit += 1) weights[bit] += (hash >> BigInt(bit)) & 1n ? 1 : -1;
  }
  let value = 0n;
  for (let bit = 0; bit < 64; bit += 1) if (weights[bit] > 0) value |= 1n << BigInt(bit);
  return BigInt.asIntN(64, value).toString();
}

export function hammingDistance(a: string | null, b: string | null): number {
  if (a === null || b === null) return 64;
  let diff = BigInt.asUintN(64, BigInt(a) ^ BigInt(b));
  let count = 0;
  while (diff) {
    count += Number(diff & 1n);
    diff >>= 1n;
  }
  return count;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function extractContent(document: ParsedDocument): Promise<ContentObservation> {
  const region = contentRegion(document);
  const tokens = words(region?.text ?? '');
  const elements = region ? regionElements(document, region.root) : [];
  const count = (tags: string[]) => elements.filter((element) => tags.includes(element.tagName)).length;
  const landmarkCount = (tag: string, landmarkRole: string) =>
    document.elements.filter(({ element }) => element.tagName === tag || role(element) === landmarkRole).length;
  const textTruncated = region?.truncated ?? false;
  const complete = !textTruncated && !document.depthLimitReached;
  return {
    wordCount: tokens.length,
    textTruncated,
    contentHash: complete && tokens.length ? await sha256Hex(tokens.join(' ')) : null,
    simhash: complete ? simhash(tokens) : null,
    paragraphs: count(['p']),
    lists: count(['ul', 'ol']),
    listItems: count(['li']),
    tables: count(['table']),
    forms: count(['form']),
    images: count(['img']),
    landmarks: {
      header: landmarkCount('header', 'banner'), nav: landmarkCount('nav', 'navigation'), main: landmarkCount('main', 'main'),
      aside: landmarkCount('aside', 'complementary'), footer: landmarkCount('footer', 'contentinfo'),
    },
  };
}
