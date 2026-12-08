import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { labPlanes, type LabPlanes } from './removalWitnessKernel';

/**
 * Unmasked-sibling detector (removal witness cause 4): after a multi-instance clean-up (crumbs, specks, dust, lint),
 * finds instances of the same kind that the matte never covered and that therefore still sit in the draft.
 *
 * Pure and truth-free. It learns a signature from the removed instances in BEFORE (polarity, median Lab step against
 * the local surround, core radius range), then searches AFTER over `surface \ (removedMatte ∪ protected)` with a
 * local-median residual and keeps components that match the signature's sign, colour and scale. The background is a
 * tile median over search-eligible pixels only, so near the frame edge and the product boundary it is one-sided
 * (no mirror padding, protected pixels never vote). A self-calibrating clutter guard refuses (no findings, with the
 * reason) when the untouched surface holds matching blobs at more than `CLUTTER_DENSITY_MULTIPLE` times the removed
 * set's density: on such a surface "a speck like the removed ones" is the grain, not a miss.
 *
 * Not wired into any flow. The intended call (wave 4) runs on the removal working grid (<= ~1024 px long side),
 * with full-frame masks on that grid:
 *
 *   detectUnmaskedSiblings({ before, after: draft, removedMatte: fullFrameAlpha(matte), protectedMask, surfaceMask })
 *
 * `clusters[].box` is on the 0..10000 frame grid (x0, y0, x1, y1), ready for critic crops and repair findings.
 */

export type UnmaskedSiblingsRefusal =
  | 'size-mismatch'
  | 'no-removed-instances'
  | 'single-instance'
  | 'empty-surface'
  | 'clutter';

export interface UnmaskedSiblingsInput {
  readonly before: Raster;
  /** The clean-up draft on the same grid as `before`. */
  readonly after: Raster;
  /** Full-frame removal matte (non-zero = removed), one byte per pixel. */
  readonly removedMatte: Uint8Array;
  /** Full-frame protected mask (product, excluded regions); never searched and never votes in the background. */
  readonly protectedMask?: Uint8Array | null;
  /** Full-frame surface mask (where siblings may lie); null = the whole frame. */
  readonly surfaceMask?: Uint8Array | null;
  /** At most 6. */
  readonly maxFindings?: number;
}

export interface UnmaskedSiblingSignature {
  /** Removed instances with a measurable step against their surround. */
  readonly instances: number;
  readonly polarity: 'darker' | 'brighter';
  /** Median Lab step of the instances' cores against the local surround median. */
  readonly dL: number;
  readonly da: number;
  readonly db: number;
  /** Equivalent-disc radius of the instance cores, in pixels. */
  readonly radiusMin: number;
  readonly radiusMax: number;
}

export interface UnmaskedSiblingCluster {
  /** [x0, y0, x1, y1] on the 0..10000 frame grid. */
  readonly box: readonly [number, number, number, number];
  readonly areaPx: number;
  /** |mean Lab residual| of the component against the local surround median (Delta E 1976). */
  readonly contrastDe: number;
  /** Cosine between the component's Lab residual and the signature step. */
  readonly colorSim: number;
  /** Within 48 px of the frame border or 32 px of the protected region. */
  readonly nearEdge: boolean;
}

export interface UnmaskedSiblingsResult {
  readonly status: 'measured' | 'refused';
  readonly reason: UnmaskedSiblingsRefusal | null;
  readonly signature: UnmaskedSiblingSignature | null;
  /** All matching components found (the clusters list keeps the strongest `maxFindings`). */
  readonly missedSiblingCount: number;
  readonly clusters: readonly UnmaskedSiblingCluster[];
  /** missed / (missed + removed instances): the share of the instance set the matte did not cover. */
  readonly coverageGapFraction: number;
  /** (matching blobs per untouched-surface pixel) / (removed instances per surface pixel); null when not measured. */
  readonly densityRatio: number | null;
}

