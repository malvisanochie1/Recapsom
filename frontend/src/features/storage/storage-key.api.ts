import { supabase } from '@/features/account/supabase';
import { serverFunction } from '@/lib/release';

export interface StorageKeys {
  keyId: string;
  appKey: string;
  bucket: string;
}

const PROBLEMS: Record<string, string> = {
  'key-refused':
    'Backblaze didn’t accept this key. Copy the keyID and the applicationKey again, in full, from the same new key.',
  'key-cannot-make-storage':
    'This key can’t make storage. Make a new one with Add a New Application Key, change nothing, and paste it.',
  'too-many-tries': 'That was a lot of tries. Wait an hour, then paste the key again.',
  'key-cannot-do-everything':
    'This key can’t save and read files. Make a new one with Add a New Application Key, change nothing, and paste it.',
};

/** Someone else on Backblaze already uses this storage name; another one works. */
export class StorageNameTaken extends Error {}

/**
 * Turns a Backblaze key into one that opens only this person's Recapsom storage, making the storage when needed and
 * opening it to the website. A key that is already limited comes back as it is. The key given is used for this once
 * and never kept.
 */
export async function limitToStorage(keys: StorageKeys): Promise<StorageKeys & { isNew: boolean }> {
  const { data, error } = await supabase().functions.invoke<StorageKeys & { isNew: boolean }>(
    serverFunction('storage'),
    { body: keys },
  );
  if (data && !error) return data;
  const answer = (await (error as { context?: Response } | null)?.context?.json().catch(() => null)) as {
    problem?: string;
  } | null;
  const problem = answer?.problem ?? '';
  if (problem === 'name-taken') throw new StorageNameTaken();
  throw new Error(
    PROBLEMS[problem] ??
      'Backblaze isn’t answering right now. It isn’t your key: try again in a few minutes.',
  );
}
