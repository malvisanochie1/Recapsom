import { Linking } from 'react-native';

export class SaveVideoError extends Error {}

/**
 * A website can't save into a folder by itself: the link downloads under the video's own name, into the
 * browser's downloads (on iPhone, after Apple's own "Download" question).
 */
export async function saveVideo(url: string): Promise<'opened'> {
  await Linking.openURL(url);
  return 'opened';
}
