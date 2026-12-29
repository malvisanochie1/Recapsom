/**
 * Makes a person's private storage and a key that opens nothing else.
 *
 * A new Backblaze key can do anything in the whole account. It is used here once: to make the storage, set which
 * websites may open it, and make a second key limited to that one storage. Only the limited key goes back to the app.
 * The big key is never saved, never logged and never sent on; a key that is already limited is kept as it is.
 *
 * Every call needs the person's sign-in.
 */
const env = (name: string): string => (Deno.env.get(name) ?? "").trim();

const AUTHORIZE = "https://api.backblazeb2.com/b2api/v3/b2_authorize_account";
const WEBSITES = ["https://recapsom.expo.app", "https://recapsom--trial.expo.app"];
// What the studio, the app and the bot do with the storage, all within it.
const NEEDED = ["listBuckets", "listFiles", "readFiles", "shareFiles", "writeFiles", "deleteFiles"];
const EXTRA = ["readBuckets", "writeBuckets"];
const KEY_NAME = "recapsom-storage-only";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** Something the person can fix, as a word the app has the right sentence for. */
class Refused extends Error {}

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

async function signedInPerson(request: Request): Promise<string | null> {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!token) return null;
  const response = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: env("SUPABASE_ANON_KEY") },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return null;
  return ((await response.json()) as { id?: string }).id ?? null;
}

// Setting up takes one or two tries, so far more than this in an hour is a mistake or someone guessing keys.
const TRIES_PER_HOUR = 20;
const tries = new Map<string, { count: number; until: number }>();

function isTryingTooMuch(person: string): boolean {
  const now = Date.now();
  const recent = tries.get(person);
  if (!recent || recent.until < now) {
    tries.set(person, { count: 1, until: now + 3_600_000 });
    return false;
  }
  recent.count += 1;
  return recent.count > TRIES_PER_HOUR;
}

interface Key {
  id: string;
  secret: string;
}

interface Account {
  id: string;
  rights: string[];
  /** The one storage this key opens, when it is limited. */
  onlyStorage: { id: string; name: string } | null;
  call: <T>(name: string, body: Record<string, unknown>) => Promise<T>;
}

class BackblazeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`Backblaze answered ${status} ${code}`);
  }
}

async function read<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => ({}))) as T & { code?: string };
  if (!response.ok) throw new BackblazeError(response.status, String(body.code ?? ""));
  return body;
}

