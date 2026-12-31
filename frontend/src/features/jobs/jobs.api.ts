import { hasAccounts } from '@/features/account/config';
import { supabase } from '@/features/account/supabase';
import { cancelRun, latestRecapRun, startRecapJob } from '@/features/github/github.api';
import { connectStudioReports, reportError } from '@/features/reports/reports.api';
import { giveKeys, myStudio, openStudio, type Studio } from '@/features/setup/studio';
import { readJson, writeJson } from '@/features/storage/b2.api';
import { retryStorage, storage } from '@/features/storage/session';
import { randomId } from '@/lib/random';

import type { JobStatus, ShortStatus } from './jobs.types';
import { startingSpeed, type Language, type Voice } from './narration';

export type MovieSource = { type: 'b2'; name: string } | { type: 'url'; url: string };

/** What a recap was made from and how, kept in the person's storage. */
export interface JobSettings {
  title: string;
  source: MovieSource | { type: string };
  recaps: number;
  minutes: number;
  voice: Voice;
  language: Language;
  /** The captions' language when it differs from the voice's. */
  captions?: Language;
  /** null lets each voice use its own starting speed. */
  speed: number | null;
  year?: number;
  /** The finished recap whose lessons and scripts this one uses again, so nothing is written twice. */
  revoiceOf?: string;
  /** The recap this movie was first sent for, so it isn't watched a second time. */
  movieOf?: string;
  /** Which videos to make; left out, all of them. */
  formats?: Formats;
}

/** "long": the full recap, wide and tall (YouTube). "short": only the 3-minute tall video (TikTok, Instagram). */
export type Formats = 'both' | 'long' | 'short';

const seconds = () => Math.floor(Date.now() / 1000);

export function newUploadName(fileName: string): string {
  const extension = fileName.split('.').pop()?.toLowerCase() ?? 'mp4';
  return `uploads/${randomId(32)}.${extension}`;
}

/**
 * Marks a recap as waiting, then has the studio start it, right after the keys it needs to find it. If GitHub refuses
 * either, nothing starts and the owner gets the exact reason.
 */
async function send(studio: Studio, id: string, job: { recaps: number; minutes: number }): Promise<void> {
  const { token, repo } = studio;
  const session = await storage(studio.values);
  await writeJson(session, `jobs/${id}/status.json`, { stage: 'queued', updated: seconds() });
  await connectStudioReports(token, repo);
  try {
    await giveKeys(studio);
    await startRecapJob(token, repo, { job: id, recaps: job.recaps, minutes: job.minutes });
  } catch (error) {
    reportError('Sending a recap to the studio', error, { job: id });
    throw error;
  }
}

/** Starts a recap in the studio that was open when its movie was added, so both are in the same storage. */
export async function createJob(studio: Studio, settings: JobSettings): Promise<string> {
  retryStorage();
  const session = await storage(studio.values);
  const id = randomId(24);
  await writeJson(session, `jobs/${id}/job.json`, { ...settings, created: Date.now() });
  await send(studio, id, settings);
  return id;
}

export async function loadSettings(id: string, studio?: Studio): Promise<JobSettings> {
  const settings = await readJson<JobSettings>(await storage(studio?.values), `jobs/${id}/job.json`);
  if (!settings) throw new Error('This recap’s settings are no longer stored. Start a new recap instead.');
  return settings;
}

/**
 * Makes a finished recap again in another voice: a new job that reuses the same lessons and scripts, so
 * nothing is written again. Returns the new job's id.
 */
export async function revoiceJob(id: string, voice: Voice): Promise<string> {
  retryStorage();
  const studio = await openStudio();
  const original = await loadSettings(id, studio);
  // A speed the person set stays; the old voice's own speed doesn't follow to the new one.
  const speed = original.speed === startingSpeed(original.voice) ? null : original.speed;
  return createJob(studio, { ...original, voice, speed, revoiceOf: id });
}

/** Makes a finished recap once more, exactly as it was, from a movie that can still be fetched. */
export async function remakeJob(id: string): Promise<string> {
  retryStorage();
  const studio = await openStudio();
  return createJob(studio, { ...(await loadSettings(id, studio)), revoiceOf: id });
}

/**
 * Starts a stopped job again. It picks up where it stopped: recaps already delivered are skipped
 * and scripts already written are reused.
 */
export async function resumeJob(id: string): Promise<void> {
  retryStorage();
  const studio = await openStudio();
  await send(studio, id, await loadSettings(id, studio));
}

/**
 * Stops a recap that is running or waiting in the studio, so it uses no more of the day's allowance. Returns
 * false when there was nothing to stop.
 */
export async function stopJob(id: string): Promise<boolean> {
  const { token, repo } = await myStudio();
  const run = await latestRecapRun(token, repo, id);
  if (!run || run.status === 'completed') return false;
  await cancelRun(token, repo, run.id);
  return true;
}

/** The account first: it is free to read. Storage has it for recaps made before progress was kept there. */
export async function fetchStatus(id: string): Promise<{ status: JobStatus | null; isLive: boolean }> {
  if (hasAccounts) {
    const { data } = await supabase().from('job_status').select('status').eq('job_id', id).maybeSingle();
    if (data?.status) return { status: data.status as JobStatus, isLive: true };
  }
  return { status: await storedStatus(id), isLive: false };
}

export async function storedStatus(id: string): Promise<JobStatus | null> {
  return readJson<JobStatus>(await storage(), `jobs/${id}/status.json`);
}

/** How far many recaps are, in one small answer: everything else is loaded when a recap is opened. */
export async function fetchShortStatuses(ids: string[]): Promise<Map<string, ShortStatus>> {
  if (!hasAccounts || !ids.length) return new Map();
  const { data, error } = await supabase()
    .from('job_status')
    .select('job_id, stage:status->>stage, recap:status->recap, of:status->of, updated:status->updated')
    .in('job_id', ids);
  if (error) throw new Error('Your recaps’ progress couldn’t be read just now.');
  const rows = (data ?? []) as unknown as (ShortStatus & { job_id: string })[];
  return new Map(rows.map(({ job_id: id, ...status }) => [id, status]));
}
