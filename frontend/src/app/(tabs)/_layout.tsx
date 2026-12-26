import { Tabs } from 'expo-router';
import { useEffect } from 'react';

import { TabBar } from '@/components/layout/TabBar';
import { connectStudioReports } from '@/features/reports/reports.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';
import { palette } from '@/theme';

/**
 * Once per app start, brings this studio level with the owner's: its jobs, its shared settings and its
 * Telegram chat. Runs quietly; anything that fails is tried again on the next start.
 */
function useStudioUpToDate(): void {
  useEffect(() => {
    void (async () => {
      const values = await loadValues();
      const repo = parseRepo(values.githubRepo ?? '');
      if (repo && values.githubToken) await connectStudioReports(values.githubToken, repo);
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
