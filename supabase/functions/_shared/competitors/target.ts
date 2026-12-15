import { isIP } from 'node:net';
import { createCrawlScope } from '../crawl/scope.ts';
import { parseWebsiteUrl, PublicWebsiteUrlError } from '../public-website-url.ts';
import { MAX_COMPETITORS_PER_PROJECT } from './limits.ts';

// A user-supplied competitor URL becomes a target: a public domain name (never an IP address, an internal name, a
// non-default port or a URL with credentials), never the project's own site. Only the origin is kept: the crawl always
// starts at the homepage. DNS is checked again, and the address pinned, on every request (outbound.ts).

export type CompetitorTarget = {
  /** Lowercase host as entered (punycode for international names), with or without "www.". */
  host: string;
  /** The host without a leading "www.": the de-duplication and display key. */
  domain: string;
  /** The host and its www/apex counterpart: the only hosts a request, redirect or sitemap entry may reach. */
  allowedHosts: string[];
  /** Homepage URLs in the order they are tried: HTTPS first, HTTP only when HTTPS cannot be reached. */
  homepageUrls: [string, string];
};

export type TargetErrorCode =
  | 'invalid_url' | 'unsupported_scheme' | 'credentials' | 'port' | 'ip_address' | 'non_public_host' | 'own_domain';

export type TargetResult = { ok: true; target: CompetitorTarget } | { ok: false; code: TargetErrorCode; message: string };

const MESSAGES: Record<TargetErrorCode, string> = {
  invalid_url: 'Enter a valid website address.',
  unsupported_scheme: 'Only HTTP and HTTPS websites can be compared.',
  credentials: 'Website addresses with a user name or password are not allowed.',
  port: 'Website addresses with a port number are not allowed.',
  ip_address: 'Enter the competitor\'s domain name, not an IP address.',
  non_public_host: 'Only public website domains can be compared.',
  own_domain: 'This is your own website, not a competitor.',
};

const fail = (code: TargetErrorCode): TargetResult => ({ ok: false, code, message: MESSAGES[code] });
const bare = (hostname: string) => hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
const stripWww = (host: string) => (host.startsWith('www.') ? host.slice(4) : host);

function parseLoose(raw: string): URL | null {
  const value = raw.trim();
  if (!value || value.length > 2048) return null;
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
}

/** The project's host from its stored URL or domain; throws on a value the server should never hold. */
function projectHost(projectDomain: string): string {
  const parsed = parseLoose(projectDomain);
  if (!parsed?.hostname) throw new Error('The project domain is not a valid host');
  return stripWww(bare(parsed.hostname));
}

/** Same registrable site, or one is a subdomain of the other (blog.example.com is the owner's too). */
function isOwnSite(host: string, own: string): boolean {
  const candidate = stripWww(host);
  return candidate === own || candidate.endsWith(`.${own}`) || own.endsWith(`.${candidate}`);
}

export function parseCompetitorTarget(raw: string, options: { projectDomain: string }): TargetResult {
  const url = parseLoose(raw);
  if (!url) return fail('invalid_url');
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return fail('unsupported_scheme');
  if (url.username || url.password) return fail('credentials');
  if (url.port !== '') return fail('port');
  const host = bare(url.hostname);
  if (!host) return fail('invalid_url');
  if (isIP(host) !== 0) return fail('ip_address');
  try {
    parseWebsiteUrl(`https://${host}/`);
  } catch (error) {
    if (error instanceof PublicWebsiteUrlError) return fail(error.code === 'unsafe_address' ? 'non_public_host' : 'invalid_url');
    throw error;
  }
  if (isOwnSite(host, projectHost(options.projectDomain))) return fail('own_domain');
  const homepage = `https://${host}/`;
  return {
    ok: true,
    target: {
      host,
      domain: stripWww(host),
      allowedHosts: [...createCrawlScope(homepage).hosts].sort(),
      homepageUrls: [homepage, `http://${host}/`],
    },
  };
}

/** The project's own homepage as a crawl target. The caller has checked that the organization verified the domain. */
export function ownSiteTarget(normalizedUrl: string): CompetitorTarget | null {
  const url = parseLoose(normalizedUrl);
  if (!url || isIP(bare(url.hostname)) !== 0) return null;
  const host = bare(url.hostname);
  try {
    parseWebsiteUrl(`https://${host}/`);
  } catch {
    return null;
  }
  return { host, domain: stripWww(host), allowedHosts: [...createCrawlScope(`https://${host}/`).hosts].sort(),
    homepageUrls: [`https://${host}/`, `http://${host}/`] };
}

export type TargetPlan = {
  targets: CompetitorTarget[];
  rejected: Array<{ index: number; code: TargetErrorCode | 'duplicate' | 'over_limit' }>;
};

/** Validates a project's competitor list: one target per domain, at most MAX_COMPETITORS_PER_PROJECT, in input order. */
export function planCompetitorTargets(raws: string[], options: { projectDomain: string }): TargetPlan {
  const plan: TargetPlan = { targets: [], rejected: [] };
  const seen = new Set<string>();
  raws.forEach((raw, index) => {
    const result = parseCompetitorTarget(raw, options);
    if (!result.ok) plan.rejected.push({ index, code: result.code });
    else if (seen.has(result.target.domain)) plan.rejected.push({ index, code: 'duplicate' });
    else if (plan.targets.length >= MAX_COMPETITORS_PER_PROJECT) plan.rejected.push({ index, code: 'over_limit' });
    else {
      seen.add(result.target.domain);
      plan.targets.push(result.target);
    }
  });
  return plan;
}
