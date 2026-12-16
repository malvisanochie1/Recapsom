/**
 * Recapsom's Telegram bot: start recaps from the owner's chat.
 *
 * Runs as a Supabase Edge Function behind Telegram's webhook. Only the owner's private chat is
 * answered; every request must carry the webhook secret. Send a movie (or a link) with a note in
 * your own words; the bot fills in what the note says, asks with buttons for the rest, then writes
 * the job to storage and starts the Recap workflow. Videos and progress come back to the same chat.
 */
// deno-lint-ignore no-import-prefix -- deployed as a single file, so the version is pinned here
import postgres from "npm:postgres@3.4.5";

const env = (name: string): string => (Deno.env.get(name) ?? "").trim();

const BOT_TOKEN = env("BOT_TOKEN");
const OWNER_CHAT_ID = env("OWNER_CHAT_ID");
const WEBHOOK_SECRET = env("WEBHOOK_SECRET");
const GITHUB_TOKEN = env("GITHUB_TOKEN");
const GITHUB_REPO = env("GITHUB_REPO");
const GROQ_KEY = env("GROQ_KEY");

const sql = postgres(env("SUPABASE_DB_URL"), { prepare: false, max: 1, idle_timeout: 5 });

const VOICES: Record<string, { label: string; speed: number | null }> = {
  andrew: { label: "Andrew", speed: 1.4 },
  brian: { label: "Brian", speed: 1.3 },
  christopher: { label: "Christopher", speed: 1.5 },
  guy: { label: "Guy", speed: 1.4 },
  steffan: { label: "Steffan", speed: 1.5 },
  ryan: { label: "Ryan (UK)", speed: 1.5 },
  ava: { label: "Ava", speed: 1.5 },
  emma: { label: "Emma", speed: 1.3 },
  mix: { label: "Mix (a different voice per recap)", speed: null },
};
const RECAPS = [2, 3, 4];
const MINUTES = [10, 12, 15, 20, 25, 30];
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
  /** null: each voice uses its own starting speed. Missing: not chosen yet. */
  speed?: number | null;
  note?: string;
  askingTitle?: boolean;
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
}

interface ButtonPress {
  id: string;
  data?: string;
  message?: { chat: Chat };
}

async function telegram(method: string, body: Record<string, unknown>): Promise<void> {
  const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) console.log(`telegram ${method} refused (${response.status})`);
}

function say(text: string, buttons?: Button[][]): Promise<void> {
  return telegram("sendMessage", {
    chat_id: OWNER_CHAT_ID,
    text,
    disable_web_page_preview: true,
    ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
  });
}

function rows(buttons: Button[], perRow: number): Button[][] {
  const out: Button[][] = [];
  for (let i = 0; i < buttons.length; i += perRow) out.push(buttons.slice(i, i + perRow));
  return out;
}

// ---------- Drafts ----------

async function loadDraft(): Promise<Draft | null> {
  const found = await sql`select draft from public.bot_drafts where chat_id = ${OWNER_CHAT_ID}`;
  return (found[0]?.draft as Draft | undefined) ?? null;
}

async function saveDraft(draft: Draft): Promise<void> {
  await sql`
    insert into public.bot_drafts (chat_id, draft, updated_at) values (${OWNER_CHAT_ID}, ${
    sql.json(draft as postgres.JSONValue)
  }, now())
    on conflict (chat_id) do update set draft = excluded.draft, updated_at = now()`;
}

async function clearDraft(): Promise<void> {
  await sql`delete from public.bot_drafts where chat_id = ${OWNER_CHAT_ID}`;
}

// ---------- Understanding the owner's note ----------

