import { readFile } from "node:fs/promises";

import { transform } from "esbuild";
import { vi } from "vitest";

export interface Sent {
  text: string;
  buttons: { text: string; callback_data: string }[];
}

/** What a person's app links, and how it is locked while it waits in the database. */
type LinkedStudio = { hasTelegramId?: boolean } & Record<string, unknown>;

async function seal(
  studio: LinkedStudio,
  serverSecret: string,
): Promise<string> {
  const bytes = (text: string) => new TextEncoder().encode(text);
  const material = await crypto.subtle.importKey(
    "raw",
    bytes(serverSecret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  const derivation = {
    name: "HKDF",
    hash: "SHA-256",
    salt: bytes("recapsom-bot-studios"),
    info: bytes("studio keys v1"),
  };
  const key = await crypto.subtle.deriveKey(
    derivation,
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = new Uint8Array(12);
  const locked = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    bytes(JSON.stringify(studio)),
  );
  return Buffer.concat([iv, new Uint8Array(locked)]).toString("base64");
}

const SECRET = "secret-for-tests";
const CHAT = 5;

/** The bot exactly as it is deployed, with stand-ins for Telegram, the storage, GitHub and the assistant. */
export class TelegramBot {
  readonly sent: Sent[] = [];
  readonly started: { workflow: string; inputs: Record<string, string> }[] = [];
  /** Files in the person's storage. */
  readonly files = new Map<string, unknown>();
  /** What the assistant answers; it is out of reach until this is set. */
  assistant: Record<string, unknown> | null = null;
  isStudioOutdated = false;
  isGitHubDown = false;
  isStorageFull = false;
  /** The service that no longer accepts the person's key. */
  refusedBy: "GitHub" | "Backblaze" | null = null;
  /** The studio's runs, as GitHub lists them. */
  runs: { status: string; display_title: string }[] = [];
  /** The recaps this person has. */
  recaps: { job_id: string; title: string; created_at: Date }[] = [];
  private secret = SECRET;
  private rows: Record<string, unknown>[] = [];
  private handler: ((request: Request) => Promise<Response>) | null = null;

  /** Starts the owner's bot, or with `linked` a studio someone's app linked. */
  static async start(linked?: LinkedStudio): Promise<TelegramBot> {
    const bot = new TelegramBot();
    const secrets: Record<string, string> = {
      WEBHOOK_SECRET: SECRET,
      OWNER_CHAT_ID: String(CHAT),
      GITHUB_REPO: "friend/recapsom-studio",
      B2_BUCKET_NAME: "bucket",
      GROQ_KEY: "groq",
      SUPABASE_DB_URL: "postgres://server",
    };
    if (linked) bot.secret = "c".repeat(64);
    const link = linked && {
      user_id: "friend",
      chat_id: String(CHAT),
      sealed: await seal(linked, secrets.SUPABASE_DB_URL!),
    };
    vi.stubGlobal("Deno", {
      env: { get: (name: string) => secrets[name] },
      serve: (handler: (request: Request) => Promise<Response>) =>
        (bot.handler = handler),
    });
    vi.stubGlobal("fetch", bot.fetch);
    // Drafts are the only rows these conversations need back.
    const sql = Object.assign(
      async (query: TemplateStringsArray, ...values: unknown[]) => {
        const text = query.join("");
        if (/from public\.bot_drafts/.test(text)) return bot.rows;
        if (/delete from public\.bot_drafts/.test(text)) bot.rows = [];
        const saved = values.find(
          (value) =>
            typeof value === "object" &&
            value !== null &&
            !Array.isArray(value),
        );
        if (/insert into public\.bot_drafts/.test(text) && saved)
          bot.rows = [{ draft: saved }];
        if (/from public\.bot_studios/.test(text)) return link ? [link] : [];
        return /as all_jobs/.test(text) ? bot.recaps : [];
      },
      { json: (value: unknown) => value },
    );
    vi.stubGlobal("postgresForTests", () => sql);

    const source = await readFile(
      new URL("../edge/telegram/index.ts", import.meta.url),
      "utf8",
    );
    const local = source.replace(
      /import postgres from "npm:[^"]+";/,
      "const postgres = globalThis.postgresForTests;",
    );
    const { code } = await transform(local, { loader: "ts", format: "esm" });
    await import(
      `data:text/javascript;base64,${Buffer.from(code).toString("base64")}#${Math.random()}`
    );
    return bot;
  }

  /** A recap set up and waiting for "Start". */
  prepare(draft: Record<string, unknown>): void {
    this.rows.push({ draft });
  }

  /** The recap being set up, as the bot last saved it. */
  draft(): Record<string, unknown> | undefined {
    return this.rows[0]?.draft as Record<string, unknown> | undefined;
  }

  async write(text: string): Promise<Sent[]> {
    return this.send({ text });
  }

  /** Any message, a movie file for example. */
  async send(message: Record<string, unknown>): Promise<Sent[]> {
    return this.receive({
      message: {
        message_id: 1,
        chat: { id: CHAT, type: "private" },
        ...message,
      },
    });
  }

  async tap(button: string): Promise<Sent[]> {
    return this.receive({
      callback_query: {
        id: "1",
        data: button,
        message: { chat: { id: CHAT, type: "private" } },
      },
    });
  }

  private async receive(update: Record<string, unknown>): Promise<Sent[]> {
    const before = this.sent.length;
    const headers = { "x-telegram-bot-api-secret-token": this.secret };
    await this.handler?.(
      new Request("https://bot", {
        method: "POST",
        headers,
        body: JSON.stringify(update),
      }),
    );
    return this.sent.slice(before);
  }

  private readonly fetch = async (
    input: string | URL,
    init: RequestInit = {},
  ): Promise<Response> => {
    const url = String(input);
    const body = typeof init.body === "string" ? JSON.parse(init.body) : {};
    if (url.includes("api.telegram.org")) {
      if (url.endsWith("/sendMessage")) {
        this.sent.push({
          text: body.text,
          buttons: (body.reply_markup?.inline_keyboard ?? []).flat(),
        });
      }
      return Response.json({ ok: true });
    }
    if (url.includes("api.github.com")) return this.github(url, body);
    if (url.includes("api.groq.com")) {
      if (!this.assistant) return new Response("{}", { status: 503 });
      return Response.json({
        choices: [{ message: { content: JSON.stringify(this.assistant) } }],
      });
    }
    return this.storage(url);
  };

  private github(
    url: string,
    body: { inputs?: Record<string, string> },
  ): Response {
    if (this.refusedBy === "GitHub") return new Response("{}", { status: 401 });
    if (!url.endsWith("/dispatches"))
      return Response.json({ workflow_runs: this.runs });
    if (this.isGitHubDown) return new Response("{}", { status: 502 });
    if (this.isStudioOutdated) return new Response("{}", { status: 422 });
    this.started.push({
      workflow: url.split("/").at(-2) ?? "",
      inputs: body.inputs ?? {},
    });
    return new Response(null, { status: 204 });
  }

  private storage(url: string): Response {
    if (url.includes("b2_authorize_account")) {
      if (this.refusedBy === "Backblaze")
        return new Response("{}", { status: 401 });
      const storageApi = {
        apiUrl: "https://storage",
        downloadUrl: "https://storage",
      };
      return Response.json({
        accountId: "a",
        authorizationToken: "t",
        apiInfo: { storageApi },
      });
    }
    if (url.includes("b2_list_buckets"))
      return Response.json({ buckets: [{ bucketId: "b" }] });
    if (url.includes("b2_get_upload_url"))
      return Response.json({
        uploadUrl: "https://storage/upload",
        authorizationToken: "t",
      });
    if (url.endsWith("/upload")) {
      const full = {
        code: "storage_cap_exceeded",
        message: "Cannot upload files, storage cap exceeded.",
      };
      return this.isStorageFull
        ? Response.json(full, { status: 403 })
        : Response.json({});
    }
    const file = this.files.get(url.split("/bucket/")[1] ?? "");
    return file ? Response.json(file) : new Response("{}", { status: 404 });
  }
}
