import { detectDamage, dilateDamageMask, rgbDistance, type DamageFinding, type DamageInput } from './damageDetectors';
import type { Raster } from './layerProgramTypes';
import { encodedLuma } from './photoPhysicsProfile';

const WITNESS_AXES = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

export interface SurgicalRepairOptions {
  /** Optional deterministic operator. The repair host owns the write mask and validation. */
  readonly propose?: (checkpoint: Raster, reference: Raster, finding: DamageFinding, scope: Uint8Array) => Raster | null;
}

export interface SurgicalRepairResult {
  readonly raster: Raster;
  readonly repairedMask: Uint8Array;
  readonly remaining: readonly DamageFinding[];
  readonly reached: number;
  readonly triggered: number;
  readonly adversarialRejected: number;
  readonly rollbacks: number;
}

export function surgicalWriteMask(defectSubMask: Uint8Array, authorized: Uint8Array, width: number, height: number): Uint8Array {
  if (defectSubMask.length !== width * height || authorized.length !== width * height) return new Uint8Array(0);
  return dilateDamageMask(defectSubMask, width, height, 4).map((coverage, i) => authorized[i] === 255 ? coverage : 0);
}

export function boundedRepairDelta(before: Raster, candidate: Raster, scope: Uint8Array): { changed: Uint8Array; peak: number; at: number } | null {
  if (candidate.width !== before.width || candidate.height !== before.height || before.data.length !== scope.length * 4
    || candidate.data.length !== before.data.length) return null;
  const changed = new Uint8Array(scope.length);
  let peak = 0, at = 0;
  for (let p = 0; p < scope.length; p++) {
    const i = p * 4;
    if (candidate.data[i + 3] !== before.data[i + 3]) return null;
    const delta = rgbDistance(candidate.data, i, before.data, i);
    if (!delta) continue;
    if (scope[p] !== 255 || before.data[i + 3] !== 255) return null;
    changed[p] = 255;
    if (delta > peak) {
      peak = delta;
      at = p;
    }
  }
  return { changed, peak, at };
}

/** Check targeted error and local colour/edge errors against the same frozen substrate witness. */
function improvesWitness(
  before: Raster, candidate: Raster, reference: Raster, referenceMask: Uint8Array, finding: DamageFinding, changed: Uint8Array,
): boolean {
  let targetBefore = 0, targetAfter = 0;
  const gradient = [{ previous: 0, next: 0, edges: 0 }, { previous: 0, next: 0, edges: 0 }];
  for (let p = 0; p < finding.defectSubMask.length; p++) {
    const i = p * 4;
    if (finding.defectSubMask[p]) {
      targetBefore += rgbDistance(before.data, i, reference.data, i);
      targetAfter += rgbDistance(candidate.data, i, reference.data, i);
    }
    if (!changed[p]) continue;
    if (!referenceMask[p]) return false;
    const prior = rgbDistance(before.data, i, reference.data, i);
    const next = rgbDistance(candidate.data, i, reference.data, i);
    if (next > prior + 0.5) return false;
    const x = p % before.width;
    for (const [dx, dy] of WITNESS_AXES) {
      if (x + dx < 0 || x + dx >= before.width) continue;
      const q = p + dx + dy * before.width;
      if (!referenceMask[q]) continue;
      const j = q * 4;
      const expected = encodedLuma(reference.data, i) - encodedLuma(reference.data, j);
      const previousError = Math.abs(encodedLuma(before.data, i) - encodedLuma(before.data, j) - expected);
      const candidateError = Math.abs(encodedLuma(candidate.data, i) - encodedLuma(candidate.data, j) - expected);
      const axis = gradient[dx ? 0 : 1]!;
      axis.previous += previousError;
      axis.next += candidateError;
      axis.edges++;
    }
  }
  return targetBefore > 0 && targetAfter <= 0.8 * targetBefore
    && gradient.every(axis => axis.next <= axis.previous + 0.5 * axis.edges);
}

function witnessPatch(
  checkpoint: Raster, reference: Raster, finding: DamageFinding, scope: Uint8Array, observed: Uint8Array,
): Raster {
  const candidate = { ...checkpoint, data: checkpoint.data.slice() };
  // The reference already contains a linear-light two-sided prediction for occluded pixels.
  // Copying observed substrate for visible pixels also retains its photographed grain and alpha.
  for (let p = 0; p < finding.defectSubMask.length; p++) {
    if (!finding.defectSubMask[p] && !(scope[p] && observed[p] && checkpoint.data[p * 4 + 3] === 255
      && reference.data[p * 4 + 3] === 255)) continue;
    const i = p * 4;
    candidate.data[i] = reference.data[i]!;
    candidate.data[i + 1] = reference.data[i + 1]!;
    candidate.data[i + 2] = reference.data[i + 2]!;
  }
  return candidate;
}

/** Reject a candidate as a unit. The full checkpoint remains intact until all witnesses pass. */
export function repairSurgicalDamage(input: DamageInput, options: SurgicalRepairOptions = {}): SurgicalRepairResult {
  const { authorizedWriteMask, draft } = input;
  const baseline = detectDamage(input);
  let raster = draft, rollbacks = 0, adversarialRejected = baseline.adversarialRejected;
  const repairedMask = new Uint8Array(authorizedWriteMask.length);
  const remaining: DamageFinding[] = [];
  for (const finding of baseline.findings) {
    if (!finding.defectSubMask.some((value, i) => value && rgbDistance(raster.data, i * 4, baseline.reference.data, i * 4) > 0)) continue;
    const scope = surgicalWriteMask(finding.defectSubMask, authorizedWriteMask, draft.width, draft.height);
    const checkpoint = { ...raster, data: raster.data.slice() };
    const candidate = options.propose
      ? options.propose({ ...checkpoint, data: checkpoint.data.slice() }, { ...baseline.reference, data: baseline.reference.data.slice() },
        { ...finding, defectSubMask: finding.defectSubMask.slice() }, scope.slice())
      : witnessPatch(checkpoint, baseline.reference, finding, scope, baseline.observedReferenceMask);
    const delta = candidate && boundedRepairDelta(checkpoint, candidate, scope);
    if (!delta?.peak || !improvesWitness(checkpoint, candidate!, baseline.reference, baseline.referenceMask, finding, delta.changed)) {
      remaining.push(finding);
      rollbacks++;
      if (candidate && !delta) adversarialRejected++;
      continue;
    }
    for (let i = 0; i < delta.changed.length; i++) if (delta.changed[i]) repairedMask[i] = 255;
    raster = { ...checkpoint, data: candidate!.data.slice() };
  }
  return { raster, repairedMask, remaining, reached: baseline.reached, triggered: baseline.findings.length, adversarialRejected, rollbacks };
}