/** Reads settings out of a note like "2 recaps, 15 minutes, use Ryan at 1.5x". Anything unclear is left out. */
async function readNote(text: string): Promise<Partial<Draft>> {
  if (!GROQ_KEY || text.trim().length < 3) return {};
  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${GROQ_KEY}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "Extract recap settings from the user's note. Reply with a JSON object using only the keys the note " +
              'actually states: "title" (the movie name), "recaps" (number of recaps), "minutes" (length of each ' +
              'recap), "voice" (one of andrew, brian, christopher, guy, steffan, ryan, ava, emma, mix), "speed" ' +
              "(narration speed like 1.5). Leave out anything not stated.",
          },
          { role: "user", content: text.slice(0, 600) },
        ],
      }),
    });
    if (!response.ok) return {};
    const reply = await response.json();
    const parsed = JSON.parse(reply.choices?.[0]?.message?.content ?? "{}") as Record<string, unknown>;
    const out: Partial<Draft> = {};
    if (typeof parsed.title === "string" && parsed.title.trim()) out.title = parsed.title.trim().slice(0, 120);
    const recaps = Number(parsed.recaps);
    if (Number.isInteger(recaps) && recaps >= 1 && recaps <= 5) out.recaps = recaps;
    const minutes = Number(parsed.minutes);
    if (Number.isFinite(minutes) && minutes >= 3 && minutes <= 30) out.minutes = Math.round(minutes);
    const voice = String(parsed.voice ?? "").toLowerCase();
    if (voice in VOICES) out.voice = voice;
    const speed = Number(parsed.speed);
    if (Number.isFinite(speed) && speed >= 1 && speed <= 2) out.speed = Math.round(speed * 10) / 10;
    return out;
  } catch {
    return {};
  }
}

