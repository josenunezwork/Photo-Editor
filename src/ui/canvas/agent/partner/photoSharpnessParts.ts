import type { Document } from '@/model/Document';
import type { Compositor } from '@/engine/Compositor';
import { BLUR_UNDONE_BY } from '@/lib/automation/agent/creativePartner/photoSharpness';
import type { PhotoSoftness } from '@/lib/pixelOps/photoBlurTrial';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { graphicsCaughtUp } from '@/ui/canvas/hooks/graphicsCaughtUp';
import type { PhotoSoftnessRequest } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerProtocol';

const PART = 256, STRONGEST = 12, SPREAD = 16, SMALL_EDGE = 256;
type Small = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;
type Rect = Readonly<{ x: number; y: number; w: number; h: number }>;
/** Lets the window draw and answer between two pieces of work. */
const pause = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** The photo in squares: the few with the strongest edges, found in its small copy, strongest first, and some spread evenly over it. */
function chooseParts(document: Document, small: Small): { strongest: Rect[]; spread: Rect[] } {
  const w = Math.min(PART, document.width), h = Math.min(PART, document.height);
  const columns = Math.max(1, Math.floor(document.width / w)), rows = Math.max(1, Math.floor(document.height / h));
  const strength = new Float64Array(columns * rows);
  for (let y = 0; y + 1 < small.height; y += 1) {
    for (let x = 0; x + 1 < small.width; x += 1) {
      const i = (y * small.width + x) * 4 + 1;
      const step = Math.max(Math.abs(small.data[i + 4]! - small.data[i]!), Math.abs(small.data[i + small.width * 4]! - small.data[i]!));
      const cell = Math.min(rows - 1, Math.floor((y + 0.5) / small.height * document.height / h)) * columns + Math.min(columns - 1, Math.floor((x + 0.5) / small.width * document.width / w));
      strength[cell] = strength[cell]! + step * step;
    }
  }
  const at = (cell: number): Rect => ({ x: (cell % columns) * w, y: Math.floor(cell / columns) * h, w, h });
  const count = Math.min(SPREAD, strength.length);
  return {
    strongest: Array.from(strength.keys()).sort((a, b) => strength[b]! - strength[a]!).slice(0, STRONGEST).map(at),
    spread: Array.from({ length: count }, (_, i) => at(Math.floor((i + 0.5) * strength.length / count))),
  };
}

/** One plain photo at its own size: only there can its own pixels be mended and stand where they were. */
const isPlainPhoto = ({ width, height, layers: [photo, ...others] }: Document): boolean => !!photo && others.length === 0 && photo.type === 'raster' && !photo.hasMask
  && photo.opacity === 1 && photo.blendMode === 'normal' && !photo.rotation && !photo.quad && photo.offset.x === 0 && photo.offset.y === 0
  && [photo.size, photo.sourceSize].every(({ w, h }) => w === width && h === height);

/** Reads the parts in a worker: on the page, the grain of a photo alone held the window for five seconds. */
async function readInWorker(request: PhotoSoftnessRequest, signal: AbortSignal): Promise<PhotoSoftness | null> {
  const { createWholeLayerFilterWorker } = await import('@/ui/canvas/pixelOps/wholeLayerFilterWorkerFactory');
  const worker = createWholeLayerFilterWorker('photo');
  try {
    return await new Promise((resolve) => {
      worker.addEventListener('message', ({ data }: MessageEvent<PhotoSoftness>) => { resolve(data); });
      worker.addEventListener('error', () => { resolve(null); });
      signal.addEventListener('abort', () => { resolve(null); }, { once: true });
      worker.postMessage(request);
    });
  } finally { worker.terminate(); }
}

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
    const { strongest, spread } = chooseParts(document, small);
    if (isPlainPhoto(document)) {
      const parts = await Promise.all([...strongest, ...spread].map((rect) => renderer.readLayerRegionPixelsSrgbAsync(photo, rect)));
      const read = parts.flatMap((part) => (part ? [{ width: part.width, height: part.height, data: new Uint8ClampedArray(part.data.buffer as ArrayBuffer, part.data.byteOffset, part.data.byteLength) }] : []));
      return read.length < parts.length ? null : await readInWorker({ kind: 'read-softness', strongest: read.slice(0, strongest.length), spread: read.slice(strongest.length) }, signal);
    }
    const parts: RgbaImage[] = [];
    for (const { x, y, w: width, h: height } of strongest.slice(0, STRONGEST / 2)) {
      parts.push({ width, height, data: new Uint8ClampedArray(renderer.captureCompositeRectSample(document, { x, y, width, height }).data) });
      await pause();
    }
    const read = await readInWorker({ kind: 'read-softness', strongest: parts, spread: [] }, signal);
    return read && { ...read, blur: 'sharp' };
  } catch { return null; }
}
