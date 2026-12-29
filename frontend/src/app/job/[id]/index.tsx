import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import {
  Ban,
  Check,
  Copy,
  Crosshair,
  Download,
  Link2Off,
  Play,
  Send,
  Square,
  Trash2,
} from 'lucide-react-native';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { Header } from '@/components/layout/Header';
import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { StatusPill } from '@/components/ui/StatusPill';
import { Text } from '@/components/ui/Text';
import { deleteJob } from '@/features/account/account.api';
import { latestRecapRun } from '@/features/github/github.api';
import { isAiAllowanceStop, nextAiRefill } from '@/features/jobs/ai-refill';
import { downloadName, storageName, VIDEO_LABELS, videosOf, type VideoKind } from '@/features/jobs/downloads';
import { saveVideo, SaveVideoError } from '@/features/jobs/save-video';
import { explainStop } from '@/features/jobs/stop-reason';
import { blockMovie } from '@/features/jobs/blocklist';
import { resumeJob, stopJob, storage } from '@/features/jobs/jobs.api';
import { stageLabel, stageTone } from '@/features/jobs/components/JobCard';
import { useJobsStore } from '@/features/jobs/jobs.store';
import type { RecapResult, Stage } from '@/features/jobs/jobs.types';
import { useJobStatus } from '@/features/jobs/use-job-status';
import { PostSheet } from '@/features/posting/components/PostSheet';
import { caption } from '@/features/posting/platforms';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';
import { downloadUrl } from '@/features/storage/b2.api';
import { StorageCard } from '@/features/storage/components/StorageCard';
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

// iPhone's browsers always ask before a download; the note says where the video goes.
const IS_IPHONE_WEB =
  Platform.OS === 'web' && typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);

