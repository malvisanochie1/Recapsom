/**
 * Live check of every external service Recapsom depends on.
 * Public logs show only pass or fail per service; details and a voice
 * sample go privately to Telegram.
 */
import { existsSync } from "node:fs";

import { CheckError } from "../lib/errors.js";
import { sendAudio, sendMessage } from "../lib/telegram.js";
import { checkBackblaze } from "./checks/backblaze.js";
import { checkGemini } from "./checks/gemini.js";
import { checkGroq } from "./checks/groq.js";
import { checkVoice } from "./checks/voice.js";
import { paths } from "./context.js";

const CHECKS: [name: string, run: () => Promise<string>][] = [
  ["Microsoft voice (SayIt engine)", checkVoice],
  ["Groq (Whisper + script)", checkGroq],
  ["Gemini vision", checkGemini],
  ["Backblaze B2", checkBackblaze],
];

/** Public log line: service name and outcome only. */
function logLine(line: string): void {
  process.stdout.write(`${line}\n`);
}

interface Result {
  name: string;
  ok: boolean;
  detail: string;
}

async function runChecks(): Promise<Result[]> {
  const results: Result[] = [];
  for (const [name, run] of CHECKS) {
    try {
      results.push({ name, ok: true, detail: await run() });
    } catch (error) {
      const detail = error instanceof CheckError ? error.message : `unexpected ${(error as Error)?.name ?? "error"}`;
      results.push({ name, ok: false, detail });
    }
    const last = results.at(-1)!;
    logLine(last.ok ? `${name}: pass` : `${name}: FAIL (${last.detail})`);
  }
  return results;
}

async function sendReport(results: Result[]): Promise<boolean> {
  const lines = results.map((r) => `${r.ok ? "✅" : "❌"} ${r.name}\n   ${r.detail}`);
  try {
    await sendMessage(["Recapsom service check", "", ...lines].join("\n"));
    if (existsSync(paths.voice)) await sendAudio(paths.voice, "Recapsom voice check");
    logLine("Telegram: pass");
    return true;
  } catch (error) {
    logLine(`Telegram: FAIL (${error instanceof CheckError ? error.message : "unexpected"})`);
    return false;
  }
}

const results = await runChecks();
const delivered = await sendReport(results);
process.exitCode = delivered && results.every((r) => r.ok) ? 0 : 1;
