export type Stage = 'queued' | 'starting' | 'studying' | 'making' | 'done' | 'failed';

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
