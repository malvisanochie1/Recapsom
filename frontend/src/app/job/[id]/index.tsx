import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';

import { Header } from '@/components/layout/Header';
import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { StatusPill } from '@/components/ui/StatusPill';
import { Text } from '@/components/ui/Text';
import { useSignInGuard } from '@/features/account/use-sign-in-guard';
import { latestRecapRun } from '@/features/github/github.api';
import { DeleteRecap } from '@/features/jobs/components/DeleteRecap';
import { stageLabel, stageTone } from '@/features/jobs/components/JobCard';
import { RecapProgress } from '@/features/jobs/components/RecapProgress';
import { ResultCard } from '@/features/jobs/components/ResultCard';
import { StoppedRecap } from '@/features/jobs/components/StoppedRecap';
import { StopRecap } from '@/features/jobs/components/StopRecap';
import { StudioLive } from '@/features/jobs/components/StudioLive';
import { useJobsStore } from '@/features/jobs/jobs.store';
import { isOver } from '@/features/jobs/jobs.types';
import { explainRun, explainStop, type Stop } from '@/features/jobs/stop-reason';
import { useJobStatus } from '@/features/jobs/use-job-status';
import { Problem } from '@/features/setup/components/Problem';
import { myStudio } from '@/features/setup/studio';

// After this long with no run at all, GitHub never received the start.
const NO_RUN_GRACE_MS = 3 * 60_000;
// This device's clock and GitHub's can differ by a little.
const CLOCKS_APART_MS = 2 * 60_000;
const STOPPED_BY_HAND: Stop = {
  text: 'You stopped this recap. Nothing more is being used.',
  step: null,
  isStorageFull: false,
};
const NEVER_STARTED: Stop = {
  text: 'This recap didn’t start. Tap Resume to send it again.',
  step: null,
  isStorageFull: false,
};

export default function JobScreen() {
  useSignInGuard();
  const { id } = useLocalSearchParams<{ id: string }>();
  const job = useJobsStore((s) => s.jobs.find((one) => one.id === id));
  const note = useJobsStore((s) => s.note);
  const { data, error, isPending, refetch } = useJobStatus(id);
  const stage = data?.stage ?? 'queued';
  const isKnown = !isPending || Boolean(data);

  // The studio's program reports its own progress, so a run stopped from outside (by the person, or a crash) leaves the
  // last stage showing. Until the recap is over, the run itself is looked at too.
  const studio = useQuery({
    queryKey: ['studio-run', id],
    queryFn: async () => {
      const { token, repo } = await myStudio();
      return { run: await latestRecapRun(token, repo, id), at: Date.now() };
    },
    enabled: isKnown && stage !== 'done',
    refetchInterval: isOver(stage) ? false : stage === 'queued' ? 10_000 : 60_000,
  });
  const sentAt = job?.resentAt ?? job?.createdAt ?? 0;
  // Just sent again: until GitHub lists the new run, the one it lists is the run that stopped.
  const listed = studio.data?.run;
  const run = listed && job?.resentAt && listed.createdAt < job.resentAt - CLOCKS_APART_MS ? null : listed;
  const hasRunEnded = run?.status === 'completed' && run.conclusion !== 'success';
  const isInStudio = Boolean(run) && run?.status !== 'completed';
  const isMissing = run === null && (studio.data?.at ?? 0) - sentAt > NO_RUN_GRACE_MS;

  let stop: Stop | null = null;
  if (stage === 'failed' && !isInStudio) stop = explainStop(data?.reason, data?.fix);
  else if (!isOver(stage) && hasRunEnded) {
    stop = run.conclusion === 'cancelled' ? STOPPED_BY_HAND : explainRun(run.reason ?? '');
  } else if (stage === 'queued' && isMissing) stop = NEVER_STARTED;
  const isWaiting = !stop && (stage === 'queued' || stage === 'failed');
  const shown = stop ? 'failed' : isWaiting && data ? 'queued' : data?.stage;

  return (
    <Screen header={<Header title={job?.title ?? 'Recap'} />} footer={<DeleteRecap id={id} />}>
      <Appear>
        <Card className="gap-5">
          <StatusPill label={stageLabel(shown, data?.recap, data?.of)} tone={stageTone(shown)} />
          {stop ? (
            <StoppedRecap
              id={id}
              stop={stop}
              stoppedAt={data?.updated ? data.updated * 1000 : undefined}
              needsMovie={data?.movieDeleted}
              onResumed={() => {
                note(id, { ended: undefined, resentOver: data?.updated, resentAt: Date.now() });
                void refetch();
                void studio.refetch();
              }}
            />
          ) : (
            <RecapProgress stage={isWaiting ? 'queued' : stage} step={data?.step} />
          )}
          {isWaiting && isKnown ? <StudioLive run={run} /> : null}
          {!stop && isInStudio ? <StopRecap id={id} onStopped={() => void studio.refetch()} /> : null}
          {error && !data ? (
            <>
              <Problem error={error} />
              <Button label="Try again" variant="secondary" onPress={() => void refetch()} />
            </>
          ) : null}
          {!stop && isInStudio ? (
            <Text variant="muted">
              It’s in your studio now, so you can close the app. Finished recaps wait here (and arrive on
              Telegram if you set it up).
            </Text>
          ) : null}
        </Card>
      </Appear>
      {(data?.results ?? []).map((result, index) => (
        <Appear key={result.number} step={index + 1}>
          <ResultCard
            result={result}
            movieTitle={job?.title ?? ''}
            jobId={id}
            recaps={job?.recaps ?? data?.results?.length ?? 1}
            updated={data?.updated}
            needsMovie={data?.movieDeleted}
          />
        </Appear>
      ))}
    </Screen>
  );
}
