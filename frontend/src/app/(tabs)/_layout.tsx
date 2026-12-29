import { Tabs } from 'expo-router';
import { useEffect } from 'react';

import { TabBar } from '@/components/layout/TabBar';
import { refreshKeys } from '@/features/account/account.api';
import { useNoticeStore } from '@/features/notices/notices.store';
import { connectStudioReports, linkTelegramBrain } from '@/features/reports/reports.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';
import { swapFullStorageKey } from '@/features/setup/save-keys';
import { palette } from '@/theme';

/**
 * Once per app start: keys added on another phone come in first, then the studio's jobs, its Telegram bot and its
 * storage key are brought up to date. Runs quietly; anything that fails is tried again on the next start.
 */
function useStudioUpToDate(): void {
  const announce = useNoticeStore((s) => s.announce);
  useEffect(() => {
    void (async () => {
      await refreshKeys().catch(() => undefined);
      const values = await loadValues();
      const repo = parseRepo(values.githubRepo ?? '');
      if (!repo || !values.githubToken) return;
      await connectStudioReports(values.githubToken, repo);
      if (await swapFullStorageKey()) announce('storageKey');
      else await linkTelegramBrain().catch(() => undefined);
    })().catch(() => undefined);
  }, [announce]);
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
