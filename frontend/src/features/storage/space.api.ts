import { startStudioWorkflow } from '@/features/github/github.api';
import { FREE_STORAGE_WORKFLOW_FILE } from '@/features/github/studio-workflow';
import { storage } from '@/features/jobs/jobs.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';

import { readJson } from './b2.api';

export interface StorageUsage {
  used: number;
  limit: number;
  videos: number;
  updated: number;
}

/** Last measured use of the free storage, written by every job and by each clean-up. */
export async function fetchUsage(): Promise<StorageUsage | null> {
  return readJson<StorageUsage>(await storage(), 'storage/usage.json');
}

/** Deletes finished videos (they are in Telegram) and leftovers; the result arrives in Telegram. */
export async function freeUpStorage(): Promise<void> {
  const values = await loadValues();
  const repo = parseRepo(values.githubRepo);
  if (!repo || !values.githubToken) throw new Error('Finish the GitHub step in Settings first.');
  await startStudioWorkflow(values.githubToken, repo, FREE_STORAGE_WORKFLOW_FILE);
}
