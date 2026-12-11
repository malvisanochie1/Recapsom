import * as Crypto from 'expo-crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
// 248 is the largest multiple of 62 below 256; higher bytes are skipped to avoid bias.
const UNBIASED_LIMIT = 248;

/** A random id from a secure source, e.g. for job ids and upload names. */
export function randomId(length = 20): string {
  let id = '';
  while (id.length < length) {
    for (const byte of Crypto.getRandomBytes(length * 2)) {
      if (byte < UNBIASED_LIMIT && id.length < length) id += ALPHABET[byte % ALPHABET.length];
    }
  }
  return id;
}
