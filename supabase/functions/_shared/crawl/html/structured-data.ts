import { ancestorMatcher, attr, descendants, type Element, isElement, type ParsedDocument, traversal } from './document.ts';

// What structured data a document declares: JSON-LD (types across @graph), and top-level
// Microdata and RDFa items. Only types and property names are kept, never the values.
// Parsed JSON-LD objects are returned for in-memory use (entities, FAQPage); they are not stored.

export type StructuredDataObservation = {
  format: 'json-ld' | 'microdata' | 'rdfa';
  observedIn: 'rendered' | 'source';
  types: string[];
  parseOk: boolean;
  error: string | null;
  itemCount: number;
  propertyKeys: string[];
};

export type JsonLdItem = Record<string, unknown>;

export const MAX_STRUCTURED_ITEMS = 50;
const MAX_JSON_LD_CHARS = 100_000;
/** Stored error texts. Only INVALID is a syntax error; an oversized block was never parsed. */
export const STRUCTURED_DATA_ERRORS = {
  invalidJson: 'Invalid JSON',
  tooLarge: 'Block larger than 100,000 characters',
} as const;
const MAX_KEYS = 100;
const MAX_TYPES = 20;

/** "https://schema.org/Product", "schema:Product" and "Product" are all "Product". */
export function typeName(value: string): string {
  return value.trim().replace(/^.*[/#:]/, '').slice(0, 100);
}

export function jsonLdTypes(item: JsonLdItem): string[] {
  const raw = item['@type'];
  const list = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  return list.filter((value): value is string => typeof value === 'string' && value.trim() !== '').map(typeName);
}

function jsonLdItems(value: unknown): JsonLdItem[] {
  const objects = (Array.isArray(value) ? value : [value]).filter((item): item is JsonLdItem => !!item && typeof item === 'object' && !Array.isArray(item));
  return objects.flatMap((item) => (Array.isArray(item['@graph']) ? jsonLdItems(item['@graph']) : [item]));
}

const unique = <T>(values: T[]) => [...new Set(values)];

function scripts(document: ParsedDocument): Element[] {
  const inHead = document.head ? descendants(document.head) : [];
  return [...inHead, ...document.elements.map((visited) => visited.element)]
    .filter((element) => element.tagName === 'script' && attr(element, 'type')?.trim().toLowerCase() === 'application/ld+json');
}

function scriptText(element: Element): string {
  return element.childNodes.map((node) => (node.nodeName === '#text' ? (node as unknown as { value: string }).value : '')).join('');
}

function scopedProperties(item: Element, attribute: 'itemprop' | 'property', scopeAttribute: 'itemscope' | 'typeof'): string[] {
  const keys: string[] = [];
  const stack = [...item.childNodes].reverse();
  while (stack.length > 0 && keys.length < MAX_KEYS) {
    const node = stack.pop();
    traversal.visits += 1;
    if (!node || !isElement(node)) continue;
    const value = attr(node, attribute);
    if (value) keys.push(...value.split(/\s+/).filter(Boolean).map(typeName));
    if (node.attrs.some((a) => a.name === scopeAttribute)) continue;
    for (let i = node.childNodes.length - 1; i >= 0; i -= 1) stack.push(node.childNodes[i]);
  }
  return unique(keys).slice(0, MAX_KEYS);
}

/** Whether an element is nested in another item (memoized, so all lookups together stay linear). */
function scopedAncestorTest(scopeAttribute: string): (element: Element) => boolean {
  const scoped = ancestorMatcher((node) => node.attrs.some((a) => a.name === scopeAttribute), () => false);
  return (element) => {
    const parent = element.parentNode;
    return parent && isElement(parent) ? scoped(parent) : false;
  };
}

export function extractStructuredData(document: ParsedDocument, observedIn: 'rendered' | 'source'):
  { items: StructuredDataObservation[]; total: number; jsonLd: JsonLdItem[] } {
  const items: StructuredDataObservation[] = [];
  const jsonLd: JsonLdItem[] = [];
  for (const script of scripts(document)) {
    const text = scriptText(script);
    if (text.length > MAX_JSON_LD_CHARS) {
      items.push({ format: 'json-ld', observedIn, types: [], parseOk: false, error: STRUCTURED_DATA_ERRORS.tooLarge, itemCount: 0, propertyKeys: [] });
      continue;
    }
    try {
      const parsed = jsonLdItems(JSON.parse(text));
      jsonLd.push(...parsed);
      items.push({
        format: 'json-ld', observedIn, parseOk: true, error: null, itemCount: parsed.length,
        types: unique(parsed.flatMap(jsonLdTypes)).slice(0, MAX_TYPES),
        propertyKeys: unique(parsed.flatMap((item) => Object.keys(item).filter((key) => !key.startsWith('@')))).slice(0, MAX_KEYS),
      });
    } catch {
      items.push({ format: 'json-ld', observedIn, types: [], parseOk: false, error: STRUCTURED_DATA_ERRORS.invalidJson, itemCount: 0, propertyKeys: [] });
    }
  }
  const insideMicrodata = scopedAncestorTest('itemscope');
  const insideRdfa = scopedAncestorTest('typeof');
  for (const { element } of document.elements) {
    const microdata = element.attrs.some((a) => a.name === 'itemscope') && !insideMicrodata(element);
    const rdfa = attr(element, 'typeof') !== null && !insideRdfa(element);
    if (microdata) {
      items.push({ format: 'microdata', observedIn, parseOk: true, error: null, itemCount: 1,
        types: unique((attr(element, 'itemtype') ?? '').split(/\s+/).filter(Boolean).map(typeName)).slice(0, MAX_TYPES),
        propertyKeys: scopedProperties(element, 'itemprop', 'itemscope') });
    }
    if (rdfa) {
      items.push({ format: 'rdfa', observedIn, parseOk: true, error: null, itemCount: 1,
        types: unique((attr(element, 'typeof') ?? '').split(/\s+/).filter(Boolean).map(typeName)).slice(0, MAX_TYPES),
        propertyKeys: scopedProperties(element, 'property', 'typeof') });
    }
  }
  return { items: items.slice(0, MAX_STRUCTURED_ITEMS), total: items.length, jsonLd };
}
