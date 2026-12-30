import { createHash, randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { AccountsDatabase } from "./accounts-database.js";
import { startFunction } from "./edge-function.js";

const OWNER_BOT = `111111:${"o".repeat(35)}`;
const FRIEND_BOT = `222222:${"f".repeat(35)}`;

let database: AccountsDatabase;
let ada: string;
let ben: string;
let telegram: { method: string; bot: string; body: Record<string, unknown> }[];
let studio: Awaited<ReturnType<typeof startFunction>>;

const link = (
  user: string,
  botToken: string,
  extra: Record<string, unknown> = {},
) =>
  studio(
    {
      action: "link",
      botToken,
      chatId: "5",
      githubToken: "g".repeat(40),
      githubRepo: "ada/recapsom-studio",
      groqKey: "q".repeat(40),
      b2KeyId: "0051limited0000000000001",
      b2AppKey: "K005limitedlimitedlimited",
      b2Bucket: "recapsom-ada",
      ...extra,
    },
    { Authorization: `Bearer ${user}` },
  );
const linked = () =>
  database.asAdmin(
    "select user_id, secret_hash, sealed from public.bot_studios order by updated_at",
  );
const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

beforeAll(async () => {
  database = await AccountsDatabase.open();
  ada = await database.addAccount(randomUUID());
  ben = await database.addAccount(randomUUID());
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await database.close();
});

beforeEach(async () => {
  await database.asAdmin("delete from public.bot_studios");
  telegram = [];
  studio = await startFunction("studio", {
    database,
    secrets: {
      SUPABASE_URL: "https://server",
      SUPABASE_DB_URL: "postgres://server",
      BOT_TOKEN: OWNER_BOT,
    },
    answer: (url, init) => {
      if (url.endsWith("/auth/v1/user")) {
        const id = (
          init.headers as Record<string, string>
        ).Authorization?.replace("Bearer ", "");
        return Response.json({ id });
      }
      const [, bot = "", method = ""] = url.match(/\/bot([^/]+)\/(\w+)$/) ?? [];
      telegram.push({
        method,
        bot,
        body: init.body ? JSON.parse(String(init.body)) : {},
      });
      return Response.json({ result: {} });
    },
  });
});

it("a new bot is pointed at the server at once, with its keys locked", async () => {
  expect((await link(ada, FRIEND_BOT)).body).toEqual({ ok: true });
  const hook = telegram.find(({ method }) => method === "setWebhook");
  expect(hook?.body.url).toBe("https://server/functions/v1/telegram");
  const [row] = await linked();
  expect(row).toMatchObject({
    user_id: ada,
    secret_hash: sha256(String(hook?.body.secret_token)),
  });
  expect(String(row?.sealed)).not.toContain(FRIEND_BOT);
});

it("the owner's bot is linked like everyone's, without ever being pointed anywhere else", async () => {
  expect((await link(ada, OWNER_BOT)).body).toEqual({ ok: true, owner: true });
  expect(telegram).toEqual([]);
  expect(await linked()).toMatchObject([
    { user_id: ada, secret_hash: sha256(`owner:${OWNER_BOT}`) },
  ]);
  // Moved to another of the owner's accounts: that one takes over, and nothing is left behind.
  await link(ben, OWNER_BOT);
  expect(await linked()).toMatchObject([{ user_id: ben }]);
});

it("logging out stops the bot and deletes its keys, but never silences the owner's own bot", async () => {
  await link(ada, FRIEND_BOT);
  await link(ben, OWNER_BOT);
  telegram = [];
  for (const user of [ada, ben])
    await studio({ action: "unlink" }, { Authorization: `Bearer ${user}` });
  expect(telegram.map(({ method, bot }) => [method, bot])).toEqual([
    ["deleteWebhook", FRIEND_BOT],
  ]);
  expect(await linked()).toEqual([]);
});
