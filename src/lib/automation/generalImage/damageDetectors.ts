import { encodeLinear, SRGB8_TO_LINEAR, srgb8ToLabInto } from '@/lib/marketplace/color';
import type { Raster } from './layerProgramTypes';
import { encodedLuma } from './photoPhysicsProfile';

export const DAMAGE_KINDS = [
  'residual-ink-sliver',
  'knockout-shadow-cloud',
  'broken-rail-or-silhouette',
  'smooth-seam-step',
  'erased-or-duplicated-hardware',
  'rim-halo-or-wiped-grain',
] as const;

export type DamageKind = typeof DAMAGE_KINDS[number];

export interface DamageInput {
  readonly source: Raster;
  readonly draft: Raster;
  readonly authorizedWriteMask: Uint8Array;
  /** Positive ink evidence, supplied independently of the draft. */
  readonly markCore: Uint8Array;
  /** Conservative footprint of possible ink and shadow contamination in the source. */
  readonly sourceExclusion: Uint8Array;
  readonly sigmaFlat: number;
}

export interface DamageFinding {
  readonly kind: DamageKind;
  readonly defectSubMask: Uint8Array;
  readonly pixels: number;
  /** True when the finding covers pixels inside sourceExclusion that cannot be copied from source. */
  readonly occluded?: boolean;
}

export interface ShadedSliverTelemetry {
  readonly reached: number;
  readonly accepted: number;
  readonly continuationRejected: number;
}

export interface DamageInspection {
  readonly shadedSliver?: ShadedSliverTelemetry;
  readonly findings: readonly DamageFinding[];
  readonly reference: Raster;
  readonly referenceMask: Uint8Array;
  readonly reached: number;
  readonly adversarialRejected: number;
  readonly observedReferenceMask: Uint8Array;
}

const AXES = [[1, 0], [0, 1], [1, 1], [1, -1]] as const;
const SIDES = [-1, 1] as const;
const CONE_COSINE = Math.cos(Math.PI / 10);
/** Shared Manhattan reach for drop-shadow search, corroboration overlap, and donor bridging. */
export const DAMAGE_SHADOW_SEARCH_RADIUS = 18;
export const DAMAGE_CORROBORATION_RADIUS = DAMAGE_SHADOW_SEARCH_RADIUS;
export const DAMAGE_DONOR_SEARCH_RADIUS = DAMAGE_SHADOW_SEARCH_RADIUS * 2;
const DAMAGE_WIDE_DONOR_SEARCH_RADIUS = DAMAGE_DONOR_SEARCH_RADIUS * 2;
const MIN_COMPONENT_SUPPORT = 3;
const MIN_SHADOW_CLOUD_SUPPORT = 16;

export function rgbDistance(a: Uint8Array, p: number, b: Uint8Array, q: number): number {
  return (Math.abs(a[p]! - b[q]!) + Math.abs(a[p + 1]! - b[q + 1]!) + Math.abs(a[p + 2]! - b[q + 2]!)) / 3;
}

function chromaticityDistance(a: Uint8Array, p: number, b: Uint8Array, q: number): number {
  const sa = a[p]! + a[p + 1]! + a[p + 2]! + 1;
  const sb = b[q]! + b[q + 1]! + b[q + 2]! + 1;
  return Math.abs(a[p]! / sa - b[q]! / sb)
    + Math.abs(a[p + 1]! / sa - b[q + 1]! / sb)
    + Math.abs(a[p + 2]! / sa - b[q + 2]! / sb);
}

function labAt(data: Uint8Array, p: number, output: Float64Array) {
  srgb8ToLabInto(data[p]!, data[p + 1]!, data[p + 2]!, output);
}

export function dilateDamageMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const distances = mask.map(value => value ? 0 : radius + 1);
  const size = distances.length;
  for (let p = 0; p < size; p++) {
    const left = p % width ? distances[p - 1]! + 1 : radius + 1;
    const above = p >= width ? distances[p - width]! + 1 : radius + 1;
    distances[p] = Math.min(distances[p]!, left, above);
  }
  for (let p = size - 1; p >= 0; p--) {
    const right = (p + 1) % width ? distances[p + 1]! + 1 : radius + 1;
    const below = p < width * (height - 1) ? distances[p + width]! + 1 : radius + 1;
    distances[p] = Math.min(distances[p]!, right, below);
  }
  return distances.map(value => value <= radius ? 255 : 0);
}

/**
 * Exclude the grounded mark and any soft, cleanly lifted drop shadow within the shared shadow search
 * radius so source-backed checks never repaint a removed shadow while keeping corroboration overlapping.
 */
