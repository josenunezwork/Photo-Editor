import { detectDamage, dilateDamageMask, rgbDistance, type DamageFinding, type DamageInput, type DamageInspection } from './damageDetectors';
import { measureGenerativeHallucination } from './generativeHallucination';
import type { PixelRect, Raster } from './layerProgramTypes';
import { encodedLuma } from './photoPhysicsProfile';
import {
  auditHardwareInventory,
  proposeThroughInkHardwareRepair,
  type HardwareInventoryAudit,
} from './throughInkHardware';

const WITNESS_AXES = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

export interface SurgicalRepairOptions {
  /** Optional deterministic operator. The repair host owns the write mask and validation. */
  readonly propose?: (checkpoint: Raster, reference: Raster, finding: DamageFinding, scope: Uint8Array) => Raster | null;
  /** Enable through-ink hardware recovery and inventory auditing (defaults to true when no custom propose callback is given). */
  readonly throughInkRecovery?: boolean;
}

export interface SurgicalRepairResult {
  readonly raster: Raster;
  readonly repairedMask: Uint8Array;
  readonly remaining: readonly DamageFinding[];
  readonly reached: number;
  readonly triggered: number;
  readonly adversarialRejected: number;
  readonly rollbacks: number;
  readonly paidRepair?: PaidSurgicalRepairEvidence;
  readonly hardwareInventory?: HardwareInventoryAudit;
  readonly throughInkRecoveredPixels?: number;
}

export interface PaidSurgicalRepairEvidence {
  readonly finding: DamageFinding;
  readonly inspection: DamageInspection;
  readonly markCore: Uint8Array;
  readonly scope: Uint8Array;
  readonly source?: Raster;
  readonly authorizedWriteMask?: Uint8Array;
  readonly sourceExclusion?: Uint8Array;
  readonly checkpointInventory?: HardwareInventoryAudit;
}

const PAID_DAMAGE_KINDS: ReadonlySet<DamageFinding['kind']> = new Set([
  'knockout-shadow-cloud', 'broken-rail-or-silhouette', 'erased-or-duplicated-hardware',
]);

export const PAID_SURGICAL_REPAIR_RUNG = 'source:generative:surgical-repair';
export const PAID_SURGICAL_TRACE_PREFIX = '$surgical-paid:';

export function surgicalWriteMask(defectSubMask: Uint8Array, authorized: Uint8Array, width: number, height: number): Uint8Array {
  if (defectSubMask.length !== width * height || authorized.length !== width * height) return new Uint8Array(0);
  return dilateDamageMask(defectSubMask, width, height, 4).map((coverage, i) => authorized[i] === 255 ? coverage : 0);
}

