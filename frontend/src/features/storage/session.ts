import { connectStudioReports, describeError, reportError } from '@/features/reports/reports.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';
import { ServiceError } from '@/lib/http';

import { signIn, StorageOpenError, type B2Session } from './b2.api';
import { limitToStorage } from './storage-key.api';

// Backblaze sign-ins last 24 hours.
const SESSION_MS = 20 * 60 * 60 * 1000;

let session: { value: B2Session; expires: number } | null = null;
let signingIn: Promise<B2Session> | null = null;

/**
 * A problem that won't clear up by itself (a refused key, storage that stays closed), with the keys it happened with.
 * Storage is not tried again until the person asks or the keys change: retrying on its own would only repeat the same
 * failure and the same alert.
 */
let lastingFailure: { keys: string; error: unknown } | null = null;

/** Called by the person's own retry (Start again, Try again): storage gets one fresh attempt. */
export function retryStorage(): void {
  lastingFailure = null;
}

/** After the keys changed: the next use signs in with the new ones. */
export function forgetStorage(): void {
  session = null;
  lastingFailure = null;
}

/**
 * The person's storage, signed in once for most of a day. Calls that arrive while one sign-in is under way share it, so
 * a screen reading several things signs in once.
 */
export function storage(): Promise<B2Session> {
  if (session && session.expires > Date.now()) return Promise.resolve(session.value);
  signingIn ??= openStorage().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

/** A dropped connection, a used-up day or a busy service clears up by itself; a refused key doesn't. */
function isPassing(error: unknown): boolean {
  if (!(error instanceof ServiceError) || error instanceof StorageOpenError) return false;
  return ['offline', 'dayUsedUp', 'slowDown', 'down'].includes(error.kind);
}

async function openStorage(): Promise<B2Session> {
  const values = await loadValues();
  const { b2KeyId: keyId = '', b2AppKey: appKey = '', b2Bucket: bucket = '' } = values;
  if (!keyId || !appKey || !bucket) {
    throw new Error('Your storage isn’t connected yet. Add your Backblaze key first.');
  }
  const keys = `${keyId}|${bucket}`;
  if (lastingFailure?.keys === keys) throw lastingFailure.error;
  lastingFailure = null;
  // Switched on before anything else, so a problem at any step after this reaches the owner.
  const repo = parseRepo(values.githubRepo ?? '');
  if (repo && values.githubToken) void connectStudioReports(values.githubToken, repo);
  try {
    const value = await openOrReopen({ keyId, appKey, bucket });
    session = { value, expires: Date.now() + SESSION_MS };
    return value;
  } catch (error) {
    if (!isPassing(error)) lastingFailure = { keys, error };
    throw error;
  }
}

/**
 * On the website the storage must allow this site. When it doesn't (yet), it answers with nothing readable; the server
 * then opens it to the website once, and it is tried again.
 */
async function openOrReopen(keys: { keyId: string; appKey: string; bucket: string }): Promise<B2Session> {
  try {
    return await signIn(keys);
  } catch (error) {
    const isClosedToSite = error instanceof StorageOpenError && error.status === 0;
    if (!isClosedToSite) {
      reportError('Opening storage', error);
      throw error;
    }
    try {
      await limitToStorage(keys);
      return await signIn(keys);
    } catch (secondError) {
      const detail = [error, secondError].map((one) => `${describeError(one)} ${detailOf(one)}`).join('\n\n');
      reportError('Opening storage, twice', secondError, { detail });
      throw secondError;
    }
  }
}

function detailOf(error: unknown): string {
  const detail = (error as { detail?: unknown } | null)?.detail;
  return typeof detail === 'string' ? detail : '';
}