export function buildDamageSourceExclusion(
  source: Raster,
  draft: Raster,
  markCore: Uint8Array,
  authorizedWriteMask: Uint8Array,
  sigmaFlat: number,
): Uint8Array {
  const { width, height } = source;
  const size = width * height;
  const exclusion = markCore.slice();
  if (draft.width !== width || draft.height !== height || markCore.length !== size || authorizedWriteMask.length !== size) {
    return exclusion;
  }
  const noise = Math.max(4, sigmaFlat * 2.5);
  const nearInk = dilateDamageMask(markCore, width, height, DAMAGE_SHADOW_SEARCH_RADIUS);
  const sourceLuma = new Float32Array(size);
  const draftLuma = new Float32Array(size);
  for (let p = 0; p < size; p++) {
    sourceLuma[p] = encodedLuma(source.data, p * 4);
    draftLuma[p] = encodedLuma(draft.data, p * 4);
  }
  const lifted = new Uint8Array(size);
  for (let p = 0; p < size; p++) {
    if (exclusion[p] || !nearInk[p] || authorizedWriteMask[p] !== 255) continue;
    const i = p * 4;
    if (source.data[i + 3] !== 255 || draft.data[i + 3] !== 255) continue;
    const delta = draftLuma[p]! - sourceLuma[p]!;
    if (delta < noise) continue;
    if (rgbDistance(source.data, i, draft.data, i) - delta >= noise) continue;
    const x = p % width, y = Math.floor(p / width);
    let maxSourceEdge = 0;
    for (const [dx, dy] of AXES) {
      if (x < Math.abs(dx) || y < Math.abs(dy) || x + Math.abs(dx) >= width || y + Math.abs(dy) >= height) continue;
      for (const sign of SIDES) {
        maxSourceEdge = Math.max(maxSourceEdge, Math.abs(sourceLuma[p]! - sourceLuma[p + sign * (dy * width + dx)]!));
      }
    }
    if (maxSourceEdge < 20) lifted[p] = 255;
  }
  const visited = new Uint8Array(size);
  for (let start = 0; start < size; start++) {
    if (!lifted[start] || visited[start]) continue;
    const component = [start];
    visited[start] = 1;
    let boundaryCount = 0;
    let draftJump = 0;
    let sourceJump = 0;
    for (let idx = 0; idx < component.length; idx++) {
      const at = component[idx]!, x = at % width, y = Math.floor(at / width);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const q = ny * width + nx;
        if (lifted[q] && !visited[q]) {
          visited[q] = 1;
          component.push(q);
          continue;
        }
        if (!lifted[q] && !exclusion[q] && rgbDistance(source.data, q * 4, draft.data, q * 4) < noise) {
          boundaryCount++;
          draftJump += Math.abs(draftLuma[at]! - draftLuma[q]!);
          sourceJump += Math.abs(sourceLuma[at]! - sourceLuma[q]!);
        }
      }
    }
    // A cleanly lifted drop shadow makes the draft smoother across the untouched boundary than the shadowed source.
    if (boundaryCount > 0 && draftJump < sourceJump * 0.75 && draftJump < noise * boundaryCount) {
      for (const at of component) exclusion[at] = 255;
    }
  }
  return exclusion;
}

function valid(input: DamageInput): boolean {
  const { source, draft, markCore, sourceExclusion, authorizedWriteMask, sigmaFlat } = input;
  const { width, height } = source;
  const size = width * height;
  return Number.isInteger(width) && Number.isInteger(height) && width >= 3 && height >= 3
    && draft.width === width && draft.height === height && source.data.length === size * 4 && draft.data.length === size * 4
    && [markCore, sourceExclusion, authorizedWriteMask].every(mask => mask.length === size)
    && markCore.some(value => value > 0) && !markCore.some((value, i) => value > 0 && !sourceExclusion[i])
    && Number.isFinite(sigmaFlat) && sigmaFlat >= 0;
}

/** Interpolate in linear light only across a pair of agreeing, independently clean donors. */
function estimateSubstrate(input: DamageInput, p: number, output: Uint8Array, maxRadius = DAMAGE_DONOR_SEARCH_RADIUS): boolean {
  const { source: { width, height, data }, sourceExclusion, authorizedWriteMask } = input;
  const x = p % width, y = Math.floor(p / width);
  let bestCost = Infinity, left = -1, right = -1, fraction = 0;
  for (const [dx, dy] of AXES) {
    let forward = 1, back = 1;
    for (; forward <= maxRadius; forward++) {
      const px = x + dx * forward, py = y + dy * forward;
      if (px < 0 || px >= width || py < 0 || py >= height || authorizedWriteMask[py * width + px] !== 255) {
        forward = maxRadius + 1;
        break;
      }
      if (!sourceExclusion[py * width + px]) break;
    }
    for (; back <= maxRadius; back++) {
      const px = x - dx * back, py = y - dy * back;
      if (px < 0 || px >= width || py < 0 || py >= height || authorizedWriteMask[py * width + px] !== 255) {
        back = maxRadius + 1;
        break;
      }
      if (!sourceExclusion[py * width + px]) break;
    }
    if (forward > maxRadius || back > maxRadius) continue;
    const step = dy * width + dx, a = (p - step * back) * 4, b = (p + step * forward) * 4;
    if (data[a + 3] !== 255 || data[b + 3] !== 255) continue;
    const agreement = rgbDistance(data, a, data, b);
    const cost = agreement + (forward + back) / 4;
    if (agreement > 5 || cost >= bestCost) continue;
    bestCost = cost;
    left = a;
    right = b;
    fraction = back / (forward + back);
  }
  if (left < 0) return false;
  for (let c = 0; c < 3; c++) {
    output[p * 4 + c] = encodeLinear(SRGB8_TO_LINEAR[data[left + c]!]! * (1 - fraction)
      + SRGB8_TO_LINEAR[data[right + c]!]! * fraction);
  }
  return true;
}

