/**
 * Shared trending lists for every studio.
 *
 * Anyone signed in reads the same lists. A fresh measurement runs at most once in each part of the day
 * (morning, afternoon, night, Lagos time) and only when someone asks; every other tap in that part reads
 * what is already there. The measuring keys stay on the server: the app never holds them.
 */

const env = (name: string): string => (Deno.env.get(name) ?? "").trim();

const GITHUB_TOKEN = env("GITHUB_TOKEN");
const GITHUB_REPO = env("GITHUB_REPO");
const WORKFLOW = "trending.yml";
const RESULTS = "trending/results.json";
const LOCK = "trending/lock.json";
// A measurement takes a few minutes; a lock older than this is treated as finished or failed.
const LOCK_MINUTES = 20;
// Parts of the day in Lagos time: morning from midnight, afternoon from noon, night from 6 pm.
const PART_STARTS = [0, 12, 18];
const LAGOS_OFFSET_HOURS = 1;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

/** The moment the current part of the day began. */
export function partStart(now: Date): Date {
  const lagos = new Date(now.getTime() + LAGOS_OFFSET_HOURS * 3_600_000);
  const hour = lagos.getUTCHours();
  const start = [...PART_STARTS].reverse().find((h) => hour >= h) ?? 0;
  return new Date(
    Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate(), start) -
      LAGOS_OFFSET_HOURS * 3_600_000,
  );
}

/** The next part of the day, when a fresh measurement may run again. */
function nextPart(now: Date): Date {
  const start = partStart(now);
  for (let hours = 1; hours <= 24; hours++) {
    const later = new Date(start.getTime() + hours * 3_600_000);
    if (partStart(later).getTime() !== start.getTime()) return later;
  }
  return new Date(start.getTime() + 24 * 3_600_000);
}

async function signedIn(request: Request): Promise<boolean> {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!token) return false;
  const response = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: env("SUPABASE_ANON_KEY") },
    signal: AbortSignal.timeout(10_000),
  });
  return response.ok;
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

async function readJson<T>(auth: StorageAuth, name: string): Promise<T | null> {
  const url = `${auth.apiInfo.storageApi.downloadUrl}/file/${encodeURIComponent(env("B2_BUCKET_NAME"))}/${name}`;
  const response = await fetch(url, {
    headers: { Authorization: auth.authorizationToken },
    signal: AbortSignal.timeout(15_000),
  });
  return response.ok ? ((await response.json()) as T) : null;
}

async function sha1(data: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-1", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function writeJson(auth: StorageAuth, name: string, value: unknown): Promise<void> {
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
      "X-Bz-File-Name": name,
      "Content-Type": "application/json",
      "X-Bz-Content-Sha1": await sha1(body),
    },
    body,
  });
  if (!response.ok) throw new Error(`storage refused the lock (${response.status})`);
}

async function startMeasuring(): Promise<void> {
  const response = await fetch(
    `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${WORKFLOW}/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "recapsom-trending",
      },
      body: JSON.stringify({ ref: "main" }),
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!response.ok) throw new Error(`measuring could not start (${response.status})`);
}

/**
 * "fresh": this part of the day is already measured, read the lists.
 * "measuring": someone started it a moment ago, new lists in a few minutes.
 * "started": this tap started the measurement.
 */
async function refresh(auth: StorageAuth, now: Date): Promise<Response> {
  const start = partStart(now);
  const results = await readJson<{ updated?: string }>(auth, RESULTS);
  const next = nextPart(now).toISOString();
  if (results?.updated && new Date(results.updated).getTime() >= start.getTime()) {
    return reply({ status: "fresh", next });
  }
  const lock = await readJson<{ started?: string }>(auth, LOCK);
  const started = lock?.started ? new Date(lock.started).getTime() : 0;
  if (started >= start.getTime() && now.getTime() - started < LOCK_MINUTES * 60_000) {
    return reply({ status: "measuring", next });
  }
  await writeJson(auth, LOCK, { started: now.toISOString() });
  await startMeasuring();
  return reply({ status: "started", next });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply({ error: "not found" }, 404);
  try {
    if (!(await signedIn(request))) return reply({ error: "Sign in first." }, 401);
    const { action } = (await request.json().catch(() => ({}))) as { action?: string };
    const auth = await storageAuth();
    if (action === "refresh") return await refresh(auth, new Date());
    return reply({ results: await readJson(auth, RESULTS) });
  } catch {
    return reply({ error: "Trending is not available right now. Try again shortly." }, 502);
  }
});
