/**
 * The job workflow a shared studio runs. It uses the compiled engine image, so a friend's
 * repository never contains or downloads the engine's source.
 */
import { SUPABASE_URL } from '@/features/account/config';
import { isTrial, serverFunction } from '@/lib/release';

const SERVER = SUPABASE_URL ? `${SUPABASE_URL}/functions/v1` : '';
// Where a stopped run reports itself, so the owner sees why without asking for screenshots.
const REPORT_URL = SERVER && `${SERVER}/report`;
// Where a run saves how far it is and asks who made the movie, with this studio's own token.
const DOOR_URL = SERVER && `${SERVER}/${serverFunction('door')}`;

const SECRET_NAMES = [
  'GROQ_API_KEY',
  'GEMINI_API_KEY',
  'B2_KEY_ID',
  'B2_APP_KEY',
  'B2_BUCKET_NAME',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  // Optional: with these, movies come in from Telegram and full videos go out to it.
  'TELEGRAM_API_ID',
  'TELEGRAM_API_HASH',
  'RECAPSOM_REPORT_TOKEN',
];

const SECRET_ENV = [
  ...SECRET_NAMES.map((name) => `          ${name}: \${{ secrets.${name} }}`),
  `          RECAPSOM_DOOR_URL: ${DOOR_URL}`,
].join('\n');
// GITHUB_ACTIONS tells the engine to leave its reason where the app and the report can read it.
const PASSED_ON = [...SECRET_NAMES, 'RECAPSOM_DOOR_URL', 'GITHUB_ACTIONS']
  .map((name) => `-e ${name}`)
  .join(' ');
const IMAGE = `ghcr.io/malvisanochie1/recapsom-engine:${isTrial ? 'trial' : 'latest'}`;
const ENGINE = `docker run --rm ${PASSED_ON} ${IMAGE}`;

// One thing at a time in a studio: recaps, zoom changes and the daily tidy wait for each other, in the order asked.
const IN_LINE = `concurrency:
  group: recap
  cancel-in-progress: false
  queue: max
`;

// The last movie waits here, locked with the studio's own key, so the next run doesn't download it again.
const CACHE = '0057852bfaa89a56745cba8c7296529d2fc39830 # v4';
const TAKE_MOVIE_STEP = `      - name: The movie from last time
        uses: actions/cache/restore@${CACHE}
        with:
          path: movies
          key: movie-\${{ github.run_id }}
          restore-keys: movie-
`;
const KEEP_MOVIE_STEP = `      - name: Keep the movie for next time
        if: always() && hashFiles('movies/new') != ''
        uses: actions/cache/save@${CACHE}
        with:
          path: movies
          key: movie-\${{ github.run_id }}
`;
const OPEN_SHELF = 'mkdir -p movies && rm -f movies/new && chmod 777 movies';
const ENGINE_WITH_MOVIE = `docker run --rm ${PASSED_ON} -e RECAPSOM_MOVIES=/movies -v "$PWD/movies:/movies" ${IMAGE}`;

// Every engine line also goes to a file, so a stop can send its last lines to the owner. With "pipefail" a stopped
// engine still counts as a stopped run.
const KEEP_OUTPUT = '2>&1 | tee -a "$RUNNER_TEMP/recapsom.log"';

// A studio's logs can be read by anyone, so the recap's number is blanked out of them.
const HIDE_JOB_STEP = `      - name: Keep the recap's number private
        run: |
          job=$(jq -r .inputs.job "$GITHUB_EVENT_PATH")
          echo "::add-mask::$job"
          echo "::add-mask::\${job#*:}"
`;

/**
 * The last step of every studio job: when the run stopped, it sends the engine's reason and its last
 * lines to Recapsom with this studio's report token. Every key is blanked out of the lines first.
 */
const REPORT_STEP = `      - name: Tell Recapsom
        if: failure() || cancelled()
        env:
${SECRET_ENV}
          HOW: \${{ job.status }}
          SOURCE: \${{ github.workflow }}
          JOB: \${{ inputs.job }}
          RUN: \${{ github.run_id }}
          URL: ${REPORT_URL}
        run: |
          [ -n "$RECAPSOM_REPORT_TOKEN" ] && [ -n "$URL" ] || exit 0
          log=$(tail -n 60 "$RUNNER_TEMP/recapsom.log" 2>/dev/null || true)
          for value in ${SECRET_NAMES.map((name) => `"$${name}"`).join(' ')}; do
            if [ \${#value} -ge 6 ]; then log=\${log//"$value"/[key]}; fi
          done
          reason=$( (grep -o 'title=recapsom::.*' <<<"$log" || true) | tail -n 1 | sed 's/^title=recapsom:://')
          if [ -z "$reason" ] && [ "$HOW" = "cancelled" ]; then
            reason="Stopped by the person, or it ran out of GitHub's time. Nothing broke."
          fi
          jq -nc --arg token "$RECAPSOM_REPORT_TOKEN" --arg source "$SOURCE" --arg job "$JOB" --arg reason "$reason" \\
            --arg log "$log" --arg run "$RUN" '{token:$token,source:$source,job:$job,reason:$reason,log:$log,run:$run}' \\
            | curl -sS -m 20 -o /dev/null -X POST -H "Content-Type: application/json" --data @- "$URL" || true
`;

