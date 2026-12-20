import { router } from 'expo-router';
import { View } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { Text } from '@/components/ui/Text';
import { VoicePreview } from '@/features/jobs/components/VoicePreview';
import { VOICES, startingSpeed, type Voice } from '@/features/jobs/narration';
import { cn } from '@/lib/cn';

import type { ChatButton, ChatMessage } from '../assistant.store';

interface Props {
  message: ChatMessage;
  onSay: (text: string) => void;
}

export function ChatBubble({ message, onSay }: Props) {
  const isMine = message.from === 'me';
  const press = (button: ChatButton) => {
    if (button.say) onSay(button.say);
    else if (button.route) router.push({ pathname: button.route as never, params: button.params });
  };

  return (
    <View className={cn('max-w-[86%] gap-2', isMine ? 'self-end' : 'self-start')}>
      <View
        className={cn(
          'rounded-3xl px-4 py-3',
          isMine ? 'rounded-br-md bg-gold' : 'rounded-bl-md border border-line bg-surface',
        )}
      >
        <Text className={cn('text-base leading-6', isMine ? 'text-ink' : 'text-text')} selectable>
          {message.text}
        </Text>
      </View>
      {message.voices?.length ? (
        <View className="gap-2">
          {message.voices.map((value) => {
            const voice = VOICES.find((v) => v.value === value);
            if (!voice) return null;
            return (
              <View key={value} className="gap-1">
                <Text className="text-sm text-muted">{voice.label}</Text>
                <View className="flex-row gap-2">
                  <View className="flex-1">
                    <VoicePreview
                      voice={value as Exclude<Voice, 'mix'>}
                      speed={startingSpeed(voice.value) ?? 1.2}
                    />
                  </View>
                  <PressableScale
                    onPress={() =>
                      router.push({
                        pathname: '/new',
                        params: { voice: voice.value, language: voice.language },
                      })
                    }
                    className="min-h-[52px] justify-center rounded-full border border-gold/40 bg-gold/10 px-5"
                  >
                    <Text className="font-body-medium text-sm text-gold">Use</Text>
                  </PressableScale>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
      {message.buttons?.length ? (
        <View className="flex-row flex-wrap gap-2">
          {message.buttons.map((button) => (
            <PressableScale
              key={button.label}
              onPress={() => press(button)}
              className="rounded-full border border-gold/40 bg-gold/10 px-4 py-2"
            >
              <Text className="font-body-medium text-sm text-gold">{button.label}</Text>
            </PressableScale>
          ))}
        </View>
      ) : null}
    </View>
  );
}
