import * as LocalAuthentication from 'expo-local-authentication';
import { router } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import AlertTriangle from 'lucide-react-native/icons/triangle-exclamation-point';
import Fingerprint from 'lucide-react-native/icons/fingerprint-pattern';
import KeyRound from 'lucide-react-native/icons/key-round';
import LogOut from 'lucide-react-native/icons/log-out';
import { useEffect, useState } from 'react';
import { Platform, Switch, View } from 'react-native';

import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { currentEmail, logOut } from '@/features/account/account.api';
import { hasAccounts } from '@/features/account/config';
import { isOwner } from '@/features/reports/reports.api';
import { useLockStore } from '@/features/security/lock.store';
import { useSetupStore } from '@/features/setup/keys.store';
import { StorageCard } from '@/features/storage/components/StorageCard';
import { TelegramCard } from '@/features/telegram/components/TelegramCard';
import { palette } from '@/theme';

export default function Settings() {
  const isFingerprintOn = useLockStore((s) => s.isFingerprintOn);
  const setFingerprint = useLockStore((s) => s.setFingerprint);
  const hasStorage = useSetupStore((s) => s.verified.backblaze);
  const [isSigningOut, setSigningOut] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isConfirmingSignOut, setConfirmingSignOut] = useState(false);
  const owner = useQuery({ queryKey: ['owner'], queryFn: isOwner, enabled: hasAccounts, retry: false });

  useEffect(() => {
    void currentEmail().then(setEmail);
  }, []);

  const toggleFingerprint = async (isOn: boolean) => {
    setMessage(null);
    if (!isOn) {
      setFingerprint(false);
      return;
    }
    const hasHardware = await LocalAuthentication.hasHardwareAsync();
    const isEnrolled = await LocalAuthentication.isEnrolledAsync();
    if (!hasHardware || !isEnrolled) {
      setMessage('Add a fingerprint in your phone settings first.');
      return;
    }
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Confirm it is you' });
    if (result.success) setFingerprint(true);
  };

  const signOut = async () => {
    setSigningOut(true);
    await logOut();
    setFingerprint(false);
    router.replace(hasAccounts ? '/account' : '/(tabs)');
  };

  return (
    <Screen>
      <Appear>
        <View className="gap-1 pt-6">
          <Text variant="label">Recapsom</Text>
          <Text variant="display">Settings</Text>
        </View>
      </Appear>
      {owner.data ? (
        <Appear step={1}>
          <Card className="gap-4">
            <View className="flex-row items-center gap-3">
              <AlertTriangle size={20} color={palette.gold} />
              <Text variant="title">Studio problems</Text>
            </View>
            <Text variant="muted">
              Why other people’s studios stopped: who, when, the reason and the last lines.
            </Text>
            <Button label="Open" variant="secondary" onPress={() => router.push('/owner')} />
          </Card>
        </Appear>
      ) : null}
      {hasStorage ? (
        <Appear step={1}>
          <StorageCard />
        </Appear>
      ) : null}

      <Appear step={1}>
        <TelegramCard />
      </Appear>

      <Appear step={1}>
        <Card className="gap-4">
          <View className="flex-row items-center gap-3">
            <KeyRound size={20} color={palette.gold} />
            <Text variant="title">Keys</Text>
          </View>
          <Text variant="muted">
            Add, check or replace your GitHub, Groq, Gemini, Backblaze and Telegram keys.
          </Text>
          <Button label="Manage keys" variant="secondary" onPress={() => router.push('/setup')} />
        </Card>
      </Appear>
      {Platform.OS !== 'web' ? (
        <Appear step={2}>
          <Card className="gap-3">
            <View className="flex-row items-center gap-3">
              <Fingerprint size={20} color={palette.gold} />
              <Text variant="title" className="flex-1">
                Fingerprint lock
              </Text>
              <Switch
                value={isFingerprintOn}
                onValueChange={(value) => void toggleFingerprint(value)}
                trackColor={{ true: palette.gold, false: palette.line }}
                thumbColor={palette.text}
              />
            </View>
            <Text variant="muted">Locks the app after five minutes away.</Text>
            {message ? <Text className="text-sm text-danger">{message}</Text> : null}
          </Card>
        </Appear>
      ) : null}
      <Appear step={3}>
        <Card className="gap-3">
          <View className="flex-row items-center gap-3">
            <LogOut size={20} color={palette.danger} />
            <Text variant="title">Sign out</Text>
          </View>
          <Text variant="muted">
            {hasAccounts
              ? `Signed in as ${email ?? 'your account'}. Signing out removes your keys from this device and the copy your Telegram bot uses, so the bot stops answering until you log in again. Your keys and recaps stay in your account.`
              : 'Removes every key and your recent list from this device. Your videos stay in storage.'}
          </Text>
          {isConfirmingSignOut ? (
            <View className="flex-row gap-3">
              <Button
                label="Cancel"
                variant="secondary"
                className="flex-1"
                onPress={() => setConfirmingSignOut(false)}
              />
              <Button
                label="Sign out"
                variant="danger"
                className="flex-1"
                loading={isSigningOut}
                onPress={() => void signOut()}
              />
            </View>
          ) : (
            <Button label="Sign out" variant="danger" onPress={() => setConfirmingSignOut(true)} />
          )}
        </Card>
      </Appear>
    </Screen>
  );
}
