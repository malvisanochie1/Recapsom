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

/** The latest lists, as the studio last measured them. */
export async function fetchTrending(): Promise<TrendingResults | null> {
  const results = await readJson<TrendingResults>(await storage(), 'trending/results.json');
  if (!results?.lists) return null;
  for (const lists of Object.values(results.lists)) {
    for (const region of Object.keys(lists) as Region[]) {
      lists[region] = (lists[region] ?? []).map(clean).filter((m): m is TrendingMovie => m !== null);
    }
  }
  return results;
}

/** Asks the studio to measure again; new lists are ready in about two minutes. */
export async function refreshTrending(): Promise<void> {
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
