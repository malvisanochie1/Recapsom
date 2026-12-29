import { startStudioWorkflow, syncStudioWorkflows } from '@/features/github/github.api';
import { FREE_STORAGE_WORKFLOW_FILE } from '@/features/github/studio-workflow';
import { storage } from '@/features/jobs/jobs.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';

import { readJson } from './b2.api';
import type { StorageUsage } from './free-up';

/** Last measured use of the free storage, written by every job and by each clean-up. */
export async function fetchUsage(): Promise<StorageUsage | null> {
  return readJson<StorageUsage>(await storage(), 'storage/usage.json');
}

/**
 * Deletes recaps the person already has in Telegram, and leftovers. With `everything`, also the ones that exist only
 * in storage: only after the person saw their names and confirmed.
 */
export async function freeUpStorage({ everything }: { everything: boolean }): Promise<void> {
  const values = await loadValues();
  const repo = parseRepo(values.githubRepo);
  if (!repo || !values.githubToken) throw new Error('Finish the GitHub step in Settings first.');
  if (!everything) {
    await startStudioWorkflow(values.githubToken, repo, FREE_STORAGE_WORKFLOW_FILE);
    return;
  }
  // A studio set up earlier can't be asked for this until its jobs are brought up to date.
  await syncStudioWorkflows(values.githubToken, repo);
  await startStudioWorkflow(values.githubToken, repo, FREE_STORAGE_WORKFLOW_FILE, { everything: 'true' });
}
