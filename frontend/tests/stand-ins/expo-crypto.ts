import { createHash, randomBytes } from 'node:crypto';

export const CryptoDigestAlgorithm = { SHA1: 'sha1' };

export async function digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer> {
  return new Uint8Array(createHash(algorithm).update(data).digest()).buffer;
}

export function getRandomBytes(length: number): Uint8Array {
  return new Uint8Array(randomBytes(length));
}
