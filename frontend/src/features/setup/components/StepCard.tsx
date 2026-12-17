import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { Check, CircleCheck, Copy, ExternalLink, Search } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Text } from '@/components/ui/Text';
import { errorMessage } from '@/lib/http';
import { cn } from '@/lib/cn';
import { palette } from '@/theme';

import { findStudioRepo, findTelegramChatId, verifyStep, type Values } from '../checks';
import type { Instruction, Step } from '../steps';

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

  // The repository is found from the token, so it never has to be typed.
  const token = values.githubToken ?? '';
  const repo = values.githubRepo ?? '';
  useEffect(() => {
    if (step.id !== 'github' || repo.trim() || !token.trim()) return;
    let isCurrent = true;
    const timer = setTimeout(() => {
      findStudioRepo(token)
        .then((found) => {
          if (!isCurrent || !found) return;
          onChange('githubRepo', found);
          setMessage({ text: `Found your repository ${found}. Now tap Check.`, isError: false });
        })
        .catch(() => undefined);
    }, 600);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [step.id, token, repo, onChange]);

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
              <GuideLine key={typeof line === 'string' ? line : line.text} line={line} number={index + 1} />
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

/** One guide line; a value to type comes with a Copy button so it is pasted exactly. */
function GuideLine({ line, number }: { line: Instruction; number: number }) {
  const [isCopied, setCopied] = useState(false);
  if (typeof line === 'string') {
    return (
      <Text variant="muted" className="text-text/80">
        {number}. {line}
      </Text>
    );
  }
  const copy = async () => {
    await Clipboard.setStringAsync(line.copy);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <View className="gap-1.5">
      <Text variant="muted" className="text-text/80">
        {number}. {line.text}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Copy ${line.copy}`}
        onPress={() => void copy()}
        className="flex-row items-center justify-between rounded-xl border border-line bg-raised px-4 py-2.5"
      >
        <Text className="font-body-semibold">{line.copy}</Text>
        <View className="flex-row items-center gap-1.5">
          {isCopied ? <Check size={16} color={palette.success} /> : <Copy size={16} color={palette.gold} />}
          <Text className="text-sm text-gold">{isCopied ? 'Copied' : 'Copy'}</Text>
        </View>
      </Pressable>
    </View>
  );
}
