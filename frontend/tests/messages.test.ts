import { describe, expect, it } from 'vitest';

import { isAiAllowanceStop, nextAiRefill } from '@/features/jobs/ai-refill';
import { downloadName, storageName, videosOf } from '@/features/jobs/downloads';
import type { RecapResult } from '@/features/jobs/jobs.types';
import { explainStop } from '@/features/jobs/stop-reason';
import { describeFreeUp, namesOnlyHere, type StorageUsage } from '@/features/storage/free-up';

const usage = (inTelegram: number, onlyHere: string[]): StorageUsage => ({
  used: 5e9,
  limit: 10e9,
  videos: 4e9,
  updated: 0,
  inTelegram: { recaps: inTelegram, bytes: inTelegram * 1e9, titles: [] },
  onlyHere: { recaps: onlyHere.length, bytes: onlyHere.length * 5e8, titles: onlyHere },
});

describe('what "Free up storage" says before it deletes anything', () => {
  it('says what goes and what stays', () => {
    const text = describeFreeUp(usage(2, ['Only copy']));
    expect(text).toContain('deletes 2 recaps whose videos are already in your Telegram (2.0 GB)');
    expect(text).toContain('keeps 1 recap that is only here (0.5 GB)');
  });

  it('never says a video is in Telegram when none was sent there', () => {
    expect(describeFreeUp(usage(0, ['Only copy']))).toContain(
      'None of your recaps were sent to your Telegram',
    );
  });

  it('promises to keep the only copies even before the studio has counted them', () => {
    const { inTelegram: _, onlyHere: __, ...older } = usage(1, []);
    for (const unknown of [older, null, undefined]) {
      expect(describeFreeUp(unknown)).toContain('Recaps that are only in your storage are kept');
      expect(namesOnlyHere(unknown)).toEqual([]);
    }
  });

  it('names each recap that would be lost for good', () => {
    expect(namesOnlyHere(usage(0, ['One', 'Two']))).toEqual(['One', 'Two']);
    const many = usage(0, ['One']);
    expect(namesOnlyHere({ ...many, onlyHere: { recaps: 4, bytes: 1, titles: ['One'] } })).toEqual([
      'One',
      'and 3 more',
    ]);
  });
});

describe('why a recap stopped', () => {
  it('names a problem only when the person can fix it', () => {
    expect(explainStop('Backblaze key can manage other keys')).toContain(
      'Backblaze key needs to be replaced',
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
