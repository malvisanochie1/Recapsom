import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountService } from './stand-ins/account-service';
import { usePhone } from './stand-ins/phone';

const saveSecrets = vi.fn();
const signIn = vi.fn();
let service: AccountService;

async function openApp() {
  vi.doMock('@/features/account/supabase', () => ({ supabase: () => service.client() }));
  vi.doMock('@/features/github/github.api', () => ({ saveSecrets, syncStudioWorkflows: async () => false }));
  vi.doMock('@/features/storage/b2.api', () => ({ signIn, StorageOpenError: class extends Error {} }));
  return {
    keys: await import('@/features/setup/keys.store'),
    needs: await import('@/features/setup/needs'),
    save: await import('@/features/setup/save-keys'),
    checks: await import('@/features/setup/checks'),
    steps: await import('@/features/setup/steps'),
  };
}
type App = Awaited<ReturnType<typeof openApp>>;

const VALUES: Record<string, Record<string, string>> = {
  github: { githubToken: 'token', githubRepo: 'ada/recapsom-studio' },
  groq: { groqKey: 'groq' },
  gemini: { geminiKey: 'gemini' },
  backblaze: { b2KeyId: 'big', b2AppKey: 'big-secret', b2Bucket: 'recapsom-ada' },
  telegram: { telegramToken: '1:bot', telegramChatId: '5' },
  telegramId: { telegramApiId: '12345', telegramApiHash: 'f'.repeat(32) },
};

async function finish(app: App, ...ids: (keyof typeof VALUES)[]) {
  for (const id of ids) {
    for (const [name, value] of Object.entries(VALUES[id]!)) await app.keys.saveValue(name, value);
    app.keys.useSetupStore.getState().markVerified(id as never, true);
  }
}

beforeEach(() => {
  usePhone();
  service = new AccountService();
  saveSecrets.mockReset();
  signIn.mockReset().mockResolvedValue({});
});

describe('a key is asked for only by what needs it', () => {
  const missing = async (app: App, action: 'recap' | 'assistant' | 'bot' | 'telegramFiles') =>
    (await app.needs.missingFor(action)).map((step) => step.id);

  it('names exactly what is missing, and never Telegram for a recap', async () => {
    const app = await openApp();
    expect(await missing(app, 'recap')).toEqual(['github', 'groq', 'gemini', 'backblaze']);
    expect(await missing(app, 'assistant')).toEqual(['groq']);
    await finish(app, 'github', 'groq');
    expect(await missing(app, 'recap')).toEqual(['gemini', 'backblaze']);
    expect(await missing(app, 'assistant')).toEqual([]);
    expect(await missing(app, 'telegramFiles')).toEqual(['telegram', 'telegramId']);
  });

  it('counts a step skipped in an earlier version as not done', async () => {
    const app = await openApp();
    app.keys.useSetupStore.getState().markVerified('telegram', true);
    await finish(app, 'github', 'groq', 'gemini', 'backblaze');
    expect(await missing(app, 'bot')).toEqual(['telegram']);
  });
});

describe('confirmed keys', () => {
  it('wait in the account until there is a studio, then all go in', async () => {
    const app = await openApp();
    await finish(app, 'groq');
    await app.save.saveConfirmedKeys();
    expect(saveSecrets).not.toHaveBeenCalled();
    await finish(app, 'github');
    await app.save.saveConfirmedKeys();
    expect(saveSecrets.mock.lastCall?.[2]).toEqual({ GROQ_API_KEY: 'groq' });
    expect(app.keys.useSetupStore.getState().savedToGitHub).toBe(true);
  });

  it('leave out a key that didn’t pass its check', async () => {
    const app = await openApp();
    await finish(app, 'github', 'groq');
    await app.keys.saveValue('geminiKey', 'half a key');
    await app.save.saveConfirmedKeys();
    expect(saveSecrets.mock.lastCall?.[2]).not.toHaveProperty('GEMINI_API_KEY');
  });

  it('reach a new bot at once, and only say whether a Telegram ID is there', async () => {
    const app = await openApp();
    await finish(app, 'github', 'groq', 'gemini', 'backblaze', 'telegram');
    await app.save.saveConfirmedKeys();
    const link = () => service.called.filter(({ name }) => name === 'studio').at(-1)?.body;
    expect(link()).toMatchObject({ action: 'link', botToken: '1:bot', hasTelegramId: false });
    await finish(app, 'telegramId');
    await app.save.saveConfirmedKeys();
    expect(link()).toMatchObject({ hasTelegramId: true });
    expect(JSON.stringify(service.called)).not.toContain('f'.repeat(32));
  });
});

