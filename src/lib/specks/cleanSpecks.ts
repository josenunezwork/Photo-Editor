/**
 * What cleaning puts in place of each speck: Content-Aware Fill's own fill, run once per speck on the little of the
 * photo round it. Only pixels inside a find's mask ever change.
 */
import { fillSmooth } from '@/lib/fill/smoothFill';
import { FILL_HOLE, FILL_IGNORED, fillTexture } from '@/lib/fill/textureFill';
import type { TextureFillNative } from '@/lib/fill/textureFillWasm';

import { bottomOf, rightOf, type SpeckMask, type SpeckPatchPlan } from './speckPatches';

/** The new bytes of `plan.rect`, or null when nothing opaque surrounds the mark. `others` are never copied from. */
export function cleanSpeckPatch(plan: SpeckPatchPlan, surround: Uint8Array | Uint8ClampedArray, others: readonly SpeckMask[], native: TextureFillNative | null = null, seed = 1): Uint8Array | null {
  const { x, y, w, h } = plan.surround;
  const state = new Uint8Array(w * h);
  for (let p = 0; p < state.length; p += 1) if (surround[p * 4 + 3]! < 255) state[p] = FILL_IGNORED;
  const lay = (part: SpeckMask, role: number) => {
    for (let v = Math.max(y, part.top); v < Math.min(y + h, bottomOf(part)); v += 1) for (let u = Math.max(x, part.left); u < Math.min(x + w, rightOf(part)); u += 1) {
      const p = (v - y) * w + u - x;
      if (part.mask[(v - part.top) * part.width + u - part.left] && state[p] !== FILL_IGNORED) state[p] = role;
    }
  };
  const own = { left: plan.rect.x, top: plan.rect.y, width: plan.rect.w, height: plan.rect.h, mask: plan.mask };
  for (const other of others) if (other.left < x + w && x < rightOf(other) && other.top < y + h && y < bottomOf(other)) lay(other, FILL_IGNORED);
  // Its own marks are among `others`; they come last, so they are holes again.
  for (let p = 0, v = 0; v < own.height; v += 1) for (let u = 0; u < own.width; u += 1, p += 1) {
    const at = (own.top - y + v) * w + own.left - x + u;
    if (own.mask[p] && surround[at * 4 + 3] === 255) state[at] = FILL_HOLE;
  }
  const image = { width: w, height: h, data: new Uint8ClampedArray(surround) };
  const filled = fillTexture(image, state, { seed, native }) ?? fillSmooth(image, state, { seed, native });
  if (!filled) return null;
  const out = new Uint8Array(own.width * own.height * 4);
  for (let v = 0; v < own.height; v += 1) for (let u = 0; u < own.width; u += 1) {
    const at = ((own.top - y + v) * w + own.left - x + u) * 4, to = (v * own.width + u) * 4;
    const from = own.mask[v * own.width + u] ? filled : surround;
    out[to] = from[at]!; out[to + 1] = from[at + 1]!; out[to + 2] = from[at + 2]!; out[to + 3] = surround[at + 3]!;
  }
  return out;
}
