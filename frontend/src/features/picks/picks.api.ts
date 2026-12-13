import { startSuggestions } from '@/features/github/github.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';

/** Asks the studio for recent movie picks. They arrive in Telegram about a minute later. */
export async function requestMoviePicks(): Promise<void> {
  const values = await loadValues();
  const repo = parseRepo(values.githubRepo);
  if (!repo || !values.githubToken) throw new Error('Finish the GitHub step in Settings first.');
  await startSuggestions(values.githubToken, repo);
}
