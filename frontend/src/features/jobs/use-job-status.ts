import { useQuery } from '@tanstack/react-query';

import { fetchStatus } from './jobs.api';

/**
 * Every status check is a Backblaze read, and the free plan allows 2,500 a day for everything
 * (jobs included). So lists read each status once; only an open job screen keeps checking,
 * every few minutes, while the job can still be running and the app is in front.
 */
const WATCH_POLL_MS = 3 * 60_000;
const LIST_STALE_MS = 10 * 60_000;
const LONGEST_JOB_MS = 7 * 60 * 60_000;

export function useJobStatus(id: string, createdAt: number | undefined, { watch }: { watch: boolean }) {
  return useQuery({
    queryKey: ['job', id],
    queryFn: () => fetchStatus(id),
    staleTime: watch ? 60_000 : LIST_STALE_MS,
    refetchIntervalInBackground: false,
    refetchInterval: (query) => {
      if (!watch) return false;
      const stage = query.state.data?.stage;
      const isOver = stage === 'done' || stage === 'failed';
      const isTooOld = createdAt !== undefined && Date.now() - createdAt > LONGEST_JOB_MS;
      return isOver || isTooOld ? false : WATCH_POLL_MS;
    },
  });
}
