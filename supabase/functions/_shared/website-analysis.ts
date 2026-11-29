export interface ExtractedHeading {
  level: number;
  text: string;
}

const MAX_HEADINGS = 200;
const MAX_LINKS = 200;
const MAX_LINK_LENGTH = 2_048;

export function extractMarkdownHeadings(markdown: string): ExtractedHeading[] {
  const headings: ExtractedHeading[] = [];
  const headingPattern = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm;
  for (const match of markdown.matchAll(headingPattern)) {
    const text = match[2].trim();
    if (!text) continue;
    headings.push({ level: match[1].length, text });
    if (headings.length === MAX_HEADINGS) break;
  }
  return headings;
}

export function normalizePageLinks(rawLinks: unknown, baseUrl: string): string[] {
  if (!Array.isArray(rawLinks)) return [];
  const links = new Set<string>();
  for (const rawLink of rawLinks) {
    if (typeof rawLink !== 'string' || rawLink.length > MAX_LINK_LENGTH) continue;
    try {
      const link = new URL(rawLink, baseUrl);
      if (
        (link.protocol === 'http:' || link.protocol === 'https:') &&
        !link.username &&
        !link.password
      ) {
        links.add(link.toString());
      }
    } catch {
      continue;
    }
    if (links.size === MAX_LINKS) break;
  }
  return [...links];
}