/** A residual stroke must cross two nearby, matching flanks in the draft itself. */
function witnessInkSliverAxis(input: DamageInput, p: number, candidates: Uint8Array, reference: Raster, shaded = false): number {
  const { draft: { width, height, data }, authorizedWriteMask } = input;
  const x = p % width, y = Math.floor(p / width);
  const offset = p * 4;
  for (let axis = 0; axis < AXES.length; axis++) {
    const [dx, dy] = AXES[axis]!;
    const stride = dy * width + dx;
    let left = 1, right = 1;
    while (left <= 4 && candidates[p - left * stride]) left++;
    while (right <= 4 && candidates[p + right * stride]) right++;
    if (left + right > 6 || x - left * dx < 0 || x + right * dx >= width
      || y - left * dy < 0 || y - left * dy >= height || y + right * dy < 0 || y + right * dy >= height) continue;
    const a = p - left * stride, b = p + right * stride;
    if (authorizedWriteMask[a] !== 255 || authorizedWriteMask[b] !== 255 || data[a * 4 + 3] !== 255 || data[b * 4 + 3] !== 255) continue;
    if (shaded) {
      // A bounded search can stop inside a long stroke; that pixel is not a substrate flank.
      if (candidates[a] || candidates[b]) continue;
      const span = left + right, t = left / span;
      if (rgbDistance(data, a * 4, data, b * 4) > Math.max(6, 2.5 * span)) continue;
      let referenceDistance = 0, pixelDistance = 0;
      for (let c = 0; c < 3; c++) {
        const middle = encodeLinear(SRGB8_TO_LINEAR[data[a * 4 + c]!]! * (1 - t)
          + SRGB8_TO_LINEAR[data[b * 4 + c]!]! * t);
        referenceDistance += Math.abs(middle - reference.data[offset + c]!);
        pixelDistance += Math.abs(middle - data[offset + c]!);
      }
      if (referenceDistance > 24 || pixelDistance < 24) continue;
      return axis;
    }
    if (rgbDistance(data, a * 4, data, b * 4) > 4
      || rgbDistance(data, a * 4, reference.data, offset) > 5
      || rgbDistance(data, b * 4, reference.data, offset) > 5
      || rgbDistance(data, offset, data, a * 4) < 12) continue;
    return axis;
  }
  return -1;
}

function witnessesInkSliver(input: DamageInput, p: number, candidates: Uint8Array, reference: Raster): boolean {
  return witnessInkSliverAxis(input, p, candidates, reference) >= 0;
}