function merge(draft: Draft, found: Partial<Draft>, note: string): Draft {
  const next: Draft = { ...draft, ...found };
  const words = note.trim();
  if (words) next.note = [draft.note, words].filter(Boolean).join(" ").slice(0, 500);
  if (next.voice === "mix") next.speed = null;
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

async function askNext(draft: Draft): Promise<void> {
  if (!draft.source) {
    await say("Send me the movie (as a file, up to 2 GB) or a link to it. Add a note if you like.");
    return;
  }
  if (!draft.title) {
    draft.askingTitle = true;
    await saveDraft(draft);
    const guess = draft.source.type === "telegram" ? cleanName(draft.source.fileName) : "";
    await say(
      "What's the movie called? Type the name.",
      guess ? [[{ text: `Use “${guess}”`, callback_data: `title:${guess.slice(0, 50)}` }]] : undefined,
    );
    return;
  }
  if (!draft.recaps) {
    await say("How many recaps?", [RECAPS.map((n) => ({ text: String(n), callback_data: `recaps:${n}` }))]);
    return;
  }
  if (!draft.minutes) {
    await say(
      "How long should each recap be?",
      rows(MINUTES.map((n) => ({ text: `${n} min`, callback_data: `minutes:${n}` })), 3),
    );
    return;
  }
  if (!draft.voice) {
    await say("Which voice?", [
      ...rows(Object.entries(VOICES).map(([id, v]) => ({ text: v.label, callback_data: `voice:${id}` })), 3),
      [{ text: "🔊 Hear the voices first", callback_data: "hear" }],
    ]);
    return;
  }
  if (draft.speed === undefined) {
    const own = VOICES[draft.voice]?.speed;
    await say("Narration speed? The chosen length stays the final length; faster tells more story.", [
      [{ text: `Voice's own (${own}x)`, callback_data: "speed:own" }],
      ...rows(SPEEDS.map((n) => ({ text: `${n}x`, callback_data: `speed:${n}` })), 4),
    ]);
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

function summary(draft: Draft): string {
  const source = draft.source?.type === "telegram"
    ? `the file you sent (${(draft.source.size / 1024 ** 3).toFixed(2)} GB)`
    : draft.source?.type === "url"
    ? "the link you sent"
    : "a free public-domain copy";
  const speed = draft.speed === null ? "each voice's own speed" : `${draft.speed}x`;
  return [
    "Ready to start:",
    `🎬 ${draft.title}`,
    `📼 From ${source}`,
    `🔢 ${draft.recaps} recaps, ${draft.minutes} min each (plus tall and 3-minute versions)`,
    `🎙 ${VOICES[draft.voice ?? "andrew"]?.label}, ${speed}`,
    draft.note ? `📝 Note: ${draft.note}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------- Starting the job ----------

function randomId(length: number): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

async function sha1(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

interface StorageAuth {
  accountId: string;
  authorizationToken: string;
  apiInfo: { storageApi: { apiUrl: string; downloadUrl: string } };
}

async function storageAuth(): Promise<StorageAuth> {
  const basic = btoa(`${env("B2_KEY_ID")}:${env("B2_APP_KEY")}`);
  const response = await fetch("https://api.backblazeb2.com/b2api/v3/b2_authorize_account", {
    headers: { Authorization: `Basic ${basic}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`storage sign-in refused (${response.status})`);
  return await response.json();
}

/** Reads a small JSON file from the private bucket, or null when it isn't there. */
async function readJson<T>(auth: StorageAuth, name: string): Promise<T | null> {
  const path = name.split("/").map(encodeURIComponent).join("/");
  const url = `${auth.apiInfo.storageApi.downloadUrl}/file/${encodeURIComponent(env("B2_BUCKET_NAME"))}/${path}`;
  const response = await fetch(url, {
    headers: { Authorization: auth.authorizationToken },
    signal: AbortSignal.timeout(15_000),
  });
  return response.ok ? ((await response.json()) as T) : null;
}

/** Writes small JSON files to the private bucket with the native B2 API. */
async function storeJson(files: Record<string, unknown>): Promise<void> {
  const auth = await storageAuth();
  const api = auth.apiInfo.storageApi.apiUrl;
  const headers = { Authorization: auth.authorizationToken, "Content-Type": "application/json" };
  const buckets = await (
    await fetch(`${api}/b2api/v3/b2_list_buckets`, {
      method: "POST",
      headers,
      body: JSON.stringify({ accountId: auth.accountId, bucketName: env("B2_BUCKET_NAME") }),
    })
  ).json();
  const bucketId = buckets.buckets?.[0]?.bucketId;
  if (!bucketId) throw new Error("storage bucket not reachable");
  for (const [name, value] of Object.entries(files)) {
    const upload = await (
      await fetch(`${api}/b2api/v3/b2_get_upload_url`, { method: "POST", headers, body: JSON.stringify({ bucketId }) })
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
    if (!response.ok) throw new Error(`storage refused ${name} (${response.status})`);
  }
}

async function dispatch(workflow: string, inputs: Record<string, string>): Promise<void> {
  const response = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "recapsom-bot",
    },
    body: JSON.stringify({ ref: "main", inputs }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`GitHub refused to start ${workflow} (${response.status})`);
}

async function startJob(draft: Draft): Promise<void> {
  if (!draft.source || !draft.title || !draft.recaps || !draft.minutes || !draft.voice || draft.speed === undefined) {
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
    speed: draft.speed,
    note: draft.note ?? "",
    created: Date.now(),
    from: "telegram",
  };
  await storeJson({
    [`jobs/${id}/job.json`]: job,
    [`jobs/${id}/status.json`]: { stage: "queued", updated: Math.floor(Date.now() / 1000) },
  });
  await dispatch("recap.yml", { job: id, recaps: String(draft.recaps), minutes: String(draft.minutes) });
  // So the job also shows in the app, under the account linked to this chat.
  await sql`
    insert into public.jobs (user_id, id, title, recaps)
    select user_id, ${id}, ${draft.title}, ${draft.recaps} from public.studios where telegram_chat_id = ${OWNER_CHAT_ID}
    on conflict do nothing`;
  await sql`insert into public.bot_jobs (chat_id, job_id, title) values (${OWNER_CHAT_ID}, ${id}, ${draft.title})`;
  await clearDraft();
  await say(
    `Started ✅ ${draft.title}\nProgress and the finished videos will arrive here. Ask “is it done?” any time.`,
  );
}

// ---------- Answers ----------

interface JobStatus {
  stage: string;
  updated: number;
  recap?: number;
  of?: number;
  step?: string;
  reason?: string;
  results?: { number: number; title: string; link: string }[];
}

function ago(seconds: number): string {
  const minutes = Math.max(0, Math.round((Date.now() / 1000 - seconds) / 60));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min ago`;
}

function describe(title: string, status: JobStatus | null, started: Date): string {
  const since = ago(started.getTime() / 1000);
  if (!status) return `🎬 ${title}: waiting to start (sent ${since}).`;
  const ready = status.results?.length ?? 0;
  switch (status.stage) {
    case "queued":
    case "starting":
      return `🎬 ${title}: getting the movie ready (started ${since}).`;
    case "studying":
      return `🎬 ${title}: watching the movie (started ${since}). This takes the longest at the start.`;
    case "making":
      return (
        `🎬 ${title}: making recap ${status.recap ?? 1} of ${status.of ?? "?"}` +
        (status.step ? `, ${status.step}` : "") +
        `. ${ready} ready so far (started ${since}).`
      );
    case "done":
      return `✅ ${title}: done, ${ready} recaps. The videos are above in this chat.`;
    case "failed":
      return `⚠️ ${title}: stopped${status.reason ? ` (${status.reason})` : ""}.`;
    default:
      return `🎬 ${title}: ${status.stage}, last update ${ago(status.updated)}.`;
  }
}

async function sendStatus(): Promise<void> {
  const jobs = await sql`
    select job_id, title, created_at from public.bot_jobs
    where chat_id = ${OWNER_CHAT_ID} order by created_at desc limit 3`;
  if (!jobs.length) return say("No recaps started from here yet. Send me a movie to start one.");
  const auth = await storageAuth();
  const lines = await Promise.all(
    jobs.map(async (job) =>
      describe(String(job.title), await readJson<JobStatus>(auth, `jobs/${job.job_id}/status.json`), job.created_at)
    ),
  );
  await say(lines.join("\n\n"));
}

const SAMPLE_BASE = () => `https://raw.githubusercontent.com/${GITHUB_REPO}/main/frontend/assets/voices`;

/** Plays each voice reading the same line, at natural speed. */
async function sendVoiceSamples(): Promise<void> {
  await say("Here's each voice reading the same line, at natural speed (recaps play faster):");
  for (const [id, voice] of Object.entries(VOICES)) {
    if (id === "mix") continue;
    await telegram("sendAudio", {
      chat_id: OWNER_CHAT_ID,
      audio: `${SAMPLE_BASE()}/${id}.mp3`,
      title: voice.label,
      performer: `Starts at ${voice.speed}x`,
    });
  }
}

const ASKS_FOR_VOICES = /\b(hear|listen|sample|samples|sound like)\b.*\bvoices?\b|\bvoices?\b.*\b(hear|listen|sample)/i;
const ASKS_FOR_STATUS = /\b(done|ready|finished|status|progress|how far|how long|still)\b/i;

function isQuestion(text: string): boolean {
  return /\?\s*$/.test(text) || /^(can|could|is|are|what|how|when|where|why|do|does|will)\b/i.test(text);
}

// ---------- Messages ----------

const HELP = [
  "Send me a movie (as a file, up to 2 GB) or a link to it, with a note in your own words, like:",
  "“3 recaps, 15 minutes, Ryan at 1.5x, focus on the betrayal”.",
  "I'll ask with buttons for anything you leave out, then start it.",
  "",
  "For a free public-domain film, send: public domain: Night of the Living Dead",
  "/status – how your recaps are doing · /voices – hear the voices",
  "/suggest – movie ideas · /cancel – drop the current setup",
].join("\n");

async function onMessage(message: Message): Promise<void> {
  const text = String(message.text ?? message.caption ?? "").trim();
  const file = message.video ?? message.document;

  if (/^\/(start|help)\b/i.test(text)) return say(HELP);
  if (/^\/cancel\b/i.test(text)) {
    await clearDraft();
    return say("Dropped. Send a movie whenever you're ready.");
  }
  if (/^\/status\b/i.test(text)) return sendStatus();
  if (/^\/voices\b/i.test(text) || ASKS_FOR_VOICES.test(text)) return sendVoiceSamples();
  if (/^\/?suggest\b/i.test(text) || /\bsuggest(ion|ions)?\b/i.test(text)) {
    await dispatch("suggest-movies.yml", {});
    return say("Looking for movies now. Picks arrive here in about a minute.");
  }

  let draft = (await loadDraft()) ?? {};

  if (file) {
    const fileName = String(file.file_name ?? "movie.mp4");
    const isVideo = message.video || String(file.mime_type ?? "").startsWith("video/") ||
      VIDEO_EXTENSIONS.test(fileName);
    if (!isVideo) return say("That doesn't look like a video file. Send the movie as an MP4, MKV, MOV or similar.");
    const size = Number(file.file_size ?? 0);
    if (size > MAX_FILE_BYTES) return say("That file is over Telegram's limit. Send a link to it instead.");
    draft = { source: { type: "telegram", messageId: Number(message.message_id), fileName, size } };
    draft = merge(draft, await readNote(text), text);
    await saveDraft(draft);
    return askNext(draft);
  }

  const link = text.match(/https:\/\/\S+/)?.[0];
  if (link) {
    const rest = text.replace(link, "").trim();
    draft = merge({ source: { type: "url", url: link.slice(0, 2000) } }, await readNote(rest), rest);
    await saveDraft(draft);
    return askNext(draft);
  }

  const archive = text.match(ARCHIVE_PREFIX);
  if (archive) {
    const name = archive[1].trim();
    const identifier = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 100);
    draft = { source: { type: "archive", identifier }, title: name.slice(0, 120) };
    await saveDraft(draft);
    return askNext(draft);
  }

  if (isQuestion(text)) {
    if (ASKS_FOR_STATUS.test(text) || !draft.source) return sendStatus();
    await say("I keep questions out of your note. Here's where we are:");
    return askNext(draft);
  }
  if (!draft.source) return say(HELP);
  if (draft.askingTitle && text) {
    draft = { ...draft, title: text.slice(0, 120), askingTitle: false };
    await saveDraft(draft);
    return askNext(draft);
  }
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
  if (key === "hear") {
    await sendVoiceSamples();
    return askNext(draft);
  }
  if (!draft.source) return say(HELP);
  if (key === "start") {
    try {
      await startJob(draft);
    } catch (error) {
      console.log(`start failed: ${error instanceof Error ? error.message : "unknown"}`);
      await say("I couldn't start it. Check that the studio keys are still valid, then tap Start again.", [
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
  } else if (key === "voice" && value in VOICES) {
    draft.voice = value;
    if (value === "mix") draft.speed = null;
  } else if (key === "speed") {
    draft.speed = value === "own" ? null : SPEEDS.includes(Number(value)) ? Number(value) : draft.speed;
  }
  await saveDraft(draft);
  return askNext(draft);
}

// ---------- Entry ----------

function sameSecret(given: string): boolean {
  if (!WEBHOOK_SECRET || given.length !== WEBHOOK_SECRET.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ WEBHOOK_SECRET.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response("Not found", { status: 404 });
  if (!sameSecret(request.headers.get("x-telegram-bot-api-secret-token") ?? "")) {
    return new Response("Forbidden", { status: 403 });
  }
  if (Number(request.headers.get("content-length") ?? 0) > 1_000_000) return new Response("Too large", { status: 413 });
  try {
    const update = (await request.json()) as { message?: Message; callback_query?: ButtonPress };
    const message = update.message;
    const query = update.callback_query;
    const chat = message?.chat ?? query?.message?.chat;
    // Only the owner's private chat is ever answered; everyone else is ignored without a reply.
    if (chat && String(chat.id) === OWNER_CHAT_ID && chat.type === "private") {
      if (query) await onButton(query);
      else if (message) await onMessage(message);
    }
  } catch (error) {
    console.log(`update failed: ${error instanceof Error ? error.message : "unknown"}`);
  }
  // Always 200, so Telegram never retries an update over and over.
  return new Response("ok");
});
