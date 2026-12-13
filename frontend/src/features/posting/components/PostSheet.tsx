import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { Copy, ExternalLink } from 'lucide-react-native';
import { useState } from 'react';
import { Modal, Pressable, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import type { RecapResult } from '@/features/jobs/jobs.types';

import { caption, PLATFORMS } from '../platforms';

interface Props {
  result: RecapResult;
  isVisible: boolean;
  onClose: () => void;
}

/**
 * Opened from "Post everywhere". Until each platform approves posting from the app, the
 * sheet hands over the caption and the cuts, so posting is a paste away.
 */
export function PostSheet({ result, isVisible, onClose }: Props) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await Clipboard.setStringAsync(caption(result));
    setCopied(true);
  };

  return (
    <Modal visible={isVisible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable accessibilityLabel="Close" onPress={onClose} className="flex-1 justify-end bg-black/60">
        <Pressable onPress={() => undefined} className="w-full max-w-[560px] self-center">
          <View className="gap-5 rounded-t-[28px] border border-line bg-surface px-[6%] pb-10 pt-6">
            <View className="h-1 w-10 self-center rounded-full bg-line" />
            <Text variant="title">Post everywhere</Text>
            <View className="gap-3">
              {PLATFORMS.map((platform) => (
                <View key={platform.id} className="flex-row items-start gap-3">
                  <View className="mt-2 h-1.5 w-1.5 rounded-full bg-faint" />
                  <View className="flex-1">
                    <Text className="font-body-medium">
                      {platform.name} ·{' '}
                      {platform.cut === 'wide'
                        ? 'full recap, wide'
                        : 'full recap, tall, plus the 3-minute version'}
                    </Text>
                    <Text variant="muted">Not connected yet. Needs: {platform.approval}</Text>
                  </View>
                </View>
              ))}
            </View>
            <Text variant="muted">
              Until a platform approves posting from the app, copy the caption, download the cut from the
              watch page, and paste it into the app.
            </Text>
            <Button label={copied ? 'Caption copied' : 'Copy caption'} icon={Copy} onPress={copy} />
            <Button
              label="Open watch page"
              variant="secondary"
              icon={ExternalLink}
              onPress={() => void WebBrowser.openBrowserAsync(result.link)}
            />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
