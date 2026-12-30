import Check from 'lucide-react-native/icons/check';
import { View } from 'react-native';

import { Text } from '@/components/ui/Text';
import { cn } from '@/lib/cn';
import { palette } from '@/theme';

import type { Stage } from '../jobs.types';

// Each step says what is happening while it runs, and what was done once it is over.
const STAGES: { stage: Stage; label: string; doneLabel: string }[] = [
  { stage: 'starting', label: 'Getting the movie', doneLabel: 'Movie ready' },
  { stage: 'studying', label: 'Watching every shot and line', doneLabel: 'Every shot and line watched' },
  { stage: 'making', label: 'Writing, voicing and cutting', doneLabel: 'Written, voiced and cut' },
  { stage: 'done', label: 'Getting it ready to watch', doneLabel: 'Ready to watch and download' },
];
const ORDER: Stage[] = ['queued', 'starting', 'studying', 'making', 'done'];

/** The four stages of a recap, with what the studio is doing right now under the current one. */
export function RecapProgress({ stage, step }: { stage: Stage; step?: string }) {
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
            <View className="flex-1">
              <Text className={cn(isCurrent ? 'font-body-medium text-text' : 'text-muted')}>
                {isDone ? item.doneLabel : item.label}
              </Text>
              {isCurrent && step ? (
                <Text variant="muted" className="text-sm">
                  {`Now ${step}`}
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
