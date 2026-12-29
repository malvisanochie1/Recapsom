import { startRerender } from '@/features/github/github.api';
import { giveKeys, openStudio } from '@/features/setup/studio';
import { readJson, signedFileUrls, writeJson, type B2Session } from '@/features/storage/b2.api';

import { storage } from '@/features/storage/session';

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

/** One still per cut. They come in a few bundles; recaps made before that have a file for each. */
async function loadStills(
  session: B2Session,
  base: string,
  count: number,
  bundles: number | undefined,
): Promise<string[]> {
  const numbered = (total: number, digits: number) =>
    Array.from({ length: total }, (_, index) => String(index).padStart(digits, '0'));
  if (bundles === undefined) {
    const names = numbered(count, 4).map((number) => `${base}/thumbs/${number}.jpg`);
    return signedFileUrls(session, `${base}/thumbs/`, names);
  }
  const loaded = await Promise.all(
    numbered(bundles, 2).map((number) => readJson<string[]>(session, `${base}/stills/${number}.json`)),
  );
  return loaded.flatMap((bundle) => (bundle ?? []).map((still) => `data:image/jpeg;base64,${still}`));
}

/** Every cut of the full recap, with a signed still and its current camera target. */
export async function loadCuts(jobId: string, recap: number): Promise<Cut[]> {
  const session = await storage();
  const base = folder(jobId, recap);
  const project = await readJson<{ main: ProjectBeat[]; stills?: number }>(session, `${base}/project.json`);
  if (!project) throw new Error('This recap has no saved project yet.');
  const count = project.main.reduce((total, item) => total + item.segments.length, 0);
  const thumbnails = await loadStills(session, base, count, project.stills);
  const cuts: Cut[] = [];
  let position = 0;
  for (const item of project.main) {
    for (const segment of item.segments) {
      cuts.push({
        position,
        isClip: segment.keep_audio,
        focus: segment.focus,
        zoomIn: segment.zoom_in,
        thumbnail: thumbnails[position] ?? '',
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
  const studio = await openStudio();
  const session = await storage(studio.values);
  await writeJson(session, `${folder(jobId, recap)}/edits.json`, { main: edits, saved: Date.now() });
  await giveKeys(studio);
  await startRerender(studio.token, studio.repo, { job: jobId, recap });
}
