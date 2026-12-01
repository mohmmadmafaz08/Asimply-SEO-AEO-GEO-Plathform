import { type DefaultTreeAdapterTypes, parse } from 'parse5';
import { budgetedTreeAdapter, ownAttr, ParseBudgetExceeded } from './tree-adapter.ts';

// HTML is parsed as data with parse5 (WHATWG-compliant tree construction). Nothing is executed
// and nothing is loaded: parse5 has no network or script engine. Three rules keep a page's
// observations its own (M4.0 spike: Firecrawl inlines iframe documents into rawHtml):
//  1. head signals come from the document's <head> only;
//  2. <html>/<body> attributes are read from their own start tags, so attributes that HTML5 error
//     recovery copies from a stray embedded <html>/<body> are ignored (tree-adapter.ts);
//  3. subtrees Firecrawl marks as inlined frames (data-original-tag="iframe"|"frame") are skipped
//     entirely and counted.
//
// Parser resources: the parser's node creation is budgeted (tree-adapter.ts); past
// HTML_LIMITS.maxParsedNodes the parse is abandoned before memory or time can grow further, and the
// document is reported as too complex. Nothing is extracted from it.

export type Element = DefaultTreeAdapterTypes.Element;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

export const HTML_LIMITS = {
  /** Larger documents are refused (Firecrawl responses are capped at 2 MB anyway). */
  maxInputChars: 2_000_000,
  /**
   * Nodes (elements, text and comments) the parser may create. Beyond it the parse is abandoned and
   * the document refused as too complex. Ordinary pages have a few thousand nodes. Measured: an
   * ordinary 200,000-node page peaks at about 182 MB RSS in Node (420,000 nodes reach 256 MB, the
   * Supabase Edge Function memory limit), and a page step may parse two documents.
   */
  maxParsedNodes: 200_000,
  /**
   * Elements nested deeper than this are cut from the tree (and the cut is reported). Real pages
   * stay far below it; the limit bounds every walk over ancestors or nested subtrees, so
   * extraction work stays linear in the document size.
   */
  maxDepth: 256,
} as const;

/**
 * Nodes visited by the extractors since the counter was last reset. Diagnostic only: tests use
 * it to prove that extraction work grows linearly; nothing decides on it.
 */
export const traversal = { visits: 0 };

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
  /** Elements below HTML_LIMITS.maxDepth were cut from the tree. */
  depthLimitReached: boolean;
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
    traversal.visits += 1;
    if (!isElement(node) || isInlinedFrame(node)) continue;
    out.push(node);
    if (!SKIPPED_CONTENT.has(node.tagName)) for (let i = node.childNodes.length - 1; i >= 0; i -= 1) stack.push(node.childNodes[i]);
  }
  return out;
}

/** Elements that start a sectioning context; a header or footer inside one is not page chrome. */
export const SECTIONING_TAGS = new Set(['article', 'aside', 'main', 'nav', 'section']);

/**
 * Decides whether an element's subtree is left out of a text. `sectioned` is true when the element
 * is inside a sectioning element (or the walk started in one).
 */
export type TextFilter = (element: Element, sectioned: boolean) => boolean;

/**
 * Visible text of a subtree, whitespace-collapsed, without script/style/template/noscript or frames.
 * An optional filter leaves out further subtrees (used for main-content text).
 */
export function textOf(root: Element, maxChars = 100_000, exclude?: TextFilter): string {
  return collectText(root, maxChars, exclude).text;
}

/**
 * Like textOf, and reports whether the character cap cut the text. `truncated` is conservative:
 * it is true whenever the cap was reached while unread nodes remained.
 */
