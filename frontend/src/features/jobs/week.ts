import type { RecapResult } from './jobs.types';

const DAY_MS = 86_400_000;

const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });

export interface Keeping {
  label: string;
  /** Its last day: worth a colour. */
  isLastDay: boolean;
}

/** How long a finished recap's videos are still there; null while no date is set yet. */
export function keeping(
  result: Pick<RecapResult, 'deletesAt' | 'deletedAt'>,
  now = Date.now(),
): Keeping | null {
  if (result.deletedAt || !result.deletesAt) return null;
  const days = Math.ceil((result.deletesAt * 1000 - now) / DAY_MS);
  if (days <= 0) return { label: 'Videos go today', isLastDay: true };
  if (days === 1) return { label: 'Videos kept 1 more day', isLastDay: true };
  return { label: `Videos kept ${days} more days`, isLastDay: false };
}

export function goneText(deletedAt: number): string {
  return `The videos were deleted on ${DATE.format(new Date(deletedAt * 1000))} to keep your storage free. The titles, description, tags and captions are still here.`;
}

/** A watch link works for a week. After that, or when its age isn't known, the video is opened straight from storage. */
export function isLinkFresh(
  result: Pick<RecapResult, 'deletesAt'>,
  finishedAt: number | undefined,
  now = Date.now(),
): boolean {
  const made = result.deletesAt ? result.deletesAt * 1000 - 7 * DAY_MS : (finishedAt ?? 0) * 1000;
  return now - made < 6.5 * DAY_MS;
}
