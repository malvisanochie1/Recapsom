import { router } from 'expo-router';
import { KeyRound } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Text } from '@/components/ui/Text';
import { checkPassword, setNewPassword } from '@/features/account/account.api';
import { hasAccounts } from '@/features/account/config';
import { supabase } from '@/features/account/supabase';
import { errorMessage } from '@/lib/http';

/** Opened from the reset email. The link signs this tab in just long enough to set a new password. */
export default function Reset() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDone, setDone] = useState(false);

  useEffect(() => {
    // Starting the client reads the sign-in from the email link in the address.
    if (hasAccounts) supabase();
  }, []);

  const submit = async () => {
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
      setDone(true);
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
          <Text variant="label">Recapsom</Text>
          <Text variant="display">Choose a new password</Text>
          <Text className="text-muted">
            Your keys were locked with the old password, so after this you paste them in once more, or bring
            them from GitHub. Your recaps and history stay.
          </Text>
        </View>
      </Appear>
      <Appear step={1}>
        <Card className="gap-4">
          {isDone ? (
            <>
              <Text>Your password is changed. Log in with it now.</Text>
              <Button label="Go to log in" onPress={() => router.replace('/account')} />
            </>
          ) : (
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
                onSubmitEditing={() => void submit()}
              />
              {error ? <Text className="text-sm text-danger">{error}</Text> : null}
              <Button
                label="Save new password"
                icon={KeyRound}
                onPress={() => void submit()}
                loading={isBusy}
              />
            </>
          )}
        </Card>
      </Appear>
    </Screen>
  );
}
