import { dilate, erode } from './morphology';

/**
 * Joins the other parts of a clicked object to the part the point-prompted segmenter found.
 *
 * Why: the point segmenter grows outward from a small patch of the clicked colour, so it outlines one part: the white
 * shade of a desk lamp without its lit rim and brass arm, the white upper of a sneaker without its grey-blue sole. A
 * part in another colour is further from the seed colour than the background is, so no threshold or choice among the
 * segmenter's candidates reaches it. Colour cannot tell "another part of this object" from "the background"; how the
 * neighbouring region sits against the clicked part can.
 *
 * Design (one pass on the segmenter's working grid, about 320 px on the long edge, about 10–40 ms):
 *
 * 1. Candidate parts. Each pixel two grid pixels outside the outline seeds a colour region: a 4-connected flood
 *    through pixels whose smoothed Lab colour changes by at most {@link STEP_DE} per pixel and stays within
 *    {@link REGION_DE} of the seed, so shading on one surface stays one region and an outline stops it. A flood larger
 *    than {@link MAX_PART_SHARE} of the photo is background (wall, floor, table) and is dropped as soon as it gets there.
 * 2. Every candidate must touch at most two sides of the photo with at most {@link MAX_FRAME_SHARE} of its outline on
 *    the frame (a desk or a wall runs off the photo; a cable or a toe may graze it), meet the outline along at least
 *    {@link MIN_SEAM_PX} grid pixels, be at least {@link MIN_PART_RATIO} of the clicked part (smaller pieces are
 *    pattern, slivers and texture) and at most {@link MAX_PART_RATIO} of it (a product touching the clicked one is
 *    about its size; another part of the same object is clearly smaller). Every share below counts one-pixel
 *    outlines on both sides.
 * 3. A candidate joins in one of two ways:
 *    - wrapped: at least {@link MIN_WRAPPED_SEAM_SHARE} of its outline runs along the clicked part. A sole under an
 *      upper or the lit rim under a shade is bordered by the object on most sides. Something merely behind the object
 *      (the shoe box behind a sneaker, a towel behind a mug) shares only the object's silhouette with it, well under
 *      half of its own outline.
 *    - narrow joint: it meets the part along at most {@link MAX_NARROW_SEAM_SHARE} of its outline (an arm meeting a
 *      shade at its cap), and the rest of its outline is crisp: on average at least {@link MIN_OUTLINE_RATIO} of the
 *      clicked part's own outline strength, with at most {@link MAX_WEAK_SHARE} of it weaker than half that. A patch
 *      of out-of-focus background or of wall cut off by the flood limit has a soft outline somewhere and stays out.
 * 4. The joined outline is closed by one grid pixel and its enclosed holes are filled; it must stay object-sized (at
 *    most {@link MAX_OBJECT_SHARE} of the photo, touching at most two sides), otherwise the clicked part is kept.
 *
 * One pass only: a second pass from the grown outline found the brass base of the lamp, but also the desk corner the
 * lamp's cord wraps, so chains of joins are not worth their leaks. A clearly separate neighbour (a spoon beside a
 * mug, glasses beside a lamp) never meets the outline, so it is never a candidate, and a click on it starts from its
 * own outline. When nothing joins, the input array itself is returned, so a photo where the segmenter already found
 * the whole object is untouched byte for byte.
 *
 * Limits: the 2026-12-08 demo-photo shares (a sneaker sole 0.42–0.67 of its outline on the upper, a shoe box behind it
 * 0.33, a plate under a spoon about 0.4) were read with a two-pixel seam band against a one-pixel outline, about twice
 * the true share; since 2026-12-17 the share is true, so a sole at a true 0.21–0.33 no longer counts as wrapped and
 * keeps today's single-part outline. No share alone separates such a sole from a product beside the clicked one (0.33),
 * so the rule prefers refusing. The generated sneaker and lamp fixtures exercise no join at all: the segmenter already
 * outlines the whole sneaker, and the lamp's arm is under {@link MIN_PART_RATIO} of its shade. A lamp's brass arm
 * runs into its cord, whose frame contact (0.08–0.13) straddles {@link MAX_FRAME_SHARE}. So the join is conservative and
 * depends on where the click lands; a region model, not more thresholds, is the next step.
 *
 * Considered and not used: the in-browser subject model (a person segmenter) returns nothing on these busy scenes,
 * which is why this segmenter runs; the SAM service is not part of the browser app; re-running the point segmenter
 * from a neighbouring part's seed costs about 300 ms each and, tried, does not see the clicked part reliably (from
 * one seed on a sneaker sole it outlines the whole shoe, from another only the sole).
 */

