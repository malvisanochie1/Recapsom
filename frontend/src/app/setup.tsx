import { router } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { Header } from '@/components/layout/Header';
import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { refreshKeys, syncKeys } from '@/features/account/account.api';
import { ImportCard } from '@/features/account/components/ImportCard';
import { hasAccounts } from '@/features/account/config';
import { saveSecrets } from '@/features/github/github.api';
import { parseRepo, verifyStep } from '@/features/setup/checks';
import { StepCard } from '@/features/setup/components/StepCard';
import { loadValues, saveValue, useSetupStore } from '@/features/setup/keys.store';
import { STEPS } from '@/features/setup/steps';
import { errorMessage } from '@/lib/http';
import { withTimeout } from '@/lib/with-timeout';

export default function Setup() {
  const verified = useSetupStore((s) => s.verified);
  const savedToGitHub = useSetupStore((s) => s.savedToGitHub);
  const markVerified = useSetupStore((s) => s.markVerified);
  const markSaved = useSetupStore((s) => s.markSaved);
  const [values, setValues] = useState<Record<string, string>>({});
  const [openStep, setOpenStep] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      // A step can only count as done while its keys are really here; otherwise it opens again.
      for (const step of STEPS) {
        const isHere = step.optional || step.fields.every((field) => (loaded[field.key] ?? '').trim());
        if (useSetupStore.getState().verified[step.id] && !isHere) markVerified(step.id, false);
      }
      if (checkFilled) {
        // Keys that arrived from GitHub are checked straight away, so only what is missing stays open.
        for (const step of STEPS) {
          if (!step.fields.every((field) => (loaded[field.key] ?? '').trim())) continue;
          const isVerified = await verifyStep(step, loaded).then(
            () => true,
            () => false,
          );
          markVerified(step.id, isVerified);
        }
      }
      setOpenStep(STEPS.find((step) => !useSetupStore.getState().verified[step.id])?.id ?? null);
    },
    [markVerified],
  );

  useEffect(() => {
    void reload(false);
  }, [reload]);

  const onImported = useCallback(() => void reload(true), [reload]);

  // Saves still being written; the account copy waits for them, so a value worked out during a check
  // (the storage name, say) is never left out.
  const pendingSaves = useRef<Promise<unknown>>(Promise.resolve());

  const change = useCallback((key: string, value: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    pendingSaves.current = Promise.all([pendingSaves.current, saveValue(key, value)]);
  }, []);

  const allChecked = STEPS.every((step) => verified[step.id]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const repo = parseRepo(values.githubRepo ?? '');
      if (!repo) throw new Error('Check the GitHub step first.');
      const secrets = Object.fromEntries(
        STEPS.flatMap((step) => step.fields)
          .filter((field) => field.secretName)
          .map((field) => [field.secretName as string, (values[field.key] ?? '').trim()])
          // A skipped step (Telegram) saves nothing.
          .filter(([, value]) => value),
      );
      await saveSecrets(values.githubToken ?? '', repo, secrets);
      markSaved(true);
      await syncKeys().catch(() => undefined);
      router.replace('/(tabs)');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  };

  // The keys are saved the moment the last step passes, so there is no extra button to find.
  const hasTriedSave = useRef(false);
  useEffect(() => {
    if (!allChecked || savedToGitHub || isSaving || hasTriedSave.current) return;
    hasTriedSave.current = true;
    void save();
    // save reads the latest values; it runs once, when the last step passes.
  }, [allChecked, savedToGitHub, isSaving]);

  return (
    <Screen header={<Header title="Set up your studio" canGoBack={router.canGoBack()} />}>
      <Appear>
        <Text className="text-muted">
          {hasAccounts
            ? 'Five short steps, done once for your account. Each one checks itself. Your keys are locked with your password and saved encrypted to your own GitHub, so the studio works while your phone is off.'
            : 'Five short steps, done once. Each one checks itself. Your keys stay locked on this phone and are saved encrypted to your own GitHub, so the studio works while your phone is off.'}
        </Text>
      </Appear>
      {STEPS.map((step, index) => (
        <Appear key={step.id} step={index + 1}>
          <StepCard
            step={step}
            number={index + 1}
            values={values}
            isVerified={verified[step.id]}
            isOpen={openStep === step.id}
            onToggle={() => setOpenStep((current) => (current === step.id ? null : step.id))}
            onChange={change}
            onVerified={(isVerified) => {
              markVerified(step.id, isVerified);
              // Each confirmed key is saved to the account at once, so a crash or a new phone keeps it.
              if (isVerified) void pendingSaves.current.then(syncKeys).catch(() => undefined);
              if (isVerified) setOpenStep(STEPS.find((s) => s.id !== step.id && !verified[s.id])?.id ?? null);
            }}
          />
        </Appear>
      ))}
      {hasAccounts && !allChecked ? <ImportCard onImported={onImported} /> : null}
      <View className="gap-3">
        {error ? <Text className="text-sm text-danger">{error}</Text> : null}
        <Button
          label={
            savedToGitHub && allChecked
              ? 'Saved to GitHub'
              : isSaving
                ? 'Saving to GitHub…'
                : 'Save keys to GitHub'
          }
          icon={ShieldCheck}
          onPress={save}
          loading={isSaving}
          disabled={!allChecked}
        />
        {!allChecked ? <Text variant="muted">Check every step to continue.</Text> : null}
      </View>
    </Screen>
  );
}
