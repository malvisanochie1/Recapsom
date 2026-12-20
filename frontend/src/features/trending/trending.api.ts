import { hasAccounts } from '@/features/account/config';
import { supabase } from '@/features/account/supabase';
import { startStudioWorkflow } from '@/features/github/github.api';
import { ServiceError } from '@/lib/http';
import { storage } from '@/features/jobs/jobs.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';
import { readJson } from '@/features/storage/b2.api';

export type Window = '3d' | '7d';
export type Region = 'NG' | 'IN' | 'US' | 'World';

export interface TrendingMovie {
  title: string;
  year?: number | null;
  genres: string[];
  poster: string;
  reason: string;
  gained: number;
  channels: number;
  uploads: number;
  minutes: number;
  url: string;
}

export interface TrendingResults {
  updated: string;
  historyHours: number;
  lists: Record<Window, Record<Region, TrendingMovie[]>>;
}

const TRENDING_WORKFLOW_FILE = 'trending.yml';
const YOUTUBE_WATCH = /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{6,20}$/;
const IMAGE = /^https:\/\/(image\.tmdb\.org|i\.ytimg\.com)\//;

/** Keeps only well-formed entries, so nothing odd from outside reaches the screen. */
function clean(movie: TrendingMovie): TrendingMovie | null {
  if (!movie?.title || !YOUTUBE_WATCH.test(movie.url ?? '')) return null;
  return {
    ...movie,
    title: String(movie.title).slice(0, 120),
    reason: String(movie.reason ?? '').slice(0, 120),
    genres: (movie.genres ?? []).slice(0, 3).map((genre) => String(genre).slice(0, 24)),
    poster: IMAGE.test(movie.poster ?? '') ? movie.poster : '',
  };
}

interface SharedReply {
  results?: TrendingResults | null;
  status?: 'fresh' | 'measuring' | 'started';
  next?: string;
}

/** The shared lists every studio reads; measuring keys stay on the server. */
async function shared(body: { action: 'read' | 'refresh' }): Promise<SharedReply> {
  const { data, error } = await supabase().functions.invoke<SharedReply>('trending', { body });
  if (error || !data) throw new Error('Trending is not available right now. Try again shortly.');
  return data;
}

function ownResults(): Promise<TrendingResults | null> {
  return storage().then((session) => readJson<TrendingResults>(session, 'trending/results.json'));
}

/** The latest lists: shared by all studios when accounts are on, otherwise this studio's own. */
export async function fetchTrending(): Promise<TrendingResults | null> {
  const results = hasAccounts ? (await shared({ action: 'read' })).results : await ownResults();
  if (!results?.lists) return null;
  for (const lists of Object.values(results.lists)) {
    for (const region of Object.keys(lists) as Region[]) {
      lists[region] = (lists[region] ?? []).map(clean).filter((m): m is TrendingMovie => m !== null);
    }
  }
  return results;
}

export type RefreshOutcome = { status: 'fresh' | 'measuring' | 'started'; next?: Date };

/**
 * Asks for fresh lists. Shared lists are measured at most once each morning, afternoon and night,
 * and only when someone asks; a tap inside an already measured part of the day just reads them.
 */
export async function refreshTrending(): Promise<RefreshOutcome> {
  if (hasAccounts) {
    const reply = await shared({ action: 'refresh' });
    return { status: reply.status ?? 'fresh', next: reply.next ? new Date(reply.next) : undefined };
  }
  await refreshOwn();
  return { status: 'started' };
}

async function refreshOwn(): Promise<void> {
  const values = await loadValues();
  const repo = parseRepo(values.githubRepo);
  if (!repo || !values.githubToken) throw new Error('Finish the GitHub step in Settings first.');
  try {
    await startStudioWorkflow(values.githubToken, repo, TRENDING_WORKFLOW_FILE);
  } catch (error) {
    if (error instanceof ServiceError && error.status === 404) {
      throw new Error('Trending now is not set up for this studio yet.');
    }
    throw error;
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// A search already done for this part of the day still takes a short moment, so every tap feels the same.
const READ_PAUSE_MS = 6_000;
const POLL_MS = 20_000;
const LONGEST_SEARCH_MS = 12 * 60_000;

/**
 * One search, the same for everyone: a fresh measurement when this part of the day has none yet,
 * otherwise the lists someone already measured. Resolves with the lists once they are ready.
 */
export async function searchTrending(): Promise<TrendingResults | null> {
  const before = (await fetchTrending().catch(() => null))?.updated;
  const { status } = await refreshTrending();
  if (status === 'fresh') {
    await wait(READ_PAUSE_MS);
    return fetchTrending();
  }
  for (let waited = 0; waited < LONGEST_SEARCH_MS; waited += POLL_MS) {
    await wait(POLL_MS);
    const results = await fetchTrending().catch(() => null);
    if (results?.updated && results.updated !== before) return results;
  }
  throw new Error('The search is taking longer than usual. Check back in a few minutes.');
}
