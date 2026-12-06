// Text helpers for keyword analysis: normalization, tokenization, a small English stopword list and a light,
// deterministic stemmer (plural and possessive endings only). English-only by design; other languages fall back to
// exact tokens (documented limitation).

export const STOPWORDS = new Set([
  'a', 'about', 'after', 'all', 'also', 'am', 'an', 'and', 'any', 'are', 'as', 'at', 'be', 'been', 'before', 'being', 'but', 'by',
  'can', 'could', 'did', 'do', 'does', 'each', 'for', 'from', 'get', 'had', 'has', 'have', 'he', 'her', 'here', 'his', 'i', 'if',
  'in', 'into', 'is', 'it', 'its', 'just', 'me', 'more', 'most', 'my', 'no', 'not', 'of', 'on', 'or', 'our', 'out', 'over', 's',
  'she', 'so', 'some', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to',
  'too', 'up', 'us', 'very', 'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'why', 'will', 'with', 'would',
  'you', 'your', 'yours', 'how', 'home', 'page', 'welcome', 'click', 'here', 'read', 'learn', 'new', 'menu', 'skip', 'content',
]);

/** Lower case, letters and digits only (Unicode), single spaces. */
export function normalizeText(value: string): string {
  return value.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function tokens(value: string): string[] {
  const normalized = normalizeText(value);
  return normalized ? normalized.split(' ') : [];
}

/** Plural and possessive endings: "services" → "service", "companies" → "company", "glass" stays. */
export function stem(token: string): string {
  if (token.length <= 3) return token;
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  if (token.endsWith('sses')) return token.slice(0, -2);
  if (token.endsWith('ss') || token.endsWith('us') || token.endsWith('is')) return token;
  if (token.endsWith('s')) return token.slice(0, -1);
  return token;
}

/** Tokens that carry meaning: no stopwords, no single characters, stemmed. */
export function significantStems(value: string): string[] {
  return tokens(value).filter((token) => token.length > 1 && !STOPWORDS.has(token)).map(stem);
}

/** Every significant stem of `needle` occurs in `haystack`'s stems. */
export function containsAllStems(haystack: Set<string>, needle: string): boolean {
  const wanted = significantStems(needle);
  return wanted.length > 0 && wanted.every((item) => haystack.has(item));
}

export function stemSet(...values: (string | null | undefined)[]): Set<string> {
  const set = new Set<string>();
  for (const value of values) if (value) for (const item of significantStems(value)) set.add(item);
  return set;
}

/** The registrable-looking label of a host ("www.acme-tools.co.uk" → "acme tools"): a brand hint, not a fact. */
export function brandFromDomain(domain: string): string {
  const host = domain.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  const labels = host.split('.');
  const label = labels.length > 2 && labels[labels.length - 2].length <= 3 ? labels[labels.length - 3] : labels[0];
  return normalizeText(label ?? '');
}
