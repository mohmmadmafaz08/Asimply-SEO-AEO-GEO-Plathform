import { type DefaultTreeAdapterTypes, parse } from 'parse5';

// HTML is parsed as data with parse5 (WHATWG-compliant tree construction). Nothing is executed
// and nothing is loaded: parse5 has no network or script engine. Three rules keep a page's
// observations its own (M4.0 spike: Firecrawl inlines iframe documents into rawHtml):
//  1. head signals come from the document's <head> only;
//  2. <html>/<body> attributes are read from their own start tags, so attributes that HTML5 error
//     recovery copies from a stray embedded <html>/<body> are ignored;
//  3. subtrees Firecrawl marks as inlined frames (data-original-tag="iframe"|"frame") are skipped
//     entirely and counted.

export type Element = DefaultTreeAdapterTypes.Element;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

export const HTML_LIMITS = {
  /** Larger documents are refused (Firecrawl responses are capped at 2 MB anyway). */
  maxInputChars: 2_000_000,
  /** Nodes visited per document; the rest is not observed and the cap is reported. */
  maxNodes: 200_000,
} as const;

export type Landmark = 'header' | 'nav' | 'main' | 'aside' | 'footer' | 'none';
export type VisitedElement = { element: Element; landmark: Landmark };

export type ParsedDocument = {
  documentUrl: string;
  baseUrl: string;
  lang: string | null;
  head: Element | null;
  body: Element | null;
  /** Body elements in document order, outside inlined frames, template and noscript content. */
  elements: VisitedElement[];
  embeddedDocuments: number;
  nodeLimitReached: boolean;
  nodesVisited: number;
};

const SKIPPED_CONTENT = new Set(['template', 'noscript', 'script', 'style']);
const BLOCK_TAGS = new Set(['p', 'div', 'li', 'ul', 'ol', 'td', 'th', 'tr', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'section', 'article', 'header', 'footer', 'nav', 'main', 'aside', 'dt', 'dd', 'dl', 'blockquote', 'pre', 'figure',
  'figcaption', 'details', 'summary', 'form', 'button', 'label', 'option']);
/** A synthetic text node that separates block content. */
const SPACE = { nodeName: '#text', value: ' ' } as unknown as DefaultTreeAdapterTypes.TextNode;
const LANDMARK_TAGS: Record<string, Landmark> = { header: 'header', nav: 'nav', main: 'main', aside: 'aside', footer: 'footer' };
const LANDMARK_ROLES: Record<string, Landmark> = {
  banner: 'header', navigation: 'nav', main: 'main', complementary: 'aside', contentinfo: 'footer',
};

export function attr(element: Element, name: string): string | null {
  const found = element.attrs.find((attribute) => attribute.name === name);
  return found ? found.value : null;
}

export function isElement(node: ChildNode | ParentNode): node is Element {
  return 'tagName' in node && typeof (node as Element).tagName === 'string';
}

/** Attributes written in the element's own start tag (not merged in by error recovery). */
export function ownAttr(element: Element, name: string): string | null {
  // An implied element (no start tag in the source) has no attributes of its own; every
  // attribute it carries was merged in from a later, stray start tag.
  const location = element.sourceCodeLocation;
  if (!location?.startTag) return null;
  return name in (location.attrs ?? {}) ? attr(element, name) : null;
}

export function isInlinedFrame(element: Element): boolean {
  const original = attr(element, 'data-original-tag')?.toLowerCase();
  return original === 'iframe' || original === 'frame';
}

export function landmarkOf(element: Element): Landmark | null {
  const role = attr(element, 'role')?.trim().toLowerCase();
  if (role && role in LANDMARK_ROLES) return LANDMARK_ROLES[role];
  return LANDMARK_TAGS[element.tagName] ?? null;
}

