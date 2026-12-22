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
}

export interface JobStatus {
  stage: Stage;
  updated: number;
  recap?: number;
  of?: number;
  reason?: string;
  results?: RecapResult[];
}

export const STAGE_LABELS: Record<Stage, string> = {
  queued: 'Waiting to start',
  starting: 'Getting the movie',
  studying: 'Watching the movie',
  making: 'Making recaps',
  done: 'Ready',
  failed: 'Stopped',
};
