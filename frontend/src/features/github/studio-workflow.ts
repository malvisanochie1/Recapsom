/**
 * The job workflow a shared studio runs. It uses the compiled engine image, so a friend's
 * repository never contains or downloads the engine's source.
 */
const WEB_ORIGIN = 'https://recapsom.expo.app';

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
          ORIGIN: ${WEB_ORIGIN}
        run: |
          set -euo pipefail
          # Each stop names its reason in a "recapsom" note, so the app can tell the person what to fix.
          stop() { echo "::error title=recapsom::$1"; exit 1; }
          auth=$(curl -fsS -u "$B2_KEY_ID:$B2_APP_KEY" https://api.backblazeb2.com/b2api/v3/b2_authorize_account) \\
            || stop key-refused
          token=$(jq -r .authorizationToken <<<"$auth"); echo "::add-mask::$token"
          api=$(jq -r .apiInfo.storageApi.apiUrl <<<"$auth"); account=$(jq -r .accountId <<<"$auth")
          b2() { curl -sS -H "Authorization: $token" -H "Content-Type: application/json" -d "$2" "$api/b2api/v3/$1"; }
          cors=$(jq -nc --arg o "$ORIGIN" '[{corsRuleName:"recapsomWebApp",allowedOrigins:[$o],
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
`;

export const PREPARE_STORAGE_WORKFLOW_FILE = 'prepare-storage.yml';

export const STUDIO_WORKFLOWS = [
  { path: '.github/workflows/recap.yml', content: RECAP_WORKFLOW },
  { path: '.github/workflows/rerender.yml', content: RERENDER_WORKFLOW },
  { path: `.github/workflows/${SUGGEST_WORKFLOW_FILE}`, content: SUGGEST_WORKFLOW },
  { path: `.github/workflows/${FREE_STORAGE_WORKFLOW_FILE}`, content: FREE_STORAGE_WORKFLOW },
  { path: `.github/workflows/${PREPARE_STORAGE_WORKFLOW_FILE}`, content: PREPARE_STORAGE_WORKFLOW },
];
