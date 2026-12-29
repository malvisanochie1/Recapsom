import * as DocumentPicker from 'expo-document-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { Film, Link2, Play } from 'lucide-react-native';
import { useEffect, useState } from 'react';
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
import { checkRepoAccess } from '@/features/github/github.api';
import { findBlocked, loadBlocklist } from '@/features/jobs/blocklist';
import { createJob, newUploadName, retryStorage, storage, type MovieSource } from '@/features/jobs/jobs.api';
import { VoicePreview } from '@/features/jobs/components/VoicePreview';
import { saveJob } from '@/features/account/account.api';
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
import { openStudio } from '@/features/setup/studio';
import { uploadMovie, validateMovie } from '@/features/storage/upload';
import { errorMessage } from '@/lib/http';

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

interface PickedFile {
  uri: string;
  name: string;
  size: number;
}

export default function NewRecap() {
  const addJob = useJobsStore((s) => s.add);
  // Coming from Trending now, the movie's title is already filled in.
  // Coming from Trending now or the Assistant, choices already made are filled in.
  const params = useLocalSearchParams<{
    title?: string;
    recaps?: string;
    minutes?: string;
    language?: string;
    captions?: string;
    voice?: string;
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
  const [error, setError] = useState<string | null>(null);
  const [blocklist, setBlocklist] = useState<Awaited<ReturnType<typeof loadBlocklist>>>([]);

  useEffect(() => {
    loadBlocklist().then(setBlocklist, () => setBlocklist([]));
  }, []);

  const blocked = findBlocked(blocklist, title);

  const pick = async () => {
    setError(null);
    const result = await DocumentPicker.getDocumentAsync({ type: 'video/*', copyToCacheDirectory: false });
    if (result.canceled) return;
    const asset = result.assets[0];
    const problem = validateMovie(asset.name, asset.size ?? 0);
    if (problem) {
      setError(problem);
      return;
    }
    setFile({ uri: asset.uri, name: asset.name, size: asset.size ?? 0 });
    if (!title) setTitle(asset.name.replace(/\.[^.]+$/, '').replace(/[._]+/g, ' '));
  };

  const start = async () => {
    setError(null);
    setWorking(true);
    try {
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
        speed,
      });
      const entry = { id, title: name.slice(0, 120), createdAt: Date.now(), recaps };
      addJob(entry);
      void saveJob(entry).catch(() => undefined);
      router.replace({ pathname: '/job/[id]', params: { id } });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setWorking(false);
      setProgress(null);
      setStage(null);
    }
  };

  return (
    <Screen
      header={<Header title="New recap" />}
      footer={
        <View className="gap-3">
          {error ? <Text className="text-sm text-danger">{error}</Text> : null}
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
          <Button label="Start making recaps" icon={Play} onPress={start} loading={isWorking} />
        </View>
      }
    >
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
          <View className="flex-row items-center gap-2">
            <Link2 size={14} color="#9A9AA6" />
            <Text variant="muted" className="flex-1">
              Use movies you own or have the right to use.
            </Text>
          </View>
        </Card>
      </Appear>
      <Appear step={2}>
        <Card className="gap-5">
          <Choice
            label="How many recaps"
            options={[1, 2, 3, 4].map((n) => ({ value: n, label: String(n) }))}
            value={recaps}
            onChange={setRecaps}
          />
          <Stepper
            label="Length of each full recap"
            value={minutes}
            min={MIN_MINUTES}
            max={MAX_MINUTES}
            unit="min"
            hint={lengthHint(minutes, speed)}
            onChange={setMinutes}
          />
          <Text variant="muted">
            Each comes as a wide and a tall full video, plus a complete 3-minute version.
          </Text>
        </Card>
      </Appear>
      <Appear step={3}>
        <Card className="gap-5">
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
