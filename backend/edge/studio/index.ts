/**
 * Links a user's own studio to the server, so everyone gets what the owner's account has.
 *
 * - link: the app sends the keys its Telegram bot needs (bot, GitHub, storage, Groq). They are sealed
 *   with a server-only key and Telegram is pointed at the shared bot brain with a secret for this bot.
 * - unlink: Telegram stops sending here and the sealed keys are deleted.
 *
 * Every call needs the person's sign-in; nothing here is ever returned to anyone but its own account.
 */
// deno-lint-ignore no-import-prefix -- deployed as a single file, so the version is pinned here
import postgres from "npm:postgres@3.4.5";

const env = (name: string): string => (Deno.env.get(name) ?? "").trim();

const sql = postgres(env("SUPABASE_DB_URL"), { prepare: false, max: 1, idle_timeout: 5 });
// The trial's own copy of this function is deployed with this turned on, and points bots at the trial's bot brain.
const IS_TRIAL = false;
const BOT_URL = `${env("SUPABASE_URL")}/functions/v1/${IS_TRIAL ? "telegram-trial" : "telegram"}`;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const COMMANDS = [
  { command: "help", description: "How to start a recap from here" },
  { command: "status", description: "Your recaps, what's making now and what's in line" },
  { command: "resume", description: "Continue a recap that stopped" },
  { command: "credits", description: "How many recaps you can still make today" },
  { command: "voices", description: "Hear the narration voices" },
  { command: "storage", description: "How full storage is" },
  { command: "trending", description: "Movies gaining the most views now" },
  { command: "freeup", description: "Free up storage" },
  { command: "suggest", description: "Movie ideas" },
  { command: "cancel", description: "Drop the current setup" },
];

class Refused extends Error {}

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomHex(bytes: number): string {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Same derivation as the telegram function, which opens what is sealed here. */
async function sealingKey(): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(env("SUPABASE_DB_URL")),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode("recapsom-bot-studios"),
      info: new TextEncoder().encode("studio keys v1"),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function seal(value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      await sealingKey(),
      new TextEncoder().encode(JSON.stringify(value)),
    ),
  );
  const all = new Uint8Array(iv.length + sealed.length);
  all.set(iv);
  all.set(sealed, iv.length);
  return btoa(String.fromCharCode(...all));
}

async function open(sealed: string): Promise<Record<string, string>> {
  const bytes = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
  const opened = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.slice(0, 12) }, await sealingKey(), bytes.slice(12));
  return JSON.parse(new TextDecoder().decode(opened));
}

async function signedInUser(request: Request): Promise<string | null> {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!token) return null;
  const response = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: env("SUPABASE_ANON_KEY") },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return null;
  return ((await response.json()) as { id?: string }).id ?? null;
}

async function bot(token: string, method: string, body: Record<string, unknown> = {}): Promise<unknown> {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 401 || response.status === 404) throw new Refused("Telegram didn't accept this bot key.");
  if (!response.ok) throw new Error(`Telegram ${method} answered ${response.status}`);
  return ((await response.json()) as { result?: unknown }).result;
}

interface LinkedKeys {
  botToken: string;
  githubToken: string;
  githubRepo: string;
  groqKey: string;
  b2KeyId: string;
  b2AppKey: string;
  b2Bucket: string;
  /** Whether the studio can take movies from the chat and send full videos to it. The ID itself is never sent here. */
  hasTelegramId: boolean;
}

function text(value: unknown, pattern: RegExp, what: string): string {
  const found = typeof value === "string" ? value.trim() : "";
  if (!pattern.test(found)) throw new Refused(`The ${what} doesn't look right.`);
  return found;
}

