/** Narration choices; the names match the studio engine's. */
/**
 * Each voice's starting speed, measured so all of them match Andrew at 1.4x. The user can still change it.
 */
export const VOICES = [
  { value: 'andrew', label: 'Andrew', speed: 1.4 },
  { value: 'brian', label: 'Brian', speed: 1.3 },
  { value: 'christopher', label: 'Christopher', speed: 1.5 },
  { value: 'guy', label: 'Guy', speed: 1.4 },
  { value: 'steffan', label: 'Steffan', speed: 1.5 },
  { value: 'ryan', label: 'Ryan (UK)', speed: 1.5 },
  { value: 'ava', label: 'Ava', speed: 1.5 },
  { value: 'emma', label: 'Emma', speed: 1.3 },
  { value: 'abeo', label: 'Abeo (Nigerian)', speed: 1.4 },
  { value: 'ezinne', label: 'Ezinne (Nigerian)', speed: 1.6 },
  { value: 'mix', label: 'Mix', speed: null },
] as const;

export type Voice = (typeof VOICES)[number]['value'];

export const DEFAULT_VOICE: Voice = 'andrew';
/** Narration speed, 1.0x to 2.0x in tenths. Real movie clips keep their natural speed. */
export const MIN_SPEED = 1;
export const MAX_SPEED = 2;
export const SPEED_STEP = 0.1;
export const DEFAULT_MINUTES = 10;
export const MIN_MINUTES = 3;
export const MAX_MINUTES = 30;

export function startingSpeed(voice: Voice): number | null {
  return VOICES.find((v) => v.value === voice)?.speed ?? null;
}
