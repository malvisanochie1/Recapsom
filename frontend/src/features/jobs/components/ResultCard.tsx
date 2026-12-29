import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import Ban from 'lucide-react-native/icons/ban';
import Copy from 'lucide-react-native/icons/copy';
import Crosshair from 'lucide-react-native/icons/crosshair';
import Link2Off from 'lucide-react-native/icons/link-horizontal-off';
import Play from 'lucide-react-native/icons/play';
import RefreshCw from 'lucide-react-native/icons/refresh-cw';
import Send from 'lucide-react-native/icons/send';
import { useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { StatusPill } from '@/components/ui/StatusPill';
import { Text } from '@/components/ui/Text';
import { saveJob } from '@/features/account/account.api';
import { PostSheet } from '@/features/posting/components/PostSheet';
import { caption } from '@/features/posting/platforms';
import { Problem } from '@/features/setup/components/Problem';
import { downloadUrl } from '@/features/storage/b2.api';
import { switchOffLink } from '@/features/storage/links';
import { storage } from '@/features/storage/session';

import { blockMovie } from '../blocklist';
import { remakeJob } from '../jobs.api';
import { useJobsStore } from '../jobs.store';
import type { RecapResult } from '../jobs.types';
import { goneText, isLinkFresh, keeping } from '../week';
import { Downloads } from './Downloads';

interface Props {
  result: RecapResult;
  movieTitle: string;
  jobId: string;
  recaps: number;
  /** When the recap last reported anything, in seconds. */
  updated: number | undefined;
  /** The movie is no longer stored either. */
  needsMovie?: boolean;
}

/** One finished recap: watch it, save it, post it, change its zooms. After its week only the texts are left. */
export function ResultCard({ result, movieTitle, jobId, recaps, updated, needsMovie }: Props) {
  const [isPosting, setPosting] = useState(false);
  const [isCopied, setCopied] = useState(false);
  const isGone = Boolean(result.deletedAt);
  const kept = keeping(result);
  const riskTone = { Low: 'success', Medium: 'progress', High: 'danger' } as const;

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
        <StatusPill label={`${result.riskLevel} risk`} tone={riskTone[result.riskLevel]} />
        {kept ? <StatusPill label={kept.label} tone={kept.isLastDay ? 'danger' : 'progress'} /> : null}
      </View>
      {isGone ? (
        <>
          <Text variant="muted">{goneText(result.deletedAt ?? 0)}</Text>
          <MakeAgain jobId={jobId} movieTitle={movieTitle} recaps={recaps} needsMovie={needsMovie} />
        </>
      ) : (
        <>
          <WatchLink result={result} jobId={jobId} updated={updated} />
          <Downloads result={result} movieTitle={movieTitle} jobId={jobId} recaps={recaps} />
        </>
      )}
      <Button label="Ready to post" variant="secondary" icon={Send} onPress={() => setPosting(true)} />
      {isGone ? null : (
        <Button
          label="Adjust zooms"
          variant="secondary"
          icon={Crosshair}
          onPress={() =>
            router.push({ pathname: '/job/[id]/zooms', params: { id: jobId, recap: String(result.number) } })
          }
        />
      )}
      <Button
        label={isCopied ? 'Caption copied' : 'Copy caption'}
        variant="ghost"
        icon={Copy}
        onPress={async () => {
          await Clipboard.setStringAsync(caption(result));
          setCopied(true);
        }}
      />
      <ReportClaim result={result} movieTitle={movieTitle} />
      <PostSheet result={result} jobId={jobId} isVisible={isPosting} onClose={() => setPosting(false)} />
    </Card>
  );
}

/** The same recap once more: right away when the movie can still be fetched, or by sending the movie again. */
function MakeAgain({ jobId, movieTitle, recaps, needsMovie }: Omit<Props, 'result' | 'updated'>) {
  const add = useJobsStore((s) => s.add);
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const make = async () => {
    if (needsMovie) {
      router.push({ pathname: '/new', params: { again: jobId } });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const entry = { id: await remakeJob(jobId), title: movieTitle, createdAt: Date.now(), recaps };
      add(entry);
      void saveJob(entry).catch(() => undefined);
      router.replace({ pathname: '/job/[id]', params: { id: entry.id } });
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="gap-3">
      <Button
        label="Make it again"
        variant="secondary"
        icon={RefreshCw}
        loading={isBusy}
        onPress={() => void make()}
      />
      <Problem error={error} />
    </View>
  );
}

/** Opens the private watch page, or the video itself once the page's week is over; it can also be switched off. */
function WatchLink({ result, jobId, updated }: Pick<Props, 'result' | 'jobId' | 'updated'>) {
  const [state, setState] = useState<'on' | 'confirming' | 'off'>('on');
  const [isOpening, setOpening] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const watch = async () => {
    setError(null);
    if (isLinkFresh(result, updated)) {
      await WebBrowser.openBrowserAsync(result.link);
      return;
    }
    setOpening(true);
    try {
      const preview = `out/${jobId}/recap-${result.number}/main-preview.mp4`;
      await WebBrowser.openBrowserAsync(await downloadUrl(await storage(), preview, result.title, 'play'));
    } catch (caught) {
      setError(caught);
    } finally {
      setOpening(false);
    }
  };

  const switchOff = async () => {
    setError(null);
    try {
      await switchOffLink(await storage(), result.linkCode ?? '');
      setState('off');
    } catch (caught) {
      setError(caught);
      setState('on');
    }
  };

  if (state === 'off') {
    return <Text variant="muted">This link is switched off. The videos are still in your storage.</Text>;
  }
  return (
    <View className="gap-3">
      <Button label="Watch" icon={Play} loading={isOpening} onPress={() => void watch()} />
      {state === 'confirming' ? (
        <>
          <Text variant="muted">Switch this link off? Anyone you sent it to will lose access.</Text>
          <View className="flex-row gap-3">
            <Button label="Cancel" variant="secondary" className="flex-1" onPress={() => setState('on')} />
            <Button label="Switch off" variant="danger" className="flex-1" onPress={() => void switchOff()} />
          </View>
        </>
      ) : result.linkCode ? (
        <Button
          label="Switch link off"
          variant="ghost"
          icon={Link2Off}
          onPress={() => setState('confirming')}
        />
      ) : null}
      <Problem error={error} />
    </View>
  );
}

/** Notes that a recap of this movie was claimed, so new ones warn first. */
function ReportClaim({ result, movieTitle }: Pick<Props, 'result' | 'movieTitle'>) {
  const [state, setState] = useState<'idle' | 'confirming' | 'saved'>('idle');
  const [error, setError] = useState<unknown>(null);

  const report = async () => {
    setError(null);
    try {
      await blockMovie(movieTitle, `Recap "${result.title}" was claimed`);
      setState('saved');
    } catch (caught) {
      setError(caught);
    }
  };

  if (state === 'saved') {
    return <Text variant="muted">Noted. Recapsom will warn you before using this movie again.</Text>;
  }
  if (state === 'idle') {
    return (
      <Button label="This got claimed" variant="ghost" icon={Ban} onPress={() => setState('confirming')} />
    );
  }
  return (
    <View className="gap-3">
      <Text variant="muted">Mark this movie as claimed? New jobs will warn you before using it again.</Text>
      <View className="flex-row gap-3">
        <Button label="Cancel" variant="secondary" className="flex-1" onPress={() => setState('idle')} />
        <Button label="Yes, mark it" variant="danger" className="flex-1" onPress={() => void report()} />
      </View>
      <Problem error={error} />
    </View>
  );
}
