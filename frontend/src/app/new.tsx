import * as DocumentPicker from 'expo-document-picker';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import Film from 'lucide-react-native/icons/film';
import Link2 from 'lucide-react-native/icons/link-horizontal';
import Play from 'lucide-react-native/icons/play';
import { useCallback, useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { Header } from '@/components/layout/Header';
import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Choice } from '@/components/ui/Choice';
import { Stepper } from '@/components/ui/Stepper';
import { Input } from '@/components/ui/Input';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { Text } from '@/components/ui/Text';
import { findBlocked, loadBlocklist } from '@/features/jobs/blocklist';
import {
  createJob,
  loadSettings,
  newUploadName,
  type JobSettings,
  type MovieSource,
} from '@/features/jobs/jobs.api';
import { VoicePreview } from '@/features/jobs/components/VoicePreview';
import { saveJob } from '@/features/account/account.api';
import { useSignInGuard } from '@/features/account/use-sign-in-guard';
import { useJobsStore } from '@/features/jobs/jobs.store';
import {
  DEFAULT_MINUTES,
  MAX_MINUTES,
  MIN_MINUTES,
  MAX_SPEED,
  MIN_SPEED,
  SPEED_STEP,
  DEFAULT_LANGUAGE,
  firstVoice,
  LANGUAGES,
  pickGiven,
  speedFor,
  startingSpeed,
  voicesFor,
  type Language,
  type Voice,
} from '@/features/jobs/narration';
import { MOST_RECAPS, mostRecaps } from '@/features/jobs/run-time';
import { checkRepoAccess } from '@/features/github/github.api';
import { KeysNeeded } from '@/features/setup/components/KeysNeeded';
import { openStudio } from '@/features/setup/studio';
import { Problem } from '@/features/setup/components/Problem';
import { missingFor } from '@/features/setup/needs';
import type { Step } from '@/features/setup/steps';
import { retryStorage, storage } from '@/features/storage/session';
import { uploadMovie, validateMovie } from '@/features/storage/upload';

type SourceKind = 'file' | 'link';

// Sites whose links open a web page around the video, never the file itself.
const PAGE_SITES =
  /(^|\.)(youtube\.com|youtu\.be|tiktok\.com|facebook\.com|fb\.watch|instagram\.com|x\.com|twitter\.com|netflix\.com|primevideo\.com)$/i;

function isPageLink(url: string): boolean {
  try {
    return PAGE_SITES.test(new URL(url).hostname);
  } catch {
    return true;
  }
}

function storyNote(minutes: number, speed: number | null): string {
  if (speed === null) return " The story is written to fit each voice's speed.";
  if (speed === 1) return '';
  const story = Math.round(minutes * speed * 10) / 10;
  return ` That's about ${story} minutes of story, told at ${speed.toFixed(1)}x.`;
}

function lengthHint(minutes: number, speed: number | null): string {
  const ads = minutes < 8 ? ' Under 8 minutes, YouTube shows no mid-roll ads.' : '';
  return `The finished video runs ${minutes} minutes.${storyNote(minutes, speed)}${ads}`;
}

const isWeb = Platform.OS === 'web';

const RECAPS = Array.from({ length: MOST_RECAPS }, (_, index) => index + 1);
// Backblaze gives away this much downloading a day, and the studio has to download the movie once.
const FREE_DOWNLOAD_BYTES = 1e9;

interface PickedFile {
  uri: string;
  name: string;
  size: number;
}

