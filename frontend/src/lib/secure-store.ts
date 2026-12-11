import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Keys live in the phone's Keystore. On the web there is no Keystore, so they are kept
 * for this tab only and disappear when it closes.
 */
const isWeb = Platform.OS === 'web';

export async function readSecret(name: string): Promise<string | null> {
  if (isWeb) return globalThis.sessionStorage?.getItem(name) ?? null;
  return SecureStore.getItemAsync(name);
}

export async function writeSecret(name: string, value: string): Promise<void> {
  if (isWeb) {
    globalThis.sessionStorage?.setItem(name, value);
    return;
  }
  await SecureStore.setItemAsync(name, value, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export async function deleteSecret(name: string): Promise<void> {
  if (isWeb) {
    globalThis.sessionStorage?.removeItem(name);
    return;
  }
  await SecureStore.deleteItemAsync(name);
}
