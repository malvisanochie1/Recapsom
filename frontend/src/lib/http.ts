/** Fetch with a timeout and errors that say which service failed and why, in plain words. */
export class ServiceError extends Error {
  constructor(
    readonly service: string,
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ServiceError';
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;

function explain(service: string, status: number): string {
  if (status === 0) return `Couldn't reach ${service}. Check your connection and try again.`;
  if (status === 401 || status === 403)
    return `${service} didn't accept this key. Check it and paste it again.`;
  if (status === 404) return `${service} couldn't find that. Check the name or link.`;
  if (status === 429) return `${service} says too many requests. Wait a minute, then try again.`;
  if (status >= 500) return `${service} is having trouble right now. Try again shortly.`;
  return `${service} refused the request (error ${status}).`;
}

/** The one refusal that has nothing to do with a key: the storage can hold no more. */
export function storageFull(service: string, reply: string): ServiceError | null {
  if (!/storage[ _]cap/i.test(reply)) return null;
  return new StorageFullError(service);
}

export class StorageFullError extends ServiceError {
  constructor(service: string) {
    super(service, 403, 'Your storage is full. Tap “Free up storage” on Home, then try again.');
  }
}

export async function requestJson<T>(
  service: string,
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(url, { ...rest, signal: controller.signal });
  } catch {
    throw new ServiceError(service, 0, explain(service, 0));
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text();
  if (!response.ok) {
    throw (
      storageFull(service, text) ??
      new ServiceError(service, response.status, explain(service, response.status))
    );
  }
  return (text ? JSON.parse(text) : {}) as T;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ServiceError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Try again.';
}
