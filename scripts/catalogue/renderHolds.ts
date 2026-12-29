import { squaredDistanceTransform } from '@/lib/marketplace/morphology';
import type { Size } from '@/lib/marketplace/types';

/** A detached piece under this share of the main piece's area is a speck, not a second product. */
const SPECK_AREA = 0.02;
/** Shift of the outline's bounds, as a share of the frame, that a speck may cause before the photo is held. */
const SPECK_SHIFT = 0.025;
/** Half-covered pixels this far (output pixels) from any settled pixel are a patch, not an edge. */
const SOFT_DEPTH = 4;
/** Share of the outline that may be such patches. */
const SOFT_SHARE = 0.004;

/**
 * True when a small detached piece of the outline moves its bounds: the product is then framed against a speck
 * (ink left where a corner mark was erased, a stray shadow) and comes out small and off-centre.
 */
export function speckSetsFraming(alpha: Uint8Array, size: Size): boolean {
  const { width, height } = size, n = width * height;
  const label = new Uint8Array(n), stack: number[] = [];
  const pieces: { area: number; x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let seed = 0; seed < n; seed += 1) {
    if (label[seed] || alpha[seed]! < 31) continue;
    const piece = { area: 0, x0: width, y0: height, x1: -1, y1: -1 };
    pieces.push(piece);
    const id = 1;
    label[seed] = id;
    stack.push(seed);
    while (stack.length) {
      const i = stack.pop()!, x = i % width, y = (i - x) / width;
      piece.area += 1;
      if (x < piece.x0) piece.x0 = x;
      if (x > piece.x1) piece.x1 = x;
      if (y < piece.y0) piece.y0 = y;
      if (y > piece.y1) piece.y1 = y;
      // Unrolled: this runs once per outline pixel of a source that can be tens of megapixels.
      if (x > 0 && !label[i - 1] && alpha[i - 1]! >= 31) { label[i - 1] = id; stack.push(i - 1); }
      if (x < width - 1 && !label[i + 1] && alpha[i + 1]! >= 31) { label[i + 1] = id; stack.push(i + 1); }
      if (i >= width && !label[i - width] && alpha[i - width]! >= 31) { label[i - width] = id; stack.push(i - width); }
      if (i + width < n && !label[i + width] && alpha[i + width]! >= 31) { label[i + width] = id; stack.push(i + width); }
    }
  }
  if (pieces.length < 2) return false;
  const main = pieces.reduce((a, b) => (b.area > a.area ? b : a));
  let rest = 0, x0 = main.x0, y0 = main.y0, x1 = main.x1, y1 = main.y1;
  for (const piece of pieces) {
    if (piece === main) continue;
    rest += piece.area;
    x0 = Math.min(x0, piece.x0); y0 = Math.min(y0, piece.y0); x1 = Math.max(x1, piece.x1); y1 = Math.max(y1, piece.y1);
  }
  if (rest >= main.area * SPECK_AREA) return false;
  return Math.max((main.x0 - x0) / width, (x1 - main.x1) / width, (main.y0 - y0) / height, (y1 - main.y1) / height) > SPECK_SHIFT;
}

/**
 * Share of the rendered outline that is a half-covered patch rather than an edge: a strap or handle the outline
 * only half believed in, which the render then fades into the new background.
 */
export function softPatchShare(alpha: Float32Array, size: Size): number {
  const { width, height } = size, n = width * height;
  const settled = new Uint8Array(n);
  let outline = 0;
  for (let i = 0; i < n; i += 1) {
    const a = alpha[i]!;
    if (a >= 0.15) outline += 1;
    if (a < 0.15 || a > 0.85) settled[i] = 1;
  }
  if (!outline) return 0;
  const depth = squaredDistanceTransform(settled, width, height);
  let soft = 0;
  for (let i = 0; i < n; i += 1) if (depth[i]! > SOFT_DEPTH * SOFT_DEPTH) soft += 1;
  return soft / outline;
}

/**
 * Reasons a Prepare render must be held whatever caused them; empty when the outline and its render agree, and
 * when there is no outline of ours to doubt (no cutout, or the source's own alpha). `speck` is asked for at most
 * once per size and never for a frame placed by a linked crop, whose framing the source bounds do not set; the
 * caller memoises it, since it depends on the source alone.
 */
export function outlineRenderHolds(input: {
  readonly cutoutMethod: string; readonly framedBySourceBounds: boolean; readonly speck: () => boolean;
  readonly output: Size; readonly outputAlpha: Float32Array;
  /** The outline before it was drawn at full size, at the output's scale: a line drawn over a doubtful patch does not settle the doubt. */
  readonly undrawn?: { readonly alpha: Float32Array; readonly size: Size } | null;
}): string[] {
  const holds: string[] = [];
  if (input.cutoutMethod === 'none' || input.cutoutMethod === 'alpha-input') return holds;
  if (input.framedBySourceBounds && input.speck()) holds.push('outline-speck-sets-framing');
  const soft = Math.max(softPatchShare(input.outputAlpha, input.output), input.undrawn ? softPatchShare(input.undrawn.alpha, input.undrawn.size) : 0);
  if (soft > SOFT_SHARE) holds.push(`outline-soft-patch(share=${soft.toFixed(4)},limit=${SOFT_SHARE})`);
  return holds;
}
