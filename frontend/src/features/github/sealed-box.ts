import { blake2b } from 'blakejs';
import nacl from 'tweetnacl';

/**
 * libsodium's crypto_box_seal, which GitHub requires for repository secrets:
 * an ephemeral key pair, a nonce from BLAKE2b(ephemeral_pk || recipient_pk), then box.
 */
export function sealForGitHub(message: string, recipientKeyBase64: string): string {
  const recipient = base64ToBytes(recipientKeyBase64);
  const ephemeral = nacl.box.keyPair();
  const nonceInput = new Uint8Array(ephemeral.publicKey.length + recipient.length);
  nonceInput.set(ephemeral.publicKey);
  nonceInput.set(recipient, ephemeral.publicKey.length);
  const nonce = blake2b(nonceInput, undefined, nacl.box.nonceLength);
  const sealed = nacl.box(new TextEncoder().encode(message), nonce, recipient, ephemeral.secretKey);
  const output = new Uint8Array(ephemeral.publicKey.length + sealed.length);
  output.set(ephemeral.publicKey);
  output.set(sealed, ephemeral.publicKey.length);
  return bytesToBase64(output);
}

const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const triple = (a << 16) | (b << 8) | c;
    out += CHARS[(triple >> 18) & 63] + CHARS[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? CHARS[(triple >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? CHARS[triple & 63] : '=';
  }
  return out;
}

export function base64ToBytes(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '');
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let position = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const values = [0, 1, 2, 3].map((k) => CHARS.indexOf(clean[i + k] ?? 'A'));
    const triple = (values[0] << 18) | (values[1] << 12) | (values[2] << 6) | values[3];
    if (position < bytes.length) bytes[position++] = (triple >> 16) & 255;
    if (position < bytes.length && i + 2 < clean.length) bytes[position++] = (triple >> 8) & 255;
    if (position < bytes.length && i + 3 < clean.length) bytes[position++] = triple & 255;
  }
  return bytes;
}
