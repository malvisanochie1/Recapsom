/**
 * The job workflow a shared studio runs. It uses the compiled engine image, so a friend's
 * repository never contains or downloads the engine's source.
 */
const SECRET_NAMES = [
  'GROQ_API_KEY',
  'GEMINI_API_KEY',
  'B2_KEY_ID',
  'B2_APP_KEY',
  'B2_BUCKET_NAME',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
];

const RECAP_WORKFLOW = `name: Recap

on:
  workflow_dispatch:
    inputs:
      job:
        required: true
        type: string
      recaps:
        default: "3"
        type: string
      minutes:
        default: "10"
        type: string

permissions:
  contents: read

concurrency:
  group: recap
  cancel-in-progress: false

jobs:
  recap:
    runs-on: ubuntu-latest
    timeout-minutes: 350
    steps:
      - name: Make recaps
        env:
${SECRET_NAMES.map((name) => `          ${name}: \${{ secrets.${name} }}`).join('\n')}
          JOB: \${{ inputs.job }}
          RECAPS: \${{ inputs.recaps }}
          MINUTES: \${{ inputs.minutes }}
        run: |
          set +e
          docker run --rm ${SECRET_NAMES.map((name) => `-e ${name}`).join(' ')} \\
            ghcr.io/malvisanochie1/recapsom-engine:latest run --job "$JOB" --recaps "$RECAPS" --minutes "$MINUTES"
          code=$?
          if [ "$code" = "1" ]; then
            curl -s -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/sendMessage" \\
              --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" \\
              --data-urlencode "text=❌ Recapsom could not start the job. Check the keys in Settings, then run it again." > /dev/null
          fi
          [ "$code" = "0" ]
`;

const RERENDER_WORKFLOW = `name: Re-render

on:
  workflow_dispatch:
    inputs:
      job:
        required: true
        type: string
      recap:
        required: true
        type: string

permissions:
  contents: read

concurrency:
  group: rerender
  cancel-in-progress: false

jobs:
  rerender:
    runs-on: ubuntu-latest
    timeout-minutes: 120
    steps:
      - name: Re-render
        env:
${SECRET_NAMES.map((name) => `          ${name}: \${{ secrets.${name} }}`).join('\n')}
          JOB: \${{ inputs.job }}
          RECAP: \${{ inputs.recap }}
        run: |
          docker run --rm ${SECRET_NAMES.map((name) => `-e ${name}`).join(' ')} \\
            ghcr.io/malvisanochie1/recapsom-engine:latest rerender --job "$JOB" --recap "$RECAP"
`;

const SUGGEST_WORKFLOW = `name: Suggest movies

on:
  workflow_dispatch:

permissions:
  contents: read

jobs:
  suggest:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - name: Send picks
        env:
${SECRET_NAMES.map((name) => `          ${name}: \${{ secrets.${name} }}`).join('\n')}
        run: |
          docker run --rm ${SECRET_NAMES.map((name) => `-e ${name}`).join(' ')} \\
            ghcr.io/malvisanochie1/recapsom-engine:latest suggest
`;

export const SUGGEST_WORKFLOW_FILE = 'suggest-movies.yml';

const FREE_STORAGE_WORKFLOW = SUGGEST_WORKFLOW.replace('name: Suggest movies', 'name: Free up storage')
  .replace('  suggest:', '  free:')
  .replace('- name: Send picks', '- name: Delete finished videos and leftovers')
  .replace('recapsom-engine:latest suggest', 'recapsom-engine:latest free-storage');

export const FREE_STORAGE_WORKFLOW_FILE = 'free-storage.yml';

export const STUDIO_WORKFLOWS = [
  { path: '.github/workflows/recap.yml', content: RECAP_WORKFLOW },
  { path: '.github/workflows/rerender.yml', content: RERENDER_WORKFLOW },
  { path: `.github/workflows/${SUGGEST_WORKFLOW_FILE}`, content: SUGGEST_WORKFLOW },
  { path: `.github/workflows/${FREE_STORAGE_WORKFLOW_FILE}`, content: FREE_STORAGE_WORKFLOW },
];
