import { normalizeUrl } from '../url-normalize.ts';
import { attr, type Landmark, type ParsedDocument } from './document.ts';
import { isInternalHost } from './links.ts';

// <img> observations. alt is null when the attribute is absent and '' when declared empty
// (decorative); declared dimensions are kept only when they are plain non-negative integers.

export type ImageObservation = {
  src: string | null;
  srcKind: 'url' | 'data' | 'missing';
  alt: string | null;
  width: number | null;
  height: number | null;
  loading: 'lazy' | 'eager' | 'auto' | null;
  landmark: Landmark;
  isExternal: boolean;
};

export const MAX_IMAGES = 200;
const MAX_ALT = 500;

function dimension(value: string | null): number | null {
  const trimmed = value?.trim() ?? '';
  return /^\d{1,6}$/.test(trimmed) ? Number(trimmed) : null;
}

export function extractImages(document: ParsedDocument, hosts: ReadonlySet<string>): { images: ImageObservation[]; total: number } {
  const images: ImageObservation[] = [];
  let total = 0;
  for (const { element, landmark } of document.elements) {
    if (element.tagName !== 'img') continue;
    total += 1;
    if (images.length >= MAX_IMAGES) continue;
    const raw = attr(element, 'src')?.trim() ?? '';
    let src: string | null = null;
    let srcKind: ImageObservation['srcKind'] = 'missing';
    if (/^data:/i.test(raw)) srcKind = 'data';
    else if (raw) {
      const resolved = normalizeUrl(raw, document.baseUrl);
      if (resolved.ok) {
        src = resolved.url;
        srcKind = 'url';
      }
    }
    const loading = attr(element, 'loading')?.trim().toLowerCase();
    const alt = attr(element, 'alt');
    images.push({
      src,
      srcKind,
      alt: alt === null ? null : alt.replace(/\s+/g, ' ').trim().slice(0, MAX_ALT),
      width: dimension(attr(element, 'width')),
      height: dimension(attr(element, 'height')),
      loading: loading === 'lazy' || loading === 'eager' || loading === 'auto' ? loading : null,
      landmark,
      isExternal: src !== null && !isInternalHost(src, hosts),
    });
  }
  return { images, total };
}
