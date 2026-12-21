import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { isSignedIn, pullJobs, refreshKeys } from '@/features/account/account.api';
import { hasAccounts } from '@/features/account/config';
import { useLockStore } from '@/features/security/lock.store';
import { isSetupComplete, useSetupStore } from '@/features/setup/keys.store';
import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { useHydrated } from '@/lib/use-hydrated';
import { withTimeout } from '@/lib/with-timeout';
import { palette } from '@/theme';

/** Welcome first, then log in, then setup only if the studio has no keys yet, then the studio. */
export default function Entry() {
  const isHydrated = useHydrated(useLockStore, useSetupStore);
  const hasSeenWelcome = useLockStore((s) => s.hasSeenWelcome);
  const [attempt, setAttempt] = useState(0);
  const [isSlow, setSlow] = useState(false);

  // Runs once per attempt. It must not re-run when setup progress changes while keys are being
  // restored, or it would keep cancelling itself and leave an empty screen.
  useEffect(() => {
    if (!isHydrated) return;
    let isCurrent = true;
    setSlow(false);
    const slow = setTimeout(() => isCurrent && setSlow(true), 15_000);
    const route = async () => {
      if (!hasSeenWelcome) return router.replace('/welcome');
      if (
        hasAccounts &&
        !(await withTimeout(
          isSignedIn().catch(() => false),
          10_000,
          false,
        ))
      ) {
        if (isCurrent) router.replace('/account');
        return;
      }
      if (hasAccounts) {
        void pullJobs().catch(() => undefined);
        // Steps finished on another phone count here too; a short wait at most, never a block.
        await withTimeout(
          refreshKeys().catch(() => undefined),
          6_000,
          undefined,
        );
      }
      if (isCurrent) router.replace(isSetupComplete(useSetupStore.getState()) ? '/(tabs)' : '/setup');
    };
    void route();
    return () => {
      isCurrent = false;
      clearTimeout(slow);
    };
  }, [isHydrated, hasSeenWelcome, attempt]);

  return (
    <View className="flex-1 items-center justify-center gap-6 bg-ink px-[8%]">
      <ActivityIndicator color={palette.gold} />
      {isSlow ? (
        <>
          <Text className="text-center text-muted">
            This is taking longer than usual. Check your connection.
          </Text>
          <Button label="Try again" variant="secondary" onPress={() => setAttempt((n) => n + 1)} />
        </>
      ) : null}
    </View>
  );
}
