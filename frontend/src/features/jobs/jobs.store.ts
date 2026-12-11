import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface JobEntry {
  id: string;
  title: string;
  createdAt: number;
  recaps: number;
}

interface JobsState {
  jobs: JobEntry[];
  add: (job: JobEntry) => void;
  remove: (id: string) => void;
  clear: () => void;
}

export const useJobsStore = create<JobsState>()(
  persist(
    (set) => ({
      jobs: [],
      add: (job) =>
        set((state) => ({ jobs: [job, ...state.jobs.filter((j) => j.id !== job.id)].slice(0, 100) })),
      remove: (id) => set((state) => ({ jobs: state.jobs.filter((j) => j.id !== id) })),
      clear: () => set({ jobs: [] }),
    }),
    { name: 'recapsom.jobs', storage: createJSONStorage(() => AsyncStorage) },
  ),
);
