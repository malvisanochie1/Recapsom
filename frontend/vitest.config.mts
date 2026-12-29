import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@': path('./src'),
      // The phone's own pieces, replaced by small stand-ins so the app's logic runs on any computer.
      'react-native-url-polyfill/auto': path('./tests/stand-ins/nothing.ts'),
      'react-native': path('./tests/stand-ins/react-native.ts'),
      'expo-secure-store': path('./tests/stand-ins/nothing.ts'),
      'expo-crypto': path('./tests/stand-ins/expo-crypto.ts'),
      '@react-native-async-storage/async-storage': path('./tests/stand-ins/async-storage.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    env: {
      EXPO_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      EXPO_PUBLIC_SUPABASE_KEY: 'a-public-key-for-tests-only',
    },
  },
});
