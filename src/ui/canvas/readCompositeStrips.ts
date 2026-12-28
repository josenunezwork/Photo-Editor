import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import type { Document } from '@/model/Document';

/** Threshold above which full-frame GPU readback is split into strips so 24 MP photos never freeze the main thread. */
export const STRIP_READ_PIXEL_THRESHOLD = 4_000_000;
/** ~2 MP (~8 MB RGBA) per strip keeps each GPU->CPU copy and zero-alpha pass under ~15 ms. */
const STRIP_MAX_PIXELS = 2_097_152;

const nextTurn = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

/**
 * Reads a full composite as sRGB RGBA in horizontal strips with main-thread yields between strips when the photo is
 * large, producing byte-for-byte identical pixels to `readCompositePixelsSrgbAsync` without stalling the window.
 * Stops early and returns null when `signal` aborts or `isCurrent()` becomes false between strips.
 */
export async function readCompositeStrips(
  compositor: Partial<Pick<Compositor, 'readCompositePixelsSrgb' | 'readCompositePixelsSrgbAsync' | 'readCompositeRegionPixelsSrgbAsync'>>,
  target: Document,
  signal?: AbortSignal,
  isCurrent?: () => boolean,
): Promise<ReadbackPixels | null> {
  if (signal?.aborted || (isCurrent && !isCurrent())) return null;
  const { width, height } = target;
  const totalPixels = width * height;
  if (totalPixels <= STRIP_READ_PIXEL_THRESHOLD || typeof compositor.readCompositeRegionPixelsSrgbAsync !== 'function') {
    const whole = typeof compositor.readCompositePixelsSrgbAsync === 'function'
      ? await compositor.readCompositePixelsSrgbAsync(target, signal)
      : typeof compositor.readCompositePixelsSrgb === 'function'
        ? compositor.readCompositePixelsSrgb(target)
        : null;
    return signal?.aborted || (isCurrent && !isCurrent()) ? null : whole;
  }
  const stripRows = Math.max(64, Math.min(height, Math.floor(STRIP_MAX_PIXELS / Math.max(1, width))));
  const data = new Uint8Array(totalPixels * 4);
  const rowBytes = width * 4;
  for (let y = 0; y < height; y += stripRows) {
    if (signal?.aborted || (isCurrent && !isCurrent())) return null;
    const h = Math.min(stripRows, height - y);
    const strip = await compositor.readCompositeRegionPixelsSrgbAsync(target, { x: 0, y, w: width, h }, signal);
    if (!strip || signal?.aborted || (isCurrent && !isCurrent())) return null;
    data.set(strip.data, y * rowBytes);
    if (y + h < height) await nextTurn();
  }
  return signal?.aborted || (isCurrent && !isCurrent()) ? null : { width, height, data };
}
