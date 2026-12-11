import { router } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';

import { useLockStore } from '@/features/security/lock.store';
import { isSetupComplete, useSetupStore } from '@/features/setup/keys.store';
import { useHydrated } from '@/lib/use-hydrated';

/** Sends first-time users through the welcome and setup, everyone else straight to the studio. */
export default function Entry() {
  const isHydrated = useHydrated(useLockStore, useSetupStore);
  const hasSeenWelcome = useLockStore((s) => s.hasSeenWelcome);
  const isReady = useSetupStore(isSetupComplete);

  useEffect(() => {
    if (!isHydrated) return;
    if (!hasSeenWelcome) router.replace('/welcome');
    else if (!isReady) router.replace('/setup');
    else router.replace('/(tabs)');
  }, [isHydrated, hasSeenWelcome, isReady]);

  return <View className="flex-1 bg-ink" />;
}
