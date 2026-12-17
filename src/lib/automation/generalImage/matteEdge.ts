import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { sliceDestinationRoi } from './detailTransfer';
import type { LayerEdgeReplay, PixelRect, Raster, ResolvedMatte, Rgb, RgbCrop, StandardLayerEdgeReplay } from './layerProgramTypes';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Types and Contour Helpers               — Search radii, the MatteEdge result and the tests that find and widen the matte contour.
//   2. Edge Estimate and Composite             — estimateMatteEdge fits mixed pixels to a two-sided colour line; compositeMatteEdge swaps their foreground.
//   3. Silhouette Refinement                   — Backdrop endpoint search and refineSilhouette, which corrects only pixels with two-sided photo evidence.
//   4. Edge Replay                             — Copies of retained replay data and the native-size replay, whole or by tile.
//   5. Decontamination Types and Colour Tables — Options, counters, result and the exact sRGB and linear lookups.
//   6. Distance Transform                      — Scratch buffers and the exact nearest-seed Euclidean transform.
//   7. Rim Decontamination                     — Border disk check, clean colour sampling and decontaminateMatteRim.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ────────────────────────────────────────────────────────────────────────────

// ── 1. Types and Contour Helpers ────────────────────────────────────────────

const EDGE_RADIUS = 2;
const SAMPLE_RADIUS = 5;
const MIN_SEPARATION_SQUARED = 0.0025;

export interface MatteEdge {
  /** Fraction of the edited surface in the original photograph. */
  readonly fraction: Uint8Array;
  /** Photo with the recovered straight foreground in place of mixed pixels. */
  readonly foreground: RgbCrop;
  /** Marks pixels whose original colour contains a separable background contribution. */
  readonly separated: Uint8Array;
  /** A validated fit, including pure foreground and background. */
  readonly fitted: Uint8Array;
}

function nearOpposite(alpha: Uint8Array, width: number, height: number, x: number, y: number, radius: number): boolean {
  const side = alpha[y * width + x]! >= 128;
  const left = Math.max(0, x - radius), right = Math.min(width - 1, x + radius);
  const top = Math.max(0, y - radius), bottom = Math.min(height - 1, y + radius);
  const upper = top * width, lower = bottom * width, row = y * width;
  return (alpha[row + left]! >= 128) !== side || (alpha[row + right]! >= 128) !== side
    || (alpha[upper + x]! >= 128) !== side || (alpha[lower + x]! >= 128) !== side
    || (alpha[upper + left]! >= 128) !== side || (alpha[upper + right]! >= 128) !== side
    || (alpha[lower + left]! >= 128) !== side || (alpha[lower + right]! >= 128) !== side;
}

function alongInterior(alpha: Uint8Array, width: number, height: number, x: number, y: number, value: number): boolean {
  const i = y * width + x;
  return (x > 0 && x + 1 < width && alpha[i - 1] === value && alpha[i + 1] === value)
    || (y > 0 && y + 1 < height && alpha[i - width] === value && alpha[i + width] === value)
    || (x > 0 && x + 1 < width && y > 0 && y + 1 < height && (
      (alpha[i - width - 1] === value && alpha[i + width + 1] === value)
      || (alpha[i - width + 1] === value && alpha[i + width - 1] === value)
    ));
}

function markContour(alpha: Uint8Array, width: number, height: number, radius = EDGE_RADIUS): Uint8Array {
  const result = new Uint8Array(alpha.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const side = alpha[i]! >= 128;
      if ((x + 1 === width || (alpha[i + 1]! >= 128) === side)
        && (y + 1 === height || (alpha[i + width]! >= 128) === side)) continue;
      const left = Math.max(0, x - radius);
      const right = Math.min(width - 1, x + radius);
      for (let yy = Math.max(0, y - radius); yy <= Math.min(height - 1, y + radius); yy++) {
        result.fill(1, yy * width + left, yy * width + right + 1);
      }
    }
  }
  return result;
}

// ── 2. Edge Estimate and Composite ──────────────────────────────────────────

/**
 * Fits the photo pixel to the line between nearby opaque samples on the two sides of
 * the matte. Ambiguous colours retain the supplied matte. Searching a fixed window
 * only in the band keeps the work bounded even on a native-size crop.
 */
export function estimateMatteEdge(
  crop: RgbCrop,
  alpha: Uint8Array,
  outerBand: Uint8Array,
  allowOuter: boolean,
  preserveSoftWeights = false,
): MatteEdge {
  const { width, height, data } = crop;
  const fraction = alpha.slice();
  const fitted = markContour(alpha, width, height);
  const separated = new Uint8Array(alpha.length);
  let foreground = data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!fitted[i]) continue;
      fitted[i] = 0;
      const prior = alpha[i]!;
      if (!prior && (!allowOuter || !outerBand[i])) continue;
      if (preserveSoftWeights && prior > 0 && prior < 255) continue;
      const p = i * 4;
      if (data[p + 3] !== 255) continue;

      let front = -1, back = -1;
      let frontDistance = Infinity, backDistance = Infinity;
      let narrowFront = -1, narrowBack = -1;
      let narrowFrontDistance = Infinity, narrowBackDistance = Infinity;
      for (let yy = Math.max(0, y - SAMPLE_RADIUS); yy <= Math.min(height - 1, y + SAMPLE_RADIUS); yy++) {
        for (let xx = Math.max(0, x - SAMPLE_RADIUS); xx <= Math.min(width - 1, x + SAMPLE_RADIUS); xx++) {
          const j = yy * width + xx;
          const a = alpha[j]!;
          const distance = (x - xx) ** 2 + (y - yy) ** 2;
          if (distance <= EDGE_RADIUS ** 2 || data[j * 4 + 3] !== 255) continue;
          if (a === 255 && distance < frontDistance) {
            if (!nearOpposite(alpha, width, height, xx, yy, 1)) {
              front = j * 4;
              frontDistance = distance;
            } else if (distance < narrowFrontDistance && alongInterior(alpha, width, height, xx, yy, 255)) {
              narrowFront = j * 4;
              narrowFrontDistance = distance;
            }
          } else if (a === 0 && distance < backDistance) {
            if (!nearOpposite(alpha, width, height, xx, yy, 1)) {
              back = j * 4;
              backDistance = distance;
            } else if (distance < narrowBackDistance && alongInterior(alpha, width, height, xx, yy, 0)) {
              narrowBack = j * 4;
              narrowBackDistance = distance;
            }
          }
        }
      }
      // A narrow slot can have a stable colour along its length without a 3×3 interior.
      if (front < 0) front = narrowFront;
      if (back < 0) back = narrowBack;
      if (front < 0 || back < 0) continue;
      const br = SRGB8_TO_LINEAR[data[back]!]!, bg = SRGB8_TO_LINEAR[data[back + 1]!]!, bb = SRGB8_TO_LINEAR[data[back + 2]!]!;
      const dr = SRGB8_TO_LINEAR[data[front]!]! - br;
      const dg = SRGB8_TO_LINEAR[data[front + 1]!]! - bg;
      const db = SRGB8_TO_LINEAR[data[front + 2]!]! - bb;
      const separation = dr * dr + dg * dg + db * db;
      if (separation < MIN_SEPARATION_SQUARED) continue;
      const cr = SRGB8_TO_LINEAR[data[p]!]! - br;
      const cg = SRGB8_TO_LINEAR[data[p + 1]!]! - bg;
      const cb = SRGB8_TO_LINEAR[data[p + 2]!]! - bb;
      const fit = (cr * dr + cg * dg + cb * db) / separation;
      const projected = Math.min(1, Math.max(0, fit));
      const er = cr - projected * dr, eg = cg - projected * dg, eb = cb - projected * db;
      // Bound perpendicular error and extrapolation so unrelated texture cannot open the matte.
      if (er * er + eg * eg + eb * eb > Math.min(0.0016, separation * 0.04)) continue;
      if (fit < -0.08 || fit > 1.08) continue;
      // A darkening along the backdrop's own chromaticity also fits a cast shadow.
      // Outside the segment, the photo alone cannot distinguish it from the subject.
      if (!prior && dr + dg + db < 0) {
        const backdropPower = br * br + bg * bg + bb * bb;
        const crossRG = dr * bg - dg * br, crossRB = dr * bb - db * br, crossGB = dg * bb - db * bg;
        if (crossRG ** 2 + crossRB ** 2 + crossGB ** 2 <= backdropPower * separation * 0.015) continue;
      }
      fitted[i] = 1;
      // Treat near-endpoint matches as pure to avoid writing sensor and quantization noise into the surround.
      const amount = projected < 0.025 ? 0 : projected > 0.975 ? 1 : projected;
      fraction[i] = prior === 0 && amount === 1 ? 0 : Math.round(amount * 255);
      if (amount === 0 || amount === 1) continue;

      if (foreground === data) foreground = data.slice();
      separated[i] = 1;
      // Assign the fit residual to both endpoints with the minimum squared colour correction.
      // This retains local texture without dividing by a near-zero coverage.
      const residualGain = amount / (amount * amount + (1 - amount) ** 2);
      foreground[p] = encodeLinear(br + dr + residualGain * er);
      foreground[p + 1] = encodeLinear(bg + dg + residualGain * eg);
      foreground[p + 2] = encodeLinear(bb + db + residualGain * eb);
    }
  }
  return { fraction, foreground: { ...crop, data: foreground }, separated, fitted };
}

