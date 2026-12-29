import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as Crypto from 'expo-crypto';

import { hasAccounts } from '@/features/account/config';
import { supabase } from '@/features/account/supabase';
import { saveSecrets, syncStudioWorkflows, type Repo } from '@/features/github/github.api';
import { loadValues, useSetupStore } from '@/features/setup/keys.store';
import { isFilled, stepOf } from '@/features/setup/steps';
import { isOurProblem } from '@/lib/http';
import { serverFunction } from '@/lib/release';

const FUNCTION = 'report';

let connected: { studio: string; done: Promise<void> } | null = null;

async function connect(githubToken: string, repo: Repo): Promise<void> {
  // The owner's own repository is left as it is; only friends' studios report.
  if (!(await syncStudioWorkflows(githubToken, repo))) return;
  const token = bytesToHex(Crypto.getRandomBytes(32));
  const { error } = await supabase()
    .from('report_tokens')
    .insert({ hash: bytesToHex(sha256(utf8ToBytes(token))) });
  if (error) throw new Error(error.message);
  await saveSecrets(githubToken, repo, { RECAPSOM_REPORT_TOKEN: token });
}

async function callStudio<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase().functions.invoke<T & { error?: string }>(
    serverFunction('studio'),
    {
      body,
    },
  );
  if (error) {
    const context = (error as { context?: Response }).context;
    const message = await context
      ?.json()
      .then((reply: { error?: string }) => reply.error)
      .catch(() => undefined);
    throw new Error(message ?? 'This isn’t available right now. Try again shortly.');
  }
  if (!data) throw new Error('This isn’t available right now. Try again shortly.');
  return data;
}

/**
 * Lets this person's own Telegram bot answer them: the keys it needs go to the server sealed, and Telegram is pointed
 * at it. Done right after a key is added or changed, so a new bot answers at once, and on every app start (it only
 * refreshes the keys when the bot is already linked). A bot has nothing to work with until the studio has its keys.
 */
export async function linkTelegramBrain(): Promise<void> {
  if (!hasAccounts) return;
  const values = await loadValues();
  const { verified } = useSetupStore.getState();
  const isReady = (['github', 'groq', 'backblaze', 'telegram'] as const).every(
    (id) => verified[id] && isFilled(stepOf(id), values),
  );
  if (!isReady) return;
  try {
    await callStudio({
      action: 'link',
      botToken: values.telegramToken,
      chatId: values.telegramChatId,
      githubToken: values.githubToken,
      githubRepo: values.githubRepo,
      groqKey: values.groqKey,
      b2KeyId: values.b2KeyId,
      b2AppKey: values.b2AppKey,
      b2Bucket: values.b2Bucket,
      // Only whether it is there: the bot itself never needs the ID.
      hasTelegramId: verified.telegramId && isFilled(stepOf('telegramId'), values),
    });
  } catch (error) {
    reportError('Linking Telegram', error);
    throw error;
  }
}

/**
 * Brings the studio's jobs up to date and gives it a fresh report token, once per app start and studio, so a run
 * that stops tells the owner why by itself. Never blocks the person's own work: a failure here is retried
 * on the next start.
 */
export function connectStudioReports(githubToken: string, repo: Repo): Promise<void> {
  if (!hasAccounts || !githubToken) return Promise.resolve();
  const studio = `${githubToken}@${repo.owner}/${repo.name}`;
  if (connected?.studio !== studio) {
    const attempt = {
      studio,
      done: connect(githubToken, repo).catch(() => {
        if (connected === attempt) connected = null;
      }),
    };
    connected = attempt;
  }
  return connected.done;
}

export interface StudioReport {
  id: number;
  who: string;
  source: string;
  job: string | null;
  reason: string | null;
  log: string | null;
  run: string | null;
  at: string;
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase().functions.invoke<T & { error?: string }>(FUNCTION, { body });
  if (error) {
    const context = (error as { context?: Response }).context;
    const message = await context
      ?.json()
      .then((reply: { error?: string }) => reply.error)
      .catch(() => undefined);
    throw new Error(message ?? 'Reports are not available right now. Try again shortly.');
  }
  if (!data) throw new Error('Reports are not available right now. Try again shortly.');
  return data;
}

export async function isOwner(): Promise<boolean> {
  if (!hasAccounts) return false;
  return (await call<{ owner: boolean }>({ action: 'status' })).owner;
}

export function sendOwnerCode(): Promise<unknown> {
  return call({ action: 'send-code' });
}

export function confirmOwnerCode(code: string): Promise<unknown> {
  return call({ action: 'confirm-code', code });
}

export async function listReports(): Promise<StudioReport[]> {
  return (await call<{ reports: StudioReport[] }>({ action: 'list' })).reports;
}

/**
 * Sends a problem the app met itself to the owner: where it happened, the exact reason and any
 * details. Never contains keys. Fire and forget: reporting must never get in the person's way.
 */
export function reportProblem(problem: {
  where: string;
  reason: string;
  detail?: string;
  job?: string;
}): void {
  if (!hasAccounts) return;
  void call({ action: 'problem', ...problem }).catch(() => undefined);
}

/** Sends an error to the owner, unless it is the person's own key, limit or connection: nobody can fix those for them. */
export function reportError(
  where: string,
  error: unknown,
  extra: { job?: string; detail?: string } = {},
): void {
  if (!isOurProblem(error)) return;
  const found = (error as { detail?: unknown } | null)?.detail;
  const detail = extra.detail ?? (typeof found === 'string' ? found : undefined);
  reportProblem({ where, reason: describeError(error), ...extra, detail });
}

/** The exact reason behind an error, for a report: its message plus any service and status. */
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    const extra = error as Error & { service?: string; status?: number; reason?: string };
    const parts = [extra.service, extra.status !== undefined ? `status ${extra.status}` : '', extra.reason]
      .filter(Boolean)
      .join(', ');
    return parts ? `${error.message} (${parts})` : error.message;
  }
  return String(error);
}
