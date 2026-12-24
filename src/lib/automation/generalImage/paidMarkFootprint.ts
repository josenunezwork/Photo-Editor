import type { PixelRect, Source } from './layerProgramTypes';
import { dilateSquare } from './criticCoverageKernel';
import { computeHolesOf } from './matteExpr';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

export const PAID_MARK_MAX_PROTECTED_CLIP_RATIO = 0.15;

const ANTIALIAS_COLLAR_PX = 4;
const MAX_PINHOLE_EDGE_PX = 3;
const CARDINAL = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

interface PaidMarkFootprintInput {
  readonly width: number;
  readonly height: number;
  /** A grounded stroke or sticker footprint, including any locally fitted shadow or bevel. */
  readonly fittedMark: Uint8Array;
  readonly source: Uint8Array;
  readonly permission: Uint8Array;
  readonly protectedPixels?: Uint8Array;
  readonly protectedClipAllowed?: Uint8Array;
}

export interface PaidMarkFootprint {
  readonly alpha: Uint8Array;
  readonly filledHolePixels: number;
  readonly collarPixels: number;
  /** A clipped fitted footprint cannot be repaired by sending a wider mask. */
  readonly clippedMarkPixels: number;
  readonly protectedClippedPixels: number;
}

/** Completes small enclosed segmentation gaps and an antialias collar within host-owned permission. */
export function completePaidMarkFootprint(input: PaidMarkFootprintInput): PaidMarkFootprint {
  const { width, height, fittedMark, source, permission, protectedPixels, protectedClipAllowed } = input;
  const count = width * height;
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1
    || source.length !== count * 4 || fittedMark.length !== count || permission.length !== count || (protectedPixels && protectedPixels.length !== count)
    || (protectedClipAllowed && protectedClipAllowed.length !== count)) {
    throw new RangeError('Paid mark masks must share the same source grid.');
  }

  const closed = Uint8Array.from(fittedMark, alpha => alpha > 0 ? 255 : 0);
  const holes = computeHolesOf(closed, width, height);
  const component: number[] = [];
  const enclosed = holes.slice();
  const index = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height ? y * width + x : -1;
  const sameColor = (a: number, b: number) => source[a * 4 + 3] === 255 && source[b * 4 + 3] === 255
    && [0, 1, 2].every(c => Math.abs(source[a * 4 + c]! - source[b * 4 + c]!) <= 6);
  const supportsHole = (at: number) => {
    const x = at % width, y = Math.floor(at / width);
    return CARDINAL.filter(([dx, dy]) => {
      for (let step = 1; step <= MAX_PINHOLE_EDGE_PX; step++) {
        const near = index(x + dx * step, y + dy * step);
        if (near < 0) return false;
        if (fittedMark[near]) return sameColor(at, near);
      }
      return false;
    }).length >= 3;
  };
  for (let i = 0; i < count; i++) {
    if (!holes[i]) continue;
    component.length = 0;
    holes[i] = 0;
    component.push(i);
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    for (let head = 0; head < component.length; head++) {
      const at = component[head]!;
      const x = at % width;
      const y = Math.floor(at / width);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      const add = (other: number) => {
        if (holes[other]) {
          holes[other] = 0;
          component.push(other);
        }
      };
      if (x > 0) add(at - 1);
      if (x + 1 < width) add(at + 1);
      if (y > 0) add(at - width);
      if (y + 1 < height) add(at + width);
    }
    if (maxX - minX + 1 <= MAX_PINHOLE_EDGE_PX && maxY - minY + 1 <= MAX_PINHOLE_EDGE_PX
      && component.every(supportsHole)) {
      for (const at of component) closed[at] = 255;
    }
  }

  // A fringe is a fading mixture of the grounded pigment and its surround along an inward ray.
  // Solid pigment outside the detector and clean enclosed counters cannot expand the paid write area.
  const fitsFringe = (at: number) => {
    if (enclosed[at] || source[at * 4 + 3] !== 255) return false;
    const x = at % width, y = Math.floor(at / width);
    for (const [dx, dy] of CARDINAL) {
      for (let distance = 1; distance <= ANTIALIAS_COLLAR_PX; distance++) {
        const anchor = index(x - dx * distance, y - dy * distance);
        if (anchor < 0) break;
        if (!fittedMark[anchor]) continue;
        const background = index(x + dx * (ANTIALIAS_COLLAR_PX + 1 - distance), y + dy * (ANTIALIAS_COLLAR_PX + 1 - distance));
        if (background < 0 || fittedMark[background] || source[background * 4 + 3] !== 255) break;
        const bg = background * 4, ink = anchor * 4;
        const dr = source[ink]! - source[bg]!, dg = source[ink + 1]! - source[bg + 1]!, db = source[ink + 2]! - source[bg + 2]!;
        const contrast = dr * dr + dg * dg + db * db;
        if (contrast < 28 * 28) break;
        let prior = 1;
        let tapers = true;
        for (let step = distance - 1; step >= 0; step--) {
          const pixel = index(x - dx * step, y - dy * step) * 4;
          const r = source[pixel]! - source[bg]!, g = source[pixel + 1]! - source[bg + 1]!, b = source[pixel + 2]! - source[bg + 2]!;
          const mix = (r * dr + g * dg + b * db) / contrast;
          if (source[pixel + 3] !== 255 || mix < 0.08 || mix > 0.92 || mix > prior
            || Math.max(Math.abs(r - mix * dr), Math.abs(g - mix * dg), Math.abs(b - mix * db)) > 8) {
            tapers = false;
            break;
          }
          prior = mix;
        }
        if (tapers) return true;
        break;
      }
    }
    return false;
  };
  const nearby = dilateSquare(fittedMark, width, height, ANTIALIAS_COLLAR_PX);
  const alpha = new Uint8Array(count);
  let clippedMarkPixels = 0;
  let protectedClippedPixels = 0;
  let filledHolePixels = 0;
  let collarPixels = 0;
  for (let i = 0; i < count; i++) {
    if (!permission[i] || protectedPixels?.[i]) {
      if (fittedMark[i]) clippedMarkPixels++;
      continue;
    }
    if (protectedClipAllowed?.[i]) {
      if (fittedMark[i]) protectedClippedPixels++;
      continue;
    }
    if (closed[i]) {
      alpha[i] = permission[i]!;
      if (!fittedMark[i]) filledHolePixels++;
    } else if (nearby[i] && fitsFringe(i)) {
      alpha[i] = permission[i]!;
      collarPixels++;
    }
  }
  return { alpha, clippedMarkPixels, protectedClippedPixels, filledHolePixels, collarPixels };
}

