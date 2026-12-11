import { createHash, randomBytes } from "node:crypto";

import { requireEnv } from "../../lib/env.js";
import { CheckError } from "../../lib/errors.js";
import { requestJson } from "../../lib/http.js";

/** Abilities a storage-only key must never have. */
const OVER_POWERED = ["writeKeys", "deleteKeys", "deleteBuckets"];
interface Authorization {
  accountId: string;
  authorizationToken: string;
  apiInfo: { storageApi: { apiUrl: string; capabilities?: string[]; allowed?: { capabilities?: string[] } } };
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

  const basic = Buffer.from(`${keyId}:${appKey}`).toString("base64");
  const auth = await step("sign in", () =>
    requestJson<Authorization>("https://api.backblazeb2.com/b2api/v3/b2_authorize_account", {
      headers: { Authorization: `Basic ${basic}` },
    }),
  );
  const { apiUrl } = auth.apiInfo.storageApi;
  const json = { Authorization: auth.authorizationToken, "Content-Type": "application/json" };

  const storageApi = auth.apiInfo.storageApi;
  const capabilities = storageApi.capabilities ?? storageApi.allowed?.capabilities ?? [];
  const tooPowerful = OVER_POWERED.filter((c) => capabilities.includes(c));
  if (tooPowerful.length > 0) {
    throw new CheckError(`key is too powerful (${tooPowerful.join(", ")}); limit it to the Recapsom bucket`);
  }

  const listing = await step("find bucket", () =>
    requestJson<{ buckets: { bucketId: string; bucketName: string }[] }>(`${apiUrl}/b2api/v3/b2_list_buckets`, {
      headers: json,
      body: JSON.stringify({ accountId: auth.accountId, bucketName: wanted }),
    }),
  );
  const bucket = listing.buckets.find((b) => b.bucketName === wanted);
  if (!bucket) throw new CheckError(`key cannot reach bucket "${wanted}"`);

  const target = await step("get upload url", () => requestJson<UploadTarget>(`${apiUrl}/b2api/v3/b2_get_upload_url`, {
    headers: json,
    body: JSON.stringify({ bucketId: bucket.bucketId }),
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

