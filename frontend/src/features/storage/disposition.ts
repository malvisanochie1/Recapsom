/**
 * The header that makes a browser save a file under the given name instead of playing it. Plain
 * ASCII goes in `filename`; any other letters (Hindi, accents) go in the encoded `filename*`.
 */
export function attachment(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '') || 'recap.mp4';
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}
