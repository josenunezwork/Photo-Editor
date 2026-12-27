import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { labelComponents, squaredDistanceTransformInto } from '@/lib/marketplace/morphology';
import { boxBlurSeparable } from '@/lib/pixelOps/scalarFieldFilter';
import { fitObjectEdgeToPhoto } from '@/lib/selection/objectEdgeFit';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';

/**
 * Thresholds measured on 40 real photos (14 right today, 7 wrong drafts, 12 multi-product/ambiguous, 7 contrast):
 * - All 19 refused/contrast/ambiguous photos have finder decisiveness in 0.542..0.990 -> rescue from 0.50.
 * - All 7 wrong drafts have decisiveness in 0.763..0.987 and either IoU <= 0.510 or quickOnlyShare >= 0.099.
 * - All 12 non-portrait right drafts have IoU >= 0.826 and quickOnlyShare <= 0.049 -> keep quick's finer edge.
 */
export const OBJECT_CUTOUT_REFUSAL_DECISIVENESS = 0.50;
export const OBJECT_CUTOUT_OVERRIDE_DECISIVENESS = 0.72;
export const OBJECT_CUTOUT_DISAGREE_MAX_IOU = 0.80;
export const OBJECT_CUTOUT_QUICK_EXCESS_SHARE = 0.07;
export const OBJECT_CUTOUT_MULTIPLE_PRODUCT_RATIO = 0.20;

const MIN_FINDER_COVERAGE = 0.001;
const MAX_FINDER_COVERAGE = 0.92;
const RING_GRID_EDGE = 512;
const SPECK_GRID_EDGE = 256;
const RING_COV_FLOOR = 36;
const RING_MAHAL_LIMIT = 2.25;
const RING_MEAN_MAHAL_LIMIT = 1.2;
const RING_MIN_RIM_MAHAL = 2.3;
const RING_MIN_CONTRAST_RGB = 30;
const RING_MIN_CONTRAST_SHARE = 0.70;
const RING_MIN_THIN_SHARE = 0.42;
const RING_MAX_OUTSIDE_SHARE = 0.15;
const RING_MIN_GRAD_RATIO = 0.55;
const RING_MAX_GRAD_RATIO = 1.70;
const RING_MAX_RECT_FILL = 0.85;
const RING_MIN_SHARE = 0.02;
const RING_MAX_SHARE = 0.65;
const RING_ISLAND_MAX_SHARE = 0.02;
const TINY_SPECK_MAX_RATIO = 0.004;
const TINY_SPECK_GAP_SHARE = 0.03;

export interface SubjectQuickCutoutCandidate {
  readonly alpha: Uint8Array;
  readonly method: SubjectCutoutMethod;
  readonly hasFace: boolean;
  /** True when the portrait model only caught a minor figure (< 6% of a detailed scene) and asked for a click. */
  readonly ambiguousPortrait: boolean;
}

export interface SubjectFinderCutoutCandidate {
  readonly alpha: Uint8Array;
  readonly decisiveness: number;
}

export type SubjectObjectCutoutChoice = 'quick' | 'finder' | 'none';

export interface SubjectObjectCutoutResolveInput {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly finderAlpha: Uint8Array;
  readonly finderWidth: number;
  readonly finderHeight: number;
  readonly quick: SubjectQuickCutoutCandidate | null;
}

export interface SubjectObjectCutoutResolveResult {
  readonly choice: SubjectObjectCutoutChoice;
  readonly alpha: Uint8Array | null;
  readonly decisiveness: number;
  readonly multipleProducts: boolean;
}

/**
 * Share of the matte's own area where the object model was decisive (probability outside 0.15..0.85).
 * Matches `objectModelDecisiveness` without importing the saved-method chunk into `subjectCutout.worker`.
 */
export function objectCutoutDecisiveness(probability: Uint8Array): number {
  let on = 0, unsure = 0;
  for (const v of probability) {
    if (v >= 128) on += 1;
    if (v > 38 && v < 217) unsure += 1;
  }
  return on ? Math.max(0, 1 - unsure / on) : 0;
}

