import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TelegramBot } from "./telegram-bot.js";

const item = (title: string, made: number, extra = {}) => ({
  title,
  made,
  bytes: 1.5e9,
  inTelegram: false,
  isMovie: false,
  ...extra,
});
const STORED = {
  used: 7.7e9,
  limit: 10e9,
  updated: 1_798_000_000,
  oldest: 2,
  items: [
    item("First", 1_797_000_001),
    item("Second", 1_797_000_002, { inTelegram: true }),
    item("Third", 1_797_000_003),
  ],
};

let bot: TelegramBot;

beforeEach(async () => {
  bot = await TelegramBot.start();
  bot.files.set("storage/usage.json", STORED);
});

afterEach(() => vi.unstubAllGlobals());

const buttons = (
  sent: { buttons: { text: string; callback_data: string }[] }[],
) => sent.at(-1)?.buttons.map((button) => button.text);

describe("making room from Telegram", () => {
  it.each([
    "help me free up my account",
    "free up storage",
    "abeg clear my storage",
    "/freeup",
  ])("asks what to delete when told: %s", async (text) => {
    const answer = await bot.write(text);
    expect(answer.at(-1)?.text).toContain("7.7 GB of 10 GB used");
    expect(buttons(answer)).toEqual([
      "The oldest 2 (3 GB)",
      "Everything finished (4.5 GB)",
      "Keep everything",
    ]);
    expect(bot.started).toEqual([]);
  });

  it("shows the names, warns about the only copies, and deletes exactly those after a yes", async () => {
    const [question] = await bot.tap("free:oldest");
    expect(question?.text).toContain("• First");
    expect(question?.text).toContain("• Second");
    expect(question?.text).not.toContain("Third");
    expect(question?.text).toContain("1 of these is only in your storage");
    expect(bot.started).toEqual([]);

    await bot.tap(question!.buttons[0]!.callback_data);
    expect(bot.started).toEqual([
      { workflow: "free-storage.yml", inputs: { until: "1797000002" } },
    ]);
  });

  it("goes straight to the names when the amount was said, and still waits for the yes", async () => {
    const [question] = await bot.write("free up storage, delete everything");
    expect(question?.text).toContain("This deletes 4.5 GB");
    expect(question?.buttons[0]?.callback_data).toBe("free:go:1797000003");
    expect(bot.started).toEqual([]);
  });

  it("deletes nothing after a no, or for a button it never made", async () => {
    expect((await bot.tap("free:keep")).at(-1)?.text).toContain(
      "nothing was deleted",
    );
    await bot.tap("free:go:0; rm");
    await bot.tap("free:go:");
    expect(bot.started).toEqual([]);
  });

  it("understands other words through the assistant", async () => {
    bot.assistant = {
      reply: "I deleted them.",
      action: "free_storage",
      settings: { clear: "oldest" },
    };
    const answer = await bot.write("my backblaze don full, comot the old ones");
    expect(answer).toHaveLength(1); // never the assistant's own claim
    expect(answer[0]?.text).toContain("Delete them?");
  });

  it("looks first when the studio has never listed what is stored", async () => {
    bot.files.set("storage/usage.json", {
      used: 7.7e9,
      limit: 10e9,
      updated: 1,
    });
    const answer = await bot.write("free up storage");
    expect(answer.at(-1)?.text).toContain("in about a minute");
    expect(bot.started).toEqual([
      { workflow: "free-storage.yml", inputs: { until: "0" } },
    ]);
  });

  it("says what to do when the studio is older than the bot", async () => {
    bot.isStudioOutdated = true;
    expect((await bot.tap("free:go:1797000002")).at(-1)?.text).toContain(
      "Open the app once",
    );
  });

  it("leaves other messages alone", async () => {
    for (const text of [
      "make 3 recaps of Room",
      "delete my account",
      "is it done?",
    ]) {
      const answer = await bot.write(text);
      expect(
        answer.some((sent) => sent.text.includes("What should I delete")),
        text,
      ).toBe(false);
    }
  });
});

describe("starting a recap when storage is full", () => {
  it("says so and offers to make room, instead of blaming the keys", async () => {
    bot.isStorageFull = true;
    bot.prepare({
      source: { type: "url", url: "https://example.com/movie.mp4" },
      title: "Kyle",
      recaps: 1,
      minutes: 10,
      voice: "andrew",
      language: "en",
      speed: null,
    });
    const answer = await bot.tap("start");
    expect(answer[0]?.text).toContain("Your storage is full");
    expect(answer.map((sent) => sent.text).join()).not.toMatch(/keys/);
    expect(buttons(answer)).toContain("Everything finished (4.5 GB)");
  });
});
