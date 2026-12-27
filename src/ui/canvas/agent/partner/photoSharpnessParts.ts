import type { Document } from '@/model/Document';
import type { Compositor } from '@/engine/Compositor';
import { readPhotoSharpness } from '@/lib/automation/agent/creativePartner/photoSharpness';

const PART = 256, PARTS = 6, SMALL_EDGE = 256;
type Small = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;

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
  return Array.from(strength.keys()).sort((a, b) => strength[b]! - strength[a]!).slice(0, PARTS)
    .map((cell) => renderer.captureCompositeRectSample(document, { x: (cell % columns) * width, y: Math.floor(cell / columns) * height, width, height }));
}

/**
 * How sharp the photo is, or null when it cannot be read just now: Ask then takes its usual step instead of failing. It
 * reads the photo itself, because the photo statistics may be late for the first request after opening.
 */
export function askPhotoSharpness(document: Document, renderer: Compositor): number | null {
  try { return readPhotoSharpness(sharpestParts(document, renderer, renderer.captureCompositeSample(document, SMALL_EDGE))); } catch { return null; }
}
