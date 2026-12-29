import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Text } from '@/components/ui/Text';
import { errorMessage } from '@/lib/http';

import { checkEmail } from '../account.api';

interface Props {
  initialEmail: string;
  submitLabel: string;
  onSubmit: (email: string, code: string) => Promise<void>;
  onResend: (email: string) => Promise<void>;
}

/** The fallback to the email button: the 6-digit code printed under it. */
export function CodeEntry({ initialEmail, submitLabel, onSubmit, onResend }: Props) {
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    const problem = checkEmail(email);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="gap-4">
      {!initialEmail ? (
        <Input
          label="Email"
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          maxLength={254}
        />
      ) : null}
      <Input
        label="Code from the email"
        value={code}
        onChangeText={(text) => setCode(text.replace(/\D/g, '').slice(0, 10))}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        placeholder="123456"
        onSubmitEditing={() => void run(() => onSubmit(email, code))}
      />
      {error ? <Text className="text-sm text-danger">{error}</Text> : null}
      {notice ? <Text className="text-sm text-gold">{notice}</Text> : null}
      <Button label={submitLabel} onPress={() => void run(() => onSubmit(email, code))} loading={isBusy} />
      <Pressable
        accessibilityRole="button"
        hitSlop={10}
        className="items-center"
        onPress={() =>
          void run(async () => {
            await onResend(email);
            setNotice('Asked for a new email. It can take a minute.');
          })
        }
      >
        <Text className="font-body-medium text-sm text-gold">Send the email again</Text>
      </Pressable>
    </View>
  );
}
