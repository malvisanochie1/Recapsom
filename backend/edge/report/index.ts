/**
 * Problem reports for the owner.
 *
 * A friend's studio posts here when one of its runs stops, with its report token, the reason the
 * engine gave and the last lines of its output (keys already blanked out). The report is kept, and
 * the owner gets it in Telegram at once. The owner page in the app reads the same reports.
 *
 * App calls carry the person's sign-in. Only accounts in app_owners can list reports; an account gets
 * there by typing a code sent to the owner's own Telegram chat.
 */
// deno-lint-ignore no-import-prefix -- deployed as a single file, so the version is pinned here
import postgres from "npm:postgres@3.4.5";

const env = (name: string): string => (Deno.env.get(name) ?? "").trim();

const BOT_TOKEN = env("BOT_TOKEN");
const OWNER_CHAT_ID = env("OWNER_CHAT_ID");
const APP_LINK = "https://recapsom.expo.app/owner";
// A studio stuck in a loop can't flood the owner: past this many reports an hour, they are dropped.
const REPORTS_PER_HOUR = 20;
const CODE_MINUTES = 10;
const CODE_TRIES = 5;

const sql = postgres(env("SUPABASE_DB_URL"), { prepare: false, max: 1, idle_timeout: 5 });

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

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function clip(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r/g, "").trim();
  return text ? text.slice(-max) : null;
}

async function tellOwner(text: string): Promise<void> {
  if (!BOT_TOKEN || !OWNER_CHAT_ID) return;
  const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: OWNER_CHAT_ID, text: text.slice(0, 4000), disable_web_page_preview: true }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) console.log(`telegram refused (${response.status})`);
}

async function emailOf(userId: string): Promise<string> {
  const [row] = await sql<{ email: string | null }[]>`select email from auth.users where id = ${userId}`;
  return row?.email ?? "an account";
}

const LAGOS_TIME = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Lagos",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

// ---------- Keeping a report and telling the owner ----------

interface Problem {
  source: string;
  job: string | null;
  reason: string | null;
  log: string | null;
  run: string | null;
}

async function record(userId: string, problem: Problem): Promise<void> {
  const [{ count }] = await sql<{ count: number }[]>`
    select count(*)::int as count from public.studio_errors
    where user_id = ${userId} and created_at > now() - interval '1 hour'`;
  if (count >= REPORTS_PER_HOUR) return;
  const { source, job, reason, log, run } = problem;
  await sql`
    insert into public.studio_errors (user_id, source, job_id, reason, log, run_id)
    values (${userId}, ${source}, ${job}, ${reason}, ${log}, ${run})`;
  const lastLines = (log ?? "").split("\n").slice(-12).join("\n");
  await tellOwner(
    [
      "⚠️ A problem for a user",
      `Who: ${await emailOf(userId)}`,
      `Where: ${source}${job ? ` (recap ${job})` : ""}`,
      `When: ${LAGOS_TIME.format(new Date())}`,
      `Reason: ${reason ?? "none given; see the details"}`,
      lastLines ? `\nDetails:\n${lastLines}` : "",
      `\nAll reports: ${APP_LINK}`,
    ]
      .filter(Boolean)
      .join("\n"),
  );
}

// ---------- Reports from studios ----------

interface StudioReport {
  token?: unknown;
  source?: unknown;
  job?: unknown;
  reason?: unknown;
  log?: unknown;
  run?: unknown;
}

async function fromStudio(report: StudioReport): Promise<Response> {
  if (typeof report.token !== "string" || !/^[0-9a-f]{64}$/.test(report.token)) {
    return reply({ error: "unknown studio" }, 401);
  }
  const [owner] = await sql<{ user_id: string }[]>`
    select user_id from public.report_tokens where hash = ${await sha256(report.token)}`;
  if (!owner) return reply({ error: "unknown studio" }, 401);

  await record(owner.user_id, {
    source: clip(report.source, 80) ?? "Studio",
    job: clip(report.job, 120),
    reason: clip(report.reason, 500),
    log: clip(report.log, 8000),
    run: typeof report.run === "string" && /^[0-9]{1,20}$/.test(report.run) ? report.run : null,
  });
  return reply({ ok: true });
}

