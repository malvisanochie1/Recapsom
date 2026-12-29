import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/ui/Text';
import { isTrial } from '@/lib/release';

/** Says so on every screen of the trial website, so nobody takes it for the live one. */
export function TrialBadge() {
  const { top } = useSafeAreaInsets();
  if (!isTrial) return null;
  return (
    <View className="absolute inset-x-0 items-center" style={{ top: top + 6, pointerEvents: 'none' }}>
      <View className="rounded-full border border-gold/40 bg-raised px-3 py-1">
        <Text variant="label">Trial version</Text>
      </View>
    </View>
  );
}
