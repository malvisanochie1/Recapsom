import '../global.css';

import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { type ErrorBoundaryProps, router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { TrialBadge } from '@/components/TrialBadge';
import { reportProblem } from '@/features/reports/reports.api';
import { LockGate } from '@/features/security/LockGate';
import { palette } from '@/theme';

void SplashScreen.preventAutoHideAsync();

// Pause timed checks while the app is in the background, as browsers already do for hidden tabs.
focusManager.setEventListener((setFocused) => {
  const subscription = AppState.addEventListener('change', (state) => setFocused(state === 'active'));
  return () => subscription.remove();
});

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 2, refetchOnWindowFocus: false } },
});

export default function RootLayout() {
  const [isReady] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold });

  useEffect(() => {
    if (isReady) void SplashScreen.hideAsync();
  }, [isReady]);

  if (!isReady) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: palette.ink }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <View style={{ flex: 1 }} collapsable={false}>
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: palette.ink },
                animation: 'fade_from_bottom',
                animationDuration: 420,
              }}
            />
            <LockGate />
            <TrialBadge />
          </View>
          <StatusBar style="light" />
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/**
 * If a screen ever fails, show what happened and a way back instead of an empty screen.
 * Plain components only: this must work even when the app's own pieces are what failed.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  // The person sees a calm screen; the exact error and where it happened go to the owner.
  useEffect(() => {
    reportProblem({
      where: 'App crash',
      reason: String(error?.message ?? error).slice(0, 500),
      detail: String(error?.stack ?? '').slice(0, 4000),
    });
  }, [error]);
  return (
    <View style={{ flex: 1, backgroundColor: palette.ink, justifyContent: 'center', padding: '8%', gap: 16 }}>
      <Text style={{ color: palette.text, fontSize: 22, fontWeight: '700' }}>Something went wrong</Text>
      <Text style={{ color: palette.muted, fontSize: 15, lineHeight: 22 }}>
        Your keys and recaps are safe. Tap Try again.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => {
          void retry();
          router.replace('/');
        }}
        style={{
          backgroundColor: palette.gold,
          borderRadius: 999,
          paddingVertical: 16,
          alignItems: 'center',
        }}
      >
        <Text style={{ color: palette.ink, fontSize: 16, fontWeight: '700' }}>Try again</Text>
      </Pressable>
    </View>
  );
}