interface ScopedPaidMark {
  readonly roi: PixelRect;
  readonly alpha: Uint8Array;
}

const admittedPaidMarks = new WeakMap<Source, ScopedPaidMark>();

/** Binds a host-selected repair footprint to an in-memory Source. The model wire cannot supply it. */
export function registerPaidMarkSource(source: Source, scope: ScopedPaidMark): void {
  admittedPaidMarks.set(source, scope);
}

export function paidMarkSourceScope(source: Source): ScopedPaidMark | undefined {
  return admittedPaidMarks.get(source);
}

export const REMOVAL_ZONE_HALO_PX = 16;
export const REMOVAL_ZONE_PRODUCT_ERODE_NATIVE_PX = 2;
export const REMOVAL_ZONE_MIN_ANCHOR_PX = 24;
export const REMOVAL_ZONE_ANCHOR_FRACTION = 0.22;
/** Below the whole-photo coverage threshold (0.9), so a removal zone never turns a regional call into a whole-photo one. */
export const REMOVAL_ZONE_MAX_FRAME_FRACTION = 0.8;
/**
 * The largest enclosed gap in protection that still belongs to the protected objects, as a share of the frame: about
 * the speck detector's largest crumb (5% of the long edge across). A crumb on a kept plate is a hole in the plate's
 * mask; the table seen through a mug handle is a far larger opening and stays outside protection.
 */
export const PAID_KEEP_HOLE_FRAME_FRACTION = 0.0035;

export interface RemovalZoneInput {
  /** Full working-frame grid that every mask below shares. */
  readonly width: number;
  readonly height: number;
  /** The grounded target (stroke, sticker, object matte). */
  readonly core: Uint8Array;
  /** A locally measured cast shadow of the target, if any. */
  readonly castShadow?: Uint8Array | null;
  /** Halo dilation in working pixels (default 16). */
  readonly haloPx?: number;
  /** The solid product; it is eroded by 2 native pixels so its antialiased rim stays repairable. */
  readonly solidProduct?: Uint8Array | null;
  /** Native pixels per working pixel; converts the product erosion to the working grid (default 1). */
  readonly nativeScale?: number;
  /** On-product plaques, locks and text: never eroded, never written. */
  readonly plaques?: Uint8Array | null;
  /** Person marks: never eroded, never written. */
  readonly people?: Uint8Array | null;
  /** Textured anchor margin around the zone in the provider crop (default max(24 px, 22% of the zone's long side)). */
  readonly anchorPx?: number;
  /**
   * Relight band beyond the halo, in pixels per 1024 px of the provider crop's long side (default 0). A generated
   * removal often relights the surround (a removed object's light and shadow); the band lets the soft-zone rule take
   * those pixels where they really changed. It stays inside the provider crop and never covers protected pixels.
   */
  readonly relightPer1024Px?: number;
  /** Also allow the zone to follow a shadow the reply lifts past it (`PaidRemovalZone.follow`). */
  readonly followShadow?: boolean;
  /** Largest protection hole filled, as a share of the frame (default PAID_KEEP_HOLE_FRAME_FRACTION; 0 fills none). */
  readonly keepHoleFrameFraction?: number;
}

/**
 * Small gaps fully enclosed by protected pixels (or by them and the photo's edge) that hold none of the target: what
 * lies on a kept object (a crumb on a plate) is part of what the person kept, though its segmenter mask leaves it out.
 * A gap holding target pixels (a sticker on a kept bag) is the target's and stays writable. Marks `protect` in place.
 */
function protectEnclosedKeepHoles(protect: Uint8Array, seed: Uint8Array, width: number, height: number, maxArea: number): void {
  if (maxArea < 1) return;
  const open = new Uint8Array(protect.length);
  let any = false;
  for (let i = 0; i < protect.length; i++) {
    if (protect[i]) any = true;
    else open[i] = 1;
  }
  if (!any) return;
  const { labels, components } = labelComponents(open, width, height, 4);
  const holes = new Set(components.filter(c => c.pixels <= maxArea).map(c => c.id));
  if (!holes.size) return;
  for (let i = 0; i < seed.length; i++) if (seed[i] && labels[i]) holes.delete(labels[i]!);
  if (holes.size) for (let i = 0; i < protect.length; i++) if (holes.has(labels[i]!)) protect[i] = 255;
}

/**
 * The soft edit zone of a paid regional edit, cropped to the provider ROI.
 * `zone = (core ∪ castShadow) ⊕ halo − protect`; `core` and `protect` are ROI-local too.
 */
