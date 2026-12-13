import { lookup } from 'node:dns/promises';
import {
  concatChunks,
  headBlockLength,
  InvalidHttpResponseError,
  messageFraming,
  parseHttpHead,
  parseHttpResponse,
} from './http-response.ts';
import { isUnsafeAddress } from './public-website-url.ts';

const MAX_RESPONSE_BYTES = 512 * 1024;
const TOTAL_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
const DEFAULT_USER_AGENT = 'Asimply-Site-Verification/1.0';
const DEFAULT_ACCEPT = 'text/html,text/plain;q=0.9,*/*;q=0.1';

export type OutboundSocket = {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  close: () => void;
  handshake?: () => Promise<unknown>;
};

// Deno.connectTls has no SNI/server-name option: given an IP it validates the
// certificate against that IP and the handshake fails. To pin the validated IP and
// still verify the real hostname, open TCP to the IP and upgrade with startTls.
export type OutboundSocketRuntime = {
  connect: (options: { hostname: string; port: number }) => Promise<OutboundSocket>;
  startTls: (conn: OutboundSocket, options: { hostname: string }) => Promise<OutboundSocket>;
};

export type OutboundDiagnostic = (
  event: string,
  details: Record<string, string | number | boolean>,
) => void;

export type OutboundTransport = {
  resolveAddresses: (hostname: string) => Promise<string[]>;
  runtime: OutboundSocketRuntime;
};

export type FetchVerifiedTextOptions = {
  onDiagnostic?: OutboundDiagnostic;
  transport?: OutboundTransport;
  timeoutMs?: number;
  /** Response size cap in bytes (headers and body). Default 512 KiB. */
  maxBytes?: number;
  /** Redirects followed before TOO_MANY_REDIRECTS. Default 3. */
  maxRedirects?: number;
  userAgent?: string;
  accept?: string;
  /**
   * Called for the first URL and every redirect target before any DNS lookup or
   * connection; throw an OutboundError to refuse the destination (e.g. crawl scope).
   */
  validateUrl?: (url: URL) => void;
  /**
   * Local tests only (WORDPRESS_LOCAL_TEST, gated on a local Supabase stack by the caller): also accept loopback and
   * RFC 1918 addresses, such as a WordPress container on the Docker network. Link-local, metadata and every other
   * reserved range stay refused.
   */
  allowPrivateAddresses?: boolean;
};

export type VerifiedTextResponse = {
  status: number;
  finalUrl: string;
  contentType: string;
  text: string;
};

export type VerifiedResponse = {
  status: number;
  finalUrl: string;
  headers: Headers;
  body: Uint8Array;
  /** Each hop that answered with a redirect, in order. */
  redirectChain: Array<{ url: string; status: number }>;
};

export type OutboundErrorCode =
  | 'INVALID_WEBSITE_URL'
  | 'UNSAFE_DESTINATION'
  | 'DNS_RESOLUTION_FAILED'
  | 'WEBSITE_UNREACHABLE'
  | 'WEBSITE_TIMEOUT'
  | 'TOO_MANY_REDIRECTS'
  | 'REDIRECT_LOOP'
  | 'RESPONSE_TOO_LARGE'
  | 'RESPONSE_READ_FAILED'
  | 'INVALID_HTTP_RESPONSE'
  | 'HTTP_ERROR_STATUS'
  | 'SEND_WINDOW_EXPIRED'
  | 'REQUEST_REFUSED';

export class OutboundError extends Error {
  /** fetchVerifiedRequest only: whether any request byte may have reached the server (a timeout after that is uncertain). */
  requestSent: boolean;

  constructor(
    readonly code: OutboundErrorCode,
    message: string,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.requestSent = false;
    this.name = 'OutboundError';
  }
}

/** One definition of "not a public address" for every outbound path (public-website-url.ts). */
export const isUnsafeIp = isUnsafeAddress;

