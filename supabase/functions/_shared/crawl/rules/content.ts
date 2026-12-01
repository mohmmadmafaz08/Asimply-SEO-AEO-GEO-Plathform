import { STRUCTURED_DATA_ERRORS } from '../html/structured-data.ts';
import { auditable, signal, stat } from './signals.ts';
import type { PageRule } from './types.ts';

// Structured data syntax, thin content and noindex pages listed in a sitemap.

const THIN_CONTENT_WORDS = 150;
const NOINDEX_REASONS = new Set(['noindex_meta_rendered', 'noindex_meta_source', 'noindex_header']);

export const contentRules: PageRule[] = [
  {
    id: 'structured_data.parse_error', version: 1, category: 'structured_data', severity: 'medium',
    title: 'Structured data cannot be parsed',
    recommendation: 'Fix the syntax of the structured data block (for example with a JSON validator) or remove it.',
    evaluate: (record) => {
      if (!auditable(record)) return null;
      // Only syntax errors count; a block too large to read was never parsed.
      const invalid = record.structured_data.filter((row) => !row.parse_ok && row.error === STRUCTURED_DATA_ERRORS.invalidJson);
      if (invalid.length === 0) return null;
      const formats = [...new Set(invalid.map((row) => row.format))].sort();
      return {
        description: `${invalid.length} structured data block${invalid.length === 1 ? '' : 's'} could not be parsed, so the declared information cannot be read.`,
        evidence: { invalid_count: invalid.length, format: formats.join(', '),
          observed_in: [...new Set(invalid.map((row) => row.observed_in))].sort(), error: STRUCTURED_DATA_ERRORS.invalidJson },
      };
    },
  },
  {
    id: 'content.thin', version: 2, category: 'content', severity: 'low',
    title: 'Little text content',
    recommendation: 'If this page should answer visitors\' questions, explain what you offer, who it is for and how to get started in plain text.',
    evaluate: (record) => {
      // Word counts from the HTML main content only: provider markdown and truncated text are not judged.
      if (!auditable(record) || signal(record, 'content') !== 'collected' || stat(record, 'word_count_source') !== 'html') return null;
      if (record.word_count >= THIN_CONTENT_WORDS) return null;
      return {
        description: `The main content has about ${record.word_count} words. This is an advisory heuristic: short pages can be right for their purpose, such as contact or login pages.`,
        evidence: { word_count: record.word_count, threshold: THIN_CONTENT_WORDS, heuristic: true },
      };
    },
  },
  {
    id: 'indexability.noindex_in_sitemap', version: 1, category: 'indexability', severity: 'high',
    title: 'Sitemap lists a page marked noindex',
    recommendation: 'Remove the page from the sitemap if it should stay out of search results; otherwise remove the noindex directive.',
    evaluate: (record, context) => {
      if (!context.inSitemap || !auditable(record)) return null;
      const signals = (record.indexability_reasons ?? []).filter((reason) => NOINDEX_REASONS.has(reason));
      if (signals.length === 0) return null;
      return {
        description: 'The sitemap lists this page, but technical signals on the page ask search engines not to index it. These are declarations, not the page\'s actual index status.',
        evidence: { signals, listed_in: 'sitemap' },
      };
    },
  },
];
