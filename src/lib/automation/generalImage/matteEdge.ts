import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { sliceDestinationRoi } from './detailTransfer';
import type { LayerEdgeReplay, PixelRect, Raster, Rgb, RgbCrop } from './layerProgramTypes';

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

function neutralBackdropContinues(crop: RgbCrop, alpha: Uint8Array, sample: number, dx: number, dy: number): boolean {
  const { width, height, data } = crop;
  const x = sample / 4 % width + dx, y = Math.floor(sample / 4 / width) + dy;
  if (x < 0 || x >= width || y < 0 || y >= height) return false;
  const i = y * width + x, next = i * 4;
  if (alpha[i]! < 250 || data[next + 3] !== 255) return false;
  const r = data[sample]!, g = data[sample + 1]!, b = data[sample + 2]!;
  return Math.max(r, g, b) - Math.min(r, g, b) <= 12
    && Math.abs(r - data[next]!) <= 10 && Math.abs(g - data[next + 1]!) <= 10 && Math.abs(b - data[next + 2]!) <= 10;
}

/** Finds an endpoint beyond the uncertain strip using consecutive core samples on the same ray. */
function backdropEndpoint(
  crop: RgbCrop, alpha: Uint8Array, x: number, y: number, dx: number, dy: number,
  foreground: boolean, distance: number, depth: number,
): number {
  let run = 0;
  for (let step = 1; step <= distance; step++) {
    const xx = x + dx * step, yy = y + dy * step;
    if (xx < 0 || xx >= crop.width || yy < 0 || yy >= crop.height) break;
    const i = yy * crop.width + xx;
    const solid = foreground ? alpha[i]! <= 5 : alpha[i]! >= 250;
    run = solid && crop.data[i * 4 + 3] === 255 ? run + 1 : 0;
    if (run >= depth) return i * 4;
  }
  return -1;
}

/** Replaces a backdrop by solving coverage and straight foreground once on the current photo grid. */
export function renderSilhouetteCutout(
  crop: RgbCrop, alpha: Uint8Array, band: Uint8Array, backdrop: Rgb | null, softness: number, pixelsPerMattePixel: number,
): { patch: RgbCrop; writes: Uint8Array } {
  const { width, height, data } = crop;
  const out = data.slice();
  const writes = new Uint8Array(alpha.length);
  const target = backdrop?.map(value => SRGB8_TO_LINEAR[value]!) ?? [0, 0, 0];
  const backdropPixel = backdrop ? [...backdrop, 255] : [0, 0, 0, 0];
  // Bilinear projection spreads the uncertain strip over several native pixels. The atlas band
  // still limits where the fit can change the silhouette outside the original edit matte.
  const scale = Math.max(1, Math.min(12, pixelsPerMattePixel));
  const contour = markContour(alpha, width, height, Math.ceil(3 * scale));
  const distance = Math.ceil(7 * scale);
  const depth = Math.max(2, Math.ceil(scale));
  const fronts = new Int32Array(EDGE_DIRECTIONS.length * 2);
  const backs = new Int32Array(fronts.length);
  const separations = new Float64Array(fronts.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x, p = i * 4;
      const prior = 1 - alpha[i]! / 255;
      if (prior === 1 && !band[i]) continue;
      const originalAlpha = data[p + 3]! / 255;
      let coverage = Math.min(prior, originalAlpha);
      let front = -1, back = -1;
      let useCoreColour = false;
      if ((contour[i] || band[i]) && originalAlpha === 1) {
        const r = SRGB8_TO_LINEAR[data[p]!]!, g = SRGB8_TO_LINEAR[data[p + 1]!]!, b = SRGB8_TO_LINEAR[data[p + 2]!]!;
        let strongest = MIN_SEPARATION_SQUARED;
        let best = Infinity;
        for (let direction = 0; direction < fronts.length; direction++) {
          const [ux, uy] = EDGE_DIRECTIONS[direction >> 1]!;
          const sign = direction % 2 ? 1 : -1;
          const dx = ux * sign, dy = uy * sign;
          const f = backdropEndpoint(crop, alpha, x, y, dx, dy, true, distance, depth);
          const s = f < 0 ? -1 : backdropEndpoint(crop, alpha, x, y, -dx, -dy, false, distance, depth);
          fronts[direction] = f;
          backs[direction] = s;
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
          const f = fronts[direction]!, s = backs[direction]!;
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
              if (Math.abs(lumaDirection) < 0.08 || !neutralBackdropContinues(crop, alpha, s, -ux * sign, -uy * sign)) continue;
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
          const span = Math.abs((f / 4) % width - (s / 4) % width) + Math.abs(Math.floor(f / 4 / width) - Math.floor(s / 4 / width));
          const score = error + (offLine ? 0.004 : 0) + 0.0005 * (a - prior) ** 2 + 0.0001 * span / distance;
          if (score >= best) continue;
          best = score;
          coverage = a < 0.015 ? 0 : a > 0.985 ? 1 : a;
          front = f;
          back = s;
          useCoreColour = offLine;
        }
      }
      if (coverage === 1 && originalAlpha === 1) continue;
      const shaped = coverage === 0 || coverage === 1 || softness === 1 ? coverage
        : softness === 0 ? Number(coverage >= 0.5) : Math.max(0, Math.min(1, 0.5 + (coverage - 0.5) / softness));
      const finalAlpha = Math.min(shaped, originalAlpha);
      writes[i] = 255;
      if (finalAlpha === 0) {
        out.set(backdropPixel, p);
        continue;
      }
      out[p + 3] = backdrop ? 255 : Math.round(finalAlpha * 255);
      for (let c = 0; c < 3; c++) {
        const observed = SRGB8_TO_LINEAR[data[p + c]!]!;
        let straight = observed;
        if (front >= 0 && coverage > 0 && coverage < 1) {
          const f = SRGB8_TO_LINEAR[data[front + c]!]!, s = SRGB8_TO_LINEAR[data[back + c]!]!;
          // Solve I = aF + (1-a)B with a foreground prior at low coverage to limit noise amplification.
          const residual = observed - coverage * f - (1 - coverage) * s;
          straight = useCoreColour ? f
            : Math.max(0, Math.min(1, f + coverage * residual / (coverage ** 2 + 0.01 * (1 - coverage) ** 2)));
        }
        out[p + c] = encodeLinear(backdrop ? finalAlpha * straight + (1 - finalAlpha) * target[c]! : straight);
      }
    }
  }
  return { patch: { ...crop, data: out }, writes };
}

export function copyLayerEdgeReplay(replay: LayerEdgeReplay): LayerEdgeReplay {
  if (replay.kind === 'background') return { ...replay, source: structuredClone(replay.source) };
  if (replay.kind === 'silhouette') return { ...replay, backdrop: replay.backdrop ? [...replay.backdrop] : null,
    matte: { alpha: replay.matte.alpha.slice(), band: replay.matte.band.slice() } };
  return {
    ...replay,
    matte: { ...replay.matte, alpha: replay.matte.alpha.slice(), band: replay.matte.band.slice() },
    patch: { ...replay.patch, data: replay.patch.data.slice() },
    ...(replay.fallback ? { fallback: { ...replay.fallback, data: replay.fallback.data.slice() } } : {}),
    ...(replay.solverAlpha ? { solverAlpha: replay.solverAlpha.slice() } : {}),
  };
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
  for (let y = 0; y < height; y++) {
    const sy = Math.max(0, Math.min(patch.height - 1, mapY(y)));
    const y0 = Math.floor(sy), y1 = Math.min(y0 + 1, patch.height - 1), fy = sy - y0;
    for (let x = 0; x < width; x++) {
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