const RECAP_WORKFLOW = `name: Recap
run-name: Recap \${{ inputs.job }}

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
      voice:
        default: ""
        type: string
      language:
        default: ""
        type: string
      captions:
        default: ""
        type: string
      speed:
        default: ""
        type: string

permissions:
  contents: read

${IN_LINE}
jobs:
  recap:
    runs-on: ubuntu-latest
    timeout-minutes: 350
    steps:
${HIDE_JOB_STEP}${TAKE_MOVIE_STEP}      - name: Make recaps
        env:
${SECRET_ENV}
          JOB: \${{ inputs.job }}
          RECAPS: \${{ inputs.recaps }}
          MINUTES: \${{ inputs.minutes }}
          VOICE: \${{ inputs.voice }}
          LANGUAGE: \${{ inputs.language }}
          CAPTIONS: \${{ inputs.captions }}
          SPEED: \${{ inputs.speed }}
        run: |
          ${OPEN_SHELF}
          set +e
          # Blank choices keep what the job itself asked for.
          choices=()
          if [ -n "$VOICE" ]; then choices+=(--voice "$VOICE"); fi
          if [ -n "$LANGUAGE" ]; then choices+=(--language "$LANGUAGE"); fi
          if [ -n "$CAPTIONS" ]; then choices+=(--captions "$CAPTIONS"); fi
          if [ -n "$SPEED" ]; then choices+=(--speed "$SPEED"); fi
          ${ENGINE_WITH_MOVIE} run --job "$JOB" --recaps "$RECAPS" --minutes "$MINUTES" "\${choices[@]}" ${KEEP_OUTPUT}
          code=\${PIPESTATUS[0]}
          if [ "$code" = "1" ] && [ -n "$TELEGRAM_BOT_TOKEN" ]; then
            curl -s -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/sendMessage" \\
              --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" \\
              --data-urlencode "text=❌ This recap could not start. Open it in the app to see why and what to do." > /dev/null
          fi
          [ "$code" = "0" ]
${KEEP_MOVIE_STEP}${REPORT_STEP}`;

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

${IN_LINE}
jobs:
  rerender:
    runs-on: ubuntu-latest
    timeout-minutes: 120
    steps:
${HIDE_JOB_STEP}${TAKE_MOVIE_STEP}      - name: Re-render
        env:
${SECRET_ENV}
          JOB: \${{ inputs.job }}
          RECAP: \${{ inputs.recap }}
        run: |
          ${OPEN_SHELF}
          set -o pipefail
          ${ENGINE_WITH_MOVIE} rerender --job "$JOB" --recap "$RECAP" ${KEEP_OUTPUT}
${KEEP_MOVIE_STEP}${REPORT_STEP}`;

const KIT_WORKFLOW = `name: Posting kit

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
  group: kit
  cancel-in-progress: false

jobs:
  kit:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
${HIDE_JOB_STEP}      - name: Posting kit
        env:
${SECRET_ENV}
          JOB: \${{ inputs.job }}
          RECAP: \${{ inputs.recap }}
        run: |
          set -o pipefail
          ${ENGINE} kit --job "$JOB" --recap "$RECAP" ${KEEP_OUTPUT}
${REPORT_STEP}`;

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
${SECRET_ENV}
        run: |
          set -o pipefail
          ${ENGINE} suggest ${KEEP_OUTPUT}
${REPORT_STEP}`;

export const SUGGEST_WORKFLOW_FILE = 'suggest-movies.yml';

const FREE_STORAGE_WORKFLOW = `name: Free up storage

on:
  workflow_dispatch:
    inputs:
      until:
        description: Delete everything finished up to this moment, in seconds since 1970 (0 only lists what is stored)
        type: string
        default: ""

permissions:
  contents: read

concurrency:
  group: free-storage
  cancel-in-progress: false

jobs:
  free:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - name: Delete what was approved, and leftovers
        env:
${SECRET_ENV}
          UNTIL: \${{ inputs.until }}
        run: |
          set -o pipefail
          approved=()
          if [ -n "$UNTIL" ]; then approved=(--until "$UNTIL"); fi
          ${ENGINE} free-storage "\${approved[@]}" ${KEEP_OUTPUT}
${REPORT_STEP}`;

export const FREE_STORAGE_WORKFLOW_FILE = 'free-storage.yml';

/** Once a day: videos and movies whose week is over are deleted, after a reminder the day before. */
const TIDY_WORKFLOW = `name: Tidy storage

on:
  schedule:
    - cron: "23 5 * * *"
  workflow_dispatch:

permissions:
  contents: read

${IN_LINE}
jobs:
  tidy:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - name: Delete what is a week old
        env:
${SECRET_ENV}
        run: |
          set -o pipefail
          ${ENGINE} tidy ${KEEP_OUTPUT}
${REPORT_STEP}`;

export const TIDY_WORKFLOW_FILE = 'tidy.yml';

/** Signs in to Telegram the way a recap does, so a wrong Telegram ID is found while it is being added. */
const CHECK_TELEGRAM_WORKFLOW = `name: Check Telegram

on:
  workflow_dispatch:

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - name: Sign in
        env:
${SECRET_ENV}
        run: ${ENGINE} check-telegram
`;

export const CHECK_TELEGRAM_WORKFLOW_FILE = 'check-telegram.yml';

export const STUDIO_WORKFLOWS = [
  { path: '.github/workflows/recap.yml', content: RECAP_WORKFLOW },
  { path: '.github/workflows/rerender.yml', content: RERENDER_WORKFLOW },
  { path: '.github/workflows/kit.yml', content: KIT_WORKFLOW },
  { path: `.github/workflows/${SUGGEST_WORKFLOW_FILE}`, content: SUGGEST_WORKFLOW },
  { path: `.github/workflows/${FREE_STORAGE_WORKFLOW_FILE}`, content: FREE_STORAGE_WORKFLOW },
  { path: `.github/workflows/${TIDY_WORKFLOW_FILE}`, content: TIDY_WORKFLOW },
  { path: `.github/workflows/${CHECK_TELEGRAM_WORKFLOW_FILE}`, content: CHECK_TELEGRAM_WORKFLOW },
];