export interface PaidRemovalZone {
  /** Crop sent to the provider, on the working frame: the whole zone plus the anchor margin. */
  readonly roi: PixelRect;
  readonly frameSize: Readonly<{ width: number; height: number }>;
  readonly core: Uint8Array;
  readonly zone: Uint8Array;
  readonly protect: Uint8Array;
  /** Tight bounds of `zone` on the working frame. */
  readonly bounds: PixelRect;
  readonly haloPx: number;
  /** Relight band width actually added beyond the halo, in working pixels (0 when none). */
  readonly relightPx?: number;
  /** The target's measured cast shadow inside `zone`, past `core`; absent when none was measured, which is not proof of none. */
  readonly shadow?: Uint8Array;
  /** Where a reply's lifted shadow may take the zone further (`removalFollowPlane`); absent when it may not grow. */
  readonly follow?: Uint8Array;
  /**
   * A lettering box (the product-cover edit): the reply is written over the whole zone, not inside the target's own
   * fence (its stroke matte), so the caption's soft shadow and the core's gaps go with the letters. Every independent
   * exclusion still holds (`paidZoneWriteScope` extent 'box'); the mask sent keeps the request scope.
   */
  readonly box?: true;
  /**
   * A lettering box only: where the answer may be written (the lettering and the shadow the photo shows for it, grown by
   * the feather), `roi` grid, inside `zone`. The answer may change more of the box (the mask sent and the crop are the
   * box's); those changes are not written, so product detail beside the letters stays the photo's own pixels.
   */
  readonly letterArea?: Uint8Array;
  /**
   * A lettering box only: the lettering's found stroke core, `roi` grid, from which the caption's look is read for the
   * letters the strokes missed that the answer lifted (`answerLiftedLettering`); those are written too.
   */
  readonly letterCore?: Uint8Array;
}

/**
 * sRGB levels (largest channel) a lettering box answer (`PaidRemovalZone.box`) must move a pixel away from every photo
 * pixel within 1 px of it before the pixel counts as changed. Resampling grain stays under it; a caption's soft drop
 * shadow lifted back to the surface clears it.
 */
export const BOX_ANSWER_CHANGE_LEVELS = 8;
/** How far (px) the changed area of a lettering box answer is grown before it is written, so its rim is the answer's. */
export const BOX_ANSWER_FEATHER_PX = 3;

/**
 * The part of a lettering box answer that is written (`PaidRemovalZone.box`), on the crop grid: inside `zone`, the pixels
 * the answer changed (no photo pixel within 1 px is within `BOX_ANSWER_CHANGE_LEVELS` of it), grown by
 * `BOX_ANSWER_FEATHER_PX` and kept inside `zone`. The lettering and its shadow are changed; a product edge the answer
 * redrew a pixel or two off (the carrier's resampling) is not, and stays the photo's: written, it reads as invented
 * structure (live 2026-12-19). Such a redraw changes a band at most 2 px wide, so the area is opened by one pixel first.
 */
export function boxAnswerWriteArea(
  photo: Readonly<{ width: number; height: number; data: Uint8Array }>, answer: Readonly<{ data: Uint8Array }>, zone: Uint8Array,
): Uint8Array {
  const { width, height, data } = photo;
  const changed = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = y * width + x;
    if (!zone[at]) continue;
    let nearest = Infinity;
    for (let dy = -1; dy <= 1 && nearest > BOX_ANSWER_CHANGE_LEVELS; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const from = (ny * width + nx) * 4;
      const gap = Math.max(...[0, 1, 2].map(c => Math.abs(answer.data[at * 4 + c]! - data[from + c]!)));
      if (gap < nearest) nearest = gap;
    }
    if (nearest > BOX_ANSWER_CHANGE_LEVELS) changed[at] = 1;
  }
  // A change no 3x3 block holds whole is an edge the answer redrew a pixel or two off, not lettering or its shadow.
  const solid = changed.map((value, at) => {
    if (!value) return 0;
    const x = at % width, y = (at - x) / width;
    if (x < 1 || y < 1 || x + 1 >= width || y + 1 >= height) return 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!changed[at + dy * width + dx]) return 0;
    return 1;
  });
  const grown = dilateSquare(solid, width, height, 1 + BOX_ANSWER_FEATHER_PX);
  return grown.map((value, at) => value && zone[at] ? 255 : 0);
}

/**
 * How much of a lettering box answer each pixel of its write area (`boxAnswerWriteArea` cut by the lettering area, crop
 * grid) takes, 0-255: the answer whole from `BOX_ANSWER_FEATHER_PX` + 1 px inside the area's edge (and on the lettering,
 * `core`, wherever it lies), falling evenly to the photo at the edge. Outside the area it is 0, so no answer pixel lands
 * there and nothing the area leaves out (protected detail, product beside the lettering) changes. Pasted at full strength
 * to the edge, an answer that shifted the surface's tone left a letter-shaped step where the area cut through it
 * (review 5, M3).
 */
export function boxAnswerWriteWeight(area: Uint8Array, core: Uint8Array, width: number, height: number): Uint8Array {
  const steps = BOX_ANSWER_FEATHER_PX + 1;
  const distance = new Uint8Array(area.length);
  let frontier: number[] = [];
  for (let at = 0; at < area.length; at++) {
    if (!area[at]) continue;
    const x = at % width, y = (at - x) / width;
    let edge = x === 0 || y === 0 || x === width - 1 || y === height - 1;
    for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) if (!area[at + dy * width + dx]) { edge = true; break; }
    if (edge) { distance[at] = 1; frontier.push(at); }
  }
  for (let d = 2; d < steps && frontier.length; d++) {
    const next: number[] = [];
    for (const at of frontier) {
      const x = at % width, y = (at - x) / width;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, n = ny * width + nx;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || !area[n] || distance[n]) continue;
        distance[n] = d;
        next.push(n);
      }
    }
    frontier = next;
  }
  return area.map((value, at) => !value ? 0 : core[at] || !distance[at] ? 255 : Math.round(255 * distance[at]! / steps));
}

