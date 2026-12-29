import { readFile } from "node:fs/promises";

import { transform } from "esbuild";
import { vi } from "vitest";

export interface Sent {
  text: string;
  buttons: { text: string; callback_data: string }[];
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
  isStorageFull = false;
  private readonly rows: Record<string, unknown>[] = [];
  private handler: ((request: Request) => Promise<Response>) | null = null;

  static async start(): Promise<TelegramBot> {
    const bot = new TelegramBot();
    const secrets: Record<string, string> = {
      WEBHOOK_SECRET: SECRET,
      OWNER_CHAT_ID: String(CHAT),
      GITHUB_REPO: "friend/recapsom-studio",
      B2_BUCKET_NAME: "bucket",
      GROQ_KEY: "groq",
    };
    vi.stubGlobal("Deno", {
      env: { get: (name: string) => secrets[name] },
      serve: (handler: (request: Request) => Promise<Response>) => (bot.handler = handler),
    });
    vi.stubGlobal("fetch", bot.fetch);
    // Drafts are the only rows these conversations need back.
    const sql = Object.assign(async (query: TemplateStringsArray) => {
      return /from public\.bot_drafts/.test(query.join("")) ? bot.rows : [];
    }, { json: (value: unknown) => value });
    vi.stubGlobal("postgresForTests", () => sql);

    const source = await readFile(new URL("../edge/telegram/index.ts", import.meta.url), "utf8");
    const local = source.replace(/import postgres from "npm:[^"]+";/, "const postgres = globalThis.postgresForTests;");
    const { code } = await transform(local, { loader: "ts", format: "esm" });
    await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}#${Math.random()}`);
    return bot;
  }

  /** A recap set up and waiting for "Start". */
  prepare(draft: Record<string, unknown>): void {
    this.rows.push({ draft });
  }

  async write(text: string): Promise<Sent[]> {
    return this.receive({ message: { message_id: 1, chat: { id: CHAT, type: "private" }, text } });
  }

  async tap(button: string): Promise<Sent[]> {
    return this.receive({ callback_query: { id: "1", data: button, message: { chat: { id: CHAT, type: "private" } } } });
  }

  private async receive(update: Record<string, unknown>): Promise<Sent[]> {
    const before = this.sent.length;
    const headers = { "x-telegram-bot-api-secret-token": SECRET };
    await this.handler?.(new Request("https://bot", { method: "POST", headers, body: JSON.stringify(update) }));
    return this.sent.slice(before);
  }

  private readonly fetch = async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    const body = typeof init.body === "string" ? JSON.parse(init.body) : {};
    if (url.includes("api.telegram.org")) {
      if (url.endsWith("/sendMessage")) {
        this.sent.push({ text: body.text, buttons: (body.reply_markup?.inline_keyboard ?? []).flat() });
      }
      return Response.json({ ok: true });
    }
    if (url.includes("api.github.com")) return this.github(url, body);
    if (url.includes("api.groq.com")) {
      if (!this.assistant) return new Response("{}", { status: 503 });
      return Response.json({ choices: [{ message: { content: JSON.stringify(this.assistant) } }] });
    }
    return this.storage(url);
  };

  private github(url: string, body: { inputs?: Record<string, string> }): Response {
    if (!url.endsWith("/dispatches")) return Response.json({ total_count: 0 });
    if (this.isStudioOutdated) return new Response("{}", { status: 422 });
    this.started.push({ workflow: url.split("/").at(-2) ?? "", inputs: body.inputs ?? {} });
    return new Response(null, { status: 204 });
  }

  private storage(url: string): Response {
    if (url.includes("b2_authorize_account")) {
      const storageApi = { apiUrl: "https://storage", downloadUrl: "https://storage" };
      return Response.json({ accountId: "a", authorizationToken: "t", apiInfo: { storageApi } });
    }
    if (url.includes("b2_list_buckets")) return Response.json({ buckets: [{ bucketId: "b" }] });
    if (url.includes("b2_get_upload_url")) return Response.json({ uploadUrl: "https://storage/upload", authorizationToken: "t" });
    if (url.endsWith("/upload")) {
      const full = { code: "storage_cap_exceeded", message: "Cannot upload files, storage cap exceeded." };
      return this.isStorageFull ? Response.json(full, { status: 403 }) : Response.json({});
    }
    const file = this.files.get(url.split("/bucket/")[1] ?? "");
    return file ? Response.json(file) : new Response("{}", { status: 404 });
  }
}
