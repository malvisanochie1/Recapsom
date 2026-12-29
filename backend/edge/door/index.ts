/**
 * The one door every studio uses while it works, with its own token.
 *
 * - progress: saves how far a recap is, so the app and the bot can show it. A studio only ever writes its own
 *   person's recaps; a recap that belongs to someone else stays closed, whatever number is sent.
 * - makers: who produced a movie and where the full film can be watched, so everyone's recaps credit it the same
 *   way. Only facts from a movie database and the shared trending lists are given; unsure means empty.
 *
 * The token is random and lives in the studio's GitHub secrets; only its SHA-256 is known here.
 */
// deno-lint-ignore no-import-prefix -- deployed as a single file, so the version is pinned here
import postgres from "npm:postgres@3.4.5";

const env = (name: string): string => (Deno.env.get(name) ?? "").trim();

const MOVIES = "https://api.themoviedb.org/3";
const TRENDING = "trending/results.json";
const TRENDING_MINUTES = 30;
const MAX_BODY = 100_000;
const MAX_STATUS = 60_000;
// A person keeps this many recaps' progress; older ones live on in their own storage.
const MAX_RECAPS = 500;
// A recap reports a step every few minutes, so faster than this is a mistake or a flood.
const LEAST_GAP = "700 milliseconds";

const sql = postgres(env("SUPABASE_DB_URL"), { prepare: false, max: 1, idle_timeout: 5 });

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The person this studio belongs to, or null when the token isn't known. */
async function personOf(token: unknown): Promise<string | null> {
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return null;
  const [row] = await sql<{ user_id: string }[]>`
    select user_id from public.report_tokens where hash = ${await sha256(token)}`;
  return row?.user_id ?? null;
}

// ---------- Progress ----------

async function saveProgress(person: string, job: unknown, status: unknown): Promise<Response> {
  if (typeof job !== "string" || !/^[A-Za-z0-9:._-]{1,120}$/.test(job)) return reply({ error: "no such recap" }, 400);
  const isStatus = typeof status === "object" && status !== null && !Array.isArray(status);
  if (!isStatus || typeof (status as { stage?: unknown }).stage !== "string") return reply({ error: "no progress" }, 400);
  if (JSON.stringify(status).length > MAX_STATUS) return reply({ error: "too much" }, 413);

  const saved = await sql`
    insert into public.job_status (job_id, user_id, status, updated_at)
    values (${job}, ${person}, ${sql.json(status as postgres.JSONValue)}, now())
    on conflict (job_id) do update set status = excluded.status, updated_at = now()
    where job_status.user_id = excluded.user_id
      and job_status.updated_at < now() - ${LEAST_GAP}::interval
    returning job_id`;
  if (!saved.length) {
    const [own] = await sql`select 1 from public.job_status where job_id = ${job} and user_id = ${person}`;
    return own ? reply({ error: "too fast" }, 429) : reply({ error: "not your recap" }, 403);
  }
  await sql`
    delete from public.job_status where job_id in (
      select job_id from public.job_status where user_id = ${person} order by updated_at desc offset ${MAX_RECAPS}
    )`;
  return reply({ ok: true });
}

// ---------- Who made the movie ----------

// Words uploaders add around a film's real title. The studio groups uploads by the same rule.
const NOISE =
  /\b(full|movies?|films?|latest|new|newest|trending|exclusive|official|complete|hd|4k|1080p|720p|uhd|english|subtitles?|subbed|dubbed|hindi|tamil|telugu|yoruba|igbo|hausa|nigerian|nollywood|ghallywood|ghanaian|african|hollywood|bollywood|korean|turkish|chinese|filipino|tagalog|action|romance|romantic|thriller|horror|comedy|drama|family|starring|ft|feat|with|19\d\d|20\d\d)\b/gi;
const SEPARATORS = /\s[|\-–—:/]\s|\s?\|\s?|\[|\]|\(|\)|【|】/;

/** Titles of the same film share this key. */
export function groupKey(title: string): string {
  const letters = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");
  for (const piece of title.split(SEPARATORS)) {
    const name = piece.replace(NOISE, " ").replace(/\s+/g, " ").replace(/^[ \-–—:|.,!]+|[ \-–—:|.,!]+$/g, "");
    if (name.length >= 2) return letters(name);
  }
  return letters(title);
}

async function getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
  return (await response.json()) as T;
}

