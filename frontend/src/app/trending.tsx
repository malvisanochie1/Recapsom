import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import { router } from 'expo-router';
import Clapperboard from 'lucide-react-native/icons/clapperboard';
import Flame from 'lucide-react-native/icons/flame';
import Play from 'lucide-react-native/icons/play';
import RefreshCw from 'lucide-react-native/icons/refresh-cw';
import { useState } from 'react';
import { ActivityIndicator, Image, View } from 'react-native';

import { Header } from '@/components/layout/Header';
import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Choice } from '@/components/ui/Choice';
import { PressableScale } from '@/components/ui/PressableScale';
import { Text } from '@/components/ui/Text';
import {
  fetchTrending,
  searchTrending,
  type Region,
  type TrendingMovie,
  type Window,
} from '@/features/trending/trending.api';
import { errorMessage } from '@/lib/http';
import { palette } from '@/theme';

const WINDOWS: { value: Window; label: string }[] = [
  { value: '3d', label: '3 days' },
  { value: '7d', label: '7 days' },
];
const REGIONS: { value: Region; label: string }[] = [
  { value: 'NG', label: 'Nigeria' },
  { value: 'IN', label: 'India' },
  { value: 'US', label: 'US' },
  { value: 'World', label: 'World' },
];
const FULL_HISTORY_HOURS = 72;

function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

function details(movie: TrendingMovie): string {
  return [movie.year, ...movie.genres.slice(0, 2), `${movie.minutes} min`].filter(Boolean).join(' · ');
}

function recap(movie: TrendingMovie) {
  router.push({ pathname: '/new', params: { title: movie.title } });
}

/** The complete movies gaining the most views on YouTube right now, shared by every studio. */
export default function TrendingScreen() {
  const [span, setSpan] = useState<Window>('3d');
  const [region, setRegion] = useState<Region>('NG');
  const [note, setNote] = useState<{ text: string; isError: boolean } | null>(null);
  const [isRefreshing, setRefreshing] = useState(false);
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['trending'],
    queryFn: fetchTrending,
    staleTime: 15 * 60_000,
  });

  const movies = isRefreshing ? [] : (data?.lists[span]?.[region] ?? []);
  const top = movies.slice(0, 3);
  const more = movies.slice(3);

  const search = async () => {
    setRefreshing(true);
    setNote(null);
    try {
      queryClient.setQueryData(['trending'], await searchTrending());
    } catch (error) {
      setNote({ text: errorMessage(error), isError: true });
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Screen header={<Header title="Trending now" />}>
      <Appear step={0}>
        <View className="gap-3">
          <Choice label="Gaining views in the last" options={WINDOWS} value={span} onChange={setSpan} />
          <Choice label="Watched in" options={REGIONS} value={region} onChange={setRegion} />
        </View>
      </Appear>

      {data && !isRefreshing ? (
        <Text variant="muted" className="text-sm">
          Complete movies on YouTube, ranked by the views they gained, not their total. Updated{' '}
          {ago(data.updated)}.
          {data.historyHours < FULL_HISTORY_HOURS ? ' Still learning: early numbers are estimates.' : ''}
        </Text>
      ) : null}

      {isLoading ? <Text variant="muted">Loading…</Text> : null}
      {isRefreshing ? (
        <Card className="flex-row items-center gap-4">
          <ActivityIndicator color={palette.gold} />
          <View className="flex-1 gap-1">
            <Text variant="title">Searching for trending movies</Text>
            <Text variant="muted">Checking which complete movies are gaining the most views on YouTube.</Text>
          </View>
        </Card>
      ) : null}
      {!isLoading && !isRefreshing && movies.length === 0 ? (
        <Card className="gap-2">
          <Text variant="title">Nothing measured yet</Text>
          <Text variant="muted">Tap Search trending now.</Text>
        </Card>
      ) : null}

      {top.map((movie, index) => (
        <Appear key={movie.url} step={index + 1}>
          <TopMovie movie={movie} rank={index + 1} />
        </Appear>
      ))}

      {more.length ? (
        <Card className="gap-1">
          {more.map((movie, index) => (
            <PressableScale
              key={movie.url}
              accessibilityRole="button"
              accessibilityLabel={`Recap ${movie.title}`}
              onPress={() => recap(movie)}
              className="flex-row items-center gap-3 py-2.5"
            >
              <Text className="w-6 text-center font-body-semibold text-muted">{index + 4}</Text>
              <View className="flex-1 gap-0.5">
                <Text className="font-body-semibold" numberOfLines={1}>
                  {movie.title}
                </Text>
                <Text variant="muted" className="text-sm" numberOfLines={1}>
                  {movie.reason}
                </Text>
              </View>
              <Play size={16} color={palette.gold} />
            </PressableScale>
          ))}
        </Card>
      ) : null}

      {note ? (
        <Text className={note.isError ? 'text-sm text-danger' : 'text-sm text-gold'}>{note.text}</Text>
      ) : null}
      <Button
        label={isRefreshing ? 'Searching…' : 'Search trending now'}
        icon={RefreshCw}
        variant="secondary"
        loading={isRefreshing}
        onPress={() => void search()}
      />
    </Screen>
  );
}

function TopMovie({ movie, rank }: { movie: TrendingMovie; rank: number }) {
  return (
    <Card className="gap-3">
      <View className="flex-row gap-4">
        <View className="w-[30%] overflow-hidden rounded-xl bg-raised" style={{ aspectRatio: 2 / 3 }}>
          {movie.poster ? (
            <Image
              source={{ uri: movie.poster }}
              resizeMode="cover"
              accessibilityIgnoresInvertColors
              style={{ width: '100%', height: '100%' }}
            />
          ) : (
            <View className="flex-1 items-center justify-center">
              <Clapperboard size={28} color={palette.muted} />
            </View>
          )}
        </View>
        <View className="flex-1 gap-1.5">
          <View className="flex-row items-center gap-1.5">
            <Flame size={16} color={palette.gold} />
            <Text className="font-body-semibold text-gold">#{rank}</Text>
          </View>
          <Text variant="title" numberOfLines={2}>
            {movie.title}
          </Text>
          <Text variant="muted" className="text-sm">
            {details(movie)}
          </Text>
          <Text className="text-sm text-text/90">{movie.reason}</Text>
        </View>
      </View>
      <View className="flex-row gap-2">
        <View className="flex-1">
          <Button label="Recap this" icon={Play} onPress={() => recap(movie)} />
        </View>
        <View className="flex-1">
          <Button
            label="Watch"
            variant="secondary"
            onPress={() => void WebBrowser.openBrowserAsync(movie.url)}
          />
        </View>
      </View>
    </Card>
  );
}