/**
 * Full off-thread object-finder resolution shared by Ask and the editor menus: strips distant specks/gray once on
 * the raw probability plane, scores decisiveness, upsamples to working size, chooses between quick and finder, and
 * when chosen opens trapped ring backdrops and checks for multiple similar products.
 */
export function resolveSubjectObjectCutout(
  input: SubjectObjectCutoutResolveInput,
  computeDecisiveness: (stripped: Uint8Array) => number = objectCutoutDecisiveness,
): SubjectObjectCutoutResolveResult {
  const stripped = stripDistantFinderLeftovers(input.finderAlpha, input.finderWidth, input.finderHeight);
  const decisiveness = computeDecisiveness(stripped);
  const finderAlpha = upsampleAlpha8Bilinear(stripped, input.finderWidth, input.finderHeight, input.width, input.height);
  const choice = chooseSubjectObjectCutout(input.quick, { alpha: finderAlpha, decisiveness });
  if (choice !== 'finder') return { choice, alpha: null, decisiveness, multipleProducts: false };
  const cleaned = cleanObjectFinderMask(finderAlpha, input.width, input.height, input.rgba, { alreadyStripped: true });
  const multipleProducts = hasSimilarSeparateProducts(cleaned, input.width, input.height);
  return { choice: 'finder', alpha: cleaned, decisiveness, multipleProducts };
}

/**
 * Pure choice between the quick cutout and the on-device object finder:
 * - A real person keeps the portrait hair outline unless the quick way refused or asked on a minor figure.
 * - Where the quick way refused (or returned contrast-only without a face, which background replacement refuses),
 *   take the finder whenever it is sane and sure enough.
 * - Where both answered, take the finder only when it is sure and they clearly disagree (low IoU or quick keeps a
 *   large extra piece of shadow/wall); otherwise keep quick for its finer edge.
 */
export function chooseSubjectObjectCutout(
  quick: SubjectQuickCutoutCandidate | null,
  finder: SubjectFinderCutoutCandidate | null,
): SubjectObjectCutoutChoice {
  if (quick && quick.method === 'portrait' && quick.hasFace && !quick.ambiguousPortrait) return 'quick';

  const finderUsable = isFinderUsable(finder);
  if (!finderUsable) return quick ? 'quick' : 'none';

  if (!quick || quick.ambiguousPortrait || (quick.method === 'contrast' && !quick.hasFace)) return 'finder';
  if (quick.alpha.length !== finder!.alpha.length) return 'quick';

  let inter = 0, union = 0, quickOnly = 0;
  for (let i = 0; i < quick.alpha.length; i += 1) {
    const q = quick.alpha[i]! >= 128;
    const f = finder!.alpha[i]! >= 128;
    if (q && f) inter += 1;
    if (q || f) union += 1;
    if (q && !f) quickOnly += 1;
  }
  if (union === 0) return 'quick';
  const iou = inter / union;
  const quickOnlyShare = quickOnly / union;

  if (
    finder!.decisiveness >= OBJECT_CUTOUT_OVERRIDE_DECISIVENESS
    && (iou < OBJECT_CUTOUT_DISAGREE_MAX_IOU || quickOnlyShare > OBJECT_CUTOUT_QUICK_EXCESS_SHARE)
  ) {
    return 'finder';
  }
  return 'quick';
}

function isFinderUsable(finder: SubjectFinderCutoutCandidate | null): boolean {
  if (!finder || finder.alpha.length === 0 || finder.decisiveness < OBJECT_CUTOUT_REFUSAL_DECISIVENESS) return false;
  let on = 0;
  for (let i = 0; i < finder.alpha.length; i += 1) if (finder.alpha[i]! >= 128) on += 1;
  const coverage = on / finder.alpha.length;
  return coverage >= MIN_FINDER_COVERAGE && coverage <= MAX_FINDER_COVERAGE;
}

