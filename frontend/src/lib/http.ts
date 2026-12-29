/**
 * Fetch with a timeout and errors that say what really happened, in plain words. A key is blamed only when the service
 * itself said that key is wrong; a used-up day, a full storage or a service that is down each have their own words.
 */
export type Kind =
  | 'offline'
  /** The service said this key is not valid, or not allowed to do this. */
  | 'key'
  | 'refused'
  | 'dayUsedUp'
  | 'storageFull'
  | 'slowDown'
  | 'down'
  | 'missing'
  | 'other';

export class ServiceError extends Error {
  constructor(
    readonly service: string,
    readonly status: number,
    message: string,
    readonly kind: Kind = kindOf(status),
  ) {
    super(message);
    this.name = 'ServiceError';
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;

function kindOf(status: number): Kind {
  if (status === 0) return 'offline';
  if (status === 401) return 'key';
  if (status === 403) return 'refused';
  if (status === 404) return 'missing';
  if (status === 429) return 'slowDown';
  return status >= 500 ? 'down' : 'other';
}

function explain(service: string, status: number, kind: Kind): string {
  switch (kind) {
    case 'offline':
      return `Couldn't reach ${service}. Check your connection and try again.`;
    case 'key':
      return `${service} didn't accept this key. Check it and paste it again.`;
    case 'refused':
      return service === 'Telegram'
        ? 'Telegram couldn’t deliver to you. Open your bot in Telegram and tap Start, then try again.'
        : `${service} isn't letting your account do this right now. Sign in to ${service} to see if it needs something from you.`;
    case 'missing':
      return `${service} couldn't find that. Check the name or link.`;
    case 'slowDown':
      return `${service} asks for a short break. Wait a minute, then try again.`;
    case 'down':
      return `${service} is having trouble right now. It isn't you: try again shortly.`;
    default:
      return `${service} couldn't do that just now (error ${status}). Try again shortly.`;
  }
}

/** When Backblaze's free day starts again (midnight in London's winter time), on this person's own clock. */
export function nextStorageDay(now = new Date()): string {
  const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return midnight.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export class StorageFullError extends ServiceError {
  constructor(service: string) {
    super(
      service,
      403,
      'Your storage is full. Tap “Free up storage” on Home, then try again.',
      'storageFull',
    );
  }
}

/** Backblaze's free limits: they come as a refusal, but no key is wrong. */
export function storageLimit(service: string, reply: string): ServiceError | null {
  if (/storage[ _]cap/i.test(reply)) return new StorageFullError(service);
  if (!/(download|transaction)[\w ()]*[ _]cap|download bandwidth/i.test(reply)) return null;
  return new ServiceError(
    service,
    403,
    `Today’s free downloads from your storage are used up. They start again at ${nextStorageDay()}. Your recaps are safe.`,
    'dayUsedUp',
  );
}

/** What a refusal really means, from the service's own reply. */
export function readRefusal(service: string, status: number, reply: string): ServiceError {
  const limit = status === 403 ? storageLimit(service, reply) : null;
  if (limit) return limit;
  let kind = kindOf(status);
  if (service === 'Gemini' && (status === 403 || /API_KEY_INVALID/.test(reply))) kind = 'key';
  if (service === 'GitHub' && status === 403) {
    if (/rate limit/i.test(reply)) kind = 'slowDown';
    else if (/not accessible by personal access token/i.test(reply)) kind = 'key';
  }
  if (service === 'Telegram' && status === 404) kind = 'key'; // Telegram's answer to a bot token it doesn't know
  return new ServiceError(service, status, explain(service, status, kind), kind);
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
    throw new ServiceError(service, 0, explain(service, 0, 'offline'));
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text();
  if (!response.ok) throw readRefusal(service, response.status, text);
  return (text ? JSON.parse(text) : {}) as T;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ServiceError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Try again.';
}

/** Whether something of ours needs looking at. A person's own key, limit or connection never does. */
export function isOurProblem(error: unknown): boolean {
  if (!(error instanceof ServiceError)) return true;
  return ['refused', 'missing', 'other'].includes(error.kind);
}
