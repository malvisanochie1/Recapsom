import { useQuery } from '@tanstack/react-query';

import { describeError, reportProblem } from '@/features/reports/reports.api';

import { fetchStatus } from './jobs.api';

/**
 * Every status check is a Backblaze read, and the free plan allows 2,500 a day for everything
 * (jobs included). So lists read each status once; only an open job screen keeps checking,
 * every few minutes, while the job can still be running and the app is in front.
 */
const WATCH_POLL_MS = 3 * 60_000;
const LIST_STALE_MS = 10 * 60_000;
const LONGEST_JOB_MS = 7 * 60 * 60_000;

/** Jobs whose status couldn't be read were already reported this session (one report each, not every retry). */
const reported = new Set<string>();

async function readStatus(id: string) {
  try {
    return await fetchStatus(id);
  } catch (error) {
    if (!reported.has(id)) {
      reported.add(id);
      const detail = (error as { detail?: unknown }).detail;
      reportProblem({
        where: 'Reading a recap’s progress',
        reason: describeError(error),
        detail: typeof detail === 'string' ? detail : undefined,
        job: id,
      });
    }
    throw error;
  }
}

export function useJobStatus(id: string, createdAt: number | undefined, { watch }: { watch: boolean }) {
  return useQuery({
    queryKey: ['job', id],
    queryFn: () => readStatus(id),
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
