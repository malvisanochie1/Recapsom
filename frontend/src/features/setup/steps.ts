/** Every key the studio needs, where to get it, and the name it is saved under in GitHub. */
export interface Field {
  key: string;
  label: string;
  placeholder: string;
  isSecret: boolean;
  /** Repository secret name, or null for values only the app uses. */
  secretName: string | null;
  /** Filled in by the app itself, so it is not shown. */
  isAutomatic?: boolean;
}

/**
 * One line of a guide. When `copy` is set, the line shows a Copy button for exactly that value;
 * `{botUsername}` and `{shortName}` in it are replaced by free names made for this person.
 * When `link` is set, the line shows a button that opens it, already filled in where the site allows.
 */
export type Instruction =
  string | { text: string; copy: string } | { text: string; link: string; linkLabel: string };

export interface Step {
  id: 'github' | 'groq' | 'gemini' | 'backblaze' | 'telegram' | 'telegramId';
  title: string;
  purpose: string;
  instructions: Instruction[];
  fields: Field[];
  /** Recaps are made without it. */
  optional?: boolean;
  /** Steps that must be done first, because this one is checked with them. */
  after?: Step['id'][];
}

// GitHub has no free Actions minutes limit for public repositories, so the studio is public; every key
// lives in encrypted secrets and the videos stay in private storage.
const NEW_REPOSITORY =
  'https://github.com/new?name=recapsom-studio&visibility=public' +
  '&description=My+Recapsom+studio+(keys+are+stored+encrypted)';

// Everything GitHub lets a link fill in is filled in: name, description, a one-year expiry and every
// permission. GitHub does not let a link choose the repository, so that one tap stays.
const NEW_TOKEN =
  'https://github.com/settings/personal-access-tokens/new?name=recapsom-app' +
  '&description=Lets+the+Recapsom+app+start+recaps+and+save+your+keys' +
  '&expires_in=366&actions=write&secrets=write&contents=write&workflows=write';