/**
 * Replaces the foreground contribution in a mixed pixel. The original background,
 * including any fit residual, remains in the photo. A clear replacement removes
 * only the edited fraction and returns straight RGB for the remaining alpha.
 */
export function compositeMatteEdge(
  original: Uint8Array, foreground: Uint8Array, edited: Uint8Array, out: Uint8Array, offset: number, weight: number, editedOffset = offset, outOffset = editedOffset,
): void {
  const editedAlpha = edited[editedOffset + 3]! / 255;
  const alpha = 1 - weight * (1 - editedAlpha);
  out[outOffset + 3] = Math.round(alpha * 255);
  for (let channel = 0; channel < 3; channel++) {
    const p = offset + channel;
    out[outOffset + channel] = encodeLinear((
      SRGB8_TO_LINEAR[original[p]!]!
      + weight * (editedAlpha * SRGB8_TO_LINEAR[edited[editedOffset + channel]!]! - SRGB8_TO_LINEAR[foreground[p]!]!)
    ) / alpha);
  }
}

// ── 3. Silhouette Refinement ────────────────────────────────────────────────

const EDGE_DIRECTIONS = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;

function neutralBackdropContinues(
  crop: PixelRect, data: Uint8Array, alpha: Uint8Array, sample: number, dx: number, dy: number,
  sourceOffset: (x: number, y: number) => number,
): boolean {
  const { width, height } = crop;
  const sx = sample % width, sy = Math.floor(sample / width);
  const x = sx + dx, y = sy + dy;
  if (x < 0 || x >= width || y < 0 || y >= height) return false;
  const i = y * width + x, next = sourceOffset(x, y);
  if (alpha[i]! < 250 || data[next + 3] !== 255) return false;
  const p = sourceOffset(sx, sy);
  const r = data[p]!, g = data[p + 1]!, b = data[p + 2]!;
  return Math.max(r, g, b) - Math.min(r, g, b) <= 12
    && Math.abs(r - data[next]!) <= 10 && Math.abs(g - data[next + 1]!) <= 10 && Math.abs(b - data[next + 2]!) <= 10;
}

/** Finds an endpoint beyond the uncertain strip using consecutive core samples on the same ray. */
function backdropEndpoint(
  crop: PixelRect, data: Uint8Array, alpha: Uint8Array, x: number, y: number, dx: number, dy: number,
  foreground: boolean, distance: number, depth: number, origin: number, stride: number,
): number {
  let run = 0;
  for (let step = 1; step <= distance; step++) {
    const xx = x + dx * step, yy = y + dy * step;
    if (xx < 0 || xx >= crop.width || yy < 0 || yy >= crop.height) break;
    const i = yy * crop.width + xx;
    const solid = foreground ? alpha[i]! <= 5 : alpha[i]! >= 250;
    run = solid && data[origin + (yy * stride + xx) * 4 + 3] === 255 ? run + 1 : 0;
    if (run >= depth) return i;
  }
  return -1;
}

/** The native 50% contour may move within one working pixel of the approved contour. */
export const SILHOUETTE_CONTOUR_TOLERANCE = 1;

export interface ApprovedSilhouette {
  readonly coverage: Uint16Array;
  readonly roi: PixelRect;
  readonly size: Readonly<{ width: number; height: number }>;
}

/**
 * Correct only pixels with two-sided photo evidence inside the edit matte.
 * The caller supplies the ordinary output, so any rejected fit is byte-exact.
 */
