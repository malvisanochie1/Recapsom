import { router, useGlobalSearchParams, usePathname } from 'expo-router';
import { useEffect } from 'react';

import { isSignedIn } from './account.api';
import { hasAccounts } from './config';

/** A page of this app to go on to after logging in, and nothing else: never an address from outside. */
export function safeNext(next: unknown): string | null {
  return typeof next === 'string' && /^\/(?![/\\])[\w/?=&%.()-]*$/.test(next) ? next : null;
}

/**
 * For pages people reach from a link (the bot sends them, say): someone who isn't logged in here logs in first and is
 * then brought straight to the page they wanted.
 */
export function useSignInGuard(): void {
  const path = usePathname();
  const params = useGlobalSearchParams<Record<string, string>>();
  const query = new URLSearchParams(params).toString();
  useEffect(() => {
    if (!hasAccounts) return;
    void isSignedIn()
      .catch(() => false)
      .then((isIn) => {
        if (!isIn)
          router.replace({ pathname: '/account', params: { next: query ? `${path}?${query}` : path } });
      });
    // Asked once, when the page opens.
  }, []);
}
