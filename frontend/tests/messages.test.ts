import { afterEach, describe, expect, it, vi } from 'vitest';

import { isAiAllowanceStop, nextAiRefill } from '@/features/jobs/ai-refill';
import { downloadName, storageName, videosOf } from '@/features/jobs/downloads';
import type { RecapResult } from '@/features/jobs/jobs.types';
import { explainStop } from '@/features/jobs/stop-reason';
import { errorMessage, requestJson } from '@/lib/http';
import {
  describeItem,
  isAnswered,
  planFreeUp,
  warnBeforeDelete,
  type StorageUsage,
  type StoredItem,
} from '@/features/storage/free-up';

const item = (title: string, made: number, extra: Partial<StoredItem> = {}): StoredItem => ({
  title,
  made,
  bytes: 1e9,
  inTelegram: false,
  isMovie: false,
  ...extra,
});

const stored: StorageUsage = {
  used: 8e9,
  limit: 10e9,
  videos: 8e9,
  updated: 100,
  oldest: 2,
  items: [
    item('First', 10),
    item('Second', 20, { inTelegram: true }),
    item('Third', 30),
    item('Kyle', 40, { isMovie: true }),
  ],
};

describe('what "Free up storage" says before it deletes anything', () => {
  it('offers the oldest first, up to exactly the ones it names', () => {
    const plan = planFreeUp(stored, 'oldest');
    expect(plan).toMatchObject({ bytes: 2e9, until: 20, onlyHere: 1 });
    expect(plan?.items.map((one) => one.title)).toEqual(['First', 'Second']);
    expect(planFreeUp(stored, 'all')).toMatchObject({ bytes: 4e9, until: 40, onlyHere: 3 });
  });

  it('offers nothing when nothing is stored, or not listed yet', () => {
    const { items: _, oldest: __, ...older } = stored;
    for (const usage of [null, undefined, older, { ...stored, items: [], oldest: 0 }]) {
      expect(planFreeUp(usage, 'oldest')).toBeNull();
      expect(planFreeUp(usage, 'all')).toBeNull();
    }
  });

  it('warns about every video that exists nowhere else', () => {
    const plan = (items: StoredItem[]) => planFreeUp({ ...stored, items }, 'all')!;
    expect(warnBeforeDelete(plan(stored.items!))).toContain('3 of these are only in your storage');
    expect(warnBeforeDelete(plan([item('First', 10)]))).toContain('These are only in your storage');
    expect(warnBeforeDelete(plan([item('Second', 20, { inTelegram: true })]))).toContain('stay there');
  });

  it('names a recap and an uploaded movie so they can’t be confused', () => {
    expect(describeItem(item('First', 1_798_000_000))).toMatch(/^First · \d+ Dec · 1\.0 GB$/);
    expect(describeItem(item('Kyle', 1_798_000_000, { isMovie: true }))).toContain(
      'Kyle, the movie you uploaded',
    );
  });

  it('says done only when what was approved is really gone', () => {
    const asked = { at: 50_000, until: 20 };
    expect(isAnswered(asked, stored)).toBe(false);
    expect(isAnswered(asked, { ...stored, items: stored.items!.slice(2) })).toBe(true);
    expect(isAnswered({ at: 50_000, until: 0 }, stored)).toBe(true);
    expect(isAnswered({ at: 200_000, until: 0 }, stored)).toBe(false);
  });
});

describe('why a recap stopped', () => {
  it('names a problem only when the person can fix it', () => {
    expect(explainStop('Backblaze key can manage other keys')).toContain(
      'Backblaze key needs to be replaced',
    );
    expect(explainStop('Backblaze: storage is full (the free plan holds 10 GB)')).toContain(
      'Choose what to delete',
    );
    const technical = explainStop('unexpected AttributeError: module cv2 has no attribute');
    expect(technical).not.toMatch(/cv2|Attribute|key/);
  });

  it('waits for tomorrow’s allowance only when today’s is really used up', () => {
    expect(isAiAllowanceStop("today's free AI allowance is used up. It refills at 9 am Lagos time")).toBe(
      true,
    );
    expect(isAiAllowanceStop('a service did not answer properly. Say “resume” in a few minutes')).toBe(false);
    expect(isAiAllowanceStop(undefined)).toBe(false);
  });

  it('knows when the allowance refills, in winter and in summer', () => {
    const lagosHour = (at: number) => (new Date(at).getUTCHours() + 1) % 24;
    expect(lagosHour(nextAiRefill(Date.UTC(2026, 11, 29, 12)))).toBe(9);
    expect(lagosHour(nextAiRefill(Date.UTC(2026, 6, 1, 12)))).toBe(8);
  });
});

describe('a full storage', () => {
  const refuse = (reply: string) => {
    vi.stubGlobal('fetch', async () => new Response(reply, { status: 403 }));
    return requestJson('Backblaze', 'https://storage/upload').catch(errorMessage);
  };
  afterEach(() => vi.unstubAllGlobals());

  it('is called full, never a wrong key', async () => {
    const message =
      'Cannot upload files, storage cap exceeded. See the Caps & Alerts page to increase your cap.';
    for (const reply of [
      JSON.stringify({ code: 'storage_cap_exceeded', message, status: 403 }),
      `<Error><Code>AccessDenied</Code><Message>${message}</Message></Error>`,
    ]) {
      expect(await refuse(reply)).toContain('Your storage is full');
    }
    expect(await refuse('{"code":"access_denied"}')).toContain("didn't accept this key");
  });
});

describe('downloads', () => {
  const recap = {
    number: 1,
    shortLength: '3:00',
    youtubeTitles: ['Kyle Movie Recap: He Trusted the Wrong Woman'],
  } as RecapResult;

  it('carry the YouTube title, with tall and short marked', () => {
    const names = videosOf(recap).map((kind) => downloadName(recap, 'Kyle', 1, kind));
    const title = 'Kyle Movie Recap - He Trusted the Wrong Woman';
    expect(names).toEqual([`${title}.mp4`, `${title} (Tall).mp4`, `${title} (Short).mp4`]);
  });

  it('are looked for where the engine saves them', () => {
    expect(storageName('job', 2, 'tall')).toBe('out/job/recap-2/tall.mp4');
  });
});
