import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

interface LockState {
  isFingerprintOn: boolean;
  hasSeenWelcome: boolean;
  setFingerprint: (isOn: boolean) => void;
  markWelcomeSeen: () => void;
}

export const useLockStore = create<LockState>()(
  persist(
    (set) => ({
      isFingerprintOn: false,
      hasSeenWelcome: false,
      setFingerprint: (isOn) => set({ isFingerprintOn: isOn }),
      markWelcomeSeen: () => set({ hasSeenWelcome: true }),
    }),
    { name: 'recapsom.lock', storage: createJSONStorage(() => AsyncStorage) },
  ),
);
