import { startSuggestions } from '@/features/github/github.api';
import { myStudio } from '@/features/setup/studio';

/** Asks the studio for recent movie picks. They arrive in Telegram about a minute later. */
export async function requestMoviePicks(): Promise<void> {
  const { token, repo } = await myStudio();
  await startSuggestions(token, repo);
}
