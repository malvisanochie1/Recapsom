/**
 * Recapsom's Telegram bot: start and follow recaps from your own chat.
 *
 * Runs as a Supabase Edge Function behind Telegram's webhook. Every Recapsom user's own bot points
 * here: the owner's with the keys in this function's secrets, everyone else's with the keys their app
 * linked (sealed in bot_studios, opened only here). A request is answered only when it carries the
 * secret Telegram was given for that bot, and only in that bot's own private chat. Send a movie (or a
 * link) with a note in your own words; the bot fills in what the note says, asks with buttons for the
 * rest, then writes the job to that person's storage and starts the Recap workflow in their studio.
 */
import { AsyncLocalStorage } from "node:async_hooks";

// deno-lint-ignore no-import-prefix -- deployed as a single file, so the version is pinned here
import postgres from "npm:postgres@3.4.5";

const env = (name: string): string => (Deno.env.get(name) ?? "").trim();

// The trial's own copy of this function is deployed with this turned on, so its links open the trial website.
const IS_TRIAL = false;
const APP = IS_TRIAL ? "https://recapsom--trial.expo.app" : "https://recapsom.expo.app";

const OWNER_WEBHOOK_SECRET = env("WEBHOOK_SECRET");
// The voice samples and the shared trending lists live with the owner, for every studio.
const OWNER_REPO = env("GITHUB_REPO");

/** Whose bot this update came to, with the keys to act in their studio. */
interface Studio {
  isOwner: boolean;
  userId: string | null;
  botToken: string;
  chatId: string;
  githubToken: string;
  githubRepo: string;
  groqKey: string;
  b2KeyId: string;
  b2AppKey: string;
  b2Bucket: string;
  /** Whether movies can come in from this chat, and full videos go out to it. */
  hasTelegramId: boolean;
}

const current = new AsyncLocalStorage<Studio>();
// Belt and braces: the studio of the update being handled, should the runtime ever lose the context above.
let handling: Studio | null = null;

function studio(): Studio {
  const found = current.getStore() ?? handling;
  if (!found) throw new Error("no studio for this update");
  return found;
}

const OWNER_STUDIO: Studio = {
  isOwner: true,
  userId: null,
  botToken: env("BOT_TOKEN"),
  chatId: env("OWNER_CHAT_ID"),
  githubToken: env("GITHUB_TOKEN"),
  githubRepo: env("GITHUB_REPO"),
  groqKey: env("GROQ_KEY"),
  b2KeyId: env("B2_KEY_ID"),
  b2AppKey: env("B2_APP_KEY"),
  b2Bucket: env("B2_BUCKET_NAME"),
  hasTelegramId: true,
};

const sql = postgres(env("SUPABASE_DB_URL"), {
  prepare: false,
  max: 1,
  idle_timeout: 5,
});

const LANGUAGES: Record<string, string> = {
  en: "🇬🇧 English",
  hi: "🇮🇳 Hindi",
  es: "🇪🇸 Spanish",
  pt: "🇧🇷 Portuguese",
};
const VOICES: Record<
  string,
  { label: string; speed: number | null; language: string | null }
> = {
  andrew: { label: "Andrew", speed: 1.4, language: "en" },
  brian: { label: "Brian", speed: 1.3, language: "en" },
  christopher: { label: "Christopher", speed: 1.5, language: "en" },
  guy: { label: "Guy", speed: 1.4, language: "en" },
  steffan: { label: "Steffan", speed: 1.5, language: "en" },
  ryan: { label: "Ryan (UK)", speed: 1.5, language: "en" },
  ava: { label: "Ava", speed: 1.5, language: "en" },
  emma: { label: "Emma", speed: 1.3, language: "en" },
  abeo: { label: "🇳🇬 Abeo", speed: 1.4, language: "en" },
  ezinne: { label: "🇳🇬 Ezinne", speed: 1.6, language: "en" },
  madhur: { label: "Madhur", speed: 1.3, language: "hi" },
  swara: { label: "Swara", speed: 1.3, language: "hi" },
  jorge: { label: "Jorge", speed: 1.3, language: "es" },
  dalia: { label: "Dalia", speed: 1.3, language: "es" },
  antonio: { label: "Antonio", speed: 1.3, language: "pt" },
  francisca: { label: "Francisca", speed: 1.1, language: "pt" },
  mix: {
    label: "Mix (a different voice per recap)",
    speed: null,
    language: null,
  },
};

/** The voices that can speak a language, Mix last. */
function voicesFor(
  language: string | undefined,
): [string, (typeof VOICES)[string]][] {
  return Object.entries(VOICES).filter(
    ([, v]) => v.language === (language ?? "en") || v.language === null,
  );
}
const RECAPS = [1, 2, 3, 4];
const MINUTES = [3, 5, 10, 12, 15, 20, 25, 30];
const FEWEST_MINUTES = 3;
const MOST_MINUTES = 30;

/** The most recaps of this length one run can finish. Same rule as the app (features/jobs/run-time.ts): about 65
 *  minutes to watch a new movie, then about 15 minutes plus 3.2 for every minute of recap, within 330 in all. */
function mostRecaps(minutes: number): number {
  return Math.min(5, Math.floor((330 - 65) / (15 + 3.2 * minutes)));
}
const SPEEDS = [1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2.0];
const MAX_FILE_BYTES = 4 * 1024 ** 3;
const VIDEO_EXTENSIONS = /\.(mp4|mkv|mov|m4v|avi|webm|mpe?g|ts)$/i;
const ARCHIVE_PREFIX = /^(?:archive|free|public domain)\s*:?\s*(.{2,100})$/i;

type Source =
  | { type: "telegram"; messageId: number; fileName: string; size: number }
  | { type: "url"; url: string }
  | { type: "archive"; identifier: string };

interface Draft {
  source?: Source;
  title?: string;
  recaps?: number;
  minutes?: number;
  voice?: string;
  language?: string;
  /** The captions' language when it differs from the voice's; missing: the same. */
  captions?: string;
  /** null: each voice uses its own starting speed. Missing: not chosen yet. */
  speed?: number | null;
  /** Which videos to make: "long" (full, wide and tall), "short" (the 3-minute tall one) or "both". */
  formats?: Formats;
  note?: string;
  askingTitle?: boolean;
}

type Formats = "both" | "long" | "short";

const FORMATS: Record<Formats, { button: string; summary: string }> = {
  both: { button: "Both", summary: "wide and tall full videos, plus a 3-minute version" },
  long: { button: "Long (YouTube)", summary: "wide and tall full videos only" },
  short: { button: "Short (TikTok)", summary: "only the 3-minute tall version" },
};

/** The choice named in a typed reply ("long", "youtube", "short", "tiktok", "both"), if any. */
function formatsIn(text: string): Formats | undefined {
  const words = text.toLowerCase();
  if (/\bboth\b|\ball\b/.test(words)) return "both";
  if (/\blong\b|youtube|facebook/.test(words)) return "long";
  if (/\bshort\b|tiktok|instagram|reels?\b/.test(words)) return "short";
  return undefined;
}

// ---------- Telegram ----------

type Button = { text: string; callback_data: string };

interface Chat {
  id: number;
  type: string;
}

interface TelegramFile {
  file_name?: string;
  file_size?: number;
  mime_type?: string;
}

interface Message {
  message_id: number;
  chat: Chat;
  text?: string;
  caption?: string;
  video?: TelegramFile;
  document?: TelegramFile;
  /** The earlier message this one answers, when he replies to it. */
  reply_to_message?: { text?: string; caption?: string };
}

interface ButtonPress {
  id: string;
  data?: string;
  message?: { chat: Chat };
}

async function telegram(
  method: string,
  body: Record<string, unknown>,
): Promise<void> {
  const response = await fetch(
    `https://api.telegram.org/bot${studio().botToken}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok)
    console.log(`telegram ${method} refused (${response.status})`);
}

function say(text: string, buttons?: Button[][]): Promise<void> {
  return telegram("sendMessage", {
    chat_id: studio().chatId,
    text,
    disable_web_page_preview: true,
    ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
  });
}

function rows(buttons: Button[], perRow: number): Button[][] {
  const out: Button[][] = [];
  for (let i = 0; i < buttons.length; i += perRow)
    out.push(buttons.slice(i, i + perRow));
  return out;
}

// ---------- Drafts ----------

async function loadDraft(): Promise<Draft | null> {
  const found =
    await sql`select draft from public.bot_drafts where chat_id = ${studio().chatId}`;
  return (found[0]?.draft as Draft | undefined) ?? null;
}

async function saveDraft(draft: Draft): Promise<void> {
  await sql`
    insert into public.bot_drafts (chat_id, draft, updated_at) values (${studio().chatId}, ${sql.json(
      draft as postgres.JSONValue,
    )}, now())
    on conflict (chat_id) do update set draft = excluded.draft, updated_at = now()`;
}

async function clearDraft(): Promise<void> {
  await sql`delete from public.bot_drafts where chat_id = ${studio().chatId}`;
}

// ---------- Understanding the owner's note ----------

/** Groq's free models change over time, so each request tries these in order. */
const CHAT_MODELS = [
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "openai/gpt-oss-20b",
];

async function askModel(
  messages: { role: string; content: string }[],
  temperature: number,
): Promise<string | null> {
  for (const model of CHAT_MODELS) {
    try {
      const response = await fetch(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${studio().groqKey}`,
            "Content-Type": "application/json",
          },
          signal: AbortSignal.timeout(20_000),
          body: JSON.stringify({
            model,
            temperature,
            max_tokens: 1500,
            response_format: { type: "json_object" },
            messages,
          }),
        },
      );
      if (!response.ok) {
        console.log(`model ${model} refused (${response.status})`);
        continue;
      }
      const reply = await response.json();
      const content = reply.choices?.[0]?.message?.content;
      if (typeof content === "string" && content.trim()) return content;
    } catch {
      console.log(`model ${model} did not answer`);
    }
  }
  return null;
}

