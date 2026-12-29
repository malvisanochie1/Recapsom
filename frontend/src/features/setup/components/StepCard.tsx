import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import Check from 'lucide-react-native/icons/check';
import CircleCheck from 'lucide-react-native/icons/circle-check';
import Copy from 'lucide-react-native/icons/copy';
import ExternalLink from 'lucide-react-native/icons/external-link';
import Send from 'lucide-react-native/icons/send';
import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Text } from '@/components/ui/Text';
import { errorMessage } from '@/lib/http';
import { cn } from '@/lib/cn';
import { palette } from '@/theme';

import {
  BotInUse,
  findBotUsername,
  findStudioRepo,
  findTelegramChatId,
  newBotUsername,
  newShortName,
  verifyStep,
  type Values,
} from '../checks';
import { stepOf, type Instruction, type Step, type StepId } from '../steps';

const AUTO_CHECK_DELAY_MS = 900;
const CHAT_POLL_MS = 3000;
const CHAT_POLL_LIMIT_MS = 5 * 60 * 1000;

interface Props {
  step: Step;
  number: number;
  values: Values;
  isVerified: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onChange: (key: string, value: string) => void;
  onVerified: (isVerified: boolean) => void;
  /** Steps that have to be done before this one can be checked. */
  waitsFor: StepId[];
  onOpenStep: (id: StepId) => void;
}

const CHECKING: Partial<Record<StepId, string>> = {
  backblaze: 'Making your private storage… this takes a few seconds.',
  telegramId: 'Trying it from your studio… this takes about a minute.',
};

/** Telegram links open the Telegram app; everything else opens in the in-app browser. */
function open(url: string) {
  if (url.startsWith('https://t.me/')) void Linking.openURL(url);
  else void WebBrowser.openBrowserAsync(url);
}

