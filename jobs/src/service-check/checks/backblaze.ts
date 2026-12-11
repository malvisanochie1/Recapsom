import { createHash, randomBytes } from "node:crypto";

import { requireEnv } from "../../lib/env.js";
import { CheckError } from "../../lib/errors.js";
import { requestJson } from "../../lib/http.js";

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

export async function checkBackblaze(): Promise<string> {
  const keyId = requireEnv("B2_KEY_ID");
  const appKey = requireEnv("B2_APP_KEY");
  const wanted = requireEnv("B2_BUCKET_NAME");
  console.log(
    `  B2 key shape: id ${keyId.length} chars ending '${keyId.slice(-4)}', ` +
      `key ${appKey.length} chars starting '${appKey[0]}'`,
  );

  const basic = Buffer.from(`${keyId}:${appKey}`).toString("base64");
  const auth = await requestJson<Authorization>("https://api.backblazeb2.com/b2api/v3/b2_authorize_account", {
    headers: { Authorization: `Basic ${basic}` },
  });
  const { apiUrl } = auth.apiInfo.storageApi;
  const json = { Authorization: auth.authorizationToken, "Content-Type": "application/json" };

  let buckets = auth.apiInfo.storageApi.allowed?.buckets ?? [];
  if (buckets.length === 0) {
    const listing = await requestJson<{ buckets: { bucketId: string; bucketName: string }[] }>(
      `${apiUrl}/b2api/v3/b2_list_buckets`,
      { headers: json, body: JSON.stringify({ accountId: auth.accountId }) },
    );
    buckets = listing.buckets.map((b) => ({ id: b.bucketId, name: b.bucketName }));
  }

  const bucket = buckets.find((b) => b.name === wanted);
  if (!bucket) throw new CheckError(`key cannot reach bucket "${wanted}"`);
  if (buckets.length > 1) throw new CheckError("key reaches more than one bucket; limit it to the Recapsom bucket");

  const target = await requestJson<UploadTarget>(`${apiUrl}/b2api/v3/b2_get_upload_url`, {
    headers: json,
    body: JSON.stringify({ bucketId: bucket.id }),
  });
  const fileName = `recapsom-check/${randomBytes(8).toString("hex")}.txt`;
  const content = Buffer.from("recapsom service check");
  const stored = await requestJson<{ fileId: string }>(target.uploadUrl, {
    headers: {
      Authorization: target.authorizationToken,
      "X-Bz-File-Name": fileName,
      "Content-Type": "text/plain",
      "X-Bz-Content-Sha1": createHash("sha1").update(content).digest("hex"),
    },
    body: content,
  });
  await requestJson(`${apiUrl}/b2api/v3/b2_delete_file_version`, {
    headers: json,
    body: JSON.stringify({ fileName, fileId: stored.fileId }),
  });
  return `wrote and deleted a test file in bucket "${wanted}"`;
}
