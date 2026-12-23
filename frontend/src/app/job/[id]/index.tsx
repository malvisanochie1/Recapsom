import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Ban, Check, Copy, Crosshair, Link2Off, Play, Send, Trash2 } from 'lucide-react-native';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Header } from '@/components/layout/Header';
import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { StatusPill } from '@/components/ui/StatusPill';
import { Text } from '@/components/ui/Text';
import { deleteJob } from '@/features/account/account.api';
import { latestRecapRun } from '@/features/github/github.api';
import { blockMovie } from '@/features/jobs/blocklist';
import { resumeJob, storage } from '@/features/jobs/jobs.api';
import { stageLabel, stageTone } from '@/features/jobs/components/JobCard';
import { useJobsStore } from '@/features/jobs/jobs.store';
import type { RecapResult, Stage } from '@/features/jobs/jobs.types';
import { useJobStatus } from '@/features/jobs/use-job-status';
import { PostSheet } from '@/features/posting/components/PostSheet';
import { caption } from '@/features/posting/platforms';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';
import { switchOffLink } from '@/features/storage/links';
import { errorMessage } from '@/lib/http';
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

function ResultCard({
  result,
  movieTitle,
  jobId,
}: {
  result: RecapResult;
  movieTitle: string;
  jobId: string;
}) {
  const [isPosting, setPosting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [claimState, setClaimState] = useState<'idle' | 'confirming' | 'saved'>('idle');
  const [linkState, setLinkState] = useState<'on' | 'confirming' | 'off'>('on');
  const [linkError, setLinkError] = useState<string | null>(null);

  const turnLinkOff = async () => {
    setLinkError(null);
    try {
      await switchOffLink(await storage(), result.linkCode ?? '');
      setLinkState('off');
    } catch (error) {
      setLinkError(errorMessage(error));
      setLinkState('on');
    }
  };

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
        {result.shortLength ? <StatusPill label={`Short ${result.shortLength}`} /> : null}
        <StatusPill
          label={`${result.riskLevel} risk`}
          tone={result.riskLevel === 'Low' ? 'success' : result.riskLevel === 'High' ? 'danger' : 'progress'}
        />
      </View>
      {linkState === 'off' ? (
        <Text variant="muted">This link is switched off. The videos are still in your storage.</Text>
      ) : (
        <Button label="Watch" icon={Play} onPress={() => void WebBrowser.openBrowserAsync(result.link)} />
      )}
      <Button label="Ready to post" variant="secondary" icon={Send} onPress={() => setPosting(true)} />
      <Button
        label="Adjust zooms"
        variant="secondary"
        icon={Crosshair}
        onPress={() =>
          router.push({ pathname: '/job/[id]/zooms', params: { id: jobId, recap: String(result.number) } })
        }
      />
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
      {result.linkCode && linkState !== 'off' ? (
        linkState === 'confirming' ? (
          <View className="gap-3">
            <Text variant="muted">Switch this link off? Anyone you sent it to will lose access.</Text>
            <View className="flex-row gap-3">
              <Button
                label="Cancel"
                variant="secondary"
                className="flex-1"
                onPress={() => setLinkState('on')}
              />
              <Button
                label="Switch off"
                variant="danger"
                className="flex-1"
                onPress={() => void turnLinkOff()}
              />
            </View>
          </View>
        ) : (
          <Button
            label="Switch link off"
            variant="ghost"
            icon={Link2Off}
            onPress={() => setLinkState('confirming')}
          />
        )
      ) : null}
      {linkError ? <Text className="text-sm text-danger">{linkError}</Text> : null}
      <PostSheet result={result} jobId={jobId} isVisible={isPosting} onClose={() => setPosting(false)} />
    </Card>
  );
}

export default function JobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const job = useJobsStore((s) => s.jobs.find((j) => j.id === id));
  const { data, isError, refetch } = useJobStatus(id, job?.createdAt, { watch: true });
  const stage = data?.stage ?? 'queued';

  return (
    <Screen header={<Header title={job?.title ?? 'Recap'} />} footer={<DeleteRecap id={id} />}>
      <Appear>
        <Card className="gap-5">
          <StatusPill label={stageLabel(data?.stage, data?.recap, data?.of)} tone={stageTone(data?.stage)} />
          {stage === 'failed' ? (
            <StoppedJob id={id} reason={data?.reason} onResumed={() => void refetch()} />
          ) : (
            <Progress stage={stage} />
          )}
          {stage === 'queued' && job ? (
            <NotStarted id={id} createdAt={job.createdAt} onRestarted={() => void refetch()} />
          ) : null}
          {isError ? <Button label="Try again" variant="secondary" onPress={() => void refetch()} /> : null}
          {stage !== 'done' && stage !== 'failed' ? (
            <Text variant="muted">
              This runs on GitHub, not your phone. You can close the app: finished recaps wait here (and
              arrive on Telegram if you set it up).
            </Text>
          ) : null}
        </Card>
      </Appear>
      {(data?.results ?? []).map((result, index) => (
        <Appear key={result.number} step={index + 1}>
          <ResultCard result={result} movieTitle={job?.title ?? ''} jobId={id} />
        </Appear>
      ))}
    </Screen>
  );
}

