import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";

import { requireEnv } from "../../lib/env.js";
import { CheckError } from "../../lib/errors.js";
import { requestJson } from "../../lib/http.js";
import { paths } from "../context.js";

const API = "https://api.groq.com/openai/v1";
const SCRIPT_MODELS = ["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "llama-3.1-8b-instant"];

interface ModelList {
  data: { id: string }[];
}
interface Transcript {
  text?: string;
}
interface ChatReply {
  choices: { message: { content?: string | null } }[];
}

export async function checkGroq(): Promise<string> {
  const auth = { Authorization: `Bearer ${requireEnv("GROQ_API_KEY")}` };
  const models = (await requestJson<ModelList>(`${API}/models`, { headers: auth })).data.map((m) => m.id);

  const whisper =
    models.find((m) => m === "whisper-large-v3-turbo") ?? models.find((m) => m.startsWith("whisper"));
  if (!whisper) throw new CheckError("no Whisper model available");
  if (!existsSync(paths.voice)) throw new CheckError("no audio to transcribe (voice check failed)");

  const form = new FormData();
  form.set("model", whisper);
  form.set("response_format", "json");
  form.set("file", new Blob([await readFile(paths.voice)], { type: "audio/mpeg" }), "sample.mp3");
  const transcript = await requestJson<Transcript>(`${API}/audio/transcriptions`, {
    headers: auth,
    body: form,
    timeoutMs: 120_000,
  });
  if (!transcript.text?.toLowerCase().includes("money")) {
    throw new CheckError("transcription came back wrong");
  }

  const writer = SCRIPT_MODELS.find((m) => models.includes(m));
  if (!writer) throw new CheckError("no script-writing model available");
  const reply = await requestJson<ChatReply>(`${API}/chat/completions`, {
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: writer,
      max_tokens: 300,
      messages: [{ role: "user", content: "Reply with the single word: ready" }],
    }),
  });
  if (!reply.choices[0]?.message.content?.trim()) {
    throw new CheckError(`${writer} returned an empty reply`);
  }
  return `transcribed with ${whisper}; script model ${writer}`;
}
