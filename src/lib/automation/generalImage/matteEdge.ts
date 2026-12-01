import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { sliceDestinationRoi } from './detailTransfer';
import type { LayerEdgeReplay, PixelRect, Raster, ResolvedMatte, Rgb, RgbCrop, StandardLayerEdgeReplay } from './layerProgramTypes';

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
  foreground: boolean, distance: number, depth: number, sourceOffset: (x: number, y: number) => number,
): number {
  let run = 0;
  for (let step = 1; step <= distance; step++) {
    const xx = x + dx * step, yy = y + dy * step;
    if (xx < 0 || xx >= crop.width || yy < 0 || yy >= crop.height) break;
    const i = yy * crop.width + xx;
    const solid = foreground ? alpha[i]! <= 5 : alpha[i]! >= 250;
    run = solid && data[sourceOffset(xx, yy) + 3] === 255 ? run + 1 : 0;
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
  const coverageMap = approved ? null : Uint16Array.from(alpha, (value, i) =>
    backdrop ? 255 - value : destination.data[((roi.y + Math.floor(i / width)) * destination.width + roi.x + i % width) * 4 + 3]!);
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
      {
        const r = SRGB8_TO_LINEAR[data[p]!]!, g = SRGB8_TO_LINEAR[data[p + 1]!]!, b = SRGB8_TO_LINEAR[data[p + 2]!]!;
        let strongest = MIN_SEPARATION_SQUARED;
        let best = Infinity;
        for (let direction = 0; direction < fronts.length; direction++) {
          const [ux, uy] = EDGE_DIRECTIONS[direction >> 1]!;
          const sign = direction % 2 ? 1 : -1;
          const dx = ux * sign, dy = uy * sign;
          const frontIndex = backdropEndpoint(roi, data, alpha, x, y, dx, dy, true, distance, depth, sourceOffset);
          const backIndex = frontIndex < 0 ? -1 : backdropEndpoint(roi, data, alpha, x, y, -dx, -dy, false, distance, depth, sourceOffset);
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
          const dr = SRGB8_TO_LINEAR[data[f]!]! - br, dg = SRGB8_TO_LINEAR[data[f + 1]!]! - bg, db = SRGB8_TO_LINEAR[data[f + 2]!]! - bb;
          const cr = r - br, cg = g - bg, cb = b - bb;
          const backdropError = cr ** 2 + cg ** 2 + cb ** 2;
          const fit = (cr * dr + cg * dg + cb * db) / contrast;
          const projected = Math.max(0, Math.min(1, fit));
          const error = (cr - projected * dr) ** 2 + (cg - projected * dg) ** 2 + (cb - projected * db) ** 2;
          const offLine = fit < -0.08 || fit > 1.08 || error > Math.min(0.003, contrast * 0.035);
          let a = projected;
          if (offLine) {
            // JPEG chroma can ring farther than luminance. Use luminance and the nearby core colour
            // only when a continuous neutral backdrop anchors the sample and luminance separates the sides.
            if (backdropError <= Math.min(0.012, contrast * 0.035)) a = 0;
            else {
              const [ux, uy] = EDGE_DIRECTIONS[direction >> 1]!;
              const sign = direction % 2 ? 1 : -1;
              const lumaDirection = 0.2126 * dr + 0.7152 * dg + 0.0722 * db;
              if (Math.abs(lumaDirection) < 0.08 || !neutralBackdropContinues(roi, data, alpha, backIndex, -ux * sign, -uy * sign, sourceOffset)) continue;
              const lumaFit = (0.2126 * cr + 0.7152 * cg + 0.0722 * cb) / lumaDirection;
              if (lumaFit < -0.12 || lumaFit > 0.65) continue;
              a = Math.max(0, lumaFit);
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
          useCoreColour = offLine;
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
      for (let c = 0; c < 3; c++) {
        const observed = SRGB8_TO_LINEAR[data[p + c]!]!;
        let straight = observed;
        if (coverage > 0 && coverage < 1) {
          const f = SRGB8_TO_LINEAR[data[front + c]!]!, s = SRGB8_TO_LINEAR[data[back + c]!]!;
          // Solve I = aF + (1-a)B with a foreground prior at low coverage to limit noise amplification.
          const residual = observed - coverage * f - (1 - coverage) * s;
          straight = useCoreColour ? f
            : Math.max(0, Math.min(1, f + coverage * residual / (coverage ** 2 + 0.01 * (1 - coverage) ** 2)));
        }
        destination.data[dest + c] = encodeLinear(backdrop ? a * straight + (1 - a) * target[c]! : straight);
      }
    }
  }
  return coverageMap;
}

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

function copyStandardLayerEdgeReplay(replay: StandardLayerEdgeReplay) {
  if (replay.kind === 'background') return { ...replay, source: structuredClone(replay.source) };
  if (replay.kind === 'seam') return { ...replay, continuation: structuredClone(replay.continuation) };
  if (replay.kind === 'rail') return { ...replay, extrusion: structuredClone(replay.extrusion), excluded: replay.excluded.slice() };
  if (replay.kind === 'smooth-surface') return { ...replay, witness: structuredClone(replay.witness) };
  if (replay.kind === 'recolor') return { ...replay, allowed: replay.allowed.slice() };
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