/** Reads settings out of a note like "2 recaps, 15 minutes, use Ryan at 1.5x". Anything unclear is left out. */
async function readNote(text: string): Promise<Partial<Draft>> {
  if (!studio().groqKey || text.trim().length < 3) return {};
  try {
    const content = await askModel(
      [
        {
          role: "system",
          content:
            "Extract recap settings from the user's note. Reply with a JSON object using only the keys the note " +
            'actually states: "title" (the movie name), "recaps" (number of recaps), "minutes" (length of each ' +
            'recap), "language" (the language of the voice and story: en, hi for Hindi, es for Spanish, pt for ' +
            'Portuguese; only when the note names one), "captions" (the captions\' language when the note asks for ' +
            "captions in a different language than the voice, same codes), " +
            '"voice" (one of andrew, brian, christopher, guy, steffan, ryan, ava, emma, abeo, ezinne, madhur, swara, jorge, ' +
            'dalia, antonio, francisca, mix; abeo or ezinne when the note asks for a Nigerian voice), "speed" ' +
            "(narration speed like 1.5). Leave out anything not stated.",
        },
        { role: "user", content: text.slice(0, 600) },
      ],
      0,
    );
    if (!content) return {};
    const parsed = JSON.parse(content) as Record<string, unknown>;
    const out: Partial<Draft> = {};
    if (typeof parsed.title === "string" && parsed.title.trim())
      out.title = parsed.title.trim().slice(0, 120);
    const recaps = Number(parsed.recaps);
    if (Number.isInteger(recaps) && recaps >= 1 && recaps <= 5)
      out.recaps = recaps;
    const minutes = Number(parsed.minutes);
    if (Number.isFinite(minutes) && minutes >= 3 && minutes <= 30)
      out.minutes = Math.round(minutes);
    const language = String(parsed.language ?? "").toLowerCase();
    if (language in LANGUAGES) out.language = language;
    const captions = String(parsed.captions ?? "").toLowerCase();
    if (captions in LANGUAGES) out.captions = captions;
    const voice = String(parsed.voice ?? "").toLowerCase();
    if (voice in VOICES) out.voice = voice;
    const speed = Number(parsed.speed);
    if (Number.isFinite(speed) && speed >= 1 && speed <= 2)
      out.speed = Math.round(speed * 10) / 10;
    return out;
  } catch {
    return {};
  }
}

function merge(draft: Draft, found: Partial<Draft>, note: string): Draft {
  const next: Draft = { ...draft, ...found };
  const words = note.trim();
  if (words)
    next.note = [draft.note, words].filter(Boolean).join(" ").slice(0, 500);
  if (next.voice === "mix") next.speed = null;
  // A voice that can't speak the chosen language is asked again.
  const spoken = next.voice ? VOICES[next.voice]?.language : undefined;
  if (next.language && spoken && spoken !== next.language) delete next.voice;
  if (!next.language && spoken) next.language = spoken;
  return next;
}

// ---------- Asking for what is missing ----------

