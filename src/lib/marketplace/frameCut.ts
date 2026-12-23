/**
 * Did the photo itself cut its product off? Read from the photo's outermost pixels and not from the outline: the
 * studio-sweep cutout never reaches the frame. Its closing clears a band of half a percent there, so for a product that
 * runs out of the photo `measureSourceEdgeContacts` counts 0.
 */
import { sampleStudioSweepAt, sweepShadowWeight, type StudioSweepField } from './plainBackgroundCutout';
import { productBackground } from './productSeparation';

export type FrameSide = 'top' | 'right' | 'bottom' | 'left';
/** `share` is the part of that side of the photo the product covers. */
export interface FrameCut { readonly side: FrameSide; readonly share: number }

/** Largest share of one side a whole product may cover: the same limit an outline's own contact has. */
export const FRAME_CUT_LIMIT = 0.025;
/** How far in from the frame, as a share of the shorter side, the outline may start: twice the band the cutout clears. */
const REACH = 0.01;
/** The weakest difference from the backdrop, in sRGB steps, that JPEG noise on an even backdrop does not reach. */
const STANDS_OFF = 8;
/**
 * A neutral stretch along the frame is a shadow, not a grey product, when its darkness changes by more than `inward` of
 * itself within `REACH` toward the product, or when one end of it is under `along` as dark as the other: a shadow fades out.
 */
const SHADE = { inward: 0.08, along: 0.5 };

/**
 * The sides of the photo its product runs out of. A pixel of the outermost row or column counts when the photo has no
 * backdrop between it and the outline, and it looks more like what the outline holds there than like the backdrop: so a
 * product that only comes near the frame, a border line or a caption at the frame does not count. Neither does a soft
 * shadow, which the outline may hold: it darkens toward the product, where a cut product goes on as it is.
 * `sweep` is the backdrop's field on any grid of this photo, or null for one even colour. Null when there is no plain
 * backdrop to tell a product from. Do not ask about a ready-made cutout: it is trimmed to its product on purpose.
 */
export function findFrameCuts(source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array },
  outline: ArrayLike<number>, sweep: StudioSweepField | null): FrameCut[] | null {
  const { width, height, rgba } = source, reach = Math.max(4, Math.ceil(Math.min(width, height) * REACH));
  if (width < 4 * reach || height < 4 * reach || rgba.length !== width * height * 4 || outline.length !== width * height) return null;
  const even = sweep ? null : productBackground(source);
  if (even && !even.plain) return null;
  const backdrop = Float64Array.from(even?.rgb ?? [0, 0, 0]);
  const apart = (i: number, from: ArrayLike<number>, k: number) =>
    Math.max(Math.abs(rgba[i * 4]! - from[k]!), Math.abs(rgba[i * 4 + 1]! - from[k + 1]!), Math.abs(rgba[i * 4 + 2]! - from[k + 2]!));

  /** Sets `backdrop` to what lies behind `edge`, the outermost pixel of a line. */
  const lookAt = (edge: number): void => {
    if (!sweep) return;
    const x = edge % width, y = (edge - x) / width;
    sampleStudioSweepAt(sweep, Math.floor((x + 0.5) * sweep.width / width), Math.floor((y + 0.5) * sweep.height / height), backdrop);
  };
  const runsOut = (edge: number, inward: number): boolean => {
    const off = apart(edge, backdrop, 0);
    if (off < STANDS_OFF) return false;
    let start = 0;
    while (start <= reach && outline[edge + start * inward]! < 128) {
      if (apart(edge + start * inward, backdrop, 0) < STANDS_OFF) return false;
      start += 1;
    }
    if (start > reach) return false;
    for (let k = start; k <= start + reach; k += 1) if (apart(edge, rgba, (edge + k * inward) * 4) < off) return true;
    return false;
  };
  const share = (first: number, along: number, inward: number, length: number): number => {
    const darkness = (from: number, to: number, depth: number): number => {
      let sum = 0;
      for (let k = from; k < to; k += 1) { lookAt(first + k * along); sum += apart(first + k * along + depth * inward, backdrop, 0); }
      return sum / (to - from);
    };
    const isShadow = (from: number, to: number): boolean => {
      const third = Math.ceil((to - from) / 3), whole = darkness(from, to, 0);
      const ends = [darkness(from, from + third, 0), darkness(to - third, to, 0)];
      return Math.abs(darkness(from, to, reach) - whole) > whole * SHADE.inward || Math.min(...ends) < Math.max(...ends) * SHADE.along;
    };
    let count = 0, neutralFrom = -1;
    for (let k = 0; k <= length; k += 1) {
      const edge = first + k * along, p = edge * 4;
      if (k < length) lookAt(edge);
      const out = k < length && runsOut(edge, inward);
      const neutral = out && sweepShadowWeight(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!, backdrop) >= 0.5;
      if (neutral) { if (neutralFrom < 0) neutralFrom = k; continue; }
      if (neutralFrom >= 0 && !isShadow(neutralFrom, k)) count += k - neutralFrom;
      neutralFrom = -1;
      if (out) count += 1;
    }
    return count / length;
  };
  const sides: FrameCut[] = [
    { side: 'top', share: share(0, 1, width, width) },
    { side: 'right', share: share(width - 1, width, -1, height) },
    { side: 'bottom', share: share((height - 1) * width, 1, -width, width) },
    { side: 'left', share: share(0, width, 1, height) },
  ];
  return sides.filter(cut => cut.share > FRAME_CUT_LIMIT);
}
