import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { errorMessage } from '@/lib/http';

import { isAnswered, planFreeUp, type Amount, type Request } from './free-up';
import { fetchUsage, freeUpStorage, listStorage, USAGE_QUERY } from './space.api';

type Step = 'closed' | 'listing' | 'choosing' | Amount;

const POLL_MS = 10_000;
// GitHub needs up to a minute to start a job, and the job itself a few more.
const PATIENCE_MS = 6 * 60_000;
// The studio's clock may differ from this phone's by a little.
const CLOCK_SLACK_MS = 30_000;

/** The way to a clean-up: see what is stored, choose how much goes, confirm it by name. */
export function useFreeUp() {
  const [step, setStep] = useState<Step>('closed');
  const [isSending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);
  /** What the studio is working on, until its answer shows in storage. */
  const [request, setRequest] = useState<Request | null>(null);

  const { data: usage, dataUpdatedAt } = useQuery({
    queryKey: USAGE_QUERY,
    queryFn: fetchUsage,
    staleTime: request ? 0 : 10 * 60_000,
    refetchInterval: request ? POLL_MS : false,
  });

  useEffect(() => {
    if (!request) return;
    if (isAnswered(request, usage)) {
      setRequest(null);
      if (request.until === 0) setStep('choosing');
      else setMessage({ text: 'Done. There is more room now.', isError: false });
    } else if (dataUpdatedAt - request.at > PATIENCE_MS) {
      setRequest(null);
      setStep('closed');
      setMessage({ text: 'This is taking longer than usual. Check again in a few minutes.', isError: true });
    }
  }, [request, usage, dataUpdatedAt]);

  const ask = async (send: () => Promise<void>, until: number, next: Step, text: string | null) => {
    setSending(true);
    setMessage(null);
    const at = Date.now() - CLOCK_SLACK_MS;
    try {
      await send();
      setRequest({ at, until });
      setStep(next);
      if (text) setMessage({ text, isError: false });
    } catch (caught) {
      setStep('closed');
      setMessage({ text: errorMessage(caught), isError: true });
    } finally {
      setSending(false);
    }
  };

  const plan = step === 'oldest' || step === 'all' ? planFreeUp(usage, step) : null;
  return {
    usage,
    step,
    plan,
    message,
    isBusy: isSending || request !== null,
    open: () => {
      setMessage(null);
      if (usage?.items) setStep('choosing');
      else void ask(listStorage, 0, 'listing', null);
    },
    choose: (amount: Amount) => setStep(amount),
    close: () => setStep('closed'),
    confirm: () => {
      if (!plan) return;
      void ask(() => freeUpStorage(plan), plan.until, 'closed', 'Deleting now. It takes a few minutes.');
    },
  };
}
