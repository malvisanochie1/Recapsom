import type { LucideIcon } from 'lucide-react-native';
import { ActivityIndicator, View } from 'react-native';

import { cn } from '@/lib/cn';
import { palette } from '@/theme';

import { PressableScale } from './PressableScale';
import { Text } from './Text';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

const frames: Record<Variant, string> = {
  primary: 'bg-gold',
  secondary: 'bg-raised border border-line',
  ghost: 'bg-transparent',
  danger: 'bg-raised border border-danger/40',
};
const labels: Record<Variant, string> = {
  primary: 'text-ink',
  secondary: 'text-text',
  ghost: 'text-gold',
  danger: 'text-danger',
};

interface Props {
  label: string;
  onPress: () => void;
  variant?: Variant;
  icon?: LucideIcon;
  loading?: boolean;
  disabled?: boolean;
  className?: string;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  icon: Icon,
  loading,
  disabled,
  className,
}: Props) {
  const isInactive = disabled || loading;
  const tint = variant === 'primary' ? palette.ink : variant === 'danger' ? palette.danger : palette.text;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isInactive, busy: loading }}
      onPress={onPress}
      disabled={isInactive}
      className={cn(
        'min-h-[52px] flex-row items-center justify-center gap-2 rounded-full px-6',
        frames[variant],
        isInactive && 'opacity-50',
        className,
      )}
    >
      {loading ? (
        <ActivityIndicator color={tint} />
      ) : (
        <View className="flex-row items-center gap-2">
          {Icon ? <Icon size={18} color={tint} strokeWidth={2.2} /> : null}
          <Text className={cn('font-body-semibold text-base', labels[variant])}>{label}</Text>
        </View>
      )}
    </PressableScale>
  );
}
