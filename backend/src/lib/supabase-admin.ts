import { requireEnv } from "./env.js";
import { CheckError } from "./errors.js";
import { requestJson } from "./http.js";

/** The project ref from its address, e.g. https://abcd.supabase.co gives "abcd". */
export function projectRef(): string {
  const match = /^https:\/\/([a-z0-9]{10,40})\.supabase\.co\/?$/.exec(requireEnv("SUPABASE_URL"));
  if (!match) throw new CheckError("SUPABASE_URL should look like https://<project>.supabase.co");
  return match[1] as string;
}

function headers(): Record<string, string> {
  return { Authorization: `Bearer ${requireEnv("SUPABASE_ACCESS_TOKEN")}`, "Content-Type": "application/json" };
}

/** Runs SQL as the project owner through Supabase's management API. */
export function runSql<T = unknown[]>(query: string): Promise<T> {
  return requestJson<T>(`https://api.supabase.com/v1/projects/${projectRef()}/database/query`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ query }),
  });
}

export function updateAuthConfig(settings: Record<string, unknown>): Promise<unknown> {
  return requestJson(`https://api.supabase.com/v1/projects/${projectRef()}/config/auth`, {
    method: "PATCH",
    headers: headers(),
    body: JSON.stringify(settings),
  });
}

export function readAuthConfig(): Promise<Record<string, unknown>> {
  return requestJson(`https://api.supabase.com/v1/projects/${projectRef()}/config/auth`, { headers: headers() });
}