/** A stroke seen outside the mark in both images is photographed detail, even outside the write matte. */
function hasProductContinuation(
  input: DamageInput, component: readonly number[], candidates: Uint8Array, axes: Int8Array, reference: Raster,
  scratch: { readonly visited: Uint32Array; stamp: number },
): boolean {
  const { source, draft, markCore } = input;
  const { width, height } = draft;
  const substrate = new Float64Array(3), pixel = new Float64Array(3), outside = new Float64Array(3);
  const rasters = [source, draft];
  const { visited } = scratch;
  const queue = new Int32Array((DAMAGE_CORROBORATION_RADIUS * 2 + 1) ** 2);
  let anchorX = 0, anchorY = 0, ca = 0, cb = 0, chroma = 0;
  const aligned = (x: number, y: number): boolean => {
    if (x < 0 || x >= width || y < 0 || y >= height
      || Math.abs(x - anchorX) + Math.abs(y - anchorY) > DAMAGE_CORROBORATION_RADIUS) return false;
    const q = y * width + x, i = q * 4;
    if (markCore[q] || source.data[i + 3] !== 255 || draft.data[i + 3] !== 255) return false;
    for (const raster of rasters) {
      labAt(raster.data, i, outside);
      const a = outside[1]! - substrate[1]!, b = outside[2]! - substrate[2]!;
      const c = Math.hypot(a, b);
      if (c < Math.min(7, Math.max(5.5, chroma * 0.55)) || a * ca + b * cb < CONE_COSINE * c * chroma) return false;
    }
    return true;
  };
  const supported = (x: number, y: number): boolean => {
    if (!aligned(x, y)) return false;
    const stamp = ++scratch.stamp;
    let count = 1;
    queue[0] = y * width + x;
    visited[queue[0]!] = stamp;
    for (let i = 0; i < count; i++) {
      const q = queue[i]!, qx = q % width, qy = Math.floor(q / width);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = qx + dx, ny = qy + dy, next = ny * width + nx;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height || visited[next] === stamp) continue;
        visited[next] = stamp;
        if (!aligned(nx, ny)) continue;
        queue[count++] = next;
        if (count >= MIN_COMPONENT_SUPPORT) return true;
      }
    }
    return false;
  };
  for (const p of component) {
    anchorX = p % width;
    anchorY = Math.floor(p / width);
    labAt(reference.data, p * 4, substrate);
    labAt(draft.data, p * 4, pixel);
    ca = pixel[1]! - substrate[1]!;
    cb = pixel[2]! - substrate[2]!;
    chroma = Math.hypot(ca, cb);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (supported(anchorX + dx, anchorY + dy)) return true;
    }
    const [dx, dy] = AXES[axes[p]!]!;
    for (const sign of SIDES) {
      const tx = -dy * sign, ty = dx * sign;
      const nextX = anchorX + tx, nextY = anchorY + ty;
      if (nextX >= 0 && nextX < width && nextY >= 0 && nextY < height && candidates[nextY * width + nextX]) continue;
      let cleanOutsideSteps = 0;
      for (let step = 1; step <= DAMAGE_CORROBORATION_RADIUS; step++) {
        const x = anchorX + tx * step, y = anchorY + ty * step;
        if (x < 0 || x >= width || y < 0 || y >= height) break;
        if (markCore[y * width + x]) continue;
        for (let lateral = -1; lateral <= 1; lateral++) {
          if (supported(x + dx * lateral, y + dy * lateral)) return true;
        }
        if (++cleanOutsideSteps >= 2) break;
      }
    }
  }
  return false;
}

/** Keep the wider donor estimates private until the shaded stroke has its own flank and continuation witnesses. */
function detectShadedResidualInkSlivers(
  input: DamageInput, noise: number, flatCandidates: Uint8Array, mask: Uint8Array,
  reference: Raster, referenceMask: Uint8Array, enforceContinuationGuard = true,
): ShadedSliverTelemetry {
  const { source, draft, markCore, sourceExclusion, authorizedWriteMask } = input;
  const { width, height } = draft, size = width * height;
  const isolated: Raster = { width, height, data: new Uint8Array(size * 4) };
  const inferred = new Uint8Array(size), witnessed = new Uint8Array(size), axes = new Int8Array(size).fill(-1);
  const substrate = new Float64Array(3), ink = new Float64Array(3), current = new Float64Array(3);
  let reached = 0, accepted = 0, continuationRejected = 0;
  for (let p = 0; p < size; p++) {
    const i = p * 4;
    // Photographed pixels and pixels another family already explained keep their reference.
    if (!markCore[p] || !sourceExclusion[p] || referenceMask[p] || mask[p] || authorizedWriteMask[p] !== 255
      || source.data[i + 3] !== 255 || draft.data[i + 3] !== 255) continue;
    if (!estimateSubstrate(input, p, isolated.data, DAMAGE_WIDE_DONOR_SEARCH_RADIUS)) continue;
    const sourceStep = rgbDistance(source.data, i, isolated.data, i), draftStep = rgbDistance(draft.data, i, isolated.data, i);
    if (sourceStep < noise * 1.8 || draftStep < noise || draftStep >= sourceStep - noise * 0.8) continue;
    labAt(isolated.data, i, substrate);
    labAt(source.data, i, ink);
    labAt(draft.data, i, current);
    const ia = ink[1]! - substrate[1]!, ib = ink[2]! - substrate[2]!;
    const da = current[1]! - substrate[1]!, db = current[2]! - substrate[2]!;
    const ic = Math.hypot(ia, ib), dc = Math.hypot(da, db), ra = ia - da, rb = ib - db;
    if (ic < 14 || dc < 9 || Math.hypot(ra, rb) < 7 || ra * da + rb * db <= 0
      || chromaticityDistance(source.data, i, draft.data, i) < 0.03
      || ia * da + ib * db < CONE_COSINE * ic * dc) continue;
    inferred[p] = 255;
    reached++;
  }
  if (!reached) return { reached, accepted, continuationRejected };
  const combined = inferred.map((value, p) => value || flatCandidates[p] ? 255 : 0);
  for (let p = 0; p < size; p++) {
    if (!inferred[p]) continue;
    axes[p] = witnessInkSliverAxis(input, p, combined, isolated, true);
    if (axes[p]! >= 0) witnessed[p] = 255;
  }
  const visited = new Uint8Array(size);
  const continuationScratch = { visited: new Uint32Array(size), stamp: 0 };
  for (let start = 0; start < size; start++) {
    if (!witnessed[start] || visited[start]) continue;
    const component = [start];
    visited[start] = 1;
    let touchesFlat = false;
    for (let index = 0; index < component.length; index++) {
      const p = component[index]!, x = p % width, y = Math.floor(p / width);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, q = ny * width + nx;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        if (mask[q]) touchesFlat = true;
        if (!witnessed[q] || visited[q]) continue;
        visited[q] = 1;
        component.push(q);
      }
    }
    if (component.length < MIN_COMPONENT_SUPPORT && !touchesFlat) continue;
    if (enforceContinuationGuard && hasProductContinuation(input, component, witnessed, axes, isolated, continuationScratch)) {
      continuationRejected += component.length;
      continue;
    }
    for (const p of component) {
      for (let c = 0; c < 3; c++) reference.data[p * 4 + c] = isolated.data[p * 4 + c]!;
      referenceMask[p] = 255;
      mask[p] = 255;
      accepted++;
    }
  }
  return { reached, accepted, continuationRejected };
}

