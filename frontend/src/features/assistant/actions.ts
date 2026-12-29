import { latestRecapRun, recapQueue } from '@/features/github/github.api';
import { fetchStatus, resumeJob, revoiceJob } from '@/features/jobs/jobs.api';
import { useJobsStore } from '@/features/jobs/jobs.store';
import { STAGE_LABELS, type JobStatus } from '@/features/jobs/jobs.types';
import { LANGUAGES, VOICES, voicesFor, type Language, type Voice } from '@/features/jobs/narration';
import { explainRun, explainStop } from '@/features/jobs/stop-reason';
import { afterResend } from '@/features/jobs/use-job-status';
import { loadValues } from '@/features/setup/keys.store';
import { missingFor } from '@/features/setup/needs';
import { myStudio } from '@/features/setup/studio';
import { fetchTrending, type Region } from '@/features/trending/trending.api';
import { fetchCredits } from '@/features/usage/credits.api';
import { errorMessage } from '@/lib/http';
import { withTimeout } from '@/lib/with-timeout';

import type { ChatButton, ChatMessage } from './assistant.store';
import type { Plan } from './brain';

type Reply = Omit<ChatMessage, 'id' | 'at' | 'from'>;

const RECENT = 5;
// The assistant never waits long on one read; what it can't read in time it says so.
const READ_LIMIT_MS = 12_000;

// The state read before answering is reused for the action that follows, instead of reading it twice.
const FRESH_MS = 20_000;
// After this long with no run at all, GitHub never received the start.
const NO_RUN_GRACE_MS = 3 * 60_000;

interface Recent {
  id: string;
  title: string;
  status: JobStatus | null;
  /** What the studio's run shows when the recap's own status hasn't moved past waiting. */
  github?: string;
  /** Why the status couldn't be read, in plain words. */
  problem?: string;
}

/**
 * The engine writes a recap's progress itself, so a run that stops before the engine starts leaves
 * nothing behind. For those, GitHub is asked directly, the same way the recap page does.
 */
async function githubState(id: string, createdAt: number): Promise<string | undefined> {
  const { token, repo } = await myStudio();
  const run = await latestRecapRun(token, repo, id);
  if (run === null) {
    return Date.now() - createdAt > NO_RUN_GRACE_MS ? 'It didn’t start. Open it and tap Resume.' : undefined;
  }
  if (run.status === 'completed' && run.conclusion !== 'success')
    return `Stopped. ${explainRun(run.reason ?? '').text}`;
  if (run.status === 'in_progress') return 'Starting';
  return run.status === 'completed' ? undefined : 'In line, starting soon';
}

let recent: { at: number; jobs: Promise<Recent[]> } | null = null;

function recentJobs(): Promise<Recent[]> {
  if (recent && Date.now() - recent.at < FRESH_MS) return recent.jobs;
  const jobs = useJobsStore
    .getState()
    .jobs.slice(0, RECENT)
    .map(async (job): Promise<Recent> => {
      let status: JobStatus | null = null;
      let problem: string | undefined;
      try {
        const read = await withTimeout(fetchStatus(job.id), READ_LIMIT_MS, undefined);
        if (read === undefined) problem = 'storage took too long to answer';
        status = read?.status ? afterResend(read.status, job) : null;
      } catch (error) {
        problem = errorMessage(error);
      }
      const stage = status?.stage;
      const github =
        !stage || stage === 'queued'
          ? await withTimeout(githubState(job.id, job.createdAt), READ_LIMIT_MS, undefined).catch(
              () => undefined,
            )
          : undefined;
      return { id: job.id, title: job.title, status, github, problem };
    });
  recent = { at: Date.now(), jobs: Promise.all(jobs) };
  return recent.jobs;
}

function describe(job: Recent): string {
  if (job.github) return `${job.title}: ${job.github}`;
  if (job.status?.stage === 'failed') {
    return `${job.title}: Stopped. ${explainStop(job.status.reason, job.status.fix).text}`;
  }
  const stage = job.status?.stage;
  if (!stage)
    return `${job.title}: ${job.problem ? 'couldn’t check right now, try again in a minute' : 'no news yet'}`;
  const part =
    stage === 'making' && job.status?.recap ? ` (recap ${job.status.recap} of ${job.status.of})` : '';
  return `${job.title}: ${STAGE_LABELS[stage]}${part}`;
}

