const HOUR_MS = 60 * 60_000;

/** The hour (0–23) a moment falls on in Pacific time. */
function pacificHour(at: number): number {
  return Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(at),
  );
}

/**
 * When the free AI allowance refills after a given moment: Google resets it at midnight Pacific time
 * (9 am in Lagos in winter, 8 am during US summer time). Pacific offsets are whole hours, so stepping
 * from the next full hour finds it.
 */
export function nextAiRefill(after: number): number {
  let at = Math.ceil(after / HOUR_MS) * HOUR_MS;
  while (pacificHour(at) !== 0) at += HOUR_MS;
  return at;
}

/** True when a stop reason says the day's AI allowance ran out (the engine's own wording). */
export function isAiAllowanceStop(reason: string | undefined): boolean {
  return /free AI allowance/i.test(reason ?? '');
}
