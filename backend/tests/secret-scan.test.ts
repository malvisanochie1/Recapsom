import { describe, expect, it } from "vitest";

import { keysIn } from "../src/secret-scan/patterns.js";

// Put together here, so this file itself never holds anything that looks like a key.
const filler = (length: number) => "a1B2c3D4e5".repeat(10).slice(0, length);
const EXAMPLES: Record<string, string> = {
  "Groq key": `gsk_${filler(52)}`,
  "Google key": `AIza${filler(35)}`,
  "Telegram bot token": `1234567890:AA${filler(33)}`,
  "GitHub token": `github_pat_${filler(82)}`,
  "Backblaze key": `K005${filler(27)}`,
  "Supabase key": `sb_secret_${filler(31)}`,
  "private key": ["-----BEGIN", "PRIVATE KEY-----"].join(" "),
};

describe("the search for saved keys", () => {
  it.each(Object.entries(EXAMPLES))("recognises a %s", (kind, key) => {
    expect(keysIn(`const value = '${key}';`)).toEqual([kind]);
  });

  it("leaves ordinary code and key names alone", () => {
    expect(
      keysIn("GROQ_API_KEY: ${{ secrets.GROQ_API_KEY }} // starts with gsk_"),
    ).toEqual([]);
    expect(
      keysIn('"integrity": "sha512-K005aaBBccDDeeFFggHHiiJJkkLLmmNNooPP=="'),
    ).toEqual([]);
  });
});
