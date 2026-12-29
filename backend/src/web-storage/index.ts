import { requireEnv } from "../lib/env.js";
import { CheckError } from "../lib/errors.js";
import { requestJson } from "../lib/http.js";

/**
 * Lets the web app reach the bucket from a browser. Browsers only talk to Backblaze through
 * its S3-compatible API, and only from origins listed in the bucket's CORS rules. The rule is
 * limited to the site origins given here; other rules on the bucket are kept as they are.
 */
const RULE_NAME = "recapsomWebApp";
const ORIGIN_PATTERN = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/;

interface CorsRule {
  corsRuleName: string;
  [key: string]: unknown;
}

interface Bucket {
  bucketId: string;
  bucketName: string;
  corsRules?: CorsRule[];
}

async function main(): Promise<void> {
  const origins = (process.argv[2] ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!origins.length || !origins.every((origin) => ORIGIN_PATTERN.test(origin))) {
    throw new CheckError("give the site origins, e.g. https://recapsom.expo.app");
  }

  const basic = Buffer.from(`${requireEnv("B2_KEY_ID")}:${requireEnv("B2_APP_KEY")}`).toString("base64");
  const auth = await requestJson<{
    accountId: string;
    authorizationToken: string;
    apiInfo: { storageApi: { apiUrl: string; s3ApiUrl: string } };
  }>("https://api.backblazeb2.com/b2api/v3/b2_authorize_account", { headers: { Authorization: `Basic ${basic}` } });
  const { apiUrl } = auth.apiInfo.storageApi;
  const headers = { Authorization: auth.authorizationToken, "Content-Type": "application/json" };

  const listing = await requestJson<{ buckets: Bucket[] }>(`${apiUrl}/b2api/v3/b2_list_buckets`, {
    method: "POST",
    headers,
    body: JSON.stringify({ accountId: auth.accountId, bucketName: requireEnv("B2_BUCKET_NAME") }),
  });
  const bucket = listing.buckets[0];
  if (!bucket) throw new CheckError("the key can't reach the bucket");

  const rule: CorsRule = {
    corsRuleName: RULE_NAME,
    allowedOrigins: origins,
    allowedOperations: ["s3_get", "s3_head", "s3_put", "s3_post", "s3_delete"],
    allowedHeaders: ["*"],
    exposeHeaders: ["ETag"],
    maxAgeSeconds: 3600,
  };
  const others = (bucket.corsRules ?? []).filter((r) => r.corsRuleName !== RULE_NAME);
  await requestJson(`${apiUrl}/b2api/v3/b2_update_bucket`, {
    method: "POST",
    headers,
    body: JSON.stringify({ accountId: auth.accountId, bucketId: bucket.bucketId, corsRules: [...others, rule] }),
  });
  const region = new URL(auth.apiInfo.storageApi.s3ApiUrl).hostname.split(".")[1];
  console.log(`Website access is on for ${origins.join(" and ")} (${others.length} other rules kept, region ${region}).`);
}

main().catch((error: unknown) => {
  console.log(`Website access failed: ${error instanceof CheckError ? error.message : "unexpected error"}`);
  process.exit(1);
});