export const UNMASKED_SIBLINGS_MAX_FINDINGS = 6;
/** The clutter guard's stated multiple: refuse when the untouched surface is denser in matches than this x removed. */
export const CLUTTER_DENSITY_MULTIPLE = 2;
const MIN_INSTANCES = 2;
/** An instance (or a match) must step at least this far from its surround, Delta E. */
const MIN_STEP_DE = 2;
const Z_PIXEL = 3;
const Z_PEAK = 4.5;
const COLOR_SIM_MIN = 0.75;
/** Allowed chroma departure from the scaled signature chroma, as a share of max(signature chroma, 0.4 x |step|). */
const CHROMA_TOLERANCE = 0.5;
const SCALE_LO = 0.35;
const SCALE_HI = 2.5;
const MAX_ELONGATION = 4;
const EXCLUSION_DILATE = 2;
const FRAME_EDGE_PX = 48;
const PRODUCT_EDGE_PX = 32;
const SPREAD_FLOOR = 0.6;

function refused(reason: UnmaskedSiblingsRefusal, signature: UnmaskedSiblingSignature | null = null, densityRatio: number | null = null): UnmaskedSiblingsResult {
  return { status: 'refused', reason, signature, missedSiblingCount: 0, clusters: [], coverageGapFraction: 0, densityRatio };
}

function medianOf(values: Float32Array, count: number): number {
  const v = values.subarray(0, count).sort();
  const mid = count >> 1;
  return count % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
}

/** Square dilation by `radius` (separable max). */
function dilate(source: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const row = new Uint8Array(source.length);
  for (let y = 0; y < height; y += 1) {
    let last = -Infinity;
    for (let x = 0; x < width; x += 1) {
      if (source[y * width + x]) last = x;
      if (x - last <= radius) row[y * width + x] = 1;
    }
    last = Infinity;
    for (let x = width - 1; x >= 0; x -= 1) {
      if (source[y * width + x]) last = x;
      if (last - x <= radius) row[y * width + x] = 1;
    }
  }
  const out = new Uint8Array(source.length);
  for (let x = 0; x < width; x += 1) {
    let last = -Infinity;
    for (let y = 0; y < height; y += 1) {
      if (row[y * width + x]) last = y;
      if (y - last <= radius) out[y * width + x] = 1;
    }
    last = Infinity;
    for (let y = height - 1; y >= 0; y -= 1) {
      if (row[y * width + x]) last = y;
      if (last - y <= radius) out[y * width + x] = 1;
    }
  }
  return out;
}

/** 8-connected components of `select`; returns labels (0 = none, 1..count). */
function components(select: Uint8Array, width: number, height: number): { labels: Int32Array; count: number } {
  const labels = new Int32Array(select.length);
  const stack: number[] = [];
  let count = 0;
  for (let start = 0; start < select.length; start += 1) {
    if (!select[start] || labels[start]) continue;
    count += 1;
    labels[start] = count;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % width, y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const j = ny * width + nx;
          if (select[j] && !labels[j]) { labels[j] = count; stack.push(j); }
        }
      }
    }
  }
  return { labels, count };
}

interface TileField {
  readonly tile: number;
  readonly nx: number;
  readonly ny: number;
  /** Per-tile value per channel (NaN where the tile had too few voters before filling). */
  readonly values: Float32Array[];
}

/**
 * Per-tile median of each channel over `voters`, holes filled from the nearest valid tiles. Border tiles only see
 * in-frame pixels and tiles at the product only see surface pixels: the median there is one-sided by construction.
 */
