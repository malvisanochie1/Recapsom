/**
 * Records one short sample per narrator voice, for the app's "Hear it" preview and the bot's voice picker.
 * - <folder>/<voice>.mp3: natural speed; the app plays it faster with pitch kept.
 * - <folder>/at-speed/<voice>.mp3: at the voice's starting speed, exactly as a recap sounds.
 * Starting speeds are measured: each voice is brought to the pace of Andrew at 1.4x, and printed.
 * Usage: npm run voice-samples -- <output folder>
 */
import { execFileSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";

import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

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

async function record(voice: string, out: string, rate = "+0%"): Promise<void> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(SAMPLE, { pitch: "-2Hz", rate });
    await pipeline(audioStream, createWriteStream(out));
  } finally {
    tts.close();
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
  await record(voice, file);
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
