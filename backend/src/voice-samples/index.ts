/**
 * Records one short sample per narrator voice at natural speed, for the app's "Hear it" preview.
 * The app plays them faster with pitch kept, which matches how the recaps are voiced.
 * Usage: npm run voice-samples -- <output folder>
 */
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
};

async function record(voice: string, out: string): Promise<void> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(SAMPLE, { pitch: "-2Hz" });
    await pipeline(audioStream, createWriteStream(out));
  } finally {
    tts.close();
  }
}

const folder = process.argv[2] ?? "voice-samples";
await mkdir(folder, { recursive: true });
for (const [name, voice] of Object.entries(VOICES)) {
  await record(voice, join(folder, `${name}.mp3`));
  process.stdout.write(`recorded ${name}\n`);
}
