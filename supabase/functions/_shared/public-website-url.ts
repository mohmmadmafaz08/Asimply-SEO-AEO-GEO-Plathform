import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const DNS_TIMEOUT_MS = 4_000;
const MAX_URL_LENGTH = 2_048;
const IPV4_BLOCKED_RANGES: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

const IPV6_BLOCKED_RANGES: Array<[string, number]> = [
  ['2001::', 23],
  ['2001:2::', 48],
  ['2001:10::', 28],
  ['2001:20::', 28],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
];

export type PublicWebsiteUrlErrorCode =
  | 'invalid_url'
  | 'unsafe_address'
  | 'dns_resolution_failed';

export class PublicWebsiteUrlError extends Error {
  constructor(
    public readonly code: PublicWebsiteUrlErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PublicWebsiteUrlError';
  }
}

type AddressResolver = (hostname: string) => Promise<string[]>;

async function resolveAddresses(hostname: string): Promise<string[]> {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((record) => record.address);
}

function ipv4ToBigInt(address: string): bigint | null {
  const parts = address.split('.');
  if (
    parts.length !== 4 ||
    parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)
  ) {
    return null;
  }
  return parts.reduce((value, part) => (value << 8n) | BigInt(Number(part)), 0n);
}

function ipv4InRange(address: string, range: string, prefix: number): boolean {
  const value = ipv4ToBigInt(address);
  const base = ipv4ToBigInt(range);
  if (value === null || base === null) return true;
  const shift = BigInt(32 - prefix);
  return (value >> shift) === (base >> shift);
}

function parseIPv6(address: string): bigint | null {
  let normalized = address.toLowerCase();
  const lastColon = normalized.lastIndexOf(':');
  const lastPart = normalized.slice(lastColon + 1);
  if (lastPart.includes('.')) {
    const ipv4Value = ipv4ToBigInt(lastPart);
    if (ipv4Value === null) return null;
    const high = Number((ipv4Value >> 16n) & 0xffffn).toString(16);
    const low = Number(ipv4Value & 0xffffn).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${high}:${low}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) {
    return null;
  }
  const groups = [
    ...left,
    ...Array.from({ length: missing }, () => '0'),
    ...right,
  ];
  if (groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return null;
  return groups.reduce((value, group) => (value << 16n) | BigInt(`0x${group}`), 0n);
}

function ipv6InRange(address: bigint, range: string, prefix: number): boolean {
  const base = parseIPv6(range);
  if (base === null) return true;
  const shift = BigInt(128 - prefix);
  return (address >> shift) === (base >> shift);
}

/** True for any address that is not a public unicast address (also for non-IP input). */
export function isUnsafeAddress(address: string): boolean {
  const ipVersion = isIP(address);
  if (ipVersion === 4) {
    return IPV4_BLOCKED_RANGES.some(([range, prefix]) =>
      ipv4InRange(address, range, prefix)
    );
  }
  if (ipVersion !== 6) return true;

  const value = parseIPv6(address);
  if (value === null) return true;

  if (ipv6InRange(value, '::ffff:0:0', 96)) {
    const ipv4 = value & 0xffffffffn;
    const octets = [
      Number((ipv4 >> 24n) & 0xffn),
      Number((ipv4 >> 16n) & 0xffn),
      Number((ipv4 >> 8n) & 0xffn),
      Number(ipv4 & 0xffn),
    ];
    const mapped = octets.join('.');
    return IPV4_BLOCKED_RANGES.some(([range, prefix]) =>
      ipv4InRange(mapped, range, prefix)
    );
  }

  const isGlobalUnicast = ipv6InRange(value, '2000::', 3);
  const isSpecialUse = IPV6_BLOCKED_RANGES.some(([range, prefix]) =>
    ipv6InRange(value, range, prefix)
  );
  return !isGlobalUnicast || isSpecialUse;
}

export function parseWebsiteUrl(value: string): URL {
  if (!value || value.length > MAX_URL_LENGTH) {
    throw new PublicWebsiteUrlError('invalid_url', 'Enter a valid website URL.');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PublicWebsiteUrlError('invalid_url', 'Enter a valid absolute website URL.');
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username.length > 0 ||
    url.password.length > 0
  ) {
    throw new PublicWebsiteUrlError(
      'invalid_url',
      'Only public HTTP or HTTPS website URLs are supported.',
    );
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!hostname || hostname.length > 253) {
    throw new PublicWebsiteUrlError('invalid_url', 'Enter a valid website hostname.');
  }
  const ipVersion = isIP(hostname);
  if (
    ipVersion === 0 &&
    (
      hostname.split('.').length < 2 ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      hostname.endsWith('.lan') ||
      hostname.endsWith('.home') ||
      hostname.endsWith('.intranet') ||
      hostname.endsWith('.corp') ||
      hostname.endsWith('.onion') ||
      hostname.endsWith('.test') ||
      hostname.endsWith('.invalid') ||
      hostname.endsWith('.arpa') ||
      hostname.split('.').some((label) =>
        !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)
      )
    )
  ) {
    throw new PublicWebsiteUrlError(
      'unsafe_address',
      'Only publicly resolvable website hostnames are allowed.',
    );
  }
  if (ipVersion !== 0 && isUnsafeAddress(hostname)) {
    throw new PublicWebsiteUrlError(
      'unsafe_address',
      'Private, reserved, and internal network addresses are not allowed.',
    );
  }
  url.hash = '';
  return url;
}

export async function validatePublicWebsiteUrl(
  value: string,
  resolver: AddressResolver = resolveAddresses,
): Promise<string> {
  const url = parseWebsiteUrl(value.trim());
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isIP(hostname) !== 0) return url.toString();

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const addresses = await Promise.race([
      resolver(hostname),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error('DNS resolution timed out')),
          DNS_TIMEOUT_MS,
        );
      }),
    ]);
    if (addresses.length === 0 || addresses.some(isUnsafeAddress)) {
      throw new PublicWebsiteUrlError(
        'unsafe_address',
        'The website resolves to a private, reserved, or internal network address.',
      );
    }
    return url.toString();
  } catch (error) {
    if (error instanceof PublicWebsiteUrlError) throw error;
    throw new PublicWebsiteUrlError(
      'dns_resolution_failed',
      'Could not verify that the website resolves to public IP addresses.',
    );
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
