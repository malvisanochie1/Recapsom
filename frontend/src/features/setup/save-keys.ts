import { syncKeys } from '@/features/account/account.api';
import { saveSecrets } from '@/features/github/github.api';
import { connectStudioReports, linkTelegramBrain, reportError } from '@/features/reports/reports.api';
import { signIn } from '@/features/storage/b2.api';
import { forgetStorage } from '@/features/storage/session';
import { limitToStorage } from '@/features/storage/storage-key.api';

import { parseRepo } from './checks';
import { loadValues, saveValue, useSetupStore } from './keys.store';
import { isFilled, STEPS } from './steps';

/**
 * Puts every confirmed key where it is needed: locked into the account, encrypted into the person's own studio, and
 * to their Telegram bot when there is one. Runs after each confirmed step, so nothing is left for a last button.
 * Before GitHub is connected there is no studio yet; the keys wait in the account and go in as soon as there is.
 */
export async function saveConfirmedKeys(): Promise<void> {
  forgetStorage();
  await syncKeys().catch(() => undefined);
  const values = await loadValues();
  const { verified, markSaved } = useSetupStore.getState();
  const repo = parseRepo(values.githubRepo ?? '');
  if (!verified.github || !repo || !values.githubToken) return;

  await connectStudioReports(values.githubToken, repo);
  const secrets = STEPS.filter((step) => verified[step.id] && isFilled(step, values))
    .flatMap((step) => step.fields)
    .flatMap((field) => (field.secretName ? [[field.secretName, values[field.key]!.trim()] as const] : []));
  await saveSecrets(values.githubToken, repo, Object.fromEntries(secrets));
  markSaved(true);
  await syncKeys().catch(() => undefined);
  // The bot is an extra: its trouble is reported by itself and never makes a saved key look unsaved.
  await linkTelegramBrain().catch(() => undefined);
}

/** Before work that needs the studio: anything still waiting to be saved there goes first. */
export async function ensureKeysSaved(): Promise<void> {
  if (!useSetupStore.getState().savedToGitHub) await saveConfirmedKeys();
}

/**
 * People who set up before this were asked for a Backblaze key that opens their whole account. It is swapped for one
 * that opens only Recapsom's storage, with nothing for them to do. The new key is made, proven and saved to the studio
 * before this device lets go of the old one, so nobody is locked out halfway; on any trouble the old one stays in use
 * and the next start tries again. Returns true when a key was swapped.
 */
export async function swapFullStorageKey(): Promise<boolean> {
  const values = await loadValues();
  const { b2KeyId: keyId = '', b2AppKey: appKey = '', b2Bucket: bucket = '' } = values;
  const { verified, savedToGitHub } = useSetupStore.getState();
  if (!verified.backblaze || !savedToGitHub || !keyId || !appKey || !bucket) return false;
  if (values.limitedB2Key === keyId) return false;
  try {
    const limited = await limitToStorage({ keyId, appKey, bucket });
    if (limited.isNew) {
      await signIn(limited);
      const repo = parseRepo(values.githubRepo ?? '');
      if (!repo || !values.githubToken) return false;
      await saveSecrets(values.githubToken, repo, { B2_KEY_ID: limited.keyId, B2_APP_KEY: limited.appKey });
      await Promise.all([saveValue('b2KeyId', limited.keyId), saveValue('b2AppKey', limited.appKey)]);
      forgetStorage();
    }
    await saveValue('limitedB2Key', limited.keyId);
    await syncKeys();
    if (limited.isNew) await linkTelegramBrain().catch(() => undefined);
    return limited.isNew;
  } catch (error) {
    reportError('Making a safer storage key', error);
    return false;
  }
}
