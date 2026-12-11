import * as DocumentPicker from 'expo-document-picker';
import { router } from 'expo-router';
import { Film, Link2, Play } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { Header } from '@/components/layout/Header';
import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Choice } from '@/components/ui/Choice';
import { Input } from '@/components/ui/Input';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { Text } from '@/components/ui/Text';
import { findBlocked, loadBlocklist } from '@/features/jobs/blocklist';
import { createJob, newUploadName, storage, type MovieSource } from '@/features/jobs/jobs.api';
import { useJobsStore } from '@/features/jobs/jobs.store';
import { uploadMovie, validateMovie } from '@/features/storage/upload';
import { errorMessage } from '@/lib/http';

type SourceKind = 'file' | 'link';
const canUploadFiles = Platform.OS !== 'web';

interface PickedFile {
  uri: string;
  name: string;
  size: number;
}

export default function NewRecap() {
  const addJob = useJobsStore((s) => s.add);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<SourceKind>(canUploadFiles ? 'file' : 'link');
  const [link, setLink] = useState('');
  const [file, setFile] = useState<PickedFile | null>(null);
  const [recaps, setRecaps] = useState(3);
  const [minutes, setMinutes] = useState(12);
  const [progress, setProgress] = useState<number | null>(null);
  const [isWorking, setWorking] = useState(false);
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
      let source: MovieSource;
      if (kind === 'file') {
        if (!file) throw new Error('Choose the movie file first.');
        setProgress(0);
        const uploaded = await uploadMovie(await storage(), file.uri, newUploadName(file.name), (p) =>
          setProgress(p.total ? p.sent / p.total : 0),
        );
        source = { type: 'b2', name: uploaded };
      } else {
        const url = link.trim();
        if (!/^https:\/\/\S+$/.test(url)) throw new Error('Paste a direct https link to the movie file.');
        source = { type: 'url', url };
      }
      const id = await createJob({ title: name.slice(0, 120), source, recaps, minutes });
      addJob({ id, title: name.slice(0, 120), createdAt: Date.now(), recaps });
      router.replace({ pathname: '/job/[id]', params: { id } });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setWorking(false);
      setProgress(null);
    }
  };

  return (
    <Screen
      header={<Header title="New recap" />}
      footer={
        <View className="gap-3">
          {error ? <Text className="text-sm text-danger">{error}</Text> : null}
          {progress !== null ? (
            <View className="gap-2">
              <ProgressBar value={progress} />
              <Text variant="muted">
                Uploading {Math.round(progress * 100)}%. You can leave the app; it continues when you return.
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
          {canUploadFiles ? (
            <Choice<SourceKind>
              label="Where is the movie?"
              options={[
                { value: 'file', label: 'On this phone' },
                { value: 'link', label: 'At a link' },
              ]}
              value={kind}
              onChange={setKind}
            />
          ) : (
            <Text variant="muted">
              On the web, add movies by link. Uploading files works in the phone app.
            </Text>
          )}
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
            options={[2, 3, 4].map((n) => ({ value: n, label: String(n) }))}
            value={recaps}
            onChange={setRecaps}
          />
          <Choice
            label="Length of each full recap (10 minutes minimum)"
            options={[10, 12, 15].map((n) => ({ value: n, label: `${n} min` }))}
            value={minutes}
            onChange={setMinutes}
          />
          <Text variant="muted">Each one also gets a vertical teaser of about 90 seconds.</Text>
        </Card>
      </Appear>
    </Screen>
  );
}
