import { storage } from '@/features/jobs/jobs.api';
import { readJson } from '@/features/storage/b2.api';
import { fetchUsage } from '@/features/storage/space.api';

import { countCredits, type CreditMeter, type Credits } from './credits';

/** Today's credits, from the meter every recap updates and the last storage measurement. */
export async function fetchCredits(): Promise<Credits> {
  const [meter, usage] = await Promise.all([
    readJson<CreditMeter>(await storage(), 'usage/meter.json').catch(() => null),
    fetchUsage().catch(() => null),
  ]);
  return countCredits(meter, usage?.used ?? 0);
}