function tileMedians(channels: readonly Float32Array[], voters: Uint8Array, width: number, height: number, tile: number): TileField | null {
  const nx = Math.ceil(width / tile), ny = Math.ceil(height / tile);
  const values = channels.map(() => new Float32Array(nx * ny).fill(Number.NaN));
  const scratch = new Float32Array(tile * tile);
  const minVoters = Math.max(8, Math.floor(tile * tile * 0.15));
  let any = false;
  for (let ty = 0; ty < ny; ty += 1) {
    for (let tx = 0; tx < nx; tx += 1) {
      const x0 = tx * tile, y0 = ty * tile, x1 = Math.min(width, x0 + tile), y1 = Math.min(height, y0 + tile);
      channels.forEach((plane, c) => {
        let k = 0;
        for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) {
          const i = y * width + x;
          if (voters[i]) scratch[k++] = plane[i]!;
        }
        if (k >= minVoters) { values[c]![ty * nx + tx] = medianOf(scratch, k); any = true; }
      });
    }
  }
  if (!any) return null;
  // Fill empty tiles by repeated 8-neighbour averaging of valid ones (product interiors, matte-covered tiles).
  for (let pass = 0; pass < nx + ny; pass += 1) {
    let missing = 0;
    for (const v of values) {
      const next = v.slice();
      for (let ty = 0; ty < ny; ty += 1) for (let tx = 0; tx < nx; tx += 1) {
        const k = ty * nx + tx;
        if (!Number.isNaN(v[k]!)) continue;
        let sum = 0, m = 0;
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
          const ux = tx + dx, uy = ty + dy;
          if (ux < 0 || uy < 0 || ux >= nx || uy >= ny) continue;
          const w = v[uy * nx + ux]!;
          if (!Number.isNaN(w)) { sum += w; m += 1; }
        }
        if (m) next[k] = sum / m; else missing += 1;
      }
      v.set(next);
    }
    if (!missing) break;
  }
  return { tile, nx, ny, values };
}

/** Bilinear interpolation of a tile field between tile centres, clamped (not mirrored) at the frame. */
function interpolate(field: TileField, channel: number, width: number, height: number): Float32Array {
  const { tile, nx, ny } = field;
  const v = field.values[channel]!;
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const fy = Math.min(ny - 1, Math.max(0, (y + 0.5) / tile - 0.5));
    const y0 = Math.floor(fy), y1 = Math.min(ny - 1, y0 + 1), wy = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = Math.min(nx - 1, Math.max(0, (x + 0.5) / tile - 0.5));
      const x0 = Math.floor(fx), x1 = Math.min(nx - 1, x0 + 1), wx = fx - x0;
      const top = v[y0 * nx + x0]! * (1 - wx) + v[y0 * nx + x1]! * wx;
      const bottom = v[y1 * nx + x0]! * (1 - wx) + v[y1 * nx + x1]! * wx;
      out[y * width + x] = top * (1 - wy) + bottom * wy;
    }
  }
  return out;
}

function background(lab: LabPlanes, voters: Uint8Array, width: number, height: number, tile: number): LabPlanes | null {
  const field = tileMedians([lab.l, lab.a, lab.b], voters, width, height, tile);
  if (!field) return null;
  return { l: interpolate(field, 0, width, height), a: interpolate(field, 1, width, height), b: interpolate(field, 2, width, height) };
}

interface Instance { readonly dL: number; readonly da: number; readonly db: number; readonly radius: number }

function medianList(values: readonly number[]): number {
  const v = Float32Array.from(values);
  return medianOf(v, v.length);
}

/** Each matte component's core step against the surround median, from BEFORE. */
function learnInstances(lab: LabPlanes, bg: LabPlanes, matte: Uint8Array, width: number, height: number): Instance[] {
  const { labels, count } = components(matte, width, height);
  const members: number[][] = Array.from({ length: count }, () => []);
  for (let i = 0; i < labels.length; i += 1) if (labels[i]) members[labels[i]! - 1]!.push(i);
  const out: Instance[] = [];
  for (const px of members) {
    const mag = px.map(i => Math.hypot(lab.l[i]! - bg.l[i]!, lab.a[i]! - bg.a[i]!, lab.b[i]! - bg.b[i]!));
    const sorted = Float32Array.from(mag).sort();
    const peak = sorted[Math.floor((sorted.length - 1) * 0.95)]!;
    if (peak < MIN_STEP_DE) continue;
    const core = px.filter((_, k) => mag[k]! >= 0.5 * peak);
    const step = (plane: Float32Array, base: Float32Array) => medianList(core.map(i => plane[i]! - base[i]!));
    out.push({ dL: step(lab.l, bg.l), da: step(lab.a, bg.a), db: step(lab.b, bg.b), radius: Math.sqrt(core.length / Math.PI) });
  }
  return out;
}

