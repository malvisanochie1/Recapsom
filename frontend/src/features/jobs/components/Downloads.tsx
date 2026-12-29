import Download from 'lucide-react-native/icons/download';
import { useState } from 'react';
import { Platform, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { downloadUrl } from '@/features/storage/b2.api';
import { storage } from '@/features/storage/session';
import { errorMessage, ServiceError } from '@/lib/http';

import { downloadName, storageName, VIDEO_LABELS, videosOf, type VideoKind } from '../downloads';
import type { RecapResult } from '../jobs.types';
import { saveVideo, SaveVideoError } from '../save-video';

// iPhone's browsers always ask before a download; the note says where the video goes.
const IS_IPHONE_WEB =
  Platform.OS === 'web' && typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);

/** Saves each finished video straight to the device, named by its YouTube title. */
export function Downloads({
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
          error instanceof SaveVideoError || error instanceof ServiceError
            ? errorMessage(error)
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
      <View className="gap-2">
        {videosOf(result).map((kind) => (
          <Button
            key={kind}
            label={busy === kind && progress > 0 ? `${Math.round(progress * 100)}%` : VIDEO_LABELS[kind]}
            variant="secondary"
            icon={Download}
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
