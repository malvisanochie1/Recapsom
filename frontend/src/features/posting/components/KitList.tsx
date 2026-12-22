import * as Clipboard from 'expo-clipboard';
import { Check, Copy } from 'lucide-react-native';
import { useState } from 'react';
import { Image, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';

import { Button } from '@/components/ui/Button';
import { PressableScale } from '@/components/ui/PressableScale';
import { Text } from '@/components/ui/Text';
import { startKit } from '@/features/github/github.api';
import type { PostingKit } from '@/features/jobs/jobs.types';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';
import { errorMessage } from '@/lib/http';
import { palette } from '@/theme';

interface Piece {
  label: string;
  text: string;
}

function pieces(kit: PostingKit): Piece[] {
  // One title per recap: the movie's title, "Movie Recap", then one line.
  const titles = (kit.youtubeTitles ?? [])
    .slice(0, 1)
    .map((title) => ({ label: 'YouTube title', text: title }));
  return [
    ...titles,
    { label: 'YouTube description', text: kit.youtubeDescription ?? '' },
    { label: 'Pinned comment', text: kit.pinnedComment ?? '' },
    { label: 'YouTube tags', text: kit.youtubeTags ?? '' },
    { label: 'Thumbnail text', text: kit.thumbnailText ?? '' },
    { label: 'Playlist', text: kit.playlist ?? '' },
    { label: 'The rest of the YouTube form', text: kit.uploadSettings ?? '' },
    { label: 'TikTok / Instagram caption', text: kit.shortCaption ?? '' },
    { label: 'Facebook post', text: kit.facebookPost ?? '' },
  ].filter((piece) => piece.text.trim());
}

/** Each part of the posting kit with its own copy button: titles, description, pinned comment and captions. */
export function KitList({ kit, jobId, recap }: { kit?: PostingKit; jobId: string; recap: number }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [state, setState] = useState<{ text: string; isError: boolean } | null>(null);
  const [isBusy, setBusy] = useState(false);
  const list = kit ? pieces(kit) : [];

  const copy = async (piece: Piece) => {
    await Clipboard.setStringAsync(piece.text);
    setCopied(piece.label);
  };

  const write = async () => {
    setBusy(true);
    setState(null);
    try {
      const values = await loadValues();
      const repo = parseRepo(values.githubRepo);
      if (!repo || !values.githubToken) throw new Error('Finish the GitHub step in Settings first.');
      await startKit(values.githubToken, repo, { job: jobId, recap });
      setState({ text: 'Writing it now. Open this recap again in about 2 minutes.', isError: false });
    } catch (error) {
      setState({ text: errorMessage(error), isError: true });
    } finally {
      setBusy(false);
    }
  };

  if (!list.length) {
    return (
      <View className="gap-3">
        <Text variant="muted">
          This recap was made before posting kits existed. Write one now: titles, a full description with
          chapters, a pinned comment, tags and captions.
        </Text>
        {state ? (
          <Text className={state.isError ? 'text-sm text-danger' : 'text-sm text-gold'}>{state.text}</Text>
        ) : null}
        <Button
          label="Write the posting kit"
          variant="secondary"
          loading={isBusy}
          onPress={() => void write()}
        />
      </View>
    );
  }

  return (
    <View className="gap-2">
      {kit?.thumbnail ? (
        <View className="gap-2 rounded-2xl border border-line bg-raised p-3">
          <Text className="font-body-semibold text-sm text-muted">YouTube thumbnail</Text>
          <Image
            source={{ uri: kit.thumbnail }}
            accessibilityLabel="YouTube thumbnail"
            className="aspect-video w-full rounded-xl"
            resizeMode="cover"
          />
          <Button
            label="Download thumbnail"
            variant="secondary"
            onPress={() => void WebBrowser.openBrowserAsync(kit.thumbnail ?? '')}
          />
        </View>
      ) : null}
      {list.map((piece) => (
        <View key={piece.label} className="gap-1.5 rounded-2xl border border-line bg-raised px-4 py-3">
          <View className="flex-row items-center gap-2">
            <Text className="flex-1 font-body-semibold text-sm text-muted">{piece.label}</Text>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`Copy ${piece.label}`}
              onPress={() => void copy(piece)}
              className="flex-row items-center gap-1.5 rounded-full bg-gold/10 px-3 py-1.5"
            >
              {copied === piece.label ? (
                <Check size={14} color={palette.gold} />
              ) : (
                <Copy size={14} color={palette.gold} />
              )}
              <Text className="font-body-medium text-sm text-gold">
                {copied === piece.label ? 'Copied' : 'Copy'}
              </Text>
            </PressableScale>
          </View>
          <Text
            className="text-sm leading-5"
            numberOfLines={
              piece.label.startsWith('YouTube title') ? 2 : piece.label.startsWith('The rest') ? 12 : 4
            }
          >
            {piece.text}
          </Text>
        </View>
      ))}
    </View>
  );
}
