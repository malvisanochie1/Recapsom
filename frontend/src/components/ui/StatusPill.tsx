import { View } from 'react-native';

import { cn } from '@/lib/cn';

import { Text } from './Text';

export type Tone = 'neutral' | 'progress' | 'success' | 'danger';

const tones: Record<Tone, { frame: string; dot: string; text: string }> = {
  neutral: { frame: 'bg-raised', dot: 'bg-faint', text: 'text-muted' },
  progress: { frame: 'bg-gold/10', dot: 'bg-gold', text: 'text-gold' },
  success: { frame: 'bg-success/10', dot: 'bg-success', text: 'text-success' },
  danger: { frame: 'bg-danger/10', dot: 'bg-danger', text: 'text-danger' },
};

export function StatusPill({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const style = tones[tone];
  return (
    <View className={cn('flex-row items-center gap-2 self-start rounded-full px-3 py-1.5', style.frame)}>
      <View className={cn('h-1.5 w-1.5 rounded-full', style.dot)} />
      <Text className={cn('font-body-medium text-xs', style.text)}>{label}</Text>
    </View>
  );
}
