import { router } from 'expo-router';
import { LogIn, UserPlus } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Text } from '@/components/ui/Text';
import {
  checkEmail,
  checkPassword,
  createAccount,
  logIn,
  sendPasswordReset,
} from '@/features/account/account.api';
import { isSetupComplete, useSetupStore } from '@/features/setup/keys.store';
import { errorMessage } from '@/lib/http';

type Mode = 'login' | 'create' | 'forgot';

const TITLES: Record<Mode, { title: string; body: string }> = {
  login: { title: 'Welcome back', body: 'Log in and your studio is ready, on any phone or computer.' },
  create: {
    title: 'Create your account',
    body: 'Set up your studio once. Your keys are locked with your password before they leave this device.',
  },
  forgot: { title: 'Reset your password', body: 'We will email you a link to choose a new password.' },
};

export default function Account() {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const switchTo = (next: Mode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const enter = () => router.replace(isSetupComplete(useSetupStore.getState()) ? '/(tabs)' : '/setup');

  const submit = async () => {
    const problem =
      checkEmail(email) ??
      (mode === 'forgot' ? null : checkPassword(password)) ??
      (mode === 'create' && password !== confirm ? 'The two passwords are different.' : null);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === 'login') {
        await logIn(email, password);
        enter();
      } else if (mode === 'create') {
        if (await createAccount(email, password)) enter();
        else {
          setNotice('Check your email to confirm your account, then log in.');
          switchTo('login');
        }
      } else {
        await sendPasswordReset(email);
        setNotice('If that email has an account, a reset link is on its way.');
      }
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPassword('');
      setConfirm('');
      setBusy(false);
    }
  };

  const copy = TITLES[mode];
  return (
    <Screen>
      <Appear>
        <View className="gap-2 pt-10">
          <Text variant="label">Recapsom</Text>
          <Text variant="display">{copy.title}</Text>
          <Text className="text-muted">{copy.body}</Text>
        </View>
      </Appear>
      <Appear step={1}>
        <Card className="gap-4">
          <Input
            label="Email"
            value={email}
            onChangeText={setEmail}
            keyboardType="email-address"
            autoComplete="email"
            textContentType="username"
            maxLength={254}
            placeholder="you@example.com"
          />
          {mode !== 'forgot' ? (
            <Input
              label="Password"
              value={password}
              onChangeText={setPassword}
              isSecret
              autoComplete={mode === 'create' ? 'new-password' : 'current-password'}
              textContentType={mode === 'create' ? 'newPassword' : 'password'}
              maxLength={128}
              hint={
                mode === 'create'
                  ? 'At least 10 characters. Keep it safe: it also unlocks your keys.'
                  : undefined
              }
              onSubmitEditing={mode === 'login' ? () => void submit() : undefined}
            />
          ) : null}
          {mode === 'create' ? (
            <Input
              label="Confirm password"
              value={confirm}
              onChangeText={setConfirm}
              isSecret
              autoComplete="new-password"
              textContentType="newPassword"
              maxLength={128}
              onSubmitEditing={() => void submit()}
            />
          ) : null}
          {error ? <Text className="text-sm text-danger">{error}</Text> : null}
          {notice ? <Text className="text-sm text-gold">{notice}</Text> : null}
          <Button
            label={mode === 'login' ? 'Log in' : mode === 'create' ? 'Create account' : 'Send reset link'}
            icon={mode === 'create' ? UserPlus : LogIn}
            onPress={() => void submit()}
            loading={isBusy}
          />
        </Card>
      </Appear>
      <Appear step={2}>
        <View className="items-center gap-4">
          {mode === 'login' ? (
            <>
              <Link label="New here? Create an account" onPress={() => switchTo('create')} />
              <Link label="Forgot your password?" onPress={() => switchTo('forgot')} />
            </>
          ) : (
            <Link label="Back to log in" onPress={() => switchTo('login')} />
          )}
        </View>
      </Appear>
    </Screen>
  );
}

function Link({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" hitSlop={10} onPress={onPress}>
      <Text className="font-body-medium text-sm text-gold">{label}</Text>
    </Pressable>
  );
}
