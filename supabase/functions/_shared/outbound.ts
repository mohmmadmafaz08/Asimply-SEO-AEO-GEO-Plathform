import { lookup } from 'node:dns/promises';
import { isIPv4, isIPv6 } from 'node:net';

const MAX_RESPONSE_BYTES = 512 * 1024;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 3;

export type OutboundSocketRuntime = {
  connect: (options: {
    hostname: string;
    port: number;
  }) => Promise<{
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
    close: () => void;
  }>;
  connectTls: (options: {
    hostname: string;
    port: number;
    serverName: string;
  }) => Promise<{
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
    close: () => void;
  }>;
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
};

function emitDiagnostic(
  options: FetchVerifiedTextOptions,
  event: string,
  details: Record<string, string | number | boolean> = {},
): void {
  options.onDiagnostic?.(event, details);
}

function isPrivateIPv4(address: string): boolean {
  const parts = address.split('.').map((part) => Number(part));
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a >= 224) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

function expandIPv6(address: string): string[] {
  const lower = address.toLowerCase();
  const parts = lower.split('::');
  const left = parts[0] ? parts[0].split(':').filter(Boolean) : [];
  const right = parts.length > 1 && parts[1] ? parts[1].split(':').filter(Boolean) : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0) return [];
  return [
    ...left,
    ...Array.from({ length: missing }, () => '0'),
    ...right,
  ].map((part) => part.padStart(4, '0'));
}

function isPrivateIPv6(address: string): boolean {
  if (!isIPv6(address)) return true;
  const lower = address.toLowerCase();
  if (
    lower === '::' ||
    lower === '::1' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb') ||
    lower.startsWith('ff') ||
    lower.startsWith('2001:db8') ||
    lower.startsWith('64:ff9b')
  ) {
    return true;
  }

  const expanded = expandIPv6(address);
  if (expanded.length !== 8) return true;
  if (expanded[0] === '0000' && expanded[1] === '0000' && expanded[2] === '0000' &&
      expanded[3] === '0000' && expanded[4] === '0000' &&
      expanded[5] === 'ffff') {
    const a = parseInt(expanded[6].slice(0, 2), 16);
    const b = parseInt(expanded[6].slice(2, 4), 16);
    const c = parseInt(expanded[7].slice(0, 2), 16);
    const d = parseInt(expanded[7].slice(2, 4), 16);
    return isPrivateIPv4(`${a}.${b}.${c}.${d}`);
  }
  return false;
}

export function isUnsafeIp(address: string): boolean {
  if (isIPv4(address)) return isPrivateIPv4(address);
  if (isIPv6(address)) return isPrivateIPv6(address);
  return true;
}

async function resolvePublicAddresses(hostname: string): Promise<string[]> {
  const resolved = await lookup(hostname, { all: true, verbatim: true });
  return [...new Set(resolved.map((entry) => entry.address))];
}

function filterPublicAddresses(addresses: string[]): string[] {
  const publicAddresses = [...new Set(addresses)].filter((address) => !isUnsafeIp(address));
  if (publicAddresses.length === 0) {
    throw new Error('Website resolved only to unsafe or unavailable addresses');
  }
  return publicAddresses;
}

function decodeChunked(body: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [];
  let offset = 0;
  while (offset < body.length) {
    let lineEnd = -1;
    for (let index = offset; index + 1 < body.length; index += 1) {
      if (body[index] === 13 && body[index + 1] === 10) {
        lineEnd = index;
        break;
      }
    }
    if (lineEnd < 0) break;
    const sizeText = new TextDecoder().decode(body.slice(offset, lineEnd));
    const size = Number.parseInt(sizeText.split(';')[0], 16);
    if (!Number.isFinite(size) || size < 0) break;
    if (size === 0) break;
    const dataStart = lineEnd + 2;
    const dataEnd = dataStart + size;
    if (dataEnd > body.length) break;
    chunks.push(body.slice(dataStart, dataEnd));
    offset = dataEnd + 2;
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(total);
  let destination = 0;
  for (const chunk of chunks) {
    output.set(chunk, destination);
    destination += chunk.length;
  }
  return output;
}

async function readSocket(
  socket: { readable: ReadableStream<Uint8Array> },
  options: FetchVerifiedTextOptions,
): Promise<Uint8Array> {
  const reader = socket.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(
      () => reject(new Error('Outbound website request timed out')),
      REQUEST_TIMEOUT_MS,
    );
  });

  try {
    while (true) {
      const { done, value } = await Promise.race([reader.read(), deadline]);
      if (done) break;
      if (!value) continue;
      total += value.length;
      if (total > MAX_RESPONSE_BYTES) {
        throw new Error('Outbound website response exceeded the size limit');
      }
      chunks.push(value);
    }
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
    reader.releaseLock();
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  emitDiagnostic(options, 'response_body_read', { bytes: total });
  return result;
}

function getSocketRuntime(): OutboundSocketRuntime {
  const runtime = globalThis as unknown as { Deno?: OutboundSocketRuntime };
  if (!runtime.Deno) {
    throw new Error('Pinned outbound connections are not supported by this runtime');
  }
  return runtime.Deno;
}

