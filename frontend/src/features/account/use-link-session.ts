import * as Linking from 'expo-linking';
import { useEffect, useState } from 'react';

import { signInFromLink, type LinkResult } from './account.api';

/** Signs in from the email button's link, if this screen was opened by one. */
export function useLinkSession(): LinkResult | null {
  const url = Linking.useURL();
  const [result, setResult] = useState<LinkResult | null>(null);

  useEffect(() => {
    let isCurrent = true;
    void signInFromLink(url)
      .catch((): LinkResult => ({ kind: 'expired' }))
      .then((next) => {
        if (isCurrent) setResult(next);
      });
    return () => {
      isCurrent = false;
    };
  }, [url]);

  return result;
}
