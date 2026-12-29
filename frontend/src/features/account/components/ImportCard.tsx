import DownloadCloud from 'lucide-react-native/icons/cloud-download';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { errorMessage } from '@/lib/http';
import { palette } from '@/theme';

import {
  cancelKeysFromGitHub,
  collectKeysFromGitHub,
  currentEmail,
  hasImportPending,
  requestKeysFromGitHub,
} from '../account.api';

const POLL_MS = 5000;
const GIVE_UP_MS = 10 * 60 * 1000;

/**
 * Only for someone moving an older Recapsom studio whose keys already live on GitHub: GitHub sends them into
 * the account, locked to a one-time key made here. New users never need it, so it stays a small link.
 */
export function ImportCard({ onImported }: { onImported: () => void }) {
  const [isOpen, setOpen] = useState(false);
  const [isWaiting, setWaiting] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void currentEmail().then(setEmail);
    void hasImportPending().then((pending) => {
      setWaiting(pending);
      setOpen(pending);
    });
  }, []);

  useEffect(() => {
    if (!isWaiting) return;
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > GIVE_UP_MS) {
        setWaiting(false);
        void cancelKeysFromGitHub();
        setError('Nothing came from GitHub, so this stopped. You can set up the steps above instead.');
        return;
      }
      collectKeysFromGitHub()
        .then((isDone) => {
          if (!isDone) return;
          setWaiting(false);
          onImported();
        })
        .catch((caught: unknown) => {
          setWaiting(false);
          setError(errorMessage(caught));
        });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [isWaiting, onImported]);

  const start = async () => {
    setError(null);
    try {
      await requestKeysFromGitHub();
      setWaiting(true);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  const cancel = async () => {
    await cancelKeysFromGitHub();
    setWaiting(false);
    setOpen(false);
  };

  if (!isOpen) {
    return (
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} className="items-center py-2">
        <Text variant="muted" className="text-center text-sm underline">
          Moving from an older Recapsom studio? Bring its keys from GitHub
        </Text>
      </Pressable>
    );
  }

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <DownloadCloud size={20} color={palette.gold} />
        <Text variant="title" className="flex-1">
          Keys from an older studio
        </Text>
      </View>
      {isWaiting ? (
        <>
          <Text variant="muted">
            Open your older Recapsom repository on GitHub, go to Actions, choose “Bring keys into my account”,
            tap Run workflow and enter {email ?? 'your account email'}. This fills in by itself within a
            minute.
          </Text>
          <Button label="Waiting for GitHub…" variant="secondary" onPress={() => undefined} loading />
          <Button label="Cancel" variant="ghost" onPress={() => void cancel()} />
        </>
      ) : (
        <>
          <Text variant="muted">
            Only if your keys are already saved in an older Recapsom repository. New here? Use the steps
            above.
          </Text>
          <Button label="Bring my keys from GitHub" variant="secondary" onPress={() => void start()} />
          <Button label="Close" variant="ghost" onPress={() => setOpen(false)} />
        </>
      )}
      {error ? <Text className="text-sm text-danger">{error}</Text> : null}
    </Card>
  );
}
