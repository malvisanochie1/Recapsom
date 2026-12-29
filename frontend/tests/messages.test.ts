import { afterEach, describe, expect, it, vi } from 'vitest';

import { isAiAllowanceStop, nextAiRefill } from '@/features/jobs/ai-refill';
import { downloadName, storageName, videosOf } from '@/features/jobs/downloads';
import type { RecapResult } from '@/features/jobs/jobs.types';
import { explainRun, explainStop } from '@/features/jobs/stop-reason';
import { stepToFix } from '@/features/setup/needs';
import { errorMessage, isOurProblem, requestJson, type ServiceError } from '@/lib/http';
import {
  describeItem,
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
    expect(warnBeforeDelete(plan([item('First', 10)]))).toContain('This is only in your storage');
    expect(warnBeforeDelete(plan([item('Second', 20, { inTelegram: true })]))).toContain('stay there');
  });

  it('names a recap and an uploaded movie so they can’t be confused', () => {
    expect(describeItem(item('First', 1_798_000_000))).toMatch(/^First · \d+ Dec · 1\.0 GB$/);
    expect(describeItem(item('Kyle', 1_798_000_000, { isMovie: true }))).toContain(
      'Kyle, the movie you uploaded',
    );
  });
});

describe('why a recap stopped', () => {
  it('is told in the studio’s own plain words, with a button only for a key that was really refused', () => {
    const refused = explainStop(
      'Groq refused its key. Open Settings in the app and check the Groq key',
      'groq',
    );
    expect(refused.step?.id).toBe('groq');
    const spent = explainStop("today's free AI allowance is used up. Say “resume” after 9 am", '');
    expect(spent).toMatchObject({
      step: null,
      text: "Today's free AI allowance is used up. Tap Resume after 9 am.",
    });
    expect(explainStop('your storage is full (the free plan holds 10 GB)', 'storage')).toMatchObject({
      isStorageFull: true,
      step: null,
    });
    expect(explainStop(undefined, undefined).text).toContain('on our side');
  });

  it.each([
    ['Backblaze: HTTP 401 bad_auth_token', 'backblaze'],
    ['Gemini: HTTP 400 INVALID_ARGUMENT API_KEY_INVALID', 'gemini'],
    ['Groq: HTTP 401 invalid_api_key', 'groq'],
  ])('a run that only left “%s” leads to that key', (reason, step) => {
    expect(explainRun(reason).step?.id).toBe(step);
  });

  it.each([
    'unexpected AttributeError: module cv2 has no attribute',
    'Gemini: HTTP 503 UNAVAILABLE',
    'Backblaze: daily free download limit reached; it resets at midnight GMT',
    'Backblaze: storage is full (the free plan holds 10 GB)',
    '',
  ])('and “%s” never blames a key or shows technical words', (reason) => {
    const stop = explainRun(reason);
    expect(stop.step).toBeNull();
    expect(stop.text).not.toMatch(/cv2|Attribute|HTTP|replace|check .*key/i);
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

describe('what a service’s “no” is told as', () => {
  const refuse = async (service: string, status: number, reply: string) => {
    vi.stubGlobal('fetch', async () => new Response(reply, { status }));
    const error = await requestJson(service, 'https://service').catch((caught: ServiceError) => caught);
    return { error: error as ServiceError, text: errorMessage(error), step: stepToFix(error)?.id };
  };
  afterEach(() => vi.unstubAllGlobals());

  const FULL = 'Cannot upload files, storage cap exceeded. See the Caps & Alerts page to increase your cap.';
  const SPENT =
    'Cannot download file, download bandwidth or transaction (Class B) cap exceeded. See the Caps page.';

  it.each([
    JSON.stringify({ code: 'storage_cap_exceeded', message: FULL, status: 403 }),
    `<Error><Code>AccessDenied</Code><Message>${FULL}</Message></Error>`,
  ])('a full storage is a full storage', async (reply) => {
    const { text, step } = await refuse('Backblaze', 403, reply);
    expect(text).toContain('Your storage is full');
    expect(step).toBeUndefined();
  });

  it.each([
    JSON.stringify({ code: 'download_cap_exceeded', message: SPENT, status: 403 }),
    JSON.stringify({ code: 'transaction_cap_exceeded', status: 403 }),
    `<Error><Code>AccessDenied</Code><Message>${SPENT}</Message></Error>`,
  ])('a used-up day says when the next one starts, and is never sent to the owner', async (reply) => {
    const { error, text, step } = await refuse('Backblaze', 403, reply);
    expect(text).toMatch(/used up\. They start again at \d/);
    expect(step).toBeUndefined();
    expect(isOurProblem(error)).toBe(false);
  });

  it.each([
    ['Groq', 401, '{"error":{"code":"invalid_api_key"}}', 'groq'],
    [
      'Gemini',
      400,
      '{"error":{"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}',
      'gemini',
    ],
    ['GitHub', 401, '{"message":"Bad credentials"}', 'github'],
    ['GitHub', 403, '{"message":"Resource not accessible by personal access token"}', 'github'],
    ['Backblaze', 401, '{"code":"bad_auth_token"}', 'backblaze'],
    ['Telegram', 401, '{"description":"Unauthorized"}', 'telegram'],
  ])('a key %s really refused leads to its step', async (service, status, reply, step) => {
    const answer = await refuse(service, status, reply);
    expect(answer.text).toContain(`${service} didn't accept this key`);
    expect(answer.step).toBe(step);
  });

  it.each([
    ['Telegram', 403, '{"description":"Forbidden: bot was blocked by the user"}', 'tap Start'],
    ['GitHub', 403, '{"message":"API rate limit exceeded"}', 'short break'],
    ['Groq', 429, '{}', 'short break'],
    ['Groq', 503, '{}', "It isn't you"],
    ['Backblaze', 403, '{"code":"access_denied"}', 'Sign in to Backblaze'],
    ['Gemini', 400, '{"error":{"status":"INVALID_ARGUMENT"}}', 'just now'],
  ])('%s answering %i for another reason never blames a key', async (service, status, reply, words) => {
    const answer = await refuse(service, status, reply);
    expect(answer.text).toContain(words);
    expect(answer.text).not.toMatch(/\bkey\b/);
    expect(answer.step).toBeUndefined();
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