describe('a Backblaze key', () => {
  const LIMITED = { keyId: 'small', appKey: 'small-secret', bucket: 'recapsom-ada', isNew: true };

  it('is swapped for one that opens only this storage, saved before the old one is let go', async () => {
    const app = await openApp();
    await finish(app, 'github', 'groq', 'gemini', 'backblaze');
    app.keys.useSetupStore.getState().markSaved(true);
    service.answers.set('storage', LIMITED);
    saveSecrets.mockImplementation(async () => {
      expect((await app.keys.loadValues()).b2KeyId).toBe('big');
    });
    expect(await app.save.swapFullStorageKey()).toBe(true);
    expect(saveSecrets.mock.lastCall?.[2]).toEqual({ B2_KEY_ID: 'small', B2_APP_KEY: 'small-secret' });
    expect(await app.keys.loadValues()).toMatchObject({ b2KeyId: 'small', b2AppKey: 'small-secret' });
    // Done once: the next start has nothing left to do.
    service.called.length = 0;
    expect(await app.save.swapFullStorageKey()).toBe(false);
    expect(service.called).toEqual([]);
  });

  it('stays in use when the new one can’t be saved to the studio', async () => {
    const app = await openApp();
    await finish(app, 'github', 'groq', 'gemini', 'backblaze');
    app.keys.useSetupStore.getState().markSaved(true);
    service.answers.set('storage', LIMITED);
    saveSecrets.mockRejectedValue(new Error('GitHub is down'));
    expect(await app.save.swapFullStorageKey()).toBe(false);
    expect((await app.keys.loadValues()).b2KeyId).toBe('big');
  });

  it('that is already limited is kept, quietly', async () => {
    const app = await openApp();
    await finish(app, 'github', 'groq', 'gemini', 'backblaze');
    app.keys.useSetupStore.getState().markSaved(true);
    service.answers.set('storage', { ...LIMITED, keyId: 'big', appKey: 'big-secret', isNew: false });
    expect(await app.save.swapFullStorageKey()).toBe(false);
    expect(saveSecrets).not.toHaveBeenCalled();
    expect((await app.keys.loadValues()).limitedB2Key).toBe('big');
  });

  it('is turned into the storage and its own key when it is first added', async () => {
    const app = await openApp();
    service.answers.set('storage', LIMITED);
    const filled: Record<string, string> = {};
    const values = { b2KeyId: 'big', b2AppKey: 'big-secret' };
    const said = await app.checks.verifyStep(app.steps.stepOf('backblaze'), values, (key, value) => {
      filled[key] = value;
    });
    expect(said).toContain('You can delete the key you pasted');
    expect(filled).toEqual({
      b2KeyId: 'small',
      b2AppKey: 'small-secret',
      b2Bucket: 'recapsom-ada',
      limitedB2Key: 'small',
    });
  });

  it('is blamed only when Backblaze itself refused it', async () => {
    const app = await openApp();
    const check = () =>
      app.checks
        .verifyStep(app.steps.stepOf('backblaze'), { b2KeyId: 'big', b2AppKey: 'x' })
        .catch((error: Error) => error.message);
    service.answers.set('storage', { problem: 'key-refused' });
    expect(await check()).toContain('didn’t accept this key');
    service.answers.set('storage', { problem: 'backblaze-not-answering' });
    expect(await check()).toContain('It isn’t your key');
  });
});

describe('a Telegram ID', () => {
  it.each([
    [{ telegramApiId: 'abc' }, 'only numbers'],
    [{ telegramApiId: '123456', telegramApiHash: 'too short' }, '32 letters and numbers'],
  ])('that can’t be right is caught before the studio is asked', async (extra, words) => {
    const app = await openApp();
    const values = { ...VALUES.telegramId, ...extra } as Record<string, string>;
    await expect(app.checks.verifyStep(app.steps.stepOf('telegramId'), values)).rejects.toThrow(words);
  });
});

it('one run is never given more recaps than it can finish', async () => {
  const { mostRecaps } = await import('@/features/jobs/run-time');
  expect([3, 10, 15, 20, 25, 30].map(mostRecaps)).toEqual([4, 4, 4, 3, 2, 2]);
});

it('no number of recaps a day is shown before one was measured', async () => {
  const { countCredits } = await import('@/features/usage/credits');
  expect(countCredits(null, null)).toBeNull();
  expect(countCredits({ used: { flash: 3 } }, null)).toBeNull();
  expect(countCredits({ perRecap: { flash: 5 }, recapBytes: 1e9 }, null)?.left).toBe(4);
});

it('logging in only ever leads on to a page of this app', async () => {
  vi.doMock('expo-router', () => ({}));
  const { safeNext } = await import('@/features/account/use-sign-in-guard');
  expect(safeNext('/setup?step=telegramId')).toBe('/setup?step=telegramId');
  for (const next of [
    'https://elsewhere.example',
    '//elsewhere.example',
    '/\\elsewhere.example',
    'setup',
    '',
    undefined,
    ['/a'],
  ]) {
    expect(safeNext(next)).toBeNull();
  }
});
