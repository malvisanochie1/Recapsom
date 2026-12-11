import * as WebBrowser from 'expo-web-browser';
import { CircleCheck, ExternalLink, Search } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Text } from '@/components/ui/Text';
import { errorMessage } from '@/lib/http';
import { cn } from '@/lib/cn';
import { palette } from '@/theme';

import { findTelegramChatId, verifyStep, type Values } from '../checks';
import type { Step } from '../steps';

interface Props {
  step: Step;
  number: number;
  values: Values;
  isVerified: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onChange: (key: string, value: string) => void;
  onVerified: (isVerified: boolean) => void;
}

export function StepCard({
  step,
  number,
  values,
  isVerified,
  isOpen,
  onToggle,
  onChange,
  onVerified,
}: Props) {
  const [isChecking, setChecking] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);

  const check = async () => {
    setChecking(true);
    setMessage(null);
    try {
      setMessage({ text: await verifyStep(step, values), isError: false });
      onVerified(true);
    } catch (error) {
      setMessage({ text: errorMessage(error), isError: true });
      onVerified(false);
    } finally {
      setChecking(false);
    }
  };

  const findChatId = async () => {
    try {
      onChange('telegramChatId', await findTelegramChatId(values.telegramToken ?? ''));
      setMessage({ text: 'Found it. Now tap Check.', isError: false });
    } catch (error) {
      setMessage({ text: errorMessage(error), isError: true });
    }
  };

  return (
    <Card className={cn('gap-4', isVerified && 'border-success/40')}>
      <Pressable accessibilityRole="button" onPress={onToggle} className="flex-row items-center gap-4">
        <View
          className={cn(
            'h-10 w-10 shrink-0 items-center justify-center rounded-full',
            isVerified ? 'bg-success/15' : 'bg-raised',
          )}
        >
          {isVerified ? (
            <CircleCheck size={22} color={palette.success} />
          ) : (
            <Text className="font-body-semibold text-muted">{number}</Text>
          )}
        </View>
        <View className="flex-1 gap-0.5">
          <Text className="font-body-semibold text-lg">{step.title}</Text>
          <Text variant="muted">{step.purpose}</Text>
        </View>
      </Pressable>

      {isOpen ? (
        <View className="gap-4">
          <View className="gap-2">
            {step.instructions.map((line, index) => (
              <Text key={line} variant="muted" className="text-text/80">
                {index + 1}. {line}
              </Text>
            ))}
          </View>
          <Button
            label={step.linkLabel}
            variant="secondary"
            icon={ExternalLink}
            onPress={() => void WebBrowser.openBrowserAsync(step.link)}
          />
          {step.fields.map((field) => (
            <Input
              key={field.key}
              label={field.label}
              placeholder={field.placeholder}
              isSecret={field.isSecret}
              value={values[field.key] ?? ''}
              onChangeText={(text) => {
                onChange(field.key, text);
                if (isVerified) onVerified(false);
              }}
            />
          ))}
          {step.id === 'telegram' ? (
            <Button label="Find my chat ID" variant="ghost" icon={Search} onPress={findChatId} />
          ) : null}
          {message ? (
            <Text className={cn('text-sm', message.isError ? 'text-danger' : 'text-success')}>
              {message.text}
            </Text>
          ) : null}
          <Button label={isVerified ? 'Checked' : 'Check'} onPress={check} loading={isChecking} />
        </View>
      ) : null}
    </Card>
  );
}
