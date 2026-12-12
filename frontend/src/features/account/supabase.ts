import 'react-native-url-polyfill/auto';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import { hasAccounts, SUPABASE_KEY, SUPABASE_URL } from './config';
import { sessionStorage } from './session-storage';

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (!hasAccounts) throw new Error('Accounts are not switched on in this build.');
  client ??= createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: {
      storage: sessionStorage,
      persistSession: true,
      autoRefreshToken: true,
      // Email-button links are read by the auth screens themselves, the same way on phone and web.
      detectSessionInUrl: false,
      flowType: 'implicit',
    },
  });
  return client;
}