function labelMaskComponents(alpha: Uint8Array, width: number, height: number) {
  const scale = Math.min(1, SPECK_GRID_EDGE / Math.max(width, height));
  const gw = Math.max(1, Math.round(width * scale)), gh = Math.max(1, Math.round(height * scale));
  const binary = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / gh)) * width;
    for (let x = 0; x < gw; x += 1) {
      const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / gw));
      if (alpha[sy + sx]! >= 128) binary[y * gw + x] = 1;
    }
  }
  return { gw, gh, components: labelComponents(binary, gw, gh, 8).components };
}

/**
 * True when the finder's mask contains two or more separate solid objects of similar size.
 * Used only for singular product cut-out wishes ("cut out the product"), never "remove the background".
 */
export function hasSimilarSeparateProducts(alpha: Uint8Array, width: number, height: number): boolean {
  if (width < 4 || height < 4 || alpha.length !== width * height) return false;
  const { gw, gh, components } = labelMaskComponents(alpha, width, height);
  if (components.length < 2) return false;
  const areas = components.map(c => c.pixels).sort((a, b) => b - a);
  const largest = areas[0]!, second = areas[1]!;
  return second >= largest * OBJECT_CUTOUT_MULTIPLE_PRODUCT_RATIO && second >= gw * gh * 0.01;
}

/**
 * Removes distant microscopic specks and faint gray leftovers (< 128) far from solid foreground on the finder's
 * probability plane before decisiveness is scored, so distant reflections do not penalize a crisp foreground outline.
 */
export function stripDistantFinderLeftovers(alpha: Uint8Array, width: number, height: number): Uint8Array {
  if (width < 16 || height < 16 || alpha.length !== width * height) return alpha.slice();
  const out = alpha.slice();
  dropDistantTinySpecks(out, width, height);
  clearDistantFaintGray(out, width, height);
  return out;
}

/**
 * Cleans an object-finder probability plane at working size:
 * 1. Opens backdrop trapped inside a ring (e.g. a dark headband on textured cloth) when color, 3x3 covariance and
 *    texture match the exterior backdrop and a contrasting thin ring encloses it.
 * 2. Drops microscopic far-away detached solid specks (e.g. distant puddle reflections).
 * 3. Clears distant faint gray leftovers (< 128) beyond a narrow soft-edge collar without filling real gaps.
 */
export function cleanObjectFinderMask(
  alpha: Uint8Array,
  width: number,
  height: number,
  rgba: Uint8Array,
  options?: Readonly<{ alreadyStripped?: boolean }>,
): Uint8Array {
  if (width < 16 || height < 16 || alpha.length !== width * height || rgba.length !== width * height * 4) {
    return alpha.slice();
  }
  const out = alpha.slice();
  openRingBackdrops(out, width, height, rgba);
  if (!options?.alreadyStripped) {
    dropDistantTinySpecks(out, width, height);
    clearDistantFaintGray(out, width, height);
  }
  solidifyDeepInterior(out, width, height);
  return out;
}

