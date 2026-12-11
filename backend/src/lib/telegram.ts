import { readFile } from "node:fs/promises";
import { basename } from "node:path";

import { requireEnv } from "./env.js";
import { requestJson } from "./http.js";

function botUrl(method: string): string {
  return `https://api.telegram.org/bot${requireEnv("TELEGRAM_BOT_TOKEN")}/${method}`;
}

export async function sendMessage(text: string): Promise<void> {
  await requestJson(botUrl("sendMessage"), {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: requireEnv("TELEGRAM_CHAT_ID"), text }),
  });
}

export async function sendAudio(path: string, title: string): Promise<void> {
  const form = new FormData();
  form.set("chat_id", requireEnv("TELEGRAM_CHAT_ID"));
  form.set("title", title);
  form.set("audio", new Blob([await readFile(path)], { type: "audio/mpeg" }), basename(path));
  await requestJson(botUrl("sendAudio"), { body: form, timeoutMs: 120_000 });
}
