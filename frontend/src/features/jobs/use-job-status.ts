import { useQuery } from '@tanstack/react-query';

import { fetchStatus } from './jobs.api';

const ACTIVE_POLL_MS = 15_000;

export function useJobStatus(id: string) {
  return useQuery({
    queryKey: ['job', id],
    queryFn: () => fetchStatus(id),
    refetchInterval: (query) => {
      const stage = query.state.data?.stage;
      return stage === 'done' || stage === 'failed' ? false : ACTIVE_POLL_MS;
    },
    staleTime: 5_000,
  });
}
