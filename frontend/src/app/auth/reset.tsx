import { router, useLocalSearchParams } from 'expo-router';
import KeyRound from 'lucide-react-native/icons/key-round';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Text } from '@/components/ui/Text';
import { checkPassword, sendPasswordReset, setNewPassword, verifyCode } from '@/features/account/account.api';
import { CodeEntry } from '@/features/account/components/CodeEntry';
import { useLinkSession } from '@/features/account/use-link-session';
import { errorMessage } from '@/lib/http';
import { palette } from '@/theme';

type Phase = 'checking' | 'code' | 'newPassword';

/** The Reset password button lands here, or the code from the email is typed here; then a new password. */
export default function Reset() {
  const params = useLocalSearchParams<{ email?: string }>();
  const link = useLinkSession();
  const [phase, setPhase] = useState<Phase>('checking');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!link) return;
    if (link.kind === 'signedIn') setPhase('newPassword');
    else {
      if (link.kind === 'expired') setError('That link has expired. Type the code, or send a new email.');
      setPhase('code');
    }
  }, [link]);

  const save = async () => {
    const problem =
      checkPassword(password) ?? (password !== confirm ? 'The two passwords are different.' : null);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setNewPassword(password);
      router.replace('/(tabs)');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Appear>
        <View className="gap-2 pt-10">
          <KeyRound size={28} color={palette.gold} />
          <Text variant="display">
            {phase === 'newPassword' ? 'Choose a new password' : 'Reset your password'}
          </Text>
          <Text className="text-muted">
            {phase === 'newPassword'
              ? 'Your recaps and history stay. Your saved keys were locked with the old password, so any that are not on this device have to be added again.'
              : `If ${params.email || 'that address'} has a Recapsom account, an email is on its way. Tap Reset password in it, or type its code below. Look in Spam too. If nothing comes in a few minutes, that address may not have an account.`}
          </Text>
        </View>
      </Appear>
      <Appear step={1}>
        <Card className="gap-4">
          {phase === 'checking' ? (
            <ActivityIndicator color={palette.gold} />
          ) : phase === 'newPassword' ? (
            <>
              <Input
                label="New password"
                value={password}
                onChangeText={setPassword}
                isSecret
                maxLength={128}
              />
              <Input
                label="Confirm new password"
                value={confirm}
                onChangeText={setConfirm}
                isSecret
                maxLength={128}
                onSubmitEditing={() => void save()}
              />
              {error ? <Text className="text-sm text-danger">{error}</Text> : null}
              <Button label="Save and continue" onPress={() => void save()} loading={isBusy} />
            </>
          ) : (
            <>
              {error ? <Text className="text-sm text-danger">{error}</Text> : null}
              <CodeEntry
                initialEmail={params.email ?? ''}
                submitLabel="Continue"
                onSubmit={async (email, code) => {
                  await verifyCode(email, code, 'recovery');
                  setError(null);
                  setPhase('newPassword');
                }}
                onResend={sendPasswordReset}
              />
            </>
          )}
        </Card>
      </Appear>
    </Screen>
  );
}
