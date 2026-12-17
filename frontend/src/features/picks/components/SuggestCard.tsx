import { router } from 'expo-router';
import { Flame, Sparkles } from 'lucide-react-native';
import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { errorMessage } from '@/lib/http';

import { requestMoviePicks } from '../picks.api';

/** Ways to find a movie: what is trending on YouTube now, or recent releases sent to Telegram on request. */
export function SuggestCard() {
  const [isBusy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);

  const ask = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await requestMoviePicks();
      setMessage({ text: 'Picks are on their way to Telegram, in about a minute.', isError: false });
    } catch (caught) {
      setMessage({ text: errorMessage(caught), isError: true });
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
      {message ? (
        <Text className={message.isError ? 'text-sm text-danger' : 'text-sm text-gold'}>{message.text}</Text>
      ) : null}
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
