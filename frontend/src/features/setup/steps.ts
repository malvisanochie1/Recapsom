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
 * `{botUsername}` in it is replaced by a free bot username made for this person.
 * When `link` is set, the line shows a button that opens it, already filled in where the site allows.
 */
export type Instruction =
  string | { text: string; copy: string } | { text: string; link: string; linkLabel: string };

export interface Step {
  id: 'github' | 'groq' | 'gemini' | 'backblaze' | 'telegram';
  title: string;
  purpose: string;
  instructions: Instruction[];
  fields: Field[];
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
        text: 'No Backblaze account yet? Tap below and press Get Started Free (not Sign In). It is free, with no card. If it only shows a sign-in page, open the link in an Incognito window. Already have an account? Skip this.',
        link: 'https://www.backblaze.com/sign-up/cloud-storage',
        linkLabel: 'Create a free Backblaze account',
      },
      {
        text: 'Open your Backblaze keys. If it opens on Buckets instead, tap Application Keys in the menu on the left (do not create a bucket; the app makes it).',
        link: 'https://secure.backblaze.com/app_keys.htm',
        linkLabel: 'Open Backblaze keys',
      },
      'Tap Add a New Application Key. Backblaze does not let a link fill this in, so only the name needs entering:',
      { text: 'In Name of Key, paste:', copy: 'recapsom' },
      'Leave everything else as it is and tap Create New Key. Copy the keyID and the applicationKey (the applicationKey is shown only once).',
      'Paste both below. The app makes your private storage by itself (about a minute).',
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
    title: 'Telegram',
    purpose: 'Sends you each finished video.',
    instructions: [
      {
        text: "Open BotFather in Telegram (install Telegram first if you don't have it).",
        link: 'https://t.me/BotFather',
        linkLabel: 'Open BotFather',
      },
      { text: 'Send it:', copy: '/newbot' },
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
];

export type FieldKey = string;
