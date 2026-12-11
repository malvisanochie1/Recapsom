import { useEffect } from 'react';
import { useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';

import { motion } from '@/theme';

const RISE = 12;
const MAX_STEPS = 8;

/** Fade and rise into place. `step` staggers items; only the first screenful should pass one. */
export function useAppear(step = 0) {
  const progress = useSharedValue(0);
  useEffect(() => {
    const delay = Math.min(step, MAX_STEPS) * motion.stagger;
    progress.value = withDelay(delay, withTiming(1, { duration: motion.appear, easing: motion.easeOut }));
  }, [progress, step]);
  return useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * RISE }],
  }));
}
