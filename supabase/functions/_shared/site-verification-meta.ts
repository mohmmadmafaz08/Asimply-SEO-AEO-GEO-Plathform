export const SITE_VERIFICATION_META_NAME = 'asimply-site-verification';

export type MetaTokenCheck = 'matched' | 'mismatch' | 'missing';

// Elements whose contents are raw text: a "<meta" inside them is not a tag.
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'template', 'noscript', 'textarea', 'title', 'xmp']);
const ATTRIBUTE = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity;
  });
}

// Finds the end of a start tag, skipping '>' characters inside quoted attribute values.
function findTagEnd(html: string, from: number): number {
  let quote: string | null = null;
  for (let index = from; index < html.length; index += 1) {
    const char = html[index];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '>') {
      return index;
    }
  }
  return -1;
}

function parseAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(ATTRIBUTE)) {
    const name = match[1].toLowerCase();
    if (!attributes.has(name)) {
      attributes.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? ''));
    }
  }
  return attributes;
}

/**
 * Returns the attributes of every <meta> element in the document head, in order.
 * Comments, raw-text elements (scripts, styles, templates…) and everything from
 * the first <body> start tag or </head> onwards are ignored.
 */
export function extractHeadMetaTags(html: string): Map<string, string>[] {
  const tags: Map<string, string>[] = [];
  let index = 0;
  while (index < html.length) {
    const open = html.indexOf('<', index);
    if (open < 0) break;
    if (html.startsWith('<!--', open)) {
      const close = html.indexOf('-->', open + 4);
      if (close < 0) break;
      index = close + 3;
      continue;
    }
    const nameMatch = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/.exec(html.slice(open, open + 64));
    if (!nameMatch) {
      index = open + 1;
      continue;
    }
    const closing = nameMatch[1] === '/';
    const tagName = nameMatch[2].toLowerCase();
    const end = findTagEnd(html, open + nameMatch[0].length);
    if (end < 0) break;
    if ((closing && tagName === 'head') || (!closing && tagName === 'body')) break;

    if (!closing && tagName === 'meta') {
      tags.push(parseAttributes(html.slice(open + nameMatch[0].length, end)));
    }
    index = end + 1;
    if (!closing && RAW_TEXT_ELEMENTS.has(tagName)) {
      const closeTag = new RegExp(`</${tagName}\\s*>`, 'ig');
      closeTag.lastIndex = index;
      const closeMatch = closeTag.exec(html);
      if (!closeMatch) break;
      index = closeMatch.index + closeMatch[0].length;
    }
  }
  return tags;
}

function metaContentsNamed(html: string, tokenName: string): string[] {
  const wanted = tokenName.toLowerCase();
  return extractHeadMetaTags(html)
    .filter((attributes) => attributes.get('name')?.trim().toLowerCase() === wanted)
    .map((attributes) => (attributes.get('content') ?? '').trim());
}

export function extractMetaToken(html: string, tokenName: string): string | null {
  return metaContentsNamed(html, tokenName)[0] ?? null;
}

export function checkSiteVerificationToken(html: string, expectedToken: string): MetaTokenCheck {
  const contents = metaContentsNamed(html, SITE_VERIFICATION_META_NAME);
  if (contents.length === 0) return 'missing';
  return contents.includes(expectedToken) ? 'matched' : 'mismatch';
}

export function hasSiteVerificationToken(html: string, expectedToken: string): boolean {
  return checkSiteVerificationToken(html, expectedToken) === 'matched';
}
