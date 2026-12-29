import AsyncStorage from '@react-native-async-storage/async-storage';
import { blake2b } from 'blakejs';
import * as Crypto from 'expo-crypto';
import nacl from 'tweetnacl';

import { useChatStore } from '@/features/assistant/assistant.store';
import { base64ToBytes, bytesToBase64 } from '@/features/github/sealed-box';
import { type JobEntry, useJobsStore } from '@/features/jobs/jobs.store';
import { useNoticeStore } from '@/features/notices/notices.store';
import { clearValues, loadValues, saveValue, useSetupStore } from '@/features/setup/keys.store';
import { isFilled, STEPS } from '@/features/setup/steps';
import { serverFunction } from '@/lib/release';
import { deleteSecret, readSecret, writeSecret } from '@/lib/secure-store';

import { hasAccounts, MIN_PASSWORD_LENGTH, WEB_ORIGIN } from './config';
import { supabase } from './supabase';
import {
  newStudioKey,
  openValues,
  sealValues,
  unwrapStudioKey,
  WrongPassword,
  wrapStudioKey,
  type Sealed,
  type WrappedKey,
} from './vault';
import { utf8ToText } from '@/lib/utf8';
import { withTimeout } from '@/lib/with-timeout';

const STUDIO_KEY = 'recapsom.account.studio';
const IMPORT_KEY = 'recapsom.account.import';
const PENDING_KEY = 'recapsom.account.pending';
// Which account the keys on this device belong to.
const KEYS_OWNER = 'recapsom.account.keysOf';
const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

interface StudioRow {
  user_id: string;
  wrapped_key: WrappedKey;
  vault: Sealed | null;
  import_box: string | null;
}

export class AccountError extends Error {
  constructor(
    message: string,
    readonly code = '',
  ) {
    super(message);
    this.name = 'AccountError';
  }
}

/** Plain words for the account service's error codes; never its raw text. */
function explain(error: { code?: string; status?: number; message?: string } | null): AccountError {
  const code = error?.code ?? '';
  if (code === 'invalid_credentials') return new AccountError('That email and password do not match.');
  if (code === 'user_already_exists' || code === 'email_exists')
    return new AccountError('That email already has an account. Log in instead.');
  if (code === 'email_not_confirmed') return new AccountError('Confirm your email first.', code);
  if (code === 'weak_password') return new AccountError('Choose a longer, less common password.');
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit' || error?.status === 429)
    return new AccountError('Too many tries. Wait a few minutes, then try again.');
  if (error?.status === 0 || /fetch|network/i.test(error?.message ?? ''))
    return new AccountError("Couldn't reach your account. Check your connection and try again.");
  return new AccountError('Your account could not be reached right now. Try again shortly.');
}

export function checkEmail(email: string): string | null {
  return EMAIL_PATTERN.test(email.trim()) ? null : 'Enter a valid email address.';
}

export function checkPassword(password: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > 128) return 'That password is too long.';
  return null;
}

async function readStudioKey(): Promise<Uint8Array | null> {
  const stored = await readSecret(STUDIO_KEY);
  return stored ? base64ToBytes(stored) : null;
}

/** False while this device still holds the keys of another account, after a link in an email signed this one in. */
async function areKeysOf(id: string): Promise<boolean> {
  const owner = await AsyncStorage.getItem(KEYS_OWNER);
  return !owner || owner === id;
}

/** True when this device is signed in and holds that account's studio key. */
export async function isSignedIn(): Promise<boolean> {
  if (!hasAccounts) return false;
  const { data } = await supabase().auth.getSession();
  const id = data.session?.user.id;
  return Boolean(id) && Boolean(await readStudioKey()) && (await areKeysOf(id as string));
}

export async function currentEmail(): Promise<string | null> {
  if (!hasAccounts) return null;
  const { data } = await supabase().auth.getSession();
  return data.session?.user.email ?? null;
}

async function userId(): Promise<string> {
  const { data } = await supabase().auth.getSession();
  const id = data.session?.user.id;
  if (!id) throw new AccountError('Log in again to continue.');
  return id;
}

