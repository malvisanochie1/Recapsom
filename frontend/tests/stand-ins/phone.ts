import { vi } from 'vitest';

class MemoryStorage {
  private readonly items = new Map<string, string>();
  getItem = (key: string) => this.items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.items.set(key, String(value));
  removeItem = (key: string) => void this.items.delete(key);
  /** Everything kept here, as text, to check what is and is not on the phone. */
  dump = () => JSON.stringify([...this.items]);
}

/** Picks up a phone (or browser) that has never opened Recapsom, or an earlier one again. */
export function usePhone(storage = new MemoryStorage()): MemoryStorage {
  vi.resetModules();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('sessionStorage', new MemoryStorage());
  return storage;
}
