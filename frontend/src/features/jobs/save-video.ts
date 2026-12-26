import { requireOptionalNativeModule } from 'expo';
import { Directory, File, Paths } from 'expo-file-system';
import { Linking } from 'react-native';

/** Where finished videos go on the phone: an album that is the Pictures/Recapsom folder on Android. */
const ALBUM = 'Recapsom';

export class SaveVideoError extends Error {}

/**
 * Downloads one video and saves it straight into the Recapsom album/folder, which is made the first time
 * and reused after that. Nothing opens or plays. Saving needs the phone's permission once.
 */
export async function saveVideo(
  url: string,
  fileName: string,
  onProgress?: (share: number) => void,
): Promise<'saved' | 'opened'> {
  // Apps installed before this feature lack the gallery module: they download through the browser instead.
  if (!requireOptionalNativeModule('ExpoMediaLibraryNext')) {
    await Linking.openURL(url);
    return 'opened';
  }
  const { Album, Asset, requestPermissionsAsync } = await import('expo-media-library');
  const permission = await requestPermissionsAsync(true);
  if (!permission.granted) {
    throw new SaveVideoError('Allow Recapsom to save videos, then tap Download again.');
  }
  const folder = new Directory(Paths.cache, 'downloads');
  folder.create({ idempotent: true, intermediates: true });
  const target = new File(folder, fileName);
  if (target.exists) target.delete();
  const file = await File.downloadFileAsync(url, target, {
    onProgress: ({ bytesWritten, totalBytes }) => {
      if (totalBytes > 0) onProgress?.(bytesWritten / totalBytes);
    },
  });
  try {
    const album = await Album.get(ALBUM);
    if (album) {
      await Asset.create(file.uri, album);
    } else {
      const asset = await Asset.create(file.uri);
      await Album.create(ALBUM, [asset], true);
    }
  } finally {
    if (file.exists) file.delete();
  }
  return 'saved';
}
