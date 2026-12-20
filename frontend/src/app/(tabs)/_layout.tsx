import { Tabs } from 'expo-router';

import { TabBar } from '@/components/layout/TabBar';
import { palette } from '@/theme';

export default function TabsLayout() {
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
