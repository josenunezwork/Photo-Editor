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
}

export interface DamageInspection {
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
const MAX_DONOR_DISTANCE = 18;
const MIN_COMPONENT_SUPPORT = 3;

export function rgbDistance(a: Uint8Array, p: number, b: Uint8Array, q: number): number {
  return (Math.abs(a[p]! - b[q]!) + Math.abs(a[p + 1]! - b[q + 1]!) + Math.abs(a[p + 2]! - b[q + 2]!)) / 3;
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
function estimateSubstrate(input: DamageInput, p: number, output: Uint8Array): boolean {
  const { source: { width, height, data }, sourceExclusion, authorizedWriteMask } = input;
  const x = p % width, y = Math.floor(p / width);
  let bestCost = Infinity, left = -1, right = -1, fraction = 0;
  for (const [dx, dy] of AXES) {
    let forward = 1, back = 1;
    for (; forward <= MAX_DONOR_DISTANCE; forward++) {
      const px = x + dx * forward, py = y + dy * forward;
      if (px < 0 || px >= width || py < 0 || py >= height || authorizedWriteMask[py * width + px] !== 255) {
        forward = MAX_DONOR_DISTANCE + 1;
        break;
      }
      if (!sourceExclusion[py * width + px]) break;
    }
    for (; back <= MAX_DONOR_DISTANCE; back++) {
      const px = x - dx * back, py = y - dy * back;
      if (px < 0 || px >= width || py < 0 || py >= height || authorizedWriteMask[py * width + px] !== 255) {
        back = MAX_DONOR_DISTANCE + 1;
        break;
      }
      if (!sourceExclusion[py * width + px]) break;
    }
    if (forward > MAX_DONOR_DISTANCE || back > MAX_DONOR_DISTANCE) continue;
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
function witnessesInkSliver(input: DamageInput, p: number, candidates: Uint8Array, reference: Raster): boolean {
  const { draft: { width, height, data }, authorizedWriteMask } = input;
  const x = p % width, y = Math.floor(p / width);
  const offset = p * 4;
  for (const [dx, dy] of AXES) {
    const stride = dy * width + dx;
    let left = 1, right = 1;
    while (left <= 4 && candidates[p - left * stride]) left++;
    while (right <= 4 && candidates[p + right * stride]) right++;
    if (left + right > 6 || x - left * dx < 0 || x + right * dx >= width
      || y - left * dy < 0 || y - left * dy >= height || y + right * dy < 0 || y + right * dy >= height) continue;
    const a = p - left * stride, b = p + right * stride;
    if (authorizedWriteMask[a] !== 255 || authorizedWriteMask[b] !== 255 || data[a * 4 + 3] !== 255 || data[b * 4 + 3] !== 255) continue;
    if (rgbDistance(data, a * 4, data, b * 4) > 4
      || rgbDistance(data, a * 4, reference.data, offset) > 5
      || rgbDistance(data, b * 4, reference.data, offset) > 5
      || rgbDistance(data, offset, data, a * 4) < 12) continue;
    return true;
  }
  return false;
}

function stableFamily(mask: Uint8Array, width: number, height: number): number {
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
    if (component.length >= MIN_COMPONENT_SUPPORT) retained += component.length;
    else for (const at of component) mask[at] = 0;
  }
  return retained;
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
  const nearInk = dilateDamageMask(markCore, width, height, 18);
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
    const substrateLuma = encodedLuma(reference.data, i);
    const lumaDrop = substrateLuma - draftLuma[p]!;
    if (markCore[p] && inkChroma >= 18 && residualChroma >= 15
      && inkA * draftA + inkB * draftB >= CONE_COSINE * inkChroma * residualChroma) {
      inferred[0]![p] = 255;
    } else if (nearInk[p] && sourceLuma[p]! < substrateLuma - noise * 2
      && lumaDrop > noise * 2.5 && residualChroma < 6 && inkChroma < 8) {
      inferred[1]![p] = 255;
    } else {
      continue;
    }
    referenceMask[p] = 255;
  }
  // Donor estimates alone cannot distinguish removal residue from photograph texture.
  // Require corroborating damage on a visible part of the same local edit.
  const observedDamage = clean.map((value, p) => value && masks.some(mask => mask[p]) ? 255 : 0);
  const damagedNeighbourhood = dilateDamageMask(observedDamage, width, height, 4);
  for (let family = 0; family < inferred.length; family++) {
    for (let p = 0; p < size; p++) {
      if (inferred[family]![p] && (family === 0
        ? witnessesInkSliver(input, p, inferred[0]!, reference) : damagedNeighbourhood[p])) masks[family]![p] = 255;
      else if (inferred[family]![p]) referenceMask[p] = 0;
    }
  }
  const findings = masks.flatMap((mask, index) => {
    const pixels = stableFamily(mask, width, height);
    return pixels ? [{ kind: DAMAGE_KINDS[index]!, defectSubMask: mask, pixels }] : [];
  });
  return { findings, reference, referenceMask, observedReferenceMask: clean, reached, adversarialRejected };
}
