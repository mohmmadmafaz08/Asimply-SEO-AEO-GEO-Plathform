import { XMLParser, XMLValidator } from 'fast-xml-parser';

// Sitemap and sitemap-index parsing. Hostile input is expected: gzip bombs are cut at the
// decompressed limit, any DTD or entity declaration is refused before parsing, and the parser
// runs with entity processing off. Only the five predefined XML escapes and numeric character
// references are decoded, by hand, so nothing can expand.

export type SitemapErrorCode =
  | 'SITEMAP_TOO_LARGE'
  | 'SITEMAP_GZIP_INVALID'
  | 'SITEMAP_UNSAFE_XML'
  | 'SITEMAP_INVALID_XML'
  | 'SITEMAP_UNKNOWN_ROOT';

export type SitemapParseResult =
  | { ok: true; kind: 'urlset' | 'sitemapindex'; locs: string[]; truncated: boolean }
  | { ok: false; errorCode: SitemapErrorCode };

export type SitemapParseLimits = { maxBytes: number; maxUrlsPerFile: number };

class SitemapLimitError extends Error {}

async function gunzipBounded(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  // The copy gives Blob a plain ArrayBuffer-backed view (the input may be a shared buffer).
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new SitemapLimitError();
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

const XML_ESCAPES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeXmlText(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
    if (entity[0] !== '#') return XML_ESCAPES[entity];
    const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

// Sitemaps nest about five levels (urlset > url > image:image > image:loc). Deep nesting
// is refused before parsing so it cannot exhaust the parser's stack.
const MAX_XML_DEPTH = 16;

function exceedsDepth(xml: string): boolean {
  let depth = 0;
  for (const match of xml.matchAll(/<(\/?)[A-Za-z_][^>]*?(\/?)>/g)) {
    if (match[1]) depth -= 1;
    else if (!match[2]) depth += 1;
    if (depth > MAX_XML_DEPTH) return true;
  }
  return false;
}

const parser = new XMLParser({
  processEntities: false,
  htmlEntities: false,
  ignoreAttributes: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => name === 'url' || name === 'sitemap',
});

function locsOf(entries: unknown): string[] {
  if (!Array.isArray(entries)) return [];
  return entries
    .map((entry) => (entry && typeof entry === 'object' ? (entry as Record<string, unknown>).loc : undefined))
    .filter((loc): loc is string => typeof loc === 'string')
    .map((loc) => decodeXmlText(loc).trim())
    .filter((loc) => loc.length > 0);
}

export async function parseSitemap(bytes: Uint8Array, limits: SitemapParseLimits): Promise<SitemapParseResult> {
  let xmlBytes = bytes;
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      xmlBytes = await gunzipBounded(bytes, limits.maxBytes);
    } catch (error) {
      return { ok: false, errorCode: error instanceof SitemapLimitError ? 'SITEMAP_TOO_LARGE' : 'SITEMAP_GZIP_INVALID' };
    }
  }
  if (xmlBytes.byteLength > limits.maxBytes) return { ok: false, errorCode: 'SITEMAP_TOO_LARGE' };

  const xml = new TextDecoder().decode(xmlBytes).replace(/^﻿/, '');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return { ok: false, errorCode: 'SITEMAP_UNSAFE_XML' };
  if (exceedsDepth(xml)) return { ok: false, errorCode: 'SITEMAP_INVALID_XML' };

  let document: Record<string, unknown>;
  try {
    if (XMLValidator.validate(xml) !== true) return { ok: false, errorCode: 'SITEMAP_INVALID_XML' };
    document = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return { ok: false, errorCode: 'SITEMAP_INVALID_XML' };
  }

  const root = (key: string) => {
    const value = document[key];
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : value === '' ? {} : undefined;
  };
  const urlset = root('urlset');
  const index = root('sitemapindex');
  if (!urlset && !index) return { ok: false, errorCode: 'SITEMAP_UNKNOWN_ROOT' };

  const locs = urlset ? locsOf(urlset.url) : locsOf(index?.sitemap);
  return {
    ok: true,
    kind: urlset ? 'urlset' : 'sitemapindex',
    locs: locs.slice(0, limits.maxUrlsPerFile),
    truncated: locs.length > limits.maxUrlsPerFile,
  };
}