/** Saves each finished video straight to the device, named by its YouTube title. */
function Downloads({
  result,
  movieTitle,
  jobId,
  recaps,
}: {
  result: RecapResult;
  movieTitle: string;
  jobId: string;
  recaps: number;
}) {
  const [busy, setBusy] = useState<VideoKind | null>(null);
  const [progress, setProgress] = useState(0);
  const [note, setNote] = useState<{ text: string; isError: boolean } | null>(null);

  const download = async (kind: VideoKind) => {
    setBusy(kind);
    setProgress(0);
    setNote(null);
    try {
      const url = await downloadUrl(
        await storage(),
        storageName(jobId, result.number, kind),
        downloadName(result, movieTitle, recaps, kind),
      );
      const outcome = await saveVideo(url, downloadName(result, movieTitle, recaps, kind), setProgress);
      setNote(
        outcome === 'saved'
          ? {
              text: `Saved: ${VIDEO_LABELS[kind]} is in the Recapsom folder (and the Recapsom album in your gallery).`,
              isError: false,
            }
          : IS_IPHONE_WEB
            ? { text: 'Tap “Download” on iPhone’s question. It saves to Files → Downloads.', isError: false }
            : null,
      );
    } catch (error) {
      setNote({
        text:
          error instanceof SaveVideoError
            ? error.message
            : 'The download couldn’t finish just now. Try again in a minute.',
        isError: true,
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <View className="gap-2">
      <Text variant="label">Download</Text>
      <View className="flex-row flex-wrap gap-2">
        {videosOf(result).map((kind) => (
          <Button
            key={kind}
            label={busy === kind && progress > 0 ? `${Math.round(progress * 100)}%` : VIDEO_LABELS[kind]}
            variant="secondary"
            icon={Download}
            className="min-w-[30%] flex-1"
            loading={busy === kind && progress === 0}
            disabled={busy !== null}
            onPress={() => void download(kind)}
          />
        ))}
      </View>
      {note ? (
        <Text className={`text-sm ${note.isError ? 'text-danger' : 'text-muted'}`}>{note.text}</Text>
      ) : null}
    </View>
  );
}

function ResultCard({
  result,
  movieTitle,
  jobId,
  recaps,
}: {
  result: RecapResult;
  movieTitle: string;
  jobId: string;
  recaps: number;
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
      <Downloads result={result} movieTitle={movieTitle} jobId={jobId} recaps={recaps} />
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
  // Set once the studio has really taken the recap; only then can the person safely close the app.
  const [isAccepted, setAccepted] = useState(false);
  const isWorking = stage === 'starting' || stage === 'studying' || stage === 'making';
  // The engine writes its own progress, so a run stopped from outside (by the person, or a crash) leaves
  // the last stage showing. While it shows working, the studio's run is checked too.
  const studioRun = useQuery({
    queryKey: ['studio-run-ended', id],
    queryFn: async () => {
      const values = await loadValues();
      const repo = parseRepo(values.githubRepo ?? '');
      if (!repo || !values.githubToken || !job) return null;
      return latestRecapRun(values.githubToken, repo, job.createdAt, id);
    },
    enabled: isWorking && Boolean(job),
    refetchInterval: 60_000,
  });
  const endedRun =
    isWorking && studioRun.data?.status === 'completed' && studioRun.data.conclusion !== 'success'
      ? studioRun.data
      : null;
  const isRunning = (isWorking && !endedRun) || (stage === 'queued' && isAccepted);

  return (
    <Screen header={<Header title={job?.title ?? 'Recap'} />} footer={<DeleteRecap id={id} />}>
      <Appear>
        <Card className="gap-5">
          <StatusPill
            label={stageLabel(endedRun ? 'failed' : data?.stage, data?.recap, data?.of)}
            tone={stageTone(endedRun ? 'failed' : data?.stage)}
          />
          {stage === 'failed' || endedRun ? (
            <StoppedJob
              id={id}
              reason={
                stage === 'failed'
                  ? data?.reason
                  : endedRun?.conclusion === 'cancelled'
                    ? 'you stopped this recap. Nothing more is being used.'
                    : explainStop(endedRun?.reason ?? '')
              }
              stoppedAt={data?.updated ? data.updated * 1000 : undefined}
              onResumed={() => {
                void refetch();
                void studioRun.refetch();
              }}
            />
          ) : (
            <Progress stage={stage} />
          )}
          {isRunning && job ? (
            <StopRecap id={id} createdAt={job.createdAt} onStopped={() => void studioRun.refetch()} />
          ) : null}
          {stage === 'queued' && job ? (
            <StudioLive
              id={id}
              createdAt={job.createdAt}
              onRestarted={() => void refetch()}
              onAccepted={setAccepted}
            />
          ) : null}
          {isError ? <Button label="Try again" variant="secondary" onPress={() => void refetch()} /> : null}
          {isRunning ? (
            <Text variant="muted">
              It’s running in your studio now, so you can close the app. Finished recaps wait here (and arrive
              on Telegram if you set it up).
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
          />
        </Appear>
      ))}
    </Screen>
  );
}

const REFILL_TIME = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });

/** Stops a running recap after one confirm, so it uses no more of today's allowance. */
function StopRecap({ id, createdAt, onStopped }: { id: string; createdAt: number; onStopped: () => void }) {
  const [state, setState] = useState<'idle' | 'confirming' | 'stopping'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  const stop = async () => {
    setState('stopping');
    setMessage(null);
    try {
      const stopped = await stopJob(id, createdAt);
      if (!stopped) setMessage('It had already finished or stopped.');
      // GitHub takes a few seconds to wind the run down before it shows as stopped.
      setTimeout(onStopped, 8_000);
      onStopped();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setState('idle');
    }
  };

  return (
    <View className="gap-2">
      {state === 'confirming' ? (
        <View className="gap-3">
          <Text>Stop this recap? Whatever it already finished is kept, and you can resume it later.</Text>
          <View className="flex-row gap-3">
            <Button
              label="Keep going"
              variant="secondary"
              className="flex-1"
              onPress={() => setState('idle')}
            />
            <Button label="Stop" variant="danger" className="flex-1" onPress={() => void stop()} />
          </View>
        </View>
      ) : (
        <Button
          label="Stop this recap"
          variant="secondary"
          icon={Square}
          loading={state === 'stopping'}
          onPress={() => setState('confirming')}
        />
      )}
      {message ? <Text className="text-sm text-muted">{message}</Text> : null}
    </View>
  );
}

/** Why a job stopped, in plain words, with the way forward: free up storage when that is the cause, then resume. */
function StoppedJob({
  id,
  reason,
  stoppedAt,
  onResumed,
}: {
  id: string;
  reason?: string;
  stoppedAt?: number;
  onResumed: () => void;
}) {
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const text = reason ? reason.charAt(0).toUpperCase() + reason.slice(1) : 'The job stopped.';
  const isStorageFull = /storage is full/i.test(reason ?? '');
  // Out of AI allowance: resuming before it refills would only stop again, so the button waits for it.
  const refillAt = isAiAllowanceStop(reason) ? nextAiRefill(stoppedAt ?? now) : null;
  const isWaiting = refillAt !== null && now < refillAt;
  useEffect(() => {
    if (!isWaiting) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [isWaiting]);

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
      {isStorageFull ? <StorageCard /> : null}
      {error ? <Text className="text-sm text-danger">{error}</Text> : null}
      <Button
        label={isWaiting ? `Resume after ${REFILL_TIME.format(refillAt)}` : 'Resume'}
        onPress={() => void resume()}
        loading={isBusy}
        disabled={isWaiting}
      />
      <Text variant="muted">Recaps already finished are kept; it continues with the rest.</Text>
    </View>
  );
}

// After this long with no run at all, GitHub never received the start.
const NO_RUN_GRACE_MS = 3 * 60_000;

/** While a recap hasn't started: what GitHub is doing with it right now, checked every few seconds. */
function StudioLive({
  id,
  createdAt,
  onRestarted,
  onAccepted,
}: {
  id: string;
  createdAt: number;
  onRestarted: () => void;
  /** Told whether the studio has taken the recap (in line or running), so closing the app is safe. */
  onAccepted: (isAccepted: boolean) => void;
}) {
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data, refetch } = useQuery({
    queryKey: ['studio-run', id, createdAt],
    refetchInterval: 10_000,
    queryFn: async () => {
      const values = await loadValues();
      const repo = parseRepo(values.githubRepo);
      if (!repo || !values.githubToken) return { repo: null, run: undefined, checkedAt: Date.now() };
      // undefined: GitHub didn't answer; null: no run yet.
      const run = await latestRecapRun(values.githubToken, repo, createdAt, id).catch(() => undefined);
      return { repo, run, checkedAt: Date.now() };
    },
  });
  const runStatus = data?.run?.status;
  useEffect(() => {
    onAccepted(['queued', 'waiting', 'pending', 'in_progress'].includes(runStatus ?? ''));
  }, [runStatus, onAccepted]);
  if (!data) return <Text variant="muted">Checking…</Text>;

  const { run } = data;
  const isStopped = run?.status === 'completed' && run.conclusion !== 'success';
  const isMissing = run === null && data.checkedAt - createdAt > NO_RUN_GRACE_MS;

  let message: string;
  let tone: 'gold' | 'danger' | 'muted' = 'gold';
  if (run === undefined) {
    message = 'Checking again in a moment…';
    tone = 'muted';
  } else if (run === null) {
    message = isMissing
      ? 'This recap didn’t start. Tap Start again.'
      : 'Sent. Waiting for it to start, usually under a minute…';
    if (isMissing) tone = 'danger';
  } else if (run.status === 'queued' || run.status === 'waiting' || run.status === 'pending') {
    message = 'In line. It starts in a moment…';
  } else if (run.status === 'in_progress') {
    message =
      run.step === 'Make recaps'
        ? 'Starting. Getting everything ready takes 1 to 3 minutes…'
        : 'Getting ready…';
  } else if (isStopped) {
    message = explainStop(run.reason ?? '');
    tone = 'danger';
  } else {
    message = 'Started. The first step appears here shortly…';
  }

  const restart = async () => {
    setBusy(true);
    setError(null);
    try {
      await resumeJob(id);
      onRestarted();
      void refetch();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="gap-3">
      <Text className={tone === 'danger' ? 'text-danger' : tone === 'gold' ? 'text-gold' : 'text-muted'}>
        {message}
      </Text>
      {error ? <Text className="text-sm text-danger">{error}</Text> : null}
      {isStopped || isMissing ? (
        <Button label="Start again" onPress={() => void restart()} loading={isBusy} />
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
      <Text className="text-sm text-danger">
        Delete this recap from your list? This can't be undone. Its videos stay in your storage until you free
        it up.
      </Text>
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
