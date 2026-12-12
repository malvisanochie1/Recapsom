import { startRecapJob } from '@/features/github/github.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';
import { readJson, signIn, writeJson, type B2Session } from '@/features/storage/b2.api';
import { randomId } from '@/lib/random';

import type { JobStatus } from './jobs.types';
import type { Voice } from './narration';

export type MovieSource = { type: 'b2'; name: string } | { type: 'url'; url: string };

let session: { value: B2Session; expires: number } | null = null;
const SESSION_MS = 20 * 60 * 60 * 1000;

/** A Backblaze session, reused for most of a day (tokens last 24 hours). */
export async function storage(): Promise<B2Session> {
  if (session && session.expires > Date.now()) return session.value;
  const values = await loadValues();
  const value = await signIn({ keyId: values.b2KeyId, appKey: values.b2AppKey, bucket: values.b2Bucket });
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
  await startRecapJob(values.githubToken, repo, { job: id, recaps: input.recaps, minutes: input.minutes });
  return id;
}

export async function fetchStatus(id: string): Promise<JobStatus | null> {
  return readJson<JobStatus>(await storage(), `jobs/${id}/status.json`);
}
