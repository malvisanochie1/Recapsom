/**
 * The job workflow a shared studio runs. It uses the compiled engine image, so a friend's
 * repository never contains or downloads the engine's source.
 */
import { SUPABASE_URL, WEB_ORIGIN } from '@/features/account/config';
import { isTrial } from '@/lib/release';

const TRIAL_ORIGIN = 'https://recapsom--trial.expo.app';
// The websites that may open the studio's storage: the live one, and the trial one only for a studio set up there.
const WEB_ORIGINS = JSON.stringify(isTrial ? [WEB_ORIGIN, TRIAL_ORIGIN] : [WEB_ORIGIN]);
// Where a stopped run reports itself, so the owner sees why without asking for screenshots.
const REPORT_URL = SUPABASE_URL ? `${SUPABASE_URL}/functions/v1/report` : '';

const SECRET_NAMES = [
  'GROQ_API_KEY',
  'GEMINI_API_KEY',
  'B2_KEY_ID',
  'B2_APP_KEY',
  'B2_BUCKET_NAME',
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  // Optional: with these, videos of any size go to Telegram as files, and recaps credit the film's makers.
  'TELEGRAM_API_ID',
  'TELEGRAM_API_HASH',
  'TMDB_TOKEN',
];

const SECRET_ENV = SECRET_NAMES.map((name) => `          ${name}: \${{ secrets.${name} }}`).join('\n');
const PASSED_ON = SECRET_NAMES.map((name) => `-e ${name}`).join(' ');
const IMAGE = `ghcr.io/malvisanochie1/recapsom-engine:${isTrial ? 'trial' : 'latest'}`;
const ENGINE = `docker run --rm ${PASSED_ON} ${IMAGE}`;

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
          REPORT_TOKEN: \${{ secrets.RECAPSOM_REPORT_TOKEN }}
          SOURCE: \${{ github.workflow }}
          JOB: \${{ inputs.job }}
          RUN: \${{ github.run_id }}
          URL: ${REPORT_URL}
        run: |
          [ -n "$REPORT_TOKEN" ] && [ -n "$URL" ] || exit 0
          log=$(tail -n 60 "$RUNNER_TEMP/recapsom.log" 2>/dev/null || true)
          for value in ${SECRET_NAMES.map((name) => `"$${name}"`).join(' ')}; do
            if [ \${#value} -ge 6 ]; then log=\${log//"$value"/[key]}; fi
          done
          reason=$( (grep -o 'title=recapsom::.*' <<<"$log" || true) | tail -n 1 | sed 's/^title=recapsom:://')
          jq -nc --arg token "$REPORT_TOKEN" --arg source "$SOURCE" --arg job "$JOB" --arg reason "$reason" \\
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

concurrency:
  group: recap
  cancel-in-progress: false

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
          if [ "$code" = "1" ]; then
            curl -s -X POST "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/sendMessage" \\
              --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" \\
              --data-urlencode "text=❌ Recapsom could not start the job. Check the keys in Settings, then run it again." > /dev/null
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

concurrency:
  group: rerender
  cancel-in-progress: false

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

/**
 * Makes the studio's private storage from one Backblaze key: a private bucket that keeps only the
 * latest copy of each file (old copies would quietly fill the free 10 GB), open to the web app.
 * Prints nothing but the outcome, since a public repository's logs can be read by anyone.
 */
const PREPARE_STORAGE_WORKFLOW = `name: Prepare storage

on:
  workflow_dispatch:

permissions:
  contents: read

jobs:
  prepare:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - name: Make the private storage
        env:
          B2_KEY_ID: \${{ secrets.B2_KEY_ID }}
          B2_APP_KEY: \${{ secrets.B2_APP_KEY }}
          B2_BUCKET_NAME: \${{ secrets.B2_BUCKET_NAME }}
          ORIGINS: '${WEB_ORIGINS}'
        run: |
          set -euo pipefail
          # Each stop names its reason in a "recapsom" note, so the app can tell the person what to fix.
          stop() { echo "::error title=recapsom::$1" | tee -a "$RUNNER_TEMP/recapsom.log"; exit 1; }
          auth=$(curl -fsS -u "$B2_KEY_ID:$B2_APP_KEY" https://api.backblazeb2.com/b2api/v3/b2_authorize_account) \\
            || stop key-refused
          token=$(jq -r .authorizationToken <<<"$auth"); echo "::add-mask::$token"
          api=$(jq -r .apiInfo.storageApi.apiUrl <<<"$auth"); account=$(jq -r .accountId <<<"$auth")
          b2() { curl -sS -H "Authorization: $token" -H "Content-Type: application/json" -d "$2" "$api/b2api/v3/$1"; }
          cors=$(jq -nc --argjson o "$ORIGINS" '[{corsRuleName:"recapsomWebApp",allowedOrigins:$o,
            allowedOperations:["s3_get","s3_head","s3_put","s3_post","s3_delete"],allowedHeaders:["*"],
            exposeHeaders:["ETag"],maxAgeSeconds:3600}]')
          keep='[{"fileNamePrefix":"","daysFromHidingToDeleting":1,"daysFromUploadingToHiding":null}]'
          found=$(b2 b2_list_buckets "$(jq -nc --arg a "$account" --arg b "$B2_BUCKET_NAME" '{accountId:$a,bucketName:$b}')")
          id=$(jq -r '.buckets[0].bucketId // empty' <<<"$found")
          if [ -z "$id" ]; then
            made=$(b2 b2_create_bucket "$(jq -nc --arg a "$account" --arg b "$B2_BUCKET_NAME" --argjson c "$cors" \\
              --argjson l "$keep" '{accountId:$a,bucketName:$b,bucketType:"allPrivate",corsRules:$c,lifecycleRules:$l}')")
            code=$(jq -r '.code // empty' <<<"$made")
            [ "$code" = "duplicate_bucket_name" ] && stop name-taken
            [ "$code" = "unauthorized" ] && stop key-cannot-make-storage
            jq -e .bucketId <<<"$made" > /dev/null || stop "storage-$code"
            echo "Storage made."
          else
            updated=$(b2 b2_update_bucket "$(jq -nc --arg a "$account" --arg i "$id" --argjson c "$cors" \\
              --argjson l "$keep" '{accountId:$a,bucketId:$i,corsRules:$c,lifecycleRules:$l}')")
            jq -e .bucketId <<<"$updated" > /dev/null || stop "storage-$(jq -r '.code // empty' <<<"$updated")"
            echo "Storage ready."
          fi
${REPORT_STEP}`;

export const PREPARE_STORAGE_WORKFLOW_FILE = 'prepare-storage.yml';

export const STUDIO_WORKFLOWS = [
  { path: '.github/workflows/recap.yml', content: RECAP_WORKFLOW },
  { path: '.github/workflows/rerender.yml', content: RERENDER_WORKFLOW },
  { path: '.github/workflows/kit.yml', content: KIT_WORKFLOW },
  { path: `.github/workflows/${SUGGEST_WORKFLOW_FILE}`, content: SUGGEST_WORKFLOW },
  { path: `.github/workflows/${FREE_STORAGE_WORKFLOW_FILE}`, content: FREE_STORAGE_WORKFLOW },
  { path: `.github/workflows/${PREPARE_STORAGE_WORKFLOW_FILE}`, content: PREPARE_STORAGE_WORKFLOW },
];
