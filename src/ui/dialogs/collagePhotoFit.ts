import type { Size } from '@/model/types';

/** What a photo keeps beyond what its frame shows, so it can still be moved or enlarged a little in its frame later. */
const HEADROOM = 1.25;
/** A photo this close to what it needs goes in as it is: a smaller copy would save little and cost a re-encode. */
const WORTH_SHRINKING = 0.7;

/** The size a photo of `natural` size needs to cover `frame` with room to spare, never larger than it is. */
export function collagePhotoSize(natural: Size, frame: Size): Size {
  const scale = Math.min(1, HEADROOM * Math.max(frame.w / natural.w, frame.h / natural.h));
  return { w: Math.max(1, Math.round(natural.w * scale)), h: Math.max(1, Math.round(natural.h * scale)) };
}

/**
 * A photo from disk, made only as large as its frame needs. Nine camera photos at full size would pass what one tab can
 * hold, and the ones past that would not open; the frame shows no more than this anyway. The browser decodes and scales
 * off the main thread, and the copy is lossless. A photo the browser cannot decode itself (a camera's own format) goes
 * in as it is, and so does any photo when anything fails.
 */
export async function fitCollagePhoto(file: File, natural: Size | undefined, frame: Size): Promise<File> {
  if (!natural || natural.w <= 0 || natural.h <= 0) return file;
  const size = collagePhotoSize(natural, frame);
  if (size.w * size.h > natural.w * natural.h * WORTH_SHRINKING) return file;
  try {
    const bitmap = await createImageBitmap(file, { resizeWidth: size.w, resizeHeight: size.h, resizeQuality: 'high' });
    const canvas = new OffscreenCanvas(size.w, size.h);
    const context = canvas.getContext('bitmaprenderer');
    if (!context) { bitmap.close(); return file; }
    context.transferFromImageBitmap(bitmap);
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return new File([blob], file.name.replace(/\.[^.]+$/u, '') + '.png', { type: 'image/png', lastModified: file.lastModified });
  } catch {
    return file;
  }
}
