import { startStudioWorkflow, syncStudioWorkflows } from '@/features/github/github.api';
import { FREE_STORAGE_WORKFLOW_FILE } from '@/features/github/studio-workflow';
import { storage } from '@/features/jobs/jobs.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';

import { readJson } from './b2.api';
import type { FreeUpPlan, StorageUsage } from './free-up';

export const USAGE_QUERY = ['storage-usage'];

/** Last measured use of the free storage, written by every job and by each clean-up. */
export async function fetchUsage(): Promise<StorageUsage | null> {
  return readJson<StorageUsage>(await storage(), 'storage/usage.json');
}

async function askStudio(until: number): Promise<void> {
  const values = await loadValues();
  const repo = parseRepo(values.githubRepo);
  if (!repo || !values.githubToken) throw new Error('Finish the GitHub step in Settings first.');
  // A studio set up earlier can't be asked for this until its jobs are brought up to date.
  await syncStudioWorkflows(values.githubToken, repo);
  await startStudioWorkflow(values.githubToken, repo, FREE_STORAGE_WORKFLOW_FILE, { until: String(until) });
}

/** Has the studio list what is stored; it deletes only leftovers nothing uses. Takes about a minute. */
export function listStorage(): Promise<void> {
  return askStudio(0);
}

/** Deletes exactly what the person saw and approved. */
export function freeUpStorage(plan: FreeUpPlan): Promise<void> {
  return askStudio(plan.until);
}
