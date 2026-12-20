import { Send } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { syncKeys } from '@/features/account/account.api';
import { saveSecrets } from '@/features/github/github.api';
import { findBotUsername, parseRepo } from '@/features/setup/checks';
import { StepCard } from '@/features/setup/components/StepCard';
import { loadValues, saveValue } from '@/features/setup/keys.store';
import { STEPS } from '@/features/setup/steps';
import { errorMessage } from '@/lib/http';
import { palette } from '@/theme';

const TELEGRAM = STEPS.find((step) => step.id === 'telegram');

/**
 * Telegram in Settings: connected or not, and the same steps as in setup to connect it any time.
 * Connecting saves the bot to the studio, so finished videos arrive on the phone; the app works either way.
 */
export function TelegramCard() {
  const [values, setValues] = useState<Record<string, string>>({});
  const [bot, setBot] = useState<string | null>(null);
  const [isOpen, setOpen] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);

  const isConnected = Boolean(values.telegramToken?.trim() && values.telegramChatId?.trim());

  useEffect(() => {
    void loadValues().then(setValues);
  }, []);

  useEffect(() => {
    if (!isConnected) return;
    findBotUsername(values.telegramToken ?? '')
      .then(setBot)
      .catch(() => setBot(null));
  }, [isConnected, values.telegramToken]);

  const change = useCallback((key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    void saveValue(key, value);
  }, []);

  const connected = async (isVerified: boolean) => {
    if (!isVerified) return;
    try {
      const latest = await loadValues();
      const repo = parseRepo(latest.githubRepo ?? '');
      if (!repo || !latest.githubToken)
        throw new Error('Finish the GitHub step first (Settings, Manage keys).');
      await saveSecrets(latest.githubToken, repo, {
        TELEGRAM_BOT_TOKEN: (latest.telegramToken ?? '').trim(),
        TELEGRAM_CHAT_ID: (latest.telegramChatId ?? '').trim(),
      });
      await syncKeys();
      setValues(latest);
      setOpen(false);
      setMessage({ text: 'Connected. Finished videos will now arrive in Telegram too.', isError: false });
    } catch (error) {
      setMessage({ text: errorMessage(error), isError: true });
    }
  };

  if (!TELEGRAM) return null;

  return (
    <Card className="gap-4">
      <View className="flex-row items-center gap-3">
        <Send size={20} color={palette.gold} />
        <Text variant="title" className="flex-1">
          Telegram
        </Text>
        <Text className={isConnected ? 'text-sm text-success' : 'text-sm text-muted'}>
          {isConnected ? 'Connected' : 'Not connected'}
        </Text>
      </View>
      <Text variant="muted">
        {isConnected
          ? `Finished videos and updates go to ${bot ? `@${bot}` : 'your bot'} on Telegram, and you can control the studio by chatting with it.`
          : 'Optional. Connect it to get finished videos on your phone and control the studio by chat. Without it, everything waits here in the app.'}
      </Text>
      {isOpen ? (
        <StepCard
          step={TELEGRAM}
          number={1}
          values={values}
          isVerified={false}
          isOpen
          canSkip={false}
          onToggle={() => setOpen(false)}
          onChange={change}
          onVerified={(isVerified) => void connected(isVerified)}
        />
      ) : (
        <Button
          label={isConnected ? 'Connect a different bot' : 'Connect Telegram'}
          variant="secondary"
          onPress={() => {
            setMessage(null);
            if (isConnected) {
              change('telegramToken', '');
              change('telegramChatId', '');
            }
            setOpen(true);
          }}
        />
      )}
      {message ? (
        <Text className={message.isError ? 'text-sm text-danger' : 'text-sm text-success'}>
          {message.text}
        </Text>
      ) : null}
    </Card>
  );
}
