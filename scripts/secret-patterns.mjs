// Credential detection shared by the pre-commit hook, CI and the history scan.
// Findings carry a short sha-256 fingerprint, never the matched value.
import { createHash } from 'node:crypto';

export const PATTERNS = [
  ['Clerk secret key', /sk_(?:test|live)_[A-Za-z0-9]{20,}/g],
  ['Supabase secret key', /sb_secret_[A-Za-z0-9_-]{20,}/g],
  ['Supabase service-role JWT', /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
  ['Firecrawl API key', /\bfc-[A-Za-z0-9]{20,}/g],
  ['Inngest signing key', /\bsignkey-(?:prod|test|branch)-[A-Za-z0-9]{20,}/g],
  ['Private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}/g],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{30,}/g],
  ['Resend API key', /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{10,}/g],
  ['Razorpay key', /\brzp_(?:live|test)_[A-Za-z0-9]{10,}/g],
  ['Database URL with password', /postgres(?:ql)?:\/\/[^:\s/@]+:[^@\s]{6,}@/g],
  ['Secret assigned in env syntax',
    /^[ \t]*(?:export[ \t]+)?[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PRIVATE_KEY|SERVICE_ROLE|API_KEY|SIGNING_KEY|EVENT_KEY)[A-Z0-9_]*[ \t]*=[ \t]*['"]?([^'"\s#]{12,})/gm],
];

// Paths that must never be committed, whatever they contain.
const FORBIDDEN_PATHS = [
  [/(^|\/)\.env(?!\.example$|\.e2e\.example$)(\.|$)/, 'environment file'],
  [/\.(pem|key|p12|pfx)$/i, 'key or certificate file'],
  [/(^|\/)playwright\/\.clerk\//, 'saved Clerk test session'],
  [/(^|\/)supabase\/\.temp\//, 'Supabase CLI local state'],
];

/** Supabase local-development defaults are public, documented values, not secrets. */
const PUBLIC_LOCAL_JWT_ISSUER = 'supabase-demo';

export function fingerprint(value) {
  return createHash('sha256').update(value).digest('hex').slice(0, 10);
}

function isPublicLocalJwt(token) {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return claims.iss === PUBLIC_LOCAL_JWT_ISSUER;
  } catch {
    return false;
  }
}

/** Credential-like values in one file's text: [{ type, line, fingerprint }]. */
export function scanText(text) {
  const findings = [];
  for (const [type, pattern] of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const value = match[1] ?? match[0];
      if (type === 'Supabase service-role JWT' && isPublicLocalJwt(value)) continue;
      const line = text.slice(0, match.index).split('\n').length;
      findings.push({ type, line, fingerprint: fingerprint(value) });
    }
  }
  return findings;
}

/** Why a path must not be committed, or null. */
export function forbiddenPath(path) {
  const normalized = path.replace(/\\/g, '/');
  for (const [pattern, reason] of FORBIDDEN_PATHS) if (pattern.test(normalized)) return reason;
  return null;
}
