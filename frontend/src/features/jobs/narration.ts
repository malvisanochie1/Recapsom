/** Narration choices; the names match the studio engine's. */
export const VOICES = [
  { value: 'andrew', label: 'Andrew' },
  { value: 'brian', label: 'Brian' },
  { value: 'christopher', label: 'Christopher' },
  { value: 'guy', label: 'Guy' },
  { value: 'steffan', label: 'Steffan' },
  { value: 'ryan', label: 'Ryan (UK)' },
  { value: 'ava', label: 'Ava' },
  { value: 'emma', label: 'Emma' },
  { value: 'mix', label: 'Mix' },
] as const;

export type Voice = (typeof VOICES)[number]['value'];

export const DEFAULT_VOICE: Voice = 'andrew';
/** Narration speed, 1.0x to 2.0x in tenths. Real movie clips keep their natural speed. */
export const DEFAULT_SPEED = 1.5;
export const MIN_SPEED = 1;
export const MAX_SPEED = 2;
export const SPEED_STEP = 0.1;
export const DEFAULT_MINUTES = 10;
export const MIN_MINUTES = 3;
export const MAX_MINUTES = 30;
