import { useQuery } from '@tanstack/react-query';

import { fetchStatus } from './jobs.api';

// Each check is a Backblaze read; the free plan allows 2,500 a day, so poll gently.
const ACTIVE_POLL_MS = 60_000;

export function useJobStatus(id: string) {
  return useQuery({
    queryKey: ['job', id],
    queryFn: () => fetchStatus(id),
    refetchInterval: (query) => {
      const stage = query.state.data?.stage;
      return stage === 'done' || stage === 'failed' ? false : ACTIVE_POLL_MS;
    },
    staleTime: 30_000,
  });
}
