// Decodes fetched HTML bytes to text in the order browsers use (WHATWG HTML "determining the
// character encoding", without the parser's later change-the-encoding step):
//  1. byte order mark (UTF-8, UTF-16BE, UTF-16LE);
//  2. the Content-Type charset, when it names an encoding the runtime supports;
//  3. the prescan of the first 1,024 bytes (WHATWG "prescan a byte stream to determine its
//     encoding"): comments and other tags are skipped, only <meta charset> and
//     <meta http-equiv="content-type" content="...charset=..."> count;
//  4. UTF-8.
// Not implemented: the parser's re-decoding after a late <meta> (beyond 1,024 bytes), frequency-
// based guessing for undeclared legacy encodings, and the user's locale default.

const PRESCAN_BYTES = 1024;
const WHITESPACE = new Set([0x09, 0x0a, 0x0c, 0x0d, 0x20]);

/** The runtime's encoding name for a label, or null when the label is unknown. */
function encodingFor(label: string | null | undefined): string | null {
  if (!label) return null;
  try {
    return new TextDecoder(label.trim()).encoding;
  } catch {
    return null;
  }
}

/** Bytes as a string of char codes 0-255 (exact for the ASCII bytes the prescan reads). */
function latin1(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
}

type Attribute = { name: string; value: string };

/** WHATWG "get an attribute" over the prescan buffer; returns null at '>' or the end. */
function getAttribute(text: string, at: { i: number }): Attribute | null {
  const isSpace = (c: string) => WHITESPACE.has(c.charCodeAt(0)) || c === '/';
  while (at.i < text.length && isSpace(text[at.i])) at.i += 1;
  if (at.i >= text.length || text[at.i] === '>') return null;
  let name = '';
  while (at.i < text.length) {
    const c = text[at.i];
    if (c === '=' && name !== '') break;
    if (WHITESPACE.has(c.charCodeAt(0)) || c === '/' || c === '>') break;
    name += c.toLowerCase();
    at.i += 1;
  }
  while (at.i < text.length && WHITESPACE.has(text.charCodeAt(at.i))) at.i += 1;
  if (text[at.i] !== '=') return { name, value: '' };
  at.i += 1;
  while (at.i < text.length && WHITESPACE.has(text.charCodeAt(at.i))) at.i += 1;
  let value = '';
  const quote = text[at.i];
  if (quote === '"' || quote === "'") {
    at.i += 1;
    while (at.i < text.length && text[at.i] !== quote) value += text[at.i++].toLowerCase();
    at.i += 1;
  } else {
    while (at.i < text.length && !WHITESPACE.has(text.charCodeAt(at.i)) && text[at.i] !== '>') value += text[at.i++].toLowerCase();
  }
  return { name, value };
}

/** WHATWG "extract a character encoding from a meta element" (the content attribute). */
export function charsetFromContent(content: string): string | null {
  let from = 0;
  for (;;) {
    const found = content.toLowerCase().indexOf('charset', from);
    if (found < 0) return null;
    let i = found + 7;
    while (i < content.length && WHITESPACE.has(content.charCodeAt(i))) i += 1;
    if (content[i] !== '=') {
      from = found + 7;
      continue;
    }
    i += 1;
    while (i < content.length && WHITESPACE.has(content.charCodeAt(i))) i += 1;
    const quote = content[i];
    if (quote === '"' || quote === "'") {
      const end = content.indexOf(quote, i + 1);
      return end < 0 ? null : content.slice(i + 1, end);
    }
    const match = /^[^\s;]+/.exec(content.slice(i));
    return match ? match[0] : null;
  }
}

/** The encoding a <meta> declares (the attributes after "<meta"), per the prescan rules. */
function metaEncoding(text: string, at: { i: number }): string | null {
  const seen = new Set<string>();
  let gotPragma = false;
  let needPragma: boolean | null = null;
  let charset: string | null = null;
  for (let attribute = getAttribute(text, at); attribute; attribute = getAttribute(text, at)) {
    if (seen.has(attribute.name)) continue;
    seen.add(attribute.name);
    if (attribute.name === 'http-equiv' && attribute.value === 'content-type') gotPragma = true;
    else if (attribute.name === 'content' && charset === null) {
      const declared = charsetFromContent(attribute.value);
      if (declared !== null) {
        charset = declared;
        needPragma = true;
      }
    } else if (attribute.name === 'charset') {
      charset = attribute.value;
      needPragma = false;
    }
  }
  if (needPragma === null || (needPragma && !gotPragma) || charset === null) return null;
  if (charset.trim() === 'x-user-defined') return 'windows-1252';
  const encoding = encodingFor(charset);
  if (encoding === null) return null;
  return encoding.startsWith('utf-16') ? 'utf-8' : encoding;
}

/** WHATWG "prescan a byte stream to determine its encoding", over the first 1,024 bytes. */
export function prescanEncoding(bytes: Uint8Array): string | null {
  const text = latin1(bytes.subarray(0, PRESCAN_BYTES));
  const at = { i: 0 };
  const isLetter = (c: string | undefined) => c !== undefined && /[A-Za-z]/.test(c);
  while (at.i < text.length) {
    if (text.startsWith('<!--', at.i)) {
      const end = text.indexOf('-->', at.i + 2);
      if (end < 0) return null;
      at.i = end + 3;
      continue;
    }
    if (text.slice(at.i, at.i + 5).toLowerCase() === '<meta' && /[\t\n\f\r /]/.test(text[at.i + 5] ?? '')) {
      at.i += 5;
      const encoding = metaEncoding(text, at);
      if (encoding) return encoding;
      continue;
    }
    if (text[at.i] === '<' && (isLetter(text[at.i + 1]) || (text[at.i + 1] === '/' && isLetter(text[at.i + 2])))) {
      // Another tag: skip its name, then its attributes, so their values are never read as declarations.
      while (at.i < text.length && !WHITESPACE.has(text.charCodeAt(at.i)) && text[at.i] !== '>') at.i += 1;
      while (getAttribute(text, at));
      at.i += 1;
      continue;
    }
    if (text.startsWith('<!', at.i) || text.startsWith('</', at.i) || text.startsWith('<?', at.i)) {
      const end = text.indexOf('>', at.i);
      if (end < 0) return null;
      at.i = end + 1;
      continue;
    }
    at.i += 1;
  }
  return null;
}

export function decodeHtml(body: Uint8Array, contentType: string | null): string {
  if (body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) return new TextDecoder('utf-8').decode(body);
  if (body[0] === 0xfe && body[1] === 0xff) return new TextDecoder('utf-16be').decode(body);
  if (body[0] === 0xff && body[1] === 0xfe) return new TextDecoder('utf-16le').decode(body);
  const header = encodingFor(charsetFromContent(contentType ?? ''));
  if (header) return new TextDecoder(header).decode(body);
  return new TextDecoder(prescanEncoding(body) ?? 'utf-8').decode(body);
}