/** IPv4 loopback and RFC 1918 only (used for local tests); never link-local (169.254/16, metadata) or IPv6. */
export function isPrivateLanAddress(address: string): boolean {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

async function resolveSystemAddresses(hostname: string): Promise<string[]> {
  const resolved = await lookup(hostname, { all: true, verbatim: true });
  return [...new Set(resolved.map((entry) => entry.address))];
}

type Deadline = {
  race: <T>(work: Promise<T>) => Promise<T>;
  expired: () => boolean;
  clear: () => void;
};

function createDeadline(ms: number): Deadline {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let didExpire = false;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      didExpire = true;
      reject(new OutboundError('WEBSITE_TIMEOUT', 'The website did not respond in time'));
    }, ms);
  });
  // The deadline may fire while no race is pending; never leave it unhandled.
  timeout.catch(() => undefined);
  return {
    race: (work) => Promise.race([work, timeout]),
    expired: () => didExpire,
    clear: () => clearTimeout(timer),
  };
}

// Deno closes a connection's resource itself once its readable side reaches EOF,
// so a later explicit close() throws "BadResource: Bad resource ID". Closing is
// cleanup only: it must never replace the outcome of the request.
function closeQuietly(socket: OutboundSocket, options: FetchVerifiedTextOptions): void {
  try {
    socket.close();
    options.onDiagnostic?.('socket_closed', { already_released: false });
  } catch (error) {
    options.onDiagnostic?.('socket_closed', {
      already_released: true,
      error_name: error instanceof Error ? error.name : 'UnknownError',
    });
  }
}

function parseTargetUrl(raw: string | URL): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new OutboundError('INVALID_WEBSITE_URL', 'The website URL is invalid');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new OutboundError('INVALID_WEBSITE_URL', 'Only HTTP and HTTPS URLs are allowed');
  }
  if (url.username || url.password) {
    throw new OutboundError('INVALID_WEBSITE_URL', 'URLs with credentials are not allowed');
  }
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new OutboundError('INVALID_WEBSITE_URL', 'The website port is invalid');
  }
  return url;
}

function bareHostname(url: URL): string {
  return url.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '').replace(/\.$/, '');
}

function stripWww(hostname: string): string {
  return hostname.startsWith('www.') ? hostname.slice(4) : hostname;
}

// A redirect may switch scheme or add/remove "www.", but never leave the site:
// following an open redirect to another host would let a third party prove ownership.
function assertSameSite(origin: URL, next: URL): void {
  if (stripWww(bareHostname(origin)) !== stripWww(bareHostname(next))) {
    throw new OutboundError(
      'UNSAFE_DESTINATION',
      'The website redirected to a different domain',
    );
  }
}

async function resolveSafeAddresses(
  hostname: string,
  options: FetchVerifiedTextOptions,
  deadline: Deadline,
): Promise<string[]> {
  options.onDiagnostic?.('dns_resolution_started', { hostname });
  const resolve = options.transport?.resolveAddresses ?? resolveSystemAddresses;
  let resolved: string[];
  try {
    resolved = await deadline.race(resolve(hostname));
  } catch (error) {
    if (error instanceof OutboundError) throw error;
    throw new OutboundError('DNS_RESOLUTION_FAILED', 'The website hostname could not be resolved');
  }
  const acceptable = (address: string) => !isUnsafeIp(address) || (options.allowPrivateAddresses === true && isPrivateLanAddress(address));
  const safe = [...new Set(resolved)].filter(acceptable);
  options.onDiagnostic?.('dns_resolution_completed', {
    hostname,
    resolved_count: resolved.length,
    public_address_count: safe.length,
  });
  if (resolved.length === 0) {
    throw new OutboundError('DNS_RESOLUTION_FAILED', 'The website hostname could not be resolved');
  }
  // Any non-public record refuses the name: a mix of public and private answers is a
  // rebinding pattern, and connecting to "the public one" would still trust that DNS.
  if (safe.length !== new Set(resolved).size) {
    throw new OutboundError('UNSAFE_DESTINATION', 'The website resolves to non-public addresses');
  }
  return safe;
}

