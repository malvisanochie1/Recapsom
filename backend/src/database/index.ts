import { readFile } from "node:fs/promises";

import { CheckError } from "../lib/errors.js";
import { runSql, updateAuthConfig } from "../lib/supabase-admin.js";

const SITE = "https://recapsom.expo.app";

async function main(): Promise<void> {
  const schema = await readFile(new URL("../../database/schema.sql", import.meta.url), "utf8");
  await runSql(schema);
  console.log("Tables and access rules are in place.");

  await updateAuthConfig({
    site_url: SITE,
    uri_allow_list: `${SITE}/**,recapsom://**`,
    password_min_length: 10,
    password_required_characters: "",
    // Supabase's built-in mailer only reaches the project's own team, so friends could never
    // confirm. Sign-ups open straight away instead; each account only ever sees its own rows.
    mailer_autoconfirm: true,
    external_email_enabled: true,
    disable_signup: false,
    security_refresh_token_reuse_interval: 10,
    refresh_token_rotation_enabled: true,
    sessions_timebox: 0,
  });
  console.log("Login settings are in place.");
}

main().catch((error: unknown) => {
  console.log(`Database setup failed: ${error instanceof CheckError ? error.message : "unexpected error"}`);
  process.exit(1);
});
