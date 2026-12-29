/**
 * Turns the studio's credit meter into one plain answer: how many more recaps fit today.
 *
 * A recap needs every free allowance at once (writing, the movie-watching allowance and storage), so the
 * answer is whichever runs out first. Counts reset when Gemini's day does: midnight Pacific time.
 * The bot in Telegram uses the same rules (backend/edge/telegram), so both always agree.
 */

export interface CreditMeter {
  day?: string;
  used?: Record<string, number>;
  limits?: Record<string, number>;
  perRecap?: Record<string, number>;
  recapBytes?: number;
  recapsToday?: number;
}

export interface Credits {
  /** Recaps (10 minutes each) that still fit today. */
  left: number;
  made: number;
  /** Share of today's room already used, 0 to 1. */
  usedShare: number;
  /** What runs out first. */
  limitedBy: 'allowance' | 'storage';
  /** When the daily allowance starts again. */
  resetsAt: Date;
}

/** Gemini's free requests a day, until its own replies say otherwise. */
const FREE_LIMITS: Record<string, number> = { flash: 20, 'flash-lite': 500 };
const FREE_STORAGE = 10e9;
// The last few percent are left free, so a recap never stops at its very end.
const USABLE_SHARE = 0.95;

function pacificDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);
}

/** The next midnight in Pacific time, when Gemini's daily allowance starts again. */
function nextPacificMidnight(now: Date): Date {
  const summer = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', timeZoneName: 'short' })
    .format(now)
    .includes('PDT');
  const [year, month, day] = pacificDay(now).split('-').map(Number);
  return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + 1, summer ? 7 : 8));
}

/** Null until one recap has been made: what a recap uses is measured then, and any number before it is a guess. */
export function countCredits(
  meter: CreditMeter | null,
  space: { used: number; limit: number } | null,
  now = new Date(),
): Credits | null {
  const perRecap = meter?.perRecap ?? {};
  if (!meter?.recapBytes || !Object.keys(perRecap).length) return null;
  const isToday = meter.day === pacificDay(now);
  const used = isToday ? (meter.used ?? {}) : {};
  const made = isToday ? (meter.recapsToday ?? 0) : 0;
  const limits = { ...FREE_LIMITS, ...(meter.limits ?? {}) };

  const allowance = Math.min(
    ...Object.entries(perRecap)
      .filter(([, need]) => need > 0)
      .map(([family, need]) => Math.floor(((limits[family] ?? Infinity) - (used[family] ?? 0)) / need)),
  );
  const room = (space?.limit ?? FREE_STORAGE) * USABLE_SHARE - (space?.used ?? 0);
  const storage = Math.floor(room / meter.recapBytes);
  const left = Math.max(0, Math.min(allowance, storage));
  const total = made + left;
  return {
    left,
    made,
    usedShare: total ? made / total : 1,
    limitedBy: storage < allowance ? 'storage' : 'allowance',
    resetsAt: nextPacificMidnight(now),
  };
}