async function connectPinned(
  url: URL,
  addresses: string[],
  options: FetchVerifiedTextOptions,
  deadline: Deadline,
): Promise<OutboundSocket> {
  const runtime = options.transport?.runtime ?? getSocketRuntime();
  const hostname = bareHostname(url);
  const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
  let tlsFailure: unknown;
  for (const [index, address] of addresses.entries()) {
    const attempt = openConnection(runtime, address, hostname, port, url.protocol === 'https:', options);
    // If the deadline wins, release a connection that completes afterwards.
    attempt.then((late) => { if (deadline.expired()) closeQuietly(late, options); }, () => undefined);
    try {
      const socket = await deadline.race(attempt);
      options.onDiagnostic?.('connection_established', { attempt: index + 1, tls: url.protocol === 'https:' });
      return socket;
    } catch (error) {
      if (error instanceof OutboundError) throw error;
      if (error instanceof TlsHandshakeError) tlsFailure = error;
      options.onDiagnostic?.('connection_attempt_failed', { attempt: index + 1, ...errorDetails(error) });
    }
  }
  throw new OutboundError(
    'WEBSITE_UNREACHABLE',
    tlsFailure
      ? 'A secure (TLS) connection to the website could not be established'
      : 'Could not connect to the website',
  );
}

class TlsHandshakeError extends Error {
  constructor(override readonly cause: unknown) {
    super('TLS handshake failed');
    this.name = 'TlsHandshakeError';
  }
}

export function errorDetails(error: unknown): Record<string, string> {
  const inner = error instanceof TlsHandshakeError ? error.cause : error;
  if (!(inner instanceof Error)) return { error_name: 'UnknownError' };
  // Runtime network/TLS messages carry no secrets; cap their length for the logs.
  return { error_name: inner.name, error_message: inner.message.slice(0, 200) };
}

async function openConnection(
  runtime: OutboundSocketRuntime,
  address: string,
  hostname: string,
  port: number,
  secure: boolean,
  options: FetchVerifiedTextOptions,
): Promise<OutboundSocket> {
  const tcp = await runtime.connect({ hostname: address, port });
  if (!secure) return tcp;
  let tls: OutboundSocket | undefined;
  try {
    tls = await runtime.startTls(tcp, { hostname });
    // Complete the handshake now, so certificate errors are reported as TLS failures
    // instead of surfacing later as an unreadable response.
    await tls.handshake?.();
    return tls;
  } catch (error) {
    closeQuietly(tls ?? tcp, options);
    throw new TlsHandshakeError(error);
  }
}

async function readAll(
  socket: OutboundSocket,
  options: FetchVerifiedTextOptions,
  deadline: Deadline,
): Promise<Uint8Array> {
  const maxBytes = options.maxBytes ?? MAX_RESPONSE_BYTES;
  const reader = socket.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let failure: unknown;
  let endedBy = 'eof';
  try {
    while (true) {
      const { done, value } = await deadline.race(reader.read());
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        throw new OutboundError('RESPONSE_TOO_LARGE', 'The website response exceeded the size limit');
      }
      chunks.push(value);
      // Stop at the end of the message rather than waiting for the peer to close.
      if (messageFraming(concatChunks(chunks)) === 'complete') {
        endedBy = 'framing';
        break;
      }
    }
  } catch (error) {
    if (error instanceof OutboundError) {
      failure = error;
    } else if (total > 0 && messageFraming(concatChunks(chunks)) === 'close-delimited') {
      // A close-delimited body ends when the peer closes. Servers that close without a
      // TLS close_notify make the runtime raise an error here; the body is still whole.
      endedBy = 'peer_close_error';
      options.onDiagnostic?.('response_read_ended_by_error', { bytes: total, ...errorDetails(error) });
    } else {
      options.onDiagnostic?.('response_read_failed', { bytes: total, ...errorDetails(error) });
      failure = new OutboundError('RESPONSE_READ_FAILED', 'The website response could not be read');
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    try {
      reader.releaseLock();
    } catch {
      // The stream is already released or errored; nothing left to clean up.
    }
  }
  if (failure) throw failure;
  options.onDiagnostic?.('response_body_read', { bytes: total, ended_by: endedBy });
  return concatChunks(chunks);
}