export function refineSilhouette(
  source: Raster, roi: PixelRect, alpha: Uint8Array, destination: Raster, backdrop: Rgb | null, softness: number,
  protection: ReturnType<NonNullable<ResolvedMatte['silhouetteProtection']>>,
  approved?: ApprovedSilhouette, permission?: Uint8Array,
): Uint16Array | null {
  const { width, height } = roi;
  const { data } = source;
  const origin = source.width === width && source.height === height ? 0 : (roi.y * source.width + roi.x) * 4;
  const sourceOffset = (x: number, y: number) => origin + (y * source.width + x) * 4;
  const sampleOffset = (i: number) => sourceOffset(i % width, Math.floor(i / width));
  let coverageMap = null as Uint16Array | null;
  if (!approved) {
    coverageMap = new Uint16Array(alpha.length);
    if (backdrop) {
      for (let i = 0; i < alpha.length; i++) coverageMap[i] = 255 - alpha[i]!;
    } else {
      const dd = destination.data;
      for (let y = 0, i = 0; y < height; y++) {
        let d = ((roi.y + y) * destination.width + roi.x) * 4 + 3;
        for (let x = 0; x < width; x++, i++, d += 4) coverageMap[i] = dd[d]!;
      }
    }
  }
  const target = backdrop?.map(value => SRGB8_TO_LINEAR[value]!) ?? [0, 0, 0];
  const backdropPixel = backdrop ? [...backdrop, 255] : [0, 0, 0, 0];
  const sx = approved ? approved.size.width / destination.width : 1;
  const sy = approved ? approved.size.height / destination.height : 1;
  const scale = Math.max(1, Math.min(12, Math.max(1 / sx, 1 / sy)));
  const contour = approved ? null : markContour(alpha, width, height, 3);
  const distance = Math.ceil(7 * scale);
  const depth = Math.max(2, Math.ceil(scale));
  const workX = approved ? Int32Array.from({ length: width }, (_, x) =>
    Math.floor((roi.x + x + 0.5) * sx) - approved.roi.x) : null;
  const fronts = new Int32Array(EDGE_DIRECTIONS.length * 2);
  const backs = new Int32Array(fronts.length);
  const separations = new Float64Array(fronts.length);
  for (let y = 0; y < height; y++) {
    const wy = approved ? Math.floor((roi.y + y + 0.5) * sy) - approved.roi.y : 0;
    const approvedWidth = approved?.roi.width ?? 0;
    const destRow = (roi.y + y) * destination.width + roi.x;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!approved && !protection?.[i] && !contour![i]) continue;
      const p = sourceOffset(x, y), dest = (destRow + x) * 4;
      if (protection?.[i]) {
        for (let channel = 0; channel < 4; channel++) destination.data[dest + channel] = data[p + channel]!;
        continue;
      }
      // An opaque retained rim can have the same colour as the backdrop. Keep those bytes.
      if (alpha[i]! < 16 || data[p + 3] !== 255 || (permission && permission[destRow + x] !== 255)) continue;
      if (destination.data[dest + 3] === 255 && destination.data[dest] === data[p]
        && destination.data[dest + 1] === data[p + 1] && destination.data[dest + 2] === data[p + 2]) continue;
      let approvedValue = 0, nearApprovedContour = false;
      if (approved) {
        const wx = workX![x]!;
        if (wx < 0 || wx >= approvedWidth || wy < 0 || wy >= approved.roi.height) continue;
        approvedValue = approved.coverage[wy * approvedWidth + wx]!;
        if (!(approvedValue & 256)) continue;
        const radius = SILHOUETTE_CONTOUR_TOLERANCE;
        for (let yy = Math.max(0, wy - radius); yy <= Math.min(approved.roi.height - 1, wy + radius); yy++) {
          for (let xx = Math.max(0, wx - radius); xx <= Math.min(approvedWidth - 1, wx + radius); xx++) {
            const value = approved.coverage[yy * approvedWidth + xx]!;
            if (((value & 255) >= 128) !== ((approvedValue & 255) >= 128)) nearApprovedContour = true;
          }
        }
      } else if (!contour?.[i]) continue;
      const prior = 1 - alpha[i]! / 255;
      let coverage = prior;
      let front = -1, back = -1;
      let useCoreColour = false;
      let chromaPullBeta = 0;
      {
        const r = SRGB8_TO_LINEAR[data[p]!]!, g = SRGB8_TO_LINEAR[data[p + 1]!]!, b = SRGB8_TO_LINEAR[data[p + 2]!]!;
        let strongest = MIN_SEPARATION_SQUARED;
        let best = Infinity;
        for (let direction = 0; direction < fronts.length; direction++) {
          const [ux, uy] = EDGE_DIRECTIONS[direction >> 1]!;
          const sign = direction % 2 ? 1 : -1;
          const dx = ux * sign, dy = uy * sign;
          const frontIndex = backdropEndpoint(roi, data, alpha, x, y, dx, dy, true, distance, depth, origin, source.width);
          const backIndex = frontIndex < 0 ? -1 : backdropEndpoint(roi, data, alpha, x, y, -dx, -dy, false, distance, depth, origin, source.width);
          fronts[direction] = frontIndex;
          backs[direction] = backIndex;
          const f = frontIndex < 0 ? -1 : sampleOffset(frontIndex);
          const s = backIndex < 0 ? -1 : sampleOffset(backIndex);
          separations[direction] = s < 0 ? 0
            : (SRGB8_TO_LINEAR[data[f]!]! - SRGB8_TO_LINEAR[data[s]!]!) ** 2
            + (SRGB8_TO_LINEAR[data[f + 1]!]! - SRGB8_TO_LINEAR[data[s + 1]!]!) ** 2
            + (SRGB8_TO_LINEAR[data[f + 2]!]! - SRGB8_TO_LINEAR[data[s + 2]!]!) ** 2;
          strongest = Math.max(strongest, separations[direction]!);
        }
        // A ray running along the rim can bracket two almost identical spill colours. Prefer
        // rays that actually separate the two surfaces over a low-residual fit to the spill.
        const minimumContrast = Math.max(MIN_SEPARATION_SQUARED, strongest / 4);
        for (let direction = 0; direction < fronts.length; direction++) {
          const contrast = separations[direction]!;
          if (contrast < minimumContrast) continue;
          const frontIndex = fronts[direction]!, backIndex = backs[direction]!;
          const f = sampleOffset(frontIndex), s = sampleOffset(backIndex);
          const br = SRGB8_TO_LINEAR[data[s]!]!, bg = SRGB8_TO_LINEAR[data[s + 1]!]!, bb = SRGB8_TO_LINEAR[data[s + 2]!]!;
          const fr = SRGB8_TO_LINEAR[data[f]!]!, fg = SRGB8_TO_LINEAR[data[f + 1]!]!, fb = SRGB8_TO_LINEAR[data[f + 2]!]!;
          const dr = fr - br, dg = fg - bg, db = fb - bb;
          const cr = r - br, cg = g - bg, cb = b - bb;
          const backdropError = cr ** 2 + cg ** 2 + cb ** 2;
          const fit = (cr * dr + cg * dg + cb * db) / contrast;
          const projected = Math.max(0, Math.min(1, fit));
          const error = (cr - projected * dr) ** 2 + (cg - projected * dg) ** 2 + (cb - projected * db) ** 2;
          const offLine = fit < -0.08 || fit > 1.08 || error > Math.min(0.003, contrast * 0.035);
          let a = projected;
          let rayChromaBeta = 0;
          if (offLine) {
            // JPEG chroma can ring farther than luminance. Check 4:2:0 chroma bleed along the
            // zero-luma chroma axis first, then fall back to neutral-anchored luma recovery.
            if (backdropError <= Math.min(0.012, contrast * 0.035)) a = 0;
            else {
              const lumaDirection = 0.2126 * dr + 0.7152 * dg + 0.0722 * db;
              const yF = 0.2126 * fr + 0.7152 * fg + 0.0722 * fb;
              const yB = 0.2126 * br + 0.7152 * bg + 0.0722 * bb;
              const yI = 0.2126 * r + 0.7152 * g + 0.0722 * b;
              const dcr = (fr - yF) - (br - yB), dcg = (fg - yF) - (bg - yB), dcb = (fb - yF) - (bb - yB);
              const cSep = dcr * dcr + dcg * dcg + dcb * dcb;
              let matchedChromaBleed = false;
              if (cSep >= MIN_SEPARATION_SQUARED && Math.abs(lumaDirection) >= 0.08) {
                const lumaFit = (yI - yB) / lumaDirection;
                if (lumaFit >= -0.08 && lumaFit <= 1.08) {
                  const aLuma = Math.max(0, Math.min(1, lumaFit));
                  const cir = (r - yI) - (fr - yF), cig = (g - yI) - (fg - yF), cib = (b - yI) - (fb - yF);
                  const beta = (cir * -dcr + cig * -dcg + cib * -dcb) / cSep;
                  const betaClamped = Math.max(0, Math.min(1, beta));
                  const cPerp = Math.hypot(cir + betaClamped * dcr, cig + betaClamped * dcg, cib + betaClamped * dcb);
                  const betaExcess = beta - (1 - aLuma);
                  if (beta <= 0.90 && betaExcess >= 0.08 && cPerp <= Math.min(0.035, 0.35 * Math.sqrt(cSep))) {
                    a = aLuma;
                    rayChromaBeta = Math.min(0.85, betaExcess);
                    matchedChromaBleed = true;
                  }
                }
              }
              if (!matchedChromaBleed) {
                const [ux, uy] = EDGE_DIRECTIONS[direction >> 1]!;
                const sign = direction % 2 ? 1 : -1;
                if (Math.abs(lumaDirection) < 0.08 || !neutralBackdropContinues(roi, data, alpha, backIndex, -ux * sign, -uy * sign, sourceOffset)) continue;
                const lumaFit = (0.2126 * cr + 0.7152 * cg + 0.0722 * cb) / lumaDirection;
                if (lumaFit < -0.12 || lumaFit > 0.65) continue;
                a = Math.max(0, lumaFit);
              }
            }
          }
          // A neutral cast shadow can fit the same colour line on an otherwise solid background.
          // Do not import it from an area already classified as pure backdrop.
          if (prior === 0 && a > 0.02 && dr + dg + db < 0
            && (dr * bg - dg * br) ** 2 + (dr * bb - db * br) ** 2 + (dg * bb - db * bg) ** 2
              <= (br ** 2 + bg ** 2 + bb ** 2) * contrast * 0.015) continue;
          const span = Math.abs(frontIndex % width - backIndex % width) + Math.abs(Math.floor(frontIndex / width) - Math.floor(backIndex / width));
          const score = error + (offLine ? 0.004 : 0) + 0.0005 * (a - prior) ** 2 + 0.0001 * span / distance;
          if (score >= best) continue;
          best = score;
          coverage = a < 0.015 ? 0 : a > 0.985 ? 1 : a;
          front = f;
          back = s;
          useCoreColour = offLine && rayChromaBeta === 0;
          chromaPullBeta = rayChromaBeta;
        }
      }
      if (front < 0) continue;
      const shaped = coverage === 0 || coverage === 1 || softness === 1 ? coverage
        : softness === 0 ? Number(coverage >= 0.5) : Math.max(0, Math.min(1, 0.5 + (coverage - 0.5) / softness));
      let finalAlpha = Math.round(shaped * 255);
      const approvedSubject = (approvedValue & 255) >= 128;
      if (approved && !nearApprovedContour && (finalAlpha >= 128) !== approvedSubject) {
        finalAlpha = approvedSubject ? 128 : 127;
      }
      if (coverageMap) coverageMap[i] = finalAlpha | 256;
      if (finalAlpha === 0) {
        destination.data.set(backdropPixel, dest);
        continue;
      }
      const a = finalAlpha / 255;
      destination.data[dest + 3] = backdrop ? 255 : finalAlpha;
      const yFront = chromaPullBeta > 0
        ? 0.2126 * SRGB8_TO_LINEAR[data[front]!]! + 0.7152 * SRGB8_TO_LINEAR[data[front + 1]!]! + 0.0722 * SRGB8_TO_LINEAR[data[front + 2]!]!
        : 0;
      const yBack = chromaPullBeta > 0
        ? 0.2126 * SRGB8_TO_LINEAR[data[back]!]! + 0.7152 * SRGB8_TO_LINEAR[data[back + 1]!]! + 0.0722 * SRGB8_TO_LINEAR[data[back + 2]!]!
        : 0;
      for (let c = 0; c < 3; c++) {
        const observed = SRGB8_TO_LINEAR[data[p + c]!]!;
        let straight = observed;
        const f = SRGB8_TO_LINEAR[data[front + c]!]!, s = SRGB8_TO_LINEAR[data[back + c]!]!;
        if (chromaPullBeta > 0) {
          const dc = (f - yFront) - (s - yBack);
          const unbled = Math.max(0, Math.min(1, observed + chromaPullBeta * dc));
          if (coverage > 0 && coverage < 1) {
            const residual = unbled - coverage * f - (1 - coverage) * s;
            straight = Math.max(0, Math.min(1, f + coverage * residual / (coverage ** 2 + 0.01 * (1 - coverage) ** 2)));
          } else {
            straight = unbled;
          }
        } else if (coverage > 0 && coverage < 1) {
          // Solve I = aF + (1-a)B with a foreground prior at low coverage to limit noise amplification.
          const residual = observed - coverage * f - (1 - coverage) * s;
          straight = useCoreColour ? f
            : Math.max(0, Math.min(1, f + coverage * residual / (coverage ** 2 + 0.01 * (1 - coverage) ** 2)));
        }
        destination.data[dest + c] = encodeLinearFast(backdrop ? a * straight + (1 - a) * target[c]! : straight);
      }
    }
  }
  return coverageMap;
}

// ── 4. Edge Replay ──────────────────────────────────────────────────────────

export function copyLayerEdgeReplay(replay: LayerEdgeReplay): LayerEdgeReplay {
  if (replay.kind === 'studio-shadow') return { ...replay, source: structuredClone(replay.source) };
  if (replay.kind === 'silhouette') {
    const { fallback } = replay;
    return { ...replay, backdrop: replay.backdrop ? [...replay.backdrop] : null,
      alpha: replay.alpha.slice(), coverage: replay.coverage.slice(), fallback: {
        patch: { ...fallback.patch, data: fallback.patch.data.slice() }, alpha: fallback.alpha.slice(),
        replay: fallback.replay ? copyStandardLayerEdgeReplay(fallback.replay) : undefined,
      } };
  }
  return copyStandardLayerEdgeReplay(replay);
}