/** Opens enclosed patches inside a ring whose color distribution and texture match the exterior backdrop. */
function openRingBackdrops(alpha: Uint8Array, width: number, height: number, rgba: Uint8Array): void {
  const scale = Math.min(1, RING_GRID_EDGE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const n = w * h;
  const smallRgba = new Uint8Array(n * 4);
  const smallAlpha = new Uint8Array(n);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / h)) * width;
    for (let x = 0; x < w; x += 1) {
      const si = sy + Math.min(width - 1, Math.floor(((x + 0.5) * width) / w));
      const di = y * w + x;
      smallAlpha[di] = alpha[si]!;
      smallRgba[di * 4] = rgba[si * 4]!;
      smallRgba[di * 4 + 1] = rgba[si * 4 + 1]!;
      smallRgba[di * 4 + 2] = rgba[si * 4 + 2]!;
      smallRgba[di * 4 + 3] = 255;
    }
  }

  const grad = new Float32Array(n);
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const gx = Math.max(
        Math.abs(smallRgba[(i + 1) * 4]! - smallRgba[(i - 1) * 4]!),
        Math.abs(smallRgba[(i + 1) * 4 + 1]! - smallRgba[(i - 1) * 4 + 1]!),
        Math.abs(smallRgba[(i + 1) * 4 + 2]! - smallRgba[(i - 1) * 4 + 2]!),
      );
      const gy = Math.max(
        Math.abs(smallRgba[(i + w) * 4]! - smallRgba[(i - w) * 4]!),
        Math.abs(smallRgba[(i + w) * 4 + 1]! - smallRgba[(i - w) * 4 + 1]!),
        Math.abs(smallRgba[(i + w) * 4 + 2]! - smallRgba[(i - w) * 4 + 2]!),
      );
      grad[i] = Math.hypot(gx, gy) * 0.5;
    }
  }

  let bgN = 0, mr = 0, mg = 0, mb = 0, bGrad = 0, fgN = 0;
  for (let y = 4; y < h - 4; y += 1) {
    for (let x = 4; x < w - 4; x += 1) {
      const i = y * w + x;
      if (smallAlpha[i]! >= 128) { fgN += 1; continue; }
      if (smallAlpha[i]! > 8 || smallAlpha[i - 4]! > 8 || smallAlpha[i + 4]! > 8 || smallAlpha[i - 4 * w]! > 8 || smallAlpha[i + 4 * w]! > 8) continue;
      mr += smallRgba[i * 4]!; mg += smallRgba[i * 4 + 1]!; mb += smallRgba[i * 4 + 2]!;
      bGrad += grad[i]!; bgN += 1;
    }
  }
  if (bgN < 100 || fgN < 100) return;
  mr /= bgN; mg /= bgN; mb /= bgN;
  const mGrad = bGrad / bgN;

  let crr = 0, crg = 0, crb = 0, cgg = 0, cgb = 0, cbb = 0;
  for (let y = 4; y < h - 4; y += 1) {
    for (let x = 4; x < w - 4; x += 1) {
      const i = y * w + x;
      if (smallAlpha[i]! > 8 || smallAlpha[i - 4]! > 8 || smallAlpha[i + 4]! > 8 || smallAlpha[i - 4 * w]! > 8 || smallAlpha[i + 4 * w]! > 8) continue;
      const dr = smallRgba[i * 4]! - mr, dg = smallRgba[i * 4 + 1]! - mg, db = smallRgba[i * 4 + 2]! - mb;
      crr += dr * dr; crg += dr * dg; crb += dr * db; cgg += dg * dg; cgb += dg * db; cbb += db * db;
    }
  }
  crr = crr / bgN + RING_COV_FLOOR; crg /= bgN; crb /= bgN;
  cgg = cgg / bgN + RING_COV_FLOOR; cgb /= bgN; cbb = cbb / bgN + RING_COV_FLOOR;

  const a00 = cgg * cbb - cgb * cgb;
  const a01 = crb * cgb - crg * cbb;
  const a02 = crg * cgb - crb * cgg;
  const a11 = crr * cbb - crb * crb;
  const a12 = crg * crb - crr * cgb;
  const a22 = crr * cgg - crg * crg;
  const det = crr * a00 + crg * a01 + crb * a02;
  if (!(det > 1e-6)) return;
  const i00 = a00 / det, i01 = a01 / det, i02 = a02 / det, i11 = a11 / det, i12 = a12 / det, i22 = a22 / det;
  const mahal2 = (r: number, g: number, b: number): number => {
    const dr = r - mr, dg = g - mg, db = b - mb;
    return dr * (i00 * dr + i01 * dg + i02 * db) + dg * (i01 * dr + i11 * dg + i12 * db) + db * (i02 * dr + i12 * dg + i22 * db);
  };

  const like = new Uint8Array(n);
  const limit2 = RING_MAHAL_LIMIT * RING_MAHAL_LIMIT;
  for (let y = 2; y < h - 2; y += 1) {
    for (let x = 2; x < w - 2; x += 1) {
      const i = y * w + x;
      if (smallAlpha[i]! >= 128 && mahal2(smallRgba[i * 4]!, smallRgba[i * 4 + 1]!, smallRgba[i * 4 + 2]!) <= limit2) {
        like[i] = 1;
      }
    }
  }
  const { components, labels } = labelComponents(like, w, h, 4);
  const reach = Math.round(Math.max(w, h) * 0.14);

  for (const comp of components) {
    if (comp.pixels < fgN * RING_MIN_SHARE || comp.pixels > fgN * RING_MAX_SHARE) continue;
    const { x: bx, y: by, width: bw, height: bh } = comp.box;
    if (bx < 4 || by < 4 || bx + bw > w - 4 || by + bh > h - 4) continue;
    let rim = 0, touchesOut = 0, thinRing = 0, pGrad = 0, pr = 0, pg = 0, pb = 0, ringM = 0, ringN = 0, ringContrast = 0;
    for (let y = by; y < by + bh; y += 1) {
      for (let x = bx; x < bx + bw; x += 1) {
        const i = y * w + x;
        if (labels[i] !== comp.id) continue;
        pr += smallRgba[i * 4]!; pg += smallRgba[i * 4 + 1]!; pb += smallRgba[i * 4 + 2]!; pGrad += grad[i]!;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const j = i + dy * w + dx;
          if (labels[j] === comp.id) continue;
          rim += 1;
          if (smallAlpha[j]! < 128) { touchesOut += 1; continue; }
          let maxM = 0, maxRgb = 0;
          for (let k = 1; k <= 6; k += 1) {
            const nx = x + dx * k, ny = y + dy * k;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) break;
            const q = ny * w + nx;
            if (smallAlpha[q]! < 128) break;
            const m = Math.sqrt(mahal2(smallRgba[q * 4]!, smallRgba[q * 4 + 1]!, smallRgba[q * 4 + 2]!));
            if (m > maxM) maxM = m;
            const dRgb = Math.hypot(smallRgba[q * 4]! - mr, smallRgba[q * 4 + 1]! - mg, smallRgba[q * 4 + 2]! - mb);
            if (dRgb > maxRgb) maxRgb = dRgb;
          }
          ringM += maxM; ringN += 1;
          if (maxRgb >= RING_MIN_CONTRAST_RGB) ringContrast += 1;
          for (let k = 2; k <= reach; k += 1) {
            const nx = x + dx * k, ny = y + dy * k;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) break;
            if (smallAlpha[ny * w + nx]! < 128) { thinRing += 1; break; }
          }
        }
      }
    }
    if (rim === 0 || touchesOut > rim * RING_MAX_OUTSIDE_SHARE) continue;
    const meanMahal = Math.sqrt(mahal2(pr / comp.pixels, pg / comp.pixels, pb / comp.pixels));
    const gradRatio = (pGrad / comp.pixels) / Math.max(0.5, mGrad);
    const avgRingM = ringN ? ringM / ringN : 0;
    const rectFill = comp.pixels / (bw * bh);
    if (
      meanMahal > RING_MEAN_MAHAL_LIMIT
      || avgRingM < RING_MIN_RIM_MAHAL
      || ringContrast < ringN * RING_MIN_CONTRAST_SHARE
      || thinRing < rim * RING_MIN_THIN_SHARE
      || gradRatio < RING_MIN_GRAD_RATIO
      || gradRatio > RING_MAX_GRAD_RATIO
      || rectFill > RING_MAX_RECT_FILL
    ) {
      continue;
    }
    applyRingOpeningToAlpha(alpha, width, height, rgba, labels, comp.id, comp.box, comp.pixels, w, h);
  }
}

