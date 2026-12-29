import Square from 'lucide-react-native/icons/square';
import { useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { errorMessage } from '@/lib/http';

import { stopJob } from '../jobs.api';

/** Stops a running recap after one confirm, so it uses no more of today's allowance. */
export function StopRecap({ id, onStopped }: { id: string; onStopped: () => void }) {
  const [state, setState] = useState<'idle' | 'confirming' | 'stopping'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  const stop = async () => {
    setState('stopping');
    setMessage(null);
    try {
      const stopped = await stopJob(id);
      if (!stopped) setMessage('It had already finished or stopped.');
      // GitHub takes a few seconds to wind the run down before it shows as stopped.
      setTimeout(onStopped, 8_000);
      onStopped();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setState('idle');
    }
  };

  return (
    <View className="gap-2">
      {state === 'confirming' ? (
        <View className="gap-3">
          <Text>Stop this recap? Whatever it already finished is kept, and you can resume it later.</Text>
          <View className="flex-row gap-3">
            <Button
              label="Keep going"
              variant="secondary"
              className="flex-1"
              onPress={() => setState('idle')}
            />
            <Button label="Stop" variant="danger" className="flex-1" onPress={() => void stop()} />
          </View>
        </View>
      ) : (
        <Button
          label="Stop this recap"
          variant="secondary"
          icon={Square}
          loading={state === 'stopping'}
          onPress={() => setState('confirming')}
        />
      )}
      {message ? <Text className="text-sm text-muted">{message}</Text> : null}
    </View>
  );
}