function cleanName(fileName: string): string {
  return fileName
    .replace(VIDEO_EXTENSIONS, "")
    .replace(/[._]+/g, " ")
    .replace(/\b(19|20)\d{2}\b.*$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

/** What to do about a movie sent here when the studio can't fetch it from Telegram yet. */
const NEEDS_TELEGRAM_ID =
  "I can't take movies from this chat yet. For that your studio needs your own free Telegram ID, once: it takes about " +
  `3 minutes, and the app shows each step.\n${APP}/setup?step=telegramId\n\n` +
  `Until then, upload the movie in the app (${APP}/new) or send me a link to it.`;

async function askNext(draft: Draft): Promise<void> {
  if (!draft.source) {
    await say(
      studio().hasTelegramId
        ? "Send me the movie (as a file, up to 2 GB) or a link to it. Add a note if you like."
        : "Send me a link to the movie. Add a note if you like.",
    );
    return;
  }
  if (!draft.title) {
    draft.askingTitle = true;
    await saveDraft(draft);
    const guess =
      draft.source.type === "telegram" ? cleanName(draft.source.fileName) : "";
    await say(
      "What's the movie called? Type the name.",
      guess
        ? [
            [
              {
                text: `Use “${guess}”`,
                callback_data: `title:${guess.slice(0, 50)}`,
              },
            ],
          ]
        : undefined,
    );
    return;
  }
  const most = draft.minutes ? mostRecaps(draft.minutes) : 5;
  const tooMany = (draft.recaps ?? 0) > most;
  if (!draft.recaps || tooMany) {
    if (tooMany) {
      delete draft.recaps;
      await saveDraft(draft);
    }
    const why = tooMany
      ? `At ${draft.minutes} minutes each, one run can finish ${most} ${most === 1 ? "recap" : "recaps"} at most. `
      : "";
    await say(`${why}How many recaps? Tap one, or type a number.`, [
      RECAPS.filter((n) => n <= most).map((n) => ({ text: String(n), callback_data: `recaps:${n}` })),
    ]);
    return;
  }
  if (!draft.minutes) {
    await say(
      `How long should each recap be? Tap one, or type any length from ${FEWEST_MINUTES} to ${MOST_MINUTES} minutes.`,
      rows(
        MINUTES.filter((n) => (draft.recaps ?? 1) <= mostRecaps(n)).map((n) => ({
          text: `${n} min`,
          callback_data: `minutes:${n}`,
        })),
        4,
      ),
    );
    return;
  }
  if (!draft.formats) {
    await say("What should it make? Tap one, or type long, short or both.", [
      (Object.keys(FORMATS) as Formats[]).map((id) => ({ text: FORMATS[id].button, callback_data: `formats:${id}` })),
    ]);
    return;
  }
  if (!draft.language) {
    await say("Which language should the recap be in?", [
      ...rows(
        Object.entries(LANGUAGES).map(([id, label]) => ({
          text: label,
          callback_data: `language:${id}`,
        })),
        2,
      ),
    ]);
    return;
  }
  if (!draft.voice) {
    await say(
      draft.language === "en"
        ? "Which voice? For Nigerian and African movies, the 🇳🇬 voices have a Nigerian accent."
        : "Which voice?",
      [
        [{ text: "🔊 Hear each voice, then pick", callback_data: "hear" }],
        ...rows(
          voicesFor(draft.language).map(([id, v]) => ({
            text: v.label,
            callback_data: `voice:${id}`,
          })),
          3,
        ),
      ],
    );
    return;
  }
  if (draft.speed === undefined) {
    const own = VOICES[draft.voice]?.speed;
    await say(
      "Narration speed? The chosen length stays the final length; faster tells more story.",
      [
        [{ text: `Voice's own (${own}x)`, callback_data: "speed:own" }],
        ...rows(
          SPEEDS.map((n) => ({ text: `${n}x`, callback_data: `speed:${n}` })),
          4,
        ),
      ],
    );
    return;
  }
  await say(summary(draft), [
    [{ text: "Start ▶️", callback_data: "start" }],
    [
      { text: "Change", callback_data: "change" },
      { text: "Cancel", callback_data: "cancel" },
    ],
  ]);
}

/**
 * Reads a typed reply as the answer to what is being asked: a bare number for the recaps or the length, otherwise
 * any settings the words name ("Ezinne, speed 1.0"). Returns the new draft, the reason a number can't be used, or
 * nothing when the words are about something else.
 */
async function typedAnswer(draft: Draft, text: string): Promise<Draft | string | null> {
  const number = text.trim().match(/^(\d{1,2})(?:\s*(?:m|min|mins|minutes?|recaps?))?\.?$/i);
  if (number && !draft.recaps) {
    const recaps = Number(number[1]);
    const most = draft.minutes ? mostRecaps(draft.minutes) : 5;
    if (recaps < 1 || recaps > most) return `Type a number from 1 to ${most}.`;
    return { ...draft, recaps };
  }
  if (number && !draft.minutes) {
    const minutes = Number(number[1]);
    if (minutes < FEWEST_MINUTES || minutes > MOST_MINUTES) return `Type a length from ${FEWEST_MINUTES} to ${MOST_MINUTES} minutes.`;
    const most = mostRecaps(minutes);
    if ((draft.recaps ?? 1) > most) return `At ${minutes} minutes each, one run can finish ${most} recaps at most. Type a shorter length.`;
    return { ...draft, minutes };
  }
  const formats = draft.minutes && !draft.formats ? formatsIn(text) : undefined;
  if (formats) return { ...draft, formats };
  const found = await readNote(text);
  delete found.title;
  return Object.keys(found).length ? merge(draft, found, "") : null;
}

function summary(draft: Draft): string {
  const source =
    draft.source?.type === "telegram"
      ? `the file you sent (${(draft.source.size / 1024 ** 3).toFixed(2)} GB)`
      : draft.source?.type === "url"
        ? "the link you sent"
        : "a free public-domain copy";
  const speed =
    draft.speed === null ? "each voice's own speed" : `${draft.speed}x`;
  return [
    "Ready to start:",
    `🎬 ${draft.title}`,
    `📼 From ${source}`,
    `🔢 ${draft.recaps} ${draft.recaps === 1 ? "recap" : "recaps"}, ${draft.minutes} min each: ${FORMATS[draft.formats ?? "both"].summary}`,
    `🌍 ${LANGUAGES[draft.language ?? "en"]}${
      draft.captions && draft.captions !== (draft.language ?? "en")
        ? `, captions in ${LANGUAGES[draft.captions]?.slice(5)}`
        : ""
    } · 🎙 ${VOICES[draft.voice ?? "andrew"]?.label}, ${speed}`,
    draft.note ? `📝 Note: ${draft.note}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------- Starting the job ----------

function randomId(length: number): string {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

async function sha1(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", data);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

interface StorageAuth {
  accountId: string;
  authorizationToken: string;
  apiInfo: { storageApi: { apiUrl: string; downloadUrl: string } };
}

async function storageAuth(): Promise<StorageAuth> {
  return await storageAuthWith(studio());
}

async function storageAuthWith(keys: Pick<Studio, "b2KeyId" | "b2AppKey">): Promise<StorageAuth> {
  const basic = btoa(`${keys.b2KeyId}:${keys.b2AppKey}`);
  const response = await fetch(
    "https://api.backblazeb2.com/b2api/v3/b2_authorize_account",
    {
      headers: { Authorization: `Basic ${basic}` },
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (response.status === 401) throw new KeyRefused("Backblaze", "backblaze");
  if (!response.ok)
    throw new Error(`storage sign-in refused (${response.status})`);
  return await response.json();
}

/** Reads a small JSON file from the private bucket, or null when it isn't there. */
async function readJson<T>(auth: StorageAuth, name: string, bucket = studio().b2Bucket): Promise<T | null> {
  const path = name.split("/").map(encodeURIComponent).join("/");
  const url = `${auth.apiInfo.storageApi.downloadUrl}/file/${encodeURIComponent(bucket)}/${path}`;
  const response = await fetch(url, {
    headers: { Authorization: auth.authorizationToken },
    signal: AbortSignal.timeout(15_000),
  });
  return response.ok ? ((await response.json()) as T) : null;
}

/** Backblaze says the account can hold no more. The way out is deleting something, never checking a key. */
class StorageFull extends Error {}

/** Writes small JSON files to the private bucket with the native B2 API. */
async function storeJson(files: Record<string, unknown>): Promise<void> {
  const auth = await storageAuth();
  const api = auth.apiInfo.storageApi.apiUrl;
  const headers = {
    Authorization: auth.authorizationToken,
    "Content-Type": "application/json",
  };
  const buckets = await (
    await fetch(`${api}/b2api/v3/b2_list_buckets`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        accountId: auth.accountId,
        bucketName: studio().b2Bucket,
      }),
    })
  ).json();
  const bucketId = buckets.buckets?.[0]?.bucketId;
  if (!bucketId) throw new Error("storage bucket not reachable");
  for (const [name, value] of Object.entries(files)) {
    const upload = await (
      await fetch(`${api}/b2api/v3/b2_get_upload_url`, {
        method: "POST",
        headers,
        body: JSON.stringify({ bucketId }),
      })
    ).json();
    const body = new TextEncoder().encode(JSON.stringify(value));
    const response = await fetch(upload.uploadUrl, {
      method: "POST",
      headers: {
        Authorization: upload.authorizationToken,
        "X-Bz-File-Name": encodeURIComponent(name),
        "Content-Type": "application/json",
        "X-Bz-Content-Sha1": await sha1(body),
      },
      body,
    });
    if (!response.ok) {
      if (/storage[ _]cap/i.test(await response.text())) throw new StorageFull();
      throw new Error(`storage refused ${name} (${response.status})`);
    }
  }
}

class StudioOutdated extends Error {}

/** A service said no to one of the person's own keys. Only its own answer counts: anything else is never a key. */
class KeyRefused extends Error {
  constructor(
    readonly service: "Backblaze" | "GitHub",
    readonly step: "backblaze" | "github",
  ) {
    super(`${service} refused the key`);
  }
}

/** The way out of a problem, in words that are true for it. */
function wayOut(error: unknown): string {
  if (error instanceof StudioOutdated) {
    return `Your studio needs a small update first. Open the app once, then ask me again.\n${APP}`;
  }
  if (error instanceof KeyRefused) {
    return `${error.service} no longer accepts your key. Add a new one here, then ask me again:\n${APP}/setup?step=${error.step}`;
  }
  return "Something went wrong on my side, not with your keys. Try again in a few minutes.";
}

async function dispatch(
  workflow: string,
  inputs: Record<string, string>,
): Promise<void> {
  const response = await fetch(
    `https://api.github.com/repos/${studio().githubRepo}/actions/workflows/${workflow}/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${studio().githubToken}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "recapsom-bot",
      },
      body: JSON.stringify({ ref: "main", inputs }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  // GitHub answers 422 when the studio's own copy of the job is older than what it is asked to do.
  if (response.status === 422) throw new StudioOutdated();
  if (response.status === 401) throw new KeyRefused("GitHub", "github");
  if (!response.ok)
    throw new Error(`GitHub refused to start ${workflow} (${response.status})`);
}

async function startJob(draft: Draft): Promise<void> {
  if (
    !draft.source ||
    !draft.title ||
    !draft.recaps ||
    !draft.minutes ||
    !draft.formats ||
    !draft.voice ||
    draft.speed === undefined
  ) {
    await askNext(draft);
    return;
  }
  const id = randomId(24);
  const job = {
    title: draft.title,
    source: draft.source,
    recaps: draft.recaps,
    minutes: draft.minutes,
    voice: draft.voice,
    language: draft.language ?? "en",
    ...(draft.captions && draft.captions !== (draft.language ?? "en")
      ? { captions: draft.captions }
      : {}),
    speed: draft.speed,
    ...(draft.formats && draft.formats !== "both" ? { formats: draft.formats } : {}),
    note: draft.note ?? "",
    created: Date.now(),
    from: "telegram",
  };
  await storeJson({
    [`jobs/${id}/job.json`]: job,
    [`jobs/${id}/status.json`]: {
      stage: "queued",
      updated: Math.floor(Date.now() / 1000),
    },
  });
  await dispatch("recap.yml", {
    job: id,
    recaps: String(draft.recaps),
    minutes: String(draft.minutes),
  });
  // So the job also shows in the app, under the account linked to this chat.
  const userId = await accountOf();
  if (userId) {
    await sql`
      insert into public.jobs (user_id, id, title, recaps)
      values (${userId}, ${id}, ${draft.title}, ${draft.recaps})
      on conflict do nothing`;
  }
  await sql`insert into public.bot_jobs (chat_id, job_id, title) values (${studio().chatId}, ${id}, ${draft.title})`;
  await clearDraft();
  await say(
    `Started ✅ ${draft.title}\nProgress and the finished videos will arrive here. Ask “is it done?” any time.`,
  );
}

// ---------- Answers ----------

/** The Recapsom account this bot belongs to, so its chat and its app show the same recaps. */
async function accountOf(): Promise<string | null> {
  const own = studio();
  if (own.userId) return own.userId;
  // The owner's account is the one that proved itself with a code sent to the owner's own chat.
  const [row] = await sql<{ user_id: string }[]>`
    select user_id from public.app_owners order by created_at limit 1`;
  own.userId = row?.user_id ?? null;
  return own.userId;
}

/** The newest recaps, whether started here or in the app. */
async function recentJobs(limit: number): Promise<{ job_id: string; title: string; created_at: Date }[]> {
  const userId = await accountOf();
  return await sql<{ job_id: string; title: string; created_at: Date }[]>`
    select job_id, title, created_at from (
      select distinct on (job_id) job_id, title, created_at from (
        select id as job_id, title, created_at from public.jobs where user_id = ${userId}
        union all
        select job_id, title, created_at from public.bot_jobs where chat_id = ${studio().chatId}
      ) as both_lists
      order by job_id, created_at desc
    ) as all_jobs
    order by created_at desc limit ${limit}`;
}

interface JobStatus {
  stage: string;
  updated: number;
  recap?: number;
  of?: number;
  step?: string;
  started?: number;
  reason?: string;
  results?: {
    number: number;
    title: string;
    link: string;
    kit?: Record<string, unknown>;
    /** When its videos were deleted, a week after they were finished. */
    deletedAt?: number;
  }[];
  /** The movie it was made from is no longer stored. */
  movieDeleted?: boolean;
}

function ago(seconds: number): string {
  const minutes = Math.max(0, Math.round((Date.now() / 1000 - seconds) / 60));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`;
}

/** Where in its recap each step sits, in the order the engine runs them. */
const STEP_SHARE: Record<string, number> = {
  "writing the script": 0.05,
  "matching the pictures to the words": 0.15,
  "writing the 3-minute version": 0.25,
  "rendering the wide video": 0.35,
  "making the tall video": 0.7,
  "rendering the 3-minute video": 0.8,
  "uploading and sending the videos": 0.95,
};

/** A fair estimate of how far a job is, from its last reported step. */
function percent(status: JobStatus): number {
  switch (status.stage) {
    case "queued":
    case "starting":
      return 2;
    case "studying": {
      // Watching usually takes 20 to 40 minutes; count it as the first 30%.
      const minutes =
        (Date.now() / 1000 - (status.started ?? status.updated)) / 60;
      return Math.round(5 + Math.min(24, minutes * 0.8));
    }
    case "making": {
      const of = Math.max(1, status.of ?? 1);
      const share = STEP_SHARE[status.step ?? ""] ?? 0.05;
      return Math.min(
        99,
        Math.round(30 + (70 * ((status.recap ?? 1) - 1 + share)) / of),
      );
    }
    case "done":
      return 100;
    default:
      return 0;
  }
}

function describe(
  title: string,
  status: JobStatus | null,
  started: Date,
): string {
  const since = ago(started.getTime() / 1000);
  if (!status) return `🎬 ${title}: waiting to start (sent ${since}).`;
  const ready = status.results?.length ?? 0;
  const progress = `about ${percent(status)}% done`;
  switch (status.stage) {
    case "queued":
      return `🎬 ${title}: waiting for its turn (sent ${since}).`;
    case "starting":
      return `🎬 ${title}: getting the movie ready, ${progress} (started ${since}).`;
    case "studying":
      return `🎬 ${title}: watching the movie, ${progress} (started ${since}).`;
    case "making":
      return (
        `🎬 ${title}: recap ${status.recap ?? 1} of ${status.of ?? "?"}` +
        (status.step ? `, ${status.step}` : "") +
        `, ${progress}. ${ready} ready so far (started ${since}).`
      );
    case "done": {
      const count = `${ready} ${ready === 1 ? "recap" : "recaps"}`;
      const isGone = ready > 0 && (status.results ?? []).every((result) => result.deletedAt);
      if (isGone) return `✅ ${title}: done, ${count}. The videos were deleted after a week; the titles and texts are in the app.`;
      return `✅ ${title}: done, ${count}. ${studio().hasTelegramId ? "The videos are in this chat." : `Download them in the app: ${APP}`}`;
    }
    case "failed":
      return `⚠️ ${title}: stopped${status.reason ? ` (${status.reason})` : ""}.`;
    default:
      return `🎬 ${title}: ${status.stage}, last update ${ago(status.updated)}.`;
  }
}

/** One line per recent job, read live from storage. */
async function jobLines(): Promise<string[]> {
  const rows = await recentJobs(10);
  // A newer run of the same movie replaces older ones, so only the latest run per movie is shown.
  const seen = new Set<string>();
  const jobs = rows
    .filter((row) => {
      const key = String(row.title).trim().toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
  if (!jobs.length) return [];
  // Only this person's own statuses count: someone can list any recap number as theirs.
  const saved = await sql`
    select job_id, status from public.job_status
    where user_id = ${await accountOf()} and job_id in ${sql(jobs.map((j) => j.job_id))}`;
  const known = new Map(
    saved.map((row) => [String(row.job_id), row.status as JobStatus]),
  );
  const auth = known.size < jobs.length ? await storageAuth() : null;
  return await Promise.all(
    jobs.map(async (job) =>
      describe(
        String(job.title),
        known.get(String(job.job_id)) ??
          (auth
            ? await readJson<JobStatus>(auth, `jobs/${job.job_id}/status.json`)
            : null),
        job.created_at,
      ),
    ),
  );
}

/** The latest finished recap, voiced again in another voice with the same scripts: no new writing. */
async function revoiceLatest(voice: string | undefined): Promise<string> {
  if (!voice || !(voice in VOICES) || voice === "mix") {
    return "Which voice should I change it to? Send /voices to hear them, then tell me the name.";
  }
  const rows = await recentJobs(10);
  const auth = await storageAuth();
  for (const job of rows) {
    const status = await readJson<JobStatus>(
      auth,
      `jobs/${job.job_id}/status.json`,
    );
    if (status?.stage !== "done") continue;
    if (status.movieDeleted) return movieIsGone(job.title);
    const spec = await readJson<{
      recaps: number;
      minutes: number;
      language?: string;
    }>(auth, `jobs/${job.job_id}/job.json`);
    if (!spec) continue;
    const spoken = VOICES[voice]?.language;
    if (spoken && spoken !== (spec.language ?? "en")) {
      return `${VOICES[voice]?.label} can't speak this recap's language. Pick one of: ${voicesFor(
        spec.language,
      )
        .filter(([id]) => id !== "mix")
        .map(([, v]) => v.label)
        .join(", ")}.`;
    }
    await dispatch("recap.yml", {
      job: `revoice:${job.job_id}`,
      recaps: String(spec.recaps),
      minutes: String(spec.minutes),
      voice,
    });
    return `Making ${job.title} again in ${VOICES[voice]?.label}'s voice, with the same scripts. It takes about 1.5 to 2 hours; the new videos arrive here.`;
  }
  return "I couldn't find a finished recap to change yet.";
}

/** The movie went a week after its recap was finished, so it has to be sent again first. */
function movieIsGone(title: string): string {
  return `${title}'s movie was deleted a week after its recap was finished. Open the recap in the app and tap Make it again: it only asks for the movie, everything else is kept.\n${APP}`;
}

const normal = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Posting help for a finished recap: sends the saved kit, or has the studio write one (recaps made before kits). */
async function postingKit(title: string | undefined): Promise<string> {
  const rows = await recentJobs(20);
  const auth = await storageAuth();
  const wanted = title ? normal(title) : "";
  let latest: { job: string; number: number; title: string } | null = null;
  for (const job of rows) {
    const status = await readJson<JobStatus>(
      auth,
      `jobs/${job.job_id}/status.json`,
    );
    for (const result of status?.results ?? []) {
      const name = normal(result.title);
      latest ??= {
        job: String(job.job_id),
        number: result.number,
        title: result.title,
      };
      if (wanted && !(name.includes(wanted) || wanted.includes(name))) continue;
      if (!wanted && latest.job !== String(job.job_id)) continue;
      const kit = result.kit as Record<string, string | string[]> | undefined;
      if (kit?.youtubeDescription) {
        const titles = (kit.youtubeTitles as string[] | undefined) ?? [];
        await say(
          `🎬 YouTube title:\n${titles[0] ?? result.title}`.slice(0, 4000),
        );
        await say(
          `📋 YouTube description:\n\n${kit.youtubeDescription}`.slice(0, 4000),
        );
        if (kit.pinnedComment)
          await say(
            `📌 Pinned comment:\n\n${kit.pinnedComment}`.slice(0, 4000),
          );
        await say(`🏷 YouTube tags:\n${kit.youtubeTags ?? ""}`.slice(0, 4000));
        if (kit.thumbnailText || kit.playlist)
          await say(
            `🖼 Thumbnail text: ${kit.thumbnailText ?? ""}\n📂 Playlist: ${kit.playlist ?? ""}`,
          );
        if (kit.thumbnail)
          await say(`🖼 YouTube thumbnail (tap to download):\n${kit.thumbnail}`);
        if (kit.uploadSettings)
          await say(
            `⚙️ The rest of the YouTube form:\n${kit.uploadSettings}`.slice(
              0,
              4000,
            ),
          );
        return `📱 TikTok / Instagram caption:\n\n${kit.shortCaption ?? ""}`.slice(
          0,
          4000,
        );
      }
      await dispatch("kit.yml", {
        job: String(job.job_id),
        recap: String(result.number),
      });
      return `Writing the title, description with chapters, tags and captions for "${result.title}" now. They arrive here in about 2 minutes.`;
    }
  }
  return wanted
    ? "I couldn't find that recap among the ones made from this chat. Reply to its video, or tell me its title."
    : "I couldn't find a finished recap yet.";
}

/** Starts the most recent unfinished job again; it skips recaps already delivered and reuses saved scripts. */
async function resumeLatest(): Promise<string> {
  const rows = await recentJobs(10);
  const seen = new Set<string>();
  const jobs = rows.filter((row) => {
    const key = String(row.title).trim().toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const [auth, open] = await Promise.all([storageAuth(), openRuns().catch((): StudioRun[] => [])]);
  for (const job of jobs) {
    const status = await readJson<JobStatus>(
      auth,
      `jobs/${job.job_id}/status.json`,
    );
    if (status?.stage === "done") continue;
    const own = open.find((run) => run.display_title?.includes(job.job_id));
    if (own && own.status !== "in_progress") return `${job.title} is already in line and starts by itself.`;
    const isRunning =
      status &&
      status.stage !== "failed" &&
      Date.now() / 1000 - status.updated < 20 * 60;
    if (isRunning)
      return `${job.title} is still running, so there's nothing to resume yet.`;
    const spec = await readJson<{ recaps: number; minutes: number }>(
      auth,
      `jobs/${job.job_id}/job.json`,
    );
    if (!spec) continue;
    await dispatch("recap.yml", {
      job: String(job.job_id),
      recaps: String(spec.recaps),
      minutes: String(spec.minutes),
    });
    return `Resuming ${job.title}. Recaps already delivered are skipped and saved scripts are reused.`;
  }
  return "Nothing to resume: every recent recap finished.";
}

// ---------- Storage ----------

/** Something finished in storage: a recap, or a movie the person uploaded that no unfinished recap needs. */
interface StoredItem {
  title: string;
  bytes: number;
  /** When it was finished, in seconds. */
  made: number;
  inTelegram: boolean;
  isMovie: boolean;
}

interface StorageUsage {
  used: number;
  limit: number;
  updated: number;
  /** Everything that may be deleted, oldest first. Missing until the studio has listed it once. */
  items?: StoredItem[];
  /** How many of the oldest items make enough room. */
  oldest?: number;
}

type Amount = "oldest" | "all";

const MAX_NAMES = 20;

async function storageUsage(): Promise<StorageUsage | null> {
  return await readJson<StorageUsage>(await storageAuth(), "storage/usage.json");
}

function gigabytes(bytes: number): string {
  return `${Number((bytes / 1e9).toFixed(1))} GB`;
}

/** How full the free storage is, as last measured by a job or a clean-up. */
async function storageLine(): Promise<string> {
  const usage = await storageUsage();
  if (!usage) return "Storage use not measured yet.";
  const share = Math.round((usage.used / usage.limit) * 100);
  return (
    `Storage: ${gigabytes(usage.used)} of ${gigabytes(usage.limit)} used (${share}%), ` +
    `measured ${ago(usage.updated)}.` +
    (share >= 75 ? " Nearly full: say “free up storage”." : "")
  );
}

/** What one choice would delete, by the same rules as the app (frontend/src/features/storage/free-up.ts). */
function toDelete(usage: StorageUsage, amount: Amount): StoredItem[] {
  const items = usage.items ?? [];
  return amount === "all" ? items : items.slice(0, usage.oldest ?? 0);
}

function total(items: StoredItem[]): string {
  return gigabytes(items.reduce((sum, item) => sum + item.bytes, 0));
}

/** Asks what to delete, or with an amount already said, shows those by name and asks for a yes. */
async function askWhatToDelete(amount?: Amount): Promise<void> {
  const usage = await storageUsage();
  if (!usage?.items) {
    await clearStorage("0");
    return say("Let me look at what is stored first. I'll ask you what to delete in about a minute.");
  }
  if (!usage.items.length) {
    return say(`${await storageLine()}\nNothing finished is stored, so there is nothing to delete.`);
  }
  const chosen = amount ? toDelete(usage, amount) : [];
  if (chosen.length) return confirmDelete(chosen);

  const oldest = toDelete(usage, "oldest");
  const choices: Button[][] = [];
  if (oldest.length && oldest.length < usage.items.length) {
    const label = oldest.length === 1 ? "The oldest one" : `The oldest ${oldest.length}`;
    choices.push([{ text: `${label} (${total(oldest)})`, callback_data: "free:oldest" }]);
  }
  choices.push(
    [{ text: `Everything finished (${total(usage.items)})`, callback_data: "free:all" }],
    [{ text: "Keep everything", callback_data: "free:keep" }],
  );
  const room = oldest.length ? "" : `\nThere is still room: ${gigabytes(usage.limit - usage.used)} free.`;
  await say(
    `📦 ${gigabytes(usage.used)} of ${gigabytes(usage.limit)} used.${room}\n` +
      "What should I delete? You'll see the names before anything goes.",
    choices,
  );
}

async function confirmDelete(items: StoredItem[]): Promise<void> {
  const names = items.slice(0, MAX_NAMES).map((item) => {
    const date = new Date(item.made * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    const name = item.isMovie ? `${item.title}, the movie you uploaded` : item.title;
    return `• ${name} · ${date} · ${gigabytes(item.bytes)}`;
  });
  if (items.length > MAX_NAMES) names.push(`• and ${items.length - MAX_NAMES} more`);
  const onlyThere = items.filter((item) => !item.inTelegram).length;
  const isAll = onlyThere === items.length;
  let warning = "The videos already sent to this chat stay here.";
  if (onlyThere === 1) {
    warning = `⚠️ ${isAll ? "This is" : "1 of these is"} only in your storage. Once deleted, it can't be brought back, so download it first if you want it.`;
  } else if (onlyThere) {
    warning = `⚠️ ${isAll ? "These are" : `${onlyThere} of these are`} only in your storage. Once deleted, they can't be brought back, so download any you want first.`;
  }
  await say(`This deletes ${total(items)}:\n${names.join("\n")}\n\n${warning}\n\nDelete them?`, [
    // The moment the newest of these was finished: exactly these are approved, and nothing finished later.
    [{ text: "Yes, delete these", callback_data: `free:go:${items.at(-1)!.made}` }],
    [{ text: "No, keep them", callback_data: "free:keep" }],
  ]);
}

/** Has the studio delete everything finished up to the approved moment; "0" only lists what is stored. */
async function clearStorage(until: string): Promise<void> {
  await dispatch("free-storage.yml", { until });
}

async function onStorageButton(value: string): Promise<void> {
  if (value === "keep") return say("Okay, nothing was deleted.");
  const approved = value.match(/^go:(\d{9,11})$/)?.[1];
  if (!approved) return askWhatToDelete(value === "oldest" || value === "all" ? value : undefined);
  await clearStorage(approved);
  await say("Deleting now. I'll tell you when it's done, in a few minutes.");
}

/** A clear wish to make room, understood even when the assistant can't be reached. */
const ASKS_TO_FREE_UP =
  /\b(free (up|my|the|some|more)|clear|clean|empty)\b.*\b(storage|space|room|account|backblaze)\b|\bdelete\b.*\b(storage|space)\b/i;

function saidAmount(text: string): Amount | undefined {
  if (/\b(all|everything)\b/i.test(text)) return "all";
  return /\b(old|older|oldest)\b/i.test(text) ? "oldest" : undefined;
}

// Same rules as the app's credits (frontend/src/features/usage/credits.ts), so both always agree.
const FREE_LIMITS: Record<string, number> = { flash: 20, "flash-lite": 500 };
const FREE_STORAGE = 10e9;
const USABLE_SHARE = 0.95;

interface CreditMeter {
  day?: string;
  used?: Record<string, number>;
  limits?: Record<string, number>;
  perRecap?: Record<string, number>;
  recapBytes?: number;
  recapsToday?: number;
}

function pacificDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
  }).format(now);
}

/** How many more recaps fit today: whichever free allowance or storage runs out first decides. */
async function creditsLine(): Promise<string> {
  const auth = await storageAuth();
  const [meter, usage] = await Promise.all([
    readJson<CreditMeter>(auth, "usage/meter.json").catch(() => null),
    readJson<StorageUsage>(auth, "storage/usage.json").catch(() => null),
  ]);
  const perRecap = meter?.perRecap ?? {};
  // What a recap really uses is measured on the first one; before that any number would be a guess.
  if (!Object.keys(perRecap).length || !meter?.recapBytes) {
    return "📊 Not measured yet. After your first recap I can say exactly how many more fit in a day.";
  }
  const now = new Date();
  const isToday = meter.day === pacificDay(now);
  const used = isToday ? (meter.used ?? {}) : {};
  const made = isToday ? (meter.recapsToday ?? 0) : 0;
  const limits = { ...FREE_LIMITS, ...(meter.limits ?? {}) };
  const allowance = Math.min(
    ...Object.entries(perRecap)
      .filter(([, need]) => need > 0)
      .map(([family, need]) =>
        Math.floor(((limits[family] ?? Infinity) - (used[family] ?? 0)) / need),
      ),
  );
  const storage = Math.floor(
    ((usage?.limit ?? FREE_STORAGE) * USABLE_SHARE - (usage?.used ?? 0)) /
      meter.recapBytes,
  );
  const left = Math.max(0, Math.min(allowance, storage));
  const percent = made + left ? Math.round((made / (made + left)) * 100) : 100;
  const headline =
    left === 0
      ? "No more recaps today"
      : `${left} more ${left === 1 ? "recap" : "recaps"} today`;
  const why =
    storage < allowance
      ? "Storage runs out first: say “free up storage” to make room."
      : "It fills up again at 9 am (8 am in summer). Counted as 10-minute recaps; longer ones use more.";
  return `📊 ${headline} · ${percent}% of today used (${made} made).\n${why}`;
}

interface TrendingMovie {
  title: string;
  year?: number | null;
  reason: string;
  url: string;
  sources?: { url: string; channel: string; views: number }[];
}

const YOUTUBE_WATCH = /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{6,20}$/;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function views(value: number): string {
  for (const [size, unit] of [
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ] as const) {
    if (value >= size)
      return `${(value / size).toFixed(1).replace(/\.0$/, "")}${unit}`;
  }
  return String(value);
}

/** One movie: its title linked to YouTube, why it's trending, and each upload with its own link and views. */
function trendingEntry(movie: TrendingMovie, rank: number): string {
  const title =
    escapeHtml(String(movie.title).slice(0, 80)) +
    (movie.year ? ` (${movie.year})` : "");
  const uploads = (movie.sources ?? [])
    .filter((upload) => YOUTUBE_WATCH.test(upload.url ?? ""))
    .slice(0, 3)
    .map(
      (upload) =>
        `   ▶️ <a href="${upload.url}">${escapeHtml(String(upload.channel || "YouTube").slice(0, 40))}</a> · ${views(Number(upload.views) || 0)} views`,
    );
  return [
    `${rank}. <b><a href="${movie.url}">${title}</a></b>`,
    `   ${escapeHtml(String(movie.reason).slice(0, 90))}`,
    ...(uploads.length
      ? uploads
      : [`   ▶️ <a href="${movie.url}">Watch on YouTube</a>`]),
  ].join("\n");
}

const REGION_NAMES: Record<string, string> = {
  NG: "Nigeria",
  US: "the US",
  World: "worldwide",
};

/** The top movies gaining views right now, with buttons to switch the window and the region. */
async function sendTrending(span: "3d" | "7d", region: string): Promise<void> {
  const results = await readJson<{
    updated: string;
    lists: Record<string, Record<string, TrendingMovie[]>>;
  }>(await storageAuthWith(OWNER_STUDIO), "trending/results.json", OWNER_STUDIO.b2Bucket).catch(() => null);
  const movies = (results?.lists?.[span]?.[region] ?? []).filter((m) =>
    YOUTUBE_WATCH.test(m.url ?? ""),
  );
  if (!movies.length) {
    await say(
      "Nothing measured yet. Open Trending now in the app and tap Measure now.",
    );
    return;
  }
  const days = span === "7d" ? 7 : 3;
  const lines = movies
    .slice(0, 5)
    .map((movie, index) => trendingEntry(movie, index + 1));
  const other = (s: string, r: string, text: string) => ({
    text,
    callback_data: `trend:${s}:${r}`,
  });
  await telegram("sendMessage", {
    chat_id: studio().chatId,
    text: `🔥 Trending now in ${REGION_NAMES[region]}, last ${days} days\n\n${lines.join("\n\n")}\n\nTap a link to check its views on YouTube. To recap one, send me the movie file with its title.`,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [
        [
          other(span, "NG", "🇳🇬 Nigeria"),
          other(span, "IN", "🇮🇳 India"),
          other(span, "US", "🇺🇸 US"),
          other(span, "World", "🌍 World"),
        ],
        [
          other(
            span === "3d" ? "7d" : "3d",
            region,
            span === "3d" ? "Last 7 days" : "Last 3 days",
          ),
        ],
      ],
    },
  });
}

interface StudioRun {
  status: string;
  display_title?: string;
}

/** The recaps the studio is making or has in line right now, from GitHub itself. */
async function openRuns(): Promise<StudioRun[]> {
  const response = await fetch(
    `https://api.github.com/repos/${studio().githubRepo}/actions/workflows/recap.yml/runs?per_page=50`,
    {
      headers: {
        Authorization: `Bearer ${studio().githubToken}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "recapsom-bot",
      },
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const { workflow_runs: runs = [] } = (await response.json()) as { workflow_runs?: StudioRun[] };
  return runs.filter((run) => run.status !== "completed");
}

async function queueLine(): Promise<string> {
  const runs = await openRuns();
  const running = runs.filter((run) => run.status === "in_progress").length;
  return `⚙️ Making now: ${running} · Waiting in line: ${runs.length - running} (one runs at a time).`;
}

async function sendStatus(): Promise<void> {
  const lines = await jobLines();
  const space = [
    await queueLine().catch(() => ""),
    await storageLine().catch(() => ""),
    await creditsLine().catch(() => ""),
  ]
    .filter(Boolean)
    .join("\n");
  await say(
    [
      lines.length
        ? lines.join("\n\n")
        : "No recaps started from here yet. Send me a movie to start one.",
      space,
    ]
      .filter(Boolean)
      .join("\n\n"),
  );
}

const SAMPLE_BASE = () =>
  `https://raw.githubusercontent.com/${OWNER_REPO}/main/frontend/assets/voices/at-speed`;

/**
 * Plays each voice reading the same line at its starting speed, exactly as a recap sounds. When a recap is
 * being set up, each sample carries a button that picks that voice.
 */
async function sendVoiceSamples(
  canPick = false,
  language?: string,
): Promise<void> {
  await say(
    canPick
      ? "Here's each voice reading the same line, as it sounds in a recap. Tap Use under the one you like."
      : "Here's each voice reading the same line, as it sounds in a recap:",
  );
  const voices = language ? voicesFor(language) : Object.entries(VOICES);
  for (const [id, voice] of voices) {
    if (id === "mix") continue;
    const name = voice.label.replace("🇳🇬 ", "");
    await telegram("sendAudio", {
      chat_id: studio().chatId,
      audio: `${SAMPLE_BASE()}/${id}.mp3`,
      title: name,
      performer: voice.label.startsWith("🇳🇬")
        ? `Nigerian accent, ${voice.speed}x`
        : voice.language && voice.language !== "en"
          ? `${LANGUAGES[voice.language]?.slice(5) ?? ""}, ${voice.speed}x`
          : `${voice.speed}x`,
      ...(canPick
        ? {
            reply_markup: {
              inline_keyboard: [
                [{ text: `Use ${name}`, callback_data: `voice:${id}` }],
              ],
            },
          }
        : {}),
    });
  }
}

const ASKS_FOR_STATUS =
  /\b(done|ready|finished|status|progress|how far|how long|still)\b/i;

function isQuestion(text: string): boolean {
  return (
    /\?\s*$/.test(text) ||
    /^(can|could|is|are|what|how|when|where|why|do|does|will)\b/i.test(text)
  );
}

// ---------- Conversation ----------

type Turn = { role: "user" | "assistant"; content: string };

async function loadHistory(): Promise<Turn[]> {
  const found =
    await sql`select messages from public.bot_history where chat_id = ${studio().chatId}`;
  return (found[0]?.messages as Turn[] | undefined) ?? [];
}

async function remember(turns: Turn[]): Promise<void> {
  const history = [...(await loadHistory()), ...turns].slice(-12).map((t) => ({
    role: t.role,
    content: t.content.slice(0, 800),
  }));
  await sql`
    insert into public.bot_history (chat_id, messages, updated_at)
    values (${studio().chatId}, ${sql.json(history as unknown as postgres.JSONValue)}, now())
    on conflict (chat_id) do update set messages = excluded.messages, updated_at = now()`;
}

const ACTIONS = [
  "none",
  "voices",
  "status",
  "suggest",
  "update",
  "start",
  "cancel",
  "help",
  "resume",
  "free_storage",
  "trending",
  "revoice",
  "kit",
] as const;
type Action = (typeof ACTIONS)[number];

interface Plan {
  reply: string;
  action: Action;
  settings: Partial<Draft> & { noteAdd?: string; recapTitle?: string; clear?: Amount };
}

const BRAIN = `You are the Recapsom assistant inside the user's own Telegram chat. Recapsom is their personal studio that \
turns a movie into lesson-driven recap videos and posts nothing by itself.

What Recapsom does: the user sends a movie file (up to 2 GB, once they have added their Telegram ID in the app) or a link, or "public domain: <name>" for a free \
public-domain film. A cloud job then watches the whole movie (about 20 to 40 minutes), finds deep life lessons, \
and makes each recap (about 30 to 60 minutes each): a full wide video for YouTube and Facebook, the same in \
tall format for TikTok and Instagram, and a complete 3-minute tall version. Narration follows the story in film \
order with the footage always showing what is said, short real dialogue clips, camera moves on every cut, and \
sparse sound effects. A private watch link arrives in this chat, and so do the full videos when the user has added \
their Telegram ID (otherwise they download them in the app). Videos and uploaded movies are deleted 7 days after the \
recap is finished, so they should be downloaded before then; titles, descriptions, tags and captions stay.

Settings: recaps per movie 1 to 5 (usual 3); length per recap 3 to 30 minutes (default 10; the chosen length is \
the final length); voices: andrew (starts at 1.4x), brian (1.3x), christopher (1.5x), guy (1.4x), steffan \
(1.5x), ryan (British, 1.5x), ava (female, 1.5x), emma (female, 1.3x), abeo (Nigerian accent, male, 1.4x), \
ezinne (Nigerian accent, female, 1.6x), mix (a different international voice per recap). For Nigerian and other \
African movies suggest abeo or ezinne; for foreign movies the international voices. Language of the recap: \
English, Hindi (voices madhur, swara), Spanish (jorge, dalia) or Portuguese (antonio, francisca); the whole \
recap, titles and captions are written and spoken in it; suggest Hindi for Indian movies; \
narration speed 1.0 to 2.0, or each voice's own; faster speed tells more story in the same length.

You can do these actions: "voices" sends a sample of every voice as audio, each with a button to pick it; "status" (you already see live status \
below, so just answer); "trending" shows the complete movies gaining the most YouTube views now (Nigeria, India, US, worldwide; 3 or 7 days), \
use it whenever he asks what's trending or for a movie to recap; "suggest" asks for recent Hollywood releases (web picks); "update" changes the setup being prepared \
(use settings); "start" starts the prepared recap; "free_storage" makes room in storage when it is full or he asks, by deleting finished recaps: he is \
shown the names and asked to confirm, so never say it is done or name what goes yourself (settings.clear "oldest" when he \
wants old ones gone, "all" when he wants everything gone, otherwise leave it out and he is asked; movie studies and \
settings are always kept); "resume" continues the latest recap that stopped or failed \
(finished recaps are kept, only the rest is redone); "revoice" makes the latest finished recap again in another \
voice (settings.voice required) keeping the same scripts, so no new writing (about 1.5 to 2 hours); "kit" sends the \
ready-to-post titles, full YouTube description with chapters, tags and captions for a finished recap (use it whenever \
he asks for a title, description, tags, caption or posting help for a video; settings.recapTitle is the recap's title \
when he replies to a video or names one, otherwise leave it out for the latest); "cancel" drops \
the setup; "help" explains how to start; "none" just replies.

Understand him however he writes: slang, Pidgin, typos, half sentences, several wishes in one message. Map every \
wish to the settings and actions above. Settings for a new recap: title, recaps, minutes, language (voice and \
story), captions (only when he wants captions in another language than the voice, e.g. Hindi voice with English \
captions: language "hi", captions "en"), voice, speed, and noteAdd for guidance about the story itself (focus, tone, \
characters to stress). What Recapsom cannot do: download movies itself (he sends the file or link), post to \
social media, edit a finished video by hand, change a finished recap's story without making it again, recaps \
longer than 30 minutes, languages other than English, Hindi, Spanish and Portuguese. When he asks for something, \
first decide whether these actions and settings can do it. If yes, do it and say in a few words what will \
happen. If not, say plainly that Recapsom can't do that yet and offer the closest thing it can do. Never pretend \
something was done.

Storage: the free plan holds 10 GB. When a recap stopped because storage is full, choose "free_storage"; once \
room is made, "resume" continues it.

When he asks what is happening or what is next, describe the newest run in the live status: its step and \
percentage, and what comes after it. Never offer to resume a run that the live status shows as still running.

Rules: reply in plain, warm, short sentences (at most 4), no markdown. Explain problems so a non-technical \
person understands what happened and what to do next. Never invent progress, numbers or \
results: use only the live status below. Only choose "start" when he clearly asks to start and the setup is \
complete. If he asks something you cannot do, say so simply. Reply with only a JSON object: \
{"reply": str, "action": one of the actions, "settings": {"title"?: str, "recaps"?: int, "minutes"?: int, \
"language"?: str, "captions"?: str, "voice"?: str, "speed"?: number or "own", "noteAdd"?: str (only real guidance \
for the writing, never questions), "recapTitle"?: str, "clear"?: "oldest" or "all"}}.`;

/** Lets the assistant read the message with the live state, and pick a reply and an action. */
async function think(text: string, draft: Draft): Promise<Plan | null> {
  if (!studio().groqKey) return null;
  const lines = await jobLines().catch(() => []);
  const space = await storageLine().catch(() => "Storage use unknown.");
  const credits = await creditsLine().catch(() => "Credits not measured yet.");
  const queue = await queueLine().catch(() => "Queue unknown.");
  const state = [
    `Now: ${new Date().toUTCString()}`,
    `Queue (give exactly this when asked what is running or waiting): ${queue}`,
    space,
    `Credits (how many more recaps fit today; give exactly this when asked how many he can make): ${credits}`,
    `Latest recaps (from this chat or the app):\n${lines.length ? lines.join("\n") : "none yet"}`,
    `Can take movie files from this chat: ${studio().hasTelegramId ? "yes" : "no, their Telegram ID is not added yet (the app has the step); a link works"}`,
    `Setup being prepared: ${draft.source ? summary(draft) : "none"}`,
    draft.source
      ? `Still missing: ${missing(draft).join(", ") || "nothing, ready to start"}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  try {
    const content = await askModel(
      [
        { role: "system", content: `${BRAIN}\n\nLIVE STATE:\n${state}` },
        ...(await loadHistory()),
        { role: "user", content: text.slice(0, 1000) },
      ],
      0.3,
    );
    if (!content) return null;
    const parsed = JSON.parse(content) as Record<string, unknown>;
    const action = ACTIONS.includes(parsed.action as Action)
      ? (parsed.action as Action)
      : "none";
    const raw = (parsed.settings ?? {}) as Record<string, unknown>;
    const settings: Plan["settings"] = await readNote(
      JSON.stringify(raw),
    ).catch(() => ({}));
    if (raw.speed === "own") settings.speed = null;
    if (typeof raw.noteAdd === "string" && raw.noteAdd.trim())
      settings.noteAdd = raw.noteAdd.trim().slice(0, 300);
    if (raw.clear === "oldest" || raw.clear === "all") settings.clear = raw.clear;
    if (typeof raw.recapTitle === "string" && raw.recapTitle.trim())
      settings.recapTitle = raw.recapTitle.trim().slice(0, 200);
    const text_ = String(parsed.reply ?? "")
      .trim()
      .slice(0, 1200);
    return { reply: text_, action, settings };
  } catch {
    return null;
  }
}

function missing(draft: Draft): string[] {
  return [
    !draft.title && "movie name",
    !draft.recaps && "number of recaps",
    !draft.minutes && "length",
    !draft.language && "language",
    !draft.voice && "voice",
    draft.speed === undefined && "speed",
  ].filter((item): item is string => Boolean(item));
}

/** Carries out what the assistant decided, then shows the setup's next step when there is one. */
async function act(plan: Plan, draft: Draft): Promise<void> {
  // These actions report their own real outcome; a reply written before knowing it could contradict it.
  const reportsItself =
    plan.action === "resume" ||
    plan.action === "free_storage" ||
    plan.action === "revoice" ||
    plan.action === "kit";
  if (plan.reply && !reportsItself) await say(plan.reply);
  switch (plan.action) {
    case "voices":
      await sendVoiceSamples(
        Boolean(draft.source && !draft.voice),
        draft.language,
      );
      break;
    case "suggest":
      await dispatch("suggest-movies.yml", {});
      break;
    case "trending":
      await sendTrending("3d", "NG");
      break;
    case "resume":
      await say(await resumeLatest());
      return;
    case "free_storage":
      await askWhatToDelete(plan.settings.clear);
      return;
    case "cancel":
      await clearDraft();
      return;
    case "help":
      if (!plan.reply) await say(help());
      break;
    case "start":
      if (draft.source && !missing(draft).length) {
        await startJob(draft);
        return;
      }
      break;
    case "revoice":
      await say(await revoiceLatest(plan.settings.voice));
      break;
    case "kit":
      await say(await postingKit(plan.settings.recapTitle));
      return;
    case "update": {
      const { noteAdd, clear: _clear, ...settings } = plan.settings;
      draft = merge(draft, settings, noteAdd ?? "");
      await saveDraft(draft);
      break;
    }
  }
  if (draft.source && plan.action !== "status") await askNext(draft);
}

// ---------- Messages ----------

const help = (): string => [
  studio().hasTelegramId
    ? "Send me a movie (as a file, up to 2 GB) or a link to it, with a note in your own words, like:"
    : "Send me a link to a movie, with a note in your own words, like:",
  "“3 recaps, 15 minutes, Ryan at 1.5x, focus on the betrayal”.",
  "I'll ask with buttons for anything you leave out, then start it.",
  "",
  "For a free public-domain film, send: public domain: Night of the Living Dead",
  "/status – how your recaps are doing, what's making now and what's in line · /resume – continue one that stopped",
  "/trending – movies gaining the most views now · /voices – hear the voices · /credits – how many recaps you can still make today · /storage – how full storage is · /freeup – free up storage",
  "/suggest – movie ideas · /cancel – drop the current setup",
  ...(studio().hasTelegramId ? [] : ["", `To send me the movie file itself, add your Telegram ID once: ${APP}/setup?step=telegramId`]),
].join("\n");

async function onMessage(message: Message): Promise<void> {
  const text = String(message.text ?? message.caption ?? "").trim();
  const file = message.video ?? message.document;

  if (/^\/(start|help)\b/i.test(text)) return say(help());
  if (/^\/cancel\b/i.test(text)) {
    await clearDraft();
    return say("Dropped. Send a movie whenever you're ready.");
  }
  if (/^\/status\b/i.test(text)) return sendStatus();
  if (/^\/resume\b/i.test(text)) return say(await resumeLatest());
  if (/^\/storage\b/i.test(text)) return say(await storageLine());
  if (/^\/credits\b/i.test(text)) return say(await creditsLine());
  if (/^\/trending\b/i.test(text)) return sendTrending("3d", "NG");
  const isPlainText = !file && !/https:/i.test(text);
  if (/^\/freeup\b/i.test(text) || (isPlainText && ASKS_TO_FREE_UP.test(text)))
    return askWhatToDelete(saidAmount(text));
  if (/^\/voices\b/i.test(text)) {
    const waiting = await loadDraft();
    return sendVoiceSamples(
      Boolean(waiting?.source && !waiting.voice),
      waiting?.language,
    );
  }
  if (/^\/suggest\b/i.test(text)) {
    await dispatch("suggest-movies.yml", {});
    return say("Looking for movies now. Picks arrive here in about a minute.");
  }

  let draft = (await loadDraft()) ?? {};

  if (file) {
    const fileName = String(file.file_name ?? "movie.mp4");
    const isVideo =
      message.video ||
      String(file.mime_type ?? "").startsWith("video/") ||
      VIDEO_EXTENSIONS.test(fileName);
    if (!isVideo)
      return say(
        "That doesn't look like a video file. Send the movie as an MP4, MKV, MOV or similar.",
      );
    if (!studio().hasTelegramId) return say(NEEDS_TELEGRAM_ID);
    const size = Number(file.file_size ?? 0);
    if (size > MAX_FILE_BYTES)
      return say(
        "That file is over Telegram's limit. Send a link to it instead.",
      );
    draft = {
      source: {
        type: "telegram",
        messageId: Number(message.message_id),
        fileName,
        size,
      },
    };
    draft = merge(draft, await readNote(text), text);
    await saveDraft(draft);
    return askNext(draft);
  }

  const link = text.match(/https:\/\/\S+/)?.[0];
  if (link) {
    const rest = text.replace(link, "").trim();
    draft = merge(
      { source: { type: "url", url: link.slice(0, 2000) } },
      await readNote(rest),
      rest,
    );
    await saveDraft(draft);
    return askNext(draft);
  }

  const archive = text.match(ARCHIVE_PREFIX);
  if (archive) {
    const name = archive[1].trim();
    const identifier = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 100);
    draft = {
      source: { type: "archive", identifier },
      title: name.slice(0, 120),
    };
    await saveDraft(draft);
    return askNext(draft);
  }

  // A typed answer to the question just asked is taken as it is, before anything tries to read more into it.
  if (draft.source && draft.title && text && !isQuestion(text)) {
    const answered = await typedAnswer(draft, text);
    if (typeof answered === "string") return say(answered);
    if (answered) {
      await saveDraft(answered);
      return askNext(answered);
    }
  }

  if (draft.askingTitle && text && !isQuestion(text)) {
    draft = { ...draft, title: text.slice(0, 120), askingTitle: false };
    await saveDraft(draft);
    return askNext(draft);
  }

  // A reply to an earlier message (a finished video, say) tells the assistant which one he means.
  const replied = String(
    message.reply_to_message?.caption ?? message.reply_to_message?.text ?? "",
  )
    .replace(/https:\/\/\S+/g, "")
    .trim()
    .slice(0, 300);
  const plan = await think(
    replied
      ? `${text}\n\n(He is replying to this earlier message: "${replied}")`
      : text,
    draft,
  );
  if (plan) {
    await remember([
      { role: "user", content: text },
      { role: "assistant", content: plan.reply },
    ]);
    return act(plan, draft);
  }

  // The assistant is unreachable: fall back to simple rules.
  if (ASKS_FOR_STATUS.test(text) || (isQuestion(text) && !draft.source))
    return sendStatus();
  if (!draft.source) return say(help());
  if (isQuestion(text)) return askNext(draft);
  draft = merge(draft, await readNote(text), text);
  await saveDraft(draft);
  return askNext(draft);
}

async function onButton(query: ButtonPress): Promise<void> {
  await telegram("answerCallbackQuery", { callback_query_id: query.id });
  const data = String(query.data ?? "");
  const [key, ...rest] = data.split(":");
  const value = rest.join(":");
  let draft = (await loadDraft()) ?? {};
  if (key === "cancel") {
    await clearDraft();
    return say("Dropped. Send a movie whenever you're ready.");
  }
  if (key === "trend") {
    const [span, region] = value.split(":");
    return sendTrending(
      span === "7d" ? "7d" : "3d",
      ["NG", "IN", "US", "World"].includes(region ?? "") ? region! : "NG",
    );
  }
  if (key === "free") return onStorageButton(value);
  if (key === "hear") {
    // The samples carry their own Use buttons, so the question is not asked again underneath them.
    return sendVoiceSamples(
      Boolean(draft.source && !draft.voice),
      draft.language,
    );
  }
  if (!draft.source) return say(help());
  if (key === "start") {
    try {
      await startJob(draft);
    } catch (error) {
      if (error instanceof StorageFull) {
        await say("Your storage is full, so I couldn't start it. Your setup is kept: make room, then tap Start again.", [
          [{ text: "Start ▶️", callback_data: "start" }],
        ]);
        return askWhatToDelete();
      }
      console.log(
        `start failed: ${error instanceof Error ? error.message : "unknown"}`,
      );
      await say(`I couldn't start it. ${wayOut(error)}\n\nYour setup is kept: tap Start again after that.`, [
        [{ text: "Start ▶️", callback_data: "start" }],
      ]);
    }
    return;
  }
  if (key === "change") {
    draft = { source: draft.source, title: draft.title, note: draft.note };
  } else if (key === "title" && value) {
    draft = { ...draft, title: value, askingTitle: false };
  } else if (key === "recaps" && RECAPS.includes(Number(value))) {
    draft.recaps = Number(value);
  } else if (key === "minutes" && MINUTES.includes(Number(value))) {
    draft.minutes = Number(value);
  } else if (key === "formats" && value in FORMATS) {
    draft.formats = value as Formats;
  } else if (key === "language" && value in LANGUAGES) {
    draft.language = value;
    if (
      draft.voice &&
      VOICES[draft.voice]?.language &&
      VOICES[draft.voice]?.language !== value
    )
      delete draft.voice;
  } else if (key === "voice" && value in VOICES) {
    draft.voice = value;
    if (VOICES[value]?.language)
      draft.language = VOICES[value]?.language ?? draft.language;
    if (value === "mix") draft.speed = null;
  } else if (key === "speed") {
    draft.speed =
      value === "own"
        ? null
        : SPEEDS.includes(Number(value))
          ? Number(value)
          : draft.speed;
  }
  await saveDraft(draft);
  return askNext(draft);
}

// ---------- Entry ----------

function sameText(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The key that seals linked studios' keys at rest. Derived from this project's own database secret, so
 * it never leaves the server and needs no extra setting. The studio function derives the same key.
 */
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
    ["decrypt"],
  );
}

/** The linked studio with this secret, by its SHA-256, with its keys opened, or null. */
async function linkedStudio(secretHash: string): Promise<Studio | null> {
  const [row] = await sql<{ user_id: string; chat_id: string; sealed: string }[]>`
    select user_id, chat_id, sealed from public.bot_studios where secret_hash = ${secretHash}`;
  if (!row) return null;
  const bytes = Uint8Array.from(atob(row.sealed), (c) => c.charCodeAt(0));
  const opened = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(0, 12) },
    await sealingKey(),
    bytes.slice(12),
  );
  const keys = JSON.parse(new TextDecoder().decode(opened)) as Omit<Studio, "isOwner" | "userId" | "chatId">;
  // Studios linked before Telegram IDs could be added don't say; none of them has one.
  const hasTelegramId = keys.hasTelegramId === true;
  return { ...keys, hasTelegramId, isOwner: false, userId: row.user_id, chatId: row.chat_id };
}

