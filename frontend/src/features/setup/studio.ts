import type { Repo } from '@/features/github/github.api';

import { parseRepo } from './checks';
import { loadValues } from './keys.store';

/** This person's own studio on GitHub and the key that works in it. */
export async function myStudio(): Promise<{ token: string; repo: Repo }> {
  const { githubToken: token = '', githubRepo = '' } = await loadValues();
  const repo = parseRepo(githubRepo);
  if (!token || !repo) throw new Error('Your studio isn’t connected yet. Add your GitHub key first.');
  return { token, repo };
}