/** "Making now: 1 · Waiting in line: 0", read from the studio itself, or '' when it can't be read. */
async function queueLine(): Promise<string> {
  const queue = await withTimeout(
    myStudio().then(({ token, repo }) => recapQueue(token, repo)),
    READ_LIMIT_MS,
    null,
  ).catch(() => null);
  return queue
    ? `Making now: ${queue.running} · Waiting in line: ${queue.waiting} (one runs at a time).`
    : '';
}

/** What the assistant knows before it answers: the latest recaps and today's room, in a few lines. */
export async function liveState(): Promise<string> {
  const [jobs, credits, values, queue] = await Promise.all([
    recentJobs().catch(() => [] as Recent[]),
    fetchCredits().catch(() => null),
    loadValues(),
    queueLine(),
  ]);
  return [
    jobs.length ? `Latest recaps:\n${jobs.map((job) => `- ${describe(job)}`).join('\n')}` : 'No recaps yet.',
    queue || 'Queue unknown.',
    credits
      ? `Today: ${credits.made} made, ${credits.left} more fit (${Math.round(credits.usedShare * 100)}% used).`
      : 'How many recaps fit in a day: not measured yet, it is after the first recap.',
    `Telegram: ${values.telegramToken && values.telegramChatId ? 'connected' : 'not connected (optional)'}.`,
  ].join('\n');
}

/** Movies go a week after their recap, so making anything from one again starts with sending it. */
function sendMovieAgain(job: Recent): Reply {
  return {
    text: `${job.title}’s movie was deleted a week after its recap was finished. Send it again and the rest is kept: nothing is written or watched twice.`,
    buttons: [{ label: 'Send the movie', route: '/new', params: { again: job.id } }],
  };
}

const isLanguage = (value?: string): value is Language => LANGUAGES.some((l) => l.value === value);

