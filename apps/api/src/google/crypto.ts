// AES-256-GCM for the Google refresh token at rest. Format: base64(iv[12] | ciphertext | tag[16]).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function keyBytes(b64: string): Buffer {
  const key = Buffer.from(b64, 'base64');
  if (key.length !== 32) throw new Error('TOKEN_ENC_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32)');
  return key;
}

export function encrypt(plain: string, keyB64: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBytes(keyB64), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64');
}

export function decrypt(enc: string, keyB64: string): string {
  const raw = Buffer.from(enc, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', keyBytes(keyB64), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString('utf8');
}
