import { ServiceError } from '@/lib/http';

import { loadValues, useSetupStore } from './keys.store';
import { isFilled, stepOf, type Step, type StepId } from './steps';

/** What each thing a person can do really needs. Looking around needs nothing. */
export const NEEDS = {
  recap: ['github', 'groq', 'gemini', 'backblaze'],
  assistant: ['groq'],
  bot: ['github', 'groq', 'gemini', 'backblaze', 'telegram'],
  telegramFiles: ['github', 'telegram', 'telegramId'],
} as const satisfies Record<string, StepId[]>;

export type Action = keyof typeof NEEDS;

export function isAction(value: unknown): value is Action {
  return typeof value === 'string' && value in NEEDS;
}

/** The steps this still waits for: a key that was never added, or one that didn't pass its check. */
export async function missingFor(action: Action): Promise<Step[]> {
  const values = await loadValues();
  const { verified } = useSetupStore.getState();
  return NEEDS[action].map(stepOf).filter((step) => !verified[step.id] || !isFilled(step, values));
}

const STEP_OF_SERVICE: Record<string, StepId> = {
  GitHub: 'github',
  Groq: 'groq',
  Gemini: 'gemini',
  Backblaze: 'backblaze',
  Telegram: 'telegram',
};

/** The step that fixes this problem, only when a service really refused that key. */
export function stepToFix(error: unknown): Step | null {
  if (!(error instanceof ServiceError) || error.kind !== 'key') return null;
  const id = STEP_OF_SERVICE[error.service];
  return id ? stepOf(id) : null;
}

/** The same for a stopped recap: the studio names the key that was refused (the engine's errors.py). */
export function stepNamed(fix: string | undefined): Step | null {
  const id: StepId | undefined = fix === 'storageKey' ? 'backblaze' : (fix as StepId | undefined);
  return id && ['github', 'groq', 'gemini', 'backblaze', 'telegram', 'telegramId'].includes(id)
    ? stepOf(id)
    : null;
}