/** Carries out the plan the brain chose and returns what to show under its reply. */
export async function act(plan: Plan): Promise<Reply> {
  const { reply, settings } = plan;
  try {
    if (plan.action === 'resume' || plan.action === 'revoice') {
      const missing = await missingFor('recap');
      if (missing.length) {
        return {
          text: 'Your studio needs its keys first. Each one is free and takes a minute or two.',
          buttons: [{ label: 'Add my keys', route: '/setup', params: { for: 'recap' } }],
        };
      }
    }
    switch (plan.action) {
      case 'new_recap': {
        const params: Record<string, string> = {};
        for (const [key, value] of Object.entries(settings)) {
          if (value !== undefined && key !== 'region' && key !== 'days') params[key] = String(value);
        }
        return {
          text: reply,
          buttons: [{ label: 'Open New recap', route: '/new', params }],
        };
      }
      case 'status': {
        const [jobs, queue] = await Promise.all([recentJobs(), queueLine()]);
        if (!jobs.length)
          return { text: 'You have no recaps yet.', buttons: [{ label: 'Make one', route: '/new' }] };
        return {
          text: [reply, jobs.map(describe).join('\n'), queue].filter(Boolean).join('\n\n').trim(),
          buttons: jobs
            .slice(0, 3)
            .map((job) => ({ label: job.title.slice(0, 28), route: `/job/${job.id}` })),
        };
      }
      case 'credits': {
        const credits = await fetchCredits();
        if (!credits) {
          return {
            text: 'I can’t say yet. After your first recap I know exactly how many more fit in a day.',
          };
        }
        const reset = credits.resetsAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        return {
          text:
            `${Math.round(credits.usedShare * 100)}% of today's room used. ` +
            `${credits.made} made today, ${credits.left} more fit. It refills at ${reset}.`,
        };
      }
      case 'trending': {
        const region: Region =
          (['NG', 'IN', 'US', 'World'] as const).find((r) => r === settings.region) ?? 'World';
        const results = await fetchTrending();
        const list = results?.lists[settings.days === 7 ? '7d' : '3d']?.[region] ?? [];
        if (!list.length) {
          return {
            text: 'No trending list yet. Open Trending and tap Get the latest; it takes a few minutes.',
            buttons: [{ label: 'Open Trending', route: '/trending' }],
          };
        }
        const top = list
          .slice(0, 5)
          .map((movie, index) => `${index + 1}. ${movie.title} (+${movie.gained.toLocaleString()} views)`);
        return {
          text: `${reply}\n\n${top.join('\n')}`.trim(),
          buttons: [
            { label: 'Open Trending', route: '/trending' },
            {
              label: `Recap ${list[0]?.title.slice(0, 20)}`,
              route: '/new',
              params: { title: list[0]?.title ?? '' },
            },
          ],
        };
      }
      case 'free_storage':
        // Deleting videos is never done straight from chat: it is confirmed on the Storage card.
        return {
          text: 'Open Storage and choose: the oldest ones, or everything finished. You see the names before anything is deleted.',
          buttons: [{ label: 'Open Storage', route: '/settings' }],
        };
      case 'resume': {
        const stopped = (await recentJobs()).find(
          (job) =>
            job.status?.stage === 'failed' ||
            job.github?.startsWith('Stopped') ||
            job.github?.startsWith('It didn’t start'),
        );
        if (!stopped) return { text: 'Nothing has stopped. All your recent recaps are fine.' };
        if (stopped.status?.movieDeleted) return sendMovieAgain(stopped);
        await resumeJob(stopped.id);
        useJobsStore.getState().note(stopped.id, {
          ended: undefined,
          resentOver: stopped.status?.updated,
          resentAt: Date.now(),
        });
        recent = null;
        return {
          text: `Continuing ${stopped.title}. Finished parts are kept.`,
          buttons: [{ label: 'Watch progress', route: `/job/${stopped.id}` }],
        };
      }
      case 'revoice': {
        const done = (await recentJobs()).find((job) => job.status?.stage === 'done');
        if (!done) return { text: 'There is no finished recap to change the voice of yet.' };
        const voice = VOICES.find((v) => v.value === settings.voice && v.value !== 'mix');
        if (!voice) {
          return {
            text: 'Which voice should it use? Listen to them first, then tell me the name.',
            buttons: [{ label: 'Play the voices', say: 'Play the voices' }],
          };
        }
        if (done.status?.movieDeleted) return sendMovieAgain(done);
        const id = await revoiceJob(done.id, voice.value as Voice);
        useJobsStore.getState().add({
          id,
          title: `${done.title} (${voice.label})`,
          createdAt: Date.now(),
          recaps: done.status?.results?.length ?? 1,
        });
        return {
          text: `Making ${done.title} again in ${voice.label}'s voice. Same story, nothing rewritten.`,
          buttons: [{ label: 'Watch progress', route: `/job/${id}` }],
        };
      }
      case 'voices': {
        const language = isLanguage(settings.language) ? settings.language : 'en';
        return {
          text: reply || 'Tap a voice to hear it.',
          voices: voicesFor(language)
            .filter((v) => v.value !== 'mix')
            .map((v) => v.value),
        };
      }
      case 'telegram':
        return {
          text: reply,
          buttons: [{ label: 'Open Telegram', route: '/setup', params: { step: 'telegram' } }],
        };
      case 'keys':
        return { text: reply, buttons: [{ label: 'Open keys', route: '/setup' }] };
      default:
        return { text: reply || 'Sorry, I didn’t catch that. Try saying it another way.' };
    }
  } catch (error) {
    return { text: `${reply ? `${reply}\n\n` : ''}That didn’t work: ${errorMessage(error)}` };
  }
}

export const STARTERS: ChatButton[] = [
  { label: 'How are my recaps?', say: 'How are my recaps doing?' },
  { label: 'Credits left', say: 'How many recaps can I still make today?' },
  { label: 'Trending in Nigeria', say: 'What movies are trending in Nigeria?' },
  { label: 'Hear the voices', say: 'Play the voices' },
];
