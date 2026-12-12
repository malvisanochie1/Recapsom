import { DownloadCloud } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { errorMessage } from '@/lib/http';
import { palette } from '@/theme';

import { collectKeysFromGitHub, currentEmail, hasImportPending, requestKeysFromGitHub } from '../account.api';

const POLL_MS = 5000;
const GIVE_UP_MS = 30 * 60 * 1000;

/**
 * For a studio whose keys already live on GitHub: GitHub sends them into the account, locked to
 * a one-time key made here, so they never have to be typed again.
 */
export function ImportCard({ onImported }: { onImported: () => void }) {
  const [isWaiting, setWaiting] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void currentEmail().then(setEmail);
    void hasImportPending().then(setWaiting);
  }, []);

  useEffect(() => {
    if (!isWaiting) return;
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started > GIVE_UP_MS) {
        setWaiting(false);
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

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <DownloadCloud size={20} color={palette.gold} />
        <Text variant="title" className="flex-1">
          Keys already on GitHub?
        </Text>
      </View>
      {isWaiting ? (
        <>
          <Text variant="muted">
            Now open your Recapsom repository on GitHub, go to Actions, choose “Bring keys into my account”,
            tap Run workflow and enter {email ?? 'your account email'}. This screen fills in by itself within
            a minute.
          </Text>
          <Button label="Waiting for GitHub…" variant="secondary" onPress={() => undefined} loading />
        </>
      ) : (
        <>
          <Text variant="muted">
            Bring them into your account instead of typing them. Only the GitHub token still needs pasting.
          </Text>
          <Button label="Bring my keys from GitHub" variant="secondary" onPress={() => void start()} />
        </>
      )}
      {error ? <Text className="text-sm text-danger">{error}</Text> : null}
    </Card>
  );
}
