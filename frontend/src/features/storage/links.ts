import { call, type B2Session } from './b2.api';

interface Version {
  fileName: string;
  fileId: string;
}

/** Deletes a watch link's folder, so its signed key opens nothing. The originals stay. */
export async function switchOffLink(session: B2Session, code: string): Promise<void> {
  if (!/^[A-Za-z0-9]{32}$/.test(code)) throw new Error('That link code is not valid.');
  const listing = await call<{ files: Version[] }>(session, 'b2_list_file_versions', {
    bucketId: session.bucketId,
    prefix: `share/${code}/`,
    maxFileCount: 100,
  });
  for (const file of listing.files) {
    await call(session, 'b2_delete_file_version', { fileName: file.fileName, fileId: file.fileId });
  }
}
