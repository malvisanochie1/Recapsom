import AsyncStorage from '@react-native-async-storage/async-storage';
import { File, FileMode } from 'expo-file-system';

import { requestJson } from '@/lib/http';

import { call, type B2Session } from './b2.api';
import { sha1Hex } from './sha1';

/** Parts of 25 MB keep memory low on phones; Backblaze needs at least 5 MB per part. */
const PART_BYTES = 25 * 1024 * 1024;
const MAX_FILE_BYTES = 8 * 1024 ** 3;
const PART_ATTEMPTS = 5;
const STATE_KEY = 'recapsom.upload';

export const ALLOWED_EXTENSIONS = ['mp4', 'mkv', 'mov', 'm4v', 'avi', 'webm'];

interface UploadState {
  uri: string;
  size: number;
  fileId: string;
  name: string;
  hashes: string[];
}

export interface UploadProgress {
  sent: number;
  total: number;
}

function extension(fileName: string): string {
  return fileName.split('.').pop()?.toLowerCase() ?? '';
}

export function validateMovie(fileName: string, size: number): string | null {
  if (!ALLOWED_EXTENSIONS.includes(extension(fileName)))
    return 'Choose a video file (MP4, MKV, MOV, M4V, AVI or WEBM).';
  if (size < 50 * 1024 * 1024) return 'That file is too small to be a movie.';
  if (size > MAX_FILE_BYTES) return 'That file is larger than 8 GB.';
  return null;
}

async function loadState(uri: string, size: number): Promise<UploadState | null> {
  const raw = await AsyncStorage.getItem(STATE_KEY);
  if (!raw) return null;
  const state = JSON.parse(raw) as UploadState;
  return state.uri === uri && state.size === size ? state : null;
}

async function saveState(state: UploadState | null): Promise<void> {
  if (state) await AsyncStorage.setItem(STATE_KEY, JSON.stringify(state));
  else await AsyncStorage.removeItem(STATE_KEY);
}

async function uploadPart(
  session: B2Session,
  fileId: string,
  number: number,
  bytes: Uint8Array,
  hash: string,
) {
  let lastError: unknown;
  for (let attempt = 0; attempt < PART_ATTEMPTS; attempt += 1) {
    try {
      const target = await call<{ uploadUrl: string; authorizationToken: string }>(
        session,
        'b2_get_upload_part_url',
        {
          fileId,
        },
      );
      await requestJson('Backblaze', target.uploadUrl, {
        method: 'POST',
        headers: {
          Authorization: target.authorizationToken,
          'X-Bz-Part-Number': String(number),
          'X-Bz-Content-Sha1': hash,
          'Content-Length': String(bytes.length),
        },
        body: bytes as unknown as BodyInit,
        timeoutMs: 10 * 60_000,
      });
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
    }
  }
  throw lastError;
}

/**
 * Uploads a movie in parts. If the app closes or the connection drops, calling this
 * again with the same file continues from the last finished part.
 */
export async function uploadMovie(
  session: B2Session,
  uri: string,
  storageName: string,
  onProgress: (progress: UploadProgress) => void,
): Promise<string> {
  const file = new File(uri);
  const handle = file.open(FileMode.ReadOnly);
  try {
    const size = handle.size ?? 0;
    let state = await loadState(uri, size);
    if (!state) {
      const started = await call<{ fileId: string }>(session, 'b2_start_large_file', {
        bucketId: session.bucketId,
        fileName: storageName,
        contentType: 'b2/x-auto',
      });
      state = { uri, size, fileId: started.fileId, name: storageName, hashes: [] };
      await saveState(state);
    }

    const parts = Math.ceil(size / PART_BYTES);
    for (let index = state.hashes.length; index < parts; index += 1) {
      onProgress({ sent: index * PART_BYTES, total: size });
      handle.offset = index * PART_BYTES;
      const bytes = await handle.readBytes(PART_BYTES);
      const hash = await sha1Hex(bytes);
      await uploadPart(session, state.fileId, index + 1, bytes, hash);
      state = { ...state, hashes: [...state.hashes, hash] };
      await saveState(state);
    }

    await call(session, 'b2_finish_large_file', { fileId: state.fileId, partSha1Array: state.hashes });
    await saveState(null);
    onProgress({ sent: size, total: size });
    return state.name;
  } finally {
    handle.close();
  }
}
