import type { Document } from '@/model/Document';
import type { Compositor } from '@/engine/Compositor';
import type { PhotoSoftness } from '@/lib/automation/agent/creativePartner/photoSharpness';
import {
  BLUR_SMALL_EDGE,
  BLUR_UNDONE_BY,
  readPhotoSharpness,
  SHARPNESS_PARTS,
  sharpestCellRects,
  type SharpnessPixels,
} from '@/lib/photoBlurSharpness';

/** Lets the window draw and answer between two pieces of work. */
const pause = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** The few parts of the photo with the strongest edges, found in its small copy and read at full size. */
function sharpestParts(document: Document, renderer: Compositor, small: SharpnessPixels): SharpnessPixels[] {
  return sharpestCellRects(small, document.width, document.height)
    .map((rect) => renderer.captureCompositeRectSample(document, rect));
}

/** One plain photo at its own size: only there can its own pixels be mended and stand where they were. */
const isPlainPhoto = ({ width, height, layers: [photo, ...others] }: Document): boolean => !!photo && others.length === 0 && photo.type === 'raster' && !photo.hasMask
  && photo.opacity === 1 && photo.blendMode === 'normal' && !photo.rotation && !photo.quad && photo.offset.x === 0 && photo.offset.y === 0
  && [photo.size, photo.sourceSize].every(({ w, h }) => w === width && h === height);

/**
 * How soft the photo is, or null when it cannot be read just now: Ask then takes its usual step instead of failing. It
 * reads the photo itself, because the photo statistics may be late for the first request after opening.
 */
export async function askPhotoSoftness(document: Document, renderer: Compositor, kept: readonly object[]): Promise<PhotoSoftness | null> {
  try {
    const parts = sharpestParts(document, renderer, renderer.captureCompositeSample(document, BLUR_SMALL_EDGE));
    const sharpness = readPhotoSharpness(parts.slice(0, SHARPNESS_PARTS));
    if (!isPlainPhoto(document)) return { sharpness, blur: 'sharp' };
    if (kept.some((step) => BLUR_UNDONE_BY.has(step))) return { sharpness, blur: 'rims' };
    await pause();
    const { findBlurToUndo } = await import('@/lib/pixelOps/photoBlurTrial');
    const images = parts.map(({ width, height, data }) => ({ width, height, data: new Uint8ClampedArray(data) }));
    return { sharpness, blur: await findBlurToUndo(images, sharpness, pause) };
  } catch { return null; }
}
