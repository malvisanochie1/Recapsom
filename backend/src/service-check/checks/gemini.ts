import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

import { requireEnv } from "../../lib/env.js";
import { CheckError } from "../../lib/errors.js";
import { requestJson } from "../../lib/http.js";
import { paths } from "../context.js";

const API = "https://generativelanguage.googleapis.com/v1beta";
const run = promisify(execFile);

interface ModelList {
  models?: { name: string; supportedGenerationMethods?: string[] }[];
}
interface GenerateReply {
  candidates?: { content?: { parts?: { text?: string }[] } }[];
}

async function pickFlashLite(key: string): Promise<string> {
  const listing = await requestJson<ModelList>(`${API}/models?pageSize=200`, {
    headers: { "x-goog-api-key": key },
  });
  const lite = (listing.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .filter((n) => n.includes("flash-lite") && !n.includes("preview") && !n.includes("exp"))
    .sort()
    .reverse();
  if (!lite[0]) throw new CheckError("no Flash-Lite model available");
  return lite[0];
}

async function makeTestFrame(): Promise<void> {
  await run("ffmpeg", [
    "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:duration=1",
    "-frames:v", "1", paths.frame,
  ]);
}

export async function checkGemini(): Promise<string> {
  const key = requireEnv("GEMINI_API_KEY");
  const model = await pickFlashLite(key);
  await makeTestFrame();

  let reply: GenerateReply;
  try {
    reply = await requestJson<GenerateReply>(`${API}/models/${model}:generateContent`, {
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{
          parts: [
            { text: "Describe this image in one short sentence." },
            { inline_data: { mime_type: "image/jpeg", data: (await readFile(paths.frame)).toString("base64") } },
          ],
        }],
      }),
    });
  } catch (error) {
    throw new CheckError(`${model}: ${error instanceof Error ? error.message : "failed"}`);
  }

  const text = reply.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!text) throw new CheckError("vision reply was empty");
  return `${model} saw the test frame: "${text.slice(0, 120)}"`;
}
