import { readdir, readFile } from "node:fs/promises";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AccountsDatabase, SCHEMA } from "./accounts-database.js";

const OWNER = "00000000-0000-4000-8000-000000000001";
const FRIEND = "00000000-0000-4000-8000-000000000002";
const STRANGER = "00000000-0000-4000-8000-000000000003";

const SAVE_STATUS = `
  insert into public.job_status (job_id, status, updated_at) values ($1, $2, now())
  on conflict (job_id) do update set status = excluded.status, updated_at = excluded.updated_at`;

let db: AccountsDatabase;

beforeEach(async () => {
  db = await AccountsDatabase.open();
  for (const id of [OWNER, FRIEND, STRANGER]) await db.addAccount(id);
  await db.asAdmin("insert into public.app_owners (user_id) values ($1)", [
    OWNER,
  ]);
});

afterEach(() => db.close());

const addJob = (user: string, id: string) =>
  db.as(
    user,
    "insert into public.jobs (id, title, recaps) values ($1, 'A movie', 1)",
    [id],
  );
const seeStatus = (user: string, id: string) =>
  db.as(user, "select status from public.job_status where job_id = $1", [id]);

describe("a recap's progress", () => {
  beforeEach(async () => {
    await addJob(OWNER, "owners-recap");
    await db.asServer(SAVE_STATUS, ["owners-recap", { stage: "making" }]);
  });

  it("is seen by the person whose recap it is, and stays theirs as it moves on", async () => {
    await db.asServer(SAVE_STATUS, ["owners-recap", { stage: "done" }]);
    expect(await seeStatus(OWNER, "owners-recap")).toEqual([
      { status: { stage: "done" } },
    ]);
  });

  it("stays closed to someone who lists the same recap number as their own", async () => {
    await addJob(STRANGER, "owners-recap");
    expect(await seeStatus(STRANGER, "owners-recap")).toEqual([]);
    await db.asServer(SAVE_STATUS, ["owners-recap", { stage: "done" }]);
    expect(await seeStatus(STRANGER, "owners-recap")).toEqual([]);
    expect(
      await db.as(
        STRANGER,
        "select count(*)::int as seen from public.job_status",
      ),
    ).toEqual([{ seen: 0 }]);
  });

  it("stays closed even when the stranger listed the number first", async () => {
    await addJob(STRANGER, "next-recap");
    await db.asServer(SAVE_STATUS, ["next-recap", { stage: "making" }]);
    expect(await seeStatus(STRANGER, "next-recap")).toEqual([]);
    expect(await seeStatus(OWNER, "next-recap")).toHaveLength(1);
  });

  it("can't be written or claimed from the app", async () => {
    await expect(
      db.as(STRANGER, SAVE_STATUS, ["owners-recap", { stage: "done" }]),
    ).rejects.toThrow(/permission/);
    await expect(
      db.as(STRANGER, "update public.job_status set user_id = auth.uid()"),
    ).rejects.toThrow(/permission/);
  });

  it("goes to the owner's right account when the owner has two", async () => {
    await db.asAdmin("insert into public.app_owners (user_id) values ($1)", [
      FRIEND,
    ]);
    await addJob(FRIEND, "second-account");
    await db.asServer(SAVE_STATUS, ["second-account", { stage: "making" }]);
    expect(await seeStatus(FRIEND, "second-account")).toHaveLength(1);
    expect(await seeStatus(OWNER, "second-account")).toEqual([]);
  });

  it("belongs to nobody while there is no owner account, and is still saved", async () => {
    await db.asAdmin("delete from public.app_owners");
    await db.asServer(SAVE_STATUS, ["early-recap", { stage: "making" }]);
    expect(await seeStatus(OWNER, "early-recap")).toEqual([]);
    expect(
      await db.asServer(
        "select job_id from public.job_status where job_id = 'early-recap'",
      ),
    ).toHaveLength(1);
  });
});

describe("the update of a live database", () => {
  it("gives every progress row saved before to the owner", async () => {
    await db.apply(`
      drop policy "own job status" on public.job_status;
      drop trigger own_job_status on public.job_status;
      alter table public.job_status drop column user_id;
      insert into public.job_status (job_id, status) values ('older-recap', '{"stage":"done"}');`);
    await db.apply(await readFile(SCHEMA, "utf8"));
    expect(await seeStatus(OWNER, "older-recap")).toHaveLength(1);
    expect(await seeStatus(STRANGER, "older-recap")).toEqual([]);
  });
});

describe("everything else a person keeps", () => {
  it("shows each person only their own studio and recaps", async () => {
    await addJob(FRIEND, "friends-recap");
    await db.as(
      FRIEND,
      "insert into public.studios (wrapped_key) values ('{}')",
    );
    expect(await db.as(STRANGER, "select * from public.jobs")).toEqual([]);
    expect(await db.as(STRANGER, "select * from public.studios")).toEqual([]);
    expect(await db.as(FRIEND, "select id from public.jobs")).toEqual([
      { id: "friends-recap" },
    ]);
  });

  it("lets nobody add or change something in another person's name", async () => {
    await addJob(FRIEND, "friends-recap");
    const forged =
      "insert into public.jobs (user_id, id, title, recaps) values ($1, 'forged', 'A movie', 1)";
    await expect(db.as(STRANGER, forged, [FRIEND])).rejects.toThrow(
      /row-level security/,
    );
    await db.as(STRANGER, "update public.jobs set title = 'changed'");
    await db.as(STRANGER, "delete from public.jobs");
    expect(await db.as(FRIEND, "select title from public.jobs")).toEqual([
      { title: "A movie" },
    ]);
  });

  it("keeps the server's own tables closed to every app user", async () => {
    const serverOnly = [
      "bot_drafts",
      "bot_jobs",
      "bot_history",
      "bot_studios",
      "studio_errors",
      "app_owners",
      "owner_codes",
    ];
    for (const table of serverOnly) {
      await expect(
        db.as(STRANGER, `select * from public.${table}`),
        table,
      ).rejects.toThrow(/permission/);
    }
    await expect(
      db.as(STRANGER, "select * from public.report_tokens"),
    ).rejects.toThrow(/permission/);
  });

  it("has access rules on every table, and shows a visitor nothing", async () => {
    const tables = await db.asAdmin(
      "select relname, relrowsecurity from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace",
    );
    expect(tables.length).toBeGreaterThan(8);
    for (const { relname, relrowsecurity } of tables) {
      expect(relrowsecurity, `${relname} has access rules`).toBe(true);
      await expect(
        db.asVisitor(`select * from public.${relname}`),
        String(relname),
      ).rejects.toThrow(/permission/);
    }
  });
});

describe("the server's own code", () => {
  // The bot reads with the server's rights, past the access rules, so it must name the person itself.
  it("never reads a recap's progress without saying whose it is", async () => {
    const folder = new URL("../edge/", import.meta.url);
    for (const name of await readdir(folder)) {
      const code = await readFile(new URL(`${name}/index.ts`, folder), "utf8");
      for (const [query] of code.matchAll(/from public\.job_status[^`]*`/g)) {
        expect(query, `${name}: ${query}`).toContain("user_id = ");
      }
    }
  });
});
