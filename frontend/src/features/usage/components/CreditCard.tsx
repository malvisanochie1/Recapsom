import { useQuery } from '@tanstack/react-query';
import Gauge from 'lucide-react-native/icons/gauge';
import { View } from 'react-native';

import { Card } from '@/components/ui/Card';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { Text } from '@/components/ui/Text';
import { palette } from '@/theme';

import { fetchCredits } from '../credits.api';

function clock(date: Date): string {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** How much of today's free room is used, and how many more recaps fit, in one line anyone can read. */
export function CreditCard() {
  const { data } = useQuery({ queryKey: ['credits'], queryFn: fetchCredits, staleTime: 10 * 60_000 });
  // Couldn't be read, or no storage yet: nothing is better than a made-up number.
  if (data === undefined) return null;
  if (data === null) {
    return (
      <Card className="flex-row items-center gap-3">
        <Gauge size={20} color={palette.gold} />
        <Text variant="muted" className="flex-1">
          After your first recap, this shows how many more fit in a day.
        </Text>
      </Card>
    );
  }

  const percent = Math.round(data.usedShare * 100);
  const headline =
    data.left === 0
      ? 'No more recaps today'
      : `${data.left} more ${data.left === 1 ? 'recap' : 'recaps'} today`;
  const note =
    data.limitedBy === 'storage'
      ? 'Storage is what runs out first. Free up storage to make more.'
      : `Fills up again at ${clock(data.resetsAt)}. Counted as 10-minute recaps; longer ones use more, and a new movie uses a little extra the first time.`;

  return (
    <Card className="gap-3">
      <View className="flex-row items-center gap-3">
        <Gauge size={20} color={palette.gold} />
        <Text variant="title" className="flex-1">
          {headline}
        </Text>
        <Text variant="muted">{`${percent}% used`}</Text>
      </View>
      <ProgressBar value={data.usedShare} />
      <Text variant="muted">{note}</Text>
    </Card>
  );
}