/**
 * The least step (sRGB levels, colour distance) between the surface an answer shows under a missed letter and the one
 * it shows under the found lettering, for the caption's own translucency to be read there. On the same surface the
 * strokes and their join already judged the pixel.
 */
const LIFTED_LETTERING_MIN_SURFACE_STEP = 48;
/** The share of the surface a translucent caption lets through (`1 - opacity`) must lie inside this range. */
const LIFTED_LETTERING_MIN_SHOW_THROUGH = 0.1;
const LIFTED_LETTERING_MAX_SHOW_THROUGH = 0.9;
/** The least colour cast (sRGB levels) the found letters carry over their own surface; a neutral caption is not read. */
const LIFTED_LETTERING_MIN_CAST = 24;
/** The least colour fit tolerance (sRGB levels); otherwise the found letters' own 90th-percentile spread. */
const LIFTED_LETTERING_MIN_TOLERANCE = 16;
/**
 * The most colour fit tolerance (sRGB levels): found letters over two surfaces spread widely, and an uncapped spread
 * took a neutral grey part as the caption (review 6).
 */
const LIFTED_LETTERING_MAX_TOLERANCE = 32;
/** The fewest found letter pixels the caption's look is read from, and the fewest pixels a lifted piece needs. */
const LIFTED_LETTERING_MIN_PIXELS = 24;
/**
 * A lifted piece's stroke depth (90th percentile, px) may be at most this many times the found letters' own: a letter
 * is drawn with the caption's stroke, a filled product part is not.
 */
const LIFTED_LETTERING_MAX_DEPTH_RATIO = 1.5;
/** A lifted piece may be at most this many glyph heights tall (the found letters' median piece height). */
const LIFTED_LETTERING_MAX_HEIGHT_GLYPHS = 1.5;
/** A lifted piece may be at most this many glyph heights wide: a missed letter, not a line along the caption's rows. */
const LIFTED_LETTERING_MAX_WIDTH_GLYPHS = 1.5;
/**
 * The most lettering an answer may lift, as a share of the found letters: a few letters the strokes missed, not a
 * product's worth. Above it nothing is lifted, so what the answer erased is held to the detail check.
 */
const LIFTED_LETTERING_MAX_SHARE = 0.25;

/**
 * The lettering a box answer lifted where the strokes missed it (crop grid, 255 or 0): a translucent caption over a much
 * darker or lighter part of the product (an open door, a dark slot) shows a different colour there, so neither the
 * grounding nor the strokes take it, and a letter that lies wholly over it is not joined to the found ones (live
 * 2026-12-19: one letter over an open door's dark interior, erased by a clean answer and read as product detail lost).
 * The caption's look is read from `letters` (the found stroke core): the photo `P0` and the answer's surface `A0` there.
 * A pixel is lifted lettering when the answer changed it on the caption's rows (`letters` rows, inside `within`), its
 * surface differs from `A0` by `LIFTED_LETTERING_MIN_SURFACE_STEP`, and the photo is the same caption over the answer's
 * surface: `P - P0 = k (A - A0)` on all three channels with one show-through `k` in range, within the found letters'
 * own colour spread (capped, `LIFTED_LETTERING_MAX_TOLERANCE`). Only a coloured caption is read
 * (`LIFTED_LETTERING_MIN_CAST`): its cast over the new surface is what a product mark or edge the answer erased does not
 * carry. The colour alone leaves lightness free, so a maroon or brown part on the caption's rows fit it (review 6, H);
 * a piece is tied to the caption too: no wider than `LIFTED_LETTERING_MAX_WIDTH_GLYPHS` glyphs, no taller than
 * `LIFTED_LETTERING_MAX_HEIGHT_GLYPHS`, no thicker than `LIFTED_LETTERING_MAX_DEPTH_RATIO` times the found strokes, and
 * only its pixels on a found letter's rows within one glyph height of it along the row are lifted (a letter between
 * found letters over a dark opening is), at least `LIFTED_LETTERING_MIN_PIXELS` of them. When the pieces
 * add up to more than `LIFTED_LETTERING_MAX_SHARE` of the found letters, none is lifted.
 */