async function readStudio(id: string): Promise<StudioRow | null> {
  const { data, error } = await supabase()
    .from('studios')
    .select('user_id, wrapped_key, vault, import_box')
    .eq('user_id', id)
    .maybeSingle();
  if (error) throw explain(error);
  return data as StudioRow | null;
}

// Setup progress travels inside the locked vault with the keys, so it follows the account to any phone.
const PROGRESS = '__progress';
const SYNC_PENDING = 'recapsom.account.syncPending';

interface Progress {
  verified: string[];
  saved: boolean;
}

function readProgress(values: Record<string, string>): Progress {
  try {
    const parsed = JSON.parse(values[PROGRESS] ?? '') as Partial<Progress>;
    return { verified: Array.isArray(parsed.verified) ? parsed.verified : [], saved: Boolean(parsed.saved) };
  } catch {
    // A vault saved before progress was kept: a step counts as done when its keys are all there.
    const verified = STEPS.filter((step) =>
      step.fields.every((field) => (values[field.key] ?? '').trim()),
    ).map((step) => step.id);
    const required = STEPS.filter((step) => !step.optional);
    const saved = required.every((step) => verified.includes(step.id));
    return { verified, saved };
  }
}

function currentProgress(): Progress {
  const state = useSetupStore.getState();
  return {
    verified: STEPS.filter((step) => state.verified[step.id]).map((step) => step.id),
    saved: state.savedToGitHub,
  };
}

/**
 * Brings the account's keys and setup progress onto this phone. Keys the account has win; keys only this
 * phone has stay; a step done on either side counts as done, so nobody is asked for a confirmed key again.
 */
async function applyValues(saved: Record<string, string>): Promise<Record<string, string>> {
  const local = await loadValues();
  const merged: Record<string, string> = { ...local };
  for (const [key, value] of Object.entries(saved)) {
    if (key !== PROGRESS && (value ?? '').trim()) merged[key] = value;
  }
  await Promise.all(Object.entries(merged).map(([key, value]) => saveValue(key, value)));

  const fromAccount = readProgress(saved);
  const here = currentProgress();
  const done = new Set([...fromAccount.verified, ...here.verified]);
  const store = useSetupStore.getState();
  for (const step of STEPS) {
    store.markVerified(step.id, done.has(step.id) && isFilled(step, merged));
  }
  // markVerified clears the saved flag; put it back when either side had everything in its studio.
  store.markSaved(fromAccount.saved || here.saved);
  return merged;
}

function withProgress(values: Record<string, string>): Record<string, string> {
  return { ...values, [PROGRESS]: JSON.stringify(currentProgress()) };
}

/**
 * After the password is accepted: opens (or, the first time, creates) this account's studio,
 * brings its keys onto this device, and pulls the job list. Keys already on this device go up
 * into a new account, so an owner who set up before accounts existed never re-enters them.
 */
export async function enterStudio(password: string): Promise<void> {
  const id = await userId();
  const row = await readStudio(id);
  if (!(await areKeysOf(id))) await clearDevice();
  const local = await loadValues();

  let studioKey: Uint8Array | null = null;
  if (row) {
    try {
      studioKey = unwrapStudioKey(row.wrapped_key, password);
    } catch (error) {
      if (!(error instanceof WrongPassword)) throw error;
      // The password was reset, so the old studio key is gone. Start a new one; keys on this device carry over.
    }
  }

  if (row && studioKey) {
    const merged = row.vault ? await applyValues(openValues(row.vault, studioKey)) : local;
    await saveVault(id, studioKey, merged);
  } else {
    studioKey = newStudioKey();
    const { error } = await supabase()
      .from('studios')
      .upsert({
        user_id: id,
        wrapped_key: wrapStudioKey(studioKey, password),
        // Whatever was already done on this phone goes up straight away, finished or not.
        vault: sealValues(withProgress(local), studioKey),
        import_box: null,
        import_key: null,
      });
    if (error) throw explain(error);
  }

  await writeSecret(STUDIO_KEY, bytesToBase64(studioKey));
  await AsyncStorage.setItem(KEYS_OWNER, id);
  await pullJobs();
}

