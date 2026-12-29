import { router, useFocusEffect } from 'expo-router';
import Send from 'lucide-react-native/icons/send';
import { useCallback, useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { findBotUsername } from '@/features/setup/checks';
import { loadValues, useSetupStore } from '@/features/setup/keys.store';
import { isFilled, stepOf } from '@/features/setup/steps';
import { palette } from '@/theme';

const openSteps = (params: Record<string, string>) => router.push({ pathname: '/setup', params });

/** Telegram in Settings: what is connected, what that gives, and the way to the step that adds the rest. */
export function TelegramCard() {
  const verified = useSetupStore((s) => s.verified);
  const [found, setFound] = useState({ bot: false, id: false, name: '' });

  useFocusEffect(
    useCallback(() => {
      void loadValues().then(async (values) => {
        const bot = isFilled(stepOf('telegram'), values);
        setFound((current) => ({ ...current, bot, id: isFilled(stepOf('telegramId'), values) }));
        const name = bot ? await findBotUsername(values.telegramToken ?? '').catch(() => null) : null;
        setFound((current) => ({ ...current, name: name ?? '' }));
      });
    }, []),
  );

  const hasBot = found.bot && verified.telegram;
  const hasId = found.id && verified.telegramId;
  const state = hasBot ? (hasId ? 'Connected' : 'Bot connected') : 'Not connected';
  const bot = found.name ? `@${found.name}` : 'your bot';

  let about =
    'Optional. A bot of your own tells you when a recap is ready and lets you run the studio by chat.';
  if (hasBot && hasId) about = `Send movies to ${bot}, and full videos and updates arrive in that chat.`;
  else if (hasBot) {
    about = `Updates go to ${bot}, and you can run the studio by chatting with it. To send it movies and get the full videos there, add your Telegram ID.`;
  }

  return (
    <Card className="gap-4">
      <View className="flex-row items-center gap-3">
        <Send size={20} color={palette.gold} />
        <Text variant="title" className="flex-1">
          Telegram
        </Text>
        <Text className={hasBot ? 'text-sm text-success' : 'text-sm text-muted'}>{state}</Text>
      </View>
      <Text variant="muted">{about}</Text>
      {hasBot && !hasId ? (
        <Button label="Add my Telegram ID" onPress={() => openSteps({ for: 'telegramFiles' })} />
      ) : null}
      <Button
        label={hasBot ? 'Change my bot' : 'Connect Telegram'}
        variant="secondary"
        onPress={() => openSteps({ step: 'telegram' })}
      />
    </Card>
  );
}
