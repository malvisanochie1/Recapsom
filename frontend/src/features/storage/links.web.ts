import { ServiceError } from '@/lib/http';

import { type B2Session } from './b2.api.web';

/** Deletes every version of a watch link's files, so its signed key opens nothing. The originals stay. */
export async function switchOffLink(session: B2Session, code: string): Promise<void> {
  if (!/^[A-Za-z0-9]{32}$/.test(code)) throw new Error('That link code is not valid.');
  const listing = await session.client.fetch(
    `${session.bucketUrl}?versions&prefix=${encodeURIComponent(`share/${code}/`)}&max-keys=100`,
  );
  if (!listing.ok) throw new ServiceError('Backblaze', listing.status, 'Backblaze could not list that link.');
  const xml = await listing.text();
  const entries = Array.from(
    xml.matchAll(/<(?:Version|DeleteMarker)>([\s\S]*?)<\/(?:Version|DeleteMarker)>/g),
    (m: RegExpMatchArray) => m[1],
  );
  for (const entry of entries) {
    const key = /<Key>([^<]*)<\/Key>/.exec(entry)?.[1];
    const version = /<VersionId>([^<]*)<\/VersionId>/.exec(entry)?.[1];
    if (!key || !version) continue;
    const name = key.replace(/&amp;/g, '&');
    const url = `${session.bucketUrl}/${name.split('/').map(encodeURIComponent).join('/')}?versionId=${encodeURIComponent(version)}`;
    const response = await session.client.fetch(url, { method: 'DELETE' });
    if (!response.ok && response.status !== 404) {
      throw new ServiceError('Backblaze', response.status, 'Backblaze could not switch the link off.');
    }
  }
}
