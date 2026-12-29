import { loadValues } from '@/features/setup/keys.store';
import { requestJson, ServiceError } from '@/lib/http';

import type { ChatMessage } from './assistant.store';

export const ACTIONS = [
  'none',
  'new_recap',
  'status',
  'credits',
  'trending',
  'free_storage',
  'resume',
  'revoice',
  'voices',
  'telegram',
  'keys',
] as const;

export type Action = (typeof ACTIONS)[number];

export interface Plan {
  reply: string;
  action: Action;
  settings: {
    title?: string;
    recaps?: number;
    minutes?: number;
    language?: string;
    captions?: string;
    voice?: string;
    region?: string;
    days?: number;
  };
}

// Groq retires models now and then; the first that answers is used.
const MODELS = ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];

const BRAIN = `You are the Recapsom assistant inside the Recapsom app. Recapsom turns a movie the user supplies into
movie recap videos: it watches the movie once, writes lesson-driven recaps (a hook, the full story in film order,
then the lesson), voices them, cuts matching footage with camera moves, erases burned-in logos, adds animated
captions, and makes three videos per recap (full wide for YouTube/Facebook, full tall and a 3-minute tall version
for TikTok/Instagram) plus a posting kit (titles, a full description with chapters, tags, captions for each
platform). The heavy work runs on the user's own GitHub; videos are stored privately in their Backblaze. Finished
videos and the movies sent are deleted 7 days after a recap is finished, so they should be downloaded before then;
the titles, descriptions, tags and captions stay, and a recap can be made again by sending the movie again.

Languages of a recap: en (English), hi (Hindi), es (Spanish), pt (Portuguese). Captions can be in a different
language than the voice (e.g. Hindi voice with English captions). Voices: English andrew, brian, christopher, guy,
steffan, ryan (British), ava, emma, abeo and ezinne (Nigerian accent); Hindi madhur, swara; Spanish jorge, dalia;
Portuguese antonio, francisca; or mix. Length 3 to 30 minutes (at least 10 by default), 1 to 4 recaps per movie.

Actions you can take:
- "new_recap": set up a new recap. Fill settings with what he said (title, recaps, minutes, language, captions,
  voice). The New recap screen opens with these filled in; he adds the movie file or link there and taps Start.
  Recapsom never downloads movies itself, so the movie always comes from him.
- "status": how his recaps are doing (use the live state below to answer).
- "credits": how many more recaps fit today.
- "trending": movies gaining the most YouTube views now; settings.region NG, IN, US or World; settings.days 3 or 7.
- "free_storage": make room in storage by deleting finished recaps, the oldest ones or all of them (he sees the names
  and confirms on the Storage card).
- "resume": continue the latest recap that stopped, keeping finished parts.
- "revoice": make the latest finished recap again in another voice (settings.voice), same scripts, no new writing.
- "voices": play the voice samples here so he can hear them.
- "telegram": explain and open the Telegram connection. A bot sends updates and takes orders by chat; with their own
  free Telegram ID added too, movies can be sent to the bot and full videos arrive in the chat.
- "keys": open the keys setup.
- "none": just reply.

Understand him however he writes: slang, Pidgin, typos, half sentences, several wishes at once. Decide whether
Recapsom can do what he asks with these actions. If yes, choose the action and say in a few words what will happen.
If not, say plainly that Recapsom can't do that yet and offer the closest thing it can do. Never pretend something
was done. Things Recapsom cannot do: download movies by itself, post to social media, edit a finished video by
hand, change a finished recap's story without making it again, recaps over 30 minutes, other languages.
Keep replies short, warm and plain, no technical words.

Reply with JSON only: {"reply": string, "action": one of the actions, "settings": {...}}.`;

/** Reads the message with the live state and picks a reply and an action. */
export async function think(text: string, history: ChatMessage[], state: string): Promise<Plan> {
  const values = await loadValues();
  const key = values.groqKey?.trim() ?? '';
  const messages = [
    { role: 'system', content: `${BRAIN}\n\nLIVE STATE:\n${state}` },
    ...history
      .slice(-12)
      .map((m) => ({ role: m.from === 'me' ? 'user' : 'assistant', content: m.text.slice(0, 800) })),
    { role: 'user', content: text.slice(0, 1000) },
  ];
  let last: unknown = null;
  for (const model of MODELS) {
    try {
      const reply = await requestJson<{ choices: { message: { content: string } }[] }>(
        'Groq',
        'https://api.groq.com/openai/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages,
            temperature: 0.3,
            response_format: { type: 'json_object' },
          }),
        },
      );
      return parsePlan(reply.choices[0]?.message.content ?? '');
    } catch (error) {
      last = error;
      // Another model won't help when the key itself was refused.
      if (error instanceof ServiceError && error.kind === 'key') break;
    }
  }
  throw last instanceof Error
    ? last
    : new Error('The assistant could not answer right now. Try again shortly.');
}

function parsePlan(content: string): Plan {
  const raw = JSON.parse(content) as Record<string, unknown>;
  const action = ACTIONS.includes(raw.action as Action) ? (raw.action as Action) : 'none';
  const given = (raw.settings ?? {}) as Record<string, unknown>;
  const text = (value: unknown, length: number) =>
    typeof value === 'string' ? value.trim().slice(0, length) : undefined;
  const number = (value: unknown) =>
    typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  const recaps = number(given.recaps);
  const minutes = number(given.minutes);
  const days = number(given.days);
  return {
    reply: (text(raw.reply, 1200) ?? '').trim(),
    action,
    settings: {
      title: text(given.title, 120),
      recaps: Number.isFinite(recaps) ? recaps : undefined,
      minutes: Number.isFinite(minutes) ? minutes : undefined,
      language: text(given.language, 4)?.toLowerCase(),
      captions: text(given.captions, 4)?.toLowerCase(),
      voice: text(given.voice, 20)?.toLowerCase(),
      region: text(given.region, 6),
      days: days === 7 ? 7 : 3,
    },
  };
}