function httpUrl(raw: string | null, base: string): string | null {
  if (!raw?.trim()) return null;
  try {
    const url = new URL(raw.trim(), base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function childElement(parent: ParentNode | null | undefined, tag: string): Element | null {
  const found = parent?.childNodes.find((node) => isElement(node) && node.tagName === tag);
  return found && isElement(found) ? found : null;
}

/** Descendant elements of a subtree (head or a single element), skipping inlined frames. */
export function descendants(root: Element, limit = 10_000): Element[] {
  const out: Element[] = [];
  const stack: ChildNode[] = [...root.childNodes].reverse();
  while (stack.length > 0 && out.length < limit) {
    const node = stack.pop() as ChildNode;
    if (!isElement(node) || isInlinedFrame(node)) continue;
    out.push(node);
    if (!SKIPPED_CONTENT.has(node.tagName)) for (let i = node.childNodes.length - 1; i >= 0; i -= 1) stack.push(node.childNodes[i]);
  }
  return out;
}

/** Visible text of a subtree, whitespace-collapsed, without script/style/template/noscript or frames. */
export function textOf(root: Element, maxChars = 100_000): string {
  const parts: string[] = [];
  let length = 0;
  const stack: ChildNode[] = [...root.childNodes].reverse();
  while (stack.length > 0 && length < maxChars) {
    const node = stack.pop() as ChildNode;
    if (node.nodeName === '#text') {
      const value = (node as DefaultTreeAdapterTypes.TextNode).value;
      parts.push(value);
      length += value.length;
      continue;
    }
    if (!isElement(node) || isInlinedFrame(node) || SKIPPED_CONTENT.has(node.tagName)) continue;
    // Block boundaries and <br> separate words; inline elements do not (<b>Hel</b>lo is "Hello").
    const block = node.tagName === 'br' || BLOCK_TAGS.has(node.tagName);
    if (block) stack.push(SPACE);
    for (let i = node.childNodes.length - 1; i >= 0; i -= 1) stack.push(node.childNodes[i]);
    if (block) parts.push(' ');
  }
  return parts.join('').replace(/\s+/g, ' ').trim().slice(0, maxChars);
}

export function parseDocument(html: string, documentUrl: string): ParsedDocument | null {
  if (html.length > HTML_LIMITS.maxInputChars) return null;
  const document = parse(html, { sourceCodeLocationInfo: true, scriptingEnabled: true });
  const root = childElement(document, 'html');
  const head = childElement(root, 'head');
  const body = childElement(root, 'body');

  let baseUrl = documentUrl;
  const base = head ? descendants(head).find((element) => element.tagName === 'base' && attr(element, 'href') !== null) : undefined;
  if (base) baseUrl = httpUrl(attr(base, 'href'), documentUrl) ?? documentUrl;

  const elements: VisitedElement[] = [];
  let embeddedDocuments = 0;
  let nodesVisited = 0;
  let nodeLimitReached = false;
  if (body) {
    const stack: Array<{ node: ChildNode; landmark: Landmark }> = [...body.childNodes].reverse().map((node) => ({ node, landmark: 'none' }));
    while (stack.length > 0) {
      if (nodesVisited >= HTML_LIMITS.maxNodes) {
        nodeLimitReached = true;
        break;
      }
      const { node, landmark } = stack.pop() as { node: ChildNode; landmark: Landmark };
      nodesVisited += 1;
      if (!isElement(node)) continue;
      if (isInlinedFrame(node)) {
        embeddedDocuments += 1;
        continue;
      }
      const own = landmarkOf(node) ?? landmark;
      elements.push({ element: node, landmark: own });
      if (SKIPPED_CONTENT.has(node.tagName)) continue;
      for (let i = node.childNodes.length - 1; i >= 0; i -= 1) stack.push({ node: node.childNodes[i], landmark: own });
    }
  }

  return {
    documentUrl,
    baseUrl,
    lang: root ? ownAttr(root, 'lang')?.trim() || null : null,
    head,
    body,
    elements,
    embeddedDocuments,
    nodeLimitReached,
    nodesVisited,
  };
}
