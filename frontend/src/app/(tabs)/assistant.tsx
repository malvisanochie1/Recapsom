import ArrowUp from 'lucide-react-native/icons/arrow-up';
import Trash2 from 'lucide-react-native/icons/trash';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ScrollViewInstance } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { Text } from '@/components/ui/Text';
import { STARTERS } from '@/features/assistant/actions';
import { ChatBubble } from '@/features/assistant/components/ChatBubble';
import { useAssistant } from '@/features/assistant/use-assistant';
import { KeysNeeded } from '@/features/setup/components/KeysNeeded';
import { palette } from '@/theme';

/** Chat with the studio: everything the Telegram bot does, right in the app. */
export default function Assistant() {
  const { messages, isThinking, missing, send, clear } = useAssistant();
  const [draft, setDraft] = useState('');
  const scroller = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    const timer = setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 60);
    return () => clearTimeout(timer);
  }, [messages.length, isThinking, missing.length]);

  const submit = (text = draft) => {
    if (!text.trim()) return;
    setDraft('');
    void send(text).then((isTaken) => {
      if (!isTaken) setDraft((current) => current || text);
    });
  };

  return (
    <SafeAreaView className="flex-1 bg-ink" edges={['top', 'left', 'right']}>
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View className="w-full max-w-[560px] flex-row items-center self-center px-[5%] pb-3 pt-6">
          <View className="flex-1 gap-1">
            <Text variant="label">Recapsom</Text>
            <Text variant="display">Assistant</Text>
          </View>
          {messages.length ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear chat"
              hitSlop={12}
              onPress={clear}
            >
              <Trash2 size={20} color={palette.muted} />
            </Pressable>
          ) : null}
        </View>

        <ScrollView
          ref={scroller}
          className="flex-1"
          contentContainerClassName="w-full max-w-[560px] gap-4 self-center px-[5%] pb-4"
          keyboardShouldPersistTaps="handled"
        >
          {messages.length === 0 ? (
            <View className="gap-4 pt-2">
              <Text variant="muted">
                Ask me anything about your studio, in your own words: start a recap, check progress, see
                credits, find trending movies, hear voices, change a voice or free up space.
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {STARTERS.map((starter) => (
                  <PressableScale
                    key={starter.label}
                    onPress={() => submit(starter.say)}
                    className="rounded-full border border-line bg-surface px-4 py-2.5"
                  >
                    <Text className="text-sm text-text">{starter.label}</Text>
                  </PressableScale>
                ))}
              </View>
            </View>
          ) : (
            messages.map((message) => <ChatBubble key={message.id} message={message} onSay={submit} />)
          )}
          <KeysNeeded action="assistant" missing={missing} />
          {isThinking ? (
            <View className="flex-row items-center gap-2 self-start rounded-3xl border border-line bg-surface px-4 py-3">
              <ActivityIndicator size="small" color={palette.gold} />
              <Text variant="muted">Thinking…</Text>
            </View>
          ) : null}
        </ScrollView>

        <View className="w-full max-w-[560px] flex-row items-end gap-2 self-center px-[5%] pb-3 pt-2">
          <View className="min-h-[52px] flex-1 justify-center rounded-3xl border border-line bg-raised px-4">
            <TextInput
              value={draft}
              onChangeText={setDraft}
              placeholder="Message Recapsom"
              placeholderTextColor={palette.faint}
              multiline
              maxLength={1000}
              className="max-h-32 py-3 font-body text-base text-text"
              onSubmitEditing={() => submit()}
              blurOnSubmit={Platform.OS === 'web'}
            />
          </View>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Send"
            onPress={() => submit()}
            disabled={!draft.trim() || isThinking}
            className={`h-[52px] w-[52px] items-center justify-center rounded-full ${draft.trim() && !isThinking ? 'bg-gold' : 'bg-raised'}`}
          >
            <ArrowUp size={22} color={draft.trim() && !isThinking ? palette.ink : palette.muted} />
          </PressableScale>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
