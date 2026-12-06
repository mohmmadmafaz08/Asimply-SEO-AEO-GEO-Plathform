// AES-256-GCM encryption of integration credentials (CLAUDE.md security rules). The 32-byte key comes from the
// environment (INTEGRATION_ENCRYPTION_KEY, base64), never from the database. Every record gets a fresh 12-byte nonce,
// and the additional data binds a ciphertext to its row, so a ciphertext copied to another connection fails to decrypt.

export const KEY_VERSION = 1;
const NONCE_BYTES = 12;

export class TokenCryptoError extends Error {
  constructor(readonly code: 'ENCRYPTION_NOT_CONFIGURED' | 'TOKEN_DECRYPT_FAILED', message: string) {
    super(message);
    this.name = 'TokenCryptoError';
  }
}

export type EncryptedToken = { ciphertext: Uint8Array; nonce: Uint8Array; keyVersion: number };

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** Imports the key, or throws ENCRYPTION_NOT_CONFIGURED when it is absent or not exactly 32 bytes. */
export async function importTokenKey(rawBase64: string | undefined): Promise<CryptoKey> {
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64((rawBase64 ?? '').trim());
  } catch {
    bytes = new Uint8Array();
  }
  if (bytes.length !== 32) {
    throw new TokenCryptoError('ENCRYPTION_NOT_CONFIGURED', 'INTEGRATION_ENCRYPTION_KEY must be 32 bytes, base64-encoded.');
  }
  return crypto.subtle.importKey('raw', bytes as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

/** Additional authenticated data: which record the ciphertext belongs to. */
export function tokenContext(connectionId: string, projectId: string): Uint8Array {
  return new TextEncoder().encode(`gsc-refresh-token:v${KEY_VERSION}:${connectionId}:${projectId}`);
}

export async function encryptToken(key: CryptoKey, plaintext: string, context: Uint8Array): Promise<EncryptedToken> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce as BufferSource, additionalData: context as BufferSource },
    key,
    new TextEncoder().encode(plaintext) as BufferSource,
  );
  return { ciphertext: new Uint8Array(sealed), nonce, keyVersion: KEY_VERSION };
}

export async function decryptToken(key: CryptoKey, token: EncryptedToken, context: Uint8Array): Promise<string> {
  if (token.keyVersion !== KEY_VERSION || token.nonce.length !== NONCE_BYTES) {
    throw new TokenCryptoError('TOKEN_DECRYPT_FAILED', 'The stored authorization uses an unknown key version.');
  }
  try {
    const opened = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: token.nonce as BufferSource, additionalData: context as BufferSource },
      key,
      token.ciphertext as BufferSource,
    );
    return new TextDecoder().decode(opened);
  } catch {
    throw new TokenCryptoError('TOKEN_DECRYPT_FAILED', 'The stored authorization could not be decrypted.');
  }
}

/** bytea values travel through PostgREST as "\x<hex>". */
export function toPgBytea(bytes: Uint8Array): string {
  return `\\x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

export function fromPgBytea(value: string): Uint8Array {
  const hex = value.startsWith('\\x') ? value.slice(2) : value;
  if (!/^(?:[0-9a-f]{2})*$/i.test(hex)) throw new TokenCryptoError('TOKEN_DECRYPT_FAILED', 'Invalid stored bytes.');
  return Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}