/** Stay inside the detector's four-pixel Manhattan collar, with no fractional writes at the permission edge. */
function paidWriteMask(finding: DamageFinding, input: DamageInput, draft: Raster): Uint8Array {
  const { width, height } = draft;
  return surgicalWriteMask(finding.defectSubMask, input.authorizedWriteMask, width, height).map((coverage, p) =>
    input.source.data[p * 4 + 3] === 255 && draft.data[p * 4 + 3] === 255
      ? coverage : 0);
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
  before: Raster,
  candidate: Raster,
  reference: Raster,
  referenceMask: Uint8Array,
  finding: DamageFinding,
  changed: Uint8Array,
  observedReferenceMask?: Uint8Array,
): boolean {
  let targetBefore = 0, targetAfter = 0;
  let changedTargetBefore = 0, changedTargetAfter = 0, changedTargetCount = 0;
  const gradient = [{ previous: 0, next: 0, edges: 0 }, { previous: 0, next: 0, edges: 0 }];
  const anchored = [{ previous: 0, next: 0, edges: 0 }, { previous: 0, next: 0, edges: 0 }];
  const occludedInterior = [{ previous: 0, next: 0, edges: 0 }, { previous: 0, next: 0, edges: 0 }];
  for (let p = 0; p < finding.defectSubMask.length; p++) {
    const i = p * 4;
    if (finding.defectSubMask[p]) {
      const priorTarget = rgbDistance(before.data, i, reference.data, i);
      const nextTarget = rgbDistance(candidate.data, i, reference.data, i);
      targetBefore += priorTarget;
      targetAfter += nextTarget;
      if (changed[p]) {
        changedTargetBefore += priorTarget;
        changedTargetAfter += nextTarget;
        changedTargetCount++;
      }
    }
    if (!changed[p]) continue;
    if (!referenceMask[p]) return false;
    const prior = rgbDistance(before.data, i, reference.data, i);
    const next = rgbDistance(candidate.data, i, reference.data, i);
    if (next > prior + 0.5) return false;
    const x = p % before.width;
    const pixelObserved = Boolean(observedReferenceMask?.[p]);
    for (const [dx, dy] of WITNESS_AXES) {
      if (x + dx < 0 || x + dx >= before.width) continue;
      const q = p + dx + dy * before.width;
      if (!referenceMask[q]) continue;
      const j = q * 4;
      const expected = encodedLuma(reference.data, i) - encodedLuma(reference.data, j);
      const previousError = Math.abs(encodedLuma(before.data, i) - encodedLuma(before.data, j) - expected);
      const candidateError = Math.abs(encodedLuma(candidate.data, i) - encodedLuma(candidate.data, j) - expected);
      const axisIndex = dx ? 0 : 1;
      const axis = gradient[axisIndex]!;
      axis.previous += previousError;
      axis.next += candidateError;
      axis.edges++;
      if (observedReferenceMask) {
        const bucket = pixelObserved || observedReferenceMask[q] ? anchored[axisIndex]! : occludedInterior[axisIndex]!;
        bucket.previous += previousError;
        bucket.next += candidateError;
        bucket.edges++;
      }
    }
  }
  if (!(targetBefore > 0 && targetAfter <= 0.8 * targetBefore)) return false;
  // Inside an occluded gap, both the flat missing-rail hole and the 1D interpolated reference have
  // near-zero interior luma gradient, so comparing interior deltas against the hole rejects natural
  // anti-aliased rebuilds. Keep strict seam continuity on observed-anchored edges and bound interior
  // roughness by the per-pixel correction achieved so checkerboards and stripes still fail.
  if (finding.occluded && observedReferenceMask && anchored[0]!.edges + anchored[1]!.edges > 0) {
    if (!anchored.every(axis => axis.next <= axis.previous + 0.5 * axis.edges)) return false;
    const meanReduction = changedTargetCount > 0 ? Math.max(0, (changedTargetBefore - changedTargetAfter) / changedTargetCount) : 0;
    return occludedInterior.every(axis => axis.next <= Math.max(axis.previous + 0.5 * axis.edges, meanReduction * 0.5 * axis.edges));
  }
  return gradient.every(axis => axis.next <= axis.previous + 0.5 * axis.edges);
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

function combinedOverlayMask(markCore: Uint8Array, sourceExclusion?: Uint8Array): Uint8Array {
  if (!sourceExclusion || sourceExclusion.length !== markCore.length) return markCore;
  const out = new Uint8Array(markCore.length);
  for (let p = 0; p < markCore.length; p++) {
    if (markCore[p] || sourceExclusion[p]) out[p] = 255;
  }
  return out;
}

function improvesThroughInkWitness(
  before: Raster,
  candidate: Raster,
  invertedRgb: Float32Array,
  targetMask: Uint8Array,
  changed: Uint8Array,
): boolean {
  let targetBefore = 0;
  let targetAfter = 0;
  for (let p = 0; p < targetMask.length; p++) {
    const i = p * 4;
    const o = p * 3;
    const invR = Math.max(0, Math.min(255, Math.round(invertedRgb[o]!)));
    const invG = Math.max(0, Math.min(255, Math.round(invertedRgb[o + 1]!)));
    const invB = Math.max(0, Math.min(255, Math.round(invertedRgb[o + 2]!)));
    const prior = (Math.abs(before.data[i]! - invR) + Math.abs(before.data[i + 1]! - invG) + Math.abs(before.data[i + 2]! - invB)) / 3;
    const next = (Math.abs(candidate.data[i]! - invR) + Math.abs(candidate.data[i + 1]! - invG) + Math.abs(candidate.data[i + 2]! - invB)) / 3;
    if (targetMask[p]) {
      targetBefore += prior;
      targetAfter += next;
    }
    if (changed[p] && next > prior + 0.5) return false;
  }
  return targetBefore > 0 && targetAfter <= 0.5 * targetBefore;
}

function findingResolvedByRaster(
  before: Raster,
  after: Raster,
  reference: Raster,
  finding: DamageFinding,
  sigmaFlat: number,
): boolean {
  let priorSum = 0;
  let nextSum = 0;
  let count = 0;
  for (let p = 0; p < finding.defectSubMask.length; p++) {
    if (!finding.defectSubMask[p]) continue;
    const i = p * 4;
    priorSum += rgbDistance(before.data, i, reference.data, i);
    nextSum += rgbDistance(after.data, i, reference.data, i);
    count++;
  }
  if (!count || priorSum <= 0) return true;
  const meanAfter = nextSum / count;
  return meanAfter <= Math.max(8, sigmaFlat * 3) || nextSum <= 0.5 * priorSum;
}

/** Reapply the photo's observed relief before checking the paid candidate against the frozen witnesses. */
export function validatePaidSurgicalRepair(
  checkpoint: Raster, candidate: Raster, evidence: PaidSurgicalRepairEvidence, landmarks: readonly PixelRect[],
): { raster: Raster; changed: Uint8Array } | null {
  const { finding, inspection, markCore, scope } = evidence;
  const { reference, referenceMask, observedReferenceMask } = inspection;
  // The host must have clamped the return to the same hard fence sent to the service.
  const proposed = boundedRepairDelta(checkpoint, candidate, scope);
  if (!proposed?.peak) return null;
  const raster = { ...checkpoint, data: checkpoint.data.slice() };
  // The crop can contain pixels the model is free to suggest but the source cannot attest.
  // Preserve the local draft there and at collateral pixels that already match the witness.
  for (let p = 0; p < scope.length; p++) {
    if (!proposed.changed[p] || !referenceMask[p]) continue;
    const i = p * 4;
    if (rgbDistance(candidate.data, i, reference.data, i) >= rgbDistance(checkpoint.data, i, reference.data, i)) continue;
    raster.data.set(candidate.data.subarray(i, i + 3), i);
  }
  for (const hardware of inspection.findings) {
    if (hardware.kind !== 'erased-or-duplicated-hardware') continue;
    for (let p = 0; p < scope.length; p++) {
      if (!scope[p] || !hardware.defectSubMask[p] || !observedReferenceMask[p]) continue;
      const i = p * 4;
      raster.data.set(reference.data.subarray(i, i + 3), i);
    }
  }
  const delta = boundedRepairDelta(checkpoint, raster, scope);
  if (!delta?.peak || !improvesWitness(checkpoint, raster, reference, referenceMask, finding, delta.changed, observedReferenceMask)) return null;
  // The source-backed witness also makes a restored photographed edge distinguishable from a new stamp.
  const hardware = measureGenerativeHallucination(reference, raster, scope, landmarks, markCore);
  if (hardware.landmarksCorrupted || hardware.hallucinationFlagged) return null;
  if (evidence.source && evidence.authorizedWriteMask) {
    const overlayMask = combinedOverlayMask(markCore, evidence.sourceExclusion);
    const beforeInventory = evidence.checkpointInventory ?? auditHardwareInventory({
      source: evidence.source,
      draft: checkpoint,
      authorizedWriteMask: evidence.authorizedWriteMask,
      overlayMask,
    });
    const afterInventory = auditHardwareInventory({
      source: evidence.source,
      draft: raster,
      authorizedWriteMask: evidence.authorizedWriteMask,
      overlayMask,
      ...(beforeInventory.opacityFit.valid
        ? {
            inkRgb: beforeInventory.opacityFit.inkRgb,
            cohortOpacity: beforeInventory.opacityFit.alphaScalar,
            shadowRgb: beforeInventory.opacityFit.shadowRgb,
          }
        : {}),
    });
    const duplicateInScope = afterInventory.duplicatedMatches.some(match => {
      for (let p = 0; p < scope.length; p++) if (scope[p] && match.mask[p]) return true;
      return false;
    });
    if (
      duplicateInScope
      || afterInventory.duplicatedMatches.length > beforeInventory.duplicatedMatches.length
      || afterInventory.erasedIslands.length > beforeInventory.erasedIslands.length
      || afterInventory.stats.latticeMissing > beforeInventory.stats.latticeMissing
      || afterInventory.hallucinatedCount > beforeInventory.hallucinatedCount
      || afterInventory.stats.latticeRemoved > beforeInventory.stats.latticeRemoved
      || afterInventory.stats.latticeAdded > beforeInventory.stats.latticeAdded
      // An audit that could not run never admits a paid candidate.
      || afterInventory.stats.unaudited > 0
    ) {
      return null;
    }
  }
  return { raster, changed: delta.changed };
}

/** Reject a scoped host-fallback candidate as a unit unless it stays in scope and improves the frozen witnesses. */
export function validateScopedFallbackRepair(
  checkpoint: Raster,
  candidate: Raster,
  inspection: DamageInspection,
  defectSubMask: Uint8Array,
  scope: Uint8Array,
): { raster: Raster; changed: Uint8Array } | null {
  const delta = boundedRepairDelta(checkpoint, candidate, scope);
  if (!delta?.peak) return null;
  let pixels = 0;
  for (let p = 0; p < defectSubMask.length; p++) if (defectSubMask[p]) pixels++;
  if (!pixels) return null;
  const finding: DamageFinding = { kind: 'smooth-seam-step', defectSubMask, pixels };
  if (!improvesWitness(checkpoint, candidate, inspection.reference, inspection.referenceMask, finding, delta.changed)) {
    return null;
  }
  return { raster: { ...checkpoint, data: candidate.data.slice() }, changed: delta.changed };
}

/** Reject a candidate as a unit. The full checkpoint remains intact until all witnesses pass. */
export function repairSurgicalDamage(input: DamageInput, options: SurgicalRepairOptions = {}): SurgicalRepairResult {
  const { authorizedWriteMask, draft } = input;
  const baseline = detectDamage(input);
  let raster = draft, rollbacks = 0, adversarialRejected = baseline.adversarialRejected;
  const repairedMask = new Uint8Array(authorizedWriteMask.length);
  let remaining: DamageFinding[] = [];
  for (const finding of baseline.findings) {
    if (!finding.defectSubMask.some((value, i) => value && rgbDistance(raster.data, i * 4, baseline.reference.data, i * 4) > 0)) continue;
    // Occluded structural geometry cannot be copied from source; route it through scoped paid synthesis.
    if (!options.propose && finding.occluded && PAID_DAMAGE_KINDS.has(finding.kind)) {
      remaining.push(finding);
      continue;
    }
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

  let hardwareInventory: HardwareInventoryAudit | undefined;
  let throughInkTriggered = 0;
  let throughInkRecoveredPixels = 0;
  const throughInkEnabled = options.throughInkRecovery ?? !options.propose;
  if (throughInkEnabled && baseline.reached > 0) {
    const overlayMask = combinedOverlayMask(input.markCore, input.sourceExclusion);
    const beforeAudit = auditHardwareInventory({
      source: input.source,
      draft: raster,
      authorizedWriteMask,
      overlayMask,
    });
    hardwareInventory = beforeAudit;
    if (!beforeAudit.admitted && (beforeAudit.erasedIslands.length > 0 || beforeAudit.duplicatedMatches.length > 0)) {
      const checkpoint = { ...raster, data: raster.data.slice() };
      const candidate = proposeThroughInkHardwareRepair(checkpoint, authorizedWriteMask, beforeAudit);
      if (candidate) {
        const candidateCore = new Uint8Array(authorizedWriteMask.length);
        for (let p = 0; p < candidateCore.length; p++) {
          if (candidate.erasedMask[p] || candidate.duplicatedMask[p]) candidateCore[p] = 255;
        }
        const candidateScope = surgicalWriteMask(candidateCore, authorizedWriteMask, draft.width, draft.height);
        const delta = boundedRepairDelta(checkpoint, candidate.raster, candidateScope);
        const witnessOk = delta?.peak
          ? improvesThroughInkWitness(checkpoint, candidate.raster, beforeAudit.invertedRgb, candidateCore, delta.changed)
          : false;
        const afterAudit = witnessOk
          ? auditHardwareInventory({
              source: input.source,
              draft: candidate.raster,
              authorizedWriteMask,
              overlayMask,
              ...(beforeAudit.opacityFit.valid
                ? {
                    inkRgb: beforeAudit.opacityFit.inkRgb,
                    cohortOpacity: beforeAudit.opacityFit.alphaScalar,
                    shadowRgb: beforeAudit.opacityFit.shadowRgb,
                  }
                : {}),
            })
          : null;
        const beforeProblems = beforeAudit.stats.erasedCount + beforeAudit.stats.duplicatedCount;
        const afterProblems = afterAudit ? afterAudit.stats.erasedCount + afterAudit.stats.duplicatedCount : beforeProblems;
        const auditOk = afterAudit !== null
          && afterProblems < beforeProblems
          && afterAudit.stats.duplicatedCount <= beforeAudit.stats.duplicatedCount
          && afterAudit.stats.hallucinatedCount <= beforeAudit.stats.hallucinatedCount;
        if (delta?.peak && witnessOk && auditOk) {
          for (let i = 0; i < delta.changed.length; i++) if (delta.changed[i]) repairedMask[i] = 255;
          raster = candidate.raster;
          hardwareInventory = afterAudit;
          throughInkTriggered = beforeAudit.erasedIslands.length + beforeAudit.duplicatedMatches.length;
          throughInkRecoveredPixels = candidate.pixelsRestored;
          remaining = remaining.filter(finding =>
            !finding.occluded || !findingResolvedByRaster(checkpoint, raster, baseline.reference, finding, input.sigmaFlat));
        } else {
          rollbacks++;
          if (!delta) adversarialRejected++;
        }
      }
    }
  }

  const paidFinding = remaining.find(finding => PAID_DAMAGE_KINDS.has(finding.kind)
    && finding.defectSubMask.some((value, p) => value && rgbDistance(raster.data, p * 4, baseline.reference.data, p * 4) > 0));
  const scope = paidFinding && paidWriteMask(paidFinding, input, raster);
  const paidRepair = paidFinding && scope?.some(Boolean)
    ? {
        finding: paidFinding,
        inspection: baseline,
        scope,
        markCore: input.markCore,
        source: input.source,
        authorizedWriteMask,
        sourceExclusion: input.sourceExclusion,
        ...(hardwareInventory ? { checkpointInventory: hardwareInventory } : {}),
      }
    : undefined;
  return {
    raster,
    repairedMask,
    remaining,
    reached: baseline.reached,
    triggered: baseline.findings.length + throughInkTriggered,
    adversarialRejected,
    rollbacks,
    ...(paidRepair ? { paidRepair } : {}),
    ...(hardwareInventory ? { hardwareInventory } : {}),
    ...(throughInkRecoveredPixels > 0 ? { throughInkRecoveredPixels } : {}),
  };
}