/** Largest pixel-to-pixel smoothed Lab step inside one region: shading continues, an outline stops the flood. */
const STEP_DE = 4.5;
/** Largest smoothed Lab distance from the region's seed. */
const REGION_DE = 20;
/** A flood larger than this share of the photo is background. */
const MAX_PART_SHARE = 0.3;
/** At most this share of a part's outline may lie on the photo frame. */
const MAX_FRAME_SHARE = 0.12;
/** A part must meet the object along at least this many grid pixels. */
const MIN_SEAM_PX = 2;
/** A part is at least this share of the clicked part. */
const MIN_PART_RATIO = 0.15;
/**
 * A part is at most this share of the clicked part: another part of the clicked object is clearly smaller than the part
 * the click landed on, while a product touching the clicked one is about its size. Measured on the working grid
 * (2026-12-17): joined parts 0.29 (arm on a shade) and 0.31 (insert in a body), a sneaker sole about 0.5 (lane notes on
 * the demo photos); refused neighbours 0.87 (a box behind a shoe) and 0.94 (a touching product on a shelf). 0.7 keeps
 * 1.4x headroom above the sole and refuses both neighbours by size alone.
 */
const MAX_PART_RATIO = 0.7;
/**
 * A part whose outline runs along the clicked part for at least this share is wrapped by it. True one-pixel shares,
 * measured 2026-12-17 on the working grid: an insert in a body 0.75 (joins); a touching product 0.33 and a box behind a
 * shoe 0.16 (refused).
 */
const MIN_WRAPPED_SEAM_SHARE = 0.5;
/** A narrow joint is at most this share of the part's outline (an arm meeting a shade measured 0.026). */
const MAX_NARROW_SEAM_SHARE = 0.06;
/** A part at a narrow joint has a mean outline gradient of at least this share of the clicked part's. */
const MIN_OUTLINE_RATIO = 0.6;
/** And at least this gradient (smoothed Lab units across two grid pixels). */
const MIN_OUTLINE_GRAD = 9;
/** Outline pixels weaker than this share of the clicked part's outline strength are weak. */
const WEAK_EDGE_RATIO = 0.5;
/** A part at a narrow joint may have at most this share of weak outline. */
const MAX_WEAK_SHARE = 0.15;
/** Floods smaller than this many grid pixels are texture and are not measured. */
const MIN_FLOOD_PX = 12;
const MAX_OBJECT_SHARE = 0.6;

export interface ObjectPartsGrid {
  readonly w: number;
  readonly h: number;
  readonly sL: Float32Array;
  readonly sA: Float32Array;
  readonly sB: Float32Array;
  readonly grad: Float32Array;
}

/** Why one candidate region joined or not; for tests and diagnostics. */
export interface PartDecision {
  readonly pixels: number;
  readonly seam: number;
  readonly outlinePx: number;
  readonly outline: number;
  readonly weakShare: number;
  readonly frameShare: number;
  readonly sides: number;
  readonly reason: 'wrapped' | 'narrow-joint' | 'frame' | 'seam' | 'too-small' | 'too-large' | 'soft-outline' | 'long-seam';
}

interface Region extends Omit<PartDecision, 'reason'> {
  readonly members: number[];
}

/** Mean gradient over `mask`'s outline pixels. */
function outlineStrength(mask: Uint8Array, grid: ObjectPartsGrid): number {
  const { w, h, grad } = grid;
  let sum = 0;
  let count = 0;
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      if (mask[i] && (!mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w])) {
        sum += grad[i]!;
        count += 1;
      }
    }
  }
  return count > 0 ? sum / count : 0;
}

/** Floods one colour region from `seed` outside `part`, marking `judged`. Null when it grows to background size or stays texture-sized. */
function floodRegion(
  seed: number, part: Uint8Array, near: Uint8Array, judged: Uint8Array, grid: ObjectPartsGrid, weakBelow: number,
): Region | null {
  const { w, h, sL, sA, sB, grad } = grid;
  const n = w * h;
  const maxFlood = Math.round(n * MAX_PART_SHARE);
  const seedL = sL[seed]!, seedA = sA[seed]!, seedB = sB[seed]!;
  const members: number[] = [seed];
  judged[seed] = 1;
  for (let k = 0; k < members.length; k += 1) {
    const i = members[k]!;
    const x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x + 1 < w ? i + 1 : -1, i - w, i + w]) {
      if (j < 0 || j >= n || judged[j] || part[j]) continue;
      if (Math.hypot(sL[j]! - sL[i]!, sA[j]! - sA[i]!, sB[j]! - sB[i]!) > STEP_DE) continue;
      if (Math.hypot(sL[j]! - seedL, sA[j]! - seedA, sB[j]! - seedB) > REGION_DE) continue;
      judged[j] = 1;
      members.push(j);
      if (members.length > maxFlood) return null;
    }
  }
  // Texture-sized floods are never measured; skip the full-grid mask for them (busy scenes have hundreds).
  if (members.length < MIN_FLOOD_PX) return null;
  const mask = new Uint8Array(n);
  for (const i of members) mask[i] = 1;
  let seam = 0, outlinePx = 0, frame = 0, outerPx = 0, outerSum = 0, weak = 0;
  let top = false, bottom = false, left = false, right = false;
  for (const i of members) {
    const x = i % w;
    const y = (i - x) / w;
    if (y === 0) top = true;
    if (y === h - 1) bottom = true;
    if (x === 0) left = true;
    if (x === w - 1) right = true;
    const onFrame = x === 0 || y === 0 || x === w - 1 || y === h - 1;
    let edge = onFrame, touchesPart = false, outer = false;
    for (const j of [x > 0 ? i - 1 : -1, x + 1 < w ? i + 1 : -1, y > 0 ? i - w : -1, y + 1 < h ? i + w : -1]) {
      if (j < 0 || mask[j]) continue;
      edge = true;
      if (near[j]) touchesPart = true;
      else outer = true;
    }
    if (edge) outlinePx += 1;
    if (onFrame) frame += 1;
    // The seam is the part of this outline that meets the clicked part: the same one-pixel outline as `outlinePx`, so
    // the share is true (counting the two-pixel seed band instead read about twice the real share and joined a touching
    // product as 'wrapped').
    if (edge && touchesPart) seam += 1;
    if (!touchesPart && outer && !onFrame) {
      outerPx += 1;
      outerSum += grad[i]!;
      if (grad[i]! < weakBelow) weak += 1;
    }
  }
  return {
    members, seam, outlinePx,
    pixels: members.length,
    outline: outerPx > 0 ? outerSum / outerPx : 0,
    weakShare: outerPx > 0 ? weak / outerPx : 1,
    frameShare: outlinePx > 0 ? frame / outlinePx : 1,
    sides: Number(top) + Number(bottom) + Number(left) + Number(right),
  };
}

