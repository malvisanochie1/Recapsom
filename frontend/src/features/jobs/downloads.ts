import type { RecapResult } from './jobs.types';

export type VideoKind = 'main' | 'tall' | 'short';

const SUFFIX: Record<VideoKind, string> = { main: '', tall: ' (Tall)', short: ' (Short)' };

export const VIDEO_LABELS: Record<VideoKind, string> = {
  main: 'Wide video',
  tall: 'Tall video',
  short: '3-minute short',
};

/** The videos a finished recap has: wide and tall always, the short when one was made. */
export function videosOf(result: RecapResult): VideoKind[] {
  return result.shortLength ? ['main', 'tall', 'short'] : ['main', 'tall'];
}

/** Where the engine keeps each video in the person's storage. */
export function storageName(jobId: string, recap: number, kind: VideoKind): string {
  return `out/${jobId}/recap-${recap}/${kind}.mp4`;
}

/**
 * The same file name the engine gives the video on Telegram and the watch page: the YouTube title
 * ("Kyle Movie Recap - He Trusted the Wrong Woman.mp4"), tall and short marked.
 */
export function downloadName(
  result: RecapResult,
  movieTitle: string,
  recaps: number,
  kind: VideoKind,
): string {
  const clean = (text: string) =>
    text
      .replace(/[:|]/g, ' -')
      .replace(/[^\p{L}\p{M}\p{N} ._-]/gu, '')
      .split(/\s+/)
      .join(' ')
      .replace(/^[ .\-_]+|[ .\-_]+$/g, '');
  const title = result.kit?.youtubeTitles?.[0] ?? result.youtubeTitles[0] ?? '';
  let base = clean(title).slice(0, 120);
  if (!base)
    base = `${clean(movieTitle).slice(0, 80) || 'Movie'} Movie Recap${recaps > 1 ? ` ${result.number}` : ''}`;
  return `${base}${SUFFIX[kind]}.mp4`;
}