/** Why a job stopped, in plain words, with the way forward: free up storage when that is the cause, then resume. */
function StoppedJob({ id, reason, onResumed }: { id: string; reason?: string; onResumed: () => void }) {
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = reason ? reason.charAt(0).toUpperCase() + reason.slice(1) : 'The job stopped.';
  const isStorageFull = /storage is full/i.test(reason ?? '');

  const resume = async () => {
    setBusy(true);
    setError(null);
    try {
      await resumeJob(id);
      onResumed();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="gap-3">
      <Text className="text-danger">{text}</Text>
      {isStorageFull ? (
        <Button label="Free up storage" variant="secondary" onPress={() => router.push('/(tabs)/settings')} />
      ) : null}
      {error ? <Text className="text-sm text-danger">{error}</Text> : null}
      <Button label="Resume" onPress={() => void resume()} loading={isBusy} />
      <Text variant="muted">Recaps already finished are kept; it continues with the rest.</Text>
    </View>
  );
}

// GitHub normally picks a job up within a few minutes; after this long, something is in the way.
const START_GRACE_MS = 8 * 60_000;

/** When a recap still hasn't started after a while: what GitHub says happened, and a way forward. */
function NotStarted({
  id,
  createdAt,
  onRestarted,
}: {
  id: string;
  createdAt: number;
  onRestarted: () => void;
}) {
  // Re-checked on a timer: the page doesn't redraw while the status stays the same.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const isLate = now - createdAt > START_GRACE_MS;
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data } = useQuery({
    queryKey: ['studio-run', id],
    enabled: isLate,
    refetchInterval: 60_000,
    queryFn: async () => {
      const values = await loadValues();
      const repo = parseRepo(values.githubRepo);
      if (!repo || !values.githubToken) return { repo: null, run: null };
      // If GitHub can't be asked, say so plainly and still offer the way forward.
      const run = await latestRecapRun(values.githubToken, repo, createdAt).catch(() => undefined);
      return { repo, run };
    },
  });
  if (!isLate || !data) return null;

  const { run, repo } = data;
  const actions = repo ? `https://github.com/${repo.owner}/${repo.name}/actions` : null;
  const message =
    run === undefined
      ? 'This recap hasn’t started yet and GitHub didn’t answer the check. Open Actions on GitHub to see it, or start it again.'
      : !run
        ? 'GitHub never started this recap. On a new GitHub account, Actions can be switched off at first: open your studio’s Actions page, tap the green button to enable it if you see one, then start again.'
        : run.status === 'completed'
          ? 'It stopped on GitHub before it could begin. Start again; if it stops again, open the details and send me a screenshot.'
          : 'GitHub has it in line and will start it soon. Nothing to do yet.';

  const restart = async () => {
    setBusy(true);
    setError(null);
    try {
      await resumeJob(id);
      onRestarted();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="gap-3">
      <Text className={run && run.status !== 'completed' ? 'text-gold' : 'text-danger'}>{message}</Text>
      {error ? <Text className="text-sm text-danger">{error}</Text> : null}
      {!run || run.status === 'completed' ? (
        <>
          {actions ? (
            <Button
              label={run ? 'Open the details' : 'Open Actions on GitHub'}
              variant="secondary"
              onPress={() => void WebBrowser.openBrowserAsync(run?.url ?? actions)}
            />
          ) : null}
          <Button label="Start again" onPress={() => void restart()} loading={isBusy} />
        </>
      ) : null}
    </View>
  );
}

/** Removes the recap from the list on every phone. Finished videos already saved elsewhere are not touched. */
function DeleteRecap({ id }: { id: string }) {
  const remove = useJobsStore((s) => s.remove);
  const [isAsking, setAsking] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteJob(id);
      remove(id);
      router.replace('/(tabs)');
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  };

  if (!isAsking) {
    return (
      <Button label="Delete this recap" variant="secondary" icon={Trash2} onPress={() => setAsking(true)} />
    );
  }
  return (
    <View className="gap-3">
      <Text className="text-sm text-danger">Delete this recap from your list? This can't be undone.</Text>
      {error ? <Text className="text-sm text-danger">{error}</Text> : null}
      <View className="flex-row gap-3">
        <View className="flex-1">
          <Button label="Cancel" variant="secondary" onPress={() => setAsking(false)} />
        </View>
        <View className="flex-1">
          <Button label="Delete" onPress={() => void confirm()} loading={isBusy} />
        </View>
      </View>
    </View>
  );
}