/**
 * Closes tiny specular/fold islands enclosed inside an admitted ring opening and clears it from `alpha`
 * at working resolution with photo-fitted edge transitions.
 */
function applyRingOpeningToAlpha(
  alpha: Uint8Array,
  width: number,
  height: number,
  rgba: Uint8Array,
  labels: Int32Array,
  id: number,
  box: Readonly<{ x: number; y: number; width: number; height: number }>,
  compPixels: number,
  gridW: number,
  gridH: number,
): void {
  const pw = box.width + 2, ph = box.height + 2;
  const hole = new Uint8Array(pw * ph);
  for (let y = 0; y < box.height; y += 1) {
    for (let x = 0; x < box.width; x += 1) {
      if (labels[(box.y + y) * gridW + (box.x + x)] === id) hole[(y + 1) * pw + (x + 1)] = 1;
    }
  }
  const exterior = new Uint8Array(pw * ph);
  const queue = new Int32Array(pw * ph);
  let head = 0, tail = 1;
  exterior[0] = 1; queue[0] = 0;
  while (head < tail) {
    const u = queue[head++]!, ux = u % pw, uy = (u - ux) / pw;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nx = ux + dx, ny = uy + dy;
      if (nx < 0 || ny < 0 || nx >= pw || ny >= ph) continue;
      const v = ny * pw + nx;
      if (!exterior[v] && !hole[v]) { exterior[v] = 1; queue[tail++] = v; }
    }
  }
  const enclosed = new Uint8Array(pw * ph);
  for (let i = 0; i < enclosed.length; i += 1) if (!exterior[i] && !hole[i]) enclosed[i] = 1;
  const islands = labelComponents(enclosed, pw, ph, 4);
  const maxIsland = Math.max(12, Math.round(compPixels * RING_ISLAND_MAX_SHARE));
  for (const island of islands.components) {
    if (island.pixels > maxIsland) continue;
    for (let y = island.box.y; y < island.box.y + island.box.height; y += 1) {
      for (let x = island.box.x; x < island.box.x + island.box.width; x += 1) {
        if (islands.labels[y * pw + x] === island.id) hole[y * pw + x] = 1;
      }
    }
  }
  const sx = width / gridW, sy = height / gridH;
  const band = Math.max(2, Math.round(2 * Math.max(sx, sy)));
  const margin = band * 5;
  const x0 = Math.max(0, Math.floor(box.x * sx) - margin);
  const y0 = Math.max(0, Math.floor(box.y * sy) - margin);
  const x1 = Math.min(width, Math.ceil((box.x + box.width) * sx) + margin);
  const y1 = Math.min(height, Math.ceil((box.y + box.height) * sy) + margin);
  const cw = x1 - x0, ch = y1 - y0;
  if (cw < 4 || ch < 4) return;

  const dilated = hole.slice();
  for (let y = 1; y < ph - 1; y += 1) {
    for (let x = 1; x < pw - 1; x += 1) {
      const i = y * pw + x;
      if (hole[i]) dilated[i - 1] = dilated[i + 1] = dilated[i - pw] = dilated[i + pw] = 1;
    }
  }
  const product = new Float32Array(cw * ch).fill(1);
  const cropRgba = new Uint8Array(cw * ch * 4);
  for (let y = 0; y < ch; y += 1) {
    const srcRow = ((y0 + y) * width + x0) * 4;
    cropRgba.set(rgba.subarray(srcRow, srcRow + cw * 4), y * cw * 4);
    const hy = Math.floor(((y0 + y + 0.5) / sy)) - box.y + 1;
    if (hy < 0 || hy >= ph) continue;
    for (let x = 0; x < cw; x += 1) {
      const hx = Math.floor(((x0 + x + 0.5) / sx)) - box.x + 1;
      if (hx >= 0 && hx < pw && dilated[hy * pw + hx]) product[y * cw + x] = 0;
    }
  }
  const blurRadius = Math.max(1, band >> 1);
  const blurred = boxBlurSeparable(boxBlurSeparable(product, cw, ch, blurRadius), cw, ch, blurRadius);
  const fitted = fitObjectEdgeToPhoto(blurred, { width: cw, height: ch, data: cropRgba }, band);
  for (let y = 0; y < ch; y += 1) {
    const dstRow = (y0 + y) * width + x0;
    for (let x = 0; x < cw; x += 1) {
      const kept = Math.round(fitted[y * cw + x]! * 255);
      if (kept < alpha[dstRow + x]!) alpha[dstRow + x] = kept;
    }
  }
}

