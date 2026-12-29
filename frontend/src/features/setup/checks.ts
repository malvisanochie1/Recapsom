import { Platform } from 'react-native';

import {
  checkRepoAccess,
  getLogin,
  hasStudioWorkflow,
  installStudioWorkflow,
  runStudioWorkflow,
  saveSecrets,
  StudioStepError,
  type Repo,
} from '@/features/github/github.api';
import { CHECK_TELEGRAM_WORKFLOW_FILE } from '@/features/github/studio-workflow';
import { connectStudioReports } from '@/features/reports/reports.api';
import { signIn } from '@/features/storage/b2.api';
import { limitToStorage, StorageNameTaken } from '@/features/storage/storage-key.api';
import { requestJson, ServiceError } from '@/lib/http';

import type { Step } from './steps';

export type Values = Record<string, string>;

export function parseRepo(text: string): Repo | null {
  const match = text
    .trim()
    .replace(/^https:\/\/github\.com\//, '')
    .match(/^([\w.-]+)\/([\w.-]+?)(\.git)?\/?$/);
  return match ? { owner: match[1], name: match[2] } : null;
}

function need(values: Values, key: string, label: string): string {
  const value = values[key]?.trim();
  if (!value) throw new Error(`Paste the ${label} first.`);
  return value;
}

function randomWord(length: number): string {
  const letters = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => letters[byte % letters.length]).join('');
}

/** A Telegram bot username that is almost certainly free, so nobody has to invent one. */
export function newBotUsername(): string {
  return `recapsom_${randomWord(6)}_bot`;
}

/** Telegram asks for a short name of its own for each app: letters and numbers only. */
export function newShortName(): string {
  return `recapsom${randomWord(5)}`;
}

/** Storage names are shared by everyone on Backblaze, so each person's is random. */
function newBucketName(): string {
  return `recapsom-studio-${randomWord(10)}`;
}

/** Makes the private storage and the key for only that. The pasted key is used for this once and then let go. */
async function prepareStorage(
  pasted: { keyId: string; appKey: string; bucket: string },
  update: (key: string, value: string) => void,
): Promise<string> {
  const ask = (bucket: string) => limitToStorage({ ...pasted, bucket });
  const limited = await ask(pasted.bucket || newBucketName()).catch((error: unknown) => {
    // A name someone else has (an old one from another Backblaze account, say) just gets a fresh one.
    if (error instanceof StorageNameTaken) return ask(newBucketName());
    throw error;
  });
  // Opening it from this device is the last proof; a new storage can take a few seconds to answer.
  await signIn(limited).catch(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    await signIn(limited);
  });
  update('b2KeyId', limited.keyId);
  update('b2AppKey', limited.appKey);
  update('b2Bucket', limited.bucket);
  update('limitedB2Key', limited.keyId);
  return limited.isNew
    ? 'Your private storage is ready, with its own key. You can delete the key you pasted from Backblaze now.'
    : 'Your private storage is ready.';
}

const TELEGRAM_ID_PROBLEMS: Record<string, string> = {
  telegramId: 'Telegram didn’t accept these two values. Copy App api_id and App api_hash again, in full.',
  telegram: 'Telegram didn’t accept your bot. Open the Telegram bot step and add its token again.',
};

/** Only the studio can sign in the way a recap does, so it tries the Telegram ID there (about a minute). */
async function checkTelegramId(values: Values, apiId: string, apiHash: string): Promise<string> {
  const repo = parseRepo(values.githubRepo ?? '');
  const token = values.githubToken?.trim();
  if (!token || !repo) throw new Error('Connect GitHub first: your studio does this check.');
  await connectStudioReports(token, repo);
  await saveSecrets(token, repo, {
    TELEGRAM_API_ID: apiId,
    TELEGRAM_API_HASH: apiHash,
    TELEGRAM_BOT_TOKEN: need(values, 'telegramToken', 'bot token in the Telegram bot step'),
  });
  try {
    await runStudioWorkflow(token, repo, CHECK_TELEGRAM_WORKFLOW_FILE);
  } catch (error) {
    if (!(error instanceof StudioStepError)) throw error;
    throw new Error(
      TELEGRAM_ID_PROBLEMS[error.reason] ??
        'Telegram isn’t answering right now. Tap Try again in a few minutes.',
    );
  }
  return 'It works. Send movies to your bot, and full videos will arrive in the chat.';
}

/**
 * Live check for one step. Resolves with a short confirmation, or throws a plain-words error.
 * `update` fills in values the app works out by itself, such as the storage name.
 */
