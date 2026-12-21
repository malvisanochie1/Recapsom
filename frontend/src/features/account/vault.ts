import { scrypt } from '@noble/hashes/scrypt.js';
import * as Crypto from 'expo-crypto';
import nacl from 'tweetnacl';

import { base64ToBytes, bytesToBase64 } from '@/features/github/sealed-box';
import { utf8ToText } from '@/lib/utf8';

/**
 * End-to-end locking for the keys kept in an account.
 *
 * A random studio key locks the keys. The studio key itself is locked with a key made from the
 * account password (scrypt), so the account service only ever stores locked bytes. Changing the
 * password re-locks only the studio key.
 */
export interface Sealed {
  nonce: string;
  box: string;
}

export interface WrappedKey extends Sealed {
  v: 1;
  kdf: 'scrypt';
  n: number;
  r: number;
  p: number;
  salt: string;
}

const SCRYPT = { n: 2 ** 15, r: 8, p: 1 };

export class WrongPassword extends Error {
  constructor() {
    super('That password does not open this studio.');
    this.name = 'WrongPassword';
  }
}

function random(length: number): Uint8Array {
  return Crypto.getRandomBytes(length);
}

function lock(message: Uint8Array, key: Uint8Array): Sealed {
  const nonce = random(nacl.secretbox.nonceLength);
  return { nonce: bytesToBase64(nonce), box: bytesToBase64(nacl.secretbox(message, nonce, key)) };
}

function unlock(sealed: Sealed, key: Uint8Array): Uint8Array {
  const opened = nacl.secretbox.open(base64ToBytes(sealed.box), base64ToBytes(sealed.nonce), key);
  if (!opened) throw new WrongPassword();
  return opened;
}

function passwordKey(
  password: string,
  salt: Uint8Array,
  params: { n: number; r: number; p: number },
): Uint8Array {
  return scrypt(new TextEncoder().encode(password), salt, {
    N: params.n,
    r: params.r,
    p: params.p,
    dkLen: 32,
  });
}

export function newStudioKey(): Uint8Array {
  return random(nacl.secretbox.keyLength);
}

export function wrapStudioKey(studioKey: Uint8Array, password: string): WrappedKey {
  const salt = random(16);
  const sealed = lock(studioKey, passwordKey(password, salt, SCRYPT));
  return { v: 1, kdf: 'scrypt', ...SCRYPT, salt: bytesToBase64(salt), ...sealed };
}

export function unwrapStudioKey(wrapped: WrappedKey, password: string): Uint8Array {
  if (wrapped.v !== 1 || wrapped.kdf !== 'scrypt') throw new WrongPassword();
  return unlock(wrapped, passwordKey(password, base64ToBytes(wrapped.salt), wrapped));
}

export function sealValues(values: Record<string, string>, studioKey: Uint8Array): Sealed {
  return lock(new TextEncoder().encode(JSON.stringify(values)), studioKey);
}

export function openValues(sealed: Sealed, studioKey: Uint8Array): Record<string, string> {
  const parsed: unknown = JSON.parse(utf8ToText(unlock(sealed, studioKey)));
  if (!parsed || typeof parsed !== 'object') return {};
  return Object.fromEntries(
    Object.entries(parsed as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}
