import {
  type FetchVerifiedTextOptions,
  OutboundError,
  type VerifiedTextResponse,
} from '../_shared/outbound.ts';
import { checkSiteVerificationToken } from '../_shared/site-verification-meta.ts';
import { type OwnershipFailure, ownershipFailureFromOutbound } from './errors.ts';
import type { VerificationLogger } from './log.ts';

export type FetchText = (url: string, options: FetchVerifiedTextOptions) => Promise<VerifiedTextResponse>;
export type ResolveTxt = (name: string) => Promise<string[]>;

export type OwnershipCheckInput = {
  domain: string;
  normalizedUrl: string;
  method: string;
  token: string;
};

export type OwnershipCheckDeps = {
  fetchText: FetchText;
  resolveTxt: ResolveTxt;
  log: VerificationLogger;
};

export class DnsLookupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DnsLookupError';
  }
}

export const DNS_TXT_RECORD_PREFIX = '_asimply-verify';

function buildRootUrl(input: OwnershipCheckInput, pathname: string): URL | OwnershipFailure {
  let url: URL;
  try {
    url = new URL(input.normalizedUrl);
  } catch {
    return { code: 'INVALID_WEBSITE_URL', message: 'The saved website URL is invalid.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { code: 'INVALID_WEBSITE_URL', message: 'The website URL must use HTTP or HTTPS.' };
  }
  if (url.hostname.toLowerCase().replace(/\.$/, '') !== input.domain) {
    return { code: 'INVALID_WEBSITE_URL', message: 'The saved website URL does not match the project domain.' };
  }
  url.pathname = pathname;
  url.search = '';
  url.hash = '';
  return url;
}

async function fetchForCheck(
  url: URL,
  deps: OwnershipCheckDeps,
): Promise<VerifiedTextResponse | OwnershipFailure> {
  deps.log('verification.fetch.started', { hostname: url.hostname, path: url.pathname });
  try {
    const response = await deps.fetchText(url.toString(), {
      onDiagnostic: (event, details) => deps.log(`verification.outbound.${event}`, details),
    });
    deps.log('verification.fetch.completed', {
      http_status: response.status,
      final_host: new URL(response.finalUrl).hostname,
      content_type: response.contentType.slice(0, 100),
      bytes: response.text.length,
    });
    return response;
  } catch (error) {
    if (!(error instanceof OutboundError)) throw error;
    deps.log('verification.fetch.completed', { failed: true, outbound_code: error.code });
    return ownershipFailureFromOutbound(error);
  }
}

async function checkHtmlMeta(input: OwnershipCheckInput, deps: OwnershipCheckDeps) {
  const url = buildRootUrl(input, '/');
  if (!(url instanceof URL)) return url;
  deps.log('verification.url.validated', { hostname: url.hostname, protocol: url.protocol });
  const response = await fetchForCheck(url, deps);
  if ('code' in response) return response;

  const contentType = response.contentType.toLowerCase();
  if (contentType && !contentType.includes('html')) {
    return {
      code: 'INVALID_WEBSITE_RESPONSE',
      message: 'The homepage did not return an HTML document.',
    } satisfies OwnershipFailure;
  }
  const result = checkSiteVerificationToken(response.text, input.token);
  deps.log('verification.html.parsed', { meta_tag_present: result !== 'missing' });
  deps.log('verification.token.checked', { matched: result === 'matched' });
  if (result === 'missing') {
    return {
      code: 'META_TAG_NOT_FOUND',
      message: "The verification meta tag was not found in your homepage's <head>.",
    } satisfies OwnershipFailure;
  }
  if (result === 'mismatch') {
    return {
      code: 'VERIFICATION_TOKEN_MISMATCH',
      message: 'The verification meta tag was found, but its token does not match the current token. Update it to the latest token.',
    } satisfies OwnershipFailure;
  }
  return null;
}

async function checkFileUpload(input: OwnershipCheckInput, deps: OwnershipCheckDeps) {
  const url = buildRootUrl(input, '/asimply-verify.txt');
  if (!(url instanceof URL)) return url;
  deps.log('verification.url.validated', { hostname: url.hostname, protocol: url.protocol });
  const response = await fetchForCheck(url, deps);
  if ('code' in response) return response;
  const matched = response.text.trim() === input.token;
  deps.log('verification.token.checked', { matched });
  return matched ? null : {
    code: 'VERIFICATION_FILE_MISMATCH',
    message: 'The verification file does not contain exactly the current token.',
  } satisfies OwnershipFailure;
}

async function checkDnsTxt(input: OwnershipCheckInput, deps: OwnershipCheckDeps) {
  const recordName = `${DNS_TXT_RECORD_PREFIX}.${input.domain}`;
  let records: string[];
  try {
    records = await deps.resolveTxt(recordName);
  } catch (error) {
    if (!(error instanceof DnsLookupError)) throw error;
    deps.log('verification.dns.completed', { record_name: recordName, failed: true });
    return {
      code: 'DNS_LOOKUP_FAILED',
      message: 'The DNS lookup failed. Try again in a few minutes.',
    } satisfies OwnershipFailure;
  }
  const matched = records.some((record) => record.trim() === input.token);
  deps.log('verification.dns.completed', { record_name: recordName, record_count: records.length });
  deps.log('verification.token.checked', { matched });
  return matched ? null : {
    code: 'DNS_RECORD_NOT_FOUND',
    message: `The TXT record ${recordName} with the current token was not found. DNS changes can take time to propagate.`,
  } satisfies OwnershipFailure;
}

/** Returns null when ownership is proven, otherwise the reason it was not. */
export async function checkOwnership(
  input: OwnershipCheckInput,
  deps: OwnershipCheckDeps,
): Promise<OwnershipFailure | null> {
  if (input.method === 'html_meta') return checkHtmlMeta(input, deps);
  if (input.method === 'file_upload') return checkFileUpload(input, deps);
  if (input.method === 'dns_txt') return checkDnsTxt(input, deps);
  return { code: 'UNSUPPORTED_METHOD', message: 'Unsupported verification method.' };
}
