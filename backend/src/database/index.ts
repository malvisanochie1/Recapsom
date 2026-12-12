import { readFile } from "node:fs/promises";

import { CheckError } from "../lib/errors.js";
import { projectRef, readAuthConfig, runSql, updateAuthConfig } from "../lib/supabase-admin.js";

const SITE = "https://recapsom.expo.app";

/**
 * Email sending. Supabase's built-in mailer only reaches the project's own team, so until a
 * sender is set (SMTP_USER and SMTP_PASS, for example a Gmail address and its app password)
 * sign-ups open straight away without a confirmation email.
 */
function emailSettings(): Record<string, unknown> {
  const user = process.env.SMTP_USER?.trim() ?? "";
  const pass = process.env.SMTP_PASS?.replace(/\s+/g, "") ?? "";
  if (!user || !pass) return { mailer_autoconfirm: true };
  const isGmail = /@(gmail|googlemail)\.com$/i.test(user);
  const host = process.env.SMTP_HOST?.trim() || (isGmail ? "smtp.gmail.com" : "");
  if (!host) throw new CheckError("SMTP_HOST is missing for this sender");
  return {
    mailer_autoconfirm: false,
    smtp_host: host,
    smtp_port: process.env.SMTP_PORT?.trim() || (isGmail ? "465" : "587"),
    smtp_user: user,
    smtp_pass: pass,
    smtp_admin_email: process.env.SMTP_FROM?.trim() || user,
    smtp_sender_name: "Recapsom",
    rate_limit_email_sent: 60,
  };
}

async function main(): Promise<void> {
  const schema = await readFile(new URL("../../database/schema.sql", import.meta.url), "utf8");
  await runSql(schema);
  console.log("Tables and access rules are in place.");

  await readAuthConfig().catch((error: unknown) => {
    throw new CheckError(`reading login settings: ${error instanceof CheckError ? error.message : "unexpected"}`);
  });
  const probe = await fetch(`https://api.supabase.com/v1/projects/${projectRef()}/config/auth`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN?.trim()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ site_url: SITE }),
  });
  if (!probe.ok) {
    const reply = (await probe.text()).replace(/[A-Za-z0-9_-]{30,}/g, "…").slice(0, 300);
    throw new CheckError(`changing the site address: HTTP ${probe.status} ${reply}`);
  }
  const email = emailSettings();
  const template = (name: string) => readFile(new URL(`../../database/emails/${name}.html`, import.meta.url), "utf8");
  await updateAuthConfig({
    ...email,
    mailer_otp_length: 6,
    mailer_otp_exp: 3600,
    mailer_subjects_confirmation: "Confirm your Recapsom email",
    mailer_templates_confirmation_content: await template("confirm"),
    mailer_subjects_recovery: "Reset your Recapsom password",
    mailer_templates_recovery_content: await template("reset"),
    site_url: SITE,
    uri_allow_list: `${SITE}/**,recapsom://**`,
    password_min_length: 10,
    password_required_characters: "",
    external_email_enabled: true,
    disable_signup: false,
    security_refresh_token_reuse_interval: 10,
    refresh_token_rotation_enabled: true,
    sessions_timebox: 0,
  });
  console.log(
    email.mailer_autoconfirm
      ? "Login settings are in place. Email confirmation waits for an email sender."
      : "Login settings are in place, with email confirmation on.",
  );
}

main().catch((error: unknown) => {
  console.log(`Database setup failed: ${error instanceof CheckError ? error.message : "unexpected error"}`);
  process.exit(1);
});
