import { runStudioWorkflow, StudioStepError, syncStudioWorkflows } from '@/features/github/github.api';
import { FREE_STORAGE_WORKFLOW_FILE } from '@/features/github/studio-workflow';
import { storage } from '@/features/jobs/jobs.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';
import { StorageFullError } from '@/lib/http';

import { listFiles, readJson, writeJson } from './b2.api';
import { takeStock, withLimit } from './contents';
import type { FreeUpPlan, StorageUsage } from './free-up';

const USAGE_FILE = 'storage/usage.json';
const FREE_BYTES = 10e9;

/** Last measured use of the free storage, written by every job and by each clean-up. */
export async function fetchUsage(): Promise<StorageUsage | null> {
  return readJson<StorageUsage>(await storage(), USAGE_FILE);
}

/**
 * What is in storage right now, read from storage itself: nothing has to be started or saved for it, so it works, and
 * is quick, even when storage is full.
 */
export async function lookAtStorage(): Promise<StorageUsage> {
  const session = await storage();
  const read = (name: string) => readJson<Record<string, unknown>>(session, name);
  const [files, saved] = await Promise.all([listFiles(session), fetchUsage().catch(() => null)]);
  const usage = await takeStock(files, read, saved?.limit ?? FREE_BYTES);
  try {
    await writeJson(session, USAGE_FILE, usage);
    return usage;
  } catch (error) {
    if (!(error instanceof StorageFullError)) return usage;
    // Backblaze counts the whole account, so it can be full before Recapsom's own files reach the free 10 GB.
    return withLimit(usage, usage.used);
  }
}

/** Has the studio delete exactly what the person saw and approved, and waits until it is done. */
export async function freeUpStorage(plan: FreeUpPlan): Promise<void> {
  const values = await loadValues();
  const repo = parseRepo(values.githubRepo);
  if (!repo || !values.githubToken) throw new Error('Finish the GitHub step in Settings first.');
  // A studio set up earlier can't be asked for this until its jobs are brought up to date.
  await syncStudioWorkflows(values.githubToken, repo);
  try {
    await runStudioWorkflow(values.githubToken, repo, FREE_STORAGE_WORKFLOW_FILE, {
      until: String(plan.until),
    });
  } catch (error) {
    if (!(error instanceof StudioStepError)) throw error;
    throw new Error('Your studio could not finish the clean-up. Try again in a few minutes.');
  }
}
