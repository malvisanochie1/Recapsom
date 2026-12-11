import type { PropsWithChildren } from 'react';
import Animated from 'react-native-reanimated';

import { useAppear } from './use-appear';

export function Appear({ step = 0, children }: PropsWithChildren<{ step?: number }>) {
  const style = useAppear(step);
  return <Animated.View style={style}>{children}</Animated.View>;
}
