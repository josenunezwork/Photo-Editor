import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

/** Both pictures are read no longer than this: enough to lay them on each other, whatever the size of the photo. */
const LONGEST = 700;

/** A photo as the steps are learned from it. */
export function readPairPicture(photo: ImageBitmap): RgbaImage {
  const scale = Math.min(1, LONGEST / Math.max(photo.width, photo.height));
  const width = Math.max(1, Math.round(photo.width * scale)), height = Math.max(1, Math.round(photo.height * scale));
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No canvas to read a photo on.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(photo, 0, 0, width, height);
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}
