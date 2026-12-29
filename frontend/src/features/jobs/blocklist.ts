import { readJson, writeJson } from '@/features/storage/b2.api';

import { storage } from '@/features/storage/session';

const KEY = 'learning/blocklist.json';

interface Entry {
  title: string;
  reason: string;
  at: number;
}

function normalise(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Movies that got a recap claimed. New jobs warn before using them again. */
export async function loadBlocklist(): Promise<Entry[]> {
  return (await readJson<Entry[]>(await storage(), KEY)) ?? [];
}

export async function blockMovie(title: string, reason: string): Promise<void> {
  const list = await loadBlocklist();
  if (list.some((entry) => normalise(entry.title) === normalise(title))) return;
  await writeJson(await storage(), KEY, [...list, { title, reason, at: Date.now() }]);
}

export function findBlocked(list: Entry[], title: string): Entry | undefined {
  const wanted = normalise(title);
  return wanted ? list.find((entry) => normalise(entry.title) === wanted) : undefined;
}
