import HardDrive from 'lucide-react-native/icons/hard-drive';
import Trash2 from 'lucide-react-native/icons/trash';
import { View } from 'react-native';

import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { Text } from '@/components/ui/Text';
import { palette } from '@/theme';

import {
  describeItem,
  gigabytes,
  isNearlyFull,
  planFreeUp,
  usedShare,
  warnBeforeDelete,
  type FreeUpPlan,
  type StorageUsage,
} from '../free-up';
import { useFreeUp } from '../use-free-up';

/** How full the free storage is, and the way to clear it: what goes is shown by name and confirmed first. */
export function StorageCard() {
  const { usage, step, plan, message, isBusy, open, choose, close, confirm } = useFreeUp();
  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <HardDrive size={20} color={palette.gold} />
        <Text variant="title" className="flex-1">
          Storage
        </Text>
        {usage ? (
          <Text variant="muted">{`${gigabytes(usage.used)} of ${gigabytes(usage.limit)}`}</Text>
        ) : null}
      </View>
      {usage ? <ProgressBar value={usedShare(usage)} /> : null}
      {step === 'closed' ? (
        <Text variant="muted">
          {isNearlyFull(usage)
            ? 'Nearly full. New recaps may not fit until you delete some old ones.'
            : 'Finished videos and the movies you send are kept here for 7 days.'}
        </Text>
      ) : null}
      {step === 'looking' ? <Text className="text-sm">Looking at what is stored…</Text> : null}
      {message ? (
        <Text className={message.isError ? 'text-sm text-danger' : 'text-sm text-gold'}>{message.text}</Text>
      ) : null}
      {step === 'closed' || step === 'looking' ? (
        <Button label="Free up storage" icon={Trash2} variant="secondary" onPress={open} loading={isBusy} />
      ) : null}
      {step === 'choosing' ? <Choices usage={usage} onChoose={choose} onClose={close} /> : null}
      {plan ? <Confirm plan={plan} isBusy={isBusy} onConfirm={confirm} onClose={close} /> : null}
    </Card>
  );
}

function Choices({
  usage,
  onChoose,
  onClose,
}: {
  usage: StorageUsage | null | undefined;
  onChoose: (amount: 'oldest' | 'all') => void;
  onClose: () => void;
}) {
  const oldest = planFreeUp(usage, 'oldest');
  const all = planFreeUp(usage, 'all');
  // When making room needs everything anyway, it is one choice, not two.
  const isSame = oldest?.items.length === all?.items.length;
  return (
    <View className="gap-2">
      <Text className="text-sm">
        {all
          ? 'What should be deleted? You see the names before anything goes.'
          : 'Nothing finished is stored, so there is nothing to delete.'}
      </Text>
      {oldest && !isSame ? (
        <Button
          label={`The oldest ${oldest.items.length === 1 ? 'one' : oldest.items.length} (${gigabytes(oldest.bytes)})`}
          variant="secondary"
          onPress={() => onChoose('oldest')}
        />
      ) : null}
      {all ? (
        <Button
          label={`Everything finished (${gigabytes(all.bytes)})`}
          variant="secondary"
          onPress={() => onChoose('all')}
        />
      ) : null}
      <Button label={all ? 'Keep everything' : 'Close'} variant="ghost" onPress={onClose} />
    </View>
  );
}

function Confirm({
  plan,
  isBusy,
  onConfirm,
  onClose,
}: {
  plan: FreeUpPlan;
  isBusy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <View className="gap-2">
      <Text className="text-sm">{`This deletes ${gigabytes(plan.bytes)}:`}</Text>
      {plan.items.map((item) => (
        <Text
          key={`${item.made}-${item.title}`}
          className="text-sm text-gold"
        >{`• ${describeItem(item)}`}</Text>
      ))}
      <Text className="text-sm">{warnBeforeDelete(plan)}</Text>
      <Button label="Yes, delete these" icon={Trash2} variant="danger" onPress={onConfirm} loading={isBusy} />
      <Button label="Keep them" variant="ghost" onPress={onClose} disabled={isBusy} />
    </View>
  );
}
