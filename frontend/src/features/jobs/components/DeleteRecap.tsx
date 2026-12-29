import { router } from 'expo-router';
import Trash2 from 'lucide-react-native/icons/trash';
import { useState } from 'react';
import { View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Text } from '@/components/ui/Text';
import { deleteJob } from '@/features/account/account.api';
import { errorMessage } from '@/lib/http';

import { useJobsStore } from '../jobs.store';

/** Removes the recap from the list on every phone. Finished videos already saved elsewhere are not touched. */
export function DeleteRecap({ id }: { id: string }) {
  const remove = useJobsStore((s) => s.remove);
  const [isAsking, setAsking] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteJob(id);
      remove(id);
      router.replace('/(tabs)');
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  };

  if (!isAsking) {
    return (
      <Button label="Delete this recap" variant="secondary" icon={Trash2} onPress={() => setAsking(true)} />
    );
  }
  return (
    <View className="gap-3">
      <Text className="text-sm text-danger">
        Delete this recap from your list? This can't be undone. Its videos stay in your storage until their
        week is over.
      </Text>
      {error ? <Text className="text-sm text-danger">{error}</Text> : null}
      <View className="flex-row gap-3">
        <View className="flex-1">
          <Button label="Cancel" variant="secondary" onPress={() => setAsking(false)} />
        </View>
        <View className="flex-1">
          <Button label="Delete" onPress={() => void confirm()} loading={isBusy} />
        </View>
      </View>
    </View>
  );
}
