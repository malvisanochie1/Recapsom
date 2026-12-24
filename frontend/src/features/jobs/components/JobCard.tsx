import { router } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { View } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { StatusPill, type Tone } from '@/components/ui/StatusPill';
import { Text } from '@/components/ui/Text';
import { palette } from '@/theme';

import type { JobEntry } from '../jobs.store';
import { STAGE_LABELS, type Stage } from '../jobs.types';
import { useJobStatus } from '../use-job-status';

export function stageTone(stage: Stage | undefined): Tone {
  if (stage === 'done') return 'success';
  if (stage === 'failed') return 'danger';
  if (!stage || stage === 'queued') return 'neutral';
  return 'progress';
}

export function stageLabel(stage: Stage | undefined, recap?: number, of?: number): string {
  if (!stage) return 'Checking…';
  if (stage === 'making' && recap && of) return `Making recap ${recap} of ${of}`;
  return STAGE_LABELS[stage];
}

export function JobCard({ job }: { job: JobEntry }) {
  const { data, isError } = useJobStatus(job.id, job.createdAt, { watch: false });
  const date = new Date(job.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return (
    <PressableScale
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/job/[id]', params: { id: job.id } })}
      className="flex-row items-center gap-4 rounded-3xl border border-line bg-surface p-5"
    >
      <View className="flex-1 gap-2">
        <Text className="font-body-semibold text-lg" numberOfLines={1}>
          {job.title}
        </Text>
        <Text variant="muted">
          {date} · {job.recaps} {job.recaps === 1 ? 'recap' : 'recaps'}
        </Text>
        <StatusPill
          label={isError && !data ? 'Couldn’t check, open to retry' : stageLabel(data?.stage, data?.recap, data?.of)}
          tone={isError && !data ? 'danger' : stageTone(data?.stage)}
        />
      </View>
      <ChevronRight size={20} color={palette.faint} />
    </PressableScale>
  );
}
