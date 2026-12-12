import { requireEnv } from "../lib/env.js";
import { CheckError } from "../lib/errors.js";
import { requestJson } from "../lib/http.js";

/** Free Supabase projects pause after a week without use; one small call a day keeps it awake. */
async function main(): Promise<void> {
  const url = requireEnv("SUPABASE_URL").replace(/\/+$/, "");
  const key = requireEnv("SUPABASE_PUBLISHABLE_KEY");
  await requestJson(`${url}/rest/v1/rpc/ping`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: "{}",
  });
  console.log("Account service is awake.");
}

main().catch((error: unknown) => {
  console.log(`Keep-awake failed: ${error instanceof CheckError ? error.message : "unexpected error"}`);
  process.exit(1);
});
