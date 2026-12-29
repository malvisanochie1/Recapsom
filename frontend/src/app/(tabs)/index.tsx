import { router } from 'expo-router';
import { Plus } from 'lucide-react-native';
import { View } from 'react-native';

import { Screen } from '@/components/layout/Screen';
import { Appear } from '@/components/motion/Appear';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Text } from '@/components/ui/Text';
import { JobCard } from '@/features/jobs/components/JobCard';
import { useJobsStore } from '@/features/jobs/jobs.store';
import { SuggestCard } from '@/features/picks/components/SuggestCard';
import { StorageCard } from '@/features/storage/components/StorageCard';
import { CreditCard } from '@/features/usage/components/CreditCard';

const FIRST_SCREENFUL = 6;

export default function Studio() {
  const jobs = useJobsStore((s) => s.jobs);
  return (
    <Screen>
      <Appear>
        <View className="gap-1 pt-6">
          <Text variant="label">Recapsom</Text>
          <Text variant="display">Your studio</Text>
        </View>
      </Appear>

      <Appear step={1}>
        <Card className="gap-4 bg-raised">
          <Text variant="title">Make recaps from a movie</Text>
          <Text variant="muted">
            Add a movie you own or have the right to use. Recapsom studies it once, then cuts several recaps,
            each built on a different lesson.
          </Text>
          <Button label="New recap" icon={Plus} onPress={() => router.push('/new')} />
        </Card>
      </Appear>

      <Appear step={2}>
        <CreditCard />
      </Appear>

      <Appear step={2}>
        <StorageCard />
      </Appear>

      <Appear step={2}>
        <SuggestCard />
      </Appear>

      <View className="gap-3">
        <Text className="font-body-semibold text-muted">Recent</Text>
        {jobs.length === 0 ? (
          <Appear step={2}>
            <Text variant="muted">
              Nothing yet. Your first recaps will show up here, with their progress.
            </Text>
          </Appear>
        ) : (
          jobs.map((job, index) =>
            index < FIRST_SCREENFUL ? (
              <Appear key={job.id} step={index + 2}>
                <JobCard job={job} />
              </Appear>
            ) : (
              <JobCard key={job.id} job={job} />
            ),
          )
        )}
      </View>
    </Screen>
  );
}
