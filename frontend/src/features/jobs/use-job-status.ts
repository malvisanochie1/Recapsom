import { useQuery, useQueryClient } from '@tanstack/react-query';

import { reportError } from '@/features/reports/reports.api';
import { loadValues } from '@/features/setup/keys.store';

import { fetchShortStatuses, fetchStatus, storedStatus } from './jobs.api';
import { type JobEntry, useJobsStore } from './jobs.store';
import { isOver, type JobStatus, type ShortStatus } from './jobs.types';

/**
 * Progress in the account is free to read, so it is followed closely. Progress of older recaps is only in the person's
 * storage, whose free plan allows 2,500 reads a day for everything: those are read rarely, and once they are over never
 * again just for the list.
 */
const LIVE_POLL_MS = 30_000;
const STORED_POLL_MS = 3 * 60_000;
const LIST_POLL_MS = 60_000;
const MOST_STORED_READS = 10;

/** Recaps whose progress couldn't be read were already reported this session (one report each, not every retry). */
const reported = new Set<string>();

function reportOnce(id: string, error: unknown): void {
  if (reported.has(id)) return;
  reported.add(id);
  reportError('Reading a recap’s progress', error, { job: id });
}

/** Sent again, but the studio hasn't said anything new yet: it is waiting, whatever its last run ended with. */
export function afterResend<T extends ShortStatus>(status: T, job: JobEntry | undefined): T {
  return job?.resentOver === status.updated ? { ...status, stage: 'queued' } : status;
}

export type ListedStatus = ShortStatus | 'unknown';

async function readList(jobs: JobEntry[]): Promise<Record<string, ListedStatus>> {
  const live = await fetchShortStatuses(jobs.map((job) => job.id));
  const found: Record<string, ListedStatus> = {};
  for (const job of jobs) {
    const status = live.get(job.id);
    if (status) found[job.id] = afterResend(status, job);
    else if (job.ended) found[job.id] = { stage: job.ended, updated: 0 };
  }
  const { b2KeyId } = await loadValues();
  const stored = b2KeyId ? jobs.filter((job) => !found[job.id]).slice(0, MOST_STORED_READS) : [];
  await Promise.all(
    stored.map(async (job) => {
      try {
        const status = await storedStatus(job.id);
        if (status) found[job.id] = afterResend(status, job);
      } catch (error) {
        reportOnce(job.id, error);
        found[job.id] = 'unknown';
      }
    }),
  );
  const { note } = useJobsStore.getState();
  for (const job of jobs) {
    const status = found[job.id];
    if (status && status !== 'unknown' && isOver(status.stage) && job.ended !== status.stage) {
      note(job.id, { ended: status.stage });
    }
  }
  return found;
}

/** How far every recap in the list is, from one small answer. */
export function useListedStatuses(jobs: JobEntry[]) {
  return useQuery({
    queryKey: ['job-list', jobs.map((job) => `${job.id}${job.resentOver ?? ''}`).join()],
    queryFn: () => readList(jobs),
    enabled: jobs.length > 0,
    staleTime: LIST_POLL_MS / 2,
    placeholderData: (before) => before,
    refetchInterval: (query) => {
      const isMoving = Object.values(query.state.data ?? {}).some(
        (one) => one !== 'unknown' && !isOver(one.stage),
      );
      return isMoving ? LIST_POLL_MS : false;
    },
  });
}

/** Everything about one recap, followed while it is open. Until it arrives, what the list already knew is shown. */
export function useJobStatus(id: string) {
  const cache = useQueryClient();
  const job = useJobsStore((s) => s.jobs.find((one) => one.id === id));
  const known = (): { status: JobStatus | null; isLive: boolean } | undefined => {
    const lists = cache.getQueriesData<Record<string, ListedStatus>>({ queryKey: ['job-list'] });
    const listed = lists.map(([, data]) => data?.[id]).find((one) => one && one !== 'unknown');
    return listed && listed !== 'unknown' ? { status: listed, isLive: true } : undefined;
  };
  const query = useQuery({
    queryKey: ['job', id],
    queryFn: () =>
      fetchStatus(id).catch((error: unknown) => {
        reportOnce(id, error);
        throw error;
      }),
    placeholderData: known,
    staleTime: LIVE_POLL_MS / 2,
    refetchInterval: ({ state }) => {
      const status = state.data?.status;
      if (status && isOver(afterResend(status, job).stage)) return false;
      return state.data?.isLive ? LIVE_POLL_MS : STORED_POLL_MS;
    },
  });
  const status = query.data?.status;
  return { ...query, data: status ? afterResend(status, job) : null };
}
