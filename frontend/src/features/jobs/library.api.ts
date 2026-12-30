import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import { listFiles, readJson, type B2Session } from '@/features/storage/b2.api';

/** A movie already in this account's storage, ready to be used for another recap without uploading it again. */
export interface StoredMovie {
  /** Its name in storage, which is also what makes it the same movie to the studio. */
  name: string;
  title: string;
  size: number;
  uploadedAt: number;
  /** Already watched once: a new recap of it goes straight to writing. */
  isStudied: boolean;
}

// Reading each recap's details costs a request, so only the latest ones are looked at for names.
const MOST_JOBS = 60;

/** The studio's name for a movie: the first 20 characters of the SHA-256 of its source, written as Python does. */
export function movieId(name: string): string {
  const source = `{"name": ${JSON.stringify(name)}, "type": "b2"}`;
  return bytesToHex(sha256(utf8ToBytes(source))).slice(0, 20);
}

/** Every movie still in storage, newest first, named after the latest recap made from it. */
export async function storedMovies(session: B2Session): Promise<StoredMovie[]> {
  const files = await listFiles(session);
  const studied = new Set(
    files.filter((file) => file.name.startsWith('studies/')).map((file) => file.name.split('/')[1]),
  );
  const jobs = files
    .filter((file) => /^jobs\/[^/]+\/job\.json$/.test(file.name))
    .sort((a, b) => b.at - a.at)
    .slice(0, MOST_JOBS);
  const details = await Promise.all(
    jobs.map((job) =>
      readJson<{ title?: string; source?: { type?: string; name?: string } }>(session, job.name).catch(
        () => null,
      ),
    ),
  );
  const titles = new Map<string, string>();
  for (const job of details) {
    const name = job?.source?.type === 'b2' ? job.source.name : undefined;
    if (name && job?.title && !titles.has(name)) titles.set(name, job.title);
  }
  return files
    .filter((file) => file.name.startsWith('uploads/'))
    .sort((a, b) => b.at - a.at)
    .map((file) => ({
      name: file.name,
      title: titles.get(file.name) ?? 'A movie you uploaded',
      size: file.size,
      uploadedAt: file.at,
      isStudied: studied.has(movieId(file.name)),
    }));
}
