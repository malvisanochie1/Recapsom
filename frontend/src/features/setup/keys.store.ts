import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { deleteSecret, readSecret, writeSecret } from '@/lib/secure-store';

import { STEPS, type Step } from './steps';

const SECRET_PREFIX = 'recapsom.key.';

interface SetupState {
  verified: Record<Step['id'], boolean>;
  savedToGitHub: boolean;
  markVerified: (id: Step['id'], isVerified: boolean) => void;
  markSaved: (isSaved: boolean) => void;
  reset: () => void;
}

const nothingVerified = Object.fromEntries(STEPS.map((s) => [s.id, false])) as Record<Step['id'], boolean>;

/** Which steps passed their live check. The key values themselves never touch this store. */
export const useSetupStore = create<SetupState>()(
  persist(
    (set) => ({
      verified: nothingVerified,
      savedToGitHub: false,
      markVerified: (id, isVerified) =>
        set((state) => ({ verified: { ...state.verified, [id]: isVerified }, savedToGitHub: false })),
      markSaved: (isSaved) => set({ savedToGitHub: isSaved }),
      reset: () => set({ verified: nothingVerified, savedToGitHub: false }),
    }),
    {
      name: 'recapsom.setup',
      storage: createJSONStorage(() => AsyncStorage),
      // A step added since the last visit starts as not done.
      merge: (kept, fresh) => {
        const saved = (kept ?? {}) as Partial<SetupState>;
        return { ...fresh, ...saved, verified: { ...nothingVerified, ...saved.verified } };
      },
    },
  ),
);

// Besides the keys: the names suggested to this person, kept so they stay the same between visits, and which
// Backblaze key was last proven to open only Recapsom's own storage.
const FIELD_KEYS = [
  ...STEPS.flatMap((step) => step.fields.map((field) => field.key)),
  'botUsername',
  'telegramShortName',
  'limitedB2Key',
];

export async function loadValues(): Promise<Record<string, string>> {
  const entries = await Promise.all(
    FIELD_KEYS.map(async (key) => [key, ((await readSecret(SECRET_PREFIX + key)) ?? '').trim()]),
  );
  return Object.fromEntries(entries);
}

export async function saveValue(key: string, value: string): Promise<void> {
  await writeSecret(SECRET_PREFIX + key, value.trim());
}

export async function clearValues(): Promise<void> {
  await Promise.all(FIELD_KEYS.map((key) => deleteSecret(SECRET_PREFIX + key)));
}
