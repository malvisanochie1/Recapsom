import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

import { requireEnv } from "../lib/env.js";
import { CheckError } from "../lib/errors.js";
import { requestJson } from "../lib/http.js";
import { projectRef } from "../lib/supabase-admin.js";

/**
 * Installs the Telegram bot and the shared trending lists: deploys the edge functions, gives it its keys as function secrets,
 * and points the bot's webhook at it with a fresh secret. Runs from GitHub Actions only.
 */
const FUNCTION = "telegram";

function adminHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${requireEnv("SUPABASE_ACCESS_TOKEN")}` };
}

async function deploy(ref: string, name = FUNCTION, verifyJwt = false): Promise<void> {
  const code = await readFile(
    new URL(`../../edge/${name}/index.ts`, import.meta.url),
  );
  const form = new FormData();
  form.append(
    "metadata",
    JSON.stringify({
      entrypoint_path: "index.ts",
      name,
      verify_jwt: verifyJwt,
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
  const botToken = requireEnv("TELEGRAM_BOT_TOKEN");
  const webhookSecret = randomBytes(32).toString("hex");

  await deploy(ref);
  console.log("Bot deployed.");
  // The shared trending lists every studio reads; only signed-in app users can call it.
  await deploy(ref, "trending", true);
  console.log("Shared trending deployed.");
  // Studios post problem reports here with their own token, so it takes no sign-in.
  await deploy(ref, "report");
  console.log("Problem reports deployed.");
  // Links each user's own bot and studio, so everyone's Telegram works like the owner's.
  await deploy(ref, "studio");
  console.log("Studio linking deployed.");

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
