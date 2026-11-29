import { extractMarkdownHeadings, normalizePageLinks } from '../website-analysis.ts';

const MAX_STORED_HEADINGS = 100;
const MAX_HEADING_LENGTH = 300;

export type PageSnapshot = {
  final_url: string | null;
  http_status: number | null;
  title: string | null;
  meta_description: string | null;
  headings: { level: number; text: string }[];
  internal_link_count: number;
  external_link_count: number;
  word_count: number;
};

export type ScrapedPage = {
  markdown: string;
  links: string[];
  title: string | null;
  metaDescription: string | null;
  httpStatus: number | null;
  finalUrl: string | null;
};

function siteKey(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return host.startsWith('www.') ? host.slice(4) : host;
}

/** Counts words in Markdown after removing links, images, code and formatting. */
export function countWords(markdown: string): number {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[#>*_`~|-]/g, ' ');
  return text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/** Reduces a Firecrawl scrape to the fields stored for analysis. Never stores page content. */
export function buildPageSnapshot(page: ScrapedPage, pageUrl: string): PageSnapshot {
  const base = page.finalUrl ?? pageUrl;
  const site = siteKey(new URL(pageUrl).hostname);
  let internal = 0;
  let external = 0;
  for (const link of normalizePageLinks(page.links, base)) {
    if (siteKey(new URL(link).hostname) === site) internal += 1;
    else external += 1;
  }
  return {
    final_url: page.finalUrl,
    http_status: page.httpStatus,
    title: page.title?.slice(0, 1000) ?? null,
    meta_description: page.metaDescription?.slice(0, 2000) ?? null,
    headings: extractMarkdownHeadings(page.markdown)
      .slice(0, MAX_STORED_HEADINGS)
      .map((heading) => ({ level: heading.level, text: heading.text.slice(0, MAX_HEADING_LENGTH) })),
    internal_link_count: internal,
    external_link_count: external,
    word_count: countWords(page.markdown),
  };
}
