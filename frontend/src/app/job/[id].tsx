import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Ban, Check, Copy, Play, Send } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { Header } from '@/components/layout/Header';
import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { StatusPill } from '@/components/ui/StatusPill';
import { Text } from '@/components/ui/Text';
import { blockMovie } from '@/features/jobs/blocklist';
import { stageLabel, stageTone } from '@/features/jobs/components/JobCard';
import { useJobsStore } from '@/features/jobs/jobs.store';
import type { RecapResult, Stage } from '@/features/jobs/jobs.types';
import { useJobStatus } from '@/features/jobs/use-job-status';
import { PostSheet } from '@/features/posting/components/PostSheet';
import { caption } from '@/features/posting/platforms';
import { cn } from '@/lib/cn';
import { palette } from '@/theme';

const STAGES: { stage: Stage; label: string }[] = [
  { stage: 'starting', label: 'Getting the movie' },
  { stage: 'studying', label: 'Watching every shot and line' },
  { stage: 'making', label: 'Writing, voicing and cutting' },
  { stage: 'done', label: 'Links sent to your Telegram' },
];
const ORDER: Stage[] = ['queued', 'starting', 'studying', 'making', 'done'];

function Progress({ stage }: { stage: Stage }) {
  const position = ORDER.indexOf(stage);
  return (
    <View className="gap-4">
      {STAGES.map((item) => {
        const index = ORDER.indexOf(item.stage);
        const isDone = position > index || stage === 'done';
        const isCurrent = position === index && stage !== 'done';
        return (
          <View key={item.stage} className="flex-row items-center gap-3">
            <View
              className={cn(
                'h-7 w-7 items-center justify-center rounded-full',
                isDone ? 'bg-success/15' : isCurrent ? 'bg-gold/15' : 'bg-raised',
              )}
            >
              {isDone ? (
                <Check size={15} color={palette.success} strokeWidth={2.6} />
              ) : (
                <View className={cn('h-2 w-2 rounded-full', isCurrent ? 'bg-gold' : 'bg-faint')} />
              )}
            </View>
            <Text className={cn(isCurrent ? 'font-body-medium text-text' : 'text-muted')}>{item.label}</Text>
          </View>
        );
      })}
    </View>
  );
}

function ResultCard({ result, movieTitle }: { result: RecapResult; movieTitle: string }) {
  const [isPosting, setPosting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [claimState, setClaimState] = useState<'idle' | 'confirming' | 'saved'>('idle');

  const reportClaim = async () => {
    await blockMovie(movieTitle, `Recap "${result.title}" was claimed`);
    setClaimState('saved');
  };
  return (
    <Card className="gap-4">
      <View className="gap-1">
        <Text variant="label">Recap {result.number}</Text>
        <Text variant="title">{result.title}</Text>
        <Text variant="muted">{result.lesson}</Text>
      </View>
      <View className="flex-row flex-wrap gap-2">
        <StatusPill label={`Full ${result.fullLength}`} />
        <StatusPill label={`Teaser ${result.shortLength}`} />
        <StatusPill
          label={`${result.riskLevel} risk`}
          tone={result.riskLevel === 'Low' ? 'success' : result.riskLevel === 'High' ? 'danger' : 'progress'}
        />
      </View>
      <Button label="Watch" icon={Play} onPress={() => void WebBrowser.openBrowserAsync(result.link)} />
      <Button label="Post everywhere" variant="secondary" icon={Send} onPress={() => setPosting(true)} />
      <Button
        label={copied ? 'Caption copied' : 'Copy caption'}
        variant="ghost"
        icon={Copy}
        onPress={async () => {
          await Clipboard.setStringAsync(caption(result));
          setCopied(true);
        }}
      />
      {claimState === 'saved' ? (
        <Text variant="muted">Noted. Recapsom will warn you before using this movie again.</Text>
      ) : claimState === 'confirming' ? (
        <View className="gap-3">
          <Text variant="muted">
            Mark this movie as claimed? New jobs will warn you before using it again.
          </Text>
          <View className="flex-row gap-3">
            <Button
              label="Cancel"
              variant="secondary"
              className="flex-1"
              onPress={() => setClaimState('idle')}
            />
            <Button
              label="Yes, mark it"
              variant="danger"
              className="flex-1"
              onPress={() => void reportClaim()}
            />
          </View>
        </View>
      ) : (
        <Button
          label="This got claimed"
          variant="ghost"
          icon={Ban}
          onPress={() => setClaimState('confirming')}
        />
      )}
      <PostSheet result={result} isVisible={isPosting} onClose={() => setPosting(false)} />
    </Card>
  );
}

export default function JobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const job = useJobsStore((s) => s.jobs.find((j) => j.id === id));
  const { data, isError, refetch } = useJobStatus(id);
  const stage = data?.stage ?? 'queued';

  return (
    <Screen header={<Header title={job?.title ?? 'Recap'} />}>
      <Appear>
        <Card className="gap-5">
          <StatusPill label={stageLabel(data?.stage, data?.recap, data?.of)} tone={stageTone(data?.stage)} />
          {stage === 'failed' ? (
            <Text className="text-danger">
              {data?.reason ?? 'The job stopped.'} Start it again to resume.
            </Text>
          ) : (
            <Progress stage={stage} />
          )}
          {isError ? <Button label="Try again" variant="secondary" onPress={() => void refetch()} /> : null}
          {stage !== 'done' && stage !== 'failed' ? (
            <Text variant="muted">
              This runs on GitHub, not your phone. You can close the app; each link also arrives on Telegram.
            </Text>
          ) : null}
        </Card>
      </Appear>
      {(data?.results ?? []).map((result, index) => (
        <Appear key={result.number} step={index + 1}>
          <ResultCard result={result} movieTitle={job?.title ?? ''} />
        </Appear>
      ))}
    </Screen>
  );
}
