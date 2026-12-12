import { CheckError } from "./errors.js";

const USER_AGENT = "recapsom/0.1 (+https://github.com/malvisanochie1/recapsom)";

interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: BodyInit;
  timeoutMs?: number;
}

/** Reads the provider's short status code from an error body, never the message text. */
function errorStatus(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const record = body as Record<string, unknown>;
  if (typeof record.code === "string") return record.code;
  const missing = (record.error as { missing_permissions?: unknown } | undefined)?.missing_permissions;
  if (Array.isArray(missing)) return `missing permission ${missing.join(", ")}`;
  const detail = record.error;
  if (detail && typeof detail === "object") {
    const inner = detail as Record<string, unknown>;
    return String(inner.status ?? inner.code ?? inner.type ?? "");
  }
  return "";
}

export async function requestJson<T = Record<string, unknown>>(
  url: string,
  { method, headers = {}, body, timeoutMs = 60_000 }: RequestOptions = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: method ?? (body ? "POST" : "GET"),
      headers: { "User-Agent": USER_AGENT, ...headers },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.name : "unknown";
    throw new CheckError(`network error: ${reason}`);
  }

  const text = await response.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    if (response.ok) throw new CheckError("reply was not JSON");
  }
  if (!response.ok) {
    throw new CheckError(`HTTP ${response.status} ${errorStatus(parsed)}`.trim());
  }
  return parsed as T;
}