export function answerLiftedLettering(
  photo: Readonly<{ width: number; height: number; data: Uint8Array }>, answer: Readonly<{ data: Uint8Array }>,
  letters: Uint8Array, within: Uint8Array,
): Uint8Array {
  const { width, height, data } = photo;
  const lifted = new Uint8Array(width * height);
  const moved = (at: number) => Math.max(...[0, 1, 2].map(c => Math.abs(answer.data[at * 4 + c]! - data[at * 4 + c]!))) > BOX_ANSWER_CHANGE_LEVELS;
  const found: number[] = [];
  const letterRow = new Uint8Array(height);
  letters.forEach((value, at) => {
    if (!value) return;
    letterRow[Math.floor(at / width)] = 1;
    if (moved(at)) found.push(at);
  });
  if (found.length < LIFTED_LETTERING_MIN_PIXELS) return lifted;
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  const look = [0, 1, 2].map(c => median(found.map(at => data[at * 4 + c]!)));
  const under = [0, 1, 2].map(c => median(found.map(at => answer.data[at * 4 + c]!)));
  const cast = (rgb: readonly number[]) => { const grey = (rgb[0]! + rgb[1]! + rgb[2]!) / 3; return rgb.map(value => value - grey); };
  const lookCast = cast(look), underCast = cast(under);
  if (Math.hypot(...[0, 1, 2].map(c => lookCast[c]! - underCast[c]!)) < LIFTED_LETTERING_MIN_CAST) return lifted;
  const spread = found.map(at => Math.hypot(...[0, 1, 2].map(c => data[at * 4 + c]! - look[c]!))).sort((a, b) => a - b);
  const tolerance = Math.min(LIFTED_LETTERING_MAX_TOLERANCE,
    Math.max(LIFTED_LETTERING_MIN_TOLERANCE, spread[Math.floor(0.9 * (spread.length - 1))]!));
  // The caption's glyph height (its found pieces' median height) and stroke depth (90th percentile), and per pixel the
  // distance along its row to the nearest found letter pixel.
  const glyphs = labelComponents(Uint8Array.from(letters, value => value ? 1 : 0), width, height, 8).components
    .filter(piece => piece.pixels >= LIFTED_LETTERING_MIN_PIXELS).map(piece => piece.box.height).sort((a, b) => a - b);
  if (!glyphs.length) return lifted;
  const glyph = glyphs[Math.floor(glyphs.length / 2)]!;
  const depthOf = (mask: Uint8Array) => {
    const outside = chamferDistance(Uint8Array.from(mask, value => value ? 0 : 1), width, { x: 0, y: 0, width, height });
    return (at: number) => outside[at]! / 3;
  };
  const letterDepth = depthOf(letters);
  const letterDepths: number[] = [];
  letters.forEach((value, at) => { if (value) letterDepths.push(letterDepth(at)); });
  letterDepths.sort((a, b) => a - b);
  const maxDepth = LIFTED_LETTERING_MAX_DEPTH_RATIO * Math.max(1, letterDepths[Math.floor(0.9 * (letterDepths.length - 1))]!);
  const rowGap = new Float32Array(width * height).fill(Infinity);
  for (let y = 0; y < height; y++) {
    let last = -Infinity;
    for (let x = 0; x < width; x++) { if (letters[y * width + x]) last = x; rowGap[y * width + x] = x - last; }
    last = Infinity;
    for (let x = width - 1; x >= 0; x--) { if (letters[y * width + x]) last = x; rowGap[y * width + x] = Math.min(rowGap[y * width + x]!, last - x); }
  }
  const candidate = new Uint8Array(width * height);
  for (let at = 0; at < candidate.length; at++) {
    if (letters[at] || !within[at] || !letterRow[Math.floor(at / width)] || !moved(at)) continue;
    const surface = [0, 1, 2].map(c => answer.data[at * 4 + c]! - under[c]!);
    const step = Math.hypot(...surface);
    if (step < LIFTED_LETTERING_MIN_SURFACE_STEP) continue;
    const shift = [0, 1, 2].map(c => data[at * 4 + c]! - look[c]!);
    const k = (shift[0]! * surface[0]! + shift[1]! * surface[1]! + shift[2]! * surface[2]!) / (step * step);
    if (k < LIFTED_LETTERING_MIN_SHOW_THROUGH || k > LIFTED_LETTERING_MAX_SHOW_THROUGH) continue;
    if (Math.hypot(...[0, 1, 2].map(c => shift[c]! - k * surface[c]!)) <= tolerance) candidate[at] = 1;
  }
  // A piece is judged whole (its height, width and stroke depth), and only its pixels within one glyph of a found letter
  // along the row are lifted and counted, so a thin part that starts beside the letters and runs along their rows is
  // refused by its width, and no piece reaches past one glyph from the caption (review 7).
  const { labels, components } = labelComponents(candidate, width, height, 8);
  const pieceDepth = depthOf(candidate);
  const depths = new Map<number, number[]>();
  const near = new Map<number, number>();
  labels.forEach((label, at) => {
    if (!label) return;
    (depths.get(label) ?? depths.set(label, []).get(label)!).push(pieceDepth(at));
    if (rowGap[at]! <= glyph) near.set(label, (near.get(label) ?? 0) + 1);
  });
  const kept = new Set<number>();
  let total = 0;
  for (const piece of components) {
    const pixels = near.get(piece.id) ?? 0;
    if (pixels < LIFTED_LETTERING_MIN_PIXELS || piece.box.height > LIFTED_LETTERING_MAX_HEIGHT_GLYPHS * glyph) continue;
    if (piece.box.width > LIFTED_LETTERING_MAX_WIDTH_GLYPHS * glyph) continue;
    const own = depths.get(piece.id)!.sort((a, b) => a - b);
    if (own[Math.floor(0.9 * (own.length - 1))]! > maxDepth) continue;
    kept.add(piece.id);
    total += pixels;
  }
  if (total > LIFTED_LETTERING_MAX_SHARE * letterDepths.length) return lifted;
  labels.forEach((label, at) => { if (kept.has(label) && rowGap[at]! <= glyph) lifted[at] = 255; });
  return lifted;
}

/** How far (px) lifted lettering is grown before it is written: the found letters' 2 px margin and the feather. */
const LIFTED_LETTERING_GROW_PX = 2 + BOX_ANSWER_FEATHER_PX;

/**
 * Where a lettering box answer may be written (crop grid): the zone's `letterArea` and the lettering the answer lifted
 * where the strokes missed it (`answerLiftedLettering` from `letterCore`, inside `within`), grown as the found letters
 * are. Without `letterArea` it is null (the whole changed area is written, as before).
 */
export function boxAnswerLetterArea(
  zone: Pick<PaidRemovalZone, 'letterArea' | 'letterCore'>, photo: Readonly<{ width: number; height: number; data: Uint8Array }>,
  answer: Readonly<{ data: Uint8Array }>, within: Uint8Array,
): Uint8Array | null {
  const { letterArea, letterCore } = zone;
  const size = photo.width * photo.height;
  if (letterArea?.length !== size) return null;
  if (letterCore?.length !== size) return letterArea;
  const lifted = dilateSquare(answerLiftedLettering(photo, answer, letterCore, within), photo.width, photo.height, LIFTED_LETTERING_GROW_PX);
  return letterArea.map((value, at) => value || lifted[at] && within[at] ? 255 : 0);
}