export async function verifyStep(
  step: Step,
  values: Values,
  update: (key: string, value: string) => void = () => undefined,
): Promise<string> {
  switch (step.id) {
    case 'github': {
      const token = need(values, 'githubToken', 'token');
      const repo = parseRepo(need(values, 'githubRepo', 'repository'));
      if (!repo) throw new Error('Write the repository as owner/name, for example malvis/Recapsom.');
      const login = await getLogin(token);
      await checkRepoAccess(token, repo).catch((error: unknown) => {
        if (error instanceof ServiceError && (error.status === 403 || error.status === 404)) {
          throw new Error(
            `This key can't work in ${repo.owner}/${repo.name}. Make the key again and, under Repository access, pick ${repo.name}.`,
          );
        }
        throw error;
      });
      if (!(await hasStudioWorkflow(token, repo))) {
        await installStudioWorkflow(token, repo);
        await connectStudioReports(token, repo);
        return `Signed in as ${login}. The studio is installed in ${repo.name}.`;
      }
      return `Signed in as ${login}. ${repo.name} is ready.`;
    }
    case 'groq': {
      const key = need(values, 'groqKey', 'key');
      await requestJson('Groq', 'https://api.groq.com/openai/v1/models', {
        headers: { Authorization: `Bearer ${key}` },
      });
      return 'Groq accepted the key.';
    }
    case 'gemini': {
      const key = need(values, 'geminiKey', 'key');
      const models = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1';
      // Browsers can't send Google's key header across origins, so the web app passes it in the address.
      if (Platform.OS === 'web') await requestJson('Gemini', `${models}&key=${encodeURIComponent(key)}`);
      else await requestJson('Gemini', models, { headers: { 'x-goog-api-key': key } });
      return 'Gemini accepted the key.';
    }
    case 'backblaze': {
      const keyId = need(values, 'b2KeyId', 'keyID');
      const appKey = need(values, 'b2AppKey', 'applicationKey');
      return prepareStorage({ keyId, appKey, bucket: values.b2Bucket?.trim() ?? '' }, update);
    }
    case 'telegram': {
      const token = need(values, 'telegramToken', 'bot token');
      const chatId = need(values, 'telegramChatId', 'chat ID');
      await requestJson('Telegram', `https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: '✅ Recapsom is connected. Your recaps arrive here, and you can talk to me here to start one, check progress or see your credits.',
        }),
      });
      return 'A test message is on its way to your Telegram.';
    }
    case 'telegramId': {
      const apiId = need(values, 'telegramApiId', 'App api_id');
      const apiHash = need(values, 'telegramApiHash', 'App api_hash').toLowerCase();
      if (!/^\d{4,12}$/.test(apiId)) throw new Error('App api_id is only numbers. Copy it again.');
      if (!/^[0-9a-f]{32}$/.test(apiHash)) {
        throw new Error('App api_hash is 32 letters and numbers. Copy it again, in full.');
      }
      return checkTelegramId(values, apiId, apiHash);
    }
  }
}

/** The bot already works for a Recapsom account, so its messages can't be read here. */
export class BotInUse extends Error {
  constructor() {
    super(
      'This bot is already connected to a Recapsom account. Make a new one with /newbot and paste its token.',
    );
  }
}

/** Reads the chat ID of whoever last pressed Start on the bot. */
export async function findTelegramChatId(token: string): Promise<string> {
  if (!token.trim()) throw new Error('Paste the bot token first.');
  const updates = await requestJson<{ result: { message?: { chat?: { id: number; type: string } } }[] }>(
    'Telegram',
    `https://api.telegram.org/bot${token.trim()}/getUpdates`,
  ).catch((error: unknown) => {
    throw error instanceof ServiceError && error.status === 409 ? new BotInUse() : error;
  });
  const chat = [...updates.result].reverse().find((u) => u.message?.chat?.type === 'private')?.message?.chat;
  if (!chat) throw new ServiceError('Telegram', 404, 'Open your bot in Telegram and press Start.');
  return String(chat.id);
}

/**
 * The repository this key was made for. A key can see every public repository of its owner but can only
 * work in the ones picked for it, so each likely one is tried and the first the key can really use wins.
 */
export async function findStudioRepo(token: string): Promise<string | null> {
  if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token.trim())) return null;
  const auth = { Authorization: `Bearer ${token.trim()}`, Accept: 'application/vnd.github+json' };
  const repos = await requestJson<{ full_name: string; name: string }[]>(
    'GitHub',
    'https://api.github.com/user/repos?affiliation=owner&per_page=100&sort=updated',
    { headers: auth },
  );
  const rank = (name: string) => ['recapsom-studio', 'recapsom'].indexOf(name.toLowerCase());
  const likely = [
    ...repos.filter((repo) => rank(repo.name) >= 0).sort((a, b) => rank(a.name) - rank(b.name)),
    ...repos.filter((repo) => rank(repo.name) < 0),
  ].slice(0, 10);
  for (const repo of likely) {
    const usable = await requestJson(
      'GitHub',
      `https://api.github.com/repos/${repo.full_name}/actions/secrets/public-key`,
      {
        headers: auth,
      },
    ).then(
      () => true,
      () => false,
    );
    if (usable) return repo.full_name;
  }
  return null;
}

/** The new bot's username, for the button that opens it. */
export async function findBotUsername(token: string): Promise<string | null> {
  if (!/^\d{6,}:[\w-]{30,}$/.test(token.trim())) return null;
  const me = await requestJson<{ result: { username: string } }>(
    'Telegram',
    `https://api.telegram.org/bot${token.trim()}/getMe`,
  );
  return me.result.username;
}
