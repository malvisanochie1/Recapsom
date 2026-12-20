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

import { fetchUsage, freeUpStorage } from '../space.api';

function gigabytes(bytes: number): string {
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

/** How full the free storage is, and one confirmed tap to clear finished videos. */
export function StorageCard() {
  const { data, refetch } = useQuery({
    queryKey: ['storage-usage'],
    queryFn: fetchUsage,
    staleTime: 10 * 60_000,
  });
  const [isConfirming, setConfirming] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);
  const [hasTelegram, setHasTelegram] = useState(false);

  useEffect(() => {
    void loadValues().then((values) =>
      setHasTelegram(Boolean(values.telegramToken && values.telegramChatId)),
    );
  }, []);

  const free = async () => {
    setBusy(true);
    setMessage(null);
    try {
      await freeUpStorage();
      setConfirming(false);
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
          : hasTelegram
            ? 'Finished videos are kept here for the watch link and zoom edits. Your copies stay in Telegram.'
            : 'Finished videos are kept here for the watch link and zoom edits. Download the ones you want to keep.'}
      </Text>
      {message ? (
        <Text className={message.isError ? 'text-sm text-danger' : 'text-sm text-gold'}>{message.text}</Text>
      ) : null}
      {isConfirming ? (
        <View className="gap-2">
          <Text className="text-sm">
            {hasTelegram
              ? 'This deletes all finished videos from storage. Watch links and zoom edits stop working; the videos you got in Telegram stay. Movie studies and settings are kept.'
              : 'This deletes all finished videos from storage, and Telegram is not connected, so download any you want to keep first. Movie studies and settings are kept.'}
          </Text>
          <Button
            label="Yes, free up storage"
            icon={Trash2}
            variant="danger"
            onPress={() => void free()}
            loading={isBusy}
          />
          <Button label="Keep them" variant="ghost" onPress={() => setConfirming(false)} />
        </View>
      ) : (
        <Button
          label="Free up storage"
          icon={Trash2}
          variant="secondary"
          onPress={() => setConfirming(true)}
        />
      )}
    </Card>
  );
}
