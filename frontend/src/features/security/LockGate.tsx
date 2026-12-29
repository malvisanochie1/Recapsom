import * as LocalAuthentication from 'expo-local-authentication';
import Fingerprint from 'lucide-react-native/icons/fingerprint-pattern';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { palette } from '@/theme';

import { useLockStore } from './lock.store';

const LOCK_AFTER_MS = 5 * 60 * 1000;

/** Covers the app after five minutes away until the owner's fingerprint opens it again. */
export function LockGate() {
  const isOn = useLockStore((s) => s.isFingerprintOn);
  const [isLocked, setLocked] = useState(isOn && Platform.OS !== 'web');
  const leftAt = useRef<number | null>(null);

  const unlock = useCallback(async () => {
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Unlock Recapsom' });
    if (result.success) setLocked(false);
  }, []);

  useEffect(() => {
    if (!isOn || Platform.OS === 'web') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') leftAt.current = Date.now();
      if (state === 'active' && leftAt.current && Date.now() - leftAt.current > LOCK_AFTER_MS)
        setLocked(true);
    });
    return () => subscription.remove();
  }, [isOn]);

  useEffect(() => {
    if (isLocked) void unlock();
  }, [isLocked, unlock]);

  if (!isLocked) return null;
  return (
    <View
      collapsable={false}
      style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 60, elevation: 60 }}
    >
      <View className="flex-1 items-center justify-center gap-6 bg-ink px-[8%]">
        <Fingerprint size={56} color={palette.gold} strokeWidth={1.6} />
        <Text variant="title">Recapsom is locked</Text>
        <Button label="Unlock" onPress={unlock} className="self-stretch" />
      </View>
    </View>
  );
}