function getSocketRuntime(): OutboundSocketRuntime {
  const runtime = globalThis as unknown as { Deno?: OutboundSocketRuntime };
  if (!runtime.Deno) {
    throw new OutboundError('WEBSITE_UNREACHABLE', 'Pinned outbound connections are not supported');
  }
  return runtime.Deno;
}

type RequestExtras = { headers?: Array<[string, string]>; body?: Uint8Array };

async function sendRequest(
  socket: OutboundSocket,
  url: URL,
  method: 'GET' | 'HEAD' | 'POST',
  options: FetchVerifiedTextOptions & { writeBy?: number },
  deadline: Deadline,
  extras: RequestExtras = {},
): Promise<void> {
  // An authorized link check must be written inside its window, or not at all (crawl delay).
  if (options.writeBy !== undefined && Date.now() > options.writeBy) {
    throw new OutboundError('SEND_WINDOW_EXPIRED', 'The request was not sent within its authorized window');
  }
  // URL.host omits the scheme's default port, as the Host header requires.
  const head = [
    `${method} ${url.pathname || '/'}${url.search} HTTP/1.1`,
    `Host: ${url.host}`,
    `User-Agent: ${options.userAgent ?? DEFAULT_USER_AGENT}`,
    `Accept: ${options.accept ?? DEFAULT_ACCEPT}`,
    'Accept-Encoding: identity',
    'Connection: close',
    ...(extras.headers ?? []).map(([name, value]) => `${name}: ${value}`),
    ...(extras.body ? [`Content-Length: ${extras.body.length}`] : []),
    '',
    '',
  ].join('\r\n');
  const request = extras.body ? concatChunks([new TextEncoder().encode(head), extras.body]) : new TextEncoder().encode(head);
  const writer = socket.writable.getWriter();
  try {
    await deadline.race(writer.write(request));
  } catch (error) {
    if (error instanceof OutboundError) throw error;
    options.onDiagnostic?.('request_write_failed', errorDetails(error));
    throw new OutboundError('WEBSITE_UNREACHABLE', 'Could not send the request to the website');
  } finally {
    writer.releaseLock();
  }
  options.onDiagnostic?.('request_sent', { protocol: url.protocol });
}

async function fetchOnce(
  url: URL,
  options: FetchVerifiedTextOptions,
  deadline: Deadline,
) {
  const addresses = await resolveSafeAddresses(bareHostname(url), options, deadline);
  const socket = await connectPinned(url, addresses, options, deadline);
  try {
    await sendRequest(socket, url, 'GET', options, deadline);
    const bytes = await readAll(socket, options, deadline);
    try {
      return parseHttpResponse(bytes);
    } catch (error) {
      if (error instanceof InvalidHttpResponseError) {
        throw new OutboundError('INVALID_HTTP_RESPONSE', 'The website returned an invalid HTTP response');
      }
      throw error;
    }
  } finally {
    closeQuietly(socket, options);
  }
}

/**
 * GET over a pinned, validated connection. Redirects are followed manually: every target is
 * parsed, kept on the same site, passed to `validateUrl`, then resolved and re-checked before
 * connecting. Returns the final response whatever its status.
 */
