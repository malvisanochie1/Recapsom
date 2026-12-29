import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import Crosshair from 'lucide-react-native/icons/crosshair';
import RefreshCw from 'lucide-react-native/icons/refresh-cw';
import { useMemo, useRef, useState } from 'react';
import { FlatList, type HostInstance, Image, Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Header } from '@/components/layout/Header';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Choice } from '@/components/ui/Choice';
import { Text } from '@/components/ui/Text';
import { loadCuts, saveAndRerender, type Cut, type Focus, type ZoomEdit } from '@/features/jobs/zooms.api';
import { cn } from '@/lib/cn';
import { errorMessage } from '@/lib/http';

type Size = 0.25 | 0.4 | 0.6;
const SIZES: { value: Size; label: string }[] = [
  { value: 0.25, label: 'Close' },
  { value: 0.4, label: 'Medium' },
  { value: 0.6, label: 'Wide' },
];

function boxAround(cx: number, cy: number, size: number): Focus {
  const w = size;
  const h = size;
  return {
    x: Math.min(Math.max(cx - w / 2, 0), 1 - w),
    y: Math.min(Math.max(cy - h / 2, 0), 1 - h),
    w,
    h,
  };
}

function FocusBox({ focus }: { focus: Focus }) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: `${focus.x * 100}%`,
        top: `${focus.y * 100}%`,
        width: `${focus.w * 100}%`,
        height: `${focus.h * 100}%`,
        borderWidth: 2,
        borderColor: '#E8B04A',
        borderRadius: 6,
      }}
    />
  );
}

function currentTarget(cut: Cut, edit: ZoomEdit | undefined): Focus | null {
  if (edit) return 'none' in edit ? null : edit;
  return cut.zoomIn ? cut.focus : null;
}

export default function AdjustZooms() {
  const { id, recap } = useLocalSearchParams<{ id: string; recap: string }>();
  const recapNumber = Number(recap);
  const {
    data: cuts,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['cuts', id, recapNumber],
    queryFn: () => loadCuts(id, recapNumber),
    staleTime: 30 * 60_000,
  });
  const [edits, setEdits] = useState<Record<number, ZoomEdit>>({});
  const [selected, setSelected] = useState<number | null>(null);
  const [size, setSize] = useState<Size>(0.4);
  const frame = useRef<HostInstance>(null);
  const [isSaving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);

  const editable = useMemo(() => (cuts ?? []).filter((cut) => !cut.isClip), [cuts]);
  const active = editable.find((cut) => cut.position === selected);
  const changes = Object.keys(edits).length;

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await saveAndRerender(id, recapNumber, edits);
      setMessage({
        text: 'Re-rendering now. The same link updates in about 10 to 15 minutes.',
        isError: false,
      });
      setEdits({});
    } catch (caught) {
      setMessage({ text: errorMessage(caught), isError: true });
    } finally {
      setSaving(false);
    }
  };

  const editor = active ? (
    <Card className="mb-4 gap-4">
      <Text variant="muted">Tap where the camera should glide to.</Text>
      <Pressable
        accessibilityLabel="Choose the camera target"
        onPress={(event) => {
          const { pageX, pageY } = event.nativeEvent;
          frame.current?.measureInWindow((left, top, width, height) => {
            if (!width || !height) return;
            const cx = Math.min(Math.max((pageX - left) / width, 0), 1);
            const cy = Math.min(Math.max((pageY - top) / height, 0), 1);
            setEdits((current) => ({ ...current, [active.position]: boxAround(cx, cy, size) }));
          });
        }}
      >
        <View
          ref={frame}
          collapsable={false}
          className="overflow-hidden rounded-2xl bg-black"
          style={{ aspectRatio: 16 / 9 }}
        >
          <Image
            source={{ uri: active.thumbnail }}
            style={{ width: '100%', height: '100%' }}
            resizeMode="contain"
          />
          {currentTarget(active, edits[active.position]) ? (
            <FocusBox focus={currentTarget(active, edits[active.position]) as Focus} />
          ) : null}
        </View>
      </Pressable>
      <Choice label="How close" options={SIZES} value={size} onChange={setSize} />
      <View className="flex-row gap-3">
        <Button
          label="No zoom"
          variant="secondary"
          className="flex-1"
          onPress={() => setEdits((current) => ({ ...current, [active.position]: { none: true } }))}
        />
        <Button label="Done" className="flex-1" onPress={() => setSelected(null)} />
      </View>
    </Card>
  ) : null;

  return (
    <SafeAreaView className="flex-1 bg-ink" edges={['top', 'left', 'right']}>
      <Header title={`Adjust zooms · recap ${recapNumber}`} />
      <FlatList
        data={editable}
        keyExtractor={(cut) => String(cut.position)}
        numColumns={2}
        initialNumToRender={8}
        contentContainerClassName="w-full max-w-[560px] self-center px-[5%] pb-6"
        columnWrapperClassName="gap-3"
        ListHeaderComponent={
          <View className="gap-4 pb-4">
            {isLoading ? <Text variant="muted">Loading the cuts…</Text> : null}
            {error ? <Text className="text-danger">{errorMessage(error)}</Text> : null}
            {!isLoading && !error ? (
              <Text variant="muted">
                {editable.length} cuts. Tap one to move the camera. Clips with their own sound always stay
                full frame.
              </Text>
            ) : null}
            {editor}
          </View>
        }
        renderItem={({ item }) => {
          const target = currentTarget(item, edits[item.position]);
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Cut ${item.position + 1}`}
              onPress={() => setSelected(item.position)}
              className="mb-3 flex-1 gap-1.5"
            >
              <View
                className={cn(
                  'overflow-hidden rounded-xl border bg-black',
                  selected === item.position ? 'border-gold' : 'border-line',
                )}
                style={{ aspectRatio: 16 / 9 }}
              >
                <Image
                  source={{ uri: item.thumbnail }}
                  style={{ width: '100%', height: '100%' }}
                  resizeMode="cover"
                />
                {target ? <FocusBox focus={target} /> : null}
              </View>
              <View className="flex-row items-center gap-1.5">
                {edits[item.position] ? <Crosshair size={12} color="#E8B04A" /> : null}
                <Text variant="muted" numberOfLines={1} className="flex-1 text-xs">
                  {item.narration || `Cut ${item.position + 1}`}
                </Text>
              </View>
            </Pressable>
          );
        }}
      />
      <View className="w-full max-w-[560px] gap-3 self-center px-[5%] pb-6">
        {message ? (
          <Text className={cn('text-sm', message.isError ? 'text-danger' : 'text-success')}>
            {message.text}
          </Text>
        ) : null}
        <Button
          label={changes ? `Re-render with ${changes} change${changes === 1 ? '' : 's'}` : 'Re-render'}
          icon={RefreshCw}
          onPress={save}
          loading={isSaving}
          disabled={!changes}
        />
      </View>
    </SafeAreaView>
  );
}
