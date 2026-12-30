import { createHash, randomUUID } from "node:crypto";

import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { AccountsDatabase } from "./accounts-database.js";
import { startFunction } from "./edge-function.js";

const ADA_TOKEN = "a".repeat(64);
const BEN_TOKEN = "b".repeat(64);
const LISTS = {
  "3d": {
    NG: [
      {
        title: "KYLE | Latest Nollywood Movie 2026",
        sources: [
          {
            url: "https://www.youtube.com/watch?v=small",
            channel: "Small",
            views: 10,
          },
          {
            url: "https://www.youtube.com/watch?v=large",
            channel: "Large",
            views: 90,
          },
        ],
      },
    ],
  },
};

let database: AccountsDatabase;
let ada: string;
let ben: string;
let films: { id: number; title: string }[];
let isListDown: boolean;
let door: Awaited<ReturnType<typeof startFunction>>;

const later = () =>
  database.asAdmin(
    "update public.job_status set updated_at = now() - interval '1 minute'",
  );
const seen = (user: string) =>
  database.as(
    user,
    "select job_id, status from public.job_status order by job_id",
  );

beforeAll(async () => {
  database = await AccountsDatabase.open();
  ada = await database.addAccount(randomUUID());
  ben = await database.addAccount(randomUUID());
  for (const [user, token] of [
    [ada, ADA_TOKEN],
    [ben, BEN_TOKEN],
  ]) {
    const hash = createHash("sha256").update(token!).digest("hex");
    await database.as(
      user!,
      "insert into public.report_tokens (hash) values ($1)",
      [hash],
    );
  }
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await database.close();
});

beforeEach(async () => {
  await database.asAdmin("delete from public.job_status");
  films = [{ id: 7, title: "Kyle" }];
  isListDown = false;
  door = await startFunction("door", {
    database,
    secrets: {
      TMDB_TOKEN: "t",
      B2_BUCKET_NAME: "bucket",
      B2_KEY_ID: "id",
      B2_APP_KEY: "key",
    },
    answer: (url) => {
      if (url.includes("/search/movie"))
        return Response.json({ results: films });
      if (url.includes("/movie/7"))
        return Response.json({
          production_companies: [{ name: "A" }, { name: "B" }, { name: "C" }],
        });
      if (isListDown) return new Response("{}", { status: 503 });
      if (url.includes("b2_authorize_account"))
        return Response.json({
          authorizationToken: "t",
          apiInfo: { storageApi: { downloadUrl: "https://storage" } },
        });
      if (url.endsWith("trending/results.json"))
        return Response.json({ lists: LISTS });
      return null;
    },
  });
});

describe("saving a recap's progress", () => {
  const save = (
    token: string,
    job: string,
    status: unknown = { stage: "making" },
  ) => door({ token, action: "progress", job, status });

  it("shows it to its own person and nobody else", async () => {
    expect((await save(ADA_TOKEN, "film-1")).status).toBe(200);
    expect(await seen(ada)).toEqual([
      { job_id: "film-1", status: { stage: "making" } },
    ]);
    expect(await seen(ben)).toEqual([]);
  });

  it("never lets a studio touch someone else's recap, even knowing its number", async () => {
    await save(ADA_TOKEN, "film-1");
    await later();
    expect(
      (await save(BEN_TOKEN, "film-1", { stage: "done", results: [] })).status,
    ).toBe(403);
    expect((await seen(ada))[0]?.status).toEqual({ stage: "making" });
  });

  it("keeps the newest, and slows down a flood", async () => {
    await save(ADA_TOKEN, "film-1");
    expect((await save(ADA_TOKEN, "film-1", { stage: "done" })).status).toBe(
      429,
    );
    await later();
    expect((await save(ADA_TOKEN, "film-1", { stage: "done" })).status).toBe(
      200,
    );
    expect((await seen(ada))[0]?.status).toEqual({ stage: "done" });
  });

  it.each([
    [
      "no token",
      { action: "progress", job: "film-1", status: { stage: "making" } },
      401,
    ],
    [
      "a made-up token",
      {
        token: "c".repeat(64),
        action: "progress",
        job: "film-1",
        status: { stage: "making" },
      },
      401,
    ],
    [
      "a strange number",
      {
        token: ADA_TOKEN,
        action: "progress",
        job: "../x",
        status: { stage: "making" },
      },
      400,
    ],
    [
      "no stage",
      {
        token: ADA_TOKEN,
        action: "progress",
        job: "film-1",
        status: ["making"],
      },
      400,
    ],
    [
      "too much",
      {
        token: ADA_TOKEN,
        action: "progress",
        job: "film-1",
        status: { stage: "x".repeat(70_000) },
      },
      413,
    ],
  ])("refuses %s", async (_, body, status) => {
    expect((await door(body)).status).toBe(status);
    expect(await seen(ada)).toEqual([]);
  });

  it("keeps a person's newest 500 recaps", async () => {
    await database.asAdmin(
      `insert into public.job_status (job_id, user_id, status, updated_at)
       select 'old-' || n, $1, '{"stage":"done"}', now() - make_interval(days => n) from generate_series(1, 501) n`,
      [ada],
    );
    await save(ADA_TOKEN, "newest");
    const kept = await seen(ada);
    expect(kept).toHaveLength(500);
    expect(kept.some((row) => row.job_id === "newest")).toBe(true);
    expect(
      kept.some((row) => row.job_id === "old-501" || row.job_id === "old-500"),
    ).toBe(false);
  });
});

describe("who made a movie", () => {
  const makers = async (title: string, year?: number) =>
    (await door({ token: ADA_TOKEN, action: "makers", title, year })).body;

  it("is the same for every studio: the producers, and the most watched full upload", async () => {
    expect(await makers("KYLE")).toEqual({
      producedBy: "A, B",
      channel: "Large",
      url: "https://www.youtube.com/watch?v=large",
    });
  });

  it("names nobody when two films share the name", async () => {
    films = [
      { id: 7, title: "Kyle" },
      { id: 8, title: "KYLE" },
    ];
    expect((await makers("Kyle")).producedBy).toBe("");
  });

  it("still gives what one source knows when the other is down", async () => {
    isListDown = true;
    expect(await makers("Kyle")).toEqual({
      producedBy: "A, B",
      channel: "",
      url: "",
    });
  });

  it("stops answering a flood", async () => {
    for (let asked = 0; asked < 60; asked++) await makers("Kyle");
    expect(
      (await door({ token: ADA_TOKEN, action: "makers", title: "Kyle" }))
        .status,
    ).toBe(429);
    expect(
      (await door({ token: BEN_TOKEN, action: "makers", title: "Kyle" }))
        .status,
    ).toBe(200);
  });

  it("is only answered to a studio", async () => {
    expect((await door({ action: "makers", title: "Kyle" })).status).toBe(401);
  });
});
