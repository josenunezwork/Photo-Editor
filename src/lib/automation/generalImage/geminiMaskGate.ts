// Whether a regional Gemini edit carries a mask picture. The engine asks this when it builds the request; the device asks
// it to know that a wider second try would post the same request as the first.
import type { PaidPatchKind } from './paidPatchPrompt';

/** Patch kinds whose single target the crop itself makes obvious; the black/white mask image is dropped for them by default. */
export const GEMINI_MASK_FREE_PATCH_KINDS: ReadonlySet<PaidPatchKind> = new Set(['remove', 'clean-plate', 'paste-harmonize']);
/** Mask components smaller than this many carrier pixels (anti-aliasing specks) do not make a target ambiguous. */
const MIN_MASK_COMPONENT_PIXELS = 24;

/** A single counted target must fill at least this share of its box, or the box would cover protected content. */
export const GEMINI_MASK_FREE_MIN_BOX_FILL = 0.6;
export type MaskBox = Readonly<{ x: number; y: number; width: number; height: number }>;

/**
 * Finds 8-connected mask regions of at least MIN_MASK_COMPONENT_PIXELS pixels (smaller specks are ignored), stopping at 2.
 * `box` and `fill` describe the counted components only, so a stray speck can never stretch the box. `channel` 3 reads an
 * alpha mask; 0 reads a carrier guide (grey in RGB, opaque alpha).
 */
export function geminiRegionalMaskTarget(mask: Uint8Array, width: number, height: number, channel: 0 | 3 = 3): Readonly<{ components: number; box: MaskBox | null; fill: number }> {
  const count = width * height;
  if (mask.length !== count * 4) return { components: 0, box: null, fill: 0 };
  const seen = new Uint8Array(count);
  const stack = new Int32Array(count);
  let components = 0, pixels = 0, minX = width, minY = height, maxX = -1, maxY = -1;
  for (let start = 0; start < count; start += 1) {
    if (seen[start] || mask[start * 4 + channel] === 0) continue;
    let top = 0, size = 0, cMinX = width, cMinY = height, cMaxX = -1, cMaxY = -1;
    stack[top++] = start; seen[start] = 1;
    while (top > 0) {
      const index = stack[--top]!;
      size += 1;
      const x = index % width, y = (index - x) / width;
      if (x < cMinX) cMinX = x;
      if (x > cMaxX) cMaxX = x;
      if (y < cMinY) cMinY = y;
      if (y > cMaxY) cMaxY = y;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const next = ny * width + nx;
        if (seen[next] || mask[next * 4 + channel] === 0) continue;
        seen[next] = 1; stack[top++] = next;
      }
    }
    if (size < MIN_MASK_COMPONENT_PIXELS) continue;
    components += 1; pixels += size;
    minX = Math.min(minX, cMinX); minY = Math.min(minY, cMinY); maxX = Math.max(maxX, cMaxX); maxY = Math.max(maxY, cMaxY);
    if (components >= 2) break;
  }
  if (maxX < 0) return { components: 0, box: null, fill: 0 };
  const box = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  return { components, box, fill: pixels / (box.width * box.height) };
}

/** Counts counted mask regions (see geminiRegionalMaskTarget), stopping at 2. */
export function geminiRegionalMaskComponents(mask: Uint8Array, width: number, height: number, channel: 0 | 3 = 3): number {
  return geminiRegionalMaskTarget(mask, width, height, channel).components;
}

/**
 * True when the mask image must accompany a regional edit: every kind outside GEMINI_MASK_FREE_PATCH_KINDS (surgical
 * collars, additions, relighting, outpainting), no counted target, a spatially ambiguous target (two or more regions),
 * or one target that fills less than GEMINI_MASK_FREE_MIN_BOX_FILL of its box (a ring, an L shape, a diagonal cable),
 * whose box would also cover protected content.
 */
export function geminiRegionalMaskImageNeeded(kind: PaidPatchKind | undefined, mask: Uint8Array, width: number, height: number, channel: 0 | 3 = 3): boolean {
  if (kind === undefined || !GEMINI_MASK_FREE_PATCH_KINDS.has(kind)) return true;
  const target = geminiRegionalMaskTarget(mask, width, height, channel);
  return target.components !== 1 || target.fill < GEMINI_MASK_FREE_MIN_BOX_FILL;
}
