import { Platform } from 'react-native';

import {
  checkRepoAccess,
  getLogin,
  hasStudioWorkflow,
  installStudioWorkflow,
  type Repo,
} from '@/features/github/github.api';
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

/** Live check for one step. Resolves with a short confirmation, or throws a plain-words error. */
export async function verifyStep(step: Step, values: Values): Promise<string> {
  switch (step.id) {
    case 'github': {
      const token = need(values, 'githubToken', 'token');
      const repo = parseRepo(need(values, 'githubRepo', 'repository'));
      if (!repo) throw new Error('Write the repository as owner/name, for example malvis/Recapsom.');
      const login = await getLogin(token);
      await checkRepoAccess(token, repo);
      if (!(await hasStudioWorkflow(token, repo))) {
        await installStudioWorkflow(token, repo);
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
      const bucket = need(values, 'b2Bucket', 'bucket name');
      const keyId = need(values, 'b2KeyId', 'keyID');
      const appKey = need(values, 'b2AppKey', 'applicationKey');
      await signIn({ keyId, appKey, bucket });
      return `Connected to ${bucket}.`;
    }
    case 'telegram': {
      const token = need(values, 'telegramToken', 'bot token');
      const chatId = need(values, 'telegramChatId', 'chat ID');
      await requestJson('Telegram', `https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: '✅ Recapsom is connected. Your links will arrive here.',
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
  if (!chat) throw new ServiceError('Telegram', 404, 'Open your bot in Telegram, tap Start, then try again.');
  return String(chat.id);
}

/** Finds the studio repository a fresh GitHub token can reach, so it never has to be typed. */
export async function findStudioRepo(token: string): Promise<string | null> {
  if (!/^(github_pat_|ghp_)[A-Za-z0-9_]{20,}$/.test(token.trim())) return null;
  const repos = await requestJson<{ full_name: string; name: string }[]>(
    'GitHub',
    'https://api.github.com/user/repos?affiliation=owner&per_page=100&sort=updated',
    { headers: { Authorization: `Bearer ${token.trim()}`, Accept: 'application/vnd.github+json' } },
  );
  const named = repos.find((repo) => repo.name.toLowerCase() === 'recapsom');
  return named?.full_name ?? (repos.length === 1 ? repos[0].full_name : null);
}
