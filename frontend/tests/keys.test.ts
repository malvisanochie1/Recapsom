import { existsSync } from 'node:fs';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountService } from './stand-ins/account-service';
import { usePhone } from './stand-ins/phone';

const KEYS = { groqKey: 'groq-key-of-this-person', geminiKey: 'gemini-key-of-this-person' };
const PASSWORD = 'a long password';

let service: AccountService;

async function openApp() {
  vi.doMock('@/features/account/supabase', () => ({ supabase: () => service.client() }));
  return {
    account: await import('@/features/account/account.api'),
    keys: await import('@/features/setup/keys.store'),
  };
}

async function setUp(app: Awaited<ReturnType<typeof openApp>>) {
  await app.account.logIn('ada@example.com', PASSWORD);
  for (const [name, value] of Object.entries(KEYS)) await app.keys.saveValue(name, value);
  app.keys.useSetupStore.getState().markVerified('groq', true);
  app.keys.useSetupStore.getState().markVerified('gemini', true);
  await app.account.syncKeys();
}

beforeEach(() => {
  service = new AccountService();
});

describe('keys belong to the account', () => {
  it('are all there, still confirmed, after logging in on another phone', async () => {
    usePhone();
    await setUp(await openApp());

    usePhone();
    const second = await openApp();
    await second.account.logIn('ada@example.com', PASSWORD);
    expect(await second.keys.loadValues()).toMatchObject(KEYS);
    expect(second.keys.useSetupStore.getState().verified).toMatchObject({ groq: true, gemini: true });
  });

  it('are still there when the app is closed and opened again', async () => {
    const phone = usePhone();
    await setUp(await openApp());
    usePhone(phone);
    const again = await openApp();
    expect(await again.keys.loadValues()).toMatchObject(KEYS);
  });

  it('reach the account later when the connection was down as they were confirmed', async () => {
    const phone = usePhone();
    const app = await openApp();
    await app.account.logIn('ada@example.com', PASSWORD);
    service.isReachable = false;
    await app.keys.saveValue('groqKey', KEYS.groqKey);
    await expect(app.account.syncKeys()).rejects.toThrow(/connection/);

    service.isReachable = true;
    usePhone(phone);
    await (await openApp()).account.refreshKeys();
    usePhone();
    const second = await openApp();
    await second.account.logIn('ada@example.com', PASSWORD);
    expect((await second.keys.loadValues()).groqKey).toBe(KEYS.groqKey);
  });

  it('are locked before they leave the phone', async () => {
    usePhone();
    await setUp(await openApp());
    const stored = JSON.stringify([...service.studios]);
    for (const value of [...Object.values(KEYS), PASSWORD]) expect(stored).not.toContain(value);
  });

  it('never open for another person', async () => {
    const phone = usePhone();
    const app = await openApp();
    await setUp(app);
    await app.account.logOut();
    expect(phone.dump()).not.toContain(KEYS.groqKey);
    // The server's locked copy, which only the Telegram bot uses, goes as well.
    expect(service.called).toContainEqual({ name: 'studio', body: { action: 'unlink' } });

    await app.account.logIn('someone-else@example.com', PASSWORD);
    expect(await app.keys.loadValues()).toMatchObject({ groqKey: '', geminiKey: '' });
    expect(app.keys.useSetupStore.getState().verified).toMatchObject({ groq: false, gemini: false });
  });

  it('do not open with the wrong password', async () => {
    const { newStudioKey, unwrapStudioKey, wrapStudioKey } = await import('@/features/account/vault');
    const key = newStudioKey();
    const wrapped = wrapStudioKey(key, PASSWORD);
    expect(unwrapStudioKey(wrapped, PASSWORD)).toEqual(key);
    expect(() => unwrapStudioKey(wrapped, 'another password')).toThrow(/does not open/);
  });
});

it('the buttons in the emails lead to pages that exist', async () => {
  usePhone();
  const { account } = await openApp();
  await account.sendPasswordReset('ada@example.com');
  await account.createAccount('ada@example.com', PASSWORD);
  expect(service.emailLinks).toHaveLength(2);
  for (const link of service.emailLinks) {
    const page = new URL(`../src/app${new URL(link).pathname}.tsx`, import.meta.url);
    expect(existsSync(page), link).toBe(true);
  }
});
