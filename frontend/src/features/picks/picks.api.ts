import { startSuggestions } from '@/features/github/github.api';
import { giveKeys, openStudio } from '@/features/setup/studio';

/** Asks the studio for recent movie picks. They arrive in Telegram about a minute later. */
export async function requestMoviePicks(): Promise<void> {
  const studio = await openStudio();
  await giveKeys(studio);
  await startSuggestions(studio.token, studio.repo);
}
