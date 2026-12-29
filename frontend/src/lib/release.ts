/**
 * Which Recapsom this is. The trial website is where an update is checked before anyone else gets it: it has its
 * own address, and studios connected there run the trial engine. Set at build time.
 */
export const isTrial = process.env.EXPO_PUBLIC_TRIAL === '1';
// broken on purpose
