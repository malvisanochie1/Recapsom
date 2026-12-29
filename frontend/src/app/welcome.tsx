import { router } from 'expo-router';
import Clapperboard from 'lucide-react-native/icons/clapperboard';
import Link2 from 'lucide-react-native/icons/link-horizontal';
import Sparkles from 'lucide-react-native/icons/sparkles';
import type { LucideIcon } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { ScrollView, type ScrollViewInstance, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { hasAccounts } from '@/features/account/config';
import { useLockStore } from '@/features/security/lock.store';
import { cn } from '@/lib/cn';
import { palette } from '@/theme';

const SLIDES: { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Clapperboard,
    title: 'One movie in, three recaps out',
    body: 'Recapsom watches the whole film once, finds its deepest lessons, and tells the story through each one.',
  },
  {
    icon: Sparkles,
    title: 'Hooked in the first breath',
    body: 'Scripts open on the twist, real moments drop in with their own sound, and the camera glides to what matters.',
  },
  {
    icon: Link2,
    title: 'A private link when it is ready',
    body: 'Watch both cuts anywhere, download them, and post when you are happy. The heavy work never touches your phone.',
  },
];

export default function Welcome() {
  const { width } = useWindowDimensions();
  const scroller = useRef<ScrollViewInstance>(null);
  const [page, setPage] = useState(0);
  const markSeen = useLockStore((s) => s.markWelcomeSeen);
  const isLast = page === SLIDES.length - 1;

  const next = () => {
    if (isLast) {
      markSeen();
      router.replace(hasAccounts ? '/account' : '/(tabs)');
      return;
    }
    scroller.current?.scrollTo({ x: (page + 1) * width, animated: true });
  };

  return (
    <SafeAreaView className="flex-1 bg-ink">
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={(event) => setPage(Math.round(event.nativeEvent.contentOffset.x / width))}
        scrollEventThrottle={16}
      >
        {SLIDES.map(({ icon: Icon, title, body }, index) => (
          <View key={title} style={{ width }} className="flex-1 justify-center px-[8%]">
            <Appear step={index}>
              <View className="mb-10 h-20 w-20 items-center justify-center rounded-3xl border border-line bg-surface">
                <Icon size={34} color={palette.gold} strokeWidth={1.8} />
              </View>
              <Text variant="label" className="mb-3">
                Recapsom
              </Text>
              <Text variant="display" className="mb-4">
                {title}
              </Text>
              <Text className="text-lg leading-7 text-muted">{body}</Text>
            </Appear>
          </View>
        ))}
      </ScrollView>
      <View className="w-full max-w-[560px] gap-6 self-center px-[8%] pb-8">
        <View className="flex-row gap-2">
          {SLIDES.map((slide, index) => (
            <View
              key={slide.title}
              className={cn('h-1.5 rounded-full', index === page ? 'w-8 bg-gold' : 'w-1.5 bg-line')}
            />
          ))}
        </View>
        <Button label={isLast ? 'Set up my studio' : 'Next'} onPress={next} />
      </View>
    </SafeAreaView>
  );
}