/** The side (px) of the tiles along a lettering box answer's write edge its tone step is read in. */
const BOX_ANSWER_RIM_TILE = 24;
/** The fewest rim pixels a tile needs for its tone step to be read. */
const BOX_ANSWER_RIM_MIN_PIXELS = 24;
/**
 * A rim pixel where both the photo and the answer have an edge of this many sRGB levels (largest channel, to a neighbour)
 * within 1 px lies on a product edge, kept or redrawn a pixel off, and is not read as flat.
 */
const BOX_ANSWER_RIM_EDGE_LEVELS = 24;

/**
 * The largest tone step (sRGB levels, largest channel) a lettering box answer leaves where its write area (`area`, crop
 * grid) ends: per tile of the rim just outside the area (2 px wide), the median of the answer less the photo there, per
 * channel. Inside the area the answer is written and outside it the photo stays, so a surface the answer shifted in tone
 * or tinted beyond the area meets the photo in a letter-shaped step that size. A rim pixel where the photo and the answer
 * both have an edge within 1 px (`BOX_ANSWER_RIM_EDGE_LEVELS`) is not read as flat: a product edge the answer redrew a
 * pixel off runs along the rim where the area ends at it, and there it took most of a tile's rim (live 2026-12-19: a
 * door's top edge under a line of letters read 45 levels in a clean answer). An edge in one image only is read, so
 * texture an answer adds at its rim does not hide its tint (review 6). A tile with too few flat pixels (a textured
 * surface, or an edge along the whole rim) is read on all its rim pixels as the step its middle half of differences
 * shows: 0 when they straddle 0 (an edge a pixel off changes at most half the rim, re-drawn texture both ways), else
 * the one nearer 0, so a tint over texture still reads.
 */
export function boxAnswerRimStep(
  photo: Readonly<{ width: number; height: number; data: Uint8Array }>, answer: Readonly<{ data: Uint8Array }>, area: Uint8Array,
): number {
  const { width, height, data } = photo;
  const near = dilateSquare(area.map(value => value ? 1 : 0), width, height, 2);
  const columns = Math.ceil(width / BOX_ANSWER_RIM_TILE);
  const edgeMap = (image: Uint8Array) => {
    const edge = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      for (const [nx, ny] of [[x + 1, y], [x, y + 1]] as const) {
        if (nx >= width || ny >= height) continue;
        const to = (ny * width + nx) * 4;
        let step = 0;
        for (let c = 0; c < 3; c++) step = Math.max(step, Math.abs(image[to + c]! - image[at + c]!));
        if (step >= BOX_ANSWER_RIM_EDGE_LEVELS) { edge[y * width + x] = 1; edge[ny * width + nx] = 1; }
      }
    }
    return dilateSquare(edge, width, height, 1);
  };
  const photoEdge = edgeMap(data), answerEdge = edgeMap(answer.data);
  const flat = new Map<number, number[][]>(), all = new Map<number, number[][]>();
  const push = (tiles: Map<number, number[][]>, tile: number, at: number) => {
    const gaps = tiles.get(tile) ?? [[], [], []];
    for (let c = 0; c < 3; c++) gaps[c]!.push(answer.data[at * 4 + c]! - data[at * 4 + c]!);
    tiles.set(tile, gaps);
  };
  for (let at = 0; at < area.length; at++) {
    if (area[at] || !near[at]) continue;
    const x = at % width, y = (at - x) / width;
    const tile = Math.floor(y / BOX_ANSWER_RIM_TILE) * columns + Math.floor(x / BOX_ANSWER_RIM_TILE);
    push(all, tile, at);
    if (!(photoEdge[at] && answerEdge[at])) push(flat, tile, at);
  }
  const quantile = (sorted: readonly number[], q: number) => sorted[Math.floor(q * (sorted.length - 1))]!;
  let step = 0;
  for (const [tile, gaps] of all) {
    const flatGaps = flat.get(tile);
    if (flatGaps && flatGaps[0]!.length >= BOX_ANSWER_RIM_MIN_PIXELS) {
      for (const channel of flatGaps) {
        channel.sort((a, b) => a - b);
        step = Math.max(step, Math.abs(channel[Math.floor(channel.length / 2)]!));
      }
      continue;
    }
    if (gaps[0]!.length < BOX_ANSWER_RIM_MIN_PIXELS) continue;
    for (const channel of gaps) {
      channel.sort((a, b) => a - b);
      const low = quantile(channel, 0.25), high = quantile(channel, 0.75);
      step = Math.max(step, low > 0 ? low : high < 0 ? -high : 0);
    }
  }
  return step;
}

/** How far past the zone a lifted shadow may be followed, per 1024 px of the crop's long side. */
const REMOVAL_FOLLOW_PER_1024_PX = 128;

/**
 * The bounded allowance for following a cast shadow past the zone: 255 up to the reach limit, 0 in the zone, on protected
 * pixels and beyond. Which of these pixels are written is the reply's to show, and the worker fades a longer shadow out
 * where the allowance ends.
 */
export function removalFollowPlane(zone: Uint8Array, protect: Uint8Array, size: Readonly<{ width: number; height: number }>): Uint8Array {
  const { width, height } = size, reach = REMOVAL_FOLLOW_PER_1024_PX * Math.max(width, height) / 1024;
  const distance = chamferDistance(zone, width, { x: 0, y: 0, width, height });
  return Uint8Array.from(zone, (value, i) => !value && !protect[i] && distance[i]! / 3 < reach ? 255 : 0);
}

