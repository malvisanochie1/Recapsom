/** What counts as a movie file, shared by the phone and web uploaders. */
const MAX_FILE_BYTES = 8 * 1024 ** 3;
const MIN_FILE_BYTES = 50 * 1024 * 1024;

export const ALLOWED_EXTENSIONS = ['mp4', 'mkv', 'mov', 'm4v', 'avi', 'webm'];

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
  if (size < MIN_FILE_BYTES) return 'That file is too small to be a movie.';
  if (size > MAX_FILE_BYTES) return 'That file is larger than 8 GB.';
  return null;
}
