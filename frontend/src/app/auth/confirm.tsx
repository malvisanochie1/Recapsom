import { router, useLocalSearchParams } from 'expo-router';
import { MailCheck } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Text } from '@/components/ui/Text';
import { enterStudio, finishSignUp, resendConfirmation, verifyCode } from '@/features/account/account.api';
import { CodeEntry } from '@/features/account/components/CodeEntry';
import { useLinkSession } from '@/features/account/use-link-session';
import { isSetupComplete, useSetupStore } from '@/features/setup/keys.store';
import { palette } from '@/theme';
import { errorMessage } from '@/lib/http';

type Phase = 'checking' | 'waiting' | 'password';

function goOn() {
  router.replace(isSetupComplete(useSetupStore.getState()) ? '/(tabs)' : '/setup');
}

/** After sign-up: the Confirm email button lands here, or the code from the email is typed here. */
export default function Confirm() {
  const params = useLocalSearchParams<{ email?: string }>();
  const link = useLinkSession();
  const [phase, setPhase] = useState<Phase>('checking');
  const [password, setPassword] = useState('');
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const finish = useCallback(async () => {
    if (await finishSignUp()) goOn();
    else setPhase('password');
  }, []);

  // A link that can't be read (or a slow network) never leaves the spinner up: offer the code instead.
  useEffect(() => {
    const timer = setTimeout(
      () => setPhase((current) => (current === 'checking' ? 'waiting' : current)),
      15_000,
    );
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!link) return;
    if (link.kind === 'signedIn') {
      void finish().catch((caught: unknown) => {
        setError(errorMessage(caught));
        setPhase('password');
      });
    } else {
      if (link.kind === 'expired') setError('That link has expired. Type the code, or send a new email.');
      setPhase('waiting');
    }
  }, [link, finish]);

  const unlock = async () => {
    setBusy(true);
    setError(null);
    try {
      await enterStudio(password);
      goOn();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPassword('');
      setBusy(false);
    }
  };

  return (
    <Screen>
      <Appear>
        <View className="gap-2 pt-10">
          <MailCheck size={28} color={palette.gold} />
          <Text variant="display">{phase === 'password' ? 'Email confirmed' : 'Confirm your email'}</Text>
          <Text className="text-muted">
            {phase === 'password'
              ? 'Enter your password once on this device to open your studio.'
              : `We sent an email${params.email ? ` to ${params.email}` : ''}. Tap Confirm email in it, or type its code below.`}
          </Text>
        </View>
      </Appear>
      <Appear step={1}>
        <Card className="gap-4">
          {phase === 'checking' ? (
            <ActivityIndicator color={palette.gold} />
          ) : phase === 'password' ? (
            <>
              <Input
                label="Password"
                value={password}
                onChangeText={setPassword}
                isSecret
                maxLength={128}
                onSubmitEditing={() => void unlock()}
              />
              {error ? <Text className="text-sm text-danger">{error}</Text> : null}
              <Button label="Open my studio" onPress={() => void unlock()} loading={isBusy} />
            </>
          ) : (
            <>
              {error ? <Text className="text-sm text-danger">{error}</Text> : null}
              <CodeEntry
                initialEmail={params.email ?? ''}
                submitLabel="Confirm"
                onSubmit={async (email, code) => {
                  await verifyCode(email, code, 'signup');
                  await finish();
                }}
                onResend={resendConfirmation}
              />
            </>
          )}
        </Card>
      </Appear>
    </Screen>
  );
}
