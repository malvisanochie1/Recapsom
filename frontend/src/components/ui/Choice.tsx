import { View } from 'react-native';

import { cn } from '@/lib/cn';

import { PressableScale } from './PressableScale';
import { Text } from './Text';

interface Props<T extends string | number> {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

/** A row of options where one is chosen. */
export function Choice<T extends string | number>({ label, options, value, onChange }: Props<T>) {
  return (
    <View className="gap-2">
      <Text className="font-body-medium text-sm text-muted">{label}</Text>
      <View className="flex-row flex-wrap gap-2">
        {options.map((option) => {
          const isActive = option.value === value;
          return (
            <PressableScale
              key={String(option.value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: isActive }}
              onPress={() => onChange(option.value)}
              className={cn(
                'min-h-[46px] items-center justify-center rounded-2xl border px-4',
                isActive ? 'border-gold bg-gold/10' : 'border-line bg-raised',
              )}
            >
              <Text className={cn('font-body-medium', isActive ? 'text-gold' : 'text-muted')}>
                {option.label}
              </Text>
            </PressableScale>
          );
        })}
      </View>
    </View>
  );
}
