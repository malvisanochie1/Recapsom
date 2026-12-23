import { hasAccounts } from '@/features/account/config';
import { supabase } from '@/features/account/supabase';
import { reopenStudioStorage, startRecapJob } from '@/features/github/github.api';
import { connectStudioReports } from '@/features/reports/reports.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';
import { readJson, signIn, writeJson, type B2Session } from '@/features/storage/b2.api';
import { ServiceError } from '@/lib/http';
import { randomId } from '@/lib/random';

import type { JobStatus } from './jobs.types';
import type { Language, Voice } from './narration';

export type MovieSource = { type: 'b2'; name: string } | { type: 'url'; url: string };

let session: { value: B2Session; expires: number } | null = null;
const SESSION_MS = 20 * 60 * 60 * 1000;

let signingIn: Promise<B2Session> | null = null;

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

async function openStorage(): Promise<B2Session> {
  const values = await loadValues();
  const keys = { keyId: values.b2KeyId, appKey: values.b2AppKey, bucket: values.b2Bucket };
  let value: B2Session;
  try {
    value = await signIn(keys);
  } catch (error) {
    // On the website the bucket must allow this site; if it doesn't (yet), the studio reopens it once
    // by itself (about a minute) instead of sending anyone to GitHub.
    const repo = parseRepo(values.githubRepo ?? '');
    if (!(error instanceof ServiceError) || error.status !== 0 || !repo || !values.githubToken) throw error;
    const reopened = await reopenStudioStorage(values.githubToken, repo).catch(() => false);
    if (!reopened) throw error;
    value = await signIn(keys);
  }
  session = { value, expires: Date.now() + SESSION_MS };
  return value;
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
  await startRecapJob(values.githubToken, repo, { job: id, recaps: input.recaps, minutes: input.minutes });
  return id;
}

/**
 * Makes a finished recap again in another voice: a new job that reuses the same lessons and scripts, so
 * nothing is written again. Returns the new job's id.
 */
export async function revoiceJob(id: string, voice: Voice): Promise<string> {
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
  await startRecapJob(values.githubToken, repo, {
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
 * Starts a stopped job again. It picks up where it stopped: recaps already delivered are skipped
 * and scripts already written are reused.
 */
export async function resumeJob(id: string): Promise<void> {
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
  await startRecapJob(values.githubToken, repo, { job: id, recaps: job.recaps, minutes: job.minutes });
}
