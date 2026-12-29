import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { Stage } from './jobs.types';

export interface JobEntry {
  id: string;
  title: string;
  createdAt: number;
  recaps: number;
  /** How it ended, remembered so a finished recap is never asked about again just to list it. */
  ended?: Stage;
  /** It was sent again: the ending it had then no longer counts (its `updated` moment). */
  resentOver?: number;
  /** When it was sent again, in milliseconds. */
  resentAt?: number;
}

interface JobsState {
  jobs: JobEntry[];
  add: (job: JobEntry) => void;
  /** Remembers something about a recap that is already in the list. */
  note: (id: string, about: Pick<Partial<JobEntry>, 'ended' | 'resentOver' | 'resentAt'>) => void;
  remove: (id: string) => void;
  clear: () => void;
}

export const useJobsStore = create<JobsState>()(
  persist(
    (set) => ({
      jobs: [],
      add: (job) =>
        set((state) => {
          const known = state.jobs.find((j) => j.id === job.id);
          return { jobs: [{ ...known, ...job }, ...state.jobs.filter((j) => j.id !== job.id)].slice(0, 100) };
        }),
      note: (id, about) =>
        set((state) => ({ jobs: state.jobs.map((job) => (job.id === id ? { ...job, ...about } : job)) })),
      remove: (id) => set((state) => ({ jobs: state.jobs.filter((j) => j.id !== id) })),
      clear: () => set({ jobs: [] }),
    }),
    { name: 'recapsom.jobs', storage: createJSONStorage(() => AsyncStorage) },
  ),
);
