/** Something finished in storage: a recap, or a movie the person uploaded that no unfinished recap needs. */
export interface StoredItem {
  title: string;
  bytes: number;
  /** When it was finished, in seconds. */
  made: number;
  /** Its videos were also sent to the person's Telegram as files. */
  inTelegram: boolean;
  isMovie: boolean;
}

export interface StorageUsage {
  used: number;
  limit: number;
  videos: number;
  updated: number;
  /** Everything that may be deleted, oldest first. Missing until the studio has listed it once. */
  items?: StoredItem[];
  /** How many of the oldest items make enough room for a new movie and a few recaps. */
  oldest?: number;
}

export type Amount = 'oldest' | 'all';

/** What one choice would delete. `until` is what gets approved: nothing finished later is ever touched. */
export interface FreeUpPlan {
  items: StoredItem[];
  bytes: number;
  until: number;
  /** How many of them exist nowhere else. */
  onlyHere: number;
}

/** Something asked of the studio: 0 lists what is stored, a moment deletes everything finished by then. */
export interface Request {
  at: number;
  until: number;
}

const NEARLY_FULL = 0.75;

export function gigabytes(bytes: number): string {
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

export function usedShare(usage: StorageUsage | null | undefined): number {
  return usage?.limit ? Math.min(1, usage.used / usage.limit) : 0;
}

export function isNearlyFull(usage: StorageUsage | null | undefined): boolean {
  return usedShare(usage) >= NEARLY_FULL;
}

/** Null when there is nothing to delete that way. */
export function planFreeUp(usage: StorageUsage | null | undefined, amount: Amount): FreeUpPlan | null {
  const stored = usage?.items ?? [];
  const items = amount === 'all' ? stored : stored.slice(0, usage?.oldest ?? 0);
  const newest = items.at(-1);
  if (!newest) return null;
  return {
    items,
    bytes: items.reduce((sum, item) => sum + item.bytes, 0),
    until: newest.made,
    onlyHere: items.filter((item) => !item.inTelegram).length,
  };
}

/** Whether storage shows the studio did what was asked. It measures before it deletes, so a new measure alone isn't
 *  proof of a clean-up: what was approved must be gone. */
export function isAnswered(request: Request, usage: StorageUsage | null | undefined): boolean {
  if (!usage?.items || usage.updated * 1000 < request.at) return false;
  return request.until === 0 || !usage.items.some((item) => item.made <= request.until);
}

export function describeItem(item: StoredItem): string {
  const date = new Date(item.made * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const name = item.isMovie ? `${item.title}, the movie you uploaded` : item.title;
  return `${name} · ${date} · ${gigabytes(item.bytes)}${item.inTelegram ? ' · also in your Telegram' : ''}`;
}

/** Said before the person confirms, so nobody loses their only copy without knowing. */
export function warnBeforeDelete({ items, onlyHere }: FreeUpPlan): string {
  if (!onlyHere)
    return 'The videos already sent to your Telegram stay there. Watch links and zoom edits stop.';
  const isAll = onlyHere === items.length;
  if (onlyHere === 1) {
    return `${isAll ? 'This is' : '1 of these is'} only in your storage. Once deleted, it can’t be brought back, so download it first if you want it.`;
  }
  return `${isAll ? 'These are' : `${onlyHere} of these are`} only in your storage. Once deleted, they can’t be brought back, so download any you want first.`;
}
