/** Account service address and its public key, set at build time. Without them the app runs per device. */
export const SUPABASE_URL = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
export const SUPABASE_KEY = (process.env.EXPO_PUBLIC_SUPABASE_KEY ?? '').trim();

export const hasAccounts =
  /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(SUPABASE_URL) && SUPABASE_KEY.length > 20;

export const MIN_PASSWORD_LENGTH = 10;
export const WEB_ORIGIN = 'https://recapsom.expo.app';
