import { router } from 'expo-router';
import CalendarClock from 'lucide-react-native/icons/calendar-clock';
import KeyRound from 'lucide-react-native/icons/key-round';
import Send from 'lucide-react-native/icons/send';
import X from 'lucide-react-native/icons/x';
import type { LucideIcon } from 'lucide-react-native';
import { type PropsWithChildren, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { useJobsStore } from '@/features/jobs/jobs.store';
import { loadValues, useSetupStore } from '@/features/setup/keys.store';
import { isFilled, stepOf } from '@/features/setup/steps';
import { palette } from '@/theme';

import { useNoticeStore, type Notice } from '../notices.store';
import { noteWeekSeen } from '../week-notice.api';

/** The few things worth saying on Home. Each shows only to whom it concerns, and closing one is for good. */
export function Notices() {
  const { closed, announced, isWeekNoted } = useNoticeStore();
  const hasRecaps = useJobsStore((s) => s.jobs.length > 0);
  const verified = useSetupStore((s) => s.verified);
  const [keys, setKeys] = useState<{ telegram: boolean; telegramId: boolean; storage: boolean } | null>(null);

  useEffect(() => {
    void loadValues().then((values) =>
      setKeys({
        telegram: isFilled(stepOf('telegram'), values),
        telegramId: isFilled(stepOf('telegramId'), values),
        storage: isFilled(stepOf('backblaze'), values),
      }),
    );
  }, [verified]);

  const showsWeek = hasRecaps && !closed.includes('week');
  useEffect(() => {
    if (showsWeek && keys?.storage && !isWeekNoted) void noteWeekSeen().catch(() => undefined);
  }, [showsWeek, keys?.storage, isWeekNoted]);

  return (
    <>
      {showsWeek ? (
        <NoticeCard notice="week" icon={CalendarClock} title="Save your videos within 7 days">
          <Text variant="muted">
            Recapsom is free and storage is limited, so finished videos and the movies you send are deleted 7
            days after a recap is finished. Download what you want to keep. The titles, descriptions, tags and
            captions stay.
          </Text>
        </NoticeCard>
      ) : null}
      {keys?.telegram && !keys.telegramId && !closed.includes('telegramId') ? (
        <NoticeCard notice="telegramId" icon={Send} title="Full videos in Telegram">
          <Text variant="muted">
            New: send movies to your bot and get the full videos in the chat. It needs your own free Telegram
            ID, once.
          </Text>
          <Button
            label="Set it up"
            variant="secondary"
            onPress={() => router.push({ pathname: '/setup', params: { for: 'telegramFiles' } })}
          />
        </NoticeCard>
      ) : null}
      {announced.includes('storageKey') && !closed.includes('storageKey') ? (
        <NoticeCard notice="storageKey" icon={KeyRound} title="Your storage key is safer now">
          <Text variant="muted">
            Recapsom swapped your Backblaze key for one that opens only its own storage. You can delete the
            old key in Backblaze, under Application Keys. The new one is called recapsom-storage-only: keep
            that one.
          </Text>
        </NoticeCard>
      ) : null}
    </>
  );
}

function NoticeCard({
  notice,
  icon: Icon,
  title,
  children,
}: PropsWithChildren<{ notice: Notice; icon: LucideIcon; title: string }>) {
  const close = useNoticeStore((s) => s.close);
  return (
    <Card className="gap-3 border-gold/40">
      <View className="flex-row items-center gap-3">
        <Icon size={20} color={palette.gold} />
        <Text variant="title" className="flex-1">
          {title}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          hitSlop={12}
          onPress={() => close(notice)}
        >
          <X size={18} color={palette.muted} />
        </Pressable>
      </View>
      {children}
    </Card>
  );
}
