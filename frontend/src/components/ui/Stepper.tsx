import Minus from 'lucide-react-native/icons/minus';
import Plus from 'lucide-react-native/icons/plus';
import { View } from 'react-native';

import { cn } from '@/lib/cn';
import { palette } from '@/theme';

import { PressableScale } from './PressableScale';
import { Text } from './Text';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  step?: number;
  decimals?: number;
  hint?: string;
  onChange: (value: number) => void;
}

/** A number chosen with minus and plus buttons. */
export function Stepper({ label, value, min, max, unit, step = 1, decimals = 0, hint, onChange }: Props) {
  const button = (direction: -1 | 1) => {
    // Rounded so tenths never drift (1.1 + 0.1 must be 1.2, not 1.2000000000000002).
    const next = Number(Math.min(max, Math.max(min, value + direction * step)).toFixed(decimals));
    const isDisabled = next === value;
    const Icon = direction === 1 ? Plus : Minus;
    return (
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`${direction === 1 ? 'Increase' : 'Decrease'} ${label.toLowerCase()}`}
        disabled={isDisabled}
        onPress={() => onChange(next)}
        className={cn(
          'h-12 w-12 items-center justify-center rounded-2xl border border-line bg-raised',
          isDisabled && 'opacity-40',
        )}
      >
        <Icon size={20} color={palette.text} />
      </PressableScale>
    );
  };
  return (
    <View className="gap-2">
      <Text className="font-body-medium text-sm text-muted">{label}</Text>
      <View className="flex-row items-center gap-4">
        {button(-1)}
        <Text
          accessibilityLiveRegion="polite"
          className="min-w-[96px] text-center font-body-semibold text-xl"
        >
          {value.toFixed(decimals)}
          {unit === 'x' ? '' : ' '}
          {unit}
        </Text>
        {button(1)}
      </View>
      {hint ? <Text variant="muted">{hint}</Text> : null}
    </View>
  );
}
