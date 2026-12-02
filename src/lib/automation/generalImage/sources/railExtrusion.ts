import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import type { Raster, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { tightBounds } from '@/lib/automation/generalImage/matteExpr';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Size } from '@/lib/marketplace/types';
import { SourceUnavailableError } from './types';

export const MAX_RAIL_CROP_AREA = 256 * 256;
export const MAX_RAIL_SPAN = 144;
const MAX_SHIFT = 3;
const FLANK_ROWS = 7;
const WITNESS_PAD = 12;
const WORKING_SCALE: Size = { width: 1, height: 1 };
const MAX_AXIS_GRADIENT_RATIO = 0.35;

export interface RailGeometry {
  readonly tx: number;
  readonly ty: number;
  readonly left: number;
  readonly right: number;
  readonly first: number;
  readonly last: number;
}

export interface RailExtrusion extends RailGeometry {
  readonly leftProfile: Float64Array;
  readonly rightProfile: Float64Array;
  readonly spacing: number;
  readonly shift: number;
  readonly junction?: RailJunction;
}

interface RailBand {
  readonly profile: Float64Array;
  readonly first: number;
  readonly low: number;
  readonly high: number;
  readonly centre: number;
  readonly strength: number;
  readonly background: readonly number[];
  readonly response: readonly number[];
}

interface RailJunction {
  readonly kind: 'tee' | 'elbow';
  readonly primary: RailBand;
  readonly stem: RailBand;
  readonly primaryDirection: number;
  readonly stemDirection: number;
  readonly stemNormal: number;
}

interface Flank {
  readonly profile: Float64Array;
  readonly stable: boolean;
  readonly anisotropic: boolean;
  readonly flat: boolean;
}

function surroundTangent(crop: RgbCrop, excluded: Uint8Array, scale: Size) {
  const { width, height, data } = crop;
  let x0 = width, y0 = height, x1 = 0, y1 = 0, inside = 0;
  for (let i = 0; i < excluded.length; i++) {
    if (!excluded[i]) continue;
    const x = i % width, y = Math.floor(i / width);
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
    inside += Number(excluded[i] === 255);
  }
  if (inside < 24 * scale.width * scale.height) return null;
  const padX = Math.ceil(9 * scale.width), padY = Math.ceil(9 * scale.height);
  let xx = 0, yy = 0, xy = 0, fourX = 0, fourY = 0;
  for (let y = Math.max(1, y0 - padY); y <= Math.min(height - 2, y1 + padY); y++) {
    for (let x = Math.max(1, x0 - padX); x <= Math.min(width - 2, x1 + padX); x++) {
      const i = y * width + x;
      if (excluded[i] || excluded[i - 1] || excluded[i + 1] || excluded[i - width] || excluded[i + width]
        || data[4 * i + 3] !== 255 || data[4 * (i - 1) + 3] !== 255 || data[4 * (i + 1) + 3] !== 255
        || data[4 * (i - width) + 3] !== 255 || data[4 * (i + width) + 3] !== 255) continue;
      for (let c = 0; c < 3; c++) {
        const dx = (data[4 * (i + 1) + c]! - data[4 * (i - 1) + c]!) * scale.width;
        const dy = (data[4 * (i + width) + c]! - data[4 * (i - width) + c]!) * scale.height;
        xx += dx * dx;
        yy += dy * dy;
        xy += dx * dy;
        const energy = dx * dx + dy * dy;
        if (energy < 16) continue;
        // Orthogonal gradients cancel in the ordinary tensor but agree modulo a quarter turn.
        const a = dx * dx - dy * dy, b = 2 * dx * dy;
        fourX += (a * a - b * b) / energy;
        fourY += 2 * a * b / energy;
      }
    }
  }
  if (!xx && !yy) return null;
  const angle = Math.atan2(2 * xy, xx - yy) * 0.5 + Math.PI / 2;
  const energy = xx + yy;
  const orthogonal = Math.hypot(fourX, fourY) > 0.7 * energy && Math.hypot(xx - yy, 2 * xy) < 0.92 * energy
    ? Math.atan2(fourY, fourX) / 4 : null;
  return { tx: Math.cos(angle), ty: Math.sin(angle), orthogonal };
}

