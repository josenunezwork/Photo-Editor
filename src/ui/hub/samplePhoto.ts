import samplePhotoUrl from './sample-citrus.jpg';

/** The one built-in sample photo, opened by Start's sample tile and by Ask's "Try a Sample". Start does not count it as one of the person's own recent files. */
export const SAMPLE_PHOTO = Object.freeze({ url: samplePhotoUrl, fileName: 'Citrus still life.jpg', width: 640, height: 400 });

/** Reads the shipped sample as an ordinary one-layer photo file; rejects when it cannot be read. */
export async function readSamplePhotoFile(): Promise<File> {
  const response = await fetch(SAMPLE_PHOTO.url);
  if (!response.ok) throw new Error('Sample unavailable');
  return new File([await response.blob()], SAMPLE_PHOTO.fileName, { type: 'image/jpeg' });
}
