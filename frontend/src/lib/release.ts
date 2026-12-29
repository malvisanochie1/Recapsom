/**
 * The branch the trial website was built from; empty on the live one. The trial website is where an update is checked
 * before anyone else gets it: it has its own address and runs the trial engine. Set at build time.
 */
export const trialBranch = process.env.EXPO_PUBLIC_TRIAL_BRANCH ?? '';

export const isTrial = trialBranch !== '';
