import { router } from 'expo-router';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/ui/Text';
import { palette } from '@/theme';

export function Header({ title, canGoBack = true }: { title: string; canGoBack?: boolean }) {
  return (
    <View className="w-full max-w-[560px] flex-row items-center gap-2 self-center px-[4%] py-3">
      {canGoBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          hitSlop={12}
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
          className="h-11 w-11 items-center justify-center rounded-full"
        >
          <ChevronLeft size={24} color={palette.text} />
        </Pressable>
      ) : null}
      <Text variant="title" numberOfLines={1} className="flex-1">
        {title}
      </Text>
    </View>
  );
}
