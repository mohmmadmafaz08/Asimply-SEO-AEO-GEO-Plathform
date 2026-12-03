export type ParsedHttpResponse = {
  status: number;
  headers: Map<string, string>;
  body: Uint8Array;
};

export class InvalidHttpResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidHttpResponseError';
  }
}

function findHeaderEnd(bytes: Uint8Array): number {
  for (let index = 0; index + 3 < bytes.length; index += 1) {
    if (
      bytes[index] === 13 && bytes[index + 1] === 10 &&
      bytes[index + 2] === 13 && bytes[index + 3] === 10
    ) {
      return index;
    }
  }
  return -1;
}

/** Length of the status line and header block including the blank line, or -1 while incomplete. */
export function headBlockLength(bytes: Uint8Array): number {
  const separator = findHeaderEnd(bytes);
  return separator < 0 ? -1 : separator + 4;
}

/** Status and headers only (link checks never need the body). */
export function parseHttpHead(bytes: Uint8Array): { status: number; headers: Map<string, string> } {
  const separator = findHeaderEnd(bytes);
  if (separator < 0) throw new InvalidHttpResponseError('Invalid HTTP response');
  const lines = new TextDecoder('ascii').decode(bytes.slice(0, separator)).split('\r\n');
  const statusMatch = /^HTTP\/1\.[01]\s+(\d{3})/.exec(lines[0] ?? '');
  if (!statusMatch) throw new InvalidHttpResponseError('Invalid HTTP status line');
  const headers = new Map<string, string>();
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  return { status: Number(statusMatch[1]), headers };
}

export function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.length;
  }
  return output;
}

export function decodeChunked(body: Uint8Array): Uint8Array {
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
    const size = Number.parseInt(sizeText.split(';')[0].trim(), 16);
    if (!Number.isFinite(size) || size < 0) {
      throw new InvalidHttpResponseError('Invalid chunked transfer encoding');
    }
    if (size === 0) break;
    const dataStart = lineEnd + 2;
    const dataEnd = dataStart + size;
    if (dataEnd > body.length) {
      chunks.push(body.slice(dataStart));
      break;
    }
    chunks.push(body.slice(dataStart, dataEnd));
    offset = dataEnd + 2;
  }
  return concatChunks(chunks);
}

export type MessageFraming = 'incomplete' | 'complete' | 'close-delimited';

function hasFinalChunk(body: Uint8Array): boolean {
  let offset = 0;
  while (offset < body.length) {
    let lineEnd = -1;
    for (let index = offset; index + 1 < body.length; index += 1) {
      if (body[index] === 13 && body[index + 1] === 10) {
        lineEnd = index;
        break;
      }
    }
    if (lineEnd < 0) return false;
    const size = Number.parseInt(
      new TextDecoder().decode(body.slice(offset, lineEnd)).split(';')[0].trim(),
      16,
    );
    if (!Number.isFinite(size) || size < 0) return true; // malformed: stop reading, let parsing fail
    if (size === 0) return true;
    offset = lineEnd + 2 + size + 2;
  }
  return false;
}

/**
 * Says whether the bytes read so far hold a whole HTTP/1.1 response according to its
 * own framing, so the reader can stop without waiting for the peer to close.
 */
export function messageFraming(bytes: Uint8Array): MessageFraming {
  const separator = findHeaderEnd(bytes);
  if (separator < 0) return 'incomplete';
  const headerText = new TextDecoder('ascii').decode(bytes.slice(0, separator));
  const status = Number(/^HTTP\/1\.[01]\s+(\d{3})/.exec(headerText)?.[1] ?? NaN);
  if (status === 204 || status === 304 || (status >= 100 && status < 200)) return 'complete';
  const body = bytes.subarray(separator + 4);
  if (/^transfer-encoding:[^\r\n]*chunked/im.test(headerText)) {
    return hasFinalChunk(body) ? 'complete' : 'incomplete';
  }
  const length = /^content-length:\s*(\d+)\s*$/im.exec(headerText);
  if (length) return body.length >= Number(length[1]) ? 'complete' : 'incomplete';
  return 'close-delimited';
}

export function parseHttpResponse(bytes: Uint8Array): ParsedHttpResponse {
  const separator = findHeaderEnd(bytes);
  if (separator < 0) throw new InvalidHttpResponseError('Invalid HTTP response');
  const headerText = new TextDecoder('ascii').decode(bytes.slice(0, separator));
  const headerLines = headerText.split('\r\n');
  const statusMatch = /^HTTP\/1\.[01]\s+(\d{3})/.exec(headerLines[0] ?? '');
  if (!statusMatch) throw new InvalidHttpResponseError('Invalid HTTP status line');

  const headers = new Map<string, string>();
  for (const line of headerLines.slice(1)) {
    const colon = line.indexOf(':');
    if (colon > 0) {
      headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
    }
  }
  let body: Uint8Array = bytes.slice(separator + 4);
  if (headers.get('transfer-encoding')?.toLowerCase().includes('chunked')) {
    body = decodeChunked(body);
  }
  return { status: Number(statusMatch[1]), headers, body };
}
