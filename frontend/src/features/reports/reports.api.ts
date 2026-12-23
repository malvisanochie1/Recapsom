import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { sha256 } from '@noble/hashes/sha2.js';
import * as Crypto from 'expo-crypto';

import { hasAccounts } from '@/features/account/config';
import { supabase } from '@/features/account/supabase';
import { saveSecrets, syncStudioWorkflows, type Repo } from '@/features/github/github.api';

const FUNCTION = 'report';

let connected: Promise<void> | null = null;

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

/**
 * Brings the studio's jobs up to date and gives it a fresh report token, once per app start, so a run
 * that stops tells the owner why by itself. Never blocks the person's own work: a failure here is retried
 * on the next start.
 */
export function connectStudioReports(githubToken: string, repo: Repo): Promise<void> {
  if (!hasAccounts || !githubToken) return Promise.resolve();
  connected ??= connect(githubToken, repo).catch(() => {
    connected = null;
  });
  return connected;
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
