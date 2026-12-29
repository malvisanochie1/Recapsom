import { stepNamed } from '@/features/setup/needs';
import type { Step } from '@/features/setup/steps';

export interface Stop {
  text: string;
  /** The key to replace, only when that key was really refused. */
  step: Step | null;
  isStorageFull: boolean;
}

const OURS =
  'Something went wrong on our side, not with your keys. We have been told. Tap Resume to try again; everything finished so far is kept.';

/**
 * A run that ended before the studio's program could say why in plain words leaves only its last technical line. Each
 * known one gets its real meaning; anything else is ours, and the details go to the owner by themselves.
 */
const KNOWN: { sign: RegExp; text: string; fix?: string }[] = [
  {
    sign: /storage is full/i,
    text: 'Your storage is full (the free plan holds 10 GB). Choose what to delete here, then tap Resume.',
  },
  {
    sign: /daily free (download|request) limit/i,
    text: 'Today’s free downloads from your storage are used up. They start again at 1 am Lagos time; tap Resume after that.',
  },
  {
    sign: /PerDay|free AI allowance/,
    text: 'Today’s free AI allowance is used up. Tap Resume after it refills; nothing done so far is lost.',
  },
  {
    sign: /Backblaze: HTTP 401|bad_auth_token|cannot reach the Recapsom bucket/i,
    text: 'Backblaze no longer accepts your storage key. Replace it, then tap Resume.',
    fix: 'storageKey',
  },
  {
    sign: /API_KEY_INVALID|Gemini: HTTP 40[13]/,
    text: 'Gemini no longer accepts your key. Replace it, then tap Resume.',
    fix: 'gemini',
  },
  {
    sign: /Groq: HTTP 401/,
    text: 'Groq no longer accepts your key. Replace it, then tap Resume.',
    fix: 'groq',
  },
  {
    sign: /missing: |is missing|are missing/i,
    text: 'Your studio is missing a key. Open your keys and check each step has a green tick.',
  },
  {
    sign: /HTTP 5\d\d|network error|timed out|service_unavailable/i,
    text: 'A free service didn’t answer properly. This is usually brief: tap Resume in a few minutes.',
  },
];

/** For a run that stopped on its own: `reason` is the technical line GitHub kept. */
export function explainRun(reason: string): Stop {
  const known = KNOWN.find(({ sign }) => sign.test(reason));
  return {
    text: known?.text ?? OURS,
    step: stepNamed(known?.fix),
    isStorageFull: /storage is full/i.test(reason),
  };
}

/** For a recap whose studio said itself, in plain words, why it stopped. */
export function explainStop(reason: string | undefined, fix: string | undefined): Stop {
  const text = (reason ?? '').trim();
  const sentence = text ? `${text[0]!.toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}` : OURS;
  return {
    // The same words go to Telegram; here the buttons are right underneath.
    text: sentence
      .replace(/Open Settings in the app[^.]*/, 'Replace it here, then tap Resume')
      .replace(/(s)ay “resume”/gi, (_, s: string) => (s === 'S' ? 'Tap Resume' : 'tap Resume')),
    step: stepNamed(fix),
    isStorageFull: /storage is full/i.test(text),
  };
}
