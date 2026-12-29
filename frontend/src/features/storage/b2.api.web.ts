import { AwsClient } from 'aws4fetch';

import { type Kind, readRefusal, ServiceError, storageLimit } from '@/lib/http';

import type { StoredFile } from './contents';
import { attachment } from './disposition';

/**
 * Storage for the web app. Browsers can only reach Backblaze through its S3-compatible API,
 * and only from the site origin allowed in the bucket's CORS rules. The phone app uses the
 * native API in b2.api.ts; both expose the same functions.
 */
const SERVICE = 'Backblaze';
const REGION_KEY = 'recapsom.b2region';
const REGIONS = [
  'eu-central-003',
  'us-west-004',
  'us-east-005',
  'us-west-002',
  'us-west-001',
  'us-west-000',
  'ca-east-006',
];
const LINK_SECONDS = 3600;
// Long enough for a big video on a slow connection to finish downloading.
const DOWNLOAD_SECONDS = 6 * 3600;

export interface B2Keys {
  keyId: string;
  appKey: string;
  bucket: string;
}

export interface B2Session {
  client: AwsClient;
  bucketUrl: string;
  bucketName: string;
}

function bucketUrl(region: string, bucket: string): string {
  return `https://s3.${region}.backblazeb2.com/${encodeURIComponent(bucket)}`;
}

export function objectUrl(session: B2Session, name: string): string {
  return `${session.bucketUrl}/${name.split('/').map(encodeURIComponent).join('/')}`;
}

/** One region's answer: its status (0 when it doesn't answer this site) and, when it said no, exactly why. */
async function probe(client: AwsClient, url: string): Promise<{ status: number; reply: string }> {
  try {
    const { ok, status } = await client.fetch(url, { method: 'HEAD' });
    if (ok || (status !== 401 && status !== 403)) return { status, reply: '' };
    // A HEAD answer has no words in it. Asking for an empty list gets the reason, or shows that the key does work.
    const asked = await client.fetch(`${url}?list-type=2&max-keys=0`);
    return asked.ok ? { status: asked.status, reply: '' } : { status, reply: await asked.text() };
  } catch {
    return { status: 0, reply: '' };
  }
}

/** Backblaze's own words for a key it doesn't know. Other regions say it too, so it counts only when all agree. */
const UNKNOWN_KEY = /InvalidAccessKeyId|SignatureDoesNotMatch|UnauthorizedAccess|not valid/i;

/** A failed sign-in, with what each region answered, for the owner's problem report (no keys in it). */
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

export async function signIn(keys: B2Keys): Promise<B2Session> {
  const remembered = globalThis.localStorage?.getItem(REGION_KEY);
  const order = remembered ? [remembered, ...REGIONS.filter((r) => r !== remembered)] : REGIONS;
  const refusals: string[] = [];
  const answers: string[] = [];
  for (const region of order) {
    const client = new AwsClient({
      accessKeyId: keys.keyId,
      secretAccessKey: keys.appKey,
      service: 's3',
      region,
    });
    const url = bucketUrl(region, keys.bucket);
    const { status, reply } = await probe(client, url);
    const code = xmlValues(reply, 'Code')[0];
    answers.push(`${region}: ${status || 'no readable answer'}${code ? ` ${code}` : ''}`);
    if (status >= 200 && status < 300) {
      globalThis.localStorage?.setItem(REGION_KEY, region);
      return { client, bucketUrl: url, bucketName: keys.bucket };
    }
    const limit = storageLimit(SERVICE, reply);
    if (limit) throw limit;
    if (status === 401 || status === 403) refusals.push(reply);
  }
  const detail = `Website storage check, per region: ${answers.join(', ')}`;
  if (refusals.length && refusals.every((reply) => UNKNOWN_KEY.test(reply))) {
    const { message } = readRefusal(SERVICE, 401, '');
    throw new StorageOpenError(401, message, detail, 'key');
  }
  throw new StorageOpenError(
    0,
    'Your storage couldn’t be opened just now. Try again in a few minutes.',
    detail,
    'other',
  );
}

