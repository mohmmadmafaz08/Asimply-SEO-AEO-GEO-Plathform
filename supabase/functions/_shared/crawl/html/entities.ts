import { normalizeUrl } from '../url-normalize.ts';
import { type Element, isElement, type ParsedDocument, textOf, traversal } from './document.ts';
import { type JsonLdItem, jsonLdTypes } from './structured-data.ts';

// Brand, organization and author information exactly as the page declares it (Open Graph,
// JSON-LD, footer copyright). These are declarations, not verified facts. E-mail addresses are
// reduced to their domain; telephone numbers and addresses are recorded as present only.

export type EntityKind =
  | 'site_name' | 'organization_name' | 'brand_name' | 'logo' | 'same_as' | 'contact_email_domain'
  | 'telephone_present' | 'address_present' | 'author' | 'date_published' | 'date_modified';

export type EntityObservation = {
  kind: EntityKind;
  value: string;
  source: 'og' | 'json-ld' | 'footer_copyright';
  observedIn: 'rendered' | 'source';
};

export const MAX_ENTITIES = 50;
const MAX_VALUE = 300;
const ORGANIZATION = /(Organization|Corporation|LocalBusiness|NGO|Store|Restaurant|Agency)$/;

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_VALUE) : null;

const nameOf = (value: unknown): string | null =>
  text(value) ?? (value && typeof value === 'object' && !Array.isArray(value) ? text((value as JsonLdItem).name) : null);

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);

export function extractEntities(input: {
  document: ParsedDocument; social: Record<string, string>; jsonLd: JsonLdItem[]; observedIn: 'rendered' | 'source';
}): { entities: EntityObservation[]; total: number } {
  const found: EntityObservation[] = [];
  const add = (kind: EntityKind, value: string | null, source: EntityObservation['source']) => {
    if (value && !found.some((e) => e.kind === kind && e.value === value && e.source === source)) {
      found.push({ kind, value, source, observedIn: input.observedIn });
    }
  };
  const url = (value: unknown) => {
    const raw = text(value) ?? (value && typeof value === 'object' ? text((value as JsonLdItem).url) : null);
    const resolved = raw ? normalizeUrl(raw, input.document.baseUrl) : null;
    return resolved?.ok ? resolved.url.slice(0, MAX_VALUE) : null;
  };

  add('site_name', text(input.social['og:site_name']), 'og');
  for (const item of input.jsonLd) {
    if (jsonLdTypes(item).some((type) => ORGANIZATION.test(type))) {
      add('organization_name', nameOf(item), 'json-ld');
      add('logo', url(item.logo), 'json-ld');
      for (const profile of list(item.sameAs).slice(0, 10)) add('same_as', url(profile), 'json-ld');
      const email = text(item.email)?.replace(/^mailto:/i, '');
      add('contact_email_domain', email?.includes('@') ? email.split('@').pop()?.toLowerCase() ?? null : null, 'json-ld');
      if (text(item.telephone)) add('telephone_present', 'true', 'json-ld');
      if (item.address) add('address_present', 'true', 'json-ld');
    }
    for (const author of list(item.author).slice(0, 3)) add('author', nameOf(author), 'json-ld');
    add('date_published', text(item.datePublished)?.slice(0, 40) ?? null, 'json-ld');
    add('date_modified', text(item.dateModified)?.slice(0, 40) ?? null, 'json-ld');
    add('brand_name', nameOf(item.brand), 'json-ld');
  }
  for (const element of copyrightHolders(input.document)) {
    const match = /©\s*(?:\d{4}(?:\s*[-–]\s*\d{4})?)?\s*([^|.,©\n]{2,60})/.exec(textOf(element, 5000));
    add('organization_name', match ? match[1].trim() : null, 'footer_copyright');
  }
  return { entities: found.slice(0, MAX_ENTITIES), total: found.length };
}

/**
 * The innermost footer elements holding a © notice, so neighbouring text is not read as the name.
 * An element holds a notice when one of its own text nodes contains ©; holders that contain
 * another holder are skipped. Holders are then disjoint, so reading their text is linear overall.
 */
function copyrightHolders(document: ParsedDocument): Element[] {
  const holders = document.elements
    .filter(({ element, landmark }) => landmark === 'footer'
      && element.childNodes.some((node) => node.nodeName === '#text' && (node as unknown as { value: string }).value.includes('©')))
    .map(({ element }) => element);
  const containsHolder = new Set<Element>();
  for (const holder of holders) {
    for (let node = holder.parentNode; node && isElement(node) && !containsHolder.has(node); node = node.parentNode) {
      traversal.visits += 1;
      containsHolder.add(node);
    }
  }
  return holders.filter((holder) => !containsHolder.has(holder));
}