export async function fetchVerified(
  rawUrl: string,
  options: FetchVerifiedTextOptions = {},
): Promise<VerifiedResponse> {
  const origin = parseTargetUrl(rawUrl);
  options.validateUrl?.(origin);
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  const deadline = createDeadline(options.timeoutMs ?? TOTAL_TIMEOUT_MS);
  const redirectChain: VerifiedResponse['redirectChain'] = [];
  // URLs already requested (without fragment): a redirect back to one of them is a loop.
  const visited = new Set<string>();
  const withoutFragment = (value: URL) => value.href.replace(/#.*$/, '');
  try {
    let url = origin;
    for (let redirects = 0; ; redirects += 1) {
      visited.add(withoutFragment(url));
      const response = await fetchOnce(url, options, deadline);
      options.onDiagnostic?.('http_response_received', { status: response.status });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new OutboundError('INVALID_HTTP_RESPONSE', 'Redirect response has no Location header');
        }
        let target: URL;
        try {
          target = new URL(location, url);
        } catch {
          throw new OutboundError('INVALID_HTTP_RESPONSE', 'Redirect response has an invalid Location header');
        }
        if (visited.has(withoutFragment(target))) {
          throw new OutboundError('REDIRECT_LOOP', 'The website redirects in a loop');
        }
        if (redirects >= maxRedirects) {
          throw new OutboundError('TOO_MANY_REDIRECTS', 'The website redirected too many times');
        }
        const next = parseTargetUrl(target);
        assertSameSite(origin, next);
        options.validateUrl?.(next);
        options.onDiagnostic?.('redirect_received', { status: response.status, redirect_count: redirects + 1 });
        redirectChain.push({ url: url.toString(), status: response.status });
        url = next;
        continue;
      }
      return {
        status: response.status,
        finalUrl: url.toString(),
        headers: new Headers([...response.headers.entries()]),
        body: response.body,
        redirectChain,
      };
    }
  } finally {
    deadline.clear();
  }
}

const MAX_HEAD_BYTES = 32 * 1024;

/** Reads until the status line and headers are complete; the body is never downloaded. */
async function readHead(socket: OutboundSocket, deadline: Deadline): Promise<Uint8Array> {
  const reader = socket.readable.getReader();
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await deadline.race(reader.read());
      if (done) throw new OutboundError('INVALID_HTTP_RESPONSE', 'The website closed the connection before the headers');
      chunks.push(value);
      const bytes = concatChunks(chunks);
      const length = headBlockLength(bytes);
      if (length >= 0 && length <= MAX_HEAD_BYTES) return bytes;
      if (length >= 0 || bytes.length > MAX_HEAD_BYTES) {
        throw new OutboundError('RESPONSE_TOO_LARGE', 'The website response headers exceeded the size limit');
      }
    }
  } catch (error) {
    if (error instanceof OutboundError) throw error;
    throw new OutboundError('RESPONSE_READ_FAILED', 'The website response could not be read');
  } finally {
    // Cancelling the reader abandons the rest of the body (a GET may announce megabytes).
    void reader.cancel().catch(() => undefined);
  }
}

export type ResponseHead = { status: number; headers: Map<string, string> };

/**
 * One HEAD or GET over a pinned, validated connection, reading only the status line and headers
 * (at most 32 KiB). Redirects are not followed: the caller re-validates every hop itself.
 */
export async function fetchResponseHead(
  rawUrl: string,
  options: FetchVerifiedTextOptions & { method: 'GET' | 'HEAD'; writeBy?: number },
): Promise<ResponseHead> {
  const url = parseTargetUrl(rawUrl);
  options.validateUrl?.(url);
  const deadline = createDeadline(options.timeoutMs ?? TOTAL_TIMEOUT_MS);
  try {
    const addresses = await resolveSafeAddresses(bareHostname(url), options, deadline);
    const socket = await connectPinned(url, addresses, options, deadline);
    try {
      await sendRequest(socket, url, options.method, options, deadline);
      const bytes = await readHead(socket, deadline);
      try {
        return parseHttpHead(bytes);
      } catch (error) {
        if (error instanceof InvalidHttpResponseError) {
          throw new OutboundError('INVALID_HTTP_RESPONSE', 'The website returned an invalid HTTP response');
        }
        throw error;
      }
    } finally {
      closeQuietly(socket, options);
    }
  } finally {
    deadline.clear();
  }
}

