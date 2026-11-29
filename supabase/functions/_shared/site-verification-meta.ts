export const SITE_VERIFICATION_META_NAME = 'asimply-site-verification';

export function extractMetaToken(html: string, tokenName: string): string | null {
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of metaTags) {
    const attributes = new Map<string, string>();
    for (const match of tag.matchAll(/([:\w-]+)\s*=\s*(["'])(.*?)\2/gi)) {
      attributes.set(match[1].toLowerCase(), match[3]);
    }
    if (attributes.get('name')?.toLowerCase() === tokenName.toLowerCase()) {
      return attributes.get('content') ?? null;
    }
  }
  return null;
}

export function hasSiteVerificationToken(html: string, expectedToken: string): boolean {
  return extractMetaToken(html, SITE_VERIFICATION_META_NAME) === expectedToken;
}
