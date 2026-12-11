/** Every key the studio needs, where to get it, and the name it is saved under in GitHub. */
export interface Field {
  key: string;
  label: string;
  placeholder: string;
  isSecret: boolean;
  /** Repository secret name, or null for values only the app uses. */
  secretName: string | null;
}

export interface Step {
  id: 'github' | 'groq' | 'gemini' | 'backblaze' | 'telegram';
  title: string;
  purpose: string;
  link: string;
  linkLabel: string;
  instructions: string[];
  fields: Field[];
}

export const STEPS: Step[] = [
  {
    id: 'github',
    title: 'GitHub',
    purpose: 'Runs the heavy work and keeps your keys encrypted.',
    link: 'https://github.com/settings/personal-access-tokens/new',
    linkLabel: 'Make a GitHub token',
    instructions: [
      'Name it recapsom-app. Repository access: Only select repositories, pick your Recapsom repo.',
      'Permissions: Actions and Secrets Read and write, Contents Read-only. Setting up a new studio? Make Contents and Workflows Read and write too.',
      'Generate it, copy it, and paste it here with your repository name.',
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
    linkLabel: 'Make a Groq key',
    instructions: ['Tap Create API Key, name it recapsom, then copy it.'],
    fields: [
      { key: 'groqKey', label: 'API key', placeholder: 'gsk_…', isSecret: true, secretName: 'GROQ_API_KEY' },
    ],
  },
  {
    id: 'gemini',
    title: 'Gemini',
    purpose: 'Watches every shot and writes the recaps.',
    link: 'https://aistudio.google.com/apikey',
    linkLabel: 'Make a Gemini key',
    instructions: ['Tap Create API key, then copy it.'],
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
    linkLabel: 'Open Backblaze',
    instructions: [
      'Create a private bucket (for example recapsom-videos).',
      'In Application Keys, add a key limited to that bucket with Read and Write.',
      'Copy the keyID and applicationKey from the same screen.',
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
      'Send /newbot, choose a name and a username ending in "bot", then copy the token.',
      'Open your new bot and tap Start, then tap Find my chat ID below.',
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
