// Sensitive query values (tokens, keys, sessions, signatures, codes) are redacted wherever a URL is
// stored as evidence, shown in findings or logged. URL identity used to fetch and match pages (frontier,
// link graph, analysis_url_checks.url) keeps the URL as published by the website.

const SENSITIVE_NAME =
  /(token|secret|passw|pwd|session|sessid|^sid$|signature|^sig$|api[_-]?key|^key$|auth|credential|^code$|otp|nonce|jwt|ticket)/i;

export const REDACTED = 'REDACTED';

/** Replaces the values of sensitive query parameters in place; other parameters keep their encoding. */
export function redactQuery(url: URL): void {
  const params = [...url.searchParams];
  if (!params.some(([name]) => SENSITIVE_NAME.test(name))) return;
  url.search = new URLSearchParams(params.map(([name, value]) => [name, SENSITIVE_NAME.test(name) ? REDACTED : value])).toString();
}

/** The URL with sensitive query values redacted; unparsable input is returned unchanged. */
export function redactUrl(raw: string): string {
  try {
    const url = new URL(raw);
    redactQuery(url);
    return url.href;
  } catch {
    return raw;
  }
}
