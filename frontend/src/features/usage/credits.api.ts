import { storage } from '@/features/storage/session';
import { readJson } from '@/features/storage/b2.api';
import { fetchUsage } from '@/features/storage/space.api';

import { countCredits, type CreditMeter, type Credits } from './credits';

/** Today's credits, from the meter every recap updates and the last storage measurement; null before the first recap. */
export async function fetchCredits(): Promise<Credits | null> {
  const [meter, usage] = await Promise.all([
    readJson<CreditMeter>(await storage(), 'usage/meter.json'),
    fetchUsage().catch(() => null),
  ]);
  return countCredits(meter, usage);
}
