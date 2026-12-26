import type { HandLook } from '@/lib/hand/look';
import { LINEAR, toByte } from '@/lib/hand/patch';
import type { HandRect } from '@/lib/hand/shape';

/** What a place looks like in numbers: its color, and its light in stops from middle gray. Models guess both badly by eye. */
export interface HandColor { readonly color: string; readonly light: number }
export interface HandColors { readonly before: HandColor; readonly after: HandColor; readonly around: HandColor | null }

/** A channel that moved by less than this did not change: it is noise of the picture. */
const CHANGED = 3;

function meter() {
  const sum = [0, 0, 0];
  let count = 0;
  return {
    add(pixels: Uint8ClampedArray, at: number) { for (let c = 0; c < 3; c += 1) sum[c]! += LINEAR[pixels[at + c]!]!; count += 1; },
    read(): HandColor | null {
      if (!count) return null;
      const [r, g, b] = sum.map((v) => v / count) as [number, number, number], light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      return { color: `#${[r, g, b].map((v) => toByte(v).toString(16).padStart(2, '0')).join('')}`, light: Number(Math.log2(Math.max(light, 1e-3) / 0.18).toFixed(1)) };
    },
  };
}

/**
 * Compares two close-ups of the same place, before and after the strokes, inside `rect` of the photo: what changed there,
 * from what to what, and what lies around it untouched. Null when nothing changed.
 */
export function handColors(before: HandLook, after: HandLook, rect: HandRect): HandColors | null {
  const { box, size } = before.seen, kx = size[0] / box[2], ky = size[1] / box[3], margin = 24;
  const x0 = Math.max(0, Math.floor((rect.x - box[0]) * kx) - margin), x1 = Math.min(size[0], Math.ceil((rect.x + rect.w - box[0]) * kx) + margin);
  const y0 = Math.max(0, Math.floor((rect.y - box[1]) * ky) - margin), y1 = Math.min(size[1], Math.ceil((rect.y + rect.h - box[1]) * ky) + margin);
  const was = meter(), is = meter(), beside = meter();
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
    const at = (y * size[0] + x) * 4;
    if ([0, 1, 2].some((c) => Math.abs(before.pixels[at + c]! - after.pixels[at + c]!) >= CHANGED)) { was.add(before.pixels, at); is.add(after.pixels, at); } else beside.add(before.pixels, at);
  }
  const [from, to] = [was.read(), is.read()];
  return from && to ? { before: from, after: to, around: beside.read() } : null;
}
