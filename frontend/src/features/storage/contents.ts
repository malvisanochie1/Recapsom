import type { StorageUsage, StoredItem } from './free-up';

/** One file in storage, as Backblaze lists it. */
export interface StoredFile {
  name: string;
  size: number;
  /** When it was saved, in seconds. */
  at: number;
}

type ReadNote = (name: string) => Promise<Record<string, unknown> | null>;

const DAY = 24 * 3600;
// Enough free space for a new movie and a few recaps.
const ROOM_BYTES = 3e9;
const RUNNING_STAGES = ['queued', 'starting', 'studying', 'making'];
// A run that was cut short can't always say so; until this old, its recap may still be resumed.
const RESUMABLE_SECONDS = 7 * DAY;
// A recap just sent to the studio has no progress yet, and a movie just uploaded has no recap yet.
const JUST_STARTED_SECONDS = DAY;

const folderOf = (name: string) => name.split('/').slice(0, 3).join('/');

/**
 * Everything finished in storage, oldest first, and how many of the oldest make enough room. The studio follows the
 * same rules and checks them again before it deletes anything (the engine's storage/space.py).
 */
export async function takeStock(
  files: StoredFile[],
  read: ReadNote,
  limit: number,
  now = Date.now() / 1000,
): Promise<StorageUsage> {
  const byName = new Map(files.map((file) => [file.name, file]));
  const folders = new Map<string, StoredFile[]>();
  for (const file of files) {
    if (file.name.startsWith('out/')) {
      const folder = folderOf(file.name);
      folders.set(folder, [...(folders.get(folder) ?? []), file]);
    }
  }
  const uploads = files.filter((file) => file.name.startsWith('uploads/'));
  // A recap is always set up after its movie was uploaded, so older ones needn't be read.
  const firstUpload = Math.min(...uploads.map((file) => file.at));
  const setUp = files.filter((file) => /^jobs\/[^/]+\/job\.json$/.test(file.name) && file.at >= firstUpload);

  const [recaps, jobs] = await Promise.all([
    Promise.all(
      [...folders].flatMap(([folder, inside]) => {
        const link = byName.get(`${folder}/link.json`);
        return link ? [readRecap(link, inside, read)] : [];
      }),
    ),
    Promise.all(setUp.map((file) => readJob(file, byName, read, now))),
  ]);
  const movies = uploads.flatMap((file) => {
    const using = jobs.filter((job) => job.movie === file.name);
    if (using.some((job) => job.isUnfinished)) return [];
    if (!using.length && now - file.at < JUST_STARTED_SECONDS) return [];
    return [
      {
        title: using.at(-1)?.title || 'Untitled',
        bytes: file.size,
        made: Math.max(file.at, ...using.map((job) => job.lastActive)),
        inTelegram: false,
        isMovie: true,
      },
    ];
  });

  const items = [...recaps, ...movies].sort((a, b) => a.made - b.made);
  const used = files.reduce((sum, file) => sum + file.size, 0);
  return withLimit({ used, limit, updated: Math.floor(now), items }, limit);
}

/** The same storage when it turns out to hold less than thought: more of the oldest must go for enough room. */
export function withLimit(usage: StorageUsage, limit: number): StorageUsage {
  const items = usage.items ?? [];
  const enough = Math.min(ROOM_BYTES, limit / 2);
  let room = limit - usage.used;
  let oldest = 0;
  while (oldest < items.length && room < enough) {
    room += items[oldest]!.bytes;
    oldest += 1;
  }
  return { ...usage, limit, oldest };
}

async function readRecap(link: StoredFile, inside: StoredFile[], read: ReadNote): Promise<StoredItem> {
  const note = (await read(link.name)) ?? {};
  return {
    title: String(note.title || 'Untitled recap'),
    bytes: inside.reduce((sum, file) => sum + file.size, 0),
    // The note is written again later, so the file's own date is only for the oldest recaps.
    made: Number(note.created) || link.at,
    // Recaps made before this was recorded count as "only here": nothing proves they were received.
    inTelegram: note.inTelegram === true,
    isMovie: false,
  };
}

async function readJob(file: StoredFile, byName: Map<string, StoredFile>, read: ReadNote, now: number) {
  const statusFile = byName.get(file.name.replace('job.json', 'status.json'));
  const [job, status] = await Promise.all([read(file.name), statusFile ? read(statusFile.name) : null]);
  const lastActive = Number(status?.updated) || (statusFile ?? file).at;
  const stage = String(status?.stage ?? '');
  const idle = now - lastActive;
  return {
    movie: String((job?.source as { name?: unknown } | undefined)?.name ?? ''),
    title: String(job?.title ?? ''),
    lastActive,
    isUnfinished: stage
      ? stage === 'failed' || (RUNNING_STAGES.includes(stage) && idle < RESUMABLE_SECONDS)
      : idle < JUST_STARTED_SECONDS,
  };
}
