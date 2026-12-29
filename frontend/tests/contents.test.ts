import { describe, expect, it } from 'vitest';

import { takeStock, withLimit, type StoredFile } from '@/features/storage/contents';

const NOW = 1_798_000_000;
const DAY = 86_400;
const GB = 1e9;

type Part = { files: StoredFile[]; notes: Record<string, Record<string, unknown>> };

function recap(job: string, title: string, size: number, daysAgo: number, inTelegram?: boolean): Part {
  const folder = `out/${job}/recap-1`;
  const at = NOW - daysAgo * DAY;
  return {
    files: [
      { name: `${folder}/main.mp4`, size, at: at - 60 },
      { name: `${folder}/link.json`, size: 0, at },
    ],
    notes: { [`${folder}/link.json`]: { title, inTelegram } },
  };
}

function movie(job: string, title: string, daysAgo: number, stage?: string): Part {
  const at = NOW - daysAgo * DAY;
  const files = [
    { name: `uploads/${job}.mp4`, size: GB, at },
    { name: `jobs/${job}/job.json`, size: 0, at: at + 60 },
  ];
  const notes: Part['notes'] = {
    [`jobs/${job}/job.json`]: { title, source: { type: 'b2', name: `uploads/${job}.mp4` } },
  };
  if (stage) {
    files.push({ name: `jobs/${job}/status.json`, size: 0, at: at + 120 });
    notes[`jobs/${job}/status.json`] = { stage };
  }
  return { files, notes };
}

function look(parts: Part[], limit = 10 * GB) {
  const notes = Object.assign({}, ...parts.map((part) => part.notes)) as Part['notes'];
  const files = parts.flatMap((part) => part.files);
  return takeStock(files, async (name) => notes[name] ?? null, limit, NOW);
}

const titles = (usage: { items?: { title: string }[] }) => usage.items?.map((item) => item.title);

describe('what the app finds in storage', () => {
  const library = [
    recap('c', 'Third', 2 * GB, 3),
    recap('a', 'First', 2 * GB, 9),
    recap('d', 'Fourth', 2 * GB, 1, true),
    recap('b', 'Second', 2 * GB, 6),
  ];

  it('is listed oldest first, with only as many to delete as make enough room', async () => {
    const usage = await look(library);
    expect(titles(usage)).toEqual(['First', 'Second', 'Third', 'Fourth']);
    expect(usage).toMatchObject({ used: 8 * GB, oldest: 1 });
    expect(usage.items?.map((item) => item.inTelegram)).toEqual([false, false, false, true]);
    expect(usage.items?.[0]?.made).toBe(NOW - 9 * DAY);
  });

  it('asks for more to go when Backblaze turns out to be full already', async () => {
    expect(withLimit(await look(library), 8 * GB)).toMatchObject({ limit: 8 * GB, oldest: 2 });
  });

  it('never offers a movie that a recap still needs', async () => {
    const parts = [
      movie('live', 'Being watched', 0.1, 'studying'),
      movie('stopped', 'Can be resumed', 20, 'failed'),
      movie('queued', 'Just started', 0.05),
    ];
    expect(titles(await look(parts))).toEqual([]);
  });

  it('never offers a movie uploaded a moment ago, and offers one whose recaps are done', async () => {
    const waiting = { files: [{ name: 'uploads/new.mp4', size: GB, at: NOW - 60 }], notes: {} };
    const usage = await look([waiting, movie('done', 'Kyle', 5, 'done')]);
    expect(usage.items).toMatchObject([{ title: 'Kyle', isMovie: true, made: NOW - 5 * DAY + 120 }]);
  });

  it('leaves out a recap that is not finished', async () => {
    const draft = { files: [{ name: 'out/x/recap-1/draft.json', size: 5, at: NOW }], notes: {} };
    expect(titles(await look([draft]))).toEqual([]);
  });

  it('works on an empty storage', async () => {
    expect(await look([])).toMatchObject({ used: 0, items: [], oldest: 0 });
  });
});
