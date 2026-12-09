import { proposeDetachedCornerMarks } from '@/lib/marketplace/brandMarks';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { proposeStraighten, type StraightenAxis } from '@/tools/autoStraighten';
import { estimateStudioSweepField, sampleStudioSweepAt, studioSweepCutout, sweepLinearLuminance } from '@/lib/marketplace/plainBackgroundCutout';
import { maskSanity } from '@/lib/marketplace/subject';
import { measureMaxSourceEdgeContact } from '@/lib/marketplace/qualification';
import { assessSubjectMatteConfidenceV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { METHOD_CLIPPED_CONTACT } from './methodLocalFraming';
import { countSubjectMattePieces, deriveClassicalSubject, STUDIO_GLASS_SUBJECT_ROUTE } from './methodLocalSubject';
import { GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, type GeneralImageOperationScene, type OperationCorner } from './operationRegistry';
import { detectCornerBrandMark, prepareBrandMarkPixels } from './logoPlacement';
import { repairGeneralImageCorner, type GeneralImageCornerRepair } from './operationRaster';
import { decodeGeneralImagePixels } from './pixels';
import { sameFrameSize } from './framing';
import { framingProductMatte } from './localFrameSubject';
import type { LocalPhotoFrameFacts } from './localFrameRunner';
import type { GeneralImagePixels } from './types';

const MARK_EDGE_PADDING = 5;
const MARK_HALO_MAX_EXTRA = 12;
const MARK_HALO_CLEAN_TOLERANCE = 3;
const MARK_HALO_GAP_BRIDGE = 3;
const MARK_OUTER_EDGE_SWEEP = 16;
const MARK_BACKDROP_EDGE_TOLERANCE = 18;
const CORNER_SPECK_MIN_DIFF = 4;
const CORNER_SPECK_MAX_DIFF = 28;
const CORNER_SPECK_MIN_PEAK = 10;
const CORNER_SPECK_MIN_PIXELS = 16;
const CORNER_SPECK_MAX_INSET_FRACTION = 0.04;
const STRAIGHTEN_SAMPLE_EDGE = 512;

function expandCornerMarkHaloBox(
  image: RgbaImage,
  initial: { x: number; y: number; width: number; height: number },
  background: readonly [number, number, number],
  corner?: OperationCorner,
): { x: number; y: number; width: number; height: number } {
  let x0 = initial.x, y0 = initial.y, x1 = initial.x + initial.width, y1 = initial.y + initial.height;
  const maxExtra = Math.min(18, Math.max(MARK_HALO_MAX_EXTRA, Math.round(Math.min(image.width, image.height) * 0.025)));
  const maxDiffAt = (x: number, y: number): number => {
    const i = (y * image.width + x) * 4;
    if (image.data[i + 3] !== 255) return 255;
    return Math.max(
      Math.abs(image.data[i]! - background[0]),
      Math.abs(image.data[i + 1]! - background[1]),
      Math.abs(image.data[i + 2]! - background[2]),
    );
  };
  const rowStats = (y: number, left: number, right: number) => {
    let worst = 0;
    for (let x = left; x < right; x++) worst = Math.max(worst, maxDiffAt(x, y));
    return worst;
  };
  const colStats = (x: number, top: number, bottom: number) => {
    let worst = 0;
    for (let y = top; y < bottom; y++) worst = Math.max(worst, maxDiffAt(x, y));
    return worst;
  };
  // Step safely up to MARK_EDGE_PADDING on each side without pushing any exterior perimeter pixel onto a product edge.
  const rowSafe = (y: number, left: number, right: number) =>
    rowStats(y, Math.max(0, left - 1), Math.min(image.width, right + 1));
  const colSafe = (x: number, top: number, bottom: number) =>
    colStats(x, Math.max(0, top - 1), Math.min(image.height, bottom + 1));
  for (let pad = 0; pad < MARK_EDGE_PADDING; pad++) {
    if (y0 > 1 && rowSafe(y0 - 1, x0, x1) <= MARK_BACKDROP_EDGE_TOLERANCE && rowSafe(y0 - 2, x0, x1) <= MARK_BACKDROP_EDGE_TOLERANCE) y0 -= 1;
    if (y1 < image.height - 1 && rowSafe(y1, x0, x1) <= MARK_BACKDROP_EDGE_TOLERANCE && rowSafe(y1 + 1, x0, x1) <= MARK_BACKDROP_EDGE_TOLERANCE) y1 += 1;
    if (x0 > 1 && colSafe(x0 - 1, y0, y1) <= MARK_BACKDROP_EDGE_TOLERANCE && colSafe(x0 - 2, y0, y1) <= MARK_BACKDROP_EDGE_TOLERANCE) x0 -= 1;
    if (x1 < image.width - 1 && colSafe(x1, y0, y1) <= MARK_BACKDROP_EDGE_TOLERANCE && colSafe(x1 + 1, y0, y1) <= MARK_BACKDROP_EDGE_TOLERANCE) x1 += 1;
  }
  // Swallow contiguous JPEG ringing and 8x8-block-aligned faint tagline halos (bridging up to
  // MARK_HALO_GAP_BRIDGE clean pixels) while stopping with at least a 1 px clean backdrop buffer before any product pixel.
  const stepOut = (limit: number, statAt: (offset: number) => number, canMove: (steps: number) => boolean): number => {
    let moved = 0;
    while (moved < limit) {
      let found = 0;
      let safe = true;
      for (let look = 1; look <= MARK_HALO_GAP_BRIDGE + 1 && moved + look <= limit; look++) {
        if (!canMove(moved + look)) { safe = false; break; }
        const cur = statAt(moved + look);
        const buf = statAt(moved + look + 1);
        if (cur > MARK_BACKDROP_EDGE_TOLERANCE || buf > MARK_BACKDROP_EDGE_TOLERANCE) { safe = false; break; }
        if (cur > MARK_HALO_CLEAN_TOLERANCE) { found = look; break; }
      }
      if (!safe || found === 0) break;
      moved += found;
    }
    return moved;
  };
  y0 -= stepOut(maxExtra, off => rowSafe(y0 - off, x0, x1), steps => y0 - steps >= 1);
  y1 += stepOut(maxExtra, off => rowSafe(y1 + off - 1, x0, x1), steps => y1 + steps <= image.height - 1);
  x0 -= stepOut(maxExtra, off => colSafe(x0 - off, y0, y1), steps => x0 - steps >= 1);
  x1 += stepOut(maxExtra, off => colSafe(x1 + off - 1, y0, y1), steps => x1 + steps <= image.width - 1);

  // Sweep flush to the corner's outer frame edges whenever only plain backdrop + faint ringing/specks
  // lie between the box and the frame edge (up to MARK_OUTER_EDGE_SWEEP px), eliminating residual edge specks.
  const isTopCorner = corner ? corner.startsWith('top') : true;
  const isBottomCorner = corner ? corner.startsWith('bottom') : true;
  const isLeftCorner = corner ? corner.endsWith('left') : true;
  const isRightCorner = corner ? corner.endsWith('right') : true;
  const topSweepLimit = isTopCorner ? MARK_OUTER_EDGE_SWEEP : 4;
  const bottomSweepLimit = isBottomCorner ? MARK_OUTER_EDGE_SWEEP : 4;
  const leftSweepLimit = isLeftCorner ? MARK_OUTER_EDGE_SWEEP : 4;
  const rightSweepLimit = isRightCorner ? MARK_OUTER_EDGE_SWEEP : 4;

  if (y0 > 0 && y0 <= topSweepLimit) {
    const vals = Array.from({ length: y0 }, (_, y) => rowSafe(y, x0, x1));
    if (vals.every(w => w <= MARK_BACKDROP_EDGE_TOLERANCE) && (y0 <= 4 || vals.some(w => w > 2))) y0 = 0;
  }
  if (y1 < image.height && image.height - y1 <= bottomSweepLimit) {
    const vals = Array.from({ length: image.height - y1 }, (_, dy) => rowSafe(y1 + dy, x0, x1));
    if (vals.every(w => w <= MARK_BACKDROP_EDGE_TOLERANCE) && (image.height - y1 <= 4 || vals.some(w => w > 2))) y1 = image.height;
  }
  if (x0 > 0 && x0 <= leftSweepLimit) {
    const vals = Array.from({ length: x0 }, (_, x) => colSafe(x, y0, y1));
    if (vals.every(w => w <= MARK_BACKDROP_EDGE_TOLERANCE) && (x0 <= 4 || vals.some(w => w > 2))) x0 = 0;
  }
  if (x1 < image.width && image.width - x1 <= rightSweepLimit) {
    const vals = Array.from({ length: image.width - x1 }, (_, dx) => colSafe(x1 + dx, y0, y1));
    if (vals.every(w => w <= MARK_BACKDROP_EDGE_TOLERANCE) && (image.width - x1 <= 4 || vals.some(w => w > 2))) x1 = image.width;
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Detects detached faint corner residue/specks (such as leftover bottom-edge JPEG artifacts from
 * an earlier badge removal) in a plain light corner where no high-contrast corner logo remains.
 * Strictly guards any strong product pixels (> CORNER_SPECK_MAX_DIFF) with a 2-px clean backdrop buffer.
 */
function proposeDetachedCornerSpecks(
  image: RgbaImage,
  corner: OperationCorner,
): { readonly box: { x: number; y: number; width: number; height: number }; readonly backgroundRgb: readonly [number, number, number] } | null {
  if (image.width < 120 || image.height < 120 || image.data.length !== image.width * image.height * 4) return null;
  const isRight = corner.endsWith('right');
  const isBottom = corner.startsWith('bottom');
  const ww = Math.max(24, Math.round(image.width * 0.34));
  const wh = Math.max(16, Math.round(image.height * 0.16));
  const wx = isRight ? image.width - ww : 0;
  const wy = isBottom ? image.height - wh : 0;

  // Estimate the plain corner backdrop from bright, opaque pixels inside the corner window
  // (using the upper brightness quantile so faint specks right on the outer border cannot skew it).
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  for (let ly = 0; ly < wh; ly++) {
    for (let lx = 0; lx < ww; lx++) {
      const p = ((wy + ly) * image.width + wx + lx) * 4;
      if (image.data[p + 3]! < 240) return null;
      rs.push(image.data[p]!); gs.push(image.data[p + 1]!); bs.push(image.data[p + 2]!);
    }
  }
  rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
  const bg: [number, number, number] = [
    rs[Math.floor(rs.length * 0.8)]!,
    gs[Math.floor(gs.length * 0.8)]!,
    bs[Math.floor(bs.length * 0.8)]!,
  ];
  if (Math.min(...bg) < 180 || Math.max(...bg) - Math.min(...bg) > 30) return null;

  const diffMap = new Uint8Array(ww * wh);
  const product = new Uint8Array(ww * wh);
  let cleanCount = 0;
  for (let ly = 0; ly < wh; ly++) {
    for (let lx = 0; lx < ww; lx++) {
      const p = ((wy + ly) * image.width + wx + lx) * 4;
      const d = Math.max(Math.abs(image.data[p]! - bg[0]), Math.abs(image.data[p + 1]! - bg[1]), Math.abs(image.data[p + 2]! - bg[2]));
      const idx = ly * ww + lx;
      diffMap[idx] = d;
      if (d <= MARK_BACKDROP_EDGE_TOLERANCE) cleanCount++;
      if (d > CORNER_SPECK_MAX_DIFF) product[idx] = 1;
    }
  }
  if (cleanCount / (ww * wh) < 0.55) return null;

  // Dilate strong product pixels by 3 px so any proposed speck cleanup box stays well clear of the product.
  const prodGuard = new Uint8Array(ww * wh);
  for (let ly = 0; ly < wh; ly++) {
    for (let lx = 0; lx < ww; lx++) {
      if (!product[ly * ww + lx]) continue;
      for (let dy = -3; dy <= 3; dy++) {
        const ny = ly + dy;
        if (ny < 0 || ny >= wh) continue;
        for (let dx = -3; dx <= 3; dx++) {
          const nx = lx + dx;
          if (nx < 0 || nx >= ww) continue;
          prodGuard[ny * ww + nx] = 1;
        }
      }
    }
  }

  // Evaluate the two maximal corner-anchored product-free strips: horizontal strip along the outer
  // top/bottom edge (clears bottom-edge specks cleanly below a product plinth) and vertical strip
  // along the outer left/right edge. Require genuine corner-anchored residue (small inset to BOTH
  // outer corner frame edges and horizontal span) so product-side JPEG halos never false-trigger.
  const maxInsetX = Math.max(4, Math.round(image.width * CORNER_SPECK_MAX_INSET_FRACTION));
  const maxInsetY = Math.max(4, Math.round(image.height * CORNER_SPECK_MAX_INSET_FRACTION));
  const evalRect = (rx0: number, ry0: number, rx1: number, ry1: number) => {
    if (rx1 <= rx0 || ry1 <= ry0) return null;
    let count = 0, peak = 0;
    let sx0 = rx1, sy0 = ry1, sx1 = rx0, sy1 = ry0;
    for (let ly = ry0; ly < ry1; ly++) {
      for (let lx = rx0; lx < rx1; lx++) {
        const idx = ly * ww + lx;
        if (prodGuard[idx]) return null;
        const d = diffMap[idx]!;
        if (d >= CORNER_SPECK_MIN_DIFF && d <= CORNER_SPECK_MAX_DIFF) {
          count++;
          if (d > peak) peak = d;
          if (lx < sx0) sx0 = lx;
          if (lx + 1 > sx1) sx1 = lx + 1;
          if (ly < sy0) sy0 = ly;
          if (ly + 1 > sy1) sy1 = ly + 1;
        }
      }
    }
    if (count < CORNER_SPECK_MIN_PIXELS || peak < CORNER_SPECK_MIN_PEAK || sx1 <= sx0 || sy1 <= sy0) return null;
    const box = { x: wx + sx0, y: wy + sy0, width: sx1 - sx0, height: sy1 - sy0 };
    const insetX = isRight ? image.width - (box.x + box.width) : box.x;
    const insetY = isBottom ? image.height - (box.y + box.height) : box.y;
    if (insetX > maxInsetX || insetY > maxInsetY || box.width < 16 || box.width < box.height) return null;
    return { count, peak, box };
  };

  // Find safe horizontal strip bounded away from product along Y, and safe vertical strip bounded away along X.
  let safeYStart = 0, safeYEnd = wh;
  let safeXStart = 0, safeXEnd = ww;
  for (let ly = 0; ly < wh; ly++) {
    for (let lx = 0; lx < ww; lx++) {
      if (!prodGuard[ly * ww + lx]) continue;
      if (isBottom) safeYStart = Math.max(safeYStart, ly + 1);
      else safeYEnd = Math.min(safeYEnd, ly);
      if (isRight) safeXStart = Math.max(safeXStart, lx + 1);
      else safeXEnd = Math.min(safeXEnd, lx);
    }
  }
  const horiz = evalRect(0, safeYStart, ww, safeYEnd);
  const vert = evalRect(safeXStart, 0, safeXEnd, wh);
  const picked = horiz && vert ? (horiz.peak >= vert.peak ? horiz : vert) : (horiz ?? vert);
  return picked ? { box: picked.box, backgroundRgb: bg } : null;
}

export function measureGeneralImageTiltDetails(
  source: RgbaImage,
  axis?: StraightenAxis,
): Readonly<{ degrees: number; axis: StraightenAxis }> | null {
  const ratio = Math.min(1, STRAIGHTEN_SAMPLE_EDGE / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * ratio)), height = Math.max(1, Math.round(source.height * ratio));
  const data = ratio === 1 ? source.data : new Uint8Array(width * height * 4);
  if (ratio < 1) {
    for (let y = 0; y < height; y++) {
      const row = Math.min(source.height - 1, Math.floor((y + 0.5) * source.height / height)) * source.width;
      for (let x = 0; x < width; x++) {
        const i = (row + Math.min(source.width - 1, Math.floor((x + 0.5) * source.width / width))) * 4;
        data.set(source.data.subarray(i, i + 4), (y * width + x) * 4);
      }
    }
  }
  const proposal = proposeStraighten({ width, height, data }, axis);
  if (!proposal) return null;
  const degrees = Math.max(-GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, Math.min(GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES,
    proposal.angle * 180 / Math.PI));
  return { degrees, axis: proposal.axis };
}

export function measureGeneralImageTilt(source: RgbaImage, axis?: StraightenAxis): number | null {
  return measureGeneralImageTiltDetails(source, axis)?.degrees ?? null;
}

/** studioShadowRaster's MIN_SWEEP_LUMINANCE: the darkest floor the shadow raster shades. */
const MIN_SHADED_FLOOR_LUMINANCE = 0.15;

/** How often the mid-tone sweep test ran and how often it turned an uncertain backdrop plain (replay counts). */
export const midToneSweepAdmissions = { reached: 0, admitted: 0 };

/**
 * A darker or tinted plain sweep (grey, beige, kraft) with lighting falloff that the shared light-sweep
 * estimator refuses. Runs only where the classical route admitted no product matte and the default
 * estimator refuses the border; the smooth-field, clean-border and single-product tests stay strict.
 */
export function measureMidToneSweepSubject(working: { width: number; height: number; data: Uint8Array }): Uint8Array | null {
  midToneSweepAdmissions.reached++;
  if (estimateStudioSweepField(working)) return null;
  const field = estimateStudioSweepField(working, { profile: 'mid-tone' });
  const studio = field && studioSweepCutout(working, field);
  if (!studio) return null;
  const { width, height } = working;
  const sanity = maskSanity(studio.alpha, { width, height });
  if (!sanity.sane || Math.max(sanity.borderContact, measureMaxSourceEdgeContact(studio.alpha, { width, height })) > METHOD_CLIPPED_CONTACT
    || countSubjectMattePieces(studio.alpha, width, height) !== 1
    || assessSubjectMatteConfidenceV1({ width, height, rgba: working.data, subjectAlpha: studio.alpha, method: 'plain-background', hasFace: false }) === 'low') return null;
  // The floor just under the product must be bright enough for the raster to shade (MIN_SWEEP_LUMINANCE).
  let left = width, right = -1, bottom = -1;
  for (let i = 0; i < studio.alpha.length; i++) {
    if (studio.alpha[i]! < 128) continue;
    const x = i % width, y = (i - x) / width;
    left = Math.min(left, x); right = Math.max(right, x); bottom = Math.max(bottom, y);
  }
  const floor = new Float64Array(3);
  sampleStudioSweepAt(studio.sweep, Math.round((left + right) / 2), Math.min(height - 1, bottom + Math.max(3, Math.round(height * 0.02))), floor);
  if (sweepLinearLuminance(floor) < MIN_SHADED_FLOOR_LUMINANCE) return null;
  midToneSweepAdmissions.admitted++;
  return studio.alpha;
}

export interface GeneralImageOperationFacts {
  readonly scene: GeneralImageOperationScene;
  readonly source: RgbaImage;
  readonly frame: LocalPhotoFrameFacts | null;
  readonly corners: ReadonlyMap<OperationCorner, GeneralImageCornerRepair>;
  readonly replacement: GeneralImagePixels | null;
  readonly tiltAxis?: StraightenAxis | null;
}

export function measureGeneralImageOperationScene(
  pixels: GeneralImagePixels, native: Size, logo?: GeneralImagePixels, upscaleAvailable = false,
): GeneralImageOperationFacts | null {
  const data = decodeGeneralImagePixels(pixels);
  if (!data) return null;
  const working = { width: pixels.width, height: pixels.height };
  const source = { ...working, data };
  const replacement = prepareBrandMarkPixels(logo);
  const corners = new Map<OperationCorner, GeneralImageCornerRepair>();
  let cleaned = source;
  for (const { corner, box, backgroundRgb } of proposeDetachedCornerMarks({ ...working, rgba: data })) {
    const expanded = expandCornerMarkHaloBox(cleaned, box, backgroundRgb, corner);
    const mark = replacement && detectCornerBrandMark(cleaned, expanded, box, backgroundRgb);
    const repair = { grid: working, box: expanded, background: backgroundRgb, replacement: null, ...(mark ? { mark } : {}) };
    const repaired = repairGeneralImageCorner(cleaned, repair);
    if (!repaired && !mark) continue;
    corners.set(corner, repair);
    if (repaired) cleaned = repaired;
  }
  for (const corner of ['bottom-right', 'bottom-left', 'top-right', 'top-left'] as const) {
    if (corners.has(corner)) continue;
    const speck = proposeDetachedCornerSpecks(cleaned, corner);
    if (!speck) continue;
    const expanded = expandCornerMarkHaloBox(cleaned, speck.box, speck.backgroundRgb, corner);
    const repair = { grid: working, box: expanded, background: speck.backgroundRgb, replacement: null };
    const repaired = repairGeneralImageCorner(cleaned, repair);
    if (!repaired) continue;
    corners.set(corner, repair);
    cleaned = repaired;
  }
  const analysis = deriveClassicalSubject({ ...working, rgba: cleaned.data });
  const matte = analysis.evidence.alpha;
  const sourceAlphaCutout = analysis.evidence.route === 'source-alpha';
  const refractiveTrimap = analysis.evidence.route === STUDIO_GLASS_SUBJECT_ROUTE;
  const midTone = !matte && !analysis.hasAlpha && !sourceAlphaCutout && !refractiveTrimap
    ? measureMidToneSweepSubject(analysis.working) : null;
  const tight = midTone ? wholeProductBounds(framingProductMatte(midTone, analysis.working, true), analysis.working)
    : matte && analysis.workingAlpha && wholeProductBounds(
      framingProductMatte(analysis.workingAlpha, analysis.working, !sourceAlphaCutout && !refractiveTrimap), analysis.working);
  const subject = tight ? {
    x: Math.floor(tight.x * working.width / analysis.working.width), y: Math.floor(tight.y * working.height / analysis.working.height),
    width: Math.ceil((tight.x + tight.width) * working.width / analysis.working.width) - Math.floor(tight.x * working.width / analysis.working.width),
    height: Math.ceil((tight.y + tight.height) * working.height / analysis.working.height) - Math.floor(tight.y * working.height / analysis.working.height),
  } : null;
  const backdrop = sourceAlphaCutout ? 'transparent'
    : analysis.evidence.route === 'plain-background' || refractiveTrimap ? 'plain' : 'uncertain';
  const frame = subject && matte && backdrop !== 'uncertain'
    ? { matte, working: analysis.working, workingAlpha: analysis.workingAlpha, sourceAlphaCutout, refractiveTrimap } : null;
  const tiltDetails = measureGeneralImageTiltDetails(cleaned);
  const tilt = tiltDetails === null ? null : Math.abs(tiltDetails.degrees) < 0.25 ? 0 : tiltDetails.degrees;
  return { source, frame, corners, replacement, tiltAxis: tiltDetails?.axis ?? null, scene: { native: { width: native.width, height: native.height }, working,
    backdrop, subject, tilt,
    corners: [...corners.keys()], logoReference: replacement !== null, upscale: upscaleAvailable && sameFrameSize(native, working),
    ...(midTone && subject ? { midToneSweep: true as const } : {}) } };
}
