import { Sparkles } from 'lucide-react-native';
import { useState } from 'react';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { errorMessage } from '@/lib/http';

import { requestMoviePicks } from '../picks.api';

/** Recent releases worth recapping, on request only, so the free search allowance is never spent unasked. */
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
        Get three recent releases people are watching now, from the last six months, each with a lesson it
        could carry.
      </Text>
      {message ? (
        <Text className={message.isError ? 'text-sm text-danger' : 'text-sm text-gold'}>{message.text}</Text>
      ) : null}
      <Button
        label="Suggest movies"
        icon={Sparkles}
        variant="secondary"
        onPress={() => void ask()}
        loading={isBusy}
      />
    </Card>
  );
}
