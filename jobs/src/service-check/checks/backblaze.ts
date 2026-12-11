import { createHash, randomBytes } from "node:crypto";

import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";

import { requireEnv } from "../../lib/env.js";
import { CheckError } from "../../lib/errors.js";
import { requestJson } from "../../lib/http.js";

const S3_REGION = "eu-central-003";

interface Bucket {
  id: string;
  name: string | null;
}
interface Authorization {
  accountId: string;
  authorizationToken: string;
  apiInfo: { storageApi: { apiUrl: string; allowed?: { buckets?: Bucket[] | null } } };
}
interface UploadTarget {
  uploadUrl: string;
  authorizationToken: string;
}

async function step<T>(label: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof CheckError) throw new CheckError(`${label}: ${error.message}`);
    throw error;
  }
}

export async function checkBackblaze(): Promise<string> {
  const keyId = requireEnv("B2_KEY_ID");
  const appKey = requireEnv("B2_APP_KEY");
  const wanted = requireEnv("B2_BUCKET_NAME");
  console.log(
    `  B2 key shape: id ${keyId.length} chars ending '${keyId.slice(-4)}', ` +
      `key ${appKey.length} chars starting '${appKey[0]}'`,
  );

  const basic = Buffer.from(`${keyId}:${appKey}`).toString("base64");
  let auth: Authorization;
  try {
    auth = await requestJson<Authorization>("https://api.backblazeb2.com/b2api/v3/b2_authorize_account", {
      headers: { Authorization: `Basic ${basic}` },
    });
  } catch (error) {
    if (error instanceof CheckError && error.message.startsWith("HTTP 401")) {
      throw new CheckError(`${error.message}; second opinion: ${await diagnosePair(keyId, appKey, wanted)}`);
    }
    throw error;
  }
  const { apiUrl } = auth.apiInfo.storageApi;
  const json = { Authorization: auth.authorizationToken, "Content-Type": "application/json" };

  console.log(`  B2 sign-in: ok, bucket-limited: ${(auth.apiInfo.storageApi.allowed?.buckets ?? []).length > 0}`);
  let buckets = auth.apiInfo.storageApi.allowed?.buckets ?? [];
  if (buckets.length === 0) {
    const listing = await step("list buckets", () => requestJson<{ buckets: { bucketId: string; bucketName: string }[] }>(
      `${apiUrl}/b2api/v3/b2_list_buckets`,
      { headers: json, body: JSON.stringify({ accountId: auth.accountId }) },
    ));
    buckets = listing.buckets.map((b) => ({ id: b.bucketId, name: b.bucketName }));
  }

  const bucket = buckets.find((b) => b.name === wanted);
  if (!bucket) throw new CheckError(`key cannot reach bucket "${wanted}"`);
  if (buckets.length > 1) throw new CheckError("key reaches more than one bucket; limit it to the Recapsom bucket");

  const target = await step("get upload url", () => requestJson<UploadTarget>(`${apiUrl}/b2api/v3/b2_get_upload_url`, {
    headers: json,
    body: JSON.stringify({ bucketId: bucket.id }),
  }));
  const fileName = `recapsom-check/${randomBytes(8).toString("hex")}.txt`;
  const content = Buffer.from("recapsom service check");
  const stored = await step("upload", () => requestJson<{ fileId: string }>(target.uploadUrl, {
    headers: {
      Authorization: target.authorizationToken,
      "X-Bz-File-Name": fileName,
      "Content-Type": "text/plain",
      "X-Bz-Content-Sha1": createHash("sha1").update(content).digest("hex"),
    },
    body: content,
  }));
  await step("delete", () => requestJson(`${apiUrl}/b2api/v3/b2_delete_file_version`, {
    headers: json,
    body: JSON.stringify({ fileName, fileId: stored.fileId }),
  }));
  return `wrote and deleted a test file in bucket "${wanted}"`;
}

/**
 * Asks Backblaze's S3 endpoint which half of the key pair it rejects.
 * Only the error name is reported, never the values.
 */
async function diagnosePair(keyId: string, appKey: string, bucket: string): Promise<string> {
  const client = new S3Client({
    region: S3_REGION,
    endpoint: `https://s3.${S3_REGION}.backblazeb2.com`,
    credentials: { accessKeyId: keyId, secretAccessKey: appKey },
  });
  try {
    await client.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }));
    return "S3 accepts this pair, so the native sign-in is the problem";
  } catch (error) {
    const name = (error as { name?: string }).name ?? "unknown";
    const meaning: Record<string, string> = {
      InvalidAccessKeyId: "keyID not found",
      SignatureDoesNotMatch: "keyID exists but the applicationKey is wrong",
      AccessDenied: "pair is valid but cannot reach this bucket",
      NoSuchBucket: "pair is valid but the bucket name is wrong",
    };
    return `${name} (${meaning[name] ?? "unrecognised"})`;
  } finally {
    client.destroy();
  }
}
