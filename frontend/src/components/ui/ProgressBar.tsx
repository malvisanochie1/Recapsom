import { View } from 'react-native';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';

import { motion } from '@/theme';

export function ProgressBar({ value }: { value: number }) {
  const clamped = Math.max(0, Math.min(1, value));
  const fill = useAnimatedStyle(
    () => ({ width: withTiming(`${clamped * 100}%`, { duration: 600, easing: motion.easeOut }) }),
    [clamped],
  );
  return (
    <View className="h-2 w-full overflow-hidden rounded-full bg-raised">
      <Animated.View style={[{ height: '100%', borderRadius: 999, backgroundColor: '#E8B04A' }, fill]} />
    </View>
  );
}
