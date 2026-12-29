import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import AlertTriangle from 'lucide-react-native/icons/triangle-exclamation-point';
import ChevronDown from 'lucide-react-native/icons/chevron-down';
import ChevronUp from 'lucide-react-native/icons/chevron-up';
import ShieldCheck from 'lucide-react-native/icons/shield-check';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';

import { Header } from '@/components/layout/Header';
import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Text } from '@/components/ui/Text';
import {
  confirmOwnerCode,
  isOwner,
  listReports,
  sendOwnerCode,
  type StudioReport,
} from '@/features/reports/reports.api';
import { errorMessage } from '@/lib/http';
import { palette } from '@/theme';

const WHEN = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

/** Opens the owner page once: a code goes to the owner's own Telegram, and only that chat sees it. */
function Unlock({ onUnlocked }: { onUnlocked: () => void }) {
  const [code, setCode] = useState('');
  const [isSent, setSent] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const run = async (work: () => Promise<unknown>, after: () => void) => {
    setBusy(true);
    setMessage(null);
    try {
      await work();
      after();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="gap-4">
      <View className="flex-row items-center gap-3">
        <ShieldCheck size={20} color={palette.gold} />
        <Text variant="title">Owner only</Text>
      </View>
      <Text variant="muted">
        {isSent
          ? 'A 6-digit code was sent to the owner’s Telegram. Type it here.'
          : 'This page shows why other people’s studios stopped. To open it, get a code in the owner’s Telegram.'}
      </Text>
      {isSent ? (
        <>
          <Input
            label="Code"
            value={code}
            onChangeText={(text) => setCode(text.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad"
            autoComplete="one-time-code"
          />
          <Button
            label="Open"
            loading={isBusy}
            disabled={code.length !== 6}
            onPress={() => void run(() => confirmOwnerCode(code), onUnlocked)}
          />
          <Button
            label="Send a new code"
            variant="secondary"
            disabled={isBusy}
            onPress={() => void run(sendOwnerCode, () => setCode(''))}
          />
        </>
      ) : (
        <Button
          label="Send the code"
          loading={isBusy}
          onPress={() => void run(sendOwnerCode, () => setSent(true))}
        />
      )}
      {message ? <Text className="text-sm text-danger">{message}</Text> : null}
    </Card>
  );
}

/**
 * What a known reason means and how it is fixed, written from the code that raises it. Unknown reasons
 * get no hint: the reason and the details are the facts to go on.
 */
function fixFor(reason: string): string | null {
  if (/unexpected \w+|ffmpeg failed/i.test(reason))
    return 'A fault in the engine. The details show the exact place.';
  if (/Backblaze: HTTP 401|cannot reach the Recapsom bucket/i.test(reason))
    return 'Backblaze rejected this person’s storage key. The app shows them the button to replace it.';
  if (/Gemini: HTTP 40[013]|Groq: HTTP 401/i.test(reason))
    return 'The service rejected this person’s own key. The app shows them the button to replace it.';
  if (/PerDay|free AI allowance|daily free/i.test(reason))
    return 'A free daily limit of this person’s own account. It refills by itself.';
  if (/storage is full/i.test(reason))
    return 'This person’s own storage is full. The app asks them what to delete.';
  if (/Opening storage, twice/i.test(reason))
    return 'The server opened the storage to the website, but it still could not be read. Compare the per-region answers in the details.';
  if (/HTTP 5\d\d|network error|timed out/i.test(reason))
    return 'The service was down for a moment. Resume usually works.';
  return null;
}

function ReportCard({ report }: { report: StudioReport }) {
  const [isOpen, setOpen] = useState(false);
  const fix = fixFor(`${report.source}: ${report.reason ?? ''}`);
  return (
    <Card className="gap-2">
      <View className="flex-row items-center gap-3">
        <AlertTriangle size={18} color={palette.danger} />
        <Text variant="title" className="flex-1 text-base" numberOfLines={1}>
          {report.who}
        </Text>
        <Text variant="muted">{WHEN.format(new Date(report.at))}</Text>
      </View>
      <Text variant="muted">
        {report.source}
        {report.job ? ` · recap ${report.job}` : ''}
        {report.run ? ` · run ${report.run}` : ''}
      </Text>
      <Text>{report.reason || 'No reason was given. The details below show where it stopped.'}</Text>
      {fix ? <Text className="text-sm text-gold">{fix}</Text> : null}
      {report.log ? (
        <>
          <Pressable
            accessibilityRole="button"
            onPress={() => setOpen((open) => !open)}
            className="flex-row items-center gap-2 py-1"
          >
            {isOpen ? (
              <ChevronUp size={16} color={palette.gold} />
            ) : (
              <ChevronDown size={16} color={palette.gold} />
            )}
            <Text className="text-sm text-gold">{isOpen ? 'Hide the details' : 'Show the details'}</Text>
          </Pressable>
          {isOpen ? (
            <ScrollView horizontal className="rounded-xl bg-black/40 p-3">
              <Text selectable className="text-xs leading-5 text-muted">
                {report.log}
              </Text>
            </ScrollView>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

/** Problems from every friend's studio, newest first: who, what, when, the reason and the last lines. */
export default function OwnerScreen() {
  const queryClient = useQueryClient();
  const owner = useQuery({ queryKey: ['owner'], queryFn: isOwner, retry: 1 });
  const reports = useQuery({
    queryKey: ['owner-reports'],
    queryFn: listReports,
    enabled: owner.data === true,
    refetchInterval: 30_000,
  });

  let body: React.ReactNode;
  if (owner.isLoading) {
    body = (
      <View className="flex-row items-center gap-3">
        <ActivityIndicator color={palette.gold} />
        <Text variant="muted">Checking your account…</Text>
      </View>
    );
  } else if (owner.error) {
    body = (
      <Card className="gap-3">
        <Text>{errorMessage(owner.error)}</Text>
        <Button label="Sign in" variant="secondary" onPress={() => router.replace('/')} />
      </Card>
    );
  } else if (!owner.data) {
    body = <Unlock onUnlocked={() => void queryClient.invalidateQueries({ queryKey: ['owner'] })} />;
  } else if (reports.isLoading) {
    body = (
      <View className="flex-row items-center gap-3">
        <ActivityIndicator color={palette.gold} />
        <Text variant="muted">Loading reports…</Text>
      </View>
    );
  } else if (reports.error) {
    body = (
      <Card className="gap-3">
        <Text>{errorMessage(reports.error)}</Text>
        <Button label="Try again" variant="secondary" onPress={() => void reports.refetch()} />
      </Card>
    );
  } else if (!reports.data?.length) {
    body = (
      <Card>
        <Text variant="muted">
          No studio has stopped since reports began. New ones appear here and in your Telegram.
        </Text>
      </Card>
    );
  } else {
    body = reports.data.map((report) => <ReportCard key={report.id} report={report} />);
  }

  return (
    <Screen header={<Header title="Studio problems" />}>
      <Appear>
        <View className="gap-3">{body}</View>
      </Appear>
    </Screen>
  );
}
