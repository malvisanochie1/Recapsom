import { createHash } from "node:crypto";

import nacl from "tweetnacl";
import { blake2b } from "blakejs";

import { requireEnv } from "../lib/env.js";
import { CheckError } from "../lib/errors.js";
import { runSql } from "../lib/supabase-admin.js";

/**
 * Sends this repository's saved keys into the owner's account, once, without showing them.
 * The app made a one-time key pair and put its public half in the account; the keys are locked
 * to it here (libsodium sealed box) so only that device can open them. Requests older than
 * 30 minutes are ignored.
 */
const EMAIL = /^[^\s@'"\\]{1,64}@[^\s@'"\\]{1,190}\.[^\s@'"\\]{2,}$/;
const PUBLIC_KEY = /^[A-Za-z0-9+/]{43}=$/;

function sealTo(message: string, recipient: Uint8Array): string {
  const ephemeral = nacl.box.keyPair();
  const nonceInput = new Uint8Array([...ephemeral.publicKey, ...recipient]);
  const nonce = blake2b(nonceInput, undefined, nacl.box.nonceLength);
  const box = nacl.box(new TextEncoder().encode(message), nonce, recipient, ephemeral.secretKey);
  return Buffer.from(new Uint8Array([...ephemeral.publicKey, ...box])).toString("base64");
}

async function main(): Promise<void> {
  const email = (process.argv[2] ?? "").trim().toLowerCase();
  if (!EMAIL.test(email)) throw new CheckError("give the account email");

  const rows = await runSql<{ user_id: string; import_key: string | null }[]>(
    `select s.user_id, s.import_key from public.studios s join auth.users u on u.id = s.user_id
     where lower(u.email) = '${email}' and s.import_requested_at > now() - interval '30 minutes'`,
  );
  const row = rows[0];
  if (!row?.import_key || !PUBLIC_KEY.test(row.import_key)) {
    throw new CheckError("no waiting request; tap Bring my keys from GitHub in the app first");
  }

  const keys = {
    githubRepo: requireEnv("GITHUB_REPOSITORY"),
    groqKey: requireEnv("GROQ_API_KEY"),
    geminiKey: requireEnv("GEMINI_API_KEY"),
    b2Bucket: requireEnv("B2_BUCKET_NAME"),
    b2KeyId: requireEnv("B2_KEY_ID"),
    b2AppKey: requireEnv("B2_APP_KEY"),
    telegramToken: requireEnv("TELEGRAM_BOT_TOKEN"),
    telegramChatId: requireEnv("TELEGRAM_CHAT_ID"),
  };
  const box = sealTo(JSON.stringify(keys), Buffer.from(row.import_key, "base64"));
  if (!/^[A-Za-z0-9+/=]+$/.test(box) || !/^[0-9a-f-]{36}$/.test(row.user_id)) throw new CheckError("bad data");
  await runSql(`update public.studios set import_box = '${box}' where user_id = '${row.user_id}'`);
  const check = createHash("sha256").update(row.user_id).digest("hex").slice(0, 6);
  console.log(`Keys sent, locked to the app's one-time key (account ${check}). Open the app to finish.`);
}

main().catch((error: unknown) => {
  console.log(`Bringing keys failed: ${error instanceof CheckError ? error.message : "unexpected error"}`);
  process.exit(1);
});
