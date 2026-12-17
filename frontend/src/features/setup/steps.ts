/** Every key the studio needs, where to get it, and the name it is saved under in GitHub. */
export interface Field {
  key: string;
  label: string;
  placeholder: string;
  isSecret: boolean;
  /** Repository secret name, or null for values only the app uses. */
  secretName: string | null;
}

/** One line of a guide. When `copy` is set, the line shows a Copy button for exactly that value. */
export type Instruction = string | { text: string; copy: string };

export interface Step {
  id: 'github' | 'groq' | 'gemini' | 'backblaze' | 'telegram';
  title: string;
  purpose: string;
  link: string;
  linkLabel: string;
  instructions: Instruction[];
  fields: Field[];
}

export const STEPS: Step[] = [
  {
    id: 'github',
    title: 'GitHub',
    purpose: 'Runs the heavy work and keeps your keys encrypted.',
    // Everything GitHub lets a link fill in is filled in: name, description, a one-year expiry and every
    // permission. GitHub does not let a link choose the repository, so that one tap stays.
    link:
      'https://github.com/settings/personal-access-tokens/new?name=recapsom-app' +
      '&description=Lets+the+Recapsom+app+start+recaps+and+save+your+keys' +
      '&expires_in=366&actions=write&secrets=write&contents=write&workflows=write',
    linkLabel: 'Make a GitHub token (filled in for you)',
    instructions: [
      'Tap the button below. The name, expiry and permissions are already filled in.',
      'Under Repository access, tap Only select repositories and choose your Recapsom repository (GitHub does not let a link pick it).',
      'Tap Generate token, copy it, and paste it below. Your repository fills in by itself.',
    ],
    fields: [
      { key: 'githubToken', label: 'Token', placeholder: 'github_pat_…', isSecret: true, secretName: null },
      {
        key: 'githubRepo',
        label: 'Repository',
        placeholder: 'your-name/Recapsom',
        isSecret: false,
        secretName: null,
      },
    ],
  },
  {
    id: 'groq',
    title: 'Groq',
    purpose: 'Listens to the dialogue.',
    link: 'https://console.groq.com/keys',
    linkLabel: 'Open Groq keys',
    instructions: [
      'Tap Create API Key.',
      { text: 'For the name, paste:', copy: 'recapsom' },
      'Tap Submit, copy the key it shows (it starts with gsk_), and paste it below.',
    ],
    fields: [
      { key: 'groqKey', label: 'API key', placeholder: 'gsk_…', isSecret: true, secretName: 'GROQ_API_KEY' },
    ],
  },
  {
    id: 'gemini',
    title: 'Gemini',
    purpose: 'Watches every shot and writes the recaps.',
    link: 'https://aistudio.google.com/apikey',
    linkLabel: 'Open Gemini keys',
    instructions: [
      'Tap Create API key. If it asks for a project, pick the suggested one.',
      'Copy the key it shows (it starts with AIza) and paste it below.',
    ],
    fields: [
      {
        key: 'geminiKey',
        label: 'API key',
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
    link: 'https://secure.backblaze.com/b2_buckets.htm',
    linkLabel: 'Open Backblaze buckets',
    instructions: [
      'Tap Create a Bucket. Keep Files in Bucket on Private.',
      {
        text: 'For the bucket name, paste (if it is taken, add your name at the end):',
        copy: 'recapsom-videos',
      },
      'Then open Application Keys (left menu) and tap Add a New Application Key.',
      { text: 'For the key name, paste:', copy: 'recapsom' },
      'Allow access to: your recapsom-videos bucket. Type of access: Read and Write. Tap Create New Key.',
      'Paste the bucket name, keyID and applicationKey below (the applicationKey is shown only once).',
    ],
    fields: [
      {
        key: 'b2Bucket',
        label: 'Bucket name',
        placeholder: 'recapsom-videos',
        isSecret: false,
        secretName: 'B2_BUCKET_NAME',
      },
      { key: 'b2KeyId', label: 'keyID', placeholder: '00…', isSecret: false, secretName: 'B2_KEY_ID' },
      {
        key: 'b2AppKey',
        label: 'applicationKey',
        placeholder: 'K00…',
        isSecret: true,
        secretName: 'B2_APP_KEY',
      },
    ],
  },
  {
    id: 'telegram',
    title: 'Telegram',
    purpose: 'Sends you each finished link.',
    link: 'https://t.me/BotFather',
    linkLabel: 'Open BotFather',
    instructions: [
      { text: 'Send BotFather this message:', copy: '/newbot' },
      { text: 'When it asks for a name, send:', copy: 'Recapsom' },
      'When it asks for a username, send any name ending in bot, for example recapsom_yourname_bot.',
      'Copy the token it sends you and paste it below.',
      'Open your new bot, tap Start, then tap Find my chat ID below.',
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
      },
    ],
  },
];

export type FieldKey = string;
