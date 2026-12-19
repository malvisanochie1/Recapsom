/** Narration choices; the names match the studio engine's. */

/** The language a recap is written and voiced in. */
export const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' },
  { value: 'es', label: 'Spanish' },
  { value: 'pt', label: 'Portuguese' },
] as const;

export type Language = (typeof LANGUAGES)[number]['value'];

export const DEFAULT_LANGUAGE: Language = 'en';

/**
 * Each voice's starting speed, measured so voices of one language share one pace. The user can still change it.
 * "Mix" gives each recap of a job a different voice of the chosen language.
 */
export const VOICES = [
  { value: 'andrew', label: 'Andrew', speed: 1.4, language: 'en' },
  { value: 'brian', label: 'Brian', speed: 1.3, language: 'en' },
  { value: 'christopher', label: 'Christopher', speed: 1.5, language: 'en' },
  { value: 'guy', label: 'Guy', speed: 1.4, language: 'en' },
  { value: 'steffan', label: 'Steffan', speed: 1.5, language: 'en' },
  { value: 'ryan', label: 'Ryan (UK)', speed: 1.5, language: 'en' },
  { value: 'ava', label: 'Ava', speed: 1.5, language: 'en' },
  { value: 'emma', label: 'Emma', speed: 1.3, language: 'en' },
  { value: 'abeo', label: 'Abeo (Nigerian)', speed: 1.4, language: 'en' },
  { value: 'ezinne', label: 'Ezinne (Nigerian)', speed: 1.6, language: 'en' },
  { value: 'madhur', label: 'Madhur', speed: 1.3, language: 'hi' },
  { value: 'swara', label: 'Swara', speed: 1.3, language: 'hi' },
  { value: 'jorge', label: 'Jorge', speed: 1.3, language: 'es' },
  { value: 'dalia', label: 'Dalia', speed: 1.3, language: 'es' },
  { value: 'antonio', label: 'Antonio', speed: 1.3, language: 'pt' },
  { value: 'francisca', label: 'Francisca', speed: 1.1, language: 'pt' },
  { value: 'mix', label: 'Mix', speed: null, language: null },
] as const;

export type Voice = (typeof VOICES)[number]['value'];

export const DEFAULT_VOICE: Voice = 'andrew';

/** The voices that can speak a language, Mix last. */
export function voicesFor(language: Language) {
  return VOICES.filter((voice) => voice.language === language || voice.value === 'mix');
}

/** The first voice of a language, used when the language changes. */
export function firstVoice(language: Language): Voice {
  return voicesFor(language)[0]?.value ?? DEFAULT_VOICE;
}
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
