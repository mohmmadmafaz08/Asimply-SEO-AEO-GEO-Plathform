// Display form of a URL, the same rules as audit_internal.mask_url / mask_segment (migrations 20261210090000 and
// 20261211090000, ADR 0005): credentials and fragment removed, every query value masked, path segments that look like
// secrets replaced by ***, capped at 2,048 characters. The SQL functions stay authoritative for stored *_display
// columns; this copy exists so in-memory comparison evidence never carries an original URL. Heuristic: a secret in an
// ordinary-looking path segment is not detected. Any change to the SQL functions must be mirrored here (tests share
// the SQL test vectors).

const MAX_DISPLAY = 2048;
const PLAIN_NAME = /^[A-Za-z0-9_.[\]-]{1,40}$/;
const TOKEN_CHARS = /^[A-Za-z0-9_~.%+=-]+$/;

const chars = (value: string) => [...value].length;

function looksSecret(segment: string): boolean {
  const length = chars(segment);
  if (segment.includes('@') || segment.includes('＠')) return true;
  if (/%(25)*40/i.test(segment) || /%(25)*ef%(25)*bc%(25)*a0/i.test(segment)) return true;
  if (/^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/.test(segment)) return true;
  if (/^[0-9a-f]{32,}$/i.test(segment)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)) return true;
  if (/[0-9]{12,}/.test(segment)) return true;
  if (length >= 20 && TOKEN_CHARS.test(segment)) {
    const hyphens = segment.split('-').length - 1;
    if (/[0-9]/.test(segment) && /[A-Za-z]/.test(segment) && hyphens <= 1) return true;
    const caseChanges = (segment.match(/[a-z](?=[A-Z])|[A-Z](?=[a-z])/g) ?? []).length;
    if (caseChanges * 3 >= length) return true;
  }
  if (/^[A-Za-z0-9]{3,12}(-[A-Za-z0-9]{3,12}){2,}$/.test(segment)) {
    return segment.split('-').filter((part) => /[0-9]/.test(part) && /[A-Za-z]/.test(part)).length >= 3;
  }
  return false;
}

export function maskSegment(segment: string): string {
  if (segment === '') return segment;
  const matrix = segment.indexOf(';');
  if (matrix >= 0) return `${maskSegment(segment.slice(0, matrix))};***`;
  return looksSecret(segment) ? '***' : segment;
}

function maskQuery(query: string): string {
  return query.split(/[&;]/).map((part) => {
    if (part === '') return '';
    const equals = part.indexOf('=');
    if (equals < 0) return '***';
    const name = part.slice(0, equals);
    return `${PLAIN_NAME.test(name) ? name : '***'}=***`;
  }).join('&');
}

export function maskUrl(value: string): string {
  let rest = value.slice(0, 4096);
  let prefix = '';
  const scheme = /^((?:[A-Za-z][A-Za-z0-9+.-]*:)?\/\/)/.exec(rest);
  if (scheme) {
    rest = rest.slice(scheme[1].length);
    const authority = /^[^/?#]*/.exec(rest)?.[0] ?? '';
    rest = rest.slice(authority.length);
    prefix = scheme[1].toLowerCase() + authority.replace(/^.*@/, '');
  }
  rest = rest.split('#')[0];
  const queryAt = rest.indexOf('?');
  const path = queryAt >= 0 ? rest.slice(0, queryAt) : rest;
  const query = queryAt >= 0 ? `?${maskQuery(rest.slice(queryAt + 1))}` : '';
  const result = prefix + path.split('/').map(maskSegment).join('/') + query;
  return chars(result) > MAX_DISPLAY ? `${[...result].slice(0, MAX_DISPLAY - 1).join('')}…` : result;
}
