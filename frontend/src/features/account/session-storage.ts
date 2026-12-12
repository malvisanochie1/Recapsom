import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Where the login session is kept. On phones it goes in the Keystore, split into small
 * pieces because each Keystore entry is limited in size. On the web it lasts for the tab only.
 */
const CHUNK = 1800;
const isWeb = Platform.OS === 'web';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

function safeKey(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, '_');
}

export const sessionStorage = {
  async getItem(key: string): Promise<string | null> {
    if (isWeb) return globalThis.sessionStorage?.getItem(key) ?? null;
    const base = safeKey(key);
    const count = Number(await SecureStore.getItemAsync(`${base}.n`));
    if (!count) return null;
    const parts = await Promise.all(
      Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(`${base}.${i}`)),
    );
    return parts.some((part) => part === null) ? null : parts.join('');
  },
  async setItem(key: string, value: string): Promise<void> {
    if (isWeb) {
      globalThis.sessionStorage?.setItem(key, value);
      return;
    }
    const base = safeKey(key);
    await this.removeItem(key);
    const parts = value.match(new RegExp(`[\\s\\S]{1,${CHUNK}}`, 'g')) ?? [];
    await Promise.all(parts.map((part, i) => SecureStore.setItemAsync(`${base}.${i}`, part, options)));
    await SecureStore.setItemAsync(`${base}.n`, String(parts.length), options);
  },
  async removeItem(key: string): Promise<void> {
    if (isWeb) {
      globalThis.sessionStorage?.removeItem(key);
      return;
    }
    const base = safeKey(key);
    const count = Number(await SecureStore.getItemAsync(`${base}.n`)) || 0;
    await Promise.all(Array.from({ length: count }, (_, i) => SecureStore.deleteItemAsync(`${base}.${i}`)));
    await SecureStore.deleteItemAsync(`${base}.n`);
  },
};