/** Drops microscopic solid specks (< 0.4% of the largest piece) that sit far from every kept piece. */
function dropDistantTinySpecks(alpha: Uint8Array, width: number, height: number): void {
  const { gw, gh, components } = labelMaskComponents(alpha, width, height);
  if (components.length <= 1) return;
  let largest = 0;
  for (const comp of components) if (comp.pixels > largest) largest = comp.pixels;
  const minKeep = Math.max(1, largest * TINY_SPECK_MAX_RATIO);
  const kept = components.filter(comp => comp.pixels >= minKeep);
  const gap = Math.max(4, Math.round(Math.min(gw, gh) * TINY_SPECK_GAP_SHARE));
  const boxGap = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): number => {
    const dx = Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width));
    const dy = Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height));
    return Math.hypot(dx, dy);
  };
  const sx = width / gw, sy = height / gh;
  for (const comp of components) {
    if (comp.pixels >= minKeep) continue;
    if (kept.some(other => boxGap(comp.box, other.box) <= gap)) continue;
    const x0 = Math.max(0, Math.floor((comp.box.x - 2) * sx));
    const y0 = Math.max(0, Math.floor((comp.box.y - 2) * sy));
    const x1 = Math.min(width, Math.ceil((comp.box.x + comp.box.width + 2) * sx));
    const y1 = Math.min(height, Math.ceil((comp.box.y + comp.box.height + 2) * sy));
    for (let y = y0; y < y1; y += 1) alpha.fill(0, y * width + x0, y * width + x1);
  }
}

