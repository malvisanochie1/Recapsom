import Eye from 'lucide-react-native/icons/eye';
import EyeOff from 'lucide-react-native/icons/eye-off';
import { useState } from 'react';
import { Pressable, TextInput, type TextInputProps, View } from 'react-native';

import { cn } from '@/lib/cn';
import { palette } from '@/theme';

import { Text } from './Text';

interface Props extends TextInputProps {
  label: string;
  isSecret?: boolean;
  hint?: string;
}

export function Input({ label, isSecret, hint, className, ...rest }: Props) {
  const [isHidden, setHidden] = useState(Boolean(isSecret));
  return (
    <View className={cn('gap-2', className)}>
      <Text className="font-body-medium text-sm text-muted">{label}</Text>
      <View className="min-h-[52px] flex-row items-center rounded-2xl border border-line bg-raised px-4">
        <TextInput
          {...rest}
          secureTextEntry={isHidden}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          placeholderTextColor={palette.faint}
          className="flex-1 py-3 font-body text-base text-text"
          style={{ minWidth: 0 }}
        />
        {isSecret ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isHidden ? 'Show' : 'Hide'}
            hitSlop={12}
            onPress={() => setHidden((value) => !value)}
            className="shrink-0 pl-3"
          >
            {isHidden ? <Eye size={20} color={palette.muted} /> : <EyeOff size={20} color={palette.muted} />}
          </Pressable>
        ) : null}
      </View>
      {hint ? <Text variant="muted">{hint}</Text> : null}
    </View>
  );
}