function copyStandardLayerEdgeReplay(replay: StandardLayerEdgeReplay): StandardLayerEdgeReplay {
  if (replay.kind === 'background') return { ...replay, source: structuredClone(replay.source) };
  if (replay.kind === 'seam') return { ...replay, continuation: structuredClone(replay.continuation) };
  if (replay.kind === 'rail') return { ...replay, extrusion: structuredClone(replay.extrusion), excluded: replay.excluded.slice() };
  if (replay.kind === 'smooth-surface') return { ...replay, witness: structuredClone(replay.witness) };
  if (replay.kind === 'recolor') return { ...replay, allowed: replay.allowed.slice() };
  if (replay.kind === 'ground-ratio') return { ...replay, ratio: replay.ratio.slice(), ...(replay.offset ? { offset: replay.offset.slice() } : {}) };
  if (replay.kind === 'surface-asset') {
    return {
      ...replay,
      asset: { ...replay.asset, data: replay.asset.data.slice() },
      ...(replay.box ? { box: { ...replay.box } } : {}),
      ...(replay.markReplace ? {
        markReplace: {
          ...replay.markReplace,
          ...(replay.markReplace.shadeRange ? { shadeRange: [...replay.markReplace.shadeRange] as readonly [number, number] } : {}),
        },
      } : {}),
    };
  }
  if (replay.kind === 'flat-asset') {
    return {
      ...replay,
      asset: { ...replay.asset, data: replay.asset.data.slice() },
      ...(replay.box ? { box: { ...replay.box } } : {}),
    };
  }
  if (replay.kind === 'match-ring' || replay.kind === 'device-donor' || replay.kind === 'compression-repair') return { ...replay };
  if (replay.kind === 'guided-patch') {
    return { ...replay, hole: replay.hole.slice(), excluded: { rect: { ...replay.excluded.rect }, mask: replay.excluded.mask.slice() } };
  }
  if (replay.kind === 'component-local') {
    return { ...replay, excluded: { rect: { ...replay.excluded.rect }, mask: replay.excluded.mask.slice() },
      ...(replay.declined ? { declined: copyStandardLayerEdgeReplay(replay.declined) } : {}),
      ...(replay.donorRegion ? { donorRegion: replay.donorRegion.slice() } : {}) };
  }
  return {
    ...replay,
    matte: { ...replay.matte, alpha: replay.matte.alpha.slice(), band: replay.matte.band.slice() },
    patch: { ...replay.patch, data: replay.patch.data.slice() },
    ...(replay.fallback ? { fallback: { ...replay.fallback, data: replay.fallback.data.slice() } } : {}),
    ...(replay.solverAlpha ? { solverAlpha: replay.solverAlpha.slice() } : {}),
  };
}

/** Replay only the tiles that can contain a fitted edge, including its full sampling context. */
export function replayNativeMatteEdgeTiles(
  original: Raster, destination: Raster, roi: PixelRect, alpha: Uint8Array, fitAlpha: Uint8Array, band: Uint8Array,
  replay: Extract<LayerEdgeReplay, { kind: 'edge' }>, mapX: (x: number) => number, mapY: (y: number) => number,
): void {
  const tileSize = 256;
  const halo = SAMPLE_RADIUS + 1;
  for (let ty = 0; ty < roi.height; ty += tileSize) {
    const bottom = Math.min(roi.height, ty + tileSize);
    const y0 = Math.max(0, ty - halo), y1 = Math.min(roi.height, bottom + halo);
    for (let tx = 0; tx < roi.width; tx += tileSize) {
      const right = Math.min(roi.width, tx + tileSize);
      const x0 = Math.max(0, tx - halo), x1 = Math.min(roi.width, right + halo);
      const side = fitAlpha[y0 * roi.width + x0]! >= 128;
      let mixed = false;
      for (let y = y0; y < y1 && !mixed; y++) {
        const row = y * roi.width;
        for (let x = x0; x < x1; x++) {
          if ((fitAlpha[row + x]! >= 128) === side) continue;
          mixed = true;
          break;
        }
      }
      if (!mixed) continue;
      const tile = { x: roi.x + x0, y: roi.y + y0, width: x1 - x0, height: y1 - y0 };
      const slice = (mask: Uint8Array) => {
        const crop = new Uint8Array(tile.width * tile.height);
        for (let y = y0; y < y1; y++) {
          const start = y * roi.width + x0;
          crop.set(mask.subarray(start, start + tile.width), (y - y0) * tile.width);
        }
        return crop;
      };
      replayNativeMatteEdge(original, destination, tile, slice(alpha), slice(fitAlpha), slice(band),
        replay, x => mapX(x + x0), y => mapY(y + y0),
        { x: tx - x0, y: ty - y0, width: right - tx, height: bottom - ty });
    }
  }
}

/** Refits the edge against the native photo before admitting any retained Source pixels into the band. */
export function replayNativeMatteEdge(
  original: Raster,
  destination: Raster,
  roi: PixelRect,
  nativeAlpha: Uint8Array,
  fitAlpha: Uint8Array,
  band: Uint8Array,
  replay: Extract<LayerEdgeReplay, { kind: 'edge' }>,
  mapX: (x: number) => number,
  mapY: (y: number) => number,
  core: PixelRect = { x: 0, y: 0, width: roi.width, height: roi.height },
): void {
  const { width, height } = roi;
  const crop = { width, height, roi, data: sliceDestinationRoi(original, roi) };
  const open = replay.matte.edge === 'open';
  const edge = estimateMatteEdge(crop, fitAlpha, band, open, !open);
  const patch = replay.patch;
  const repairing = replay.treatment === 'repair';
  const edited = new Uint8Array(4);
  const offsets = new Int32Array(4);
  const weights = new Float64Array(4);
  for (let y = core.y; y < core.y + core.height; y++) {
    const sy = Math.max(0, Math.min(patch.height - 1, mapY(y)));
    const y0 = Math.floor(sy), y1 = Math.min(y0 + 1, patch.height - 1), fy = sy - y0;
    for (let x = core.x; x < core.x + core.width; x++) {
      const i = y * width + x;
      const prior = fitAlpha[i]!;
      if (!edge.fitted[i] || (repairing && prior)) continue;
      const dest = ((roi.y + y) * original.width + roi.x + x) * 4;
      const fraction = open ? edge.fraction[i]! : Math.min(nativeAlpha[i]!, edge.fraction[i]!);
      if (!fraction) {
        destination.data.set(original.data.subarray(dest, dest + 4), dest);
        continue;
      }
      const sx = Math.max(0, Math.min(patch.width - 1, mapX(x)));
      const x0 = Math.floor(sx), x1 = Math.min(x0 + 1, patch.width - 1), fx = sx - x0;
      offsets[0] = y0 * patch.width + x0;
      offsets[1] = y0 * patch.width + x1;
      offsets[2] = y1 * patch.width + x0;
      offsets[3] = y1 * patch.width + x1;
      weights[0] = (1 - fx) * (1 - fy);
      weights[1] = fx * (1 - fy);
      weights[2] = (1 - fx) * fy;
      weights[3] = fx * fy;
      let weight = 0, opacity = 0, r = 0, g = 0, b = 0;
      for (let j = 0; j < 4; j++) {
        const index = offsets[j]!;
        if (repairing && !replay.solverAlpha?.[index]) continue;
        const w = weights[j]!;
        const p = index * 4;
        const a = w * patch.data[p + 3]! / 255;
        weight += w;
        opacity += a;
        r += a * SRGB8_TO_LINEAR[patch.data[p]!]!;
        g += a * SRGB8_TO_LINEAR[patch.data[p + 1]!]!;
        b += a * SRGB8_TO_LINEAR[patch.data[p + 2]!]!;
      }
      if (weight === 0) continue;
      edited[0] = opacity > 0 ? encodeLinear(r / opacity) : 0;
      edited[1] = opacity > 0 ? encodeLinear(g / opacity) : 0;
      edited[2] = opacity > 0 ? encodeLinear(b / opacity) : 0;
      edited[3] = Math.round(255 * opacity / weight);
      if (fraction === 255) {
        destination.data.set(edited, dest);
      } else {
        compositeMatteEdge(crop.data, edge.foreground.data, edited, destination.data, i * 4, fraction / 255, 0, dest);
      }
    }
  }
}

// ── 5. Decontamination Types and Colour Tables ──────────────────────────────

export interface MatteDecontaminationOptions {
  /** Max inward rim radius in pixels for 2-side colour-line unmixing (clamped to 2..5, default 5). */
  readonly rimRadiusPx?: number;
  /** Max inward radius in pixels for baked 4:2:0 JPEG chroma-bleed pullback (clamped to 2..4, default 4). */
  readonly chromaPullbackPx?: number;
  /** Optional write permission mask (0 = forbidden, >0 = writable). */
  readonly permission?: Uint8Array;
  /** Enable 2-side linear colour-line unmixing (default true). */
  readonly colorLineUnmix?: boolean;
  /** Enable 2..4 px baked 4:2:0 JPEG chroma-bleed inward pullback (default true). */
  readonly chromaPullback?: boolean;
}

export interface MatteDecontaminationCounters {
  readonly reached: number;
  readonly triggered: number;
  readonly colorLineUnmixed: number;
  readonly chromaPulledBack: number;
  readonly adversarialRejected: number;
}

export interface MatteDecontaminationResult {
  readonly raster: Raster;
  readonly alpha: Uint8Array;
  readonly foreground: RgbCrop;
  readonly counters: MatteDecontaminationCounters;
}

const DT_INF = 1e18;
const EDT_NO_SITE = 2_147_483_647;
const RIM_SEG_CELL = 16;
const LINEAR_ENCODE_BUCKETS = 65_536;

let linearEncodeBytes: Uint8Array | undefined;
let srgb8ToLinearF32: Float32Array | undefined;

function getLinearEncodeBytes(): Uint8Array {
  if (!linearEncodeBytes) {
    const table = new Uint8Array(LINEAR_ENCODE_BUCKETS + 1);
    for (let index = 0; index <= LINEAR_ENCODE_BUCKETS; index++) {
      table[index] = encodeLinear(index / LINEAR_ENCODE_BUCKETS);
    }
    linearEncodeBytes = table;
  }
  return linearEncodeBytes;
}

