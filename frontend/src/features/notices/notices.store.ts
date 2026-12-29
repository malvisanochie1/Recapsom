import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/** Things worth saying once, each on its own small card until it is closed. */
export type Notice = 'week' | 'telegramId' | 'storageKey';

interface NoticeState {
  /** Said because something just happened (a key was swapped, say). */
  announced: Notice[];
  closed: Notice[];
  /** The rule about deleting after a week was noted in this person's storage, which starts their first week. */
  isWeekNoted: boolean;
  announce: (notice: Notice) => void;
  close: (notice: Notice) => void;
  markWeekNoted: () => void;
  reset: () => void;
}

const nothing = { announced: [], closed: [], isWeekNoted: false };

export const useNoticeStore = create<NoticeState>()(
  persist(
    (set) => ({
      ...nothing,
      announce: (notice) => set((state) => ({ announced: [...new Set([...state.announced, notice])] })),
      close: (notice) => set((state) => ({ closed: [...new Set([...state.closed, notice])] })),
      markWeekNoted: () => set({ isWeekNoted: true }),
      reset: () => set(nothing),
    }),
    { name: 'recapsom.notices', storage: createJSONStorage(() => AsyncStorage) },
  ),
);