export default function NewRecap() {
  useSignInGuard();
  const addJob = useJobsStore((s) => s.add);
  // Coming from Trending now or the Assistant, choices already made are filled in. `again` is a finished recap whose
  // movie is gone: only the movie is asked for, and everything written for it is used again.
  const params = useLocalSearchParams<{
    title?: string;
    recaps?: string;
    minutes?: string;
    language?: string;
    captions?: string;
    voice?: string;
    again?: string;
  }>();
  const given = pickGiven(params);
  const [title, setTitle] = useState(typeof params.title === 'string' ? params.title.slice(0, 120) : '');
  const [kind, setKind] = useState<SourceKind>('file');
  const [link, setLink] = useState('');
  const [file, setFile] = useState<PickedFile | null>(null);
  const [recaps, setRecaps] = useState(given.recaps ?? 3);
  const [minutes, setMinutes] = useState(given.minutes ?? DEFAULT_MINUTES);
  const [language, setLanguage] = useState<Language>(given.language ?? DEFAULT_LANGUAGE);
  const [captions, setCaptions] = useState<Language>(given.captions ?? given.language ?? DEFAULT_LANGUAGE);
  const [voice, setVoice] = useState<Voice>(given.voice ?? firstVoice(given.language ?? DEFAULT_LANGUAGE));
  const [speed, setSpeed] = useState<number | null>(
    startingSpeed(given.voice ?? firstVoice(given.language ?? DEFAULT_LANGUAGE)),
  );
  // A speed the person set stays, whatever voice or language they pick after it.
  const [chosenSpeed, setChosenSpeed] = useState<number | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [isWorking, setWorking] = useState(false);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [missing, setMissing] = useState<Step[]>([]);
  const [before, setBefore] = useState<JobSettings | null>(null);
  const [blocklist, setBlocklist] = useState<Awaited<ReturnType<typeof loadBlocklist>>>([]);

  useEffect(() => {
    loadBlocklist().then(setBlocklist, () => setBlocklist([]));
  }, []);

  useEffect(() => {
    if (!params.again) return;
    loadSettings(params.again).then((settings) => {
      setBefore(settings);
      setTitle(settings.title);
      setRecaps(settings.recaps);
      setMinutes(settings.minutes);
      setLanguage(settings.language ?? DEFAULT_LANGUAGE);
      setCaptions(settings.captions ?? settings.language ?? DEFAULT_LANGUAGE);
      setVoice(settings.voice);
      setSpeed(settings.speed ?? null);
      setChosenSpeed(settings.speed ?? null);
    }, setError);
  }, [params.again]);

  // Keys added a moment ago (this screen was left for them) no longer count as missing.
  useFocusEffect(
    useCallback(() => {
      void missingFor('recap').then((next) => setMissing((current) => (current.length ? next : current)));
    }, []),
  );

  const most = mostRecaps(minutes);
  const changeMinutes = (next: number) => {
    setMinutes(next);
    setRecaps((current) => Math.min(current, mostRecaps(next)));
  };

  const blocked = findBlocked(blocklist, title);

  const pick = async () => {
    setError(null);
    const result = await DocumentPicker.getDocumentAsync({ type: 'video/*', copyToCacheDirectory: false });
    if (result.canceled) return;
    const asset = result.assets[0];
    const problem = validateMovie(asset.name, asset.size ?? 0);
    if (problem) {
      setError(new Error(problem));
      return;
    }
    setFile({ uri: asset.uri, name: asset.name, size: asset.size ?? 0 });
    if (!title) setTitle(asset.name.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' '));
  };

  const start = async () => {
    setError(null);
    setWorking(true);
    try {
      const needed = await missingFor('recap');
      setMissing(needed);
      if (needed.length) return;
      const name = title.trim();
      if (!name) throw new Error('Give the movie a name, so you can find it later.');
      // The movie, the recap's details and the studio's keys all come from this one opening of the account.
      const studio = await openStudio();
      let source: MovieSource;
      if (kind === 'file') {
        if (!file) throw new Error('Choose the movie file first.');
        setStage('Opening your storage…');
        retryStorage();
        await checkRepoAccess(studio.token, studio.repo);
        const session = await storage(studio.values);
        setStage(null);
        setProgress(0);
        const uploaded = await uploadMovie(session, file.uri, newUploadName(file.name), (p) =>
          setProgress(p.total ? p.sent / p.total : 0),
        );
        source = { type: 'b2', name: uploaded };
      } else {
        const url = link.trim();
        if (!/^https:\/\/\S+$/.test(url)) throw new Error('Paste a direct https link to the movie file.');
        if (isPageLink(url)) {
          throw new Error(
            'That is a video page, not the movie file, so it can’t be used. Download the movie, then add the file instead.',
          );
        }
        source = { type: 'url', url };
      }
      const id = await createJob(studio, {
        title: name.slice(0, 120),
        source,
        recaps,
        minutes,
        voice,
        language,
        ...(captions !== language ? { captions } : {}),
        speed,
        ...(before && params.again
          ? { revoiceOf: params.again, movieOf: params.again, year: before.year }
          : {}),
      });
      const entry = { id, title: name.slice(0, 120), createdAt: Date.now(), recaps };
      addJob(entry);
      void saveJob(entry).catch(() => undefined);
      router.replace({ pathname: '/job/[id]', params: { id } });
    } catch (caught) {
      setError(caught);
    } finally {
      setWorking(false);
      setProgress(null);
      setStage(null);
    }
  };

  return (
    <Screen
      header={<Header title={before ? 'Make it again' : 'New recap'} />}
      footer={
        <View className="gap-3">
          <KeysNeeded action="recap" missing={missing} />
          <Problem error={error} />
          {stage ? <Text variant="muted">{stage} This can take up to a minute the first time.</Text> : null}
          {progress !== null ? (
            <View className="gap-2">
              <ProgressBar value={progress} />
              <Text variant="muted">
                Uploading {Math.round(progress * 100)}%.{' '}
                {isWeb
                  ? 'Keep this page open until it finishes. If it stops, choose the same file again: it continues where it left off.'
                  : 'You can leave the app; it continues when you return.'}
              </Text>
            </View>
          ) : null}
          {missing.length ? null : (
            <Button label="Start making recaps" icon={Play} onPress={start} loading={isWorking} />
          )}
        </View>
      }
    >
      {before ? (
        <Appear>
          <Card>
            <Text variant="muted">
              Send the same movie file again. The story, titles and descriptions are kept, so it isn’t watched
              or written twice. You can change the voice below.
            </Text>
          </Card>
        </Appear>
      ) : null}
      <Appear>
        <View className="gap-2">
          <Input
            label="Movie name (only you see this)"
            placeholder="e.g. Parasite"
            value={title}
            onChangeText={setTitle}
          />
          {blocked ? (
            <Text className="text-sm text-danger">
              A recap of this movie was claimed before. Consider another movie.
            </Text>
          ) : null}
        </View>
      </Appear>
      <Appear step={1}>
        <Card className="gap-4">
          <Choice<SourceKind>
            label="Where is the movie?"
            options={[
              { value: 'file', label: isWeb ? 'On this device' : 'On this phone' },
              { value: 'link', label: 'At a link' },
            ]}
            value={kind}
            onChange={setKind}
          />
          {kind === 'file' ? (
            <Button
              label={file ? `${file.name} · ${(file.size / 1024 ** 3).toFixed(2)} GB` : 'Choose movie file'}
              variant="secondary"
              icon={Film}
              onPress={pick}
            />
          ) : (
            <Input
              label="Direct link to the file"
              placeholder="https://…/movie.mp4"
              value={link}
              onChangeText={setLink}
              keyboardType="url"
            />
          )}
          {file && file.size > FREE_DOWNLOAD_BYTES ? <BigMovieHint /> : null}
          <View className="flex-row items-center gap-2">
            <Link2 size={14} color="#9A9AA6" />
            <Text variant="muted" className="flex-1">
              Use movies you own or have the right to use.
            </Text>
          </View>
        </Card>
      </Appear>
      {before ? null : (
        <Appear step={2}>
          <Card className="gap-5">
            <Choice
              label="How many recaps"
              options={RECAPS.filter((n) => n <= most).map((n) => ({ value: n, label: String(n) }))}
              value={recaps}
              onChange={setRecaps}
            />
            {most < MOST_RECAPS ? (
              <Text variant="muted">
                {`At ${minutes} minutes each, one run can finish ${most} at most. Make more after these are done.`}
              </Text>
            ) : null}
            <Stepper
              label="Length of each full recap"
              value={minutes}
              min={MIN_MINUTES}
              max={MAX_MINUTES}
              unit="min"
              hint={lengthHint(minutes, speed)}
              onChange={changeMinutes}
            />
            <Text variant="muted">
              Each comes as a wide and a tall full video, plus a complete 3-minute version.
            </Text>
          </Card>
        </Appear>
      )}
      <Appear step={3}>
        <Card className="gap-5">
          {before ? null : (
            <Choice<Language>
              label="Language of the recap"
              options={LANGUAGES.map((l) => ({ value: l.value, label: l.label }))}
              value={language}
              onChange={(next) => {
                setLanguage(next);
                setCaptions(next);
                const spoken = firstVoice(next);
                setVoice(spoken);
                setSpeed(speedFor(spoken, chosenSpeed));
              }}
            />
          )}
          <Choice<Language>
            label="Captions in"
            options={LANGUAGES.map((l) => ({
              value: l.value,
              label: l.value === language ? `${l.label} (same)` : l.label,
            }))}
            value={captions}
            onChange={setCaptions}
          />
          {captions !== language ? (
            <Text variant="muted">
              The story is told in {LANGUAGES.find((l) => l.value === language)?.label}; each line is
              translated for the captions.
            </Text>
          ) : null}
          <Choice<Voice>
            label="Narrator voice"
            options={voicesFor(language).map((v) => ({ value: v.value, label: v.label }))}
            value={voice}
            onChange={(next) => {
              setVoice(next);
              setSpeed(speedFor(next, chosenSpeed));
            }}
          />
          {voice === 'mix' ? (
            <Text variant="muted">Each recap in this job gets a different voice in this language.</Text>
          ) : null}
          {speed === null ? (
            <Text variant="muted">
              Each voice speaks at its own starting speed. Pick a single voice to hear it first.
            </Text>
          ) : (
            <Stepper
              label="Narration speed"
              value={speed}
              min={MIN_SPEED}
              max={MAX_SPEED}
              step={SPEED_STEP}
              decimals={1}
              unit="x"
              onChange={(next) => {
                setSpeed(next);
                setChosenSpeed(next);
              }}
            />
          )}
          {voice !== 'mix' && speed !== null ? <VoicePreview voice={voice} speed={speed} /> : null}
          <Text variant="muted">Real movie clips always play at their natural speed.</Text>
        </Card>
      </Appear>
    </Screen>
  );
}

/** For a movie larger than a day of free downloads: Telegram has no such limit. */
function BigMovieHint() {
  const [hasTelegramId, setHasTelegramId] = useState<boolean | null>(null);
  useEffect(() => {
    void missingFor('telegramFiles').then((steps) => setHasTelegramId(!steps.length));
  }, []);
  if (hasTelegramId === null) return null;
  return (
    <View className="gap-3 rounded-2xl border border-gold/40 p-4">
      <Text className="text-sm">
        This movie is over 1 GB, and Backblaze gives 1 GB of free downloads a day, so your studio may not be
        able to fetch it.{' '}
        {hasTelegramId
          ? 'Send it to your Telegram bot instead: that has no daily limit.'
          : 'Sent to your own Telegram bot, it has no daily limit.'}
      </Text>
      {hasTelegramId ? null : (
        <Button
          label="Set that up"
          variant="secondary"
          onPress={() => router.push({ pathname: '/setup', params: { for: 'telegramFiles' } })}
        />
      )}
    </View>
  );
}
