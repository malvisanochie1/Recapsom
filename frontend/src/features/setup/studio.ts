import { refreshKeys } from '@/features/account/account.api';
import { saveSecrets, type Repo } from '@/features/github/github.api';
import { linkTelegramBrain } from '@/features/reports/reports.api';
import { withTimeout } from '@/lib/with-timeout';

import { parseRepo, type Values } from './checks';
import { loadValues, useSetupStore } from './keys.store';
import { NEEDS } from './needs';
import { isFilled, stepOf, STEPS } from './steps';

const ACCOUNT_LIMIT_MS = 6_000;

/** The person's studio on GitHub, with their account's keys as they were when it was opened. */
export interface Studio {
  token: string;
  repo: Repo;
  values: Values;
}

/** This person's own studio on GitHub and the key that works in it, to look at what it is doing. */
export async function myStudio(): Promise<{ token: string; repo: Repo }> {
  const { githubToken: token = '', githubRepo = '' } = await loadValues();
  const repo = parseRepo(githubRepo);
  if (!token || !repo) throw new Error('Your studio isn’t connected yet. Add your GitHub key first.');
  return { token, repo };
}

/**
 * The keys the studio works with, under the names it knows them by. Only keys that passed their check: one still being
 * typed, or a skipped step (Telegram), is left out.
 */
export function studioSecrets(values: Values): Record<string, string> {
  const { verified } = useSetupStore.getState();
  const secrets = STEPS.filter((step) => verified[step.id] && isFilled(step, values))
    .flatMap((step) => step.fields)
    .flatMap((field) =>
      field.secretName ? [[field.secretName, (values[field.key] ?? '').trim()] as const] : [],
    );
  return Object.fromEntries(secrets);
}

/**
 * The account holds the only true copy of a person's keys; the studio and the Telegram bot work from copies of it.
 * Everything that starts work opens the studio here, reads and writes storage with these same values, and calls
 * `giveKeys` right before it starts. The app and the studio can then never look in two different storages.
 */
export async function openStudio(): Promise<Studio> {
  // Keys changed on another phone count too. Without an answer in time, the ones on this device are used.
  await withTimeout(
    refreshKeys().catch(() => undefined),
    ACCOUNT_LIMIT_MS,
    undefined,
  );
  const values = await loadValues();
  const repo = parseRepo(values.githubRepo ?? '');
  const { verified } = useSetupStore.getState();
  const open = NEEDS.recap.map(stepOf).find((step) => !(verified[step.id] && isFilled(step, values)));
  if (open || !repo) {
    throw new Error(`Finish the ${open?.title ?? 'GitHub'} step in Settings, Manage keys first.`);
  }
  return { token: values.githubToken ?? '', repo, values };
}

/** Hands the account's keys to the studio. When it can't, nothing should be started: it throws. */
export async function giveKeys(studio: Studio): Promise<void> {
  await saveSecrets(studio.token, studio.repo, studioSecrets(studio.values));
  const { savedToGitHub, markSaved } = useSetupStore.getState();
  if (!savedToGitHub) markSaved(true);
  // The bot is an extra: its trouble is reported by itself and never stops the person's own work.
  void linkTelegramBrain().catch(() => undefined);
}