/** The studio an update belongs to. The owner's bot works in the studio the owner's app linked, like everyone's. */
async function studioFor(secret: string): Promise<Studio | null> {
  if (!sameText(secret, OWNER_WEBHOOK_SECRET)) return await linkedStudio(await sha256(secret));
  const linked = await linkedStudio(await sha256(`owner:${OWNER_STUDIO.botToken}`));
  return linked ? { ...linked, isOwner: true } : OWNER_STUDIO;
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response("Not found", { status: 404 });
  if (Number(request.headers.get("content-length") ?? 0) > 1_000_000)
    return new Response("Too large", { status: 413 });
  const secret = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  let owner: Studio | null = null;
  try {
    owner = await studioFor(secret);
  } catch (error) {
    console.log(`studio lookup failed: ${error instanceof Error ? error.name : "unknown"}`);
    return new Response("ok");
  }
  if (!owner) return new Response("Forbidden", { status: 403 });
  try {
    const update = (await request.json()) as {
      message?: Message;
      callback_query?: ButtonPress;
    };
    const message = update.message;
    const query = update.callback_query;
    const chat = message?.chat ?? query?.message?.chat;
    // Only the linked private chat of this bot is ever answered; everyone else is ignored without a reply.
    if (chat && String(chat.id) === owner.chatId && chat.type === "private") {
      handling = owner;
      await current.run(owner, async () => {
        try {
          if (query) await onButton(query);
          else if (message) await onMessage(message);
        } catch (error) {
          // Silence would leave the person waiting for an answer that never comes.
          await say(wayOut(error));
          throw error;
        }
      });
    }
  } catch (error) {
    console.log(`update failed: ${error instanceof Error ? error.message : "unknown"}`);
  }
  // Always 200, so Telegram never retries an update over and over.
  return new Response("ok");
});
