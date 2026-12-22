import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Keys live in the phone's Keystore. On the web there is no Keystore, so they are kept in this
 * browser's storage for this site until logging out, so a reload, a new tab or a phone that closes the
 * browser never loses a confirmed key.
 */
const isWeb = Platform.OS === 'web';

function webStore(): Storage | undefined {
  return globalThis.localStorage;
}

export async function readSecret(name: string): Promise<string | null> {
  if (!isWeb) return SecureStore.getItemAsync(name);
  const kept = webStore()?.getItem(name);
  if (kept !== null && kept !== undefined) return kept;
  // Keys saved by an earlier version lived in this tab only: move them to lasting storage.
  const old = globalThis.sessionStorage?.getItem(name) ?? null;
  if (old !== null) {
    webStore()?.setItem(name, old);
    globalThis.sessionStorage?.removeItem(name);
  }
  return old;
}

export async function writeSecret(name: string, value: string): Promise<void> {
  if (isWeb) {
    webStore()?.setItem(name, value);
    return;
  }
  await SecureStore.setItemAsync(name, value, {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

export async function deleteSecret(name: string): Promise<void> {
  if (isWeb) {
    webStore()?.removeItem(name);
    globalThis.sessionStorage?.removeItem(name);
    return;
  }
  await SecureStore.deleteItemAsync(name);
}
