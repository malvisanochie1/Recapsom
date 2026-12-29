import type { BottomTabBarProps } from 'expo-router/tabs';
import Clapperboard from 'lucide-react-native/icons/clapperboard';
import MessageCircle from 'lucide-react-native/icons/message-circle';
import Settings from 'lucide-react-native/icons/settings';
import type { LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/ui/Text';
import { cn } from '@/lib/cn';
import { motion, palette } from '@/theme';

const ICONS: Record<string, LucideIcon> = {
  index: Clapperboard,
  assistant: MessageCircle,
  settings: Settings,
};
const LABELS: Record<string, string> = { index: 'Studio', assistant: 'Assistant', settings: 'Settings' };

/** The tabs, with a gold pill that glides between them. */
export function TabBar({ state, navigateToTab }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const [width, setWidth] = useState(0);
  const slot = width / state.routes.length;
  const pill = useAnimatedStyle(
    () => ({
      width: slot,
      transform: [
        { translateX: withTiming(state.index * slot, { duration: 520, easing: motion.easeInOut }) },
      ],
    }),
    [state.index, slot],
  );

  return (
    <View className="border-t border-line bg-ink" style={{ paddingBottom: Math.max(insets.bottom, 10) }}>
      <View
        collapsable={false}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        className="mx-[5%] mt-2.5 w-[90%] max-w-[460px] flex-row self-center rounded-full bg-surface p-1"
      >
        {width > 0 ? (
          <Animated.View style={[{ position: 'absolute', top: 4, bottom: 4, left: 4 }, pill]}>
            <View className="mr-2 flex-1 rounded-full bg-gold/15" />
          </Animated.View>
        ) : null}
        {state.routes.map((route, index) => {
          const isActive = state.index === index;
          const Icon = ICONS[route.name] ?? Clapperboard;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              onPress={() => {
                if (!isActive) navigateToTab(route.key);
              }}
              className="h-12 flex-1 flex-row items-center justify-center gap-2"
            >
              <Icon size={19} color={isActive ? palette.gold : palette.muted} strokeWidth={2} />
              <Text className={cn('font-body-medium text-sm', isActive ? 'text-gold' : 'text-muted')}>
                {LABELS[route.name] ?? route.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
