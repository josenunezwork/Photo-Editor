import type { Document } from '@/model/Document';
import type { Compositor } from '@/engine/Compositor';
import { BLUR_UNDONE_BY } from '@/lib/photoBlurShape';
import type { PhotoSoftness } from '@/lib/pixelOps/photoBlurTrial';
import { chooseParts, SMALL_EDGE } from '@/lib/pixelOps/photoSoftnessSquares';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { graphicsCaughtUp } from '@/ui/canvas/hooks/graphicsCaughtUp';
import { readLayerSoftness, readSoftnessInWorker } from '@/ui/canvas/pixelOps/photoSoftnessParts';

/** Of a picture made of layers, so many of the strongest parts say how sharp it is. */
const SEEN_PARTS = 6;
/** Lets the window draw and answer between two pieces of work. */
const pause = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** One plain photo at its own size: only there can its own pixels be mended and stand where they were. */
const isPlainPhoto = ({ width, height, layers: [photo, ...others] }: Document): boolean => !!photo && others.length === 0 && photo.type === 'raster' && !photo.hasMask
  && photo.opacity === 1 && photo.blendMode === 'normal' && !photo.rotation && !photo.quad && photo.offset.x === 0 && photo.offset.y === 0
  && [photo.size, photo.sourceSize].every(({ w, h }) => w === width && h === height);

/**
 * How soft and how grainy the photo is, or null when it cannot be read just now: Ask then takes its usual step instead of
 * failing. It reads the photo itself, because the photo statistics may be late for the first request after opening.
 */
export async function askPhotoSoftness(document: Document, renderer: Compositor, kept: readonly object[], signal: AbortSignal): Promise<PhotoSoftness | null> {
  if (kept.some((step) => BLUR_UNDONE_BY.has(step))) return { sharpness: null, grain: false, blur: 'rims' };
  try {
    // Asked for pixels before the graphics card is done with the photo, it would hold the window until it is.
    await graphicsCaughtUp(renderer, signal);
    const small = await renderer.captureCompositeSampleAsync(document, SMALL_EDGE, signal), [photo] = document.layers;
    if (!small || !photo) return null;
    if (isPlainPhoto(document)) return await readLayerSoftness(renderer, photo, document, small, signal);
    const parts: RgbaImage[] = [];
    for (const { x, y, w: width, h: height } of chooseParts(document, small).strongest.slice(0, SEEN_PARTS)) {
      parts.push({ width, height, data: new Uint8ClampedArray(renderer.captureCompositeRectSample(document, { x, y, width, height }).data) });
      await pause();
    }
    const read = await readSoftnessInWorker({ kind: 'read-softness', strongest: parts, spread: [] }, signal);
    return read && { ...read, blur: 'sharp' };
  } catch { return null; }
}
