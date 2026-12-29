/**
 * How long a studio needs, measured on real recaps: about 65 minutes to watch a movie the first time, then for each
 * recap about 15 minutes of writing and saving plus 3.2 for every minute of video. GitHub stops a run after 350
 * minutes, and some room is left for a slow day. The bot follows the same rule (backend/edge/telegram).
 */
const RUN_MINUTES = 330;
const WATCHING = 65;
const EACH_RECAP = 15;
const EACH_MINUTE = 3.2;

export const MOST_RECAPS = 4;

/** The most recaps of this length that one run can finish. */
export function mostRecaps(minutes: number): number {
  const fit = Math.floor((RUN_MINUTES - WATCHING) / (EACH_RECAP + EACH_MINUTE * minutes));
  return Math.max(1, Math.min(MOST_RECAPS, fit));
}