async function send(session: B2Session, name: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await session.client.fetch(objectUrl(session, name), init);
  } catch {
    throw new ServiceError(SERVICE, 0, `Couldn't reach ${SERVICE}. Check your connection and try again.`);
  }
  if (!response.ok && response.status !== 404) {
    // Backblaze says exactly why in the reply (AccessDenied, SignatureDoesNotMatch…): kept for the owner's report.
    const reply = await response.text().catch(() => '');
    const code = xmlValues(reply, 'Code')[0] ?? 'no code';
    const message = xmlValues(reply, 'Message')[0] ?? '';
    const limit = storageLimit(SERVICE, reply);
    if (limit) throw limit;
    const refusal = readRefusal(SERVICE, UNKNOWN_KEY.test(code) ? 401 : response.status, reply);
    throw new StorageOpenError(
      response.status,
      refusal.message,
      `${init.method ?? 'GET'} ${name}: ${code}${message ? ` (${message})` : ''}`,
      refusal.kind,
    );
  }
  return response;
}

export async function readJson<T>(session: B2Session, name: string): Promise<T | null> {
  const response = await send(session, name, { method: 'GET', cache: 'no-store' });
  if (response.status === 404) return null;
  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T | null;
}

export async function writeJson(session: B2Session, name: string, data: unknown): Promise<void> {
  const response = await send(session, name, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (response.status === 404) throw new ServiceError(SERVICE, 404, "Backblaze couldn't find the bucket.");
}

/** Links that open each private file for an hour, for showing stills in the app. */
export async function signedFileUrls(
  session: B2Session,
  _prefix: string,
  names: string[],
): Promise<string[]> {
  return Promise.all(
    names.map(async (name) => {
      const url = `${objectUrl(session, name)}?X-Amz-Expires=${LINK_SECONDS}`;
      const signed = await session.client.sign(url, { method: 'GET', aws: { signQuery: true } });
      return signed.url;
    }),
  );
}

/** Every file in storage. Backblaze lists a thousand at a time here. */
export async function listFiles(session: B2Session): Promise<StoredFile[]> {
  const files: StoredFile[] = [];
  let next = '';
  do {
    const page = next ? `&continuation-token=${encodeURIComponent(next)}` : '';
    const response = await session.client.fetch(`${session.bucketUrl}?list-type=2&max-keys=1000${page}`, {
      cache: 'no-store',
    });
    const xml = await response.text();
    if (!response.ok) throw readRefusal(SERVICE, response.status, xml);
    for (const [, entry = ''] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      files.push({
        name: xmlValues(entry, 'Key')[0] ?? '',
        size: Number(xmlValues(entry, 'Size')[0] ?? 0),
        at: Math.floor(Date.parse(xmlValues(entry, 'LastModified')[0] ?? '') / 1000),
      });
    }
    next = xmlValues(xml, 'NextContinuationToken')[0] ?? '';
  } while (next);
  return files;
}

/** Reads an S3 XML listing; values are plain keys and ids, so simple tag matching is enough. */
export function xmlValues(xml: string, tag: string): string[] {
  const pattern = new RegExp(`<${tag}>([^<]*)</${tag}>`, 'g');
  return Array.from(xml.matchAll(pattern), (match) =>
    match[1]
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'"),
  );
}

/** A link that downloads one private file under the given name, or plays it, valid for a few hours. */
export async function downloadUrl(
  session: B2Session,
  name: string,
  fileName: string,
  use: 'save' | 'play' = 'save',
): Promise<string> {
  const disposition = use === 'play' ? 'inline' : attachment(fileName);
  const query = `X-Amz-Expires=${DOWNLOAD_SECONDS}&response-content-disposition=${encodeURIComponent(disposition)}`;
  const signed = await session.client.sign(`${objectUrl(session, name)}?${query}`, {
    method: 'GET',
    aws: { signQuery: true },
  });
  return signed.url;
}
