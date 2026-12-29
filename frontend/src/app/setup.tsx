import { router, useLocalSearchParams } from 'expo-router';
import CircleCheck from 'lucide-react-native/icons/circle-check';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Header } from '@/components/layout/Header';
import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { refreshKeys } from '@/features/account/account.api';
import { ImportCard } from '@/features/account/components/ImportCard';
import { hasAccounts } from '@/features/account/config';
import { useSignInGuard } from '@/features/account/use-sign-in-guard';
import { verifyStep } from '@/features/setup/checks';
import { StepCard } from '@/features/setup/components/StepCard';
import { loadValues, saveValue, useSetupStore } from '@/features/setup/keys.store';
import { isAction, NEEDS, type Action } from '@/features/setup/needs';
import { saveConfirmedKeys } from '@/features/setup/save-keys';
import { isFilled, stepOf, STEPS, type StepId } from '@/features/setup/steps';
import { errorMessage } from '@/lib/http';
import { withTimeout } from '@/lib/with-timeout';
import { palette } from '@/theme';

const INTRO: Record<Action, string> = {
  recap: 'Making recaps uses free accounts of your own.',
  assistant: 'The assistant understands you with your own free Groq key.',
  bot: 'Your bot works in your own studio, so the studio needs its keys first.',
  telegramFiles: 'Movies in and full videos out, through your own Telegram.',
};

/**
 * Every key, with the steps to get it. Opened from something the person wanted to do (`for`), it shows only what that
 * needs and goes back there when it is done; opened for one key (`step`), it starts at that step.
 */
export default function Setup() {
  useSignInGuard();
  const params = useLocalSearchParams<{ for?: string; step?: string }>();
  const action = isAction(params.for) ? params.for : null;
  const steps = useMemo(() => (action ? NEEDS[action].map(stepOf) : STEPS), [action]);
  const wanted = steps.find((step) => step.id === params.step)?.id;

  const verified = useSetupStore((s) => s.verified);
  const isSaved = useSetupStore((s) => s.savedToGitHub);
  const markVerified = useSetupStore((s) => s.markVerified);
  const [values, setValues] = useState<Record<string, string>>({});
  const [openStep, setOpenStep] = useState<StepId | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isDone = useCallback(
    (id: StepId) => verified[id] && isFilled(stepOf(id), values),
    [verified, values],
  );

  // Saves still being written; everything that reads the keys waits for them, so a value worked out during a check
  // (the storage name, say) is never left out.
  const pendingSaves = useRef<Promise<unknown>>(Promise.resolve());
  const change = useCallback((key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    pendingSaves.current = Promise.all([pendingSaves.current, saveValue(key, value)]);
  }, []);

  const save = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      await pendingSaves.current;
      await saveConfirmedKeys();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  }, []);

  const reload = useCallback(
    async (checkFilled: boolean) => {
      // Keys confirmed earlier (on this phone or another) come back from the account first.
      if (hasAccounts)
        await withTimeout(
          refreshKeys().catch(() => undefined),
          6_000,
          undefined,
        );
      const loaded = await loadValues();
      setValues(loaded);
      if (checkFilled) {
        // Keys that arrived from GitHub are checked straight away, so only what is missing stays open.
        for (const step of STEPS) {
          if (!isFilled(step, loaded)) continue;
          const passed = await verifyStep(step, loaded, change).then(
            () => true,
            () => false,
          );
          markVerified(step.id, passed);
        }
        await save();
      }
      const current = useSetupStore.getState();
      if (!checkFilled && current.verified.github && !current.savedToGitHub) void save();
      const next = steps.find(
        (step) => (action || !step.optional) && !(current.verified[step.id] && isFilled(step, loaded)),
      );
      setOpenStep(wanted ?? next?.id ?? null);
    },
    [action, change, markVerified, save, steps, wanted],
  );

  useEffect(() => {
    void reload(false);
  }, [reload]);

  const onImported = useCallback(() => void reload(true), [reload]);

  const onVerified = (id: StepId, passed: boolean) => {
    markVerified(id, passed);
    if (!passed) return;
    // Each confirmed key goes to the account and the studio at once, so there is no last button to find.
    void save();
    const done = (step: StepId) => step === id || isDone(step);
    setOpenStep(steps.find((step) => !done(step.id) && (action || !step.optional))?.id ?? null);
  };

  const left = steps.filter((step) => !isDone(step.id) && (action || !step.optional)).length;
  const isReady = left === 0 && !isSaving && !error && (isSaved || !verified.github);

  return (
    <Screen header={<Header title={action ? 'Add your keys' : 'Your keys'} />}>
      <Appear>
        <View className="gap-2">
          <Text className="text-muted">
            {action ? `${INTRO[action]} ` : ''}
            {left > 0
              ? `${left === 1 ? 'One step' : `${left} steps`} to do, once for your account. Each one checks itself.`
              : 'Everything here is done. Open a step to replace a key.'}
          </Text>
        </View>
      </Appear>
      {isReady && action ? (
        <Appear>
          <Card className="gap-3 border-success/40">
            <View className="flex-row items-center gap-3">
              <CircleCheck size={22} color={palette.success} />
              <Text variant="title" className="flex-1">
                All set
              </Text>
            </View>
            <Text variant="muted">Go back to where you were; what you filled in there is still there.</Text>
            <Button
              label="Continue"
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))}
            />
          </Card>
        </Appear>
      ) : null}
      {isSaving ? (
        <View className="flex-row items-center gap-3">
          <ActivityIndicator color={palette.gold} />
          <Text variant="muted">Saving to your studio…</Text>
        </View>
      ) : null}
      {error ? (
        <Card className="gap-3">
          <Text className="text-sm text-danger">{`Your keys are kept, but they couldn’t be saved to your studio yet. ${error}`}</Text>
          <Button label="Try again" variant="secondary" onPress={() => void save()} />
        </Card>
      ) : null}
      {steps.map((step, index) => (
        <Appear key={step.id} step={index + 1}>
          <StepCard
            step={step}
            number={index + 1}
            values={values}
            isVerified={isDone(step.id)}
            isOpen={openStep === step.id}
            onToggle={() => setOpenStep((current) => (current === step.id ? null : step.id))}
            onChange={change}
            onVerified={(passed) => onVerified(step.id, passed)}
            waitsFor={(step.after ?? []).filter((id) => !isDone(id))}
            onOpenStep={setOpenStep}
          />
        </Appear>
      ))}
      <Text variant="muted" className="text-sm">
        Your keys are locked with your password before they leave this device, and saved encrypted in your own
        GitHub, where the work is done. If you connect a Telegram bot, our server also keeps a locked copy of
        the keys the bot works with, so it can answer you while your phone is off. Logging out deletes that
        copy.
      </Text>
      {hasAccounts && left > 0 && !action ? <ImportCard onImported={onImported} /> : null}
    </Screen>
  );
}
