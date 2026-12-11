import { useEffect, useState } from 'react';

interface Persisted {
  persist: { hasHydrated: () => boolean; onFinishHydration: (callback: () => void) => () => void };
}

/** True once every given persisted store has loaded from disk. */
export function useHydrated(...stores: Persisted[]): boolean {
  const check = () => stores.every((store) => store.persist.hasHydrated());
  const [isHydrated, setHydrated] = useState(check);
  useEffect(() => {
    if (isHydrated) return;
    const unsubscribes = stores.map((store) => store.persist.onFinishHydration(() => setHydrated(check())));
    setHydrated(check());
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
    // Subscribing once is intended: the store list never changes during a screen's life.
  }, []);
  return isHydrated;
}
