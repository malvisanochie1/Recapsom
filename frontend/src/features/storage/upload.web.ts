import { ServiceError, storageFull, StorageFullError } from '@/lib/http';

import { objectUrl, xmlValues, type B2Session } from './b2.api.web';
import type { UploadProgress } from './movie-rules';

export { ALLOWED_EXTENSIONS, validateMovie, type UploadProgress } from './movie-rules';

/** Upload in 25 MB parts; S3 multipart needs at least 5 MB per part and allows 10,000 parts. */
const PART_BYTES = 25 * 1024 * 1024;
const PART_ATTEMPTS = 5;
const STATE_KEY = 'recapsom.upload';

interface UploadState {
  /** An unfinished upload can only go on in the storage it began in. */
  bucket: string;
  file: string;
  size: number;
  uploadId: string;
  name: string;
  etags: string[];
}

function loadState(bucket: string, file: string, size: number): UploadState | null {
  const raw = globalThis.localStorage?.getItem(STATE_KEY);
  if (!raw) return null;
  const state = JSON.parse(raw) as UploadState;
  return state.bucket === bucket && state.file === file && state.size === size ? state : null;
}

function saveState(state: UploadState | null): void {
  if (state) globalThis.localStorage?.setItem(STATE_KEY, JSON.stringify(state));
  else globalThis.localStorage?.removeItem(STATE_KEY);
}

async function s3(session: B2Session, url: string, init: RequestInit): Promise<Response> {
  let lastStatus = 0;
  for (let attempt = 0; attempt < PART_ATTEMPTS; attempt += 1) {
    try {
      const response = await session.client.fetch(url, init);
      if (response.ok) return response;
      const full = storageFull('Backblaze', await response.text());
      if (full) throw full;
      lastStatus = response.status;
      if (response.status < 500 && response.status !== 429) break;
    } catch (error) {
      if (error instanceof StorageFullError) throw error;
      lastStatus = 0;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
  }
  throw new ServiceError(
    'Backblaze',
    lastStatus,
    'The upload stopped. Tap upload again to continue where it left off.',
  );
}

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Uploads a movie from the browser in parts. If the connection drops or the page reloads,
 * choosing the same file again continues from the last finished part.
 */
export async function uploadMovie(
  session: B2Session,
  uri: string,
  storageName: string,
  onProgress: (progress: UploadProgress) => void,
): Promise<string> {
  const blob = await (await fetch(uri)).blob();
  const size = blob.size;
  const fileKey = `${size}:${(blob as File).name ?? ''}`;
  let state = loadState(session.bucketName, fileKey, size);
  if (!state) {
    const started = await s3(session, `${objectUrl(session, storageName)}?uploads`, { method: 'POST' });
    const uploadId = xmlValues(await started.text(), 'UploadId')[0];
    if (!uploadId) throw new ServiceError('Backblaze', 0, 'Backblaze did not start the upload. Try again.');
    state = { bucket: session.bucketName, file: fileKey, size, uploadId, name: storageName, etags: [] };
    saveState(state);
  }

  const base = objectUrl(session, state.name);
  const parts = Math.ceil(size / PART_BYTES);
  for (let index = state.etags.length; index < parts; index += 1) {
    onProgress({ sent: index * PART_BYTES, total: size });
    const bytes = await blob.slice(index * PART_BYTES, (index + 1) * PART_BYTES).arrayBuffer();
    const response = await s3(
      session,
      `${base}?partNumber=${index + 1}&uploadId=${encodeURIComponent(state.uploadId)}`,
      { method: 'PUT', body: bytes },
    );
    const etag = response.headers.get('ETag');
    if (!etag) throw new ServiceError('Backblaze', 0, 'Backblaze did not confirm a part. Try again.');
    state = { ...state, etags: [...state.etags, etag] };
    saveState(state);
  }

  const body = `<CompleteMultipartUpload>${state.etags
    .map((etag, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${escapeXml(etag)}</ETag></Part>`)
    .join('')}</CompleteMultipartUpload>`;
  await s3(session, `${base}?uploadId=${encodeURIComponent(state.uploadId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/xml' },
    body,
  });
  saveState(null);
  onProgress({ sent: size, total: size });
  return state.name;
}
