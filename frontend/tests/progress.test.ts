import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountService } from './stand-ins/account-service';
import { usePhone } from './stand-ins/phone';

const readJson = vi.fn();
const KEYS = { b2KeyId: 'id', b2AppKey: 'key', b2Bucket: 'storage' };
let service: AccountService;

async function openApp() {
  vi.doMock('@/features/account/supabase', () => ({ supabase: () => service.client() }));
  vi.doMock('@/features/storage/b2.api', () => ({
    readJson,
    signIn: async () => ({}),
    writeJson: vi.fn(),
    StorageOpenError: class extends Error {},
  }));
  const { saveValue } = await import('@/features/setup/keys.store');
  for (const [name, value] of Object.entries(KEYS)) await saveValue(name, value);
  return {
    jobs: await import('@/features/jobs/jobs.api'),
    hook: await import('@/features/jobs/use-job-status'),
    week: await import('@/features/jobs/week'),
  };
}

beforeEach(() => {
  usePhone();
  service = new AccountService();
  readJson.mockReset();
});

describe('a recap’s progress', () => {
  it('comes from the account when it is there, without spending a storage read', async () => {
    service.statuses.set('job', { status: { stage: 'making', updated: 1 } });
    const { jobs } = await openApp();
    expect(await jobs.fetchStatus('job')).toEqual({ status: { stage: 'making', updated: 1 }, isLive: true });
    expect(readJson).not.toHaveBeenCalled();
  });

  it('comes from the person’s own storage when the account has none', async () => {
    readJson.mockResolvedValue({ stage: 'done', updated: 1 });
    const { jobs } = await openApp();
    expect(await jobs.fetchStatus('job')).toMatchObject({ status: { stage: 'done' }, isLive: false });
    expect(readJson.mock.calls[0]?.[1]).toBe('jobs/job/status.json');
  });

  it('still shows when the account can’t be reached', async () => {
    service.isReachable = false;
    readJson.mockResolvedValue({ stage: 'studying', updated: 1 });
    const { jobs } = await openApp();
    expect(await jobs.fetchStatus('job')).toMatchObject({ status: { stage: 'studying' } });
  });

  it('is asked for all recaps at once in the list', async () => {
    service.statuses.set('a', { status: { stage: 'making', recap: 1, of: 3, updated: 5 } });
    service.statuses.set('b', { status: { stage: 'done', updated: 9 } });
    const { jobs } = await openApp();
    const found = await jobs.fetchShortStatuses(['a', 'b', 'c']);
    expect(Object.fromEntries(found)).toEqual({
      a: { stage: 'making', recap: 1, of: 3, updated: 5 },
      b: { stage: 'done', updated: 9 },
    });
  });

  it('shows a recap that was sent again as waiting, until the studio says something new', async () => {
    const { hook } = await openApp();
    const job = { id: 'a', title: 'Kyle', createdAt: 0, recaps: 1, resentOver: 5 };
    expect(hook.afterResend({ stage: 'failed', updated: 5 }, job).stage).toBe('queued');
    expect(hook.afterResend({ stage: 'studying', updated: 6 }, job).stage).toBe('studying');
    expect(hook.afterResend({ stage: 'failed', updated: 5 }, undefined).stage).toBe('failed');
  });
});

describe('the week a finished recap keeps its videos', () => {
  const NOW = 1_800_000_000_000;
  const at = (days: number) => NOW / 1000 + days * 86_400;

  it('counts down from 7 and marks the last day', async () => {
    const { week } = await openApp();
    expect(week.keeping({ deletesAt: at(7) }, NOW)?.label).toBe('Videos kept 7 more days');
    expect(week.keeping({ deletesAt: at(1.5) }, NOW)).toMatchObject({ isLastDay: false });
    expect(week.keeping({ deletesAt: at(0.5) }, NOW)).toEqual({
      label: 'Videos kept 1 more day',
      isLastDay: true,
    });
    expect(week.keeping({ deletesAt: at(-0.1) }, NOW)?.label).toBe('Videos go today');
  });

  it('promises nothing before a date is set, or after the videos are gone', async () => {
    const { week } = await openApp();
    expect(week.keeping({}, NOW)).toBeNull();
    expect(week.keeping({ deletesAt: at(-1), deletedAt: at(-1) }, NOW)).toBeNull();
    expect(week.goneText(at(0))).toContain('still here');
  });

  it('opens the watch page while it works, and the video itself after that', async () => {
    const { week } = await openApp();
    expect(week.isLinkFresh({ deletesAt: at(6) }, undefined, NOW)).toBe(true);
    expect(week.isLinkFresh({ deletesAt: at(0.2) }, undefined, NOW)).toBe(false);
    expect(week.isLinkFresh({}, at(-20), NOW)).toBe(false);
  });
});
