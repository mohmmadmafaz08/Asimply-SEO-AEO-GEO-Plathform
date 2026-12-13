// The WordPress Application Password is encrypted with the same AES-256-GCM code as the Search Console token
// (token-crypto.ts: key from INTEGRATION_ENCRYPTION_KEY, a fresh 12-byte nonce per record), under its own purpose in
// the associated data. A ciphertext copied to another connection, project or purpose fails to decrypt.
import { decryptToken, encryptToken, type EncryptedToken, fromPgBytea, KEY_VERSION } from '../seo/token-crypto.ts';

export function wpSecretContext(connectionId: string, projectId: string): Uint8Array {
  return new TextEncoder().encode(`wp-app-password:v${KEY_VERSION}:${connectionId}:${projectId}`);
}

export function encryptWpSecret(key: CryptoKey, password: string, connectionId: string, projectId: string): Promise<EncryptedToken> {
  return encryptToken(key, password, wpSecretContext(connectionId, projectId));
}

/** ciphertext and nonce: hex (from wp_claim_write) or PostgREST bytea literals. */
export function decryptWpSecret(key: CryptoKey, stored: { ciphertext: string; nonce: string; keyVersion: number }, connectionId: string,
  projectId: string): Promise<string> {
  return decryptToken(key, { ciphertext: fromPgBytea(stored.ciphertext), nonce: fromPgBytea(stored.nonce), keyVersion: stored.keyVersion },
    wpSecretContext(connectionId, projectId));
}
