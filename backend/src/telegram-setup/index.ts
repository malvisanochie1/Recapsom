import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

import { requireEnv } from "../lib/env.js";
import { CheckError } from "../lib/errors.js";
import { requestJson } from "../lib/http.js";
import { projectRef } from "../lib/supabase-admin.js";

/**
 * Installs the server: deploys the edge functions, gives them their keys as function secrets, and points the owner's
 * bot at the bot function with a fresh secret. With --trial it only deploys the trial's own copies, under names
 * ending in "-trial", so nothing people use changes. Runs from GitHub Actions only.
 */
const FUNCTION = "telegram";
const FUNCTIONS = [
  // Every user's own bot answers here.
  { name: FUNCTION, needsSignIn: false, hasTrial: true },
  // Links a person's bot and studio, so everyone's Telegram works the same.
  { name: "studio", needsSignIn: false, hasTrial: true },
  // Studios save their recaps' progress here with their own token, so it takes no sign-in.
  { name: "door", needsSignIn: false, hasTrial: true },
  // Makes a person's storage and a key for only that.
  { name: "storage", needsSignIn: false, hasTrial: true },
  // Studios post problem reports here with their own token.
  { name: "report", needsSignIn: false, hasTrial: false },
  // The shared trending lists; only signed-in people can call it.
  { name: "trending", needsSignIn: true, hasTrial: false },
];

function adminHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${requireEnv("SUPABASE_ACCESS_TOKEN")}` };
}

async function deploy(
  ref: string,
  { name: folder, needsSignIn }: (typeof FUNCTIONS)[number],
  isTrial: boolean,
): Promise<void> {
  const name = isTrial ? `${folder}-trial` : folder;
  const source = await readFile(
    new URL(`../../edge/${folder}/index.ts`, import.meta.url),
    "utf8",
  );
  const code = isTrial
    ? source.replace("const IS_TRIAL = false;", "const IS_TRIAL = true;")
    : source;
  const form = new FormData();
  form.append(
    "metadata",
    JSON.stringify({
      entrypoint_path: "index.ts",
      name,
      verify_jwt: needsSignIn,
    }),
  );
  form.append(
    "file",
    new Blob([code], { type: "application/typescript" }),
    "index.ts",
  );
  const response = await fetch(
    `https://api.supabase.com/v1/projects/${ref}/functions/deploy?slug=${name}`,
    {
      method: "POST",
      headers: adminHeaders(),
      body: form,
    },
  );
  if (!response.ok)
    throw new CheckError(
      `deploying ${name} was refused (HTTP ${response.status})`,
    );
  console.log(`Deployed ${name}.`);
}

async function setSecrets(
  ref: string,
  secrets: Record<string, string>,
): Promise<void> {
  await requestJson(`https://api.supabase.com/v1/projects/${ref}/secrets`, {
    method: "POST",
    headers: { ...adminHeaders(), "Content-Type": "application/json" },
    body: JSON.stringify(
      Object.entries(secrets).map(([name, value]) => ({ name, value })),
    ),
  });
}

/** Telegram calls are retried: a failed webhook update would leave the bot with a secret Telegram doesn't send. */
async function withRetries<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      if (attempt >= 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
    }
  }
}

async function main(): Promise<void> {
  const ref = projectRef();
  if (process.argv.includes("--trial")) {
    for (const item of FUNCTIONS) if (item.hasTrial) await deploy(ref, item, true);
    await setSecrets(ref, { TMDB_TOKEN: requireEnv("TMDB_TOKEN") });
    return;
  }
  const botToken = requireEnv("TELEGRAM_BOT_TOKEN");
  const webhookSecret = randomBytes(32).toString("hex");

  for (const item of FUNCTIONS) await deploy(ref, item, false);

  await setSecrets(ref, {
    BOT_TOKEN: botToken,
    OWNER_CHAT_ID: requireEnv("TELEGRAM_CHAT_ID"),
    WEBHOOK_SECRET: webhookSecret,
    GITHUB_TOKEN: requireEnv("TELEGRAM_GITHUB_TOKEN"),
    GITHUB_REPO: requireEnv("GITHUB_REPOSITORY"),
    GROQ_KEY: requireEnv("GROQ_API_KEY"),
    B2_KEY_ID: requireEnv("B2_KEY_ID"),
    B2_APP_KEY: requireEnv("B2_APP_KEY"),
    B2_BUCKET_NAME: requireEnv("B2_BUCKET_NAME"),
    TMDB_TOKEN: requireEnv("TMDB_TOKEN"),
  });
  console.log("Bot keys stored.");

  await withRetries(() =>
    requestJson(`https://api.telegram.org/bot${botToken}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: `https://${ref}.supabase.co/functions/v1/${FUNCTION}`,
        secret_token: webhookSecret,
        allowed_updates: ["message", "callback_query"],
        drop_pending_updates: true,
        max_connections: 5,
      }),
    }),
  );
  await withRetries(() =>
    requestJson(`https://api.telegram.org/bot${botToken}/setMyCommands`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        commands: [
          { command: "help", description: "How to start a recap from here" },
          { command: "status", description: "How your recaps are doing" },
          { command: "resume", description: "Continue a recap that stopped" },
          {
            command: "credits",
            description: "How many recaps you can still make today",
          },
          { command: "voices", description: "Hear the narration voices" },
          { command: "storage", description: "How full storage is" },
          { command: "freeup", description: "Free up storage" },
          { command: "suggest", description: "Movie ideas" },
          { command: "cancel", description: "Drop the current setup" },
        ],
      }),
    }),
  );
  const info = await requestJson<{
    result: { url: string; pending_update_count: number };
  }>(`https://api.telegram.org/bot${botToken}/getWebhookInfo`);
  console.log(
    `Telegram is connected to the bot: ${info.result.url ? "yes" : "no"}.`,
  );
}

main().catch((error: unknown) => {
  console.log(
    `Bot setup failed: ${error instanceof CheckError ? error.message : "unexpected error"}`,
  );
  process.exit(1);
});
