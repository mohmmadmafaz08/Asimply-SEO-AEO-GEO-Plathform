import { OutboundError } from '../outbound.ts';
import { PublicWebsiteUrlError, validatePublicWebsiteUrl } from '../public-website-url.ts';

/**
 * Checks, right before a provider request, that the URL's host still resolves only to public
 * addresses. Firecrawl then resolves and connects on its own network; that connection cannot be
 * pinned by Asimply, so this check narrows but does not remove the DNS-rebinding window there.
 */
export async function assertPublicDestination(
  url: string,
  resolver?: (hostname: string) => Promise<string[]>,
): Promise<void> {
  try {
    await validatePublicWebsiteUrl(url, resolver);
  } catch (error) {
    if (!(error instanceof PublicWebsiteUrlError)) throw error;
    if (error.code === 'dns_resolution_failed') {
      throw new OutboundError('DNS_RESOLUTION_FAILED', 'The website hostname could not be resolved');
    }
    throw new OutboundError('UNSAFE_DESTINATION', 'The URL does not resolve to public addresses only');
  }
}