/** Two-pass chamfer (3-4) distance in pixels to the nearest `source` pixel. */
function distanceTo(source: Uint8Array, width: number, height: number): Float32Array {
  const INF = 1 << 28;
  const d = new Int32Array(width * height);
  for (let i = 0; i < d.length; i += 1) d[i] = source[i] ? 0 : INF;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    let v = d[i]!;
    if (x > 0) v = Math.min(v, d[i - 1]! + 3);
    if (y > 0) {
      v = Math.min(v, d[i - width]! + 3);
      if (x > 0) v = Math.min(v, d[i - width - 1]! + 4);
      if (x < width - 1) v = Math.min(v, d[i - width + 1]! + 4);
    }
    d[i] = v;
  }
  for (let y = height - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1) {
    const i = y * width + x;
    let v = d[i]!;
    if (x < width - 1) v = Math.min(v, d[i + 1]! + 3);
    if (y < height - 1) {
      v = Math.min(v, d[i + width]! + 3);
      if (x < width - 1) v = Math.min(v, d[i + width + 1]! + 4);
      if (x > 0) v = Math.min(v, d[i + width - 1]! + 4);
    }
    d[i] = v;
  }
  return Float32Array.from(d, v => v / 3);
}

export function detectUnmaskedSiblings(input: UnmaskedSiblingsInput): UnmaskedSiblingsResult {
  const { before, after, removedMatte } = input;
  const width = before.width, height = before.height, n = width * height;
  const sized = (m: Uint8Array | null | undefined) => !m || m.length === n;
  if (after.width !== width || after.height !== height || removedMatte.length !== n
    || !sized(input.protectedMask) || !sized(input.surfaceMask) || before.data.length !== n * 4 || after.data.length !== n * 4) {
    return refused('size-mismatch');
  }
  const maxFindings = Math.max(0, Math.min(UNMASKED_SIBLINGS_MAX_FINDINGS, Math.floor(input.maxFindings ?? UNMASKED_SIBLINGS_MAX_FINDINGS)));

  const matte = new Uint8Array(n);
  let mattePixels = 0;
  for (let i = 0; i < n; i += 1) if (removedMatte[i]) { matte[i] = 1; mattePixels += 1; }
  if (!mattePixels) return refused('no-removed-instances');

  const protectedRaw = new Uint8Array(n);
  if (input.protectedMask) for (let i = 0; i < n; i += 1) if (input.protectedMask[i]) protectedRaw[i] = 1;
  const protectedWide = dilate(protectedRaw, width, height, EXCLUSION_DILATE);
  const matteWide = dilate(matte, width, height, EXCLUSION_DILATE);
  const surface = (i: number) => !input.surfaceMask || input.surfaceMask[i] !== 0;

  // 1) Signature from BEFORE: the surround votes, the matte and the product do not.
  const beforeLab = labPlanes(before);
  const signatureVoters = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (surface(i) && !matteWide[i] && !protectedWide[i]) signatureVoters[i] = 1;
  const FIRST_TILE = 24;
  const firstBg = background(beforeLab, signatureVoters, width, height, FIRST_TILE);
  if (!firstBg) return refused('empty-surface');
  const firstPass = learnInstances(beforeLab, firstBg, matte, width, height);
  if (!firstPass.length) return refused('no-removed-instances');
  // Re-learn with a tile matched to the instance scale (about 8 radii, so one instance is < 5% of a tile).
  const tile = Math.max(12, Math.min(64, Math.round(8 * Math.max(...firstPass.map(k => k.radius)))));
  const beforeBg = tile === FIRST_TILE ? firstBg : background(beforeLab, signatureVoters, width, height, tile)!;
  const instances = tile === FIRST_TILE ? firstPass : learnInstances(beforeLab, beforeBg, matte, width, height);
  if (!instances.length) return refused('no-removed-instances');
  if (instances.length < MIN_INSTANCES) return refused('single-instance');
  const sig = { dL: medianList(instances.map(k => k.dL)), da: medianList(instances.map(k => k.da)), db: medianList(instances.map(k => k.db)) };
  const sigNorm = Math.hypot(sig.dL, sig.da, sig.db);
  const radii = instances.map(k => k.radius);
  const signature: UnmaskedSiblingSignature = {
    instances: instances.length,
    polarity: sig.dL < 0 ? 'darker' : 'brighter',
    dL: sig.dL, da: sig.da, db: sig.db,
    radiusMin: Math.min(...radii), radiusMax: Math.max(...radii),
  };
  if (sigNorm < MIN_STEP_DE) return refused('no-removed-instances', signature);
  const ux = sig.dL / sigNorm, uy = sig.da / sigNorm, uz = sig.db / sigNorm;
  const sigChroma = Math.hypot(sig.da, sig.db);

  // 2) Local-median residual on AFTER over surface \ (matte ∪ protected), projected on the signature step.
  const search = new Uint8Array(n);
  let searchArea = 0, surfaceArea = 0;
  for (let i = 0; i < n; i += 1) {
    if (!surface(i) || protectedRaw[i]) continue;
    surfaceArea += 1;
    if (!matteWide[i] && !protectedWide[i]) { search[i] = 1; searchArea += 1; }
  }
  if (!searchArea) return refused('empty-surface', signature);
  const afterLab = labPlanes(after);
  const afterBg = background(afterLab, search, width, height, tile);
  if (!afterBg) return refused('empty-surface', signature);
  const proj = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (!search[i]) continue;
    proj[i] = (afterLab.l[i]! - afterBg.l[i]!) * ux + (afterLab.a[i]! - afterBg.a[i]!) * uy + (afterLab.b[i]! - afterBg.b[i]!) * uz;
  }
  // 3x3 mean over search pixels only (matched filter against pixel noise; one-sided at every exclusion edge).
  const smooth = new Float32Array(n);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (!search[i]) continue;
    let sum = 0, k = 0;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const px = x + dx, py = y + dy;
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const j = py * width + px;
      if (search[j]) { sum += proj[j]!; k += 1; }
    }
    smooth[i] = sum / k;
  }
  // Local robust spread of the smoothed projection (tile MAD), so grain and weave raise their own threshold.
  const centreField = tileMedians([smooth], search, width, height, tile);
  if (!centreField) return refused('empty-surface', signature);
  const centre = interpolate(centreField, 0, width, height);
  const absDev = new Float32Array(n);
  for (let i = 0; i < n; i += 1) if (search[i]) absDev[i] = Math.abs(smooth[i]! - centre[i]!);
  const spread = interpolate(tileMedians([absDev], search, width, height, tile)!, 0, width, height);
  const z = new Float32Array(n);
  const candidate = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (!search[i]) continue;
    z[i] = (smooth[i]! - centre[i]!) / Math.max(SPREAD_FLOOR, 1.4826 * spread[i]!);
    if (z[i]! >= Z_PIXEL && smooth[i]! >= MIN_STEP_DE * 0.5) candidate[i] = 1;
  }

  // 3) Components matching sign, colour and scale.
  const { labels, count } = components(candidate, width, height);
  const stats = Array.from({ length: count }, () => ({
    area: 0, peak: 0, peakZ: 0, core: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0, dL: 0, da: 0, db: 0,
    x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity,
  }));
  for (let i = 0; i < n; i += 1) {
    const label = labels[i]!;
    if (!label) continue;
    const s = stats[label - 1]!;
    const x = i % width, y = (i - x) / width;
    s.area += 1;
    s.peak = Math.max(s.peak, proj[i]!);
    s.peakZ = Math.max(s.peakZ, z[i]!);
    s.x0 = Math.min(s.x0, x); s.y0 = Math.min(s.y0, y); s.x1 = Math.max(s.x1, x); s.y1 = Math.max(s.y1, y);
  }
  // Scale, colour and shape come from the unsmoothed half-peak core, the same core the instances were learnt from
  // (the 3x3 smoothing would otherwise grow a one-pixel fleck to a 3x3 blob).
  for (let i = 0; i < n; i += 1) {
    const label = labels[i]!;
    if (!label) continue;
    const s = stats[label - 1]!;
    if (proj[i]! < 0.5 * s.peak) continue;
    const x = i % width, y = (i - x) / width;
    s.core += 1; s.sx += x; s.sy += y; s.sxx += x * x; s.syy += y * y; s.sxy += x * y;
    s.dL += afterLab.l[i]! - afterBg.l[i]!; s.da += afterLab.a[i]! - afterBg.a[i]!; s.db += afterLab.b[i]! - afterBg.b[i]!;
  }
  const rLo = Math.max(1, SCALE_LO * signature.radiusMin);
  const rHi = SCALE_HI * signature.radiusMax;
  const distProduct = input.protectedMask ? distanceTo(protectedRaw, width, height) : null;
  const matches: (UnmaskedSiblingCluster & { readonly score: number })[] = [];
  for (const s of stats) {
    if (!s.core) continue;
    const radius = Math.sqrt(s.core / Math.PI);
    if (radius < rLo || radius > rHi || s.peakZ < Z_PEAK) continue;
    const mL = s.dL / s.core, ma = s.da / s.core, mb = s.db / s.core;
    const contrast = Math.hypot(mL, ma, mb);
    if (contrast < MIN_STEP_DE) continue;
    const colorSim = (mL * ux + ma * uy + mb * uz) / contrast;
    if (colorSim < COLOR_SIM_MIN) continue;
    // Cosine alone is lightness-dominated (a grey fleck scores ~0.9 against brown crumbs): the chroma must also be
    // the signature's chroma scaled by the match's strength along the signature.
    const k = (mL * ux + ma * uy + mb * uz) / sigNorm;
    const chromaError = Math.hypot(ma - k * sig.da, mb - k * sig.db);
    if (chromaError > Math.max(MIN_STEP_DE, CHROMA_TOLERANCE * k * Math.max(sigChroma, sigNorm * 0.4))) continue;
    const mx = s.sx / s.core, my = s.sy / s.core;
    const cxx = s.sxx / s.core - mx * mx + 1 / 12, cyy = s.syy / s.core - my * my + 1 / 12, cxy = s.sxy / s.core - mx * my;
    const root = Math.sqrt(((cxx - cyy) / 2) ** 2 + cxy * cxy);
    const major = (cxx + cyy) / 2 + root, minor = Math.max(1e-6, (cxx + cyy) / 2 - root);
    if (Math.sqrt(major / minor) > MAX_ELONGATION) continue;
    const frameDist = Math.min(s.x0, s.y0, width - 1 - s.x1, height - 1 - s.y1);
    const productDist = distProduct ? distProduct[Math.round(my) * width + Math.round(mx)]! - radius : Infinity;
    matches.push({
      box: [
        Math.floor((s.x0 * 10000) / width), Math.floor((s.y0 * 10000) / height),
        Math.ceil(((s.x1 + 1) * 10000) / width), Math.ceil(((s.y1 + 1) * 10000) / height),
      ],
      areaPx: s.area,
      contrastDe: Math.round(contrast * 10) / 10,
      colorSim: Math.round(colorSim * 100) / 100,
      nearEdge: frameDist <= FRAME_EDGE_PX || productDist <= PRODUCT_EDGE_PX,
      score: contrast * s.core,
    });
  }

  // 4) Self-calibrating clutter guard: matches per untouched pixel vs removed instances per surface pixel.
  const densityRatio = (matches.length / searchArea) / (instances.length / Math.max(1, surfaceArea));
  if (densityRatio > CLUTTER_DENSITY_MULTIPLE) return refused('clutter', signature, densityRatio);
  matches.sort((p, q) => q.score - p.score);
  const clusters = matches.slice(0, maxFindings).map(({ score: _score, ...cluster }) => cluster);
  return {
    status: 'measured',
    reason: null,
    signature,
    missedSiblingCount: matches.length,
    clusters,
    coverageGapFraction: matches.length / (matches.length + instances.length),
    densityRatio,
  };
}