async function saveVault(id: string, studioKey: Uint8Array, values: Record<string, string>): Promise<void> {
  // The chat id links the Telegram bot to this account, so jobs started there show in the app.
  const chatId = (values.telegramChatId ?? '').trim();
  const { error } = await supabase()
    .from('studios')
    .update({
      vault: sealValues(withProgress(values), studioKey),
      telegram_chat_id: /^-?\d{1,20}$/.test(chatId) ? chatId : null,
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', id);
  if (error) throw explain(error);
}

export async function logIn(email: string, password: string): Promise<void> {
  const { error } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw explain(error);
  await enterStudio(password);
}

interface PendingStudio {
  email: string;
  studioKey: string;
  wrappedKey: WrappedKey;
  vault: Sealed | null;
}

/** Returns true when the account is ready now, false when the email must be confirmed first. */
export async function createAccount(email: string, password: string): Promise<boolean> {
  const { data, error } = await supabase().auth.signUp({
    email: email.trim(),
    password,
    options: { emailRedirectTo: `${WEB_ORIGIN}/auth/confirm` },
  });
  if (error) throw explain(error);
  if (data.session) {
    await enterStudio(password);
    return true;
  }
  // Waiting for the Confirm email button. The studio is prepared now, while the password is known,
  // so tapping the button on this device opens the account without asking for it again.
  const studioKey = newStudioKey();
  // Keys set up here before there was an account go along; another account's keys never do.
  const isFree = !(await AsyncStorage.getItem(KEYS_OWNER));
  const pending: PendingStudio = {
    email: email.trim().toLowerCase(),
    studioKey: bytesToBase64(studioKey),
    wrappedKey: wrapStudioKey(studioKey, password),
    vault: isFree ? sealValues(withProgress(await loadValues()), studioKey) : null,
  };
  await writeSecret(PENDING_KEY, JSON.stringify(pending));
  return false;
}

export async function resendConfirmation(email: string): Promise<void> {
  const { error } = await supabase().auth.resend({
    type: 'signup',
    email: email.trim(),
    options: { emailRedirectTo: `${WEB_ORIGIN}/auth/confirm` },
  });
  if (error) throw explain(error);
}

export type LinkResult =
  { kind: 'signedIn'; email: string; type: string } | { kind: 'expired' } | { kind: 'missing' };

/** Reads the sign-in carried by an email button's link and starts the session from it. */
export async function signInFromLink(url: string | null): Promise<LinkResult> {
  const fragment = url?.includes('#') ? url.slice(url.indexOf('#') + 1) : '';
  const query = url?.includes('?') ? url.slice(url.indexOf('?') + 1).split('#')[0] : '';
  const params = new URLSearchParams(`${query}&${fragment}`);
  if (params.get('error_code') || params.get('error')) return { kind: 'expired' };
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  if (accessToken && refreshToken) {
    const { data, error } = await supabase().auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    if (error || !data.session) return { kind: 'expired' };
    return { kind: 'signedIn', email: data.session.user.email ?? '', type: params.get('type') ?? '' };
  }
  const { data } = await supabase().auth.getSession();
  if (data.session)
    return { kind: 'signedIn', email: data.session.user.email ?? '', type: params.get('type') ?? '' };
  return { kind: 'missing' };
}

/** The 6-digit code from the same email, for when the button is on another device. */
export async function verifyCode(email: string, code: string, type: 'signup' | 'recovery'): Promise<void> {
  const token = code.replace(/\D/g, '');
  if (token.length < 6 || token.length > 10) throw new AccountError('Type the code from the email.');
  const { data, error } = await supabase().auth.verifyOtp({ email: email.trim(), token, type });
  if (error || !data.session) {
    if (error?.code === 'otp_expired')
      throw new AccountError('That code has expired or is wrong. Send a new email.');
    throw explain(error);
  }
}

/**
 * After the Confirm email button: uses the studio prepared at sign-up on this device. Returns
 * false when this device has nothing prepared (the button was opened elsewhere), so the password
 * is needed once.
 */
export async function finishSignUp(): Promise<boolean> {
  const raw = await readSecret(PENDING_KEY);
  const email = (await currentEmail())?.toLowerCase();
  if (!raw || !email) return false;
  const pending = JSON.parse(raw) as PendingStudio;
  if (pending.email !== email) return false;
  const id = await userId();
  if (await readStudio(id)) {
    await deleteSecret(PENDING_KEY);
    return false;
  }
  const { error } = await supabase()
    .from('studios')
    .insert({ user_id: id, wrapped_key: pending.wrappedKey, vault: pending.vault });
  if (error) throw explain(error);
  if (!(await areKeysOf(id))) await clearDevice();
  await writeSecret(STUDIO_KEY, pending.studioKey);
  await AsyncStorage.setItem(KEYS_OWNER, id);
  await deleteSecret(PENDING_KEY);
  if (pending.vault) await applyValues(openValues(pending.vault, base64ToBytes(pending.studioKey)));
  // Anything confirmed while waiting for the email goes up now too.
  await syncKeys().catch(() => undefined);
  return true;
}

export async function sendPasswordReset(email: string): Promise<void> {
  const { error } = await supabase().auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${WEB_ORIGIN}/auth/reset`,
  });
  if (error) throw explain(error);
}

/** Saves the new password, then opens the studio with it (keys on this device carry over). */
export async function setNewPassword(password: string): Promise<void> {
  const { error } = await supabase().auth.updateUser({ password });
  if (error) throw explain(error);
  await enterStudio(password);
}

/**
 * Saves this phone's keys and setup progress into the account, locked. Called after every confirmed step,
 * so a crash or a new phone never loses one. On a weak connection it is retried at the next start.
 */
export async function syncKeys(): Promise<void> {
  if (!hasAccounts) return;
  const studioKey = await readStudioKey();
  if (!studioKey) return;
  try {
    const id = await userId();
    if (!(await areKeysOf(id))) return;
    await saveVault(id, studioKey, await loadValues());
    await AsyncStorage.removeItem(SYNC_PENDING);
  } catch (error) {
    await AsyncStorage.setItem(SYNC_PENDING, '1');
    throw error;
  }
}

/**
 * At every start: sends progress that could not be saved last time, then brings in what the account has
 * (keys confirmed on another phone, say), so every phone shows the same steps as done.
 */
export async function refreshKeys(): Promise<void> {
  if (!hasAccounts) return;
  const studioKey = await readStudioKey();
  if (!studioKey) return;
  const id = await userId();
  if (!(await areKeysOf(id))) return;
  if (await AsyncStorage.getItem(SYNC_PENDING)) await syncKeys();
  const row = await readStudio(id);
  if (!row?.vault) return syncKeys();
  try {
    await applyValues(openValues(row.vault, studioKey));
  } catch {
    // Locked with an older studio key (the password was reset on another phone): log in again to open it.
    return;
  }
  await AsyncStorage.setItem(KEYS_OWNER, id);
  await saveVault(id, studioKey, await loadValues());
}

/** Takes everything of one account off this device. Its locked copy stays with the account. */
async function clearDevice(): Promise<void> {
  await Promise.all([
    clearValues(),
    deleteSecret(STUDIO_KEY),
    deleteSecret(IMPORT_KEY),
    AsyncStorage.removeItem(KEYS_OWNER),
    AsyncStorage.removeItem(SYNC_PENDING),
  ]);
  useSetupStore.getState().reset();
  useJobsStore.getState().clear();
  useNoticeStore.getState().reset();
  useChatStore.getState().clear();
}

/**
 * Leaves nothing behind: the keys go from this device, and the server's locked copy for the Telegram bot goes too. That
 * one needs the sign-in, so it comes first; a server that doesn't answer never keeps anyone signed in.
 */
export async function logOut(): Promise<void> {
  if (hasAccounts) {
    const unlink = supabase().functions.invoke(serverFunction('studio'), { body: { action: 'unlink' } });
    await withTimeout<unknown>(
      Promise.resolve(unlink).catch(() => undefined),
      8_000,
      undefined,
    );
    await supabase()
      .auth.signOut()
      .catch(() => undefined);
  }
  await clearDevice();
  await deleteSecret(PENDING_KEY);
}

export async function saveJob(job: JobEntry): Promise<void> {
  if (!hasAccounts || !(await readStudioKey())) return;
  const { error } = await supabase()
    .from('jobs')
    .upsert({
      id: job.id,
      title: job.title.slice(0, 200),
      recaps: job.recaps,
      created_at: new Date(job.createdAt).toISOString(),
    });
  if (error) throw explain(error);
}

/** Removes a recap from the account, so it disappears on every phone. */
export async function deleteJob(id: string): Promise<void> {
  if (!hasAccounts || !(await readStudioKey())) return;
  const { error } = await supabase().from('jobs').delete().eq('id', id);
  if (error) throw explain(error);
}

export async function pullJobs(): Promise<void> {
  const { data, error } = await supabase()
    .from('jobs')
    .select('id, title, recaps, created_at')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw explain(error);
  const store = useJobsStore.getState();
  for (const row of [...(data ?? [])].reverse()) {
    store.add({ id: row.id, title: row.title, recaps: row.recaps, createdAt: Date.parse(row.created_at) });
  }
}

/**
 * Step one of bringing keys from GitHub: a one-time key pair. Only its public half goes to the
 * account; GitHub locks the keys to it, and only this device can open the result.
 */
export async function requestKeysFromGitHub(): Promise<void> {
  const pair = nacl.box.keyPair.fromSecretKey(Crypto.getRandomBytes(nacl.box.secretKeyLength));
  await writeSecret(IMPORT_KEY, bytesToBase64(pair.secretKey));
  const { error } = await supabase()
    .from('studios')
    .update({
      import_key: bytesToBase64(pair.publicKey),
      import_box: null,
      import_requested_at: new Date().toISOString(),
    })
    .eq('user_id', await userId());
  if (error) throw explain(error);
}

function openSealedBox(sealed: Uint8Array, secretKey: Uint8Array): Uint8Array | null {
  const publicKey = nacl.box.keyPair.fromSecretKey(secretKey).publicKey;
  const ephemeral = sealed.slice(0, nacl.box.publicKeyLength);
  const nonceInput = new Uint8Array(ephemeral.length + publicKey.length);
  nonceInput.set(ephemeral);
  nonceInput.set(publicKey, ephemeral.length);
  const nonce = blake2b(nonceInput, undefined, nacl.box.nonceLength);
  return nacl.box.open(sealed.slice(nacl.box.publicKeyLength), nonce, ephemeral, secretKey);
}

/** Step two: if GitHub has answered, opens the keys, keeps them on this device and in the account. */
export async function collectKeysFromGitHub(): Promise<boolean> {
  const secret = await readSecret(IMPORT_KEY);
  if (!secret) return false;
  const row = await readStudio(await userId());
  if (!row?.import_box) return false;
  const opened = openSealedBox(base64ToBytes(row.import_box), base64ToBytes(secret));
  if (!opened) throw new AccountError('The keys from GitHub could not be opened. Try again.');
  const parsed = JSON.parse(utf8ToText(opened)) as Record<string, unknown>;
  const allowed = new Set(STEPS.flatMap((step) => step.fields.map((field) => field.key)));
  const current = await loadValues();
  const merged = { ...current };
  for (const [key, value] of Object.entries(parsed)) {
    if (allowed.has(key) && typeof value === 'string' && value.trim() && !current[key])
      merged[key] = value.trim();
  }
  await Promise.all(Object.entries(merged).map(([key, value]) => saveValue(key, value)));
  await deleteSecret(IMPORT_KEY);
  const { error } = await supabase()
    .from('studios')
    .update({ import_key: null, import_box: null, import_requested_at: null })
    .eq('user_id', row.user_id);
  if (error) throw explain(error);
  await syncKeys();
  return true;
}

export async function hasImportPending(): Promise<boolean> {
  return Boolean(await readSecret(IMPORT_KEY));
}

/** Stops waiting for keys from GitHub; the one-time key made for it is thrown away. */
export async function cancelKeysFromGitHub(): Promise<void> {
  await deleteSecret(IMPORT_KEY);
}
