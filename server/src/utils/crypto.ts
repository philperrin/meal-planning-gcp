import crypto from 'node:crypto';
import { config } from '../config.js';

const WIRE_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export class CryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CryptoError';
  }
}

/**
 * Resolves the 32-byte AES-256 encryption key.
 * Matches Python `core/crypto.py` byte-for-byte so BYOK keys encrypted during
 * Phases 1–4 decrypt identically in Node.js Phase 5 without users re-entering keys.
 */
export function resolveEncryptionKey(keyHex?: string): Buffer {
  const raw = (keyHex !== undefined ? keyHex : config.encryptionKey || '').trim();
  if (raw) {
    if (!/^[0-9a-fA-F]+$/.test(raw) || raw.length !== KEY_BYTES * 2) {
      throw new CryptoError(`ENCRYPTION_KEY must be exactly ${KEY_BYTES * 2} hex characters (${KEY_BYTES} bytes).`);
    }
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(config.sessionSecret, 'utf8').digest();
}

export function isEncryptedToken(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parts = value.split(':');
  return parts.length === 4 && parts[0] === WIRE_VERSION && parts.slice(1).every((p) => p.length > 0);
}

/**
 * Encrypts UTF-8 text with AES-256-GCM into canonical wire format:
 *   v1:<base64(12-byte iv)>:<base64(16-byte authTag)>:<base64(ciphertext)>
 */
export function encryptText(plaintext: string, keyHex?: string, ivOverride?: Buffer): string {
  const key = resolveEncryptionKey(keyHex);
  const iv = ivOverride ?? crypto.randomBytes(IV_BYTES);
  if (iv.length !== IV_BYTES) {
    throw new CryptoError(`IV must be exactly ${IV_BYTES} bytes.`);
  }

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${WIRE_VERSION}:${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`;
}

/**
 * Decrypts canonical wire format `v1:<b64iv>:<b64tag>:<b64ct>` back to UTF-8 text.
 */
export function decryptText(token: string, keyHex?: string): string {
  if (typeof token !== 'string') {
    throw new CryptoError('Encrypted token must be a string.');
  }
  const parts = token.split(':');
  if (parts.length !== 4 || parts[0] !== WIRE_VERSION) {
    throw new CryptoError('Invalid encrypted token format.');
  }

  const iv = Buffer.from(parts[1], 'base64');
  const authTag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');
  if (iv.length !== IV_BYTES || authTag.length !== TAG_BYTES) {
    throw new CryptoError('Invalid IV or authentication tag length.');
  }

  const key = resolveEncryptionKey(keyHex);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new CryptoError('Failed to decrypt or authenticate ciphertext.');
  }
}

export function encryptJson<T extends object>(data: T, keyHex?: string): string {
  return encryptText(JSON.stringify(data), keyHex);
}

export function decryptJson<T = Record<string, unknown>>(token: string, keyHex?: string): T {
  const raw = decryptText(token, keyHex);
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new CryptoError('Decrypted payload is not valid JSON.');
  }
}

/**
 * Seals and unseals HTTP-only session cookies using AES-256-GCM keyed from SESSION_SECRET.
 */
function resolveSessionKey(): Buffer {
  return crypto.createHash('sha256').update(config.sessionSecret, 'utf8').digest();
}

export function sealSession<T extends object>(payload: T): string {
  const keyHex = resolveSessionKey().toString('hex');
  return encryptJson(payload, keyHex);
}

export function unsealSession<T>(cookieValue: string): T | null {
  try {
    const keyHex = resolveSessionKey().toString('hex');
    return decryptJson<T>(cookieValue, keyHex);
  } catch {
    return null;
  }
}
