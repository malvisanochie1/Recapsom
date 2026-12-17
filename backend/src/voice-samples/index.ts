/**
 * Records one short sample per narrator voice, for the app's "Hear it" preview and the bot's voice picker.
 * - <folder>/<voice>.mp3: natural speed; the app plays it faster with pitch kept.
 * - <folder>/at-speed/<voice>.mp3: at the voice's starting speed, exactly as a recap sounds.
 * Starting speeds are measured: each voice is brought to the pace of Andrew at 1.4x, and printed.
 * Needs the edge-tts command (pip install edge-tts).
 * Usage: npm run voice-samples -- <output folder>
 */
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const SAMPLE =
  "On their fifth anniversary, his wife disappeared, and the whole country decided he killed her. " +
  "He didn't. She's alive, watching him on the news, and she's the one who planned all of it.";

const VOICES: Record<string, string> = {
  andrew: "en-US-AndrewMultilingualNeural",
  brian: "en-US-BrianMultilingualNeural",
  christopher: "en-US-ChristopherNeural",
  guy: "en-US-GuyNeural",
  steffan: "en-US-SteffanNeural",
  ryan: "en-GB-RyanNeural",
  ava: "en-US-AvaMultilingualNeural",
  emma: "en-US-EmmaMultilingualNeural",
  abeo: "en-NG-AbeoNeural",
  ezinne: "en-NG-EzinneNeural",
};

const REFERENCE = "andrew";
const REFERENCE_SPEED = 1.4;

const ATTEMPTS = 5;

/**
 * Uses the same edge-tts tool the studio voices recaps with, so samples sound exactly like recaps.
 * The voice service drops connections now and then, so each sample is tried a few times.
 */
function record(voice: string, out: string, rate = "+0%"): void {
  const args = [
    "--voice",
    voice,
    `--rate=${rate}`,
    "--pitch=-2Hz",
    "--text",
    SAMPLE,
    "--write-media",
    out,
  ];
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync("edge-tts", args, { stdio: "ignore" });
      return;
    } catch (error) {
      if (attempt === ATTEMPTS) throw error;
      execFileSync("sleep", [String(attempt * 15)]);
    }
  }
}

function seconds(file: string): number {
  const out = execFileSync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "csv=p=0",
    file,
  ]);
  return Number(String(out).trim());
}

const folder = process.argv[2] ?? "voice-samples";
await mkdir(join(folder, "at-speed"), { recursive: true });
const natural: Record<string, number> = {};
for (const [name, voice] of Object.entries(VOICES)) {
  const file = join(folder, `${name}.mp3`);
  record(voice, file);
  natural[name] = seconds(file);
}
const target = (natural[REFERENCE] ?? 1) / REFERENCE_SPEED;
for (const [name, voice] of Object.entries(VOICES)) {
  const speed = Math.min(
    2,
    Math.max(1, Math.round(((natural[name] ?? target) / target) * 10) / 10),
  );
  await record(
    voice,
    join(folder, "at-speed", `${name}.mp3`),
    `${Math.round((speed - 1) * 100) >= 0 ? "+" : ""}${Math.round((speed - 1) * 100)}%`,
  );
  process.stdout.write(`${name} ${speed}\n`);
}
