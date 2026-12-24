import { hasAccounts } from '@/features/account/config';
import { supabase } from '@/features/account/supabase';
import { cancelRun, latestRecapRun, reopenStudioStorage, startRecapJob } from '@/features/github/github.api';
import { connectStudioReports, describeError, reportProblem } from '@/features/reports/reports.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';
import { readJson, signIn, StorageOpenError, writeJson, type B2Session } from '@/features/storage/b2.api';
import { ServiceError } from '@/lib/http';
import { randomId } from '@/lib/random';

import type { JobStatus } from './jobs.types';
import type { Language, Voice } from './narration';

export type MovieSource = { type: 'b2'; name: string } | { type: 'url'; url: string };

let session: { value: B2Session; expires: number } | null = null;
const SESSION_MS = 20 * 60 * 60 * 1000;

let signingIn: Promise<B2Session> | null = null;

/**
 * A problem that won't clear up by itself (a refused key, storage that stays closed), with the keys it
 * happened with. Storage is not tried again until the person taps Start again or the keys change: retrying
 * on its own would only repeat the same failure, use the studio's GitHub minutes and repeat the alert.
 */
let lastingFailure: { keys: string; error: unknown } | null = null;

/** Called by the person's own retry (Start again, Try again): storage gets one fresh attempt. */
export function retryStorage(): void {
  lastingFailure = null;
}

function keysOf(values: { b2KeyId?: string; b2Bucket?: string; githubRepo?: string }): string {
  return `${values.b2KeyId ?? ''}|${values.b2Bucket ?? ''}|${values.githubRepo ?? ''}`;
}

/**
 * A Backblaze session, reused for most of a day (tokens last 24 hours). Calls that arrive while one
 * sign-in is under way share it, so a screen reading several things signs in (and reopens storage) once.
 */
