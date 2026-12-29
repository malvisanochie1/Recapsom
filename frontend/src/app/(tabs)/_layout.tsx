import { Tabs } from 'expo-router';
import { useEffect } from 'react';

import { TabBar } from '@/components/layout/TabBar';
import { connectStudioReports } from '@/features/reports/reports.api';
import { giveKeys, openStudio } from '@/features/setup/studio';
import { palette } from '@/theme';

/**
 * Once per app start, brings this studio level with the owner's: its jobs, its keys and its
 * Telegram chat. Runs quietly; anything that fails is tried again on the next start.
 */
function useStudioUpToDate(): void {
  useEffect(() => {
    void (async () => {
      const studio = await openStudio();
      await connectStudioReports(studio.token, studio.repo);
      // Recaps started from Telegram never pass through the app, so their keys are brought level here.
      await giveKeys(studio);
    })().catch(() => undefined);
  }, []);
}

export default function TabsLayout() {
  useStudioUpToDate();
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false, lazy: false, sceneStyle: { backgroundColor: palette.ink } }}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="assistant" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}
