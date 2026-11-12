/**
 * Removes SAM 3.1's isolated specks and pinholes from a mask before the worker hands it on, so the editor's selection
 * route and task regions both receive the same cleaned mask (ADR 0098, `.codex/gia-rough-edges.md` item 4).
 *
 * Foreground is alpha >= 128. Foreground parts are 8-connected and background holes 4-connected, so a hole and the part
 * around it never share a diagonal. A part or an enclosed hole smaller than `max(24, ceil(0.002 x largest part))` flips;
 * a hole touching the image border is background, not a hole. Thin structure attached to the subject is part of the
 * subject's component and is never touched. When the flips would change more than 5% of the foreground, the mask is
 * not speckled but uncertain, and the original comes back unchanged. Scores are never touched.
 *
 * Fail direction: anything derived from a mask (digest, bounds, coverage) must be computed from the returned bytes, so
 * clean before deriving, never after.
 */
import type { Sam31Response } from '@/lib/segmentation/sam31Protocol';

export const SAM_MASK_MIN_SPECK_PX = 24;
export const SAM_MASK_SPECK_FRACTION = 0.002;
export const SAM_MASK_MAX_CHANGED_FRACTION = 0.05;

export interface SamMaskCleanup {
  /** The cleaned 0/255 mask, or the input array itself when nothing changed or the 5% guard refused. */
  readonly alpha: Uint8Array;
  readonly removedPixels: number;
  readonly filledPixels: number;
  readonly guarded: boolean;
}

/** Labels connected runs of `inside` pixels with an explicit stack; returns per-label areas (index 0 unused). */
function label(inside: Uint8Array, width: number, height: number, eight: boolean, labels: Int32Array, stack: Int32Array): number[] {
  const areas = [0];
  for (let start = 0; start < inside.length; start += 1) {
    if (!inside[start] || labels[start] !== 0) continue;
    const id = areas.length; let area = 0; let top = 0;
    labels[start] = id; stack[top++] = start;
    while (top > 0) {
      const index = stack[--top]!; area += 1;
      const x = index % width; const y = (index - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy; if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if ((dx === 0 && dy === 0) || (!eight && dx !== 0 && dy !== 0)) continue;
          const nx = x + dx; if (nx < 0 || nx >= width) continue;
          const next = ny * width + nx;
          if (inside[next] && labels[next] === 0) { labels[next] = id; stack[top++] = next; }
        }
      }
    }
    areas.push(area);
  }
  return areas;
}

export function cleanSamMask(alpha: Uint8Array, width: number, height: number): SamMaskCleanup {
  const count = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== count) throw new RangeError('mask size does not match its dimensions');
  const unchanged = (removedPixels: number, filledPixels: number, guarded: boolean): SamMaskCleanup => ({ alpha, removedPixels, filledPixels, guarded });
  const foreground = new Uint8Array(count); const background = new Uint8Array(count);
  let foregroundArea = 0;
  for (let index = 0; index < count; index += 1) {
    if (alpha[index]! >= 128) { foreground[index] = 1; foregroundArea += 1; } else background[index] = 1;
  }
  if (foregroundArea === 0 || foregroundArea === count) return unchanged(0, 0, false);
  const stack = new Int32Array(count);
  const parts = new Int32Array(count);
  const partAreas = label(foreground, width, height, true, parts, stack);
  let largest = 0; for (const area of partAreas) largest = Math.max(largest, area);
  const threshold = Math.max(SAM_MASK_MIN_SPECK_PX, Math.ceil(SAM_MASK_SPECK_FRACTION * largest));
  const gaps = new Int32Array(count);
  const gapAreas = label(background, width, height, false, gaps, stack);
  const border = new Uint8Array(gapAreas.length);
  for (let x = 0; x < width; x += 1) { border[gaps[x]!] = 1; border[gaps[(height - 1) * width + x]!] = 1; }
  for (let y = 0; y < height; y += 1) { border[gaps[y * width]!] = 1; border[gaps[y * width + width - 1]!] = 1; }
  let removedPixels = 0; let filledPixels = 0;
  for (let id = 1; id < partAreas.length; id += 1) if (partAreas[id]! < threshold) removedPixels += partAreas[id]!;
  for (let id = 1; id < gapAreas.length; id += 1) if (!border[id] && gapAreas[id]! < threshold) filledPixels += gapAreas[id]!;
  if (removedPixels + filledPixels === 0) return unchanged(0, 0, false);
  if (removedPixels + filledPixels > SAM_MASK_MAX_CHANGED_FRACTION * foregroundArea) return unchanged(removedPixels, filledPixels, true);
  const cleaned = new Uint8Array(count);
  for (let index = 0; index < count; index += 1) {
    const keep = foreground[index]
      ? partAreas[parts[index]!]! >= threshold
      : !border[gaps[index]!] && gapAreas[gaps[index]!]! < threshold;
    cleaned[index] = keep ? 255 : 0;
  }
  return { alpha: cleaned, removedPixels, filledPixels, guarded: false };
}

/** Cleans every candidate independently; masks that did not change keep their exact base64 text. */
export function cleanSam31ResponseMasks<T extends Sam31Response>(response: T): T {
  const masks = response.masks.map(mask => {
    const bytes = new Uint8Array(Buffer.from(mask.alpha8Base64, 'base64'));
    if (bytes.length !== response.width * response.height) return mask;
    const cleaned = cleanSamMask(bytes, response.width, response.height).alpha;
    return cleaned === bytes ? mask : { ...mask, alpha8Base64: Buffer.from(cleaned).toString('base64') };
  });
  return { ...response, masks };
}
