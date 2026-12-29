import { router } from 'expo-router';
import KeyRound from 'lucide-react-native/icons/key-round';
import { View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { palette } from '@/theme';

import type { Action } from '../needs';
import type { Step } from '../steps';

const TITLES: Record<Action, string> = {
  recap: 'Almost there',
  assistant: 'The assistant needs a key',
  bot: 'Your bot needs the studio’s keys',
  telegramFiles: 'Telegram needs one more thing',
};

/** Where a key does something else here than what its step says. */
const WHY: Partial<Record<Action, Partial<Record<Step['id'], string>>>> = {
  assistant: { groq: 'Understands what you write.' },
};

const name = (step: Step) => step.title.replace(' (optional)', '');

/**
 * Shown the moment someone does something that needs keys they haven't added: only the missing ones, why each is
 * needed, and one button to the first of them. Afterwards they come back here with everything as they left it.
 */
export function KeysNeeded({ action, missing }: { action: Action; missing: Step[] }) {
  if (!missing.length) return null;
  const isOne = missing.length === 1;
  return (
    <Card className="gap-3 border-gold/40">
      <View className="flex-row items-center gap-3">
        <KeyRound size={20} color={palette.gold} />
        <Text variant="title" className="flex-1">
          {TITLES[action]}
        </Text>
      </View>
      <Text variant="muted">
        {isOne
          ? 'This needs one free key you haven’t added yet:'
          : `This needs ${missing.length} free keys you haven’t added yet:`}
      </Text>
      {missing.map((step) => (
        <Text key={step.id} className="text-sm">
          <Text className="font-body-semibold text-sm">{name(step)}</Text>
          {`: ${WHY[action]?.[step.id] ?? step.purpose}`}
        </Text>
      ))}
      <Button
        label={isOne ? `Add my ${name(missing[0]!)} key` : 'Add them now'}
        onPress={() => router.push({ pathname: '/setup', params: { for: action, step: missing[0]!.id } })}
      />
      <Text variant="muted" className="text-sm">
        You come back here after, with everything as you left it.
      </Text>
    </Card>
  );
}
