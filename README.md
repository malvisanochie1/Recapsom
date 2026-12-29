<div align="center">

<img src="docs/icon.webp" width="96" alt="Recapsom icon" />

# Recapsom

**One movie in. Several gripping, lesson-driven recaps out.**

![Android](https://img.shields.io/badge/Android-first-0B0B0D?logo=android&logoColor=E8B04A)
![Expo](https://img.shields.io/badge/Expo-SDK%2058-0B0B0D?logo=expo&logoColor=E8B04A)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-0B0B0D?logo=typescript&logoColor=E8B04A)
![Version](https://img.shields.io/badge/version-1.0.0-0B0B0D)

</div>

<table align="center">
  <tr>
    <td><img src="docs/screenshots/welcome.webp" width="200" alt="Welcome" /></td>
    <td><img src="docs/screenshots/setup.webp" width="200" alt="Setup" /></td>
    <td><img src="docs/screenshots/studio.webp" width="200" alt="Studio" /></td>
    <td><img src="docs/screenshots/recaps.webp" width="200" alt="Recaps" /></td>
  </tr>
</table>

## About

Recapsom turns a movie you have the right to use into ready-to-post recap videos. It studies the film once, finds
its deepest and most relatable lessons, and tells the whole story through each one: a full landscape recap for
YouTube and Facebook, the same full recap in tall format for TikTok and Instagram, and a complete 3-minute
version. The heavy work runs in the cloud, so the
phone only starts jobs and plays the results.

## Features

| | |
| --- | --- |
| **Studied once, cut many times** | One pass over every shot and line of dialogue feeds every recap made from that movie. |
| **Hooked in the first breath** | Scripts open on the twist, keep a curiosity gap every minute, and end on one quotable line. |
| **Real moments, real sound** | Short clips play with their original audio; the rest is footage under the narration. |
| **A camera that follows the story** | Slow, eased zooms glide toward whatever the narration is talking about. |
| **Built-in copyright care** | Short cuts, out of film order, little original sound, no music, and a risk meter on every recap. |
| **Private links** | A watch page with both cuts and download buttons, behind a 32-character code that expires. |
| **Keys checked live** | Each key is verified as you paste it, kept in the phone's Keystore, and saved encrypted to GitHub. The storage key only opens Recapsom's own storage. |
| **Fingerprint lock** | Optional lock after five minutes away. |

## How it works

1. Sign up and look around. A key is asked for only by what needs it; each one is checked live and saved encrypted to
   your GitHub.
2. Add a movie from your phone (resumable upload) or by link, and pick how many recaps.
3. GitHub Actions studies the movie, writes and voices each recap, and renders both cuts.
4. Each finished recap waits in the app with its watch link, titles, description and tags. With your own Telegram bot
   and ID, movies can come in from the chat and full videos go out to it.
5. Watch, download, and post. Videos and movies are deleted after 7 days; the texts stay.

## Tech stack

| Layer | Technology |
| --- | --- |
| App | Expo SDK 58, React Native, expo-router, TypeScript (strict) |
| UI | NativeWind 4, Tailwind 3.4, lucide icons, Inter |
| Motion | Reanimated 4 |
| State | zustand (persisted), TanStack Query |
| Security | expo-secure-store, expo-local-authentication, libsodium sealed boxes for GitHub secrets |
| Jobs | GitHub Actions, Node 22 runners (TypeScript) |
| Storage | Backblaze B2 (private bucket, signed links) |
| Delivery | Telegram bot |
| Build | EAS Build (APK), EAS Update (over the air) |

## Project structure

```
Recapsom/
├── frontend/          Expo app (Android, iOS, web)
│   └── src/
│       ├── app/           screens and navigation
│       ├── features/      setup, jobs, storage, github, posting, security
│       ├── components/    ui, layout, motion
│       └── theme/         colours, fonts, motion
│   └── tests/         keys, messages, progress and the jobs a studio gets
├── backend/           job runners, account database and server functions (TypeScript)
│   ├── edge/          server functions: bot, studio linking, progress, storage key, reports, trending
│   └── tests/         privacy rules, saved keys, the server functions and the publishing jobs
├── docs/              icon and screenshots
└── .github/           recap, tests, website, APK build, updates and engine releases
```

## Getting started

**Prerequisites:** Node 22 and an Android phone, or a browser for the web build.

```bash
cd frontend
npm ci
npm run web        # or: npm run android
```

Run the tests (no key or allowance is used):

```bash
npm run typecheck && npm test      # in frontend/ and again in backend/
npm run secret-scan                # in backend/: no key was ever saved in the project
```

Open the app, start something, and paste each key when asked. Nothing is read from `.env` files;
every key goes in through the app.

## Build and release

Every update runs **Tests** first and is stopped if one fails.

| Workflow | What it does |
| --- | --- |
| **Tests** | Runs on every push: types, app and server tests, privacy rules, search for saved keys. |
| **Publish website** | From `main`, the live website. From a `release-*` branch, the trial website with the trial engine. |
| **Publish OTA update** | Updates installed apps over the air, from `main` only. |
| **Build Android APK** | Builds an installable APK in the cloud and prints the download link. |
| **Publish engine image** | Tests a new engine, numbers it and puts it on the trial. With a number, makes that engine live. |
| **Recap** | Makes recaps for one job (started by the app). |
| **Service check** | Tests every key and service end to end and reports to Telegram. |
| **Set up the Telegram bot** | Deploys the server functions: the live ones from `main`, the trial's own copies from a `release-*` branch. |
| **Setup Expo project** | Run once to link the app to your Expo account. |

### Releasing

1. Work on a `release-*` branch. Its pushes update the trial website at `recapsom--trial.expo.app`.
2. Run **Publish engine image** on that branch with the engine branch as `source`. The new engine gets a number.
3. Check everything on the trial, then run **Publish engine image** with that number as `live`, and merge to `main`.

To go back, run **Publish engine image** with `live` set to an older number or to `previous`.

Bump `version` in `frontend/app.json` for native changes, then run **Build Android APK** again.

## Configuration

Repository secrets, written by the app during setup:

| Name | Description | Example |
| --- | --- | --- |
| `GROQ_API_KEY` | Speech-to-text | `gsk_…` |
| `GEMINI_API_KEY` | Vision and writing | `AIza…` |
| `B2_KEY_ID` | Backblaze key ID, limited to one bucket | `003…` |
| `B2_APP_KEY` | Backblaze application key | `K003…` |
| `B2_BUCKET_NAME` | Private bucket for movies and videos | `recapsom-videos` |
| `TELEGRAM_BOT_TOKEN` | Bot that delivers links | `123456:ABC…` |
| `TELEGRAM_CHAT_ID` | Your chat with the bot | `123456789` |
| `ENGINE_REPO_TOKEN` | Read-only access to the studio engine | `github_pat_…` |
| `EXPO_TOKEN` | Cloud builds and updates | from expo.dev |

## Roadmap

- One-tap posting to YouTube, Facebook, Instagram, TikTok and X as each platform approves the app.
- Start recaps from Telegram: send the movie (or a link) with a note, pick the rest with buttons.
- Movie suggestions on request (recent releases only), and a blocklist that learns from claims.
- Your own narration voice as an optional add-on.

## License

All rights reserved.
