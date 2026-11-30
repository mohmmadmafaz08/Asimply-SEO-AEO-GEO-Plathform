import type { ProviderPage } from './provider.ts';

// Turns a provider response into the row save_crawled_page stores, plus the links to follow.
// M4.3 records fetch facts only; every HTML signal is marked not_checked, never guessed.
// M4.4 replaces this with the HTML extractor (headings, links, images, structured data, ...).

export type PageExtraction = { page: Record<string, unknown>; links: string[] };
export type ExtractPage = (input: { url: string; finalUrl: string; provider: ProviderPage }) => PageExtraction;

const NOT_CHECKED_SIGNALS = ['rendered_head', 'source_head', 'response_headers', 'redirects', 'headings', 'links',
  'images', 'structured_data', 'questions', 'entities'] as const;

function wordCount(markdown: string): number {
  return markdown.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

export const recordFetchFacts: ExtractPage = ({ finalUrl, provider }) => ({
  page: {
    final_url: finalUrl,
    http_status: provider.httpStatus,
    fetch_status: 'fetched',
    word_count: wordCount(provider.markdown),
    signal_status: {
      ...Object.fromEntries(NOT_CHECKED_SIGNALS.map((signal) => [signal, 'not_checked'])),
      content: 'collected',
    },
  },
  links: [],
});
