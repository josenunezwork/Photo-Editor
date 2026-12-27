import type { Document } from '@/model/Document';
import type { Compositor } from '@/engine/Compositor';
import { BLUR_UNDONE_BY, readPhotoSharpness, type PhotoSoftness } from '@/lib/automation/agent/creativePartner/photoSharpness';

/** Six parts say how sharp the photo is; which way it is blurred takes edges in every direction, so more of them. */
const PART = 256, PARTS = 6, BLUR_PARTS = 12, SMALL_EDGE = 256;
type Small = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;
/** Lets the window draw and answer between two pieces of work. */
const pause = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** The few parts of the photo with the strongest edges, found in its small copy and read at full size. */
function sharpestParts(document: Document, renderer: Compositor, small: Small): Small[] {
  const width = Math.min(PART, document.width), height = Math.min(PART, document.height);
  const columns = Math.max(1, Math.floor(document.width / width)), rows = Math.max(1, Math.floor(document.height / height));
  const strength = new Float64Array(columns * rows);
  for (let y = 0; y + 1 < small.height; y += 1) {
    for (let x = 0; x + 1 < small.width; x += 1) {
      const i = (y * small.width + x) * 4 + 1;
      const step = Math.max(Math.abs(small.data[i + 4]! - small.data[i]!), Math.abs(small.data[i + small.width * 4]! - small.data[i]!));
      const cell = Math.min(rows - 1, Math.floor((y + 0.5) / small.height * document.height / height)) * columns + Math.min(columns - 1, Math.floor((x + 0.5) / small.width * document.width / width));
      strength[cell] = strength[cell]! + step * step;
    }
  }
  return Array.from(strength.keys()).sort((a, b) => strength[b]! - strength[a]!).slice(0, BLUR_PARTS)
    .map((cell) => renderer.captureCompositeRectSample(document, { x: (cell % columns) * width, y: Math.floor(cell / columns) * height, width, height }));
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
    const parts = sharpestParts(document, renderer, renderer.captureCompositeSample(document, SMALL_EDGE));
    const sharpness = readPhotoSharpness(parts.slice(0, PARTS));
    if (!isPlainPhoto(document)) return { sharpness, blur: 'sharp' };
    if (kept.some((step) => BLUR_UNDONE_BY.has(step))) return { sharpness, blur: 'rims' };
    await pause();
    const { findBlurToUndo } = await import('@/lib/pixelOps/photoBlurTrial');
    const images = parts.map(({ width, height, data }) => ({ width, height, data: new Uint8ClampedArray(data) }));
    return { sharpness, blur: await findBlurToUndo(images, sharpness, pause) };
  } catch { return null; }
}