/**
 * Removes faint gray leftovers (< 128) far from solid (>= 128) foreground while keeping a smooth soft-edge collar
 * and leaving every open gap untouched.
 */
function clearDistantFaintGray(alpha: Uint8Array, width: number, height: number): void {
  const n = width * height;
  const sites = new Uint8Array(n);
  let hasSolid = false;
  for (let i = 0; i < n; i += 1) {
    if (alpha[i]! >= 128) { sites[i] = 1; hasSolid = true; }
  }
  if (!hasSolid) return;
  const radius = Math.max(4, Math.round(Math.min(width, height) * 0.01));
  const dist2 = squaredDistanceTransformInto(sites, width, height, new Int32Array(n));
  const half = Math.max(1, radius >> 1);
  const half2 = half * half;
  const radius2 = radius * radius;
  const span = Math.max(1, radius - half);
  for (let i = 0; i < n; i += 1) {
    const a = alpha[i]!;
    if (a >= 128 || a === 0) continue;
    const d2 = dist2[i]!;
    if (d2 >= radius2) alpha[i] = 0;
    else if (d2 > half2) alpha[i] = Math.round(a * Math.max(0, 1 - (Math.sqrt(d2) - half) / span));
  }
}

/**
 * Brings soft interior dips (>= 128, far from any background or opening pixel < 128) cleanly to 255 while keeping
 * the soft-edge collar untouched, so full-size GPU edge refinement never erodes interior highlights into holes.
 */
function solidifyDeepInterior(alpha: Uint8Array, width: number, height: number): void {
  const n = width * height;
  const bgSites = new Uint8Array(n);
  let hasBg = false;
  for (let i = 0; i < n; i += 1) {
    if (alpha[i]! < 128) { bgSites[i] = 1; hasBg = true; }
  }
  if (!hasBg) return;
  const radius = Math.max(4, Math.round(Math.min(width, height) * 0.01));
  const dist2 = squaredDistanceTransformInto(bgSites, width, height, new Int32Array(n));
  const half = Math.max(1, radius >> 1);
  const half2 = half * half;
  const radius2 = radius * radius;
  const span = Math.max(1, radius - half);
  for (let i = 0; i < n; i += 1) {
    const a = alpha[i]!;
    if (a < 128 || a === 255) continue;
    const d2 = dist2[i]!;
    if (d2 >= radius2) alpha[i] = 255;
    else if (d2 > half2) alpha[i] = Math.min(255, Math.round(a + (255 - a) * Math.min(1, (Math.sqrt(d2) - half) / span)));
  }
}
