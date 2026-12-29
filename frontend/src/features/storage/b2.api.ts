import { type Kind, requestJson, ServiceError } from '@/lib/http';

import type { StoredFile } from './contents';
import { attachment } from './disposition';
import { sha1Hex } from './sha1';

const SERVICE = 'Backblaze';
const AUTH_URL = 'https://api.backblazeb2.com/b2api/v3/b2_authorize_account';
// Long enough for a big video on a slow connection to finish downloading.
const DOWNLOAD_SECONDS = 6 * 3600;

export interface B2Keys {
  keyId: string;
  appKey: string;
  bucket: string;
}

export interface B2Session {
  token: string;
  apiUrl: string;
  downloadUrl: string;
  bucketId: string;
  bucketName: string;
}

/** A failed sign-in with what each region answered. Only the website raises it; kept here so both builds share one type. */
export class StorageOpenError extends ServiceError {
  constructor(
    status: number,
    message: string,
    readonly detail: string,
    kind?: Kind,
  ) {
    super(SERVICE, status, message, kind);
  }
}

function basicAuth(keyId: string, appKey: string): string {
  return `Basic ${globalThis.btoa(`${keyId}:${appKey}`)}`;
}

export async function signIn(keys: B2Keys): Promise<B2Session> {
  const auth = await requestJson<{
    accountId: string;
    authorizationToken: string;
    apiInfo: { storageApi: { apiUrl: string; downloadUrl: string } };
  }>(SERVICE, AUTH_URL, { headers: { Authorization: basicAuth(keys.keyId, keys.appKey) } });
  const { apiUrl, downloadUrl } = auth.apiInfo.storageApi;
  const listing = await call<{ buckets: { bucketId: string; bucketName: string }[] }>(
    { token: auth.authorizationToken, apiUrl },
    'b2_list_buckets',
    { accountId: auth.accountId, bucketName: keys.bucket },
  );
  const bucket = listing.buckets.find((b) => b.bucketName === keys.bucket);
  if (!bucket) {
    throw new ServiceError(
      SERVICE,
      404,
      'This Backblaze key opens another storage. Add your key again.',
      'key',
    );
  }
  return {
    token: auth.authorizationToken,
    apiUrl,
    downloadUrl,
    bucketId: bucket.bucketId,
    bucketName: keys.bucket,
  };
}

export function call<T>(session: { token: string; apiUrl: string }, name: string, body: object): Promise<T> {
  return requestJson<T>(SERVICE, `${session.apiUrl}/b2api/v3/${name}`, {
    method: 'POST',
    headers: { Authorization: session.token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function fileUrl(session: B2Session, name: string): string {
  return `${session.downloadUrl}/file/${encodeURIComponent(session.bucketName)}/${name
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
}

export async function readJson<T>(session: B2Session, name: string): Promise<T | null> {
  try {
    return await requestJson<T>(SERVICE, fileUrl(session, name), {
      headers: { Authorization: session.token },
    });
  } catch (error) {
    if (error instanceof ServiceError && error.status === 404) return null;
    throw error;
  }
}

export async function writeJson(session: B2Session, name: string, data: unknown): Promise<void> {
  const body = JSON.stringify(data);
  const target = await call<{ uploadUrl: string; authorizationToken: string }>(session, 'b2_get_upload_url', {
    bucketId: session.bucketId,
  });
  await requestJson(SERVICE, target.uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: target.authorizationToken,
      'X-Bz-File-Name': encodeURIComponent(name),
      'Content-Type': 'application/json',
      'X-Bz-Content-Sha1': await sha1Hex(body),
    },
    body,
  });
}

/** Every file in storage. */
export async function listFiles(session: B2Session): Promise<StoredFile[]> {
  const files: StoredFile[] = [];
  let startFileName: string | null = null;
  do {
    const page: {
      files: { fileName: string; contentLength: number; uploadTimestamp: number }[];
      nextFileName: string | null;
    } = await call(session, 'b2_list_file_names', {
      bucketId: session.bucketId,
      maxFileCount: 10_000,
      ...(startFileName ? { startFileName } : {}),
    });
    for (const file of page.files) {
      files.push({
        name: file.fileName,
        size: file.contentLength,
        at: Math.floor(file.uploadTimestamp / 1000),
      });
    }
    startFileName = page.nextFileName;
  } while (startFileName);
  return files;
}

/** A short-lived key that opens every file under `prefix`, for showing private images. */
export async function signedFolder(session: B2Session, prefix: string, seconds = 3600): Promise<string> {
  const reply = await call<{ authorizationToken: string }>(session, 'b2_get_download_authorization', {
    bucketId: session.bucketId,
    fileNamePrefix: prefix,
    validDurationInSeconds: seconds,
  });
  return reply.authorizationToken;
}

/** Links that open each private file for an hour, for showing stills in the app. */
export async function signedFileUrls(session: B2Session, prefix: string, names: string[]): Promise<string[]> {
  const key = await signedFolder(session, prefix);
  return names.map((name) => `${fileUrl(session, name)}?Authorization=${encodeURIComponent(key)}`);
}

/** A link that downloads one private file under the given name, or plays it, valid for a few hours. */
export async function downloadUrl(
  session: B2Session,
  name: string,
  fileName: string,
  use: 'save' | 'play' = 'save',
): Promise<string> {
  const disposition = use === 'play' ? 'inline' : attachment(fileName);
  const reply = await call<{ authorizationToken: string }>(session, 'b2_get_download_authorization', {
    bucketId: session.bucketId,
    fileNamePrefix: name,
    validDurationInSeconds: DOWNLOAD_SECONDS,
    b2ContentDisposition: disposition,
  });
  return `${fileUrl(session, name)}?Authorization=${encodeURIComponent(reply.authorizationToken)}&b2ContentDisposition=${encodeURIComponent(disposition)}`;
}