export function collectText(root: Element, maxChars: number, exclude?: TextFilter): { text: string; truncated: boolean } {
  const parts: string[] = [];
  let length = 0;
  const rootSectioned = SECTIONING_TAGS.has(root.tagName);
  const stack: Array<{ node: ChildNode; sectioned: boolean }> = [...root.childNodes].reverse()
    .map((node) => ({ node, sectioned: rootSectioned }));
  while (stack.length > 0 && length < maxChars) {
    const { node, sectioned } = stack.pop() as { node: ChildNode; sectioned: boolean };
    traversal.visits += 1;
    if (node.nodeName === '#text') {
      const value = (node as DefaultTreeAdapterTypes.TextNode).value;
      parts.push(value);
      length += value.length;
      continue;
    }
    if (!isElement(node) || isInlinedFrame(node) || SKIPPED_CONTENT.has(node.tagName)) continue;
    if (exclude?.(node, sectioned)) continue;
    // Block boundaries and <br> separate words; inline elements do not (<b>Hel</b>lo is "Hello").
    const block = node.tagName === 'br' || BLOCK_TAGS.has(node.tagName);
    const inner = sectioned || SECTIONING_TAGS.has(node.tagName);
    if (block) stack.push({ node: SPACE, sectioned });
    for (let i = node.childNodes.length - 1; i >= 0; i -= 1) stack.push({ node: node.childNodes[i], sectioned: inner });
    if (block) parts.push(' ');
  }
  const collapsed = parts.join('').replace(/\s+/g, ' ').trim();
  return { text: collapsed.slice(0, maxChars), truncated: collapsed.length > maxChars || (length >= maxChars && stack.length > 0) };
}

/**
 * Whether an element or one of its ancestors (below the stop elements) matches, memoized so a
 * page-wide set of lookups stays linear: each element is evaluated once.
 */
export function ancestorMatcher(matches: (element: Element) => boolean, stop: (element: Element) => boolean) {
  const memo = new Map<Element, boolean>();
  return (start: Element): boolean => {
    const path: Element[] = [];
    let result = false;
    for (let node: ParentNode | null = start; node && isElement(node); node = node.parentNode) {
      traversal.visits += 1;
      const known = memo.get(node);
      if (known !== undefined) {
        result = known;
        break;
      }
      if (stop(node)) break;
      path.push(node);
      if (matches(node)) {
        result = true;
        break;
      }
    }
    for (const element of path) memo.set(element, result);
    return result;
  };
}

/** Cuts every element below maxDepth from the tree; returns whether anything was cut. */
function limitDepth(root: ParentNode): boolean {
  let cut = false;
  const stack: Array<{ node: ChildNode | ParentNode; depth: number }> = [{ node: root, depth: 0 }];
  while (stack.length > 0) {
    const { node, depth } = stack.pop() as { node: ParentNode; depth: number };
    traversal.visits += 1;
    if (!('childNodes' in node) || node.childNodes.length === 0) continue;
    if (depth >= HTML_LIMITS.maxDepth) {
      node.childNodes = [];
      cut = true;
      continue;
    }
    for (const child of node.childNodes) stack.push({ node: child, depth: depth + 1 });
  }
  return cut;
}

export type ParseRefusal = { error: 'too_large' | 'too_complex' };

export function parseDocument(html: string, documentUrl: string): ParsedDocument | ParseRefusal {
  if (html.length > HTML_LIMITS.maxInputChars) return { error: 'too_large' };
  let document: DefaultTreeAdapterTypes.Document;
  try {
    document = parse(html, { scriptingEnabled: true, treeAdapter: budgetedTreeAdapter(HTML_LIMITS.maxParsedNodes) });
  } catch (error) {
    if (error instanceof ParseBudgetExceeded) return { error: 'too_complex' };
    throw error;
  }
  const depthLimitReached = limitDepth(document);
  const root = childElement(document, 'html');
  const head = childElement(root, 'head');
  const body = childElement(root, 'body');

  let baseUrl = documentUrl;
  const base = head ? descendants(head).find((element) => element.tagName === 'base' && attr(element, 'href') !== null) : undefined;
  if (base) baseUrl = httpUrl(attr(base, 'href'), documentUrl) ?? documentUrl;

  const elements: VisitedElement[] = [];
  let embeddedDocuments = 0;
  // Every body node is visited: the parse budget (maxParsedNodes) already bounds how many exist.
  let nodesVisited = 0;
  if (body) {
    const stack: Array<{ node: ChildNode; landmark: Landmark }> = [...body.childNodes].reverse().map((node) => ({ node, landmark: 'none' }));
    while (stack.length > 0) {
      const { node, landmark } = stack.pop() as { node: ChildNode; landmark: Landmark };
      nodesVisited += 1;
      traversal.visits += 1;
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
    depthLimitReached,
    nodesVisited,
  };
}
