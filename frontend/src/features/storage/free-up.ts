/** Finished recaps in storage that share where else their videos are. */
export interface StoredRecaps {
  recaps: number;
  bytes: number;
  titles: string[];
}

export interface StorageUsage {
  used: number;
  limit: number;
  videos: number;
  updated: number;
  /** Recaps whose videos were sent to the person's Telegram as files. Missing in a measure from an older engine. */
  inTelegram?: StoredRecaps;
  /** Recaps whose videos exist only in storage. */
  onlyHere?: StoredRecaps;
}

export function gigabytes(bytes: number): string {
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

function count(recaps: number): string {
  return recaps === 1 ? '1 recap' : `${recaps} recaps`;
}

/** What "Free up storage" will do, said before it is done: what goes, and what stays because it is the only copy. */
export function describeFreeUp(usage: StorageUsage | null | undefined): string {
  const { inTelegram, onlyHere } = usage ?? {};
  if (!inTelegram || !onlyHere) {
    return 'This deletes recaps whose videos were already sent to your Telegram. Recaps that are only in your storage are kept.';
  }
  const goes = inTelegram.recaps
    ? `This deletes ${count(inTelegram.recaps)} whose videos are already in your Telegram (${gigabytes(inTelegram.bytes)}).`
    : 'None of your recaps were sent to your Telegram as videos, so this only clears leftovers.';
  const stays = onlyHere.recaps
    ? ` It keeps ${count(onlyHere.recaps)} that ${onlyHere.recaps === 1 ? 'is' : 'are'} only here (${gigabytes(onlyHere.bytes)}).`
    : '';
  return `${goes}${stays} Watch links and zoom edits stop for what is deleted. Movie studies and settings are kept.`;
}

/** The recaps that would be lost for good, named one by one before the person can choose to delete them too. */
export function namesOnlyHere(usage: StorageUsage | null | undefined): string[] {
  const stored = usage?.onlyHere;
  if (!stored?.recaps) return [];
  const more = stored.recaps - stored.titles.length;
  return more > 0 ? [...stored.titles, `and ${more} more`] : stored.titles;
}
