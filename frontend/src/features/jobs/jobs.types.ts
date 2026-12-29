export type Stage = 'queued' | 'starting' | 'studying' | 'making' | 'done' | 'failed';

/** Everything to post a recap, written once the video is finished. */
export interface PostingKit {
  movie?: string;
  youtubeTitles?: string[];
  youtubeDescription?: string;
  youtubeTags?: string;
  shortCaption?: string;
  facebookPost?: string;
  pinnedComment?: string;
  thumbnailText?: string;
  playlist?: string;
  /** The rest of YouTube's upload form: audience, category, language and so on. */
  uploadSettings?: string;
  /** A download link to the YouTube thumbnail image. */
  thumbnail?: string;
}

export interface RecapResult {
  number: number;
  title: string;
  lesson: string;
  risk: string;
  riskLevel: 'Low' | 'Medium' | 'High';
  link: string;
  linkCode?: string;
  fullLength: string;
  shortLength: string;
  youtubeTitles: string[];
  description: string;
  hashtags: string[];
  /** Missing on recaps made before the kit existed; it can be written on request. */
  kit?: PostingKit;
  /** When its videos are deleted by themselves, in seconds. */
  deletesAt?: number;
  /** When its videos were deleted, in seconds. Its texts stay. */
  deletedAt?: number;
}

/** How far a recap is: all a list needs. */
export interface ShortStatus {
  stage: Stage;
  updated: number;
  recap?: number | null;
  of?: number | null;
}

export interface JobStatus extends ShortStatus {
  /** What it is doing right now, in the studio's own words ("rendering the wide video"). */
  step?: string;
  reason?: string;
  /** The key the reason is about, only when that key was really refused. */
  fix?: string;
  results?: RecapResult[];
  /** The movie is no longer stored, so making anything from it again needs the movie again. */
  movieDeleted?: boolean;
}

/** Nothing more happens to it by itself. */
export function isOver(stage: Stage | undefined): boolean {
  return stage === 'done' || stage === 'failed';
}

export const STAGE_LABELS: Record<Stage, string> = {
  queued: 'Waiting to start',
  starting: 'Getting the movie',
  studying: 'Watching the movie',
  making: 'Making recaps',
  done: 'Ready',
  failed: 'Stopped',
};
