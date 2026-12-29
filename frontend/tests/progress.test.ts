import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountService } from './stand-ins/account-service';
import { usePhone } from './stand-ins/phone';

const readJson = vi.fn();
let service: AccountService;

async function fetchStatus(id: string) {
  vi.doMock('@/features/account/supabase', () => ({ supabase: () => service.client() }));
  vi.doMock('@/features/storage/b2.api', () => ({ readJson, signIn: async () => ({}), writeJson: vi.fn() }));
  const { fetchStatus: read } = await import('@/features/jobs/jobs.api');
  return read(id);
}

beforeEach(() => {
  usePhone();
  service = new AccountService();
  readJson.mockReset();
});

describe('a recap’s progress', () => {
  it('comes from the account when it is there, without spending a storage read', async () => {
    service.statuses.set('job', { status: { stage: 'making', updated: 1 } });
    expect(await fetchStatus('job')).toMatchObject({ stage: 'making' });
    expect(readJson).not.toHaveBeenCalled();
  });

  it('comes from the person’s own storage when the account has none', async () => {
    readJson.mockResolvedValue({ stage: 'done', updated: 1 });
    expect(await fetchStatus('job')).toMatchObject({ stage: 'done' });
    expect(readJson.mock.calls[0][1]).toBe('jobs/job/status.json');
  });

  it('still shows when the account can’t be reached', async () => {
    service.isReachable = false;
    readJson.mockResolvedValue({ stage: 'studying', updated: 1 });
    expect(await fetchStatus('job')).toMatchObject({ stage: 'studying' });
  });
});
