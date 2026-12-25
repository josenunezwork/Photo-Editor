/** Which little pieces of the photo cleaning reads and writes. The page plans them; the fill itself is `cleanSpecks.ts`, in a worker. */
import type { SpeckFind } from './findSpecks';

export interface SpeckRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export interface SpeckPatchPlan {
  /** What to read round the marks. */
  readonly surround: SpeckRect;
  /** The part of it that is written back. */
  readonly rect: SpeckRect;
  /** Per pixel of `rect`: 1 where the photo changes. */
  readonly mask: Uint8Array;
}

export type SpeckMask = Pick<SpeckFind, 'left' | 'top' | 'width' | 'height' | 'mask'>;

export const rightOf = (find: SpeckMask) => find.left + find.width;
export const bottomOf = (find: SpeckMask) => find.top + find.height;
const touching = (a: SpeckMask, b: SpeckMask) => a.left < rightOf(b) && b.left < rightOf(a) && a.top < bottomOf(b) && b.top < bottomOf(a);

function joinMasks(a: SpeckMask, b: SpeckMask): SpeckMask {
  const left = Math.min(a.left, b.left), top = Math.min(a.top, b.top);
  const width = Math.max(rightOf(a), rightOf(b)) - left, height = Math.max(bottomOf(a), bottomOf(b)) - top;
  const mask = new Uint8Array(width * height);
  for (const part of [a, b]) for (let y = 0; y < part.height; y += 1) for (let x = 0; x < part.width; x += 1) {
    if (part.mask[y * part.width + x]) mask[(part.top - top + y) * width + part.left - left + x] = 1;
  }
  return { left, top, width, height, mask };
}

/** One patch per speck, or per group of specks whose boxes meet, so no pixel is written twice. */
export function planSpeckPatches(finds: readonly SpeckMask[], width: number, height: number): SpeckPatchPlan[] {
  const groups: SpeckMask[] = [];
  for (const find of finds) {
    let joined = find;
    for (let i = 0; i < groups.length;) {
      if (!touching(joined, groups[i]!)) { i += 1; continue; }
      joined = joinMasks(joined, groups[i]!);
      groups.splice(i, 1);
      // The wider box may now meet one that was passed over.
      i = 0;
    }
    groups.push(joined);
  }
  return groups.map((group) => {
    const margin = Math.min(64, Math.max(28, Math.round(1.2 * Math.min(group.width, group.height))));
    const x = Math.max(0, group.left - margin), y = Math.max(0, group.top - margin);
    return {
      surround: { x, y, w: Math.min(width, rightOf(group) + margin) - x, h: Math.min(height, bottomOf(group) + margin) - y },
      rect: { x: group.left, y: group.top, w: group.width, h: group.height },
      mask: group.mask,
    };
  });
}