export async function fetchVerifiedText(
  rawUrl: string,
  options: FetchVerifiedTextOptions = {},
): Promise<VerifiedTextResponse> {
  const response = await fetchVerified(rawUrl, options);
  if (response.status < 200 || response.status >= 300) {
    throw new OutboundError('HTTP_ERROR_STATUS', `The website returned HTTP ${response.status}`, response.status);
  }
  return {
    status: response.status,
    finalUrl: response.finalUrl,
    contentType: response.headers.get('content-type') ?? '',
    text: new TextDecoder().decode(response.body),
  };
}

const MAX_REQUEST_BODY_BYTES = 16 * 1024;
const HEADER_VALUE = /^[\x20-\x7e]{1,1024}$/;

export type VerifiedRequestOptions = FetchVerifiedTextOptions & {
  method: 'GET' | 'POST';
  /** The Authorization header value (never logged or put in an error). */
  authorization: string;
  /** A JSON request body (at most 16 KiB); sent with Content-Type: application/json. */
  json?: string;
  /** The only path prefix this request may use, e.g. /wp-json/asimply/v1/. */
  pathPrefix: string;
};

export type VerifiedRequestResponse = { status: number; headers: Headers; body: Uint8Array };

/**
 * One authenticated GET or POST over a pinned, validated connection (the same DNS checks, IP pinning, size and time
 * caps as fetchVerified). Redirects are never followed: a redirect would carry the credentials to another URL, so a
 * 3xx is returned to the caller, which refuses it. Only the fixed headers plus Authorization and Content-Type are sent,
 * and only paths under pathPrefix. Errors carry requestSent: false when no request byte can have reached the server.
 */
export async function fetchVerifiedRequest(rawUrl: string, options: VerifiedRequestOptions): Promise<VerifiedRequestResponse> {
  const url = parseTargetUrl(rawUrl);
  if (!options.pathPrefix.startsWith('/') || !options.pathPrefix.endsWith('/') || !url.pathname.startsWith(options.pathPrefix)) {
    throw new OutboundError('REQUEST_REFUSED', 'The request path is not allowed');
  }
  if (url.hash) throw new OutboundError('REQUEST_REFUSED', 'The request URL must not have a fragment');
  if (!HEADER_VALUE.test(options.authorization)) throw new OutboundError('REQUEST_REFUSED', 'The authorization header is invalid');
  const body = options.json === undefined ? undefined : new TextEncoder().encode(options.json);
  if (body && body.length > MAX_REQUEST_BODY_BYTES) throw new OutboundError('REQUEST_REFUSED', 'The request body is too large');
  if (body && options.method !== 'POST') throw new OutboundError('REQUEST_REFUSED', 'Only POST requests carry a body');
  options.validateUrl?.(url);
  const headers: Array<[string, string]> = [['Authorization', options.authorization]];
  if (body) headers.push(['Content-Type', 'application/json; charset=utf-8']);
  const deadline = createDeadline(options.timeoutMs ?? TOTAL_TIMEOUT_MS);
  let sent = false;
  try {
    const addresses = await resolveSafeAddresses(bareHostname(url), options, deadline);
    const socket = await connectPinned(url, addresses, options, deadline);
    try {
      sent = true;
      await sendRequest(socket, url, options.method, { ...options, accept: 'application/json' }, deadline, { headers, body });
      const bytes = await readAll(socket, options, deadline);
      try {
        const response = parseHttpResponse(bytes);
        return { status: response.status, headers: new Headers([...response.headers.entries()]), body: response.body };
      } catch (error) {
        if (error instanceof InvalidHttpResponseError) {
          throw new OutboundError('INVALID_HTTP_RESPONSE', 'The website returned an invalid HTTP response');
        }
        throw error;
      }
    } finally {
      closeQuietly(socket, options);
    }
  } catch (error) {
    const failure = error instanceof OutboundError ? error : new OutboundError('WEBSITE_UNREACHABLE', 'The request to the website failed');
    failure.requestSent = sent;
    throw failure;
  } finally {
    deadline.clear();
  }
}