function erodeSquare(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return Uint8Array.from(mask, value => value ? 1 : 0);
  const grown = dilateSquare(Uint8Array.from(mask, value => value ? 0 : 1), width, height, radius);
  return Uint8Array.from(grown, (value, i) => mask[i] && !value ? 1 : 0);
}

/** ROI-local chamfer 3-4 distance (3 per pixel step) to the nearest nonzero `mask` pixel on the full frame. */
function chamferDistance(mask: Uint8Array, width: number, roi: PixelRect): Float32Array {
  const w = roi.width, h = roi.height, d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = mask[(roi.y + y) * width + roi.x + x] ? 0 : 1e9;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!d[i]) continue;
    let v = d[i]!;
    if (x > 0) v = Math.min(v, d[i - 1]! + 3);
    if (y > 0) {
      v = Math.min(v, d[i - w]! + 3);
      if (x > 0) v = Math.min(v, d[i - w - 1]! + 4);
      if (x < w - 1) v = Math.min(v, d[i - w + 1]! + 4);
    }
    d[i] = v;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const i = y * w + x;
    if (!d[i]) continue;
    let v = d[i]!;
    if (x < w - 1) v = Math.min(v, d[i + 1]! + 3);
    if (y < h - 1) {
      v = Math.min(v, d[i + w]! + 3);
      if (x < w - 1) v = Math.min(v, d[i + w + 1]! + 4);
      if (x > 0) v = Math.min(v, d[i + w - 1]! + 4);
    }
    d[i] = v;
  }
  return d;
}

/** Builds the paid edit zone so the halo ring and cast shadow outside a tight matte are replaced too. */
export function buildRemovalZone(input: RemovalZoneInput): PaidRemovalZone | null {
  const { width, height, core, castShadow, solidProduct, plaques, people } = input;
  const count = width * height;
  const haloPx = Math.max(0, Math.round(input.haloPx ?? REMOVAL_ZONE_HALO_PX));
  const nativeScale = Math.max(1, input.nativeScale ?? 1);
  if (!Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1
    || [core, castShadow, solidProduct, plaques, people].some(mask => mask && mask.length !== count)) {
    throw new RangeError('Removal zone masks must share the working frame grid.');
  }
  const seed = Uint8Array.from(core, (value, i) => value || castShadow?.[i] ? 1 : 0);
  const grown = dilateSquare(seed, width, height, haloPx);
  const productCore = solidProduct
    ? erodeSquare(solidProduct, width, height, Math.round(REMOVAL_ZONE_PRODUCT_ERODE_NATIVE_PX / nativeScale)) : null;
  const protect = new Uint8Array(count);
  const zone = new Uint8Array(count);
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let i = 0; i < count; i++) if (productCore?.[i] || plaques?.[i] || people?.[i]) protect[i] = 255;
  protectEnclosedKeepHoles(protect, seed, width, height,
    Math.floor(Math.max(0, input.keepHoleFrameFraction ?? PAID_KEEP_HOLE_FRAME_FRACTION) * count));
  for (let i = 0; i < count; i++) {
    if (protect[i]) continue;
    if (grown[i]) {
      zone[i] = 255;
      const x = i % width, y = (i - x) / width;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  const bounds = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  const anchor = Math.max(0, Math.round(input.anchorPx
    ?? Math.max(REMOVAL_ZONE_MIN_ANCHOR_PX, REMOVAL_ZONE_ANCHOR_FRACTION * Math.max(bounds.width, bounds.height))));
  const x0 = Math.max(0, minX - anchor), y0 = Math.max(0, minY - anchor);
  const roi = { x: x0, y: y0,
    width: Math.min(width, maxX + 1 + anchor) - x0, height: Math.min(height, maxY + 1 + anchor) - y0 };
  // The relight band is added after the crop is fixed, so the provider crop does not grow; the band stays inside it.
  const relightPx = Math.max(0, Math.round((input.relightPer1024Px ?? 0) * Math.max(roi.width, roi.height) / 1024));
  if (relightPx > 0) {
    // Round (chamfer) growth, so the band never ends in the straight sides a square kernel draws around a plug or
    // corner; and a margin from crop sides inside the photo, so the zone never stops exactly on the crop line.
    const margin = Math.max(4, Math.round(relightPx / 8));
    const distance = chamferDistance(zone, width, roi);
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      const gx = roi.x + x, gy = roi.y + y, i = gy * width + gx;
      const reach = distance[y * roi.width + x]! / 3;
      if (reach > relightPx || protect[i] || zone[i]) continue;
      // Distance to the nearest crop side inside the photo (photo edges do not count). The band may reach no further
      // than that distance less the margin: near a side its outline follows the zone's own shape inward instead of
      // being cut along the crop line, so no straight box edge crosses a shadow there (live check 10: the plug's shadow).
      const side = Math.min(roi.x > 0 ? x : Infinity, roi.y > 0 ? y : Infinity,
        roi.x + roi.width < width ? roi.width - 1 - x : Infinity, roi.y + roi.height < height ? roi.height - 1 - y : Infinity);
      if (reach <= side - margin) zone[i] = 255;
    }
  }
  // A regional call stays regional: when the grown zone would cover most of the frame (a large target on a small
  // photo), the zone falls back to the target and its shadow without halo or relight growth.
  let zoneCount = 0;
  for (let i = 0; i < count; i++) if (zone[i]) zoneCount++;
  let grownPx = relightPx;
  if (zoneCount > REMOVAL_ZONE_MAX_FRAME_FRACTION * count) {
    grownPx = 0;
    for (let i = 0; i < count; i++) zone[i] = seed[i] && !protect[i] ? 255 : 0;
  }
  const crop = (mask: Uint8Array, on: (value: number) => boolean) => {
    const out = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) {
      for (let x = 0; x < roi.width; x++) {
        if (on(mask[(roi.y + y) * width + roi.x + x]!)) out[y * roi.width + x] = 255;
      }
    }
    return out;
  };
  const zoneCrop = crop(zone, value => value > 0), protectCrop = crop(protect, value => value > 0);
  const shadowCrop = castShadow ? crop(Uint8Array.from(castShadow, (value, i) => value && !core[i] && zone[i] ? 1 : 0), value => value > 0) : null;
  // A zone that already fell back for covering the photo may not grow again behind that limit.
  const follow = input.followShadow && grownPx > 0 ? removalFollowPlane(zoneCrop, protectCrop, roi) : null;
  return Object.freeze({
    roi, frameSize: Object.freeze({ width, height }), bounds, haloPx, ...(grownPx > 0 ? { relightPx: grownPx } : {}),
    core: crop(core, value => value > 0), zone: zoneCrop, protect: protectCrop, ...(shadowCrop?.some(Boolean) ? { shadow: shadowCrop } : {}), ...(follow?.some(Boolean) ? { follow } : {}),
  });
}

