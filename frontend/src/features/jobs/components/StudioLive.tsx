import type { StudioRun } from '@/features/github/github.api';
import { Text } from '@/components/ui/Text';

/** While a recap hasn't reported anything yet: what GitHub is doing with it right now. */
export function StudioLive({ run }: { run: StudioRun | null | undefined }) {
  return <Text className={run ? 'text-gold' : 'text-muted'}>{describe(run)}</Text>;
}

function describe(run: StudioRun | null | undefined): string {
  if (run === undefined) return 'Checking…';
  if (run === null) return 'Sent. Waiting for it to start, usually under a minute…';
  if (run.status === 'in_progress') {
    return run.step === 'Make recaps'
      ? 'Starting. Getting everything ready takes 1 to 3 minutes…'
      : 'Getting ready…';
  }
  if (run.status === 'completed') return 'Started. The first step appears here shortly…';
  if (!run.ahead) return 'In line. It starts in a moment…';
  return `In line, after ${run.ahead === 1 ? 'the recap' : `${run.ahead} recaps`} before it. It starts by itself.`;
}