/** Test ablation shares the production pass without exposing a bypass on detectDamage. */
export function detectShadedResidualInkSliversForTestOnly(input: DamageInput, continuationGuard: boolean) {
  const size = input.markCore.length, mask = new Uint8Array(size);
  const reference = { ...input.source, data: input.source.data.slice() };
  const telemetry = detectShadedResidualInkSlivers(input, Math.max(4, input.sigmaFlat * 2.5), new Uint8Array(size),
    mask, reference, new Uint8Array(size), continuationGuard);
  return { mask, telemetry };
}

function stableFamily(mask: Uint8Array, width: number, height: number, minSupport = MIN_COMPONENT_SUPPORT): number {
  const visited = new Uint8Array(mask.length);
  let retained = 0;
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p] || visited[p]) continue;
    const component = [p];
    visited[p] = 1;
    for (let i = 0; i < component.length; i++) {
      const at = component[i]!, x = at % width, y = Math.floor(at / width);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
        const next = at + dy * width + dx;
        if (!mask[next] || visited[next]) continue;
        component.push(next);
        visited[next] = 1;
      }
    }
    if (component.length >= minSupport) retained += component.length;
    else for (const at of component) mask[at] = 0;
  }
  return retained;
}

/**
 * Trace horizontal/vertical rails and T-junction stems across sourceExclusion when observed
 * rail damage corroborates their clean endpoints, writing a linear-light witness into reference.
 */