const admittedRemovalZones = new WeakMap<Source, PaidRemovalZone>();

/** Every pixel a paid removal may write: its zone and, where a lifted shadow may be followed, that allowance. */
export function removalZoneReach(zone: PaidRemovalZone): Uint8Array {
  const { follow } = zone;
  return follow ? zone.zone.map((value, i) => value || (follow[i] ? 255 : 0)) : zone.zone;
}

/**
 * Admits the zone as the paid write footprint: the pixel lock allows writes in `zone` and, because
 * `zone` excludes `protect`, never on protected pixels. Keep re-applies both at native size. The registered footprint is
 * the zone alone, not `removalZoneReach`: it is what is sent as the mask, and a wider one would change the paid request.
 */
export function registerPaidRemovalZone(source: Source, zone: PaidRemovalZone): void {
  registerPaidMarkSource(source, { roi: zone.roi, alpha: zone.zone });
  admittedRemovalZones.set(source, zone);
}

const followAllowances = new WeakMap<Source, Uint8Array>();

/**
 * Splits the runner's permitted pixels into the mask that is sent (returned) and the shadow-follow allowance (read by
 * `paidFollowAllowance`). `permitted` already carries every wall, protected part and permission, so the allowance
 * keeps them all. A source with no allowance gets its own mask back.
 */
export function splitPaidFollow(source: Source, permitted: Uint8Array): Uint8Array {
  const zone = admittedRemovalZones.get(source);
  if (!zone?.follow || zone.zone.length !== permitted.length) return permitted;
  const { follow } = zone;
  followAllowances.set(source, follow.map((value, i) => permitted[i] === 255 ? value : 0));
  return permitted.map((value, i) => follow[i] ? 0 : value);
}

/** Where a reply's lifted shadow may take this source's zone further, inside every wall; none until it is dispatched. */
export function paidFollowAllowance(source: Source): Uint8Array | undefined {
  return followAllowances.get(source);
}

const paidRequestMasks = new WeakMap<Source, Uint8Array>();

/**
 * Records the mask this paid removal sends, on its zone's grid, when the runner may write more or less than that
 * (`paidZoneWriteScope`). The crop, the image size and the hold are all planned from the mask that is sent, so the
 * wider paste-back zone must never reach a provider as the mask.
 */
export function registerPaidRequestMask(source: Source, mask: Uint8Array): void {
  paidRequestMasks.set(source, mask);
}

/** The mask this paid Source sends; undefined when it sends exactly what it may write. */
export function paidRequestMask(source: Source): Uint8Array | undefined {
  return paidRequestMasks.get(source);
}

const boxAnswerAreas = new WeakMap<Source, Uint8Array>();
const boxAnswerChangedAreas = new WeakMap<Source, Uint8Array>();
const boxAnswerRimSteps = new WeakMap<Source, number>();

/**
 * Records the area a lettering box answer was written over (`boxAnswerWriteArea` inside `PaidRemovalZone.letterArea`,
 * crop grid), everything it changed in the box (`changed`, the same without the lettering limit), and the tone step it
 * left at that area's edge (`boxAnswerRimStep`), for its comparison.
 */
export function registerBoxAnswerArea(source: Source, area: Uint8Array, changed: Uint8Array = area, rimStep = 0): void {
  boxAnswerAreas.set(source, area);
  boxAnswerChangedAreas.set(source, changed);
  boxAnswerRimSteps.set(source, rimStep);
}

/** The tone step a lettering box answer for `source` left at its write area's edge (`boxAnswerRimStep`), once written. */
export function boxAnswerRimStepOf(source: Source): number | undefined {
  return boxAnswerRimSteps.get(source);
}

/** Everything a lettering box answer for `source` changed in its box, written or not; the removal witness reads it. */
export function boxAnswerChangedArea(source: Source): Uint8Array | undefined {
  return boxAnswerChangedAreas.get(source);
}

/** The area a lettering box answer for `source` was written over, once it was; the comparison reads it as the matte. */
export function boxAnswerArea(source: Source): Uint8Array | undefined {
  return boxAnswerAreas.get(source);
}

/** The zone a paid Source was admitted with; the flow passes it to Keep and to the carrier blend's soft zone. */
export function paidRemovalZone(source: Source): PaidRemovalZone | undefined {
  return admittedRemovalZones.get(source);
}
