import { router } from 'expo-router';
import { View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { errorMessage } from '@/lib/http';

import { stepToFix } from '../needs';
import type { Step } from '../steps';

/** A button to the one key that was refused. Nothing shows unless a service really refused it. */
export function FixKey({ step }: { step: Step | null }) {
  if (!step) return null;
  return (
    <Button
      label={`Replace my ${step.title.replace(' (optional)', '')} key`}
      variant="secondary"
      onPress={() => router.push({ pathname: '/setup', params: { step: step.id } })}
    />
  );
}

/** What went wrong in true words, with the way to fix it when there is something the person can fix. */
export function Problem({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <View className="gap-3">
      <Text className="text-sm text-danger">{errorMessage(error)}</Text>
      <FixKey step={stepToFix(error)} />
    </View>
  );
}