function rectifiedGeometry(
  crop: RgbCrop, excluded: Uint8Array, tx: number, ty: number, grid: Pick<SamplingGrid, 'x' | 'y'>,
): RailGeometry | null {
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (let i = 0; i < excluded.length; i++) {
    if (!excluded[i]) continue;
    const x = grid.x(i % crop.width), y = grid.y(Math.floor(i / crop.width));
    const u = tx * x + ty * y, v = -ty * x + tx * y;
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  if (maxU - minU < 5 || maxU - minU > MAX_RAIL_SPAN || maxV - minV < 5 || maxV - minV > MAX_RAIL_SPAN) return null;
  return {
    tx, ty, left: minU - 5, right: maxU + 5,
    first: Math.floor(minV) - MAX_SHIFT - 1, last: Math.ceil(maxV) + MAX_SHIFT + 1,
  };
}

interface SamplingGrid {
  readonly x: (x: number) => number;
  readonly y: (y: number) => number;
  readonly spacing: number;
}

const workingGrid: SamplingGrid = { x: x => x, y: y => y, spacing: 1 };

function sampleClean(
  crop: RgbCrop, excluded: Uint8Array, x: number, y: number, samples: Float64Array, offset: number,
): boolean {
  const col = Math.floor(x), row = Math.floor(y), dx = x - col, dy = y - row;
  const { width, height, data } = crop;
  if (col < 0 || row < 0 || col + 1 >= width || row + 1 >= height) return false;
  const a = row * width + col, b = a + width;
  if (excluded[a] || excluded[a + 1] || excluded[b] || excluded[b + 1]
    || data[a * 4 + 3] !== 255 || data[(a + 1) * 4 + 3] !== 255
    || data[b * 4 + 3] !== 255 || data[(b + 1) * 4 + 3] !== 255) return false;
  for (let c = 0; c < 3; c++) {
    const top = SRGB8_TO_LINEAR[data[a * 4 + c]!]! * (1 - dx)
      + SRGB8_TO_LINEAR[data[(a + 1) * 4 + c]!]! * dx;
    const bottom = SRGB8_TO_LINEAR[data[b * 4 + c]!]! * (1 - dx)
      + SRGB8_TO_LINEAR[data[(b + 1) * 4 + c]!]! * dx;
    samples[offset + c] = top * (1 - dy) + bottom * dy;
  }
  return true;
}

function measureFlank(
  crop: RgbCrop, excluded: Uint8Array, geometry: RailGeometry, center: number, grid: SamplingGrid, allowFlat = false,
): Flank | null {
  const { tx, ty, first, last } = geometry;
  const count = Math.round((last - first) / grid.spacing) + 1;
  const stride = count * 3;
  const samples = new Float64Array(stride * FLANK_ROWS);
  const profile = new Float64Array(stride);
  const values = new Float64Array(FLANK_ROWS);
  const along = new Float64Array(FLANK_ROWS - 1);
  const low = [1, 1, 1], high = [0, 0, 0];
  let across = 0, residual = 0, contrast = 0;
  for (let row = 0; row < FLANK_ROWS; row++) {
    const u = center + row - (FLANK_ROWS - 1) / 2;
    for (let j = 0; j < count; j++) {
      const v = first + j * grid.spacing;
      if (!sampleClean(crop, excluded, grid.x(tx * u - ty * v), grid.y(ty * u + tx * v), samples, row * stride + j * 3)) return null;
    }
  }
  for (let i = 0; i < stride; i++) {
    for (let row = 0; row < FLANK_ROWS; row++) values[row] = samples[row * stride + i]!;
    values.sort();
    const median = values[(FLANK_ROWS - 1) / 2]!;
    profile[i] = median;
    if (allowFlat) {
      const c = i % 3;
      low[c] = Math.min(low[c]!, values[0]!);
      high[c] = Math.max(high[c]!, values[FLANK_ROWS - 1]!);
    }
    for (let row = 0; row < FLANK_ROWS; row++) {
      const offset = row * stride + i;
      residual += (samples[offset]! - median) ** 2;
      if (row > 0) along[row - 1]! += (samples[offset]! - samples[offset - stride]!) ** 2;
      if (i >= 3) across += ((samples[offset]! - samples[offset - 3]!) / grid.spacing) ** 2;
    }
    if (i >= 3) contrast += ((median - profile[i - 3]!) / grid.spacing) ** 2;
  }
  const flat = allowFlat && low.every((value, c) => encodeLinear(high[c]!) - encodeLinear(value) <= 10);
  if (!across || !contrast) return flat ? { profile, anisotropic: false, stable: false, flat } : null;
  // One unrelated edge can occupy only one row. Check the worst longitudinal
  // transition on each flank so averaging cannot hide a corner.
  const anisotropic = Math.max(...along) * FLANK_ROWS <= across * MAX_AXIS_GRADIENT_RATIO ** 2;
  return { profile, anisotropic, stable: residual <= 0.45 * FLANK_ROWS * contrast, flat };
}

function sampleProfile(profile: Float64Array, index: number, channel: number): number {
  const left = Math.max(0, Math.min(profile.length / 3 - 2, Math.floor(index)));
  const t = Math.max(0, Math.min(1, index - left));
  return profile[left * 3 + channel]! * (1 - t) + profile[(left + 1) * 3 + channel]! * t;
}

function profileAgreement(left: Float64Array, right: Float64Array, shift: number, margin: number) {
  const count = left.length / 3 - 2 * margin;
  let covariance = 0, aEnergy = 0, bEnergy = 0, gradCross = 0, gradA = 0, gradB = 0, residual = 0;
  for (let c = 0; c < 3; c++) {
    let aSum = 0, bSum = 0, aa = 0, bb = 0, ab = 0;
    let aLast = left[(margin - 1) * 3 + c]!, bLast = sampleProfile(right, margin - 1 + shift, c);
    for (let j = margin; j < margin + count; j++) {
      const a = left[j * 3 + c]!, b = sampleProfile(right, j + shift, c);
      aSum += a;
      bSum += b;
      aa += a * a;
      bb += b * b;
      ab += a * b;
      const da = a - aLast, db = b - bLast;
      gradCross += da * db;
      gradA += da * da;
      gradB += db * db;
      residual += (a - b) ** 2;
      aLast = a;
      bLast = b;
    }
    covariance += ab - aSum * bSum / count;
    aEnergy += aa - aSum * aSum / count;
    bEnergy += bb - bSum * bSum / count;
  }
  return {
    profile: covariance / Math.sqrt(aEnergy * bEnergy),
    gradient: gradCross / Math.sqrt(gradA * gradB),
    residual: residual / Math.max(aEnergy, bEnergy),
  };
}

function hasDistinctCrossSection(profile: Float64Array, margin: number, spacing: number): boolean {
  const first = margin * 3, end = profile.length - margin * 3;
  const gradients = new Float64Array(end - first);
  let hasMultipleBands = false;
  for (let c = 0; c < 3; c++) {
    let previousSign = 0, reversals = 0;
    for (let i = first + c; i < end; i += 3) {
      gradients[i - first] = profile[i]! - profile[i - 3]!;
      const difference = encodeLinear(profile[i]!) - encodeLinear(profile[i - 3]!);
      if (Math.abs(difference) < 5 * spacing) continue;
      const sign = Math.sign(difference);
      if (previousSign && previousSign !== sign) reversals++;
      previousSign = sign;
    }
    hasMultipleBands ||= reversals >= 2;
  }
  if (!hasMultipleBands) return false;

  // A repeating cross-section is donor texture. Keep its phase decision with the donor path.
  for (let lag = Math.ceil(4 / spacing) * 3; lag <= gradients.length / 2; lag += 3) {
    let residual = 0, energy = 0;
    for (let i = 0; i < gradients.length - lag; i++) {
      const a = gradients[i]!, b = gradients[i + lag]!;
      energy += a * a + b * b;
      residual += (a - b) ** 2;
    }
    if (energy > 0 && residual <= 0.08 * energy) return false;
  }
  return true;
}

function fitProfiles(
  crop: RgbCrop, excluded: Uint8Array, geometry: RailGeometry, grid: SamplingGrid, requireAnisotropy: boolean,
): RailExtrusion | null {
  const left = measureFlank(crop, excluded, geometry, geometry.left, grid);
  const right = measureFlank(crop, excluded, geometry, geometry.right, grid);
  if (!left?.stable || !right?.stable || (requireAnisotropy && (!left.anisotropic || !right.anisotropic))) return null;
  const margin = Math.ceil(MAX_SHIFT / grid.spacing);
  // A single highlight or silhouette does not witness the profile of a multi-band moulding.
  if (!hasDistinctCrossSection(left.profile, margin, grid.spacing)
    || !hasDistinctCrossSection(right.profile, margin, grid.spacing)) return null;
  let bestShift = 0, bestAgreement = -Infinity;
  for (let shift = -MAX_SHIFT; shift <= MAX_SHIFT; shift += 0.25) {
    const evidence = profileAgreement(left.profile, right.profile, shift / grid.spacing, margin);
    if (!(evidence.profile >= 0.88 && evidence.gradient >= 0.72 && evidence.residual <= 0.55)) continue;
    const agreement = evidence.profile + evidence.gradient - evidence.residual;
    if (agreement <= bestAgreement) continue;
    bestShift = shift;
    bestAgreement = agreement;
  }
  if (!Number.isFinite(bestAgreement)) return null;
  return { ...geometry, leftProfile: left.profile, rightProfile: right.profile, spacing: grid.spacing, shift: bestShift };
}

function rgbDifference(a: readonly number[], b: readonly number[]) {
  return Math.max(...a.map((value, c) => Math.abs(value - b[c]!)));
}

function isolateBand(flank: Flank, geometry: RailGeometry, spacing: number): RailBand | null {
  const { profile } = flank;
  const colorAt = (p: number) => [0, 1, 2].map(c => encodeLinear(profile[3 * p + c]!));
  const count = profile.length / 3;
  const left = colorAt(0), right = colorAt(count - 1);
  if (rgbDifference(left, right) > 10) return null;
  const background = left.map((value, c) => (value + right[c]!) / 2);
  const contrasts = Array.from({ length: count }, (_, i) => rgbDifference(colorAt(i), background));
  const strength = Math.max(...contrasts);
  if (strength < 22) return null;
  const threshold = Math.max(8, strength * 0.18);
  const low = contrasts.findIndex(value => value >= threshold);
  let high = count - 1;
  while (contrasts[high]! < threshold) high--;
  const margin = Math.ceil((MAX_SHIFT + 1) / spacing);
  if (low < margin || high >= count - margin || (high - low) * spacing < 1 || (high - low) * spacing > 28) return null;
  // A second stripe beyond a flat interval is a competing phase, not part of this junction.
  let energy = 0, moment = 0, gap = 0;
  for (let i = low; i <= high; i++) {
    gap = contrasts[i]! < threshold / 2 ? gap + 1 : 0;
    if (gap * spacing > 2) return null;
    energy += contrasts[i]!;
    moment += i * contrasts[i]!;
  }
  const response = colorAt(contrasts.indexOf(strength)).map((value, c) =>
    SRGB8_TO_LINEAR[value]! - SRGB8_TO_LINEAR[Math.round(background[c]!)]!);
  return { profile, first: geometry.first, low: geometry.first + low * spacing,
    high: geometry.first + high * spacing, centre: geometry.first + moment / energy * spacing, strength, background, response };
}

function orthogonalArms(crop: RgbCrop, excluded: Uint8Array, geometry: RailGeometry, grid: SamplingGrid) {
  const left = measureFlank(crop, excluded, geometry, geometry.left, grid, true);
  const right = measureFlank(crop, excluded, geometry, geometry.right, grid, true);
  if (!left || !right) return null;
  const classify = (flank: Flank) => {
    // A closed arm has no preferred direction. Require low variation across the
    // whole flank, since the median alone can hide a rail on some scanlines.
    if (flank.flat) return { band: null, background: [0, 1, 2].map(c => encodeLinear(flank.profile[c]!)) };
    if (!flank.stable || !flank.anisotropic) return null;
    const band = isolateBand(flank, geometry, grid.spacing);
    return band ? { band, background: band.background } : null;
  };
  const a = classify(left), b = classify(right);
  return a && b ? [a, b] as const : null;
}

function sameBand(a: RailBand, b: RailBand, spacing: number, reversed = false) {
  const width = a.high - a.low;
  if (Math.abs(width - (b.high - b.low)) > 1.5 || rgbDifference(a.background, b.background) > 10
    || Math.abs(a.strength - b.strength) > 0.25 * Math.max(a.strength, b.strength)) return false;
  let error = 0, count = 0;
  for (let d = -width / 2; d <= width / 2; d += spacing) {
    for (let c = 0; c < 3; c++) {
      const p = sampleProfile(a.profile, (a.centre - a.first + d) / spacing, c);
      const q = sampleProfile(b.profile, (b.centre - b.first + (reversed ? -d : d)) / spacing, c);
      error += Math.abs(encodeLinear(p) - encodeLinear(q));
      count++;
    }
  }
  return error / count <= Math.max(6, a.strength * 0.2);
}

function fitOrderedRails(
  crop: RgbCrop, excluded: Uint8Array, angle: number, pixels: Pick<SamplingGrid, 'x' | 'y'>, grid: SamplingGrid,
): RailExtrusion | null {
  let primary = rectifiedGeometry(crop, excluded, Math.cos(angle), Math.sin(angle), pixels);
  let perpendicular = rectifiedGeometry(crop, excluded, -Math.sin(angle), Math.cos(angle), pixels);
  if (!primary || !perpendicular) return null;
  let mainBands = orthogonalArms(crop, excluded, primary, grid);
  let crossBands = orthogonalArms(crop, excluded, perpendicular, grid);
  if (!mainBands || !crossBands) return null;
  if (crossBands.every(arm => arm.band)) {
    [mainBands, crossBands] = [crossBands, mainBands];
    [primary, perpendicular] = [perpendicular, primary];
    // The old main direction is the negative perpendicular to the new one.
    crossBands = [crossBands[1], crossBands[0]];
  }
  const [a, b] = mainBands.map(arm => arm.band), [c, d] = crossBands.map(arm => arm.band);
  const rail = a ?? b, stem = c ?? d;
  if (!rail || !stem || (c && d)
    || [...mainBands, ...crossBands].some(arm => rgbDifference(rail.background, arm.background) > 10)) return null;
  const alignment = rail.response.reduce((dot, value, i) => dot + value * stem.response[i]!, 0);
  if (alignment < 0.8 * Math.hypot(...rail.response) * Math.hypot(...stem.response)) return null;
  const mainDirection = a ? -1 : 1, stemDirection = c ? -1 : 1;
  // In the reversed orientation the stem's profile coordinate itself still uses the old frame.
  const stemNormal = Math.sign(primary.tx * -perpendicular.ty + primary.ty * perpendicular.tx);
  const stemU = stem.centre * stemNormal;
  const joinX = (primary.tx * stemU - primary.ty * rail.centre);
  const joinY = (primary.ty * stemU + primary.tx * rail.centre);
  const x = Math.round(grid.x(joinX)), y = Math.round(grid.y(joinY));
  if (x < 0 || y < 0 || x >= crop.width || y >= crop.height || excluded[y * crop.width + x] !== 255) return null;

  if (a && b) {
    if (Math.abs(a.centre - b.centre) > MAX_SHIFT || !sameBand(a, b, grid.spacing)) return null;
  } else if (!sameBand(rail, stem, grid.spacing, stemDirection !== mainDirection * stemNormal)) {
    return null;
  }
  return { ...primary, spacing: grid.spacing, shift: a && b ? b.centre - a.centre : 0,
    leftProfile: (a ?? rail).profile, rightProfile: (b ?? rail).profile,
    junction: { kind: a && b ? 'tee' : 'elbow', primary: rail, stem: { ...stem, centre: stemU },
      primaryDirection: mainDirection, stemDirection, stemNormal } };
}

export function fitRailExtrusion(
  crop: RgbCrop, excluded: Uint8Array, requireAnisotropy = true, scale: Size = WORKING_SCALE,
  evidence?: (stage: 'orthogonal-fit') => void,
): RailExtrusion | null {
  const area = crop.width * crop.height;
  if (area > MAX_RAIL_CROP_AREA * scale.width * scale.height || excluded.length !== area) return null;
  const tangent = surroundTangent(crop, excluded, scale);
  if (!tangent) return null;
  // Fit lengths and flank offsets in working pixels, but read the flank colours from the native raster.
  const density = Math.min(scale.width, scale.height);
  const pixels = scale === WORKING_SCALE ? workingGrid : {
    x: (x: number) => x / scale.width, y: (y: number) => y / scale.height,
  };
  const grid: SamplingGrid = scale === WORKING_SCALE ? workingGrid : {
    x: x => x * scale.width, y: y => y * scale.height,
    spacing: density >= 4 ? 0.25 : density > 1 ? 0.5 : 1,
  };
  if (requireAnisotropy && tangent.orthogonal !== null) {
    evidence?.('orthogonal-fit');
    const junction = fitOrderedRails(crop, excluded, tangent.orthogonal, pixels, grid);
    if (junction) return junction;
  }
  const geometry = rectifiedGeometry(crop, excluded, tangent.tx, tangent.ty, pixels);
  return geometry ? fitProfiles(crop, excluded, geometry, grid, requireAnisotropy) : null;
}

export function fillNativeRailExtrusion(
  crop: RgbCrop, alpha: Uint8Array, excluded: Uint8Array, raster: Raster, scale: Size,
): RgbCrop {
  const bounds = tightBounds(excluded, crop.width, crop.height);
  const padX = Math.ceil(WITNESS_PAD * scale.width), padY = Math.ceil(WITNESS_PAD * scale.height);
  const markX = crop.roi.x + bounds.x, markY = crop.roi.y + bounds.y;
  const x = Math.max(0, markX - padX), y = Math.max(0, markY - padY);
  const width = Math.min(raster.width, markX + bounds.width + padX) - x;
  const height = Math.min(raster.height, markY + bounds.height + padY) - y;
  if (!bounds.width || width * height > MAX_RAIL_CROP_AREA * scale.width * scale.height) {
    throw new SourceUnavailableError('fill:extrude-rail', COPY.railCrossSectionUnavailable);
  }
  // The native matte ROI has ring padding. The witness needs the same wider read context as the preview.
  const witnessMask = new Uint8Array(width * height);
  for (let row = 0; row < bounds.height; row++) {
    const from = (bounds.y + row) * crop.width + bounds.x;
    const to = (markY + row - y) * width + markX - x;
    witnessMask.set(excluded.subarray(from, from + bounds.width), to);
  }
  const roi = { x, y, width, height };
  const witness = { width, height, roi, data: sliceDestinationRoi(raster, roi) };
  const rail = fitRailExtrusion(witness, witnessMask, true, scale);
  if (!rail) throw new SourceUnavailableError('fill:extrude-rail', COPY.railCrossSectionUnavailable);
  // Rebase the fit to the writable crop. The expanded context supplies samples only.
  const offsetX = crop.roi.x - x, offsetY = crop.roi.y - y;
  return renderRailExtrusion(crop, alpha, rail, x => (x + offsetX) / scale.width, y => (y + offsetY) / scale.height);
}

/** Confirm a proposed crossing using only the two clean flanks of its local window. */
export function fitRailCrossing(crop: RgbCrop, excluded: Uint8Array, geometry: RailGeometry): RailExtrusion | null {
  if (crop.width * crop.height > MAX_RAIL_CROP_AREA || excluded.length !== crop.width * crop.height
    || geometry.right - geometry.left > MAX_RAIL_SPAN + 10 || geometry.last - geometry.first > MAX_RAIL_SPAN) return null;
  return fitProfiles(crop, excluded, geometry, workingGrid, true);
}

export function renderRailExtrusion(
  crop: RgbCrop, alpha: Uint8Array, rail: RailExtrusion,
  toWorkingX = workingGrid.x, toWorkingY = workingGrid.y,
): RgbCrop {
  const { tx, ty, left, right, first, spacing, shift, leftProfile, rightProfile, junction } = rail;
  const data = crop.data.slice();
  for (let y = 0; y < crop.height; y++) {
    const py = toWorkingY(y);
    for (let x = 0; x < crop.width; x++) {
      const i = y * crop.width + x;
      if (alpha[i] !== 255 || data[i * 4 + 3] !== 255) continue;
      const px = toWorkingX(x);
      const u = tx * px + ty * py, v = -ty * px + tx * py;
      const t = Math.max(0, Math.min(1, (u - left) / (right - left)));
      const a = (v - first - t * shift) / spacing, b = a + shift / spacing;
      let useStem = false;
      if (junction?.kind === 'tee') {
        const contact = junction.stemDirection < 0 ? junction.primary.low : junction.primary.high;
        const normal = u * junction.stemNormal;
        useStem = (v - contact - t * shift) * junction.stemDirection > 0
          && normal >= junction.stem.low - 1 && normal <= junction.stem.high + 1;
      } else if (junction) {
        // Both arms reach the bisector with the same signed distance into the band.
        const alongMain = (u - junction.stem.centre) * junction.primaryDirection;
        const alongStem = (v - junction.primary.centre) * junction.stemDirection;
        useStem = alongStem > alongMain;
      }
      for (let c = 0; c < 3; c++) {
        const main = sampleProfile(leftProfile, a, c) * (1 - t) + sampleProfile(rightProfile, b, c) * t;
        data[i * 4 + c] = encodeLinear(useStem && junction
          ? sampleProfile(junction.stem.profile, (u * junction.stemNormal - junction.stem.first) / spacing, c)
          : main);
      }
    }
  }
  return { ...crop, data };
}

export function replayRailExtrusion(
  crop: RgbCrop, alpha: Uint8Array, excluded: Uint8Array, rail: RailExtrusion,
  toWorkingX: (x: number) => number, toWorkingY: (y: number) => number, affine: boolean,
): RgbCrop {
  const refine = Math.max(Math.abs(toWorkingX(1) - toWorkingX(0)), Math.abs(toWorkingY(1) - toWorkingY(0)));
  if (!affine || refine >= 1 || rail.junction) return renderRailExtrusion(crop, alpha, rail, toWorkingX, toWorkingY);
  const inverse = (map: (value: number) => number) => {
    const origin = map(0), scale = map(1) - origin;
    return (value: number) => (value - origin) / scale;
  };
  // A fine native cross-section can retain detail lost by the working resample.
  // If the native flanks fail the witness, evaluate the already witnessed profile at pixel centres.
  const native = fitProfiles(crop, excluded, rail, {
    x: inverse(toWorkingX), y: inverse(toWorkingY), spacing: refine <= 0.25 ? 0.25 : 0.5,
  }, true);
  return renderRailExtrusion(crop, alpha, native ?? rail, toWorkingX, toWorkingY);
}

/** Require actual loss of transverse structure before replacing an otherwise passing draft. */
export function missesWitnessedRail(existing: Raster, proposed: Raster, roi: RgbCrop['roi'], alpha: Uint8Array, rail: RailExtrusion): boolean {
  const useX = Math.abs(rail.ty) > Math.abs(rail.tx);
  if (rail.junction) {
    return missesRailGradient(existing, proposed, roi, alpha, useX)
      || missesRailGradient(existing, proposed, roi, alpha, !useX);
  }
  return missesRailGradient(existing, proposed, roi, alpha, useX);
}

function missesRailGradient(existing: Raster, proposed: Raster, roi: RgbCrop['roi'], alpha: Uint8Array, useX: boolean) {
  const stride = useX ? 1 : roi.width;
  const rasterStride = useX ? 4 : existing.width * 4;
  let strength = 0, gradientError = 0, colourError = 0, samples = 0;
  for (let y = Number(!useX); y < roi.height - Number(!useX); y++) {
    for (let x = Number(useX); x < roi.width - Number(useX); x++) {
      const i = y * roi.width + x;
      if (alpha[i] !== 255 || alpha[i - stride] !== 255 || alpha[i + stride] !== 255) continue;
      const o = ((roi.y + y) * existing.width + roi.x + x) * 4;
      for (let c = 0; c < 3; c++) {
        const k = o + c, low = k - rasterStride, high = k + rasterStride;
        const expected = proposed.data[high]! - proposed.data[low]!;
        if (Math.abs(expected) < 10) continue;
        const actual = existing.data[high]! - existing.data[low]!;
        strength += Math.abs(expected);
        gradientError += Math.abs(actual - expected);
        colourError += Math.abs(existing.data[k]! - proposed.data[k]!);
        samples++;
      }
    }
  }
  return samples >= 24 && gradientError > 0.5 * strength && colourError > 6 * samples;
}
