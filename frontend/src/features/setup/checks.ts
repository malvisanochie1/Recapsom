import { Platform } from 'react-native';

import {
  checkRepoAccess,
  getLogin,
  hasStudioWorkflow,
  installStudioWorkflow,
  runStudioWorkflow,
  StudioStepError,
  updateStorageWorkflow,
  saveSecrets,
  type Repo,
} from '@/features/github/github.api';
import { PREPARE_STORAGE_WORKFLOW_FILE } from '@/features/github/studio-workflow';
import { connectStudioReports } from '@/features/reports/reports.api';
import { signIn } from '@/features/storage/b2.api';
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

/** Backblaze bucket names are shared by everyone, so the name carries the person's name and a random tail. */
function newBucketName(login: string): string {
  const name = login
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 30);
  return `recapsom-${name || 'studio'}-${randomWord(6)}`;
}

function storageProblem(reason: string): string {
  if (reason === 'key-refused') {
    return 'Backblaze refused this key. Copy the keyID and the applicationKey again, in full, from the same new key.';
  }
  if (reason === 'key-cannot-make-storage') {
    return 'This key can\'t make storage. Make a new key with Add a New Application Key, keep "All" buckets and Read and Write, then paste it.';
  }
  return 'Your storage couldn’t be set up just now. Tap Try again in a few minutes.';
}

/**
 * Makes the private storage with the studio's own one-off job: the bucket, its web access and
 * a rule that keeps only the latest copy of each file. Browsers can't create buckets themselves.
 */
async function prepareStorage(values: Values, keyId: string, appKey: string): Promise<string> {
  const token = values.githubToken?.trim();
  const repo = parseRepo(values.githubRepo ?? '');
  if (!token || !repo) {
    throw new Error(
      'The GitHub key is missing on this device. Open the GitHub step above and connect it; this Backblaze key stays filled in.',
    );
  }
  // An older studio may have an older storage job: bring it up to date first.
  await updateStorageWorkflow(token, repo).catch(() => false);
  // From here on, a stop on GitHub reports its reason to the owner by itself.
  await connectStudioReports(token, repo);
  let bucket = values.b2Bucket?.trim() || newBucketName(await getLogin(token));
  for (let attempt = 0; ; attempt += 1) {
    await saveSecrets(token, repo, { B2_KEY_ID: keyId, B2_APP_KEY: appKey, B2_BUCKET_NAME: bucket });
    try {
      await runStudioWorkflow(token, repo, PREPARE_STORAGE_WORKFLOW_FILE);
      break;
    } catch (error) {
      const reason = error instanceof StudioStepError ? error.reason : '';
      // Storage names are shared by everyone on Backblaze; a taken name (an old one from another
      // Backblaze account, say) just gets a fresh one.
      if (reason === 'name-taken' && attempt === 0) {
        bucket = newBucketName(await getLogin(token));
        continue;
      }
      throw new Error(storageProblem(reason));
    }
  }
  return bucket;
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
      const existing = values.b2Bucket?.trim();
      if (existing) {
        // Keys brought over from an earlier setup already have their storage.
        const isReady = await signIn({ keyId, appKey, bucket: existing }).then(
          () => true,
          () => false,
        );
        if (isReady) return 'Your private storage is ready.';
      }
      const bucket = await prepareStorage(values, keyId, appKey);
      update('b2Bucket', bucket);
      await signIn({ keyId, appKey, bucket });
      return 'Your private storage is made and ready.';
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
  }
}

/** Reads the chat ID of whoever last pressed Start on the bot. */
export async function findTelegramChatId(token: string): Promise<string> {
  if (!token.trim()) throw new Error('Paste the bot token first.');
  const updates = await requestJson<{ result: { message?: { chat?: { id: number; type: string } } }[] }>(
    'Telegram',
    `https://api.telegram.org/bot${token.trim()}/getUpdates`,
  );
  const chat = [...updates.result].reverse().find((u) => u.message?.chat?.type === 'private')?.message?.chat;
  if (!chat) throw new ServiceError('Telegram', 404, 'Open your bot in Telegram and press Start.');
  return String(chat.id);
}

/** Finds the studio repository a fresh GitHub token can reach, so it never has to be typed. */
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
