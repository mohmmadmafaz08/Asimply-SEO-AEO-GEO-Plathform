// Technical indexability signals. These describe what the page and server declare; they say
// nothing about whether a search engine has indexed the page.

export type IndexabilityReason =
  | `http_status_${number}` | 'noindex_meta_rendered' | 'noindex_meta_source' | 'noindex_header' | 'canonical_points_elsewhere';

const DIRECTIVES_WITH_VALUES = new Set(['unavailable_after', 'max-snippet', 'max-image-preview', 'max-video-preview']);
const AGENTS_THAT_APPLY = new Set(['googlebot', 'asimplybot']);

function hasNoindex(directives: Array<string | null>): boolean {
  return directives.some((value) => (value ?? '').toLowerCase().split(',').map((token) => token.trim())
    .some((token) => token === 'noindex' || token === 'none'));
}

/** X-Robots-Tag: generic directives apply; "agent: directives" sections apply for googlebot and us. */
export function headerNoindex(xRobotsTag: string | null): boolean {
  if (!xRobotsTag) return false;
  let agent: string | null = null;
  for (const raw of xRobotsTag.split(',')) {
    let token = raw.trim().toLowerCase();
    const scoped = /^([a-z0-9_-]+)\s*:\s*(.*)$/.exec(token);
    if (scoped && !DIRECTIVES_WITH_VALUES.has(scoped[1])) {
      agent = scoped[1];
      token = scoped[2].trim();
    }
    if ((agent === null || AGENTS_THAT_APPLY.has(agent)) && (token === 'noindex' || token === 'none')) return true;
  }
  return false;
}

/** Canonical targets from a Link header: <url>; rel="canonical". */
export function linkHeaderCanonicals(header: string | null, base: string): string[] {
  if (!header) return [];
  const found: string[] = [];
  for (const match of header.matchAll(/<([^>]*)>\s*((?:;\s*[^,;]+)*)/g)) {
    const rel = /;\s*rel\s*=\s*"?([^";]+)"?/i.exec(match[2])?.[1]?.toLowerCase().split(/\s+/) ?? [];
    if (!rel.includes('canonical')) continue;
    try {
      const url = new URL(match[1].trim(), base);
      if (url.protocol === 'http:' || url.protocol === 'https:') found.push(url.toString());
    } catch {
      // An unparsable target is not a canonical.
    }
  }
  return found.slice(0, 10);
}

export function assessIndexability(input: {
  httpStatus: number | null;
  renderedRobots: Array<string | null>;
  sourceRobots: Array<string | null> | null;
  xRobotsTag: string | null;
  headersChecked: boolean;
  /** Whether any HTML (rendered or source) was read, so robots meta directives could be seen. */
  directivesChecked: boolean;
  canonicalKind: string;
}): { indexability: 'indexable' | 'non_indexable' | 'unknown'; reasons: IndexabilityReason[] } {
  const reasons: IndexabilityReason[] = [];
  if (input.httpStatus !== null && (input.httpStatus < 200 || input.httpStatus >= 300)) reasons.push(`http_status_${input.httpStatus}`);
  if (hasNoindex(input.renderedRobots)) reasons.push('noindex_meta_rendered');
  if (input.sourceRobots && hasNoindex(input.sourceRobots)) reasons.push('noindex_meta_source');
  if (headerNoindex(input.xRobotsTag)) reasons.push('noindex_header');
  if (input.canonicalKind === 'other') reasons.push('canonical_points_elsewhere');
  if (reasons.length > 0) return { indexability: 'non_indexable', reasons };
  // Without the server's response headers an X-Robots-Tag noindex cannot be ruled out, and
  // without any HTML a robots meta noindex cannot be ruled out.
  const checked = input.httpStatus !== null && input.headersChecked && input.directivesChecked;
  return { indexability: checked ? 'indexable' : 'unknown', reasons };
}
