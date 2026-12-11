import type { PropsWithChildren } from 'react';
import { Pressable, type PressableProps, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { motion } from '@/theme';

type Props = PropsWithChildren<Omit<PressableProps, 'children'> & { className?: string }>;

/** Shrinks softly on press and settles back smoothly. */
export function PressableScale({ children, className, disabled, ...rest }: Props) {
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Pressable
      {...rest}
      disabled={disabled}
      onPressIn={(event) => {
        scale.value = withTiming(0.96, { duration: motion.pressIn, easing: motion.easeOut });
        rest.onPressIn?.(event);
      }}
      onPressOut={(event) => {
        scale.value = withTiming(1, { duration: motion.release, easing: motion.easeOut });
        rest.onPressOut?.(event);
      }}
    >
      <Animated.View style={style}>
        <View className={className}>{children}</View>
      </Animated.View>
    </Pressable>
  );
}
