import samplePhotoUrl from './sample-citrus.svg';

/** The one built-in sample photo, opened by Start's sample tile and by Ask's "Try a Sample". Start does not count it as one of the person's own recent files. */
export const SAMPLE_PHOTO = Object.freeze({ url: samplePhotoUrl, fileName: 'Citrus still life.jpg', width: 1920, height: 1200 });

/** The drawing as the photo it stands for. Drawn here, it opens at a photo's size and stays sharp. */
async function drawSamplePhoto(): Promise<File> {
  const picture = new Image(SAMPLE_PHOTO.width, SAMPLE_PHOTO.height);
  picture.src = SAMPLE_PHOTO.url;
  await picture.decode();
  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_PHOTO.width;
  canvas.height = SAMPLE_PHOTO.height;
  canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.95); });
  if (!blob) throw new Error('Sample unavailable');
  return new File([blob], SAMPLE_PHOTO.fileName, { type: 'image/jpeg' });
}

/** A shipped sample as an ordinary one-layer photo file, the still life when none is named; rejects when it cannot be read. */
export async function readSamplePhotoFile(sample?: { readonly url: string; readonly fileName: string }): Promise<File> {
  if (!sample) return drawSamplePhoto();
  const response = await fetch(sample.url);
  if (!response.ok) throw new Error('Sample unavailable');
  return new File([await response.blob()], sample.fileName, { type: 'image/jpeg' });
}
