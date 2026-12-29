import { router } from 'expo-router';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import { View } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { StatusPill, type Tone } from '@/components/ui/StatusPill';
import { Text } from '@/components/ui/Text';
import { palette } from '@/theme';

import type { JobEntry } from '../jobs.store';
import { STAGE_LABELS, type Stage } from '../jobs.types';
import type { ListedStatus } from '../use-job-status';

export function stageTone(stage: Stage | undefined): Tone {
  if (stage === 'done') return 'success';
  if (stage === 'failed') return 'danger';
  if (!stage || stage === 'queued') return 'neutral';
  return 'progress';
}

export function stageLabel(stage: Stage | undefined, recap?: number | null, of?: number | null): string {
  if (!stage) return 'Checking…';
  if (stage === 'making' && recap && of) return `Making recap ${recap} of ${of}`;
  return STAGE_LABELS[stage];
}

/** One recap in the list. `status` is missing while it is being read, and 'unknown' when it couldn't be. */
export function JobCard({ job, status }: { job: JobEntry; status: ListedStatus | undefined }) {
  const isUnknown = status === 'unknown';
  const known = isUnknown ? undefined : status;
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
          label={isUnknown ? 'Can’t check right now' : stageLabel(known?.stage, known?.recap, known?.of)}
          tone={stageTone(known?.stage)}
        />
      </View>
      <ChevronRight size={20} color={palette.faint} />
    </PressableScale>
  );
}
