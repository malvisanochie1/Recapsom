import { startRerender } from '@/features/github/github.api';
import { parseRepo } from '@/features/setup/checks';
import { loadValues } from '@/features/setup/keys.store';
import { readJson, signedFileUrls, writeJson } from '@/features/storage/b2.api';

import { storage } from './jobs.api';

export interface Focus {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Cut {
  position: number;
  isClip: boolean;
  focus: Focus;
  zoomIn: boolean;
  thumbnail: string;
  narration: string;
}

export type ZoomEdit = Focus | { none: true };

interface ProjectBeat {
  beat: { kind: string; text: string };
  segments: { keep_audio: boolean; zoom_in: boolean; focus: Focus }[];
}

function folder(jobId: string, recap: number): string {
  return `out/${jobId}/recap-${recap}`;
}

/** Every cut of the full recap, with a signed still and its current camera target. */
export async function loadCuts(jobId: string, recap: number): Promise<Cut[]> {
  const session = await storage();
  const base = folder(jobId, recap);
  const project = await readJson<{ main: ProjectBeat[] }>(session, `${base}/project.json`);
  if (!project) throw new Error('This recap has no saved project yet.');
  const count = project.main.reduce((total, item) => total + item.segments.length, 0);
  const names = Array.from({ length: count }, (_, i) => `${base}/thumbs/${String(i).padStart(4, '0')}.jpg`);
  const thumbnails = await signedFileUrls(session, `${base}/thumbs/`, names);
  const cuts: Cut[] = [];
  let position = 0;
  for (const item of project.main) {
    for (const segment of item.segments) {
      cuts.push({
        position,
        isClip: segment.keep_audio,
        focus: segment.focus,
        zoomIn: segment.zoom_in,
        thumbnail: thumbnails[position],
        narration: item.beat.text,
      });
      position += 1;
    }
  }
  return cuts;
}

export async function saveAndRerender(
  jobId: string,
  recap: number,
  edits: Record<number, ZoomEdit>,
): Promise<void> {
  const values = await loadValues();
  const repo = parseRepo(values.githubRepo);
  if (!repo) throw new Error('Finish the GitHub step in Settings first.');
  const session = await storage();
  await writeJson(session, `${folder(jobId, recap)}/edits.json`, { main: edits, saved: Date.now() });
  await startRerender(values.githubToken, repo, { job: jobId, recap });
}
