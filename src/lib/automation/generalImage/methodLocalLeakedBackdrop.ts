import { sampleStudioSweepAt, sweepShadowWeight, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { labelComponents, squaredDistanceTransform } from '@/lib/marketplace/morphology';

/** Largest colour step, in levels, across an outline that runs over the backdrop and not along a product's edge. */
const OPEN_STEP = 10;
/** Pixels on each side of the outline whose means are compared: past the feather, within one strip of the edge. */
const BAND_NEAR = 2, BAND_FAR = 5, WINDOW = 4;
/** Share of the outline one open run must cover. A shadow's tail or a post that fades out opens 1-4%; a leak 14%. */
const MIN_OPEN_RUN = 0.05;
/** Largest level step between neighbours that still reads as one smooth surface. */
const SMOOTH_STEP = 5;
/** The smooth patch as a share of the matte: less is a sliver, more is a product the colour of its own backdrop. */
const MIN_PATCH = 0.02, MAX_PATCH = 0.4;

/**
 * Whether an outline took in a piece of the backdrop: a long run of it lies on one even surface, with no step in the
 * photo between its two sides, and that surface goes on inside the matte up to the product. Coloured light on a wall or
 * a table does this: it is too far from the measured backdrop for the flood and too coloured to be peeled as shade. No
 * later check can find it, because they all read the matte as the product. Neutral shade in the matte is left alone (it
 * still looks like a shadow), and so is a product as pale as its backdrop, whose whole body is the even surface.
 */
export function outlineHoldsBackdrop(alpha: Uint8Array, raster: { width: number; height: number; data: Uint8Array | Uint8ClampedArray },
  sweep: StudioSweepField | null): boolean {
  const { width, height, data } = raster, n = width * height;
  if (!sweep) return false;
  const inside = new Uint8Array(n), outside = new Uint8Array(n);
  let area = 0;
  for (let i = 0; i < n; i++) if (alpha[i]! >= 128) { inside[i] = 1; area++; } else outside[i] = 1;
  if (!area || area === n) return false;
  const depth = squaredDistanceTransform(outside, width, height), reach = squaredDistanceTransform(inside, width, height);
  const open = new Uint8Array(n);
  let outline = 0, opened = 0;
  for (let i = 0; i < n; i++) {
    if (depth[i] !== 1) continue;
    outline++;
    if (openAt(i)) { open[i] = 1; opened++; }
  }
  if (opened < outline * MIN_OPEN_RUN) return false;
  const runs = labelComponents(joinNear(open, width, height), width, height, 8);
  const lengths = new Uint32Array(runs.components.length + 1);
  for (let i = 0; i < n; i++) if (open[i]) lengths[runs.labels[i]!]!++;
  // Walk in from the long runs only, over the even surface they lie on.
  const patch = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  for (let i = 0; i < n; i++) if (open[i] && lengths[runs.labels[i]!]! >= outline * MIN_OPEN_RUN) { patch[i] = 1; queue[tail++] = i; }
  const visit = (from: number, to: number) => {
    if (!inside[to] || patch[to]) return;
    for (let c = 0; c < 3; c++) if (Math.abs(data[from * 4 + c]! - data[to * 4 + c]!) > SMOOTH_STEP) return;
    patch[to] = 1;
    queue[tail++] = to;
  };
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    if (x > 0) visit(i, i - 1);
    if (x < width - 1) visit(i, i + 1);
    if (i >= width) visit(i, i - width);
    if (i < n - width) visit(i, i + width);
  }
  if (tail < area * MIN_PATCH || tail > area * MAX_PATCH) return false;
  let coloured = 0;
  const backdrop = new Float64Array(3);
  for (let q = 0; q < tail; q++) {
    const i = queue[q]!, x = i % width, p = i * 4;
    sampleStudioSweepAt(sweep, x, (i - x) / width, backdrop);
    if (sweepShadowWeight(data[p]!, data[p + 1]!, data[p + 2]!, backdrop) < 0.5) coloured++;
  }
  return coloured * 2 >= tail;

  function openAt(i: number): boolean {
    const x = i % width, y = (i - x) / width, sums = [0, 0, 0, 0, 0, 0];
    let within = 0, beyond = 0;
    for (let ny = Math.max(0, y - WINDOW); ny <= Math.min(height - 1, y + WINDOW); ny++) {
      for (let nx = Math.max(0, x - WINDOW); nx <= Math.min(width - 1, x + WINDOW); nx++) {
        const j = ny * width + nx, side = inside[j] ? 0 : 3, d = side ? reach[j]! : depth[j]!;
        if (d < BAND_NEAR ** 2 || d > BAND_FAR ** 2) continue;
        if (side) beyond++; else within++;
        for (let c = 0; c < 3; c++) sums[side + c]! += data[j * 4 + c]!;
      }
    }
    if (!within || !beyond) return false;
    for (let c = 0; c < 3; c++) if (Math.abs(sums[c]! / within - sums[3 + c]! / beyond) > OPEN_STEP) return false;
    return true;
  }
}

/** Grows each pixel by two, so an outline that steps diagonally or misses a pixel stays one run. */
function joinNear(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % width, y = (i - x) / width;
    for (let ny = Math.max(0, y - 2); ny <= Math.min(height - 1, y + 2); ny++) {
      out.fill(1, ny * width + Math.max(0, x - 2), ny * width + Math.min(width - 1, x + 2) + 1);
    }
  }
  return out;
}
