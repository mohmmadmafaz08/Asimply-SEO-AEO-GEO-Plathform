import { normalizeUrl } from '../url-normalize.ts';
import { attr, descendants, type Landmark, type ParsedDocument, textOf } from './document.ts';

// Links from <a href> and <area href>, one entry per distinct target (normalized URL), in order of
// first appearance. Totals count every distinct target even when storage is capped.

export type LinkObservation = {
  toUrl: string;
  isInternal: boolean;
  /** A same-page reference ("#section"). */
  isFragment: boolean;
  rel: string[];
  targetBlank: boolean;
  anchorText: string | null;
  landmark: Landmark;
  occurrences: number;
};

export type LinkExtraction = {
  links: LinkObservation[];
  distinctTotal: number;
  internalTotal: number;
  externalTotal: number;
  nonHttp: number;
};

export const MAX_LINKS = 500;
const MAX_ANCHOR = 200;

export function isInternalHost(url: string, hosts: ReadonlySet<string>): boolean {
  const parsed = new URL(url);
  return parsed.port === '' && hosts.has(parsed.hostname.toLowerCase().replace(/\.$/, ''));
}

/** Valid rel tokens, at most 10 and 200 characters joined (the database bounds). */
function relTokens(value: string | null): string[] {
  const kept: string[] = [];
  for (const token of (value ?? '').toLowerCase().split(/\s+/)) {
    if (!/^[a-z0-9-]{1,32}$/.test(token) || kept.includes(token)) continue;
    if (kept.length >= 10 || [...kept, token].join(' ').length > 200) break;
    kept.push(token);
  }
  return kept;
}

function anchorText(element: Parameters<typeof textOf>[0]): string | null {
  const text = textOf(element, 2000);
  const fallback = text || attr(element, 'aria-label')?.trim() || attr(element, 'title')?.trim()
    || descendants(element, 50).find((child) => child.tagName === 'img' && attr(child, 'alt')?.trim())
      ?.attrs.find((attribute) => attribute.name === 'alt')?.value.trim() || '';
  const collapsed = fallback.replace(/\s+/g, ' ').trim();
  return collapsed ? collapsed.slice(0, MAX_ANCHOR) : null;
}

export function extractLinks(document: ParsedDocument, hosts: ReadonlySet<string>): LinkExtraction {
  const byTarget = new Map<string, LinkObservation>();
  let internalTotal = 0;
  let externalTotal = 0;
  let nonHttp = 0;
  for (const { element, landmark } of document.elements) {
    if (element.tagName !== 'a' && element.tagName !== 'area') continue;
    const href = attr(element, 'href');
    if (href === null) continue;
    const resolved = normalizeUrl(href, document.baseUrl);
    if (!resolved.ok) {
      if (resolved.reason === 'unsupported_scheme') nonHttp += 1;
      continue;
    }
    const isFragment = href.trim().startsWith('#');
    const existing = byTarget.get(resolved.normalizedUrl);
    // A target is a fragment only when every reference to it is a same-page "#..." link. The first
    // real link to it describes it (anchor, rel, target, landmark), even after earlier fragments.
    if (existing && !(existing.isFragment && !isFragment)) {
      existing.occurrences += 1;
      continue;
    }
    const occurrence = {
      rel: relTokens(attr(element, 'rel')),
      targetBlank: attr(element, 'target')?.trim().toLowerCase() === '_blank',
      anchorText: anchorText(element),
      landmark,
      isFragment,
    };
    if (existing) {
      Object.assign(existing, occurrence, { occurrences: existing.occurrences + 1 });
      continue;
    }
    const isInternal = isInternalHost(resolved.normalizedUrl, hosts);
    if (isInternal) internalTotal += 1;
    else externalTotal += 1;
    byTarget.set(resolved.normalizedUrl, { toUrl: resolved.normalizedUrl, isInternal, ...occurrence, occurrences: 1 });
  }
  const all = [...byTarget.values()];
  return { links: all.slice(0, MAX_LINKS), distinctTotal: all.length, internalTotal, externalTotal, nonHttp };
}
