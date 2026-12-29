import { router } from 'expo-router';
import Flame from 'lucide-react-native/icons/flame';
import Sparkles from 'lucide-react-native/icons/sparkles';
import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { KeysNeeded } from '@/features/setup/components/KeysNeeded';
import { Problem } from '@/features/setup/components/Problem';
import { missingFor } from '@/features/setup/needs';
import type { Step } from '@/features/setup/steps';

import { requestMoviePicks } from '../picks.api';

/** Ways to find a movie: what is trending on YouTube now, or recent releases sent to Telegram on request. */
export function SuggestCard() {
  const [isBusy, setBusy] = useState(false);
  const [isSent, setSent] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [missing, setMissing] = useState<Step[]>([]);

  const ask = async () => {
    setBusy(true);
    setSent(false);
    setError(null);
    try {
      const needed = await missingFor('bot');
      setMissing(needed);
      if (needed.length) return;
      await requestMoviePicks();
      setSent(true);
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="gap-3">
      <Text variant="title">Need a movie?</Text>
      <Text variant="muted">
        See the complete movies gaining the most views right now, in Nigeria, the US and worldwide.
      </Text>
      <Button label="Trending now" icon={Flame} onPress={() => router.push('/trending')} />
      {isSent ? (
        <Text className="text-sm text-gold">Picks are on their way to Telegram, in about a minute.</Text>
      ) : null}
      <Problem error={error} />
      <KeysNeeded action="bot" missing={missing} />
      <Button
        label="Send picks to Telegram"
        icon={Sparkles}
        variant="secondary"
        onPress={() => void ask()}
        loading={isBusy}
      />
    </Card>
  );
}