function detectOccludedRailContinuation(
  input: DamageInput,
  sourceLuma: Float32Array,
  clean: Uint8Array,
  observedRailMask: Uint8Array,
  reference: Raster,
  referenceMask: Uint8Array,
  noise: number,
): Uint8Array {
  const { source, draft, authorizedWriteMask, sourceExclusion } = input;
  const { width, height } = draft;
  const occluded = new Uint8Array(width * height);
  if (!observedRailMask.some(Boolean)) return occluded;
  const nearObservedRail = dilateDamageMask(observedRailMask, width, height, 4);
  const minBreakDelta = Math.max(12, noise * 2.5);
  const hasCrossContrast = (x: number, y: number, dx: number, dy: number): boolean => {
    const l0 = sourceLuma[y * width + x]!;
    let pos = false, neg = false;
    for (let k = 1; k <= 12; k++) {
      const nx = x + dx * k, ny = y + dy * k;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height || !clean[ny * width + nx]) continue;
      if (Math.abs(sourceLuma[ny * width + nx]! - l0) >= 20) {
        pos = true;
        if (k >= 3) break;
      }
    }
    for (let k = 1; k <= 12; k++) {
      const nx = x - dx * k, ny = y - dy * k;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height || !clean[ny * width + nx]) continue;
      if (Math.abs(sourceLuma[ny * width + nx]! - l0) >= 20) {
        neg = true;
        if (k >= 3) break;
      }
    }
    return pos && neg;
  };
  const horizRailSpan = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const anchors: number[] = [];
    for (let x = 0; x < width; x++) {
      if (clean[y * width + x] && hasCrossContrast(x, y, 0, 1)) anchors.push(x);
    }
    for (let idx = 0; idx + 1 < anchors.length; idx++) {
      const xL = anchors[idx]!, xR = anchors[idx + 1]!;
      if (xR - xL < 2) continue;
      let hasExcluded = false;
      for (let xx = xL + 1; xx < xR; xx++) if (sourceExclusion[y * width + xx]) { hasExcluded = true; break; }
      if (!hasExcluded) continue;
      const pL = y * width + xL, pR = y * width + xR;
      if (!nearObservedRail[pL] && !nearObservedRail[pR]) continue;
      if (rgbDistance(source.data, pL * 4, source.data, pR * 4) > 25) continue;
      for (let xx = xL + 1; xx < xR; xx++) {
        const p = y * width + xx;
        if (!sourceExclusion[p] || authorizedWriteMask[p] !== 255) continue;
        horizRailSpan[p] = 255;
        const frac = (xx - xL) / (xR - xL);
        const i = p * 4;
        const r = encodeLinear(SRGB8_TO_LINEAR[source.data[pL * 4]!]! * (1 - frac) + SRGB8_TO_LINEAR[source.data[pR * 4]!]! * frac);
        const g = encodeLinear(SRGB8_TO_LINEAR[source.data[pL * 4 + 1]!]! * (1 - frac) + SRGB8_TO_LINEAR[source.data[pR * 4 + 1]!]! * frac);
        const b = encodeLinear(SRGB8_TO_LINEAR[source.data[pL * 4 + 2]!]! * (1 - frac) + SRGB8_TO_LINEAR[source.data[pR * 4 + 2]!]! * frac);
        const err = (Math.abs(draft.data[i]! - r) + Math.abs(draft.data[i + 1]! - g) + Math.abs(draft.data[i + 2]! - b)) / 3;
        if (err >= minBreakDelta) {
          occluded[p] = 255;
          reference.data[i] = r;
          reference.data[i + 1] = g;
          reference.data[i + 2] = b;
          referenceMask[p] = 255;
        }
      }
    }
  }
  for (let x = 0; x < width; x++) {
    let y = 0;
    while (y < height) {
      if (!sourceExclusion[y * width + x]) { y++; continue; }
      const y0 = y;
      while (y < height && sourceExclusion[y * width + x]) y++;
      const y1 = y - 1;
      let yT = -1, yB = -1;
      for (let d = 1; d <= 6 && y0 - d >= 0; d++) {
        if (clean[(y0 - d) * width + x] && hasCrossContrast(x, y0 - d, 1, 0)) { yT = y0 - d; break; }
      }
      for (let d = 1; d <= 6 && y1 + d < height; d++) {
        if (clean[(y1 + d) * width + x] && hasCrossContrast(x, y1 + d, 1, 0)) { yB = y1 + d; break; }
      }
      if (yT >= 0 && yB >= 0 && (nearObservedRail[yT * width + x] || nearObservedRail[yB * width + x])
        && rgbDistance(source.data, (yT * width + x) * 4, source.data, (yB * width + x) * 4) <= 25) {
        const pT = yT * width + x, pB = yB * width + x;
        for (let yy = y0; yy <= y1; yy++) {
          const p = yy * width + x;
          if (authorizedWriteMask[p] !== 255) continue;
          const frac = (yy - yT) / (yB - yT);
          const i = p * 4;
          const r = encodeLinear(SRGB8_TO_LINEAR[source.data[pT * 4]!]! * (1 - frac) + SRGB8_TO_LINEAR[source.data[pB * 4]!]! * frac);
          const g = encodeLinear(SRGB8_TO_LINEAR[source.data[pT * 4 + 1]!]! * (1 - frac) + SRGB8_TO_LINEAR[source.data[pB * 4 + 1]!]! * frac);
          const b = encodeLinear(SRGB8_TO_LINEAR[source.data[pT * 4 + 2]!]! * (1 - frac) + SRGB8_TO_LINEAR[source.data[pB * 4 + 2]!]! * frac);
          const err = (Math.abs(draft.data[i]! - r) + Math.abs(draft.data[i + 1]! - g) + Math.abs(draft.data[i + 2]! - b)) / 3;
          if (err >= minBreakDelta) {
            occluded[p] = 255;
            reference.data[i] = r;
            reference.data[i + 1] = g;
            reference.data[i + 2] = b;
            referenceMask[p] = 255;
          }
        }
      } else {
        if (yB >= 0 && nearObservedRail[yB * width + x]) {
          let yCross = -1;
          for (let yy = y1; yy >= y0; yy--) if (horizRailSpan[yy * width + x]) { yCross = yy; break; }
          if (yCross >= 0) {
            const pB = yB * width + x;
            for (let yy = yCross; yy <= y1; yy++) {
              const p = yy * width + x;
              if (authorizedWriteMask[p] !== 255) continue;
              const i = p * 4;
              if (rgbDistance(draft.data, i, source.data, pB * 4) >= minBreakDelta) {
                occluded[p] = 255;
                reference.data.set(source.data.subarray(pB * 4, pB * 4 + 3), i);
                referenceMask[p] = 255;
              }
            }
          }
        }
        if (yT >= 0 && nearObservedRail[yT * width + x]) {
          let yCross = -1;
          for (let yy = y0; yy <= y1; yy++) if (horizRailSpan[yy * width + x]) { yCross = yy; break; }
          if (yCross >= 0) {
            const pT = yT * width + x;
            for (let yy = y0; yy <= yCross; yy++) {
              const p = yy * width + x;
              if (authorizedWriteMask[p] !== 255) continue;
              const i = p * 4;
              if (rgbDistance(draft.data, i, source.data, pT * 4) >= minBreakDelta) {
                occluded[p] = 255;
                reference.data.set(source.data.subarray(pT * 4, pT * 4 + 3), i);
                referenceMask[p] = 255;
              }
            }
          }
        }
      }
    }
  }
  return occluded;
}

