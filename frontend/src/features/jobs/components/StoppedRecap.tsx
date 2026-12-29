import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { FixKey, Problem } from '@/features/setup/components/Problem';
import { StorageCard } from '@/features/storage/components/StorageCard';

import { isAiAllowanceStop, nextAiRefill } from '../ai-refill';
import { resumeJob } from '../jobs.api';
import type { Stop } from '../stop-reason';

const REFILL_TIME = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });

interface Props {
  id: string;
  stop: Stop;
  /** When it stopped, in milliseconds. */
  stoppedAt?: number;
  /** The movie is gone, so it has to be sent again before anything can continue. */
  needsMovie?: boolean;
  onResumed: () => void;
}

/** Why a recap stopped, in plain and true words, with the way forward right under it. */
export function StoppedRecap({ id, stop, stoppedAt, needsMovie, onResumed }: Props) {
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [now, setNow] = useState(Date.now);
  // Out of AI allowance: resuming before it refills would only stop again, so the button waits for it.
  const refillAt = isAiAllowanceStop(stop.text) ? nextAiRefill(stoppedAt ?? now) : null;
  const isWaiting = refillAt !== null && now < refillAt;
  useEffect(() => {
    if (!isWaiting) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [isWaiting]);

  const resume = async () => {
    setBusy(true);
    setError(null);
    try {
      await resumeJob(id);
      onResumed();
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="gap-3">
      <Text className="text-danger">{stop.text}</Text>
      {stop.isStorageFull ? <StorageCard /> : null}
      <FixKey step={stop.step} />
      <Problem error={error} />
      {needsMovie ? (
        <Button
          label="Send the movie again"
          onPress={() => router.push({ pathname: '/new', params: { again: id } })}
        />
      ) : (
        <Button
          label={isWaiting ? `Resume after ${REFILL_TIME.format(refillAt)}` : 'Resume'}
          onPress={() => void resume()}
          loading={isBusy}
          disabled={isWaiting}
        />
      )}
      <Text variant="muted">Recaps already finished are kept; it continues with the rest.</Text>
    </View>
  );
}