/** The film's production companies. Two films with the same name and no year to tell them apart: nobody is named. */
async function producers(title: string, year: number | null): Promise<string> {
  const token = env("TMDB_TOKEN");
  if (!token) return "";
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  const query = new URLSearchParams({ query: title, ...(year ? { year: String(year) } : {}) });
  const found = await getJson<{ results?: { id: number; title?: string }[] }>(`${MOVIES}/search/movie?${query}`, headers);
  const same = (found.results ?? []).filter((movie) => groupKey(movie.title ?? "") === groupKey(title));
  if (same.length !== 1) return "";
  const details = await getJson<{ production_companies?: { name?: string }[] }>(`${MOVIES}/movie/${same[0]!.id}`, headers);
  const names = (details.production_companies ?? []).map((company) => company.name).filter(Boolean);
  return names.slice(0, 2).join(", ");
}

interface Upload {
  url?: string;
  channel?: string;
  views?: number;
}
type Lists = Record<string, Record<string, { title?: string; sources?: Upload[] }[]>>;

let trending: { lists: Lists; until: number } | null = null;

/** The shared trending lists, read from storage at most every half hour. */
async function trendingLists(): Promise<Lists> {
  if (trending && trending.until > Date.now()) return trending.lists;
  const basic = btoa(`${env("B2_KEY_ID")}:${env("B2_APP_KEY")}`);
  const auth = await getJson<{ authorizationToken: string; apiInfo: { storageApi: { downloadUrl: string } } }>(
    "https://api.backblazeb2.com/b2api/v3/b2_authorize_account",
    { Authorization: `Basic ${basic}` },
  );
  const results = await getJson<{ lists?: Lists }>(
    `${auth.apiInfo.storageApi.downloadUrl}/file/${encodeURIComponent(env("B2_BUCKET_NAME"))}/${TRENDING}`,
    { Authorization: auth.authorizationToken },
  );
  trending = { lists: results.lists ?? {}, until: Date.now() + TRENDING_MINUTES * 60_000 };
  return trending.lists;
}

/** The film's most watched full upload on YouTube, when it is in the trending lists. */
async function fullMovie(title: string): Promise<{ channel: string; url: string }> {
  const wanted = groupKey(title);
  for (const regions of Object.values(await trendingLists())) {
    for (const movie of Object.values(regions).flat()) {
      if (groupKey(movie.title ?? "") !== wanted) continue;
      const [best] = [...(movie.sources ?? [])].sort((a, b) => (b.views ?? 0) - (a.views ?? 0));
      if (best?.url) return { channel: best.channel ?? "", url: best.url };
    }
  }
  return { channel: "", url: "" };
}

// A studio asks once for each recap, so far more than this in an hour is a mistake or a flood.
const LOOKUPS_PER_HOUR = 60;
const lookups = new Map<string, { count: number; until: number }>();

function isAskingTooMuch(person: string): boolean {
  const now = Date.now();
  const recent = lookups.get(person);
  if (!recent || recent.until < now) {
    lookups.set(person, { count: 1, until: now + 3_600_000 });
    return false;
  }
  recent.count += 1;
  return recent.count > LOOKUPS_PER_HOUR;
}

async function findMakers(person: string, title: unknown, year: unknown): Promise<Response> {
  if (isAskingTooMuch(person)) return reply({ error: "too fast" }, 429);
  const name = typeof title === "string" ? title.trim().slice(0, 120) : "";
  if (!name) return reply({ error: "no title" }, 400);
  const made = Number.isInteger(year) ? (year as number) : null;
  // A credit is a bonus: when one source is down, the other still counts.
  const [producedBy, movie] = await Promise.all([
    producers(name, made).catch(() => ""),
    fullMovie(name).catch(() => ({ channel: "", url: "" })),
  ]);
  return reply({ producedBy, ...movie });
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return reply({ error: "not found" }, 404);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) return reply({ error: "too much" }, 413);
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const person = await personOf(body.token);
    if (!person) return reply({ error: "unknown studio" }, 401);
    if (body.action === "progress") return await saveProgress(person, body.job, body.status);
    if (body.action === "makers") return await findMakers(person, body.title, body.year);
    return reply({ error: "not found" }, 404);
  } catch (error) {
    console.log(`door failed: ${error instanceof Error ? error.name : "unknown"}`);
    return reply({ error: "not available right now" }, 503);
  }
});