/** Values the step needs before it can check itself. The storage name is made by the check. */
function neededFields(step: Step) {
  return step.fields.filter((field) => field.key !== 'b2Bucket');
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
  waitsFor,
  onOpenStep,
}: Props) {
  const [isChecking, setChecking] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);
  const [isManual, setManual] = useState(false);
  const [botName, setBotName] = useState<string | null>(null);
  const lastTried = useRef('');

  const check = async () => {
    setChecking(true);
    const wait = CHECKING[step.id];
    setMessage(wait ? { text: wait, isError: false } : null);
    try {
      setMessage({ text: await verifyStep(step, values, onChange), isError: false });
      onVerified(true);
    } catch (error) {
      setMessage({ text: errorMessage(error), isError: true });
      onVerified(false);
    } finally {
      setChecking(false);
    }
  };

  // Each step checks itself as soon as everything it needs is filled in, once per set of values.
  const needed = neededFields(step).map((field) => (values[field.key] ?? '').trim());
  const signature = needed.join('\n');
  const isFilled = needed.every(Boolean);
  const isWaiting = waitsFor.length > 0;
  useEffect(() => {
    const canCheck = isOpen && !isVerified && !isChecking && isFilled && !isWaiting;
    if (!canCheck || lastTried.current === signature) return;
    const timer = setTimeout(() => {
      lastTried.current = signature;
      void check();
    }, AUTO_CHECK_DELAY_MS);
    return () => clearTimeout(timer);
    // check reads the latest values; the signature is what decides when to run it.
  }, [isOpen, isVerified, isChecking, isFilled, isWaiting, signature]);

  // GitHub: the studio is found from the key, so it never has to be typed.
  const token = values.githubToken ?? '';
  const repo = values.githubRepo ?? '';
  useEffect(() => {
    if (step.id !== 'github' || repo.trim() || !token.trim()) return;
    let isCurrent = true;
    const timer = setTimeout(() => {
      findStudioRepo(token)
        .then((found) => {
          if (!isCurrent) return;
          if (found) onChange('githubRepo', found);
          else {
            setManual(true);
            setMessage({
              text: 'The key can’t see your studio yet. Make the key again and pick recapsom-studio under Repository access, or type your studio below.',
              isError: true,
            });
          }
        })
        .catch(() => undefined);
    }, 600);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [step.id, token, repo, onChange]);

  // Telegram: free names are made once and kept, so the person only copies them.
  const suggested = values.botUsername ?? '';
  const shortName = values.telegramShortName ?? '';
  useEffect(() => {
    if (step.id === 'telegram' && !suggested) onChange('botUsername', newBotUsername());
    if (step.id === 'telegramId' && !shortName) onChange('telegramShortName', newShortName());
  }, [step.id, suggested, shortName, onChange]);

  // Telegram: once the token is in, the bot is found and its chat is picked up when Start is pressed.
  const botToken = values.telegramToken ?? '';
  const chatId = values.telegramChatId ?? '';
  useEffect(() => {
    if (step.id !== 'telegram' || !botToken.trim()) return;
    let isCurrent = true;
    findBotUsername(botToken)
      .then((name) => isCurrent && setBotName(name))
      .catch(
        () =>
          isCurrent &&
          setMessage({
            text: 'Telegram did not accept this token. Copy it again from BotFather.',
            isError: true,
          }),
      );
    return () => {
      isCurrent = false;
    };
  }, [step.id, botToken]);
  useEffect(() => {
    if (step.id !== 'telegram' || !botName || chatId.trim() || !isOpen) return;
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > CHAT_POLL_LIMIT_MS) return clearInterval(timer);
      findTelegramChatId(botToken)
        .then((found) => {
          clearInterval(timer);
          onChange('telegramChatId', found);
        })
        .catch((error: unknown) => {
          if (!(error instanceof BotInUse)) return;
          clearInterval(timer);
          setMessage({ text: error.message, isError: true });
        });
    }, CHAT_POLL_MS);
    return () => clearInterval(timer);
  }, [step.id, botName, botToken, chatId, isOpen, onChange]);

  const lines = step.instructions.map((line) =>
    typeof line !== 'string' && 'copy' in line
      ? {
          ...line,
          copy: line.copy
            .replace('{botUsername}', suggested || 'recapsom_studio_bot')
            .replace('{shortName}', shortName || 'recapsom'),
        }
      : line,
  );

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
          <View className="gap-3">
            {lines.map((line, index) => (
              <GuideLine key={typeof line === 'string' ? line : line.text} line={line} number={index + 1} />
            ))}
          </View>
          {step.fields.map((field) => {
            const value = values[field.key] ?? '';
            if (field.isAutomatic && !(isManual && field.key === 'githubRepo')) {
              return value ? (
                <Text key={field.key} variant="muted" className="text-sm">
                  {field.label}: {value}
                </Text>
              ) : null;
            }
            return (
              <Input
                key={field.key}
                label={field.label}
                placeholder={field.placeholder}
                isSecret={field.isSecret}
                value={value}
                onChangeText={(text) => {
                  onChange(field.key, text);
                  // A new key may be for another studio: find it again.
                  if (field.key === 'githubToken' && !isManual) onChange('githubRepo', '');
                  // A new bot has its own chat, found when Start is pressed.
                  if (field.key === 'telegramToken') onChange('telegramChatId', '');
                  if (isVerified) onVerified(false);
                }}
              />
            );
          })}
          {step.id === 'telegram' && botName && !chatId.trim() ? (
            <View className="gap-1.5">
              <Button
                label={`Open my bot (@${botName})`}
                variant="secondary"
                icon={Send}
                onPress={() => open(`https://t.me/${botName}?start=recapsom`)}
              />
              <Text variant="muted" className="text-sm">
                Press Start in Telegram, then come back here. It fills in by itself.
              </Text>
            </View>
          ) : null}
          {message ? (
            <Text className={cn('text-sm', message.isError ? 'text-danger' : 'text-success')}>
              {message.text}
            </Text>
          ) : null}
          {isWaiting && !isVerified ? (
            <View className="gap-1.5">
              <Text variant="muted" className="text-sm">
                {`This step is checked with ${waitsFor.map((id) => stepOf(id).title.replace(' (optional)', '')).join(' and ')}, so do that first.`}
              </Text>
              <Button
                label={`Open ${stepOf(waitsFor[0]!).title.replace(' (optional)', '')}`}
                variant="secondary"
                onPress={() => onOpenStep(waitsFor[0]!)}
              />
            </View>
          ) : null}
          {isChecking ? (
            <Button label="Checking…" loading onPress={() => undefined} />
          ) : message?.isError && isFilled && !isWaiting ? (
            <Button label="Try again" onPress={check} />
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

/** One guide line: plain text, a value to paste with a Copy button, or a button that opens a filled-in page. */
function GuideLine({ line, number }: { line: Instruction; number: number }) {
  const [isCopied, setCopied] = useState(false);
  if (typeof line === 'string') {
    return (
      <Text variant="muted" className="text-text/80">
        {number}. {line}
      </Text>
    );
  }
  if ('link' in line) {
    return (
      <View className="gap-1.5">
        <Text variant="muted" className="text-text/80">
          {number}. {line.text}
        </Text>
        <Button
          label={line.linkLabel}
          variant="secondary"
          icon={ExternalLink}
          onPress={() => open(line.link)}
        />
      </View>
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