/** Exact monotonic bracket cache over encodeLinear; falls back on boundary buckets. */
function encodeLinearFast(linear: number): number {
  if (!(linear > 0)) return 0;
  if (linear >= 1) return 255;
  const table = getLinearEncodeBytes();
  const bucket = (linear * LINEAR_ENCODE_BUCKETS) >>> 0;
  const lower = table[bucket]!;
  if (lower === table[bucket + 1]!) return lower;
  return encodeLinear(linear);
}

/** Float32-rounded SRGB8_TO_LINEAR lookup preserving original Float32Array buffer parity. */
function getSrgb8ToLinearF32(): Float32Array {
  if (!srgb8ToLinearF32) {
    srgb8ToLinearF32 = new Float32Array(SRGB8_TO_LINEAR);
  }
  return srgb8ToLinearF32;
}

// ── 6. Distance Transform ───────────────────────────────────────────────────

interface EdtScratch {
  readonly useInt32: boolean;
  readonly colDistI32: Int32Array | null;
  readonly colDistF64: Float64Array | null;
  readonly colSeedY: Int32Array;
  readonly last: Int32Array;
  readonly v: Int32Array;
  readonly fvI32: Int32Array | null;
  readonly fvF64: Float64Array | null;
  readonly hI32: Int32Array | null;
  readonly hF64: Float64Array | null;
  readonly z: Float64Array;
}

function createEdtScratch(width: number, height: number): EdtScratch {
  const count = width * height;
  // Same squared-distance range guard as squaredDistanceTransformInto in src/lib/marketplace/morphology.ts:
  // (width - 1)^2 + (height - 1)^2 must stay below EDT_NO_SITE so both colDist and h = colDist + q^2 fit Int32.
  const useInt32 = width > 0 && height > 0
    && (width - 1) * (width - 1) + (height - 1) * (height - 1) < EDT_NO_SITE;
  return {
    useInt32,
    colDistI32: useInt32 ? new Int32Array(count) : null,
    colDistF64: useInt32 ? null : new Float64Array(count),
    colSeedY: new Int32Array(count),
    last: new Int32Array(width),
    v: new Int32Array(width),
    fvI32: useInt32 ? new Int32Array(width) : null,
    fvF64: useInt32 ? null : new Float64Array(width),
    hI32: useInt32 ? new Int32Array(width) : null,
    hF64: useInt32 ? null : new Float64Array(width),
    z: new Float64Array(width + 1),
  };
}

/**
 * Exact 2D Euclidean distance transform and nearest-seed index lookup in O(W * H) using
 * row-major two-sweep vertical distances (matching morphology.ts) followed by the row lower envelope.
 * Preserves upper-then-left tie-breaking identical to 1D Felzenszwalb-Huttenlocher.
 */
function euclideanDistanceAndNearestInto(
  seeds: Uint8Array,
  width: number,
  height: number,
  scratch: EdtScratch,
  invertSeeds: boolean,
  distOut: Float32Array | null,
  nearestOut: Int32Array | null,
  rowMask?: Uint8Array,
): void {
  const { colSeedY, last, v, z } = scratch;
  const needNearest = nearestOut !== null;

  if (scratch.useInt32) {
    const NO_SITE = 2_147_483_647;
    const colDist = scratch.colDistI32!;
    const fv = scratch.fvI32!;
    const h = scratch.hI32!;

    // Row-major down sweep then up sweep for vertical distance to nearest seed in each column.
    // Strict `<` on the upward sweep keeps the upper seed on vertical ties, matching `while (z[idx + 1] < q)`.
    last.fill(-1);
    if (invertSeeds) {
      if (needNearest) {
        for (let y = 0; y < height; y++) {
          const row = y * width;
          for (let x = 0; x < width; x++) {
            const i = row + x;
            if (!seeds[i]) {
              last[x] = y;
              colDist[i] = 0;
              colSeedY[i] = y;
            } else {
              const l = last[x]!;
              colDist[i] = l < 0 ? NO_SITE : y - l;
              colSeedY[i] = l;
            }
          }
        }
        last.fill(-1);
        for (let y = height - 1; y >= 0; y--) {
          const row = y * width;
          for (let x = 0; x < width; x++) {
            const i = row + x;
            if (!seeds[i]) {
              last[x] = y;
              continue;
            }
            const above = colDist[i]!;
            const l = last[x]!;
            if (l >= 0) {
              const below = l - y;
              if (below < above) {
                colDist[i] = below * below;
                colSeedY[i] = l;
                continue;
              }
            }
            if (above !== NO_SITE) colDist[i] = above * above;
          }
        }
      } else {
        for (let y = 0; y < height; y++) {
          const row = y * width;
          for (let x = 0; x < width; x++) {
            const i = row + x;
            if (!seeds[i]) {
              last[x] = y;
              colDist[i] = 0;
            } else {
              const l = last[x]!;
              colDist[i] = l < 0 ? NO_SITE : y - l;
            }
          }
        }
        last.fill(-1);
        for (let y = height - 1; y >= 0; y--) {
          const row = y * width;
          for (let x = 0; x < width; x++) {
            const i = row + x;
            if (!seeds[i]) {
              last[x] = y;
              continue;
            }
            const above = colDist[i]!;
            const l = last[x]!;
            const nearest = l < 0 ? above : (l - y < above ? l - y : above);
            if (nearest !== NO_SITE) colDist[i] = nearest * nearest;
          }
        }
      }
    } else if (needNearest) {
      for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
          const i = row + x;
          if (seeds[i]) {
            last[x] = y;
            colDist[i] = 0;
            colSeedY[i] = y;
          } else {
            const l = last[x]!;
            colDist[i] = l < 0 ? NO_SITE : y - l;
            colSeedY[i] = l;
          }
        }
      }
      last.fill(-1);
      for (let y = height - 1; y >= 0; y--) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
          const i = row + x;
          if (seeds[i]) {
            last[x] = y;
            continue;
          }
          const above = colDist[i]!;
          const l = last[x]!;
          if (l >= 0) {
            const below = l - y;
            if (below < above) {
              colDist[i] = below * below;
              colSeedY[i] = l;
              continue;
            }
          }
          if (above !== NO_SITE) colDist[i] = above * above;
        }
      }
    } else {
      for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
          const i = row + x;
          if (seeds[i]) {
            last[x] = y;
            colDist[i] = 0;
          } else {
            const l = last[x]!;
            colDist[i] = l < 0 ? NO_SITE : y - l;
          }
        }
      }
      last.fill(-1);
      for (let y = height - 1; y >= 0; y--) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
          const i = row + x;
          if (seeds[i]) {
            last[x] = y;
            continue;
          }
          const above = colDist[i]!;
          const l = last[x]!;
          const nearest = l < 0 ? above : (l - y < above ? l - y : above);
          if (nearest !== NO_SITE) colDist[i] = nearest * nearest;
        }
      }
    }

    for (let y = 0; y < height; y++) {
      if (rowMask && !rowMask[y]) continue;
      const row = y * width;
      let k = -1;
      for (let q = 0; q < width; q++) {
        const c = colDist[row + q]!;
        if (c === NO_SITE) continue;
        const hq = c + q * q;
        if (k < 0) {
          k = 0;
          v[0] = q;
          fv[0] = c;
          h[0] = hq;
          z[0] = -Infinity;
          continue;
        }
        let s = (hq - h[k]!) / (2 * (q - v[k]!));
        while (s <= z[k]!) {
          k--;
          s = (hq - h[k]!) / (2 * (q - v[k]!));
        }
        k++;
        v[k] = q;
        fv[k] = c;
        h[k] = hq;
        z[k] = s;
      }
      if (k < 0) {
        if (distOut) distOut.fill(DT_INF, row, row + width);
        if (nearestOut) nearestOut.fill(-1, row, row + width);
        continue;
      }
      z[k + 1] = Infinity;
      let q = 0;
      if (distOut && nearestOut) {
        for (let j = 0; j <= k && q < width; j++) {
          const vj = v[j]!;
          const fj = fv[j]!;
          const seedIdx = colSeedY[row + vj]! * width + vj;
          const bound = z[j + 1]!;
          const end = bound >= width - 1 ? width - 1 : Math.floor(bound);
          for (; q <= end; q++) {
            const dq = q - vj;
            distOut[row + q] = Math.sqrt(dq * dq + fj);
            nearestOut[row + q] = seedIdx;
          }
        }
      } else if (nearestOut) {
        for (let j = 0; j <= k && q < width; j++) {
          const vj = v[j]!;
          const seedIdx = colSeedY[row + vj]! * width + vj;
          const bound = z[j + 1]!;
          const end = bound >= width - 1 ? width - 1 : Math.floor(bound);
          for (; q <= end; q++) {
            nearestOut[row + q] = seedIdx;
          }
        }
      } else if (distOut) {
        for (let j = 0; j <= k && q < width; j++) {
          const vj = v[j]!;
          const fj = fv[j]!;
          const bound = z[j + 1]!;
          const end = bound >= width - 1 ? width - 1 : Math.floor(bound);
          for (; q <= end; q++) {
            const dq = q - vj;
            distOut[row + q] = Math.sqrt(dq * dq + fj);
          }
        }
      }
    }
    return;
  }

  // Float64 fallback when (width - 1)^2 + (height - 1)^2 exceeds Int32 range.
  const colDist = scratch.colDistF64!;
  const fv = scratch.fvF64!;
  const h = scratch.hF64!;
  last.fill(-1);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const isSeed = invertSeeds ? !seeds[i] : Boolean(seeds[i]);
      if (isSeed) {
        last[x] = y;
        colDist[i] = 0;
        if (needNearest) colSeedY[i] = y;
      } else {
        const l = last[x]!;
        colDist[i] = l < 0 ? DT_INF : y - l;
        if (needNearest) colSeedY[i] = l;
      }
    }
  }
  last.fill(-1);
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const isSeed = invertSeeds ? !seeds[i] : Boolean(seeds[i]);
      if (isSeed) {
        last[x] = y;
        continue;
      }
      const above = colDist[i]!;
      const l = last[x]!;
      if (l >= 0) {
        const below = l - y;
        if (below < above) {
          colDist[i] = below * below;
          if (needNearest) colSeedY[i] = l;
          continue;
        }
      }
      if (above < DT_INF * 0.5) colDist[i] = above * above;
    }
  }

  for (let y = 0; y < height; y++) {
    if (rowMask && !rowMask[y]) continue;
    const row = y * width;
    let k = -1;
    for (let q = 0; q < width; q++) {
      const c = colDist[row + q]!;
      if (c >= DT_INF * 0.5) continue;
      const hq = c + q * q;
      if (k < 0) {
        k = 0;
        v[0] = q;
        fv[0] = c;
        h[0] = hq;
        z[0] = -Infinity;
        continue;
      }
      let s = (hq - h[k]!) / (2 * (q - v[k]!));
      while (s <= z[k]!) {
        k--;
        s = (hq - h[k]!) / (2 * (q - v[k]!));
      }
      k++;
      v[k] = q;
      fv[k] = c;
      h[k] = hq;
      z[k] = s;
    }
    if (k < 0) {
      if (distOut) distOut.fill(DT_INF, row, row + width);
      if (nearestOut) nearestOut.fill(-1, row, row + width);
      continue;
    }
    z[k + 1] = Infinity;
    let q = 0;
    for (let j = 0; j <= k && q < width; j++) {
      const vj = v[j]!;
      const fj = fv[j]!;
      const seedIdx = needNearest ? colSeedY[row + vj]! * width + vj : -1;
      const bound = z[j + 1]!;
      const end = bound >= width - 1 ? width - 1 : Math.floor(bound);
      for (; q <= end; q++) {
        if (distOut) {
          const dq = q - vj;
          distOut[row + q] = Math.sqrt(dq * dq + fj);
        }
        if (nearestOut) nearestOut[row + q] = seedIdx;
      }
    }
  }
}

