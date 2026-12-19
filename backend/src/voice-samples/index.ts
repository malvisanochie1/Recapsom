/**
 * Records one short sample per narrator voice, for the app's "Hear it" preview and the bot's voice picker.
 * - <folder>/<voice>.mp3: natural speed; the app plays it faster with pitch kept.
 * - <folder>/at-speed/<voice>.mp3: at the voice's starting speed, exactly as a recap sounds.
 * Starting speeds are measured and printed: English voices are brought to the pace of Andrew at 1.4x; each
 * other language reads its own translation of the line, matched to that language's first voice at 1.3x.
 * Needs the edge-tts command (pip install edge-tts).
 * Usage: npm run voice-samples -- <output folder>
 */
import { execFileSync } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const SAMPLES: Record<string, string> = {
  en:
    "On their fifth anniversary, his wife disappeared, and the whole country decided he killed her. " +
    "He didn't. She's alive, watching him on the news, and she's the one who planned all of it.",
  hi:
    "शादी की पाँचवीं सालगिरह पर उसकी पत्नी गायब हो गई, और पूरे देश ने मान लिया कि उसी ने उसे मारा है। " +
    "पर ऐसा नहीं था। वो ज़िंदा है, टीवी पर उसे देख रही है, और ये सब उसी का प्लान था।",
  es:
    "En su quinto aniversario, su esposa desapareció, y todo el país decidió que él la había matado. " +
    "No fue así. Ella está viva, mirándolo en las noticias, y fue ella quien lo planeó todo.",
  pt:
    "No quinto aniversário de casamento, a esposa dele desapareceu, e o país inteiro decidiu que ele a matou. " +
    "Mas não foi isso. Ela está viva, assistindo a ele no jornal, e foi ela quem planejou tudo.",
};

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
  madhur: "hi-IN-MadhurNeural",
  swara: "hi-IN-SwaraNeural",
  jorge: "es-MX-JorgeNeural",
  dalia: "es-MX-DaliaNeural",
  antonio: "pt-BR-AntonioNeural",
  francisca: "pt-BR-FranciscaNeural",
};

/** Each language's pace is set by its first voice at this speed; the others are matched to it. */
const REFERENCES: Record<string, [string, number]> = {
  en: ["andrew", 1.4],
  hi: ["madhur", 1.3],
  es: ["jorge", 1.3],
  pt: ["antonio", 1.3],
};

function languageOf(voice: string): string {
  return voice.split("-")[0] ?? "en";
}

const ATTEMPTS = 5;

/**
 * Uses the same edge-tts tool the studio voices recaps with, so samples sound exactly like recaps.
 * The voice service drops connections now and then, so each sample is tried a few times.
 */
function record(voice: string, out: string, rate = "+0%"): void {
  const text = SAMPLES[languageOf(voice)] ?? SAMPLES.en ?? "";
  const args = [
    "--voice",
    voice,
    `--rate=${rate}`,
    "--pitch=-2Hz",
    "--text",
    text,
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
for (const [name, voice] of Object.entries(VOICES)) {
  const [reference, referenceSpeed] = REFERENCES[languageOf(voice)] ?? [
    "andrew",
    1.4,
  ];
  const target = (natural[reference] ?? 1) / referenceSpeed;
  const speed = Math.min(
    2,
    Math.max(1, Math.round(((natural[name] ?? target) / target) * 10) / 10),
  );
  record(
    voice,
    join(folder, "at-speed", `${name}.mp3`),
    `${Math.round((speed - 1) * 100) >= 0 ? "+" : ""}${Math.round((speed - 1) * 100)}%`,
  );
  process.stdout.write(`${name} ${speed}\n`);
}
