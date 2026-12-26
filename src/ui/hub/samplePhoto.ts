import lakeUrl from '@/lib/image/sample-lake.jpg';
import { readSampleFile } from '@/lib/image/sampleFile';

import samplePhotoFileUrl from './samples/sample-photo-dog.jpg';
import samplePhotoTileUrl from './samples/sample-tile-photo.webp';

/**
 * The one built-in sample photo, opened by Start's sample tile and by Ask's "Try a Sample". `url` is the small picture on
 * the tile; the photo itself, the same crop at full size, is fetched when wanted.
 */
export const SAMPLE_PHOTO = Object.freeze({ url: samplePhotoTileUrl, fileUrl: samplePhotoFileUrl, fileName: 'Dog on the beach.jpg', width: 2496, height: 1560 });

/** A second photo for what needs two at once: the lake of the sample document. */
export const SECOND_SAMPLE_PHOTO = Object.freeze({ url: lakeUrl, fileName: 'Mountain lake.jpg' });

const DRAWN_SAMPLE_PHOTO_NAME = 'Citrus still life.jpg';

/** Whether a file name, with or without its ending, is a sample photo's: Start does not count it as the person's own recent work. */
export const isSamplePhotoName = (name: string): boolean => [SAMPLE_PHOTO.fileName, SECOND_SAMPLE_PHOTO.fileName, DRAWN_SAMPLE_PHOTO_NAME]
  .some(own => own === name || own.startsWith(`${name}.`));

/** A shipped sample as an ordinary one-layer photo file, the dog when none is named. Rejects when it cannot be read, as without a connection. */
export async function readSamplePhotoFile(sample: { readonly url: string; readonly fileName: string } = { url: SAMPLE_PHOTO.fileUrl, fileName: SAMPLE_PHOTO.fileName }): Promise<File> {
  return new File([await readSampleFile(sample.url)], sample.fileName, { type: 'image/jpeg' });
}