function judge(region: Region, partPixels: number, minOutline: number): PartDecision['reason'] {
  if (region.sides > 2 || region.frameShare > MAX_FRAME_SHARE) return 'frame';
  if (region.seam < MIN_SEAM_PX) return 'seam';
  if (region.pixels < partPixels * MIN_PART_RATIO) return 'too-small';
  if (region.pixels > partPixels * MAX_PART_RATIO) return 'too-large';
  if (region.seam >= region.outlinePx * MIN_WRAPPED_SEAM_SHARE) return 'wrapped';
  if (region.seam > region.outlinePx * MAX_NARROW_SEAM_SHARE) return 'long-seam';
  return region.outline >= minOutline && region.weakShare <= MAX_WEAK_SHARE ? 'narrow-joint' : 'soft-outline';
}

function frameSides(mask: Uint8Array, w: number, h: number): number {
  let top = false, bottom = false, left = false, right = false;
  for (let x = 0; x < w; x += 1) {
    if (mask[x]) top = true;
    if (mask[(h - 1) * w + x]) bottom = true;
  }
  for (let y = 0; y < h; y += 1) {
    if (mask[y * w]) left = true;
    if (mask[y * w + w - 1]) right = true;
  }
  return Number(top) + Number(bottom) + Number(left) + Number(right);
}

/** Fills holes not connected to the frame. */
function fillHoles(mask: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h;
  const outside = new Uint8Array(n);
  const stack: number[] = [];
  const push = (i: number) => {
    if (!mask[i] && !outside[i]) {
      outside[i] = 1;
      stack.push(i);
    }
  };
  for (let x = 0; x < w; x += 1) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y += 1) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x + 1 < w) push(i + 1);
    if (i >= w) push(i - w);
    if (i + w < n) push(i + w);
  }
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) out[i] = outside[i] ? 0 : 1;
  return out;
}

/**
 * The clicked part `part` (non-zero = in, on the grid) joined with the neighbouring parts of the same object, or
 * `part` itself (the same array) when none joins. See the module comment for the rule.
 */
export function joinObjectParts(part: Uint8Array, grid: ObjectPartsGrid, onDecision?: (decision: PartDecision) => void): Uint8Array {
  const { w, h } = grid;
  const n = w * h;
  if (part.length !== n) return part;
  let partPixels = 0;
  for (let i = 0; i < n; i += 1) partPixels += part[i] ? 1 : 0;
  if (partPixels === 0) return part;
  const reference = outlineStrength(part, grid);
  const minOutline = Math.max(MIN_OUTLINE_GRAD, reference * MIN_OUTLINE_RATIO);

  const seeds = dilate(part, w, h, 2);
  const near = dilate(part, w, h, 1);
  const judged = new Uint8Array(n);
  const joined: Region[] = [];
  for (let s = 0; s < n; s += 1) {
    if (!seeds[s] || near[s] || judged[s]) continue;
    const region = floodRegion(s, part, near, judged, grid, reference * WEAK_EDGE_RATIO);
    if (!region) continue;
    const reason = judge(region, partPixels, minOutline);
    const { members: _members, ...measures } = region;
    onDecision?.({ ...measures, reason });
    if (reason === 'wrapped' || reason === 'narrow-joint') joined.push(region);
  }
  if (joined.length === 0) return part;

  const next = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) next[i] = part[i] ? 1 : 0;
  for (const region of joined) for (const i of region.members) next[i] = 1;
  // Bridge the one-pixel outline gap between parts, then fill what the parts enclose.
  const object = fillHoles(erode(dilate(next, w, h, 1), w, h, 1), w, h);
  let objectPixels = 0;
  for (let i = 0; i < n; i += 1) {
    if (next[i]) object[i] = 1;
    objectPixels += object[i]!;
  }
  if (objectPixels > n * MAX_OBJECT_SHARE || frameSides(object, w, h) > 2) return part;
  return object;
}
