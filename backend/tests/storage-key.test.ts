import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startFunction } from "./edge-function.js";

const EVERYTHING =
  "listKeys writeKeys deleteKeys listBuckets writeBuckets deleteBuckets readBuckets listFiles readFiles shareFiles writeFiles deleteFiles".split(
    " ",
  );
const BIG = {
  id: "0051big00000000000000001",
  secret: "K005bigbigbigbigbigbigbigbig",
};
const SIGNED_IN = { Authorization: "Bearer person" };

interface StoredKey {
  secret: string;
  rights: string[];
  bucketId: string | null;
}

/** Backblaze as far as making a storage and a key goes. */
class Backblaze {
  keys = new Map<string, StoredKey>([
    [BIG.id, { secret: BIG.secret, rights: EVERYTHING, bucketId: null }],
  ]);
  buckets = new Map<string, { id: string; origins: string[] }>();
  takenNames = new Set<string>();
  refusedRights = new Set<string>();
  isDown = false;

  answer = (url: string, init: RequestInit): Response | null => {
    if (url.endsWith("/auth/v1/user"))
      return Response.json(
        { id: "person" },
        {
          status: String(
            (init.headers as Record<string, string>).Authorization,
          ).endsWith("person")
            ? 200
            : 401,
        },
      );
    if (this.isDown) return new Response("{}", { status: 503 });
    const headers = init.headers as Record<string, string>;
    if (url.endsWith("b2_authorize_account")) {
      const [id = "", secret] = atob(
        headers.Authorization!.replace("Basic ", ""),
      ).split(":");
      const key = this.keys.get(id);
      if (!key || key.secret !== secret)
        return Response.json({ code: "bad_auth_token" }, { status: 401 });
      const bucketName =
        [...this.buckets].find(
          ([, bucket]) => bucket.id === key.bucketId,
        )?.[0] ?? null;
      const storageApi = {
        apiUrl: "https://api",
        capabilities: key.rights,
        bucketId: key.bucketId,
        bucketName,
      };
      return Response.json({
        accountId: "acc",
        authorizationToken: id,
        apiInfo: { storageApi },
      });
    }
    const body = JSON.parse(String(init.body));
    switch (url.split("/").at(-1)) {
      case "b2_list_buckets": {
        const bucket = this.buckets.get(body.bucketName);
        return Response.json({
          buckets: bucket ? [{ bucketId: bucket.id }] : [],
        });
      }
      case "b2_create_bucket": {
        if (this.takenNames.has(body.bucketName))
          return Response.json(
            { code: "duplicate_bucket_name" },
            { status: 400 },
          );
        const id = `bucket-${this.buckets.size + 1}`;
        this.buckets.set(body.bucketName, {
          id,
          origins: body.corsRules[0].allowedOrigins,
        });
        return Response.json({ bucketId: id });
      }
      case "b2_update_bucket": {
        const bucket = [...this.buckets.values()].find(
          (item) => item.id === body.bucketId,
        );
        bucket!.origins = body.corsRules[0].allowedOrigins;
        return Response.json({ bucketId: body.bucketId });
      }
      case "b2_create_key": {
        if (
          body.capabilities.some((right: string) =>
            this.refusedRights.has(right),
          )
        )
          return Response.json({ code: "bad_request" }, { status: 400 });
        const id = `0051limited0000000000000${this.keys.size}`;
        this.keys.set(id, {
          secret: "K005limitedlimitedlimited",
          rights: body.capabilities,
          bucketId: body.bucketId,
        });
        return Response.json({
          applicationKeyId: id,
          applicationKey: "K005limitedlimitedlimited",
        });
      }
      case "b2_get_upload_url":
        return Response.json({ uploadUrl: "https://upload" });
      default:
        return null;
    }
  };
}

let backblaze: Backblaze;
let storage: Awaited<ReturnType<typeof startFunction>>;
let logged: string[];

const secure = (extra: Record<string, unknown> = {}) =>
  storage(
    {
      keyId: BIG.id,
      appKey: BIG.secret,
      bucket: "recapsom-ada-x1y2z3",
      ...extra,
    },
    SIGNED_IN,
  );

