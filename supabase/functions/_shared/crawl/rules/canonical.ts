import { auditable, headSource, observed, signal, stat } from './signals.ts';
import type { PageRule, PageRuleRecord } from './types.ts';

// Canonical declarations from the rendered <head> and the HTTP Link header. "Missing" needs both
// to have been read; a canonical elsewhere is often intentional, so it is reported as low severity.

function candidates(record: PageRuleRecord): { urls: string[]; invalid: number } {
  const canonical = stat(record, 'canonical');
  if (!canonical || typeof canonical !== 'object') return { urls: [], invalid: 0 };
  const { candidates: urls, invalid } = canonical as { candidates?: unknown; invalid?: unknown };
  return {
    urls: Array.isArray(urls) ? urls.filter((url): url is string => typeof url === 'string').slice(0, 10) : [],
    invalid: typeof invalid === 'number' ? invalid : 0,
  };
}

/** The server's own HTML, when it was parsed, must not declare a canonical either. */
function sourceHtmlHasCanonical(record: PageRuleRecord): boolean {
  const source = record.head_source;
  return source?.html === 'parsed' && Array.isArray(source.canonicals) && source.canonicals.length > 0;
}

export const canonicalRules: PageRule[] = [
  {
    id: 'canonical.missing', version: 1, category: 'canonical', severity: 'low',
    title: 'No canonical URL declared',
    recommendation: 'Declare the preferred URL of this page with <link rel="canonical">, usually the page itself.',
    evaluate: (record) => {
      if (!auditable(record) || record.canonical_kind !== 'missing') return null;
      if (!observed(signal(record, 'rendered_head')) || signal(record, 'response_headers') !== 'collected') return null;
      if (headSource(record).status !== 'collected' || sourceHtmlHasCanonical(record)) return null;
      return {
        description: 'Neither the rendered page head nor the HTTP Link header declares a canonical URL.',
        evidence: { checked: ['rendered_head', 'link_header', 'source_head'] },
      };
    },
  },
  {
    id: 'canonical.multiple', version: 1, category: 'canonical', severity: 'medium',
    title: 'Several different canonical URLs',
    recommendation: 'Declare exactly one canonical URL, in the page head or the Link header, not conflicting ones.',
    evaluate: (record) => auditable(record) && record.canonical_kind === 'multiple'
      ? {
        description: 'The page declares more than one different canonical URL, so the preferred version is ambiguous.',
        evidence: { candidates: candidates(record).urls },
      }
      : null,
  },
  {
    id: 'canonical.invalid', version: 1, category: 'canonical', severity: 'medium',
    title: 'Invalid canonical URL',
    recommendation: 'Use an absolute http(s) URL without credentials in every canonical declaration.',
    evaluate: (record) => {
      const { urls, invalid } = candidates(record);
      return auditable(record) && invalid > 0
        ? {
          description: `${invalid} canonical declaration${invalid === 1 ? ' is' : 's are'} not a valid http(s) URL and cannot be used.`,
          evidence: { invalid_count: invalid, valid_count: urls.length },
        }
        : null;
    },
  },
  {
    id: 'canonical.points_elsewhere', version: 1, category: 'canonical', severity: 'low',
    title: 'Canonical URL points to another page',
    recommendation: 'If this page should appear in search results on its own, point its canonical URL to itself.',
    evaluate: (record) => auditable(record) && record.canonical_kind === 'other' && record.canonical_url
      ? {
        description: `The canonical URL of this page is ${record.canonical_url}. This is often intended, for example for duplicates or URL variants; if it is not intentional, search engines may treat this page as a copy of that URL.`,
        evidence: { canonical_url: record.canonical_url },
      }
      : null,
  },
];
