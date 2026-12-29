import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountService } from './stand-ins/account-service';
import { usePhone } from './stand-ins/phone';
import { StudioWorld } from './stand-ins/studio-world';

const PASSWORD = 'a long password';

let service: AccountService;
let world: StudioWorld;

async function openApp() {
  vi.doMock('@/features/account/supabase', () => ({ supabase: () => service.client() }));
  return {
    account: await import('@/features/account/account.api'),
    keys: await import('@/features/setup/keys.store'),
    studio: await import('@/features/setup/studio'),
    jobs: await import('@/features/jobs/jobs.api'),
  };
}

type App = Awaited<ReturnType<typeof openApp>>;

const keysOf = (name: string) => ({
  githubToken: `github_pat_${name}`,
  githubRepo: `${name}/recapsom-studio`,
  groqKey: `${name}-groq`,
  geminiKey: `${name}-gemini`,
  b2KeyId: `${name}-id`,
  b2AppKey: `${name}-key`,
  b2Bucket: `${name}-storage`,
});

async function setKeys(app: App, values: Record<string, string>) {
  for (const [name, value] of Object.entries(values)) await app.keys.saveValue(name, value);
  for (const step of ['github', 'groq', 'gemini', 'backblaze', 'telegram'] as const) {
    app.keys.useSetupStore.getState().markVerified(step, true);
  }
  await app.account.syncKeys();
}

/** Logs in; the first time, the person also adds their keys. */
async function enter(app: App, name: string) {
  await app.account.logIn(`${name}@example.com`, PASSWORD);
  if (world.buckets.has(`${name}-storage`)) return;
  world.addStorage(`${name}-storage`, `${name}-id:${name}-key`);
  await setKeys(app, keysOf(name));
}

async function makeRecap(app: App): Promise<string> {
  return app.jobs.createJob(await app.studio.openStudio(), {
    title: 'A film',
    source: { type: 'url', url: 'https://example.com/film.mp4' },
    recaps: 1,
    minutes: 3,
    voice: 'am_michael' as never,
    language: 'en',
    speed: null,
  });
}

beforeEach(() => {
  service = new AccountService();
  world = new StudioWorld();
  vi.stubGlobal('fetch', world.fetch);
  usePhone();
});

describe('the app and the studio always use the same storage', () => {
  it('when the studio still held an older key', async () => {
    const app = await openApp();
    await enter(app, 'ada');
    world.addStorage('ada-old-storage', 'old-id:old-key');
    const old = { B2_KEY_ID: 'old-id', B2_APP_KEY: 'old-key', B2_BUCKET_NAME: 'ada-old-storage' };
    world.secrets.set('ada/recapsom-studio', old);

    const id = await makeRecap(app);
    expect(world.runs).toEqual([{ repo: 'ada/recapsom-studio', job: id, outcome: 'found' }]);
  });

  it('when a recap that stopped for that reason is started again', async () => {
    const app = await openApp();
    await enter(app, 'ada');
    const id = await makeRecap(app);
    world.addStorage('ada-old-storage', 'old-id:old-key');
    Object.assign(world.secrets.get('ada/recapsom-studio')!, {
      B2_KEY_ID: 'old-id',
      B2_APP_KEY: 'old-key',
      B2_BUCKET_NAME: 'ada-old-storage',
    });

    await app.jobs.resumeJob(id);
    expect(world.runs.map((run) => run.outcome)).toEqual(['found', 'found']);
  });

  it('for each account, when two take turns in one browser', async () => {
    const app = await openApp();
    for (const name of ['ada', 'ben', 'ada']) {
      await enter(app, name);
      const id = await makeRecap(app);
      expect(world.runs.at(-1)).toEqual({ repo: `${name}/recapsom-studio`, job: id, outcome: 'found' });
      expect([...world.buckets.get(`${name}-storage`)!.files.keys()]).toContain(`jobs/${id}/job.json`);
      await app.account.logOut();
    }
  });

  it('when the Backblaze key was changed without closing the app', async () => {
    const app = await openApp();
    await enter(app, 'ada');
    await makeRecap(app);
    world.addStorage('ada-new-storage', 'new-id:new-key');
    await setKeys(app, { b2KeyId: 'new-id', b2AppKey: 'new-key', b2Bucket: 'ada-new-storage' });

    const id = await makeRecap(app);
    expect(world.runs.at(-1)?.outcome).toBe('found');
    expect([...world.buckets.get('ada-new-storage')!.files.keys()]).toContain(`jobs/${id}/job.json`);
  });

  it('when the key was changed on another phone', async () => {
    const laptop = usePhone();
    await enter(await openApp(), 'ada');
    usePhone();
    const phone = await openApp();
    await enter(phone, 'ada');
    world.addStorage('ada-new-storage', 'new-id:new-key');
    await setKeys(phone, { b2KeyId: 'new-id', b2AppKey: 'new-key', b2Bucket: 'ada-new-storage' });

    usePhone(laptop);
    await makeRecap(await openApp());
    expect(world.runs.at(-1)?.outcome).toBe('found');
    expect(world.secrets.get('ada/recapsom-studio')?.B2_BUCKET_NAME).toBe('ada-new-storage');
  });

  it('or nothing starts at all, when the studio can’t take the keys', async () => {
    const app = await openApp();
    await enter(app, 'ada');
    world.refusesSecrets = true;
    await expect(makeRecap(app)).rejects.toThrow(/GitHub/);
    expect(world.runs).toEqual([]);
  });
});

it('a key still being typed is never used: the one that passed its check is', async () => {
  const app = await openApp();
  await enter(app, 'ada');
  await app.keys.saveValue('b2AppKey', 'half a k');
  app.keys.useSetupStore.getState().markVerified('backblaze', false);
  await makeRecap(app);
  expect(world.runs.at(-1)?.outcome).toBe('found');
  expect(world.secrets.get('ada/recapsom-studio')?.B2_APP_KEY).toBe('ada-key');
});

it('an unfinished setup says which step is open, and starts nothing', async () => {
  const app = await openApp();
  await enter(app, 'ada');
  await setKeys(app, { groqKey: '' });
  await expect(makeRecap(app)).rejects.toThrow(/Finish the Groq step/);
  expect(world.runs).toEqual([]);
});

describe('one account’s keys never end up in another', () => {
  it('when an email signs in a second account while the first one is still here', async () => {
    const app = await openApp();
    await enter(app, 'ada');
    const adas = service.studios.get('ada@example.com');
    // The code from a reset email signs in at once, before there is a new password.
    service.signInFromEmail('ben@example.com');
    expect(await app.account.isSignedIn()).toBe(false);
    await app.account.syncKeys();
    await app.account.refreshKeys();
    expect(service.studios.has('ben@example.com')).toBe(false);

    await app.account.setNewPassword('another long password');
    expect(await app.keys.loadValues()).toMatchObject({ githubRepo: '', b2KeyId: '', groqKey: '' });
    expect(service.studios.get('ada@example.com')).toEqual(adas);

    await app.account.logOut();
    await enter(app, 'ada');
    expect(await app.keys.loadValues()).toMatchObject(keysOf('ada'));
  });

  it('but a person’s own keys stay on their device through a password reset', async () => {
    const app = await openApp();
    await enter(app, 'ada');
    service.signInFromEmail('ada@example.com');
    await app.account.setNewPassword('another long password');
    expect(await app.keys.loadValues()).toMatchObject(keysOf('ada'));
  });
});