beforeEach(async () => {
  logged = [];
  vi.spyOn(console, "log").mockImplementation(
    (line) => void logged.push(String(line)),
  );
  backblaze = new Backblaze();
  storage = await startFunction("storage", {
    secrets: { SUPABASE_URL: "https://server" },
    answer: backblaze.answer,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a new Backblaze key", () => {
  it("makes the storage and gives back a key that opens only that", async () => {
    const { status, body } = await secure();
    expect(status).toBe(200);
    expect(body).toMatchObject({ bucket: "recapsom-ada-x1y2z3", isNew: true });
    const made = backblaze.keys.get(String(body.keyId))!;
    expect(made.bucketId).toBe("bucket-1");
    expect(made.rights).not.toContain("writeKeys");
    expect(made.rights).not.toContain("deleteBuckets");
    expect(JSON.stringify(body)).not.toContain(BIG.secret);
    expect(backblaze.buckets.get("recapsom-ada-x1y2z3")?.origins).toContain(
      "https://recapsom.expo.app",
    );
  });

  it("keeps the storage someone already has", async () => {
    backblaze.buckets.set("recapsom-ada-x1y2z3", { id: "older", origins: [] });
    const { body } = await secure();
    expect(backblaze.keys.get(String(body.keyId))?.bucketId).toBe("older");
    expect(backblaze.buckets.size).toBe(1);
  });

  it("asks for less when Backblaze won't give a limited key every right", async () => {
    backblaze.refusedRights.add("writeBuckets");
    const { status, body } = await secure();
    expect(status).toBe(200);
    expect(backblaze.keys.get(String(body.keyId))?.rights).toEqual([
      "listBuckets",
      "listFiles",
      "readFiles",
      "shareFiles",
      "writeFiles",
      "deleteFiles",
    ]);
  });
});

describe("a key that is already limited to one storage", () => {
  it("is kept, with the storage it opens", async () => {
    backblaze.buckets.set("my-own-storage", { id: "mine", origins: [] });
    const rights = [
      "listBuckets",
      "listFiles",
      "readFiles",
      "shareFiles",
      "writeFiles",
      "deleteFiles",
      "writeBuckets",
    ];
    backblaze.keys.set("0051small000000000000001", {
      secret: "K005smallsmallsmallsmall",
      rights,
      bucketId: "mine",
    });
    const { body } = await secure({
      keyId: "0051small000000000000001",
      appKey: "K005smallsmallsmallsmall",
    });
    expect(body).toEqual({
      keyId: "0051small000000000000001",
      appKey: "K005smallsmallsmallsmall",
      bucket: "my-own-storage",
      isNew: false,
    });
    expect(backblaze.keys.size).toBe(2);
    expect(backblaze.buckets.get("my-own-storage")?.origins).toHaveLength(2);
  });

  it("is sent back when it can't do everything", async () => {
    backblaze.buckets.set("my-own-storage", { id: "mine", origins: [] });
    backblaze.keys.set("0051small000000000000001", {
      secret: "K005smallsmallsmallsmall",
      rights: ["readFiles"],
      bucketId: "mine",
    });
    const { body } = await secure({
      keyId: "0051small000000000000001",
      appKey: "K005smallsmallsmallsmall",
    });
    expect(body).toEqual({ problem: "key-cannot-do-everything" });
  });
});

describe("each problem has its own answer", () => {
  it.each([
    ["a wrong key", { appKey: "K005wrongwrongwrongwrongwrong" }, "key-refused"],
    ["half a key", { appKey: "K005" }, "key-refused"],
  ])("%s", async (_, extra, problem) => {
    expect((await secure(extra)).body).toEqual({ problem });
  });

  it("a storage name someone else has", async () => {
    backblaze.takenNames.add("recapsom-ada-x1y2z3");
    expect((await secure()).body).toEqual({ problem: "name-taken" });
  });

  it("Backblaze being down is never told as a wrong key", async () => {
    backblaze.isDown = true;
    const { status, body } = await secure();
    expect(status).toBe(502);
    expect(body).toEqual({ problem: "backblaze-not-answering" });
  });

  it("too many tries in an hour", async () => {
    for (let tried = 0; tried < 20; tried++)
      await secure({ appKey: "K005wrongwrongwrongwrongwrong" });
    const { status, body } = await secure();
    expect([status, body]).toEqual([429, { problem: "too-many-tries" }]);
  });

  it("nobody who isn't signed in", async () => {
    const answer = await storage(
      { keyId: BIG.id, appKey: BIG.secret, bucket: "recapsom-ada-x1y2z3" },
      { Authorization: "Bearer other" },
    );
    expect(answer.status).toBe(401);
    expect(backblaze.keys.size).toBe(1);
  });
});

it("never writes a key or a storage name to its log", async () => {
  await secure();
  backblaze.isDown = true;
  await secure();
  const log = logged.join("\n");
  for (const secret of [BIG.id, BIG.secret, "limited", "recapsom-ada"])
    expect(log).not.toContain(secret);
});