async function link(userId: string, body: Record<string, unknown>): Promise<Response> {
  const keys: LinkedKeys = {
    botToken: text(body.botToken, /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/, "Telegram bot key"),
    githubToken: text(body.githubToken, /^[A-Za-z0-9_]{20,255}$/, "GitHub key"),
    githubRepo: text(body.githubRepo, /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/, "GitHub studio name"),
    groqKey: text(body.groqKey, /^[A-Za-z0-9_-]{20,200}$/, "Groq key"),
    b2KeyId: text(body.b2KeyId, /^[A-Za-z0-9]{10,40}$/, "Backblaze key ID"),
    b2AppKey: text(body.b2AppKey, /^[A-Za-z0-9/+=_-]{20,80}$/, "Backblaze key"),
    b2Bucket: text(body.b2Bucket, /^[A-Za-z0-9-]{6,63}$/, "storage name"),
    hasTelegramId: body.hasTelegramId === true,
  };
  const chatId = text(body.chatId, /^-?\d{1,20}$/, "Telegram chat");
  if (keys.botToken === env("BOT_TOKEN")) {
    // The owner's bot already answers here with the server's own secret, so Telegram is not pointed anywhere new. Its
    // keys are linked like everyone else's: what the app and the bot start then runs in the same studio.
    const mark = await sha256(`owner:${keys.botToken}`);
    await sql`delete from public.bot_studios where secret_hash = ${mark} and user_id <> ${userId}`;
    await save(userId, chatId, mark, keys);
    return reply({ ok: true, owner: true });
  }

  const [existing] = await sql<{ sealed: string; chat_id: string }[]>`
    select sealed, chat_id from public.bot_studios where user_id = ${userId}`;
  const isSameBot = existing ? (await open(existing.sealed)).botToken === keys.botToken : false;
  if (isSameBot && existing.chat_id === chatId) {
    // Same bot and chat: only the keys are refreshed, so Telegram keeps its secret and nothing is missed.
    await sql`update public.bot_studios set sealed = ${await seal(keys)}, updated_at = now() where user_id = ${userId}`;
    return reply({ ok: true });
  }

  await bot(keys.botToken, "getMe");
  const secret = randomHex(32);
  await bot(keys.botToken, "setWebhook", {
    url: BOT_URL,
    secret_token: secret,
    allowed_updates: ["message", "callback_query"],
    max_connections: 5,
  });
  await bot(keys.botToken, "setMyCommands", { commands: COMMANDS }).catch(() => undefined);
  await save(userId, chatId, await sha256(secret), keys);
  return reply({ ok: true });
}

async function save(userId: string, chatId: string, secretHash: string, keys: LinkedKeys): Promise<void> {
  await sql`
    insert into public.bot_studios (user_id, chat_id, secret_hash, sealed)
    values (${userId}, ${chatId}, ${secretHash}, ${await seal(keys)})
    on conflict (user_id) do update
      set chat_id = excluded.chat_id, secret_hash = excluded.secret_hash, sealed = excluded.sealed, updated_at = now()`;
}

async function unlink(userId: string): Promise<Response> {
  const [existing] = await sql<{ sealed: string }[]>`select sealed from public.bot_studios where user_id = ${userId}`;
  if (existing) {
    const { botToken } = await open(existing.sealed);
    if (botToken !== env("BOT_TOKEN")) await bot(botToken, "deleteWebhook").catch(() => undefined);
    await sql`delete from public.bot_studios where user_id = ${userId}`;
  }
  return reply({ ok: true });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply({ error: "not found" }, 404);
  try {
    const userId = await signedInUser(request);
    if (!userId) return reply({ error: "Sign in first." }, 401);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    switch (body.action) {
      case "link":
        return await link(userId, body);
      case "unlink":
        return await unlink(userId);
      default:
        return reply({ error: "not found" }, 404);
    }
  } catch (error) {
    if (error instanceof Refused) return reply({ error: error.message }, 400);
    console.log(`studio call failed: ${error instanceof Error ? error.name : "unknown"}`);
    return reply({ error: "This isn't available right now. Try again shortly." }, 502);
  }
});