function sourceDifferenceKind(
  p: number, width: number, height: number, sourceLuma: Float32Array, draftLuma: Float32Array,
  clean: Uint8Array, nearInk: boolean, level: number, noise: number,
): number {
  const x = p % width, y = Math.floor(p / width);
  const delta = draftLuma[p]! - sourceLuma[p]!;
  let strongestSourceEdge = 0, strongestDraftEdge = 0, weakSourceSharpDraft = 0, coherent = 0;
  let continuedEdges = 0, samples = 0, sourceGrain = 0, draftGrain = 0;
  for (const [dx, dy] of AXES) {
    if (x < Math.abs(dx) || y < Math.abs(dy) || x + Math.abs(dx) >= width || y + Math.abs(dy) >= height) continue;
    const stride = dy * width + dx;
    for (const sign of SIDES) {
      const q = p + sign * stride;
      if (!clean[q]) continue;
      samples++;
      const sourceEdge = Math.abs(sourceLuma[p]! - sourceLuma[q]!);
      const draftEdge = Math.abs(draftLuma[p]! - draftLuma[q]!);
      sourceGrain += sourceEdge * sourceEdge;
      draftGrain += draftEdge * draftEdge;
      strongestSourceEdge = Math.max(strongestSourceEdge, sourceEdge);
      strongestDraftEdge = Math.max(strongestDraftEdge, draftEdge);
      if (sourceEdge < noise && draftEdge > noise * 2) weakSourceSharpDraft++;
      if (delta * (draftLuma[q]! - sourceLuma[q]!) > 0 && Math.abs(delta - draftLuma[q]! + sourceLuma[q]!) < noise) coherent++;
      if (sourceEdge >= 20 && draftEdge < 0.45 * sourceEdge) {
        // At least one parallel sample must carry the same photographed edge.
        const tx = -dy, ty = dx;
        for (const side of SIDES) {
          if (x + side * tx < 0 || x + side * tx >= width || y + side * ty < 0 || y + side * ty >= height
            || q % width + side * tx < 0 || q % width + side * tx >= width
            || Math.floor(q / width) + side * ty < 0 || Math.floor(q / width) + side * ty >= height) continue;
          const r = p + side * (ty * width + tx), s = q + side * (ty * width + tx);
          if (clean[r] && clean[s] && Math.abs(sourceLuma[r]! - sourceLuma[s]!) >= sourceEdge * 0.75) continuedEdges++;
        }
      }
    }
  }
  if (level < noise || samples < 2) return -1;
  if (nearInk && delta < -noise * 2.5 && level - Math.abs(delta) < noise && coherent >= 3) return 1;
  if (delta >= Math.max(24, noise * 3) && strongestSourceEdge < noise * 2 && weakSourceSharpDraft >= 2) return 5;
  if (continuedEdges >= 2) return 2;
  if (samples >= 6 && strongestSourceEdge < 20 && sourceGrain >= samples * noise * noise
    && draftGrain < sourceGrain * 0.75 ** 2) return 5;
  if (Math.max(strongestSourceEdge, strongestDraftEdge) >= 20 && level >= 12) return 4;
  if (coherent >= 2 && Math.abs(delta) >= noise && strongestSourceEdge < noise * 2) return 3;
  return -1;
}

