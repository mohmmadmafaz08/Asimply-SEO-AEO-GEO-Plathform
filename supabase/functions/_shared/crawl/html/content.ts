import { attr, type Element, type ParsedDocument, textOf } from './document.ts';

// Main-content text (the <main> landmark, or the body without header/nav/aside/footer), its
// statistics, an exact hash and a 64-bit SimHash over word 3-shingles for near-duplicates.
// The text itself is never stored.

export type ContentObservation = {
  wordCount: number;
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

const MAX_TEXT = 1_000_000;
const WORD = /[\p{L}\p{N}]/u;

function words(text: string): string[] {
  return text.toLowerCase().normalize('NFKC').split(/\s+/).filter((word) => WORD.test(word));
}

function mainText(document: ParsedDocument): string {
  const main = document.elements.find(({ element }) => element.tagName === 'main' || attr(element, 'role') === 'main');
  if (main) return textOf(main.element, MAX_TEXT);
  if (!document.body) return '';
  const parts: string[] = [];
  const outside = new Set(['header', 'nav', 'aside', 'footer']);
  for (const child of document.body.childNodes) {
    if (child.nodeName === '#text') parts.push((child as unknown as { value: string }).value);
    else if ('tagName' in child && !outside.has((child as Element).tagName)) parts.push(textOf(child as Element, MAX_TEXT));
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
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
  const tokens = words(mainText(document));
  const count = (tags: string[]) => document.elements.filter(({ element }) => tags.includes(element.tagName)).length;
  const landmarkCount = (tag: string, role: string) =>
    document.elements.filter(({ element }) => element.tagName === tag || attr(element, 'role') === role).length;
  return {
    wordCount: tokens.length,
    contentHash: tokens.length ? await sha256Hex(tokens.join(' ')) : null,
    simhash: simhash(tokens),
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
