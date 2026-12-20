/**
 * Runs one recap job with the engine and makes sure the owner always hears the outcome.
 * Usage: npm run recap -- --job <id> [--recaps 3] [--minutes 10] [--voice andrew|…|madhur|mix] [--language en|hi|es|pt] [--speed 1.0-2.0]
 *        npm run recap -- --job <id> --rerender <recap number>
 *        npm run recap -- --job <id> --kit <recap number>
 */
import { spawn } from "node:child_process";
import { parseArgs } from "node:util";

import { sendMessage } from "../lib/telegram.js";

const JOB_PATTERN =
  /^(archive:[A-Za-z0-9._-]{1,100}|again:[A-Za-z0-9_-]{6,64}|revoice:[A-Za-z0-9_-]{6,64}|[A-Za-z0-9_-]{6,64})$/;
const ENGINE_REPORTED = 2;
const VOICES = new Set([
  ...[
    "andrew",
    "brian",
    "christopher",
    "guy",
    "steffan",
    "ryan",
    "ava",
    "emma",
    "abeo",
    "ezinne",
  ],
  ...["madhur", "swara", "jorge", "dalia", "antonio", "francisca", "mix"],
]);
const LANGUAGES = new Set(["en", "hi", "es", "pt"]);

function readOptions(): string[] {
  const { values } = parseArgs({
    options: {
      job: { type: "string" },
      recaps: { type: "string" },
      minutes: { type: "string" },
      voice: { type: "string" },
      language: { type: "string" },
      captions: { type: "string" },
      speed: { type: "string" },
      rerender: { type: "string" },
      kit: { type: "string" },
    },
  });
  if (!values.job || !JOB_PATTERN.test(values.job)) {
    throw new Error("a valid --job is required");
  }
  if (values.rerender !== undefined) {
    const recap = Number(values.rerender);
    if (!Number.isInteger(recap) || recap < 1 || recap > 5)
      throw new Error("--rerender needs a recap number");
    return ["rerender", "--job", values.job, "--recap", String(recap)];
  }
  if (values.kit !== undefined) {
    const recap = Number(values.kit);
    if (!Number.isInteger(recap) || recap < 1 || recap > 5)
      throw new Error("--kit needs a recap number");
    return ["kit", "--job", values.job, "--recap", String(recap)];
  }
  const args = ["run", "--job", values.job];
  const recaps = Number(values.recaps);
  if (Number.isInteger(recaps) && recaps >= 1 && recaps <= 5)
    args.push("--recaps", String(recaps));
  const minutes = Number(values.minutes);
  if (Number.isFinite(minutes) && minutes >= 3 && minutes <= 30)
    args.push("--minutes", String(minutes));
  if (values.voice && VOICES.has(values.voice))
    args.push("--voice", values.voice);
  if (values.language && LANGUAGES.has(values.language))
    args.push("--language", values.language);
  const speed = Number(values.speed?.replace(/x$/, ""));
  if (values.speed && Number.isFinite(speed) && speed >= 1 && speed <= 2)
    args.push("--speed", speed.toFixed(1));
  return args;
}

function runEngine(args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const engine = spawn("recapsom", args, {
      stdio: "inherit",
      env: process.env,
    });
    engine.on("error", () => resolve(1));
    engine.on("close", (code) => resolve(code ?? 1));
  });
}

async function main(): Promise<void> {
  const code = await runEngine(readOptions());
  if (code !== 0 && code !== ENGINE_REPORTED) {
    await sendMessage(
      "❌ Recapsom could not start the job. Check the keys in Settings, then run it again.",
    ).catch(() => undefined);
  }
  process.exitCode = code === 0 ? 0 : 1;
}

await main();