/** Inspect a scoped edit using the photographed substrate and independent mark evidence as witnesses. */
export function detectDamage(input: DamageInput): DamageInspection {
  const { draft, source, authorizedWriteMask, markCore, sourceExclusion } = input;
  const empty = { findings: [], reference: draft, referenceMask: new Uint8Array(0), observedReferenceMask: new Uint8Array(0),
    reached: 0, adversarialRejected: 0 };
  if (!valid(input)) return empty;
  const { width, height } = draft;
  const size = width * height;
  const reference = { width, height, data: source.data.slice() };
  const referenceMask = new Uint8Array(size);
  const masks = DAMAGE_KINDS.map(() => new Uint8Array(size));
  const sourceLuma = new Float32Array(size), draftLuma = new Float32Array(size);
  const nearInk = dilateDamageMask(markCore, width, height, DAMAGE_SHADOW_SEARCH_RADIUS);
  const clean = sourceExclusion.map((value, i) => value || authorizedWriteMask[i] !== 255 ? 0 : 255);
  const noise = Math.max(4, input.sigmaFlat * 2.5);
  const inferred = [new Uint8Array(size), new Uint8Array(size)];
  const substrateLab = new Float64Array(3), inkLab = new Float64Array(3), currentLab = new Float64Array(3);
  let reached = 0, adversarialRejected = 0;
  for (let p = 0; p < size; p++) {
    sourceLuma[p] = encodedLuma(source.data, p * 4);
    draftLuma[p] = encodedLuma(draft.data, p * 4);
  }
  for (let p = 0; p < size; p++) {
    const i = p * 4;
    if (authorizedWriteMask[p] !== 255 || source.data[i + 3] !== 255 || draft.data[i + 3] !== 255) {
      if (rgbDistance(source.data, i, draft.data, i) > noise) adversarialRejected++;
      continue;
    }
    reached++;
    if (!sourceExclusion[p]) {
      referenceMask[p] = 255;
      const distance = rgbDistance(source.data, i, draft.data, i);
      if (distance < noise) continue;
      const family = sourceDifferenceKind(p, width, height, sourceLuma, draftLuma, clean, Boolean(nearInk[p]), distance, noise);
      if (family >= 0) masks[family]![p] = 255;
      continue;
    }
    if (!estimateSubstrate(input, p, reference.data)) continue;
    const sourceStep = rgbDistance(source.data, i, reference.data, i);
    const draftStep = rgbDistance(draft.data, i, reference.data, i);
    if (sourceStep < noise * 2 || draftStep < noise) continue;

    labAt(reference.data, i, substrateLab);
    labAt(source.data, i, inkLab);
    labAt(draft.data, i, currentLab);
    const inkA = inkLab[1]! - substrateLab[1]!, inkB = inkLab[2]! - substrateLab[2]!;
    const draftA = currentLab[1]! - substrateLab[1]!, draftB = currentLab[2]! - substrateLab[2]!;
    const inkChroma = Math.hypot(inkA, inkB), residualChroma = Math.hypot(draftA, draftB);
    const removedA = inkA - draftA, removedB = inkB - draftB;
    const removedChroma = Math.hypot(removedA, removedB);
    const substrateLuma = encodedLuma(reference.data, i);
    const lumaDrop = substrateLuma - draftLuma[p]!;
    if (markCore[p] && inkChroma >= 18 && residualChroma >= 15
      && removedChroma >= 10 && removedA * draftA + removedB * draftB > 0 && draftStep < sourceStep - noise
      && chromaticityDistance(source.data, i, draft.data, i) >= 0.04
      && inkA * draftA + inkB * draftB >= CONE_COSINE * inkChroma * residualChroma) {
      inferred[0]![p] = 255;
    } else if (nearInk[p] && sourceLuma[p]! < substrateLuma - noise * 2
      && lumaDrop > noise * 2.5 && draftLuma[p]! <= sourceLuma[p]! + noise
      && residualChroma < 6 && inkChroma < 8) {
      inferred[1]![p] = 255;
    } else {
      continue;
    }
    referenceMask[p] = 255;
  }
  // Donor estimates alone cannot distinguish removal residue from photograph texture.
  // Require corroborating damage on a visible part of the same local edit within the shared shadow reach.
  const observedDamage = clean.map((value, p) => value && masks.some(mask => mask[p]) ? 255 : 0);
  const damagedNeighbourhood = dilateDamageMask(observedDamage, width, height, DAMAGE_CORROBORATION_RADIUS);
  for (let family = 0; family < inferred.length; family++) {
    for (let p = 0; p < size; p++) {
      if (inferred[family]![p] && (family === 0
        ? witnessesInkSliver(input, p, inferred[0]!, reference) : damagedNeighbourhood[p])) masks[family]![p] = 255;
      else if (inferred[family]![p]) referenceMask[p] = 0;
    }
  }
  const shadedSliver = detectShadedResidualInkSlivers(input, noise, inferred[0]!, masks[0]!, reference, referenceMask);
  const findings: DamageFinding[] = masks.flatMap((mask, index) => {
    const pixels = stableFamily(mask, width, height, index === 1 ? MIN_SHADOW_CLOUD_SUPPORT : MIN_COMPONENT_SUPPORT);
    return pixels ? [{ kind: DAMAGE_KINDS[index]!, defectSubMask: mask, pixels }] : [];
  });
  const occludedRail = detectOccludedRailContinuation(input, sourceLuma, clean, masks[2]!, reference, referenceMask, noise);
  const occludedRailPixels = stableFamily(occludedRail, width, height, MIN_COMPONENT_SUPPORT);
  if (occludedRailPixels > 0) {
    findings.push({ kind: 'broken-rail-or-silhouette', defectSubMask: occludedRail, pixels: occludedRailPixels, occluded: true });
  }
  return { findings, reference, referenceMask, observedReferenceMask: clean, reached, adversarialRejected, shadedSliver };
}
