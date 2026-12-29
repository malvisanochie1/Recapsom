import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { errorMessage } from '@/lib/http';

import { isNearlyFull, planFreeUp, type Amount } from './free-up';
import { fetchUsage, freeUpStorage, lookAtStorage } from './space.api';

type Step = 'closed' | 'looking' | 'choosing' | Amount;

const FRESH_MS = 10 * 60_000;
const USAGE = ['storage-usage'];
const CONTENTS = ['storage-contents'];

/** The way to a clean-up: see what is stored, choose how much goes, confirm it by name. */
export function useFreeUp() {
  const cache = useQueryClient();
  const [step, setStep] = useState<Step>('closed');
  const [isDeleting, setDeleting] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);

  const { data: saved } = useQuery({ queryKey: USAGE, queryFn: fetchUsage, staleTime: FRESH_MS });
  // Nearly full: the list is fetched ahead, so it is there the moment the person asks for it.
  const contents = useQuery({
    queryKey: CONTENTS,
    queryFn: lookAtStorage,
    staleTime: FRESH_MS,
    enabled: isNearlyFull(saved),
  });
  const usage = contents.data ?? saved;

  const look = async () => {
    const { data, error } = await contents.refetch({ cancelRefetch: false });
    if (error || !data) {
      setStep('closed');
      setMessage({ text: errorMessage(error), isError: true });
    } else {
      setStep('choosing');
    }
  };

  const plan = step === 'oldest' || step === 'all' ? planFreeUp(usage, step) : null;

  const confirm = async () => {
    if (!plan) return;
    setDeleting(true);
    setMessage({ text: 'Deleting now. This takes a minute or two.', isError: false });
    setStep('closed');
    try {
      await freeUpStorage(plan);
      const { data } = await contents.refetch();
      void cache.invalidateQueries({ queryKey: ['credits'] });
      const isGone = !data?.items?.some((item) => item.made <= plan.until);
      setMessage(
        isGone
          ? { text: 'Done. There is more room now.', isError: false }
          : { text: 'Not everything was deleted. Tap Free up storage to try again.', isError: true },
      );
    } catch (caught) {
      setMessage({ text: errorMessage(caught), isError: true });
    } finally {
      setDeleting(false);
    }
  };

  return {
    usage,
    step,
    plan,
    message,
    isBusy: isDeleting || step === 'looking',
    open: () => {
      setMessage(null);
      if (contents.data) {
        setStep('choosing');
      } else {
        setStep('looking');
        void look();
      }
    },
    choose: (amount: Amount) => setStep(amount),
    close: () => setStep('closed'),
    confirm: () => void confirm(),
  };
}
