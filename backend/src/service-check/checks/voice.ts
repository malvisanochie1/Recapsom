import { createWriteStream } from "node:fs";
import { stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";

import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

import { CheckError } from "../../lib/errors.js";
import { paths, SAMPLE_TEXT } from "../context.js";

const VOICE = "en-US-AndrewMultilingualNeural";

export async function checkVoice(): Promise<string> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(VOICE, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(SAMPLE_TEXT, { rate: "-5%" });
    await pipeline(audioStream, createWriteStream(paths.voice));
  } catch (error) {
    const reason = error instanceof Error ? error.name : "unknown";
    throw new CheckError(`Microsoft voice refused: ${reason}`);
  } finally {
    tts.close();
  }

  const { size } = await stat(paths.voice).catch(() => ({ size: 0 }));
  if (size < 5_000) throw new CheckError("voice file came back empty");
  return `${Math.round(size / 1024)} KB of speech generated from GitHub`;
}