// ---------- The owner page ----------

async function signedInUser(request: Request): Promise<string | null> {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!token) return null;
  const response = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: env("SUPABASE_ANON_KEY") },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return null;
  const user = (await response.json()) as { id?: string };
  return user.id ?? null;
}

async function isOwner(userId: string): Promise<boolean> {
  const [row] = await sql`select 1 from public.app_owners where user_id = ${userId}`;
  return Boolean(row);
}

async function sendCode(userId: string): Promise<Response> {
  const [recent] = await sql`
    select 1 from public.owner_codes
    where user_id = ${userId} and expires_at > now() + ${`${CODE_MINUTES - 1} minutes`}::interval`;
  if (recent) return reply({ error: "A code was sent less than a minute ago. Check Telegram." }, 429);
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
  await sql`
    insert into public.owner_codes (user_id, code_hash, tries, expires_at)
    values (${userId}, ${await sha256(code)}, 0, now() + ${`${CODE_MINUTES} minutes`}::interval)
    on conflict (user_id) do update
      set code_hash = excluded.code_hash, tries = 0, expires_at = excluded.expires_at`;
  await tellOwner(
    `🔐 Code to open the owner page in Recapsom: ${code}\n` +
      `Asked by ${await emailOf(userId)}. It works for ${CODE_MINUTES} minutes. ` +
      "If this wasn't you, ignore it.",
  );
  return reply({ ok: true });
}

async function confirmCode(userId: string, code: unknown): Promise<Response> {
  const [row] = await sql<{ code_hash: string; tries: number }[]>`
    select code_hash, tries from public.owner_codes where user_id = ${userId} and expires_at > now()`;
  if (!row || row.tries >= CODE_TRIES) return reply({ error: "That code has expired. Ask for a new one." }, 400);
  if (typeof code !== "string" || (await sha256(code.trim())) !== row.code_hash) {
    await sql`update public.owner_codes set tries = tries + 1 where user_id = ${userId}`;
    return reply({ error: "That code is not right. Check Telegram and try again." }, 400);
  }
  await sql`insert into public.app_owners (user_id) values (${userId}) on conflict do nothing`;
  await sql`delete from public.owner_codes where user_id = ${userId}`;
  return reply({ ok: true });
}

async function listReports(): Promise<Response> {
  const rows = await sql`
    select e.id, coalesce(u.email, 'an account') as who, e.source, e.job_id as job, e.reason, e.log,
           e.run_id as run, e.created_at as at
    from public.studio_errors e left join auth.users u on u.id = e.user_id
    order by e.created_at desc limit 100`;
  return reply({ reports: rows });
}

async function fromApp(request: Request, body: Record<string, unknown>): Promise<Response> {
  const userId = await signedInUser(request);
  if (!userId) return reply({ error: "Sign in first." }, 401);
  switch (body.action) {
    case "status":
      return reply({ owner: await isOwner(userId) });
    case "send-code":
      return await sendCode(userId);
    case "confirm-code":
      return await confirmCode(userId, body.code);
    case "problem": {
      // A problem the app met itself (before or outside a studio run), sent by the signed-in person.
      const problem = body as { where?: unknown; job?: unknown; reason?: unknown; detail?: unknown };
      await record(userId, {
        source: `App: ${clip(problem.where, 70) ?? "unknown"}`,
        job: clip(problem.job, 120),
        reason: clip(problem.reason, 500),
        log: clip(problem.detail, 8000),
        run: null,
      });
      return reply({ ok: true });
    }
    case "list":
      if (!(await isOwner(userId))) return reply({ error: "Only the owner can open this." }, 403);
      return await listReports();
    default:
      return reply({ error: "not found" }, 404);
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (request.method !== "POST") return reply({ error: "not found" }, 404);
  try {
    const body = (await request.json().catch(() => ({}))) as StudioReport & Record<string, unknown>;
    if (typeof body.token === "string") return await fromStudio(body);
    return await fromApp(request, body);
  } catch (error) {
    console.log(`report failed: ${error instanceof Error ? error.name : "unknown"}`);
    return reply({ error: "Reports are not available right now. Try again shortly." }, 502);
  }
});