async function socketFetch(
  rawUrl: string,
  options: FetchVerifiedTextOptions,
  redirectCount = 0,
): Promise<{
  status: number;
  headers: Map<string, string>;
  body: Uint8Array;
}> {
  if (redirectCount > MAX_REDIRECTS) {
    throw new Error('Too many redirects');
  }

  const url = new URL(rawUrl);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS redirects are allowed');
  }
  if (url.username || url.password || url.hostname.includes(':')) {
    if (!isIPv6(url.hostname)) throw new Error('Invalid website URL');
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (hostname.includes('/') || hostname.includes('@')) {
    throw new Error('Invalid website URL');
  }
  emitDiagnostic(options, 'dns_resolution_started', { hostname });
  const resolveAddresses = options.transport?.resolveAddresses ?? resolvePublicAddresses;
  const resolvedAddresses = await resolveAddresses(hostname);
  const addresses = filterPublicAddresses(resolvedAddresses);
  emitDiagnostic(options, 'dns_resolution_completed', {
    hostname,
    resolved_count: resolvedAddresses.length,
    public_address_count: addresses.length,
  });
  const port = url.port
    ? Number(url.port)
    : url.protocol === 'https:' ? 443 : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid website port');
  }

  const runtime = options.transport?.runtime ?? getSocketRuntime();

  let socket:
    | Awaited<ReturnType<OutboundSocketRuntime['connect']>>
    | Awaited<ReturnType<OutboundSocketRuntime['connectTls']>>
    | undefined;
  let connectedAddress: string | undefined;
  let lastError: unknown;
  for (const [index, address] of addresses.entries()) {
    try {
      socket = url.protocol === 'https:'
        ? await runtime.connectTls({
            hostname: address,
            port,
            serverName: hostname,
          })
        : await runtime.connect({ hostname: address, port });
      connectedAddress = address;
      emitDiagnostic(options, 'connection_established', { attempt: index + 1 });
      break;
    } catch (error) {
      lastError = error;
      emitDiagnostic(options, 'connection_attempt_failed', {
        attempt: index + 1,
        error_name: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  }
  if (!socket || !connectedAddress) {
    throw new Error(lastError instanceof Error ? lastError.message : 'Could not connect to website');
  }

  try {
    const requestTarget = `${url.pathname || '/'}${url.search}`;
    const request = [
      `GET ${requestTarget} HTTP/1.1`,
      `Host: ${hostname}${port === 80 || port === 443 ? '' : `:${port}`}`,
      'User-Agent: Asimply-Site-Verification/1.0',
      'Accept: text/html,text/plain,*/*',
      'Connection: close',
      '',
      '',
    ].join('\r\n');
    const writer = socket.writable.getWriter();
    try {
      await writer.write(new TextEncoder().encode(request));
    } finally {
      writer.releaseLock();
    }
    emitDiagnostic(options, 'request_sent', { protocol: url.protocol });
    const responseBytes = await readSocket(socket, options);
    let separator = -1;
    for (let index = 0; index + 3 < responseBytes.length; index += 1) {
      if (
        responseBytes[index] === 13 &&
        responseBytes[index + 1] === 10 &&
        responseBytes[index + 2] === 13 &&
        responseBytes[index + 3] === 10
      ) {
        separator = index;
        break;
      }
    }
    if (separator < 0) throw new Error('Invalid HTTP response');
    const headerText = new TextDecoder('ascii', { fatal: false })
      .decode(responseBytes.slice(0, separator));
    const headerLines = headerText.split('\r\n');
    const statusMatch = /^HTTP\/1\.[01]\s+(\d{3})/.exec(headerLines[0] ?? '');
    if (!statusMatch) throw new Error('Invalid HTTP status');
    const status = Number(statusMatch[1]);
    emitDiagnostic(options, 'http_response_received', { status });
    const headers = new Map<string, string>();
    for (const line of headerLines.slice(1)) {
      const colon = line.indexOf(':');
      if (colon > 0) {
        headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
      }
    }
    let body = responseBytes.slice(separator + 4);
    if (headers.get('transfer-encoding')?.toLowerCase().includes('chunked')) {
      body = new Uint8Array(decodeChunked(body));
    }

    if (status >= 300 && status < 400) {
      const location = headers.get('location');
      if (!location) throw new Error('Redirect response has no Location header');
      const redirectUrl = new URL(location, url).toString();
      emitDiagnostic(options, 'redirect_received', {
        status,
        redirect_count: redirectCount + 1,
      });
      return socketFetch(redirectUrl, options, redirectCount + 1);
    }
    if (status < 200 || status >= 300) {
      throw new Error(`Website returned HTTP ${status}`);
    }
    return { status, headers, body };
  } finally {
    socket.close();
    emitDiagnostic(options, 'socket_closed', { redirect_count: redirectCount });
  }
}

export async function fetchVerifiedText(
  rawUrl: string,
  options: FetchVerifiedTextOptions = {},
): Promise<string> {
  const response = await socketFetch(rawUrl, options);
  return new TextDecoder().decode(response.body);
}
