/** What the keys Recapsom uses look like, so one saved by mistake is caught before it is ever published. */
export const KEY_PATTERNS: Record<string, RegExp> = {
  "Groq key": /\bgsk_[A-Za-z0-9]{40,}/,
  "Google key": /\bAIza[A-Za-z0-9_-]{35}/,
  "new Google key": /\bAQ\.[A-Za-z0-9_-]{40,}/,
  "Telegram bot token": /\b\d{8,11}:AA[A-Za-z0-9_-]{33}/,
  "GitHub token": /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/,
  "Backblaze key": /\bK\d{3}[A-Za-z0-9+/]{27}(?![A-Za-z0-9+/=])/,
  "Supabase key": /\bsb(?:_secret|p|_publishable)_[A-Za-z0-9_]{20,}/,
  "signed token": /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}/,
  "Hugging Face token": /\bhf_[A-Za-z0-9]{30,}/,
  "private key": /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/,
};

/** The kinds of key a text contains. The keys themselves are never returned, so they can't reach a log. */
export function keysIn(text: string): string[] {
  return Object.entries(KEY_PATTERNS)
    .filter(([, pattern]) => pattern.test(text))
    .map(([kind]) => kind);
}