export const STEPS: Step[] = [
  {
    id: 'github',
    title: 'GitHub',
    purpose: 'Runs the heavy work and keeps your keys encrypted.',
    instructions: [
      {
        text: 'Make your studio (no GitHub account yet? sign up free first, then come back). Everything is filled in: just tap Create repository.',
        link: NEW_REPOSITORY,
        linkLabel: 'Create my studio (filled in)',
      },
      {
        text: 'Make a key for it. Everything is filled in except one choice: under Repository access, tap Only select repositories and pick recapsom-studio. Then tap Generate token and copy it.',
        link: NEW_TOKEN,
        linkLabel: 'Make my GitHub key (filled in)',
      },
      'Paste it below. The app finds your studio and checks it by itself.',
    ],
    fields: [
      {
        key: 'githubToken',
        label: 'GitHub key',
        placeholder: 'github_pat_…',
        isSecret: true,
        secretName: null,
      },
      {
        key: 'githubRepo',
        label: 'Studio',
        placeholder: 'your-name/recapsom-studio',
        isSecret: false,
        secretName: null,
        isAutomatic: true,
      },
    ],
  },
  {
    id: 'groq',
    title: 'Groq',
    purpose: 'Listens to the dialogue.',
    instructions: [
      {
        text: 'Open Groq and tap Create API Key.',
        link: 'https://console.groq.com/keys',
        linkLabel: 'Open Groq keys',
      },
      { text: 'For the name, paste:', copy: 'recapsom' },
      'Tap Submit, copy the key and paste it below. It is checked by itself.',
    ],
    fields: [
      { key: 'groqKey', label: 'Groq key', placeholder: 'gsk_…', isSecret: true, secretName: 'GROQ_API_KEY' },
    ],
  },
  {
    id: 'gemini',
    title: 'Gemini',
    purpose: 'Watches every shot and writes the recaps.',
    instructions: [
      {
        text: 'Sign in with your Google account, tap Create API key (if it asks for a project, pick the one it suggests) and copy the key.',
        link: 'https://aistudio.google.com/apikey',
        linkLabel: 'Open Gemini keys',
      },
      'Paste it below. It is checked by itself.',
    ],
    fields: [
      {
        key: 'geminiKey',
        label: 'Gemini key',
        placeholder: 'AIza…',
        isSecret: true,
        secretName: 'GEMINI_API_KEY',
      },
    ],
  },
  {
    id: 'backblaze',
    title: 'Backblaze',
    purpose: 'Stores movies and finished videos privately.',
    instructions: [
      {
        text: 'New to Backblaze? Tap the button below, then tap Get Started Free and make your free account (no card needed). Already have an account? Skip to the next line.',
        link: 'https://www.backblaze.com/sign-up/cloud-storage',
        linkLabel: 'Create a free Backblaze account',
      },
      {
        text: 'Tap the button below. If you see a page called Buckets instead, tap Application Keys in the menu on the left.',
        link: 'https://secure.backblaze.com/app_keys.htm',
        linkLabel: 'Open Backblaze keys',
      },
      'Tap the button Add a New Application Key.',
      { text: 'In the box Name of Key, paste this name:', copy: 'recapsom' },
      'Do not change anything else. Tap Create New Key at the bottom.',
      'Backblaze now shows two codes, keyID and applicationKey. Copy each one and paste it in the matching box below. Copy them now: the applicationKey is shown only once.',
      'Do not tap Create a Bucket. Recapsom makes your storage by itself, and a second key that opens only that storage. Only the second one is kept.',
    ],
    fields: [
      { key: 'b2KeyId', label: 'keyID', placeholder: '00…', isSecret: false, secretName: 'B2_KEY_ID' },
      {
        key: 'b2AppKey',
        label: 'applicationKey',
        placeholder: 'K00…',
        isSecret: true,
        secretName: 'B2_APP_KEY',
      },
      {
        key: 'b2Bucket',
        label: 'Storage',
        placeholder: 'recapsom-…',
        isSecret: false,
        secretName: 'B2_BUCKET_NAME',
        isAutomatic: true,
      },
    ],
  },
  {
    id: 'telegram',
    title: 'Telegram bot (optional)',
    purpose: 'Messages you when a recap is ready, and lets you run the studio by chat.',
    optional: true,
    instructions: [
      {
        text: "Open BotFather in Telegram (install Telegram first if you don't have it).",
        link: 'https://t.me/BotFather',
        linkLabel: 'Open BotFather',
      },
      {
        text: 'Send it (your own Telegram account can make this bot; no new account needed):',
        copy: '/newbot',
      },
      { text: 'When it asks for a name, send:', copy: 'Recapsom' },
      { text: 'When it asks for a username, send:', copy: '{botUsername}' },
      'Copy the token BotFather sends back and paste it below. Everything else fills in by itself.',
    ],
    fields: [
      {
        key: 'telegramToken',
        label: 'Bot token',
        placeholder: '123456:ABC…',
        isSecret: true,
        secretName: 'TELEGRAM_BOT_TOKEN',
      },
      {
        key: 'telegramChatId',
        label: 'Chat ID',
        placeholder: '123456789',
        isSecret: false,
        secretName: 'TELEGRAM_CHAT_ID',
        isAutomatic: true,
      },
    ],
  },
  {
    id: 'telegramId',
    title: 'Telegram ID (optional)',
    purpose: 'Send movies to your bot, and get the full videos in the chat, up to 2 GB each.',
    optional: true,
    after: ['github', 'telegram'],
    instructions: [
      {
        text: 'Open Telegram’s own page. Type your phone number with its country code (like +234…) and tap Next.',
        link: 'https://my.telegram.org/auth?to=apps',
        linkLabel: 'Open my.telegram.org',
      },
      'Telegram sends a code to your Telegram app, not by SMS. Type it on the page and tap Sign In.',
      'If you see a menu, tap API development tools. If you already see App api_id, skip to the last line.',
      { text: 'In App title, paste:', copy: 'Recapsom' },
      { text: 'In Short name, paste:', copy: '{shortName}' },
      'Leave everything else as it is and tap Create application. If it only says ERROR, turn off any VPN or ad blocker and tap it again.',
      'Copy App api_id and App api_hash into the boxes below. Keep them to yourself, like a password.',
    ],
    fields: [
      {
        key: 'telegramApiId',
        label: 'App api_id',
        placeholder: '12345678',
        isSecret: false,
        secretName: 'TELEGRAM_API_ID',
      },
      {
        key: 'telegramApiHash',
        label: 'App api_hash',
        placeholder: '32 letters and numbers',
        isSecret: true,
        secretName: 'TELEGRAM_API_HASH',
      },
    ],
  },
];

export type StepId = Step['id'];
export type FieldKey = string;

export function stepOf(id: StepId): Step {
  return STEPS.find((step) => step.id === id)!;
}

export function isFilled(step: Step, values: Record<string, string>): boolean {
  return step.fields.every((field) => (values[field.key] ?? '').trim());
}