// ── 7. Rim Decontamination ──────────────────────────────────────────────────

/** Exact radius-2 Euclidean disk check (`dx^2 + dy^2 <= 4`, i.e. `dOut <= 2.0`) for frame-border pixels. */
function hasInsideWithin2Border(
  inside: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  i: number,
): boolean {
  if (x >= 1 && inside[i - 1]) return true;
  if (x + 1 < width && inside[i + 1]) return true;
  if (y >= 1) {
    const up = i - width;
    if (inside[up]) return true;
    if (x >= 1 && inside[up - 1]) return true;
    if (x + 1 < width && inside[up + 1]) return true;
    if (y >= 2 && inside[up - width]) return true;
  }
  if (y + 1 < height) {
    const down = i + width;
    if (inside[down]) return true;
    if (x >= 1 && inside[down - 1]) return true;
    if (x + 1 < width && inside[down + 1]) return true;
    if (y + 2 < height && inside[down + width]) return true;
  }
  if (x >= 2 && inside[i - 2]) return true;
  if (x + 2 < width && inside[i + 2]) return true;
  return false;
}

/** Local 3x3 average of linear RGB restricted to known clean samples so sensor noise does not bias endpoints. */
function sampleCleanLinear(
  data: Uint8Array,
  srgbF32: Float32Array,
  modifiedLin: Map<number, [number, number, number]> | null,
  known: Uint8Array,
  width: number,
  height: number,
  index: number,
  out: Float64Array,
): void {
  const y = (index / width) | 0;
  const x = index - y * width;
  const hasMod = modifiedLin !== null && modifiedLin.size > 0;
  let sr = 0, sg = 0, sb = 0, count = 0;
  const y0 = y > 0 ? y - 1 : 0;
  const y1 = y + 1 < height ? y + 1 : height - 1;
  const x0 = x > 0 ? x - 1 : 0;
  const x1 = x + 1 < width ? x + 1 : width - 1;
  for (let yy = y0; yy <= y1; yy++) {
    const row = yy * width;
    for (let xx = x0; xx <= x1; xx++) {
      const j = row + xx;
      if (!known[j]) continue;
      if (hasMod) {
        const mod = modifiedLin.get(j);
        if (mod !== undefined) {
          sr += mod[0];
          sg += mod[1];
          sb += mod[2];
          count++;
          continue;
        }
      }
      const p4 = j * 4;
      sr += srgbF32[data[p4]!]!;
      sg += srgbF32[data[p4 + 1]!]!;
      sb += srgbF32[data[p4 + 2]!]!;
      count++;
    }
  }
  if (count > 0) {
    out[0] = sr / count;
    out[1] = sg / count;
    out[2] = sb / count;
  } else {
    if (hasMod) {
      const mod = modifiedLin.get(index);
      if (mod !== undefined) {
        out[0] = mod[0];
        out[1] = mod[1];
        out[2] = mod[2];
        return;
      }
    }
    const p4 = index * 4;
    out[0] = srgbF32[data[p4]!]!;
    out[1] = srgbF32[data[p4 + 1]!]!;
    out[2] = srgbF32[data[p4 + 2]!]!;
  }
}

/**
 * Joint linear-light 2-side colour-line unmixing (alpha_hat, F_hat) across a 2..5 px rim
 * plus 2..4 px baked 4:2:0 JPEG chroma-bleed inward pullback.
 *
 * Activates only on measured colour-line spill or 4:2:0 chroma-bleed evidence; clean edges,
 * off-line foreground structure, alpha bytes, and pixels outside `permission` stay byte-exact.
 */