export function storage(): Promise<B2Session> {
  if (session && session.expires > Date.now()) return Promise.resolve(session.value);
  signingIn ??= openStorage().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

/** A dropped connection or a timeout can clear up by itself; anything Backblaze or the studio answered can't. */
function isPassing(error: unknown): boolean {
  return error instanceof ServiceError && error.status === 0 && !(error instanceof StorageOpenError);
}

async function openStorage(): Promise<B2Session> {
  const values = await loadValues();
  if (lastingFailure && lastingFailure.keys === keysOf(values)) throw lastingFailure.error;
  lastingFailure = null;
  try {
    return await openStorageOnce(values);
  } catch (error) {
    if (!isPassing(error)) lastingFailure = { keys: keysOf(values), error };
    throw error;
  }
}

async function openStorageOnce(values: Awaited<ReturnType<typeof loadValues>>): Promise<B2Session> {
  const keys = { keyId: values.b2KeyId, appKey: values.b2AppKey, bucket: values.b2Bucket };
  const repo = parseRepo(values.githubRepo ?? '');
  // Switched on before anything else, so a problem at any step after this reaches the owner.
  if (repo && values.githubToken) await connectStudioReports(values.githubToken, repo);
  let value: B2Session;
  try {
    value = await signIn(keys);
  } catch (error) {
    const firstTry = describeError(error) + detailOf(error);
    // On the website the bucket must allow this site; if it doesn't (yet), the studio reopens it once
    // by itself (about a minute) instead of sending anyone to GitHub.
    // Only the website needs this: a closed bucket answers it with nothing readable (status 0).
    const isClosedToSite = error instanceof StorageOpenError && error.status === 0;
    if (!isClosedToSite || !repo || !values.githubToken) {
      if (!isPassing(error)) reportProblem({ where: 'Opening storage', reason: firstTry });
      throw error;
    }
    let reopened: string;
    try {
      reopened = (await reopenStudioStorage(values.githubToken, repo))
        ? 'the storage job finished'
        : 'not tried: this studio has no storage job made by the app';
    } catch (reopenError) {
      reportProblem({
        where: 'Opening storage',
        reason: `Reopening the storage failed: ${describeError(reopenError)}`,
        detail: `First try: ${firstTry}`,
      });
      throw error;
    }
    try {
      value = await signIn(keys);
    } catch (secondError) {
      reportProblem({
        where: 'Opening storage',
        reason: `Storage still closed after reopening: ${describeError(secondError)}`,
        detail: `First try: ${firstTry}\nReopen: ${reopened}\nSecond try: ${detailOf(secondError)}`,
      });
      throw secondError;
    }
  }
  session = { value, expires: Date.now() + SESSION_MS };
  return value;
}

function detailOf(error: unknown): string {
  const detail = (error as { detail?: unknown })?.detail;
  return typeof detail === 'string' ? `\n${detail}` : '';
}

/** Sends a recap to the studio; if GitHub refuses, the owner gets the exact reason. */
async function startRecap(...args: Parameters<typeof startRecapJob>): Promise<void> {
  try {
    await startRecapJob(...args);
  } catch (error) {
    reportProblem({ where: 'Sending a recap to the studio', reason: describeError(error), job: args[2].job });
    throw error;
  }
}

export function newUploadName(fileName: string): string {
  const extension = fileName.split('.').pop()?.toLowerCase() ?? 'mp4';
  return `uploads/${randomId(32)}.${extension}`;
}

export async function createJob(input: {
  title: string;
  source: MovieSource;
  recaps: number;
  minutes: number;
  voice: Voice;
  language: Language;
  /** The captions' language when it differs from the voice's. */
  captions?: Language;
  /** null lets each voice use its own starting speed. */
  speed: number | null;
  year?: number;
}): Promise<string> {
  retryStorage();
  const values = await loadValues();
  const repo = parseRepo(values.githubRepo);
  if (!repo) throw new Error('Finish the GitHub step in Settings first.');
  const id = randomId(24);
  const store = await storage();
  await writeJson(store, `jobs/${id}/job.json`, { ...input, created: Date.now() });
  await writeJson(store, `jobs/${id}/status.json`, {
    stage: 'queued',
    updated: Math.floor(Date.now() / 1000),
  });
  await connectStudioReports(values.githubToken, repo);
  await startRecap(values.githubToken, repo, { job: id, recaps: input.recaps, minutes: input.minutes });
  return id;
}

/**
 * Makes a finished recap again in another voice: a new job that reuses the same lessons and scripts, so
 * nothing is written again. Returns the new job's id.
 */
export async function revoiceJob(id: string, voice: Voice): Promise<string> {
  retryStorage();
  const session = await storage();
  const original = await readJson<Record<string, unknown> & { recaps: number; minutes: number }>(
    session,
    `jobs/${id}/job.json`,
  );
  if (!original) throw new Error('This recap’s settings are missing, so its voice can’t be changed.');
  const values = await loadValues();
  const repo = parseRepo(values.githubRepo);
  if (!repo || !values.githubToken) throw new Error('Finish the GitHub step in Settings first.');
  const next = randomId(24);
  await writeJson(session, `jobs/${next}/job.json`, {
    ...original,
    voice,
    speed: null,
    revoiceOf: id,
    created: Date.now(),
  });
  await writeJson(session, `jobs/${next}/status.json`, {
    stage: 'queued',
    updated: Math.floor(Date.now() / 1000),
  });
  await connectStudioReports(values.githubToken, repo);
  await startRecap(values.githubToken, repo, {
    job: next,
    recaps: original.recaps,
    minutes: original.minutes,
  });
  return next;
}

/** The account database first (free to read); storage as the fallback for older jobs and friends' studios. */
export async function fetchStatus(id: string): Promise<JobStatus | null> {
  if (hasAccounts) {
    const { data } = await supabase().from('job_status').select('status').eq('job_id', id).maybeSingle();
    if (data?.status) return data.status as JobStatus;
  }
  return readJson<JobStatus>(await storage(), `jobs/${id}/status.json`);
}

/**
 * Stops a recap that is running in the studio, so it uses no more of the day's allowance. Returns
 * false when there was nothing running to stop.
 */
export async function stopJob(id: string, createdAt: number): Promise<boolean> {
  const values = await loadValues();
  const repo = parseRepo(values.githubRepo ?? '');
  if (!repo || !values.githubToken) throw new Error('Connect GitHub in Settings first.');
  const run = await latestRecapRun(values.githubToken, repo, createdAt, id);
  if (!run || run.status === 'completed') return false;
  await cancelRun(values.githubToken, repo, run.id);
  return true;
}

/**
 * Starts a stopped job again. It picks up where it stopped: recaps already delivered are skipped
 * and scripts already written are reused.
 */
export async function resumeJob(id: string): Promise<void> {
  retryStorage();
  const session = await storage();
  const job = await readJson<{ recaps: number; minutes: number }>(session, `jobs/${id}/job.json`);
  if (!job) throw new Error('This job’s settings are missing, so it cannot be resumed. Start a new recap.');
  const values = await loadValues();
  const repo = parseRepo(values.githubRepo);
  if (!repo || !values.githubToken) throw new Error('Finish the GitHub step in Settings first.');
  await writeJson(session, `jobs/${id}/status.json`, {
    stage: 'queued',
    updated: Math.floor(Date.now() / 1000),
  });
  await connectStudioReports(values.githubToken, repo);
  await startRecap(values.githubToken, repo, { job: id, recaps: job.recaps, minutes: job.minutes });
}
