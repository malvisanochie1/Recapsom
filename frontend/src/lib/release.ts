/**
 * The branch the trial website was built from; empty on the live one. The trial website is where an update is checked
 * before anyone else gets it: it has its own address, runs the trial engine and talks to the trial's own copies of the
 * server functions. Set at build time.
 */
export const trialBranch = process.env.EXPO_PUBLIC_TRIAL_BRANCH ?? '';

export const isTrial = trialBranch !== '';

/** A server function by name, or the trial's own copy of it. */
export function serverFunction(name: 'studio' | 'door' | 'storage'): string {
  return isTrial ? `${name}-trial` : name;
}