export function decontaminateMatteRim(
  crop: RgbCrop,
  subjectAlpha: Uint8Array,
  options: MatteDecontaminationOptions = {},
): MatteDecontaminationResult {
  const { width, height, data } = crop;
  const count = width * height;
  const rimRadius = Math.max(2, Math.min(5, Math.round(options.rimRadiusPx ?? 5)));
  const chromaRadius = Math.max(2, Math.min(4, Math.round(options.chromaPullbackPx ?? 4)));
  const permission = options.permission;
  const runColorLine = options.colorLineUnmix !== false;
  const runChroma = options.chromaPullback !== false;

  const outData = data.slice();
  const fgData = data.slice();
  const alphaHat = subjectAlpha.slice();
  let reached = 0, triggered = 0, colorLineUnmixed = 0, chromaPulledBack = 0, adversarialRejected = 0;

  if (!runChroma && !runColorLine) {
    return {
      raster: { width, height, data: outData },
      alpha: alphaHat,
      foreground: { ...crop, data: fgData },
      counters: { reached, triggered, colorLineUnmixed, chromaPulledBack, adversarialRejected },
    };
  }

  const inside = new Uint8Array(count);
  let insideCount = 0, softCount = 0;
  for (let i = 0; i < count; i++) {
    const a = subjectAlpha[i]!;
    if (a >= 128) {
      inside[i] = 1;
      insideCount++;
    }
    if (a > 5 && a < 250) softCount++;
  }
  const hasSoft = softCount > 0;
  if (insideCount === 0 || insideCount === count) {
    return {
      raster: { width, height, data: outData },
      alpha: alphaHat,
      foreground: { ...crop, data: fgData },
      counters: { reached, triggered, colorLineUnmixed, chromaPulledBack, adversarialRejected },
    };
  }

  const edtScratch = createEdtScratch(width, height);
  // dIn is distance from outside (0 outside, >=1 inside); nearOutside maps each rim pixel to its contour cell.
  const dIn = new Float32Array(count);
  const nearOutside = runColorLine ? new Int32Array(count) : null;
  euclideanDistanceAndNearestInto(inside, width, height, edtScratch, true, dIn, nearOutside);

  const maxProbe = rimRadius + 4;
  const coarseFg = new Uint8Array(count);
  const knownBg = new Uint8Array(count);
  const rimInside: number[] = [];
  const rimBoundaryOut: number[] = [];
  const rimRows = new Uint8Array(height);
  let coarseFgCount = 0, knownBgCount = 0;

  // Build coarseFg, knownBg (using exact radius-2 disk check equivalent to dOut > 2.0),
  // and collect sorted rimInside / rimBoundaryOut lists in a single pass.
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const innerY = y >= 2 && y + 2 < height;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      if (data[i * 4 + 3] !== 255) continue;
      if (inside[i]) {
        const di = dIn[i]!;
        if (di > rimRadius + 0.5) {
          coarseFg[i] = 1;
          coarseFgCount++;
        }
        if (di <= maxProbe + 0.5) {
          rimInside.push(i);
          rimRows[y] = 1;
        }
      } else {
        let within2: boolean;
        if (innerY && x >= 2 && x + 2 < width) {
          const up = i - width;
          const down = i + width;
          within2 = (
            inside[i - 1]! | inside[i + 1]! | inside[up]! | inside[down]!
            | inside[up - 1]! | inside[up + 1]! | inside[down - 1]! | inside[down + 1]!
            | inside[i - 2]! | inside[i + 2]! | inside[up - width]! | inside[down + width]!
          ) !== 0;
        } else {
          within2 = hasInsideWithin2Border(inside, width, height, x, y, i);
        }
        if (within2) {
          rimBoundaryOut.push(i);
          rimRows[y] = 1;
        } else {
          knownBg[i] = 1;
          knownBgCount++;
        }
      }
    }
  }

  const initialCoarseFgFull = coarseFgCount >= 16;
  if (!initialCoarseFgFull) {
    for (let r = 0; r < rimInside.length; r++) {
      const i = rimInside[r]!;
      if (dIn[i]! > 2.5 && !coarseFg[i]) {
        coarseFg[i] = 1;
        coarseFgCount++;
      }
    }
  }
  if (knownBgCount < 16) {
    for (let r = 0; r < rimBoundaryOut.length; r++) {
      const i = rimBoundaryOut[r]!;
      knownBg[i] = 1;
      knownBgCount++;
    }
  }
  if (coarseFgCount === 0 || knownBgCount === 0) {
    return {
      raster: { width, height, data: outData },
      alpha: alphaHat,
      foreground: { ...crop, data: fgData },
      counters: { reached, triggered, colorLineUnmixed, chromaPulledBack, adversarialRejected },
    };
  }

  const nearCoarseFg = new Int32Array(count);
  const nearBg = new Int32Array(count);
  euclideanDistanceAndNearestInto(coarseFg, width, height, edtScratch, false, null, nearCoarseFg, rimRows);
  euclideanDistanceAndNearestInto(knownBg, width, height, edtScratch, false, null, nearBg, rimRows);

  const srgbF32 = getSrgb8ToLinearF32();
  const fBuf = new Float64Array(3);
  const bBuf = new Float64Array(3);
  const modifiedLin = new Map<number, [number, number, number]>();

  // Pass 1: 2..4 px baked 4:2:0 JPEG chroma-bleed inward pullback (strictly gated on chroma > luma spill).
  // Reads unmodified sRGB->linear values and commits updates into modifiedLin so Pass 1 never reads its own writes.
  if (runChroma) {
    const chromaLimit = chromaRadius + 0.25;
    for (let r = 0; r < rimInside.length; r++) {
      const i = rimInside[r]!;
      if (dIn[i]! > chromaLimit) continue;
      if (permission && !permission[i]) continue;
      const nf = nearCoarseFg[i]!, nb = nearBg[i]!;
      if (nf < 0 || nb < 0) continue;
      reached++;
      sampleCleanLinear(data, srgbF32, null, coarseFg, width, height, nf, fBuf);
      sampleCleanLinear(data, srgbF32, null, knownBg, width, height, nb, bBuf);
      const fr = fBuf[0]!, fg = fBuf[1]!, fb = fBuf[2]!;
      const br = bBuf[0]!, bg = bBuf[1]!, bb = bBuf[2]!;
      const p4 = i * 4;
      const ir = srgbF32[data[p4]!]!, ig = srgbF32[data[p4 + 1]!]!, ib = srgbF32[data[p4 + 2]!]!;

      const yF = 0.2126 * fr + 0.7152 * fg + 0.0722 * fb;
      const yB = 0.2126 * br + 0.7152 * bg + 0.0722 * bb;
      const yI = 0.2126 * ir + 0.7152 * ig + 0.0722 * ib;
      const dcr = (fr - yF) - (br - yB), dcg = (fg - yF) - (bg - yB), dcb = (fb - yF) - (bb - yB);
      const cSep = dcr * dcr + dcg * dcg + dcb * dcb;
      if (cSep < MIN_SEPARATION_SQUARED) continue;

      const cir = (ir - yI) - (fr - yF), cig = (ig - yI) - (fg - yF), cib = (ib - yI) - (fb - yF);
      const beta = (cir * -dcr + cig * -dcg + cib * -dcb) / cSep;
      const betaClamped = Math.max(0, Math.min(1, beta));
      const cPerp = Math.hypot(cir + betaClamped * dcr, cig + betaClamped * dcg, cib + betaClamped * dcb);
      const lumaSep = Math.abs(yF - yB);
      const lumaSpill = lumaSep >= 0.04 ? Math.abs(yI - yF) / Math.max(lumaSep, 0.08) : 0;
      const aTarget = hasSoft ? subjectAlpha[i]! / 255 : 1;
      const betaExcess = beta - (1 - aTarget);
      const onChromaLine = cPerp <= Math.min(0.035, 0.35 * Math.sqrt(cSep));
      const widerThanLuma = beta > lumaSpill + 0.12 || lumaSep < 0.05;
      if (!onChromaLine || !widerThanLuma) {
        adversarialRejected++;
        continue;
      }
      if (betaExcess < 0.08 || beta > 0.90) continue;

      const pull = Math.min(0.85, betaExcess);
      modifiedLin.set(i, [
        Math.fround(Math.max(0, Math.min(1, ir + pull * dcr))),
        Math.fround(Math.max(0, Math.min(1, ig + pull * dcg))),
        Math.fround(Math.max(0, Math.min(1, ib + pull * dcb))),
      ]);
      chromaPulledBack++;
      triggered++;
    }
  }

  // Pass 2: 2..5 px joint linear 2-side colour-line unmixing (alpha_hat, F_hat).
  if (runColorLine) {
    const segCols = Math.ceil(width / RIM_SEG_CELL);
    const segRows = Math.ceil(height / RIM_SEG_CELL);
    const nSeg = segCols * segRows;
    const stride = maxProbe + 1;
    const tSum = new Float64Array(nSeg * stride);
    const tCnt = new Int32Array(nSeg * stride);
    const nearOut = nearOutside!;

    const segOf = (i: number): number => {
      const nb = nearOut[i]!;
      const idx = nb >= 0 ? nb : i;
      const sy = (idx / width) | 0;
      const sx = idx - sy * width;
      return ((sy / RIM_SEG_CELL) | 0) * segCols + ((sx / RIM_SEG_CELL) | 0);
    };

    const hasPass1Mod = modifiedLin.size > 0;
    const probeMod = hasPass1Mod ? modifiedLin : null;
    for (let r = 0; r < rimInside.length; r++) {
      const i = rimInside[r]!;
      const di = dIn[i]!;
      const nf = nearCoarseFg[i]!, nb = nearBg[i]!;
      if (nf < 0 || nb < 0) continue;
      sampleCleanLinear(data, srgbF32, probeMod, coarseFg, width, height, nf, fBuf);
      sampleCleanLinear(data, srgbF32, probeMod, knownBg, width, height, nb, bBuf);
      const dr = fBuf[0]! - bBuf[0]!, dg = fBuf[1]! - bBuf[1]!, db = fBuf[2]! - bBuf[2]!;
      const sep = dr * dr + dg * dg + db * db;
      if (sep < MIN_SEPARATION_SQUARED) continue;
      const mod = hasPass1Mod ? modifiedLin.get(i) : undefined;
      let ir: number, ig: number, ib: number;
      if (mod !== undefined) {
        ir = mod[0];
        ig = mod[1];
        ib = mod[2];
      } else {
        const p4 = i * 4;
        ir = srgbF32[data[p4]!]!;
        ig = srgbF32[data[p4 + 1]!]!;
        ib = srgbF32[data[p4 + 2]!]!;
      }
      const cr = ir - bBuf[0]!, cg = ig - bBuf[1]!, cb = ib - bBuf[2]!;
      const aRaw = (cr * dr + cg * dg + cb * db) / sep;
      const aObs = Math.max(0, Math.min(1, aRaw));
      const perpSq = (cr - aObs * dr) ** 2 + (cg - aObs * dg) ** 2 + (cb - aObs * db) ** 2;
      if (aRaw < -0.08 || aRaw > 1.08 || perpSq > Math.min(0.005, sep * 0.08)) continue;
      const aTarget = hasSoft ? subjectAlpha[i]! / 255 : 1;
      if (aTarget < 0.08) continue;
      const spill = Math.max(0.12, Math.min(1, aObs / aTarget));
      const dBin = Math.max(1, Math.min(maxProbe, Math.ceil(di - 1e-6)));
      const key = segOf(i) * stride + dBin;
      tSum[key]! += spill;
      tCnt[key]! += 1;
    }

    const activeDepth = new Uint8Array(nSeg);
    for (let s = 0; s < nSeg; s++) {
      const base = s * stride;
      // Fit clean interior baseline and radial slope beyond rimRadius (d = rimRadius+1..maxProbe).
      let nClean = 0, sumX = 0, sumY = 0, firstD = rimRadius + 1, firstT = 1;
      for (let d = rimRadius + 1; d <= maxProbe; d++) {
        if (tCnt[base + d]! <= 0) continue;
        const tVal = tSum[base + d]! / tCnt[base + d]!;
        if (nClean === 0) { firstD = d; firstT = tVal; }
        sumX += d;
        sumY += tVal;
        nClean++;
      }
      let slope = 0;
      if (nClean >= 3) {
        const mx = sumX / nClean, my = sumY / nClean;
        let xx = 0, xy = 0;
        for (let d = rimRadius + 1; d <= maxProbe; d++) {
          if (tCnt[base + d]! <= 0) continue;
          const dx = d - mx;
          xx += dx * dx;
          xy += dx * (tSum[base + d]! / tCnt[base + d]! - my);
        }
        if (xx > 1e-6) slope = xy / xx;
      }
      const rampStep = Math.max(0, slope);
      const steepRamp = rampStep >= 0.03;
      let depthHit = 0;
      for (let k = 1; k <= rimRadius; k++) {
        if (tCnt[base + k]! <= 0) {
          if (k > 1) break;
          continue;
        }
        const tk = tSum[base + k]! / tCnt[base + k]!;
        const expected = Math.max(0, Math.min(1, firstT - rampStep * Math.max(0, firstD - k) * 1.35));
        const drop = expected - tk;
        if (tk < 0.94 && (drop >= (steepRamp ? 0.09 : 0.06) || (!steepRamp && k === 1 && tk < 0.92))) {
          depthHit = k;
        } else if (k > 1) {
          break;
        }
      }
      activeDepth[s] = depthHit;
    }

    // Dilate activeDepth by 1 segment cell for tightFg guard so neighboring fringes never leak into f_ref.
    const guardDepth = new Uint8Array(nSeg);
    for (let sy = 0; sy < segRows; sy++) {
      for (let sx = 0; sx < segCols; sx++) {
        let maxD = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = sy + dy;
          if (ny < 0 || ny >= segRows) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = sx + dx;
            if (nx < 0 || nx >= segCols) continue;
            const d = activeDepth[ny * segCols + nx]!;
            if (d > maxD) maxD = d;
          }
        }
        guardDepth[sy * segCols + sx] = maxD;
      }
    }

    let fgSeeds: Uint8Array;
    if (initialCoarseFgFull) {
      // Every coarseFg pixel has dIn > rimRadius + 0.5 > guard + 1e-6, so coarseFg is a strict
      // subset of tightFg and tightFgCount >= 16; upgrade coarseFg in place over rimInside only.
      let added = 0;
      for (let r = 0; r < rimInside.length; r++) {
        const i = rimInside[r]!;
        const di = dIn[i]!;
        if (di > rimRadius + 0.5 || di <= 1 + 1e-6) continue;
        const guard = Math.max(1, guardDepth[segOf(i)]!);
        if (di > guard + 1e-6) {
          coarseFg[i] = 1;
          added++;
        }
      }
      fgSeeds = coarseFg;
      if (added > 0) {
        euclideanDistanceAndNearestInto(coarseFg, width, height, edtScratch, false, null, nearCoarseFg, rimRows);
      }
    } else {
      const tightFg = new Uint8Array(count);
      let tightFgCount = 0;
      for (let i = 0; i < count; i++) {
        if (!inside[i] || data[i * 4 + 3] !== 255) continue;
        const guard = Math.max(1, guardDepth[segOf(i)]!);
        if (dIn[i]! > guard + 1e-6) {
          tightFg[i] = 1;
          tightFgCount++;
        }
      }
      const useTight = tightFgCount >= 16;
      fgSeeds = useTight ? tightFg : coarseFg;
      if (useTight) {
        euclideanDistanceAndNearestInto(tightFg, width, height, edtScratch, false, null, nearCoarseFg, rimRows);
      }
    }
    const nearTightFg = nearCoarseFg;

    // Two-pointer merge of rimInside and rimBoundaryOut preserves exact row-major scan order.
    let ri = 0, ro = 0;
    const riLen = rimInside.length, roLen = rimBoundaryOut.length;
    while (ri < riLen || ro < roLen) {
      let i: number;
      let isIn: boolean;
      if (ro >= roLen || (ri < riLen && rimInside[ri]! < rimBoundaryOut[ro]!)) {
        i = rimInside[ri++]!;
        isIn = true;
      } else {
        i = rimBoundaryOut[ro++]!;
        isIn = false;
      }
      let inSpillRim = false;
      let inBoundary: boolean;
      if (isIn) {
        const di = dIn[i]!;
        if (di > rimRadius + 1e-6) continue;
        const segDepth = activeDepth[segOf(i)]!;
        inSpillRim = segDepth > 0 && di <= segDepth + 1e-6;
        inBoundary = di <= 2.0;
        if (!inSpillRim && !inBoundary) continue;
      } else {
        inBoundary = true;
      }
      const nf = nearTightFg[i]!, nb = nearBg[i]!;
      if (nf < 0 || nb < 0) continue;
      reached++;
      sampleCleanLinear(data, srgbF32, modifiedLin, fgSeeds, width, height, nf, fBuf);
      sampleCleanLinear(data, srgbF32, modifiedLin, knownBg, width, height, nb, bBuf);
      const fr = fBuf[0]!, fg = fBuf[1]!, fb = fBuf[2]!;
      const br = bBuf[0]!, bg = bBuf[1]!, bb = bBuf[2]!;
      const dr = fr - br, dg = fg - bg, db = fb - bb;
      const sep = dr * dr + dg * dg + db * db;
      if (sep < MIN_SEPARATION_SQUARED) continue;

      const mod = modifiedLin.size > 0 ? modifiedLin.get(i) : undefined;
      let ir: number, ig: number, ib: number;
      if (mod !== undefined) {
        ir = mod[0];
        ig = mod[1];
        ib = mod[2];
      } else {
        const p4 = i * 4;
        ir = srgbF32[data[p4]!]!;
        ig = srgbF32[data[p4 + 1]!]!;
        ib = srgbF32[data[p4 + 2]!]!;
      }
      const cr = ir - br, cg = ig - bg, cb = ib - bb;
      const aRaw = (cr * dr + cg * dg + cb * db) / sep;
      const aObs = Math.max(0, Math.min(1, aRaw));
      const er = cr - aObs * dr, eg = cg - aObs * dg, eb = cb - aObs * db;
      const perpSq = er * er + eg * eg + eb * eb;
      if (aRaw < -0.08 || aRaw > 1.08 || perpSq > Math.min(0.005, sep * 0.08)) {
        adversarialRejected++;
        continue;
      }
      if (permission && !permission[i]) {
        adversarialRejected++;
        continue;
      }
      if (!hasSoft && !isIn && inBoundary) {
        // A cast shadow attenuates the backdrop along its own RGB direction.
        // When that explains the sample as well as foreground mixing, keep the supplied coverage.
        const bgEnergy = br * br + bg * bg + bb * bb;
        const transmission = (ir * br + ig * bg + ib * bb) / bgEnergy;
        const shadowResidual = (ir - transmission * br) ** 2 + (ig - transmission * bg) ** 2 + (ib - transmission * bb) ** 2;
        if (transmission < 0.99 && shadowResidual <= Math.min(0.0001, perpSq + 0.00002)) {
          adversarialRejected++;
          continue;
        }
      }
      // With authored fractional coverage, a drop along the colour line
      // can be foreground spill at the same alpha. Only infer alpha for a coarse matte.
      if (inBoundary && !hasSoft) {
        const snapped = aObs < 0.015 ? 0 : aObs > 0.985 ? 1 : aObs;
        alphaHat[i] = Math.round(snapped * 255);
      }
      const aTarget = hasSoft ? subjectAlpha[i]! / 255 : (isIn ? 1 : 0);
      if (aTarget < 0.08) continue;
      if (!inSpillRim && !(hasSoft && subjectAlpha[i]! > 5 && subjectAlpha[i]! < 250)) continue;
      const spill = Math.max(0.12, Math.min(1, aObs / aTarget));
      if (spill >= 0.95) continue;

      triggered++;
      const aEff = Math.max(0.08, Math.min(1, aObs));
      const gain = (aEff * aEff) / (aEff * aEff + 1.5 * (1 - aEff) ** 2);
      const fhr = Math.max(0, Math.min(1, fr + gain * er));
      const fhg = Math.max(0, Math.min(1, fg + gain * eg));
      const fhb = Math.max(0, Math.min(1, fb + gain * eb));
      const rr = Math.max(0, Math.min(1, aTarget * fhr + (1 - aTarget) * br));
      const rg = Math.max(0, Math.min(1, aTarget * fhg + (1 - aTarget) * bg));
      const rb = Math.max(0, Math.min(1, aTarget * fhb + (1 - aTarget) * bb));

      const idealR = aTarget * fr + (1 - aTarget) * br;
      const idealG = aTarget * fg + (1 - aTarget) * bg;
      const idealB = aTarget * fb + (1 - aTarget) * bb;
      const dBefore = (ir - idealR) ** 2 + (ig - idealG) ** 2 + (ib - idealB) ** 2;
      const dAfter = (rr - idealR) ** 2 + (rg - idealG) ** 2 + (rb - idealB) ** 2;
      if (dAfter >= dBefore) continue;

      modifiedLin.set(i, [Math.fround(rr), Math.fround(rg), Math.fround(rb)]);
      const p4 = i * 4;
      fgData[p4] = encodeLinearFast(fhr);
      fgData[p4 + 1] = encodeLinearFast(fhg);
      fgData[p4 + 2] = encodeLinearFast(fhb);
      colorLineUnmixed++;
    }
  }

  for (const [i, rgb] of modifiedLin) {
    const p4 = i * 4;
    outData[p4] = encodeLinearFast(rgb[0]);
    outData[p4 + 1] = encodeLinearFast(rgb[1]);
    outData[p4 + 2] = encodeLinearFast(rgb[2]);
  }

  return {
    raster: { width, height, data: outData },
    alpha: alphaHat,
    foreground: { ...crop, data: fgData },
    counters: { reached, triggered, colorLineUnmixed, chromaPulledBack, adversarialRejected },
  };
}
