/**
 * What a person is told when their recap stops. Only problems they can fix themselves are named, in
 * plain words. Everything else gets a calm general line: the technical reason goes to the owner's
 * problem reports, never to the person.
 */
export function explainStop(reason: string): string {
  if (/manage other keys|too powerful|key-refused|key-cannot-make-storage/i.test(reason)) {
    return 'Your Backblaze key needs to be replaced. Open Settings, then Manage keys, and follow the Backblaze step. Then tap Start again.';
  }
  return 'Something went wrong while making this recap. Tap Start again in a few minutes.';
}
