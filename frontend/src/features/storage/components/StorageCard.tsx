import { useQuery } from '@tanstack/react-query';
import { HardDrive, Trash2 } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { Text } from '@/components/ui/Text';
import { loadValues } from '@/features/setup/keys.store';
import { errorMessage } from '@/lib/http';
import { palette } from '@/theme';

import { describeFreeUp, gigabytes, namesOnlyHere } from '../free-up';
import { fetchUsage, freeUpStorage } from '../space.api';

/** What the person is being asked to confirm: the usual clean-up, or also the recaps that exist nowhere else. */
type Asking = 'usual' | 'everything' | null;

/** How full the free storage is, and a confirmed clean-up that never deletes someone's only copy unasked. */
export function StorageCard() {
  const { data, refetch } = useQuery({
    queryKey: ['storage-usage'],
    queryFn: fetchUsage,
    staleTime: 10 * 60_000,
  });
  const [asking, setAsking] = useState<Asking>(null);
  const [isBusy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);
  const [hasTelegram, setHasTelegram] = useState(false);

  useEffect(() => {
    void loadValues().then((values) =>
      setHasTelegram(Boolean(values.telegramToken && values.telegramChatId)),
    );
  }, []);

  const free = async (everything: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      await freeUpStorage({ everything });
      setAsking(null);
      setMessage({
        text: hasTelegram
          ? 'Clearing now. Telegram tells you when it is done, in a few minutes.'
          : 'Clearing now. It takes a few minutes.',
        isError: false,
      });
      setTimeout(() => void refetch(), 5 * 60_000);
    } catch (caught) {
      setMessage({ text: errorMessage(caught), isError: true });
    } finally {
      setBusy(false);
    }
  };

  const share = data ? Math.min(1, data.used / data.limit) : 0;
  const onlyHere = namesOnlyHere(data);
  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <HardDrive size={20} color={palette.gold} />
        <Text variant="title" className="flex-1">
          Storage
        </Text>
        {data ? <Text variant="muted">{`${gigabytes(data.used)} of ${gigabytes(data.limit)}`}</Text> : null}
      </View>
      {data ? <ProgressBar value={share} /> : null}
      <Text variant="muted">
        {share >= 0.8
          ? 'Almost full. New recaps may not fit until you free up space.'
          : 'Finished videos are kept here for the watch link and zoom edits. Download the ones you want to keep.'}
      </Text>
      {message ? (
        <Text className={message.isError ? 'text-sm text-danger' : 'text-sm text-gold'}>{message.text}</Text>
      ) : null}
      {asking === null ? (
        <Button
          label="Free up storage"
          icon={Trash2}
          variant="secondary"
          onPress={() => setAsking('usual')}
        />
      ) : null}
      {asking === 'usual' ? (
        <View className="gap-2">
          <Text className="text-sm">{describeFreeUp(data)}</Text>
          <Button
            label="Yes, free up storage"
            icon={Trash2}
            variant="danger"
            onPress={() => void free(false)}
            loading={isBusy}
          />
          {onlyHere.length ? (
            <Button
              label="Delete the ones that are only here too"
              variant="ghost"
              onPress={() => setAsking('everything')}
              disabled={isBusy}
            />
          ) : null}
          <Button label="Keep them" variant="ghost" onPress={() => setAsking(null)} disabled={isBusy} />
        </View>
      ) : null}
      {asking === 'everything' ? (
        <View className="gap-2">
          <Text className="text-sm">
            This also deletes the recaps below. Their videos are nowhere else, so once deleted they can’t be
            brought back. Download any you want first.
          </Text>
          {onlyHere.map((title, index) => (
            <Text key={`${index}-${title}`} className="text-sm text-gold">{`• ${title}`}</Text>
          ))}
          <Button
            label="Delete these for good"
            icon={Trash2}
            variant="danger"
            onPress={() => void free(true)}
            loading={isBusy}
          />
          <Button label="Keep them" variant="ghost" onPress={() => setAsking(null)} disabled={isBusy} />
        </View>
      ) : null}
    </Card>
  );
}
