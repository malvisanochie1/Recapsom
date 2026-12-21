import { router } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';

import { isSignedIn, pullJobs, refreshKeys } from '@/features/account/account.api';
import { hasAccounts } from '@/features/account/config';
import { useLockStore } from '@/features/security/lock.store';
import { isSetupComplete, useSetupStore } from '@/features/setup/keys.store';
import { useHydrated } from '@/lib/use-hydrated';

/** Welcome first, then log in, then setup only if the studio has no keys yet, then the studio. */
export default function Entry() {
  const isHydrated = useHydrated(useLockStore, useSetupStore);
  const hasSeenWelcome = useLockStore((s) => s.hasSeenWelcome);
  const isReady = useSetupStore(isSetupComplete);

  useEffect(() => {
    if (!isHydrated) return;
    let isCurrent = true;
    const route = async () => {
      if (!hasSeenWelcome) return router.replace('/welcome');
      if (hasAccounts && !(await isSignedIn().catch(() => false))) {
        if (isCurrent) router.replace('/account');
        return;
      }
      if (hasAccounts) {
        void pullJobs().catch(() => undefined);
        // Steps finished on another phone count here too; a short wait at most, never a block.
        await Promise.race([refreshKeys().catch(() => undefined), new Promise((r) => setTimeout(r, 6000))]);
      }
      if (isCurrent) router.replace(isSetupComplete(useSetupStore.getState()) ? '/(tabs)' : '/setup');
    };
    void route();
    return () => {
      isCurrent = false;
    };
  }, [isHydrated, hasSeenWelcome, isReady]);

  return <View className="flex-1 bg-ink" />;
}
