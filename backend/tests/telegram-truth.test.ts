import { afterEach, describe, expect, it, vi } from "vitest";

import { TelegramBot } from "./telegram-bot.js";

afterEach(() => vi.unstubAllGlobals());

const FRIEND = {
  botToken: "1:friend",
  githubToken: "token",
  githubRepo: "friend/recapsom-studio",
  groqKey: "groq",
  b2KeyId: "id",
  b2AppKey: "key",
  b2Bucket: "bucket",
};
const SETUP = {
  source: { type: "url", url: "https://films.example/kyle.mp4" },
  title: "KYLE",
  recaps: 1,
  minutes: 10,
  voice: "ryan",
  language: "en",
  speed: 1.2,
  formats: "both",
};
const file = { video: { file_name: "KYLE.mp4", file_size: 2e9, mime_type: "video/mp4" } };

describe("a movie sent to the chat", () => {
  it("is refused at once, with the way to fix it, while the Telegram ID is missing", async () => {
    // Linked before Telegram IDs existed, or since without one: the same answer.
    for (const linked of [FRIEND, { ...FRIEND, hasTelegramId: false }]) {
      const bot = await TelegramBot.start(linked);
      const [answer] = await bot.send(file);
      expect(answer?.text).toContain("/setup?step=telegramId");
      expect(answer?.text).toContain("/new");
      expect((await bot.write("/help"))[0]?.text).toContain("Send me a link to a movie");
    }
  });

  it("is taken once the Telegram ID is there", async () => {
    const bot = await TelegramBot.start({ ...FRIEND, hasTelegramId: true });
    expect((await bot.send(file))[0]?.text).toContain("What's the movie called?");
  });
});

describe("when a recap can't start, the bot says what is really wrong", () => {
  it.each([
    ["GitHub", "/setup?step=github"],
    ["Backblaze", "/setup?step=backblaze"],
  ] as const)("a key %s refused is named", async (service, step) => {
    const bot = await TelegramBot.start(FRIEND);
    bot.prepare(SETUP);
    bot.refusedBy = service;
    const answer = await bot.tap("start");
    expect(answer.at(-1)?.text).toContain(`${service} no longer accepts your key`);
    expect(answer.at(-1)?.text).toContain(step);
  });

  it("our own trouble is never blamed on a key", async () => {
    const bot = await TelegramBot.start(FRIEND);
    bot.prepare(SETUP);
    bot.isGitHubDown = true;
    const text = (await bot.tap("start")).at(-1)?.text ?? "";
    expect(text).toContain("on my side, not with your keys");
    expect(text).not.toMatch(/setup\?step/);
  });
});

describe("one run", () => {
  it("is never given more recaps than it can finish", async () => {
    const bot = await TelegramBot.start(FRIEND);
    bot.prepare({ ...SETUP, recaps: 4, minutes: 30 });
    const answer = (await bot.tap("speed:1.2")).at(-1);
    expect(answer?.text).toContain("one run can finish 2 recaps at most");
    expect(answer?.buttons.map((button) => button.text)).toEqual(["1", "2"]);
  });

  it("only offers lengths that fit the number of recaps", async () => {
    const bot = await TelegramBot.start(FRIEND);
    bot.prepare({ ...SETUP, recaps: 3, minutes: undefined });
    const answer = (await bot.tap("speed:1.2")).at(-1);
    expect(answer?.buttons.map((button) => button.text)).toEqual(["3 min", "5 min", "10 min", "12 min", "15 min", "20 min"]);
  });
});

describe("long, short or both", () => {
  it("asks which videos to make, and the job says so", async () => {
    const bot = await TelegramBot.start(FRIEND);
    bot.prepare({ ...SETUP, formats: undefined });
    const asked = (await bot.write("again")).at(-1);
    expect(asked?.buttons.map((button) => button.text)).toEqual(["Both", "Long (YouTube)", "Short (TikTok)"]);
    const ready = (await bot.tap("formats:long")).at(-1);
    expect(ready?.text).toContain("wide and tall full videos only");
  });
});

describe("typed answers", () => {
  const asked = { source: SETUP.source, title: "KYLE" };

  it("offers one recap and short lengths, and takes a typed number for either", async () => {
    const bot = await TelegramBot.start(FRIEND);
    bot.prepare(asked);
    expect((await bot.write("again")).at(-1)?.buttons.map((button) => button.text)).toContain("1");
    expect((await bot.write("1")).at(-1)?.text).toContain("type any length from 3 to 30 minutes");
    expect((await bot.write("3 min")).at(-1)?.text).toContain("What should it make?");
    expect((await bot.write("short")).at(-1)?.text).toContain("Which language");
    expect(bot.draft()).toMatchObject({ recaps: 1, minutes: 3, formats: "short" });
  });

  it("says which numbers fit, instead of asking the same thing again", async () => {
    const bot = await TelegramBot.start(FRIEND);
    bot.prepare({ ...asked, recaps: 3 });
    expect((await bot.write("45")).at(-1)?.text).toBe("Type a length from 3 to 30 minutes.");
    expect((await bot.write("30")).at(-1)?.text).toContain("2 recaps at most");
  });

  it("reads a voice and speed typed out of turn, and asks only for what is still missing", async () => {
    const bot = await TelegramBot.start(FRIEND);
    bot.prepare({ ...asked, recaps: 1 });
    bot.assistant = { voice: "ezinne", speed: 1.0 };
    const next = (await bot.write("Ezinne (Nigerian) speed 1.0")).at(-1);
    expect(bot.draft()).toMatchObject({ voice: "ezinne", speed: 1, language: "en" });
    expect(next?.text).toContain("How long should each recap be?");
  });
});

describe("a recap that is over", () => {
  const recaps = [{ job_id: "job-abcdef", title: "KYLE", created_at: new Date() }];

  it("says its videos were deleted after a week, and asks for the movie before a new voice", async () => {
    const bot = await TelegramBot.start(FRIEND);
    bot.recaps = recaps;
    const results = [{ number: 1, title: "KYLE", link: "https://x", deletedAt: 1_798_000_000 }];
    bot.files.set("jobs/job-abcdef/status.json", { stage: "done", updated: 1, results, movieDeleted: true });
    expect((await bot.write("/status"))[0]?.text).toContain("deleted after a week");
    bot.assistant = { reply: "", action: "revoice", settings: { voice: "guy" }, voice: "guy" };
    expect((await bot.write("change the voice to guy")).at(-1)?.text).toContain("Make it again");
    expect(bot.started).toEqual([]);
  });

  it("is not started twice while it waits in line", async () => {
    const bot = await TelegramBot.start(FRIEND);
    bot.recaps = recaps;
    bot.runs = [{ status: "pending", display_title: "Recap job-abcdef" }];
    bot.files.set("jobs/job-abcdef/status.json", { stage: "queued", updated: 1 });
    expect((await bot.write("/resume"))[0]?.text).toContain("already in line");
    expect(bot.started).toEqual([]);
  });
});

it("gives no number of recaps a day before one was measured", async () => {
  const bot = await TelegramBot.start(FRIEND);
  expect((await bot.write("/credits"))[0]?.text).toContain("Not measured yet");
  bot.files.set("usage/meter.json", { perRecap: { flash: 5 }, recapBytes: 1e9 });
  expect((await bot.write("/credits"))[0]?.text).toContain("4 more recaps today");
});