async function open(key: Key): Promise<Account> {
  const response = await fetch(AUTHORIZE, {
    headers: { Authorization: `Basic ${btoa(`${key.id}:${key.secret}`)}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 401) throw new Refused("key-refused");
  const auth = await read<{
    accountId: string;
    authorizationToken: string;
    apiInfo: {
      storageApi: { apiUrl: string; capabilities?: string[]; bucketId?: string | null; bucketName?: string | null };
    };
  }>(response);
  const api = auth.apiInfo.storageApi;
  return {
    id: auth.accountId,
    rights: api.capabilities ?? [],
    onlyStorage: api.bucketId && api.bucketName ? { id: api.bucketId, name: api.bucketName } : null,
    call: async <T>(name: string, body: Record<string, unknown>) =>
      read<T>(
        await fetch(`${api.apiUrl}/b2api/v3/${name}`, {
          method: "POST",
          headers: { Authorization: auth.authorizationToken, "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(20_000),
        }),
      ),
  };
}

const SETTINGS = {
  corsRules: [
    {
      corsRuleName: "recapsomWebApp",
      allowedOrigins: WEBSITES,
      allowedOperations: ["s3_get", "s3_head", "s3_put", "s3_post", "s3_delete"],
      allowedHeaders: ["*"],
      exposeHeaders: ["ETag"],
      maxAgeSeconds: 3600,
    },
  ],
  // Only the latest copy of each file is kept; old copies would quietly fill the free 10 GB.
  lifecycleRules: [{ fileNamePrefix: "", daysFromHidingToDeleting: 1, daysFromUploadingToHiding: null }],
};

/** The person's storage by name, made when it doesn't exist yet and opened to the website either way. */
async function prepare(account: Account, name: string): Promise<{ id: string; name: string }> {
  const { buckets } = await account.call<{ buckets: { bucketId: string }[] }>("b2_list_buckets", {
    accountId: account.id,
    bucketName: name,
  });
  const existing = buckets[0]?.bucketId;
  if (existing) {
    await account.call("b2_update_bucket", { accountId: account.id, bucketId: existing, ...SETTINGS });
    return { id: existing, name };
  }
  try {
    const made = await account.call<{ bucketId: string }>("b2_create_bucket", {
      accountId: account.id,
      bucketName: name,
      bucketType: "allPrivate",
      ...SETTINGS,
    });
    return { id: made.bucketId, name };
  } catch (error) {
    if (error instanceof BackblazeError && error.code === "duplicate_bucket_name") throw new Refused("name-taken");
    throw error;
  }
}

/** A key for this storage only, proven to open it before anyone relies on it. */
async function limitedKey(account: Account, storage: { id: string; name: string }): Promise<Key> {
  let refusal: unknown;
  for (const rights of [[...NEEDED, ...EXTRA], NEEDED]) {
    try {
      const made = await account.call<{ applicationKeyId: string; applicationKey: string }>("b2_create_key", {
        accountId: account.id,
        capabilities: rights,
        keyName: KEY_NAME,
        bucketId: storage.id,
      });
      const key = { id: made.applicationKeyId, secret: made.applicationKey };
      const opened = await open(key);
      await opened.call("b2_get_upload_url", { bucketId: storage.id });
      if (opened.onlyStorage?.id === storage.id && NEEDED.every((right) => opened.rights.includes(right))) return key;
      refusal = new Error("the new key can't do everything");
    } catch (error) {
      refusal = error;
    }
  }
  throw refusal;
}

function text(value: unknown, pattern: RegExp, problem: string): string {
  const found = typeof value === "string" ? value.trim() : "";
  if (!pattern.test(found)) throw new Refused(problem);
  return found;
}

async function secure(body: Record<string, unknown>): Promise<Response> {
  const key = {
    id: text(body.keyId, /^[A-Za-z0-9]{10,40}$/, "key-refused"),
    secret: text(body.appKey, /^[A-Za-z0-9/+=_-]{20,80}$/, "key-refused"),
  };
  const name = text(body.bucket, /^[A-Za-z0-9-]{6,63}$/, "name-taken");
  const account = await open(key);
  if (account.onlyStorage) {
    if (!NEEDED.every((right) => account.rights.includes(right))) throw new Refused("key-cannot-do-everything");
    if (account.rights.includes("writeBuckets")) await prepare(account, account.onlyStorage.name);
    return reply({ keyId: key.id, appKey: key.secret, bucket: account.onlyStorage.name, isNew: false });
  }
  if (!["writeKeys", "writeBuckets"].every((right) => account.rights.includes(right))) {
    throw new Refused("key-cannot-make-storage");
  }
  const storage = await prepare(account, name);
  const limited = await limitedKey(account, storage);
  return reply({ keyId: limited.id, appKey: limited.secret, bucket: storage.name, isNew: true });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply({ error: "not found" }, 404);
  if (Number(request.headers.get("content-length") ?? 0) > 5_000) return reply({ error: "too much" }, 413);
  try {
    const person = await signedInPerson(request);
    if (!person) return reply({ error: "Sign in first." }, 401);
    if (isTryingTooMuch(person)) return reply({ problem: "too-many-tries" }, 429);
    return await secure((await request.json().catch(() => ({}))) as Record<string, unknown>);
  } catch (error) {
    if (error instanceof Refused) return reply({ problem: error.message }, 400);
    // Only the kind of answer is noted: never a key, a storage name or an account.
    console.log(`storage failed: ${error instanceof BackblazeError ? error.message : error instanceof Error ? error.name : "unknown"}`);
    return reply({ problem: "backblaze-not-answering" }, 502);
  }
});
