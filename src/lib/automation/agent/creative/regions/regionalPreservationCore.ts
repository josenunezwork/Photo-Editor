import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type {
  CreativePreservationInputV1, CreativePreservationProofBindingV1, CreativePreservationProofHandleV1,
  CreativePreservationProofPortV1, CreativePreservationReportV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';
import { CREATIVE_COMPOSITION_MAX_CHANNEL_V1, creativeCompositionSampleBoundV1 } from './regionalCompositionProof';
import { creativePreservationAllocationBudgetV1 } from './regionalPreservationBudget';
import { creativeSourcePixelsAreOpaqueV1 } from './regionalCandidateAdmission';
import { creativeAcceptedRegionIsValidV1 } from './reviewedRegion';
import { creativeSourceStampEqualsV1, creativeSourceStampIsValidV1 } from './regionReferenceBinding';

export type CreativePreservationProfileV1 = 'unit-range' | 'catalog-hdr';

/** Fixed by ADR 0076's native GPU feasibility, never applied to protected pixels. */
export const CREATIVE_HALF_BLEND_BOUND_V1 = 2 ** -11;
export const CREATIVE_BYTE_BLEND_BOUND_V1 = 1 / 255;

function report(code: CreativePreservationReportV1['code'], protectedSamples = 0, protectedMismatches = 0, maxFractionalError = 0, bound = 0): CreativePreservationReportV1 {
  return Object.freeze({ code, protectedSamples, protectedMismatches, maxFractionalError, bound });
}

function evidenceMatchesBinding(input: CreativePreservationInputV1): boolean {
  const { binding, reference, parent, revised, candidate, region } = input;
  const identity = binding.candidate;
  if (!creativeAcceptedRegionIsValidV1(region) || !identity || !creativeSourceStampIsValidV1(identity.source)) return false;
  if (![identity.intentRevision, identity.sequence, binding.rendererGeneration].every(value => Number.isSafeInteger(value) && value >= 0)) return false;
  if (![identity.sessionId, identity.candidateId, binding.recipeDigest, binding.referenceRecipeDigest].every(value => typeof value === 'string' && value.length > 0)) return false;
  if (identity.parentCandidateId !== binding.parentCandidateId || identity.referenceCandidateId !== binding.referenceCandidateId) return false;
  if (binding.referenceCandidateId !== region.binding.referenceCandidateId || binding.regionAcceptanceId !== region.binding.acceptanceId || binding.maskDigest !== region.binding.maskDigest) return false;
  if (reference.role !== 'reference' || parent.role !== 'parent' || revised.role !== 'revised' || candidate.role !== 'candidate') return false;
  if (reference.candidateId !== binding.referenceCandidateId || parent.candidateId !== binding.parentCandidateId || revised.candidateId !== identity.candidateId || candidate.candidateId !== identity.candidateId) return false;
  if (reference.recipeDigest !== binding.referenceRecipeDigest || candidate.recipeDigest !== binding.recipeDigest || revised.recipeDigest !== binding.recipeDigest || !parent.recipeDigest) return false;
  if (!creativeSourceStampEqualsV1(reference.source, region.binding.source)) return false;
  if (![parent, revised, candidate].every(frame => creativeSourceStampEqualsV1(frame.source, identity.source))) return false;
  return [reference, parent, revised, candidate].every(frame => frame.rendererGeneration === binding.rendererGeneration);
}

function nativeValue(snapshot: RawTextureSnapshot, index: number): number {
  return snapshot.storage === 'rgba8' ? snapshot.data[index]! / 255 : snapshot.data[index]!;
}

/** A numeric witness only; CC9 separately proves these are the exact live rendered frames. */
export function evaluateCreativePreservationProfileV1(input: CreativePreservationInputV1, profile: CreativePreservationProfileV1): CreativePreservationReportV1 {
  try {
    if ((profile !== 'unit-range' && profile !== 'catalog-hdr') || !evidenceMatchesBinding(input)) return report('unverifiable');
    const frames = [input.reference, input.parent, input.revised, input.candidate];
    const { width, height } = input.region.binding;
    const storage = input.reference.pixels.storage;
    if (!frames.every(frame => creativeSourcePixelsAreOpaqueV1(frame.pixels)
      && frame.pixels.width === width && frame.pixels.height === height && frame.pixels.storage === storage)) return report('unverifiable');
    if (frames.some(frame => frame.pixels.storage === 'rgba16f-float32' && frame.pixels.data.some(value => value < 0 || value > (profile === 'catalog-hdr' ? CREATIVE_COMPOSITION_MAX_CHANNEL_V1 : 1)))) return report('unverifiable');
    if (storage !== 'rgba8' && storage !== 'rgba16f-float32') return report('unverifiable');
    let bound = storage === 'rgba8' ? CREATIVE_BYTE_BLEND_BOUND_V1 : CREATIVE_HALF_BLEND_BOUND_V1;
    let fractionalFailed = false;
    let protectedSamples = 0;
    let protectedMismatches = 0;
    let maxFractionalError = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        // Native snapshots start at lower-left; accepted q starts at upper-left.
        const coverage = input.region.approvedAlpha8[(height - 1 - y) * width + x]! / 255;
        for (let channel = 0; channel < 4; channel += 1) {
          const index = (y * width + x) * 4 + channel;
          const reference = nativeValue(input.reference.pixels, index);
          const parent = nativeValue(input.parent.pixels, index);
          const candidate = nativeValue(input.candidate.pixels, index);
          if (coverage === 0) {
            protectedSamples += 1;
            if (candidate !== reference || parent !== reference) protectedMismatches += 1;
          } else {
            const revised = nativeValue(input.revised.pixels, index);
            const expected = reference + coverage * (revised - reference);
            const error = Math.abs(candidate - expected);
            const sampleBound = profile === 'catalog-hdr' ? creativeCompositionSampleBoundV1(reference, revised, storage) : bound;
            bound = Math.max(bound, sampleBound);
            maxFractionalError = Math.max(maxFractionalError, error);
            if (error > sampleBound) fractionalFailed = true;
          }
        }
      }
    }
    return report(protectedMismatches === 0 && !fractionalFailed ? 'proven' : 'failed', protectedSamples, protectedMismatches, maxFractionalError, bound);
  } catch { return report('unverifiable'); }
}

function copyBinding(binding: CreativePreservationProofBindingV1, proofDigest = binding.proofDigest): CreativePreservationProofBindingV1 {
  return Object.freeze({ ...binding, candidate: Object.freeze({ ...binding.candidate, source: Object.freeze({ ...binding.candidate.source }) }), proofDigest });
}

function bindingEquals(left: CreativePreservationProofBindingV1, right: CreativePreservationProofBindingV1): boolean {
  const a = left.candidate;
  const b = right.candidate;
  return left.proofDigest === right.proofDigest && left.recipeDigest === right.recipeDigest && left.referenceRecipeDigest === right.referenceRecipeDigest
    && left.referenceCandidateId === right.referenceCandidateId && left.parentCandidateId === right.parentCandidateId
    && left.regionAcceptanceId === right.regionAcceptanceId && left.maskDigest === right.maskDigest && left.rendererGeneration === right.rendererGeneration
    && a.sessionId === b.sessionId && a.candidateId === b.candidateId
    && a.parentCandidateId === b.parentCandidateId && a.referenceCandidateId === b.referenceCandidateId
    && a.intentRevision === b.intentRevision && a.sequence === b.sequence && creativeSourceStampEqualsV1(a.source, b.source);
}

/** Same-process correlation checksum, not a cryptographic or transferable authority. */
function evidenceDigest(input: CreativePreservationInputV1, profile: CreativePreservationProfileV1): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (const data of [input.region.approvedAlpha8, ...[input.reference, input.parent, input.revised, input.candidate].map(frame => frame.pixels.data)]) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    for (const byte of bytes) {
      first = Math.imul(first ^ byte, 0x01000193);
      second = Math.imul(second ^ byte, 0x85ebca6b);
    }
  }
  return `${profile === 'catalog-hdr' ? 'cc-catalog-hdr-preservation-v1' : 'cc-preservation-v1'}:${first >>> 0}:${second >>> 0}`;
}

/** Frozen records behind private handle identity; a cloned token shape never resolves. */
export function createCreativePreservationProfileRegistryV1(profile: CreativePreservationProfileV1): CreativePreservationProofPortV1 {
  let proofs = new WeakMap<object, CreativePreservationProofBindingV1>();
  return Object.freeze({
    revokePreservationProof(handle: CreativePreservationProofHandleV1): void { proofs.delete(handle); },
    clear(): void { proofs = new WeakMap(); },
    provePreservation(input: CreativePreservationInputV1): CreativePreservationProofHandleV1 | null {
      const frames = [input?.reference, input?.parent, input?.revised, input?.candidate];
      if (!frames.every(frame => frame && creativeSourcePixelsAreOpaqueV1(frame.pixels)) || !creativeAcceptedRegionIsValidV1(input.region)) return null;
      // Do not allocate four unchecked full-frame copies before byte admission.
      const storage = input.reference.pixels.storage;
      if (storage !== 'rgba16f-float32' && storage !== 'rgba8') return null;
      // Host must include its other retained frames/scratch before capture. This
      // second check admits the known proof-local envelope before cloning.
      if (!creativePreservationAllocationBudgetV1(input.region.binding.width, input.region.binding.height, storage, 0, 'region-registry-proof').allowed) return null;
      if (typeof SharedArrayBuffer !== 'undefined' && [input.region.approvedAlpha8, ...frames.map(frame => frame.pixels.data)].some(data => data.buffer instanceof SharedArrayBuffer)) return null;
      // Clone native carriers before validation; the host keeps no mutable alias to this evidence.
      let retained: CreativePreservationInputV1;
      try {
        const copyFrame = (frame: CreativePreservationInputV1['reference']): CreativePreservationInputV1['reference'] => {
          const pixels = frame.pixels;
          if (pixels.storage === 'rgba16f-float32') return { ...frame, source: { ...frame.source }, pixels: { ...pixels, data: pixels.data.slice() } };
          if (pixels.storage === 'rgba8') return { ...frame, source: { ...frame.source }, pixels: { ...pixels, data: pixels.data.slice() } };
          throw new Error('Only native RGBA carriers can prove creative preservation.');
        };
        retained = { ...input, binding: copyBinding(input.binding), reference: copyFrame(input.reference), parent: copyFrame(input.parent), revised: copyFrame(input.revised), candidate: copyFrame(input.candidate), region: { ...input.region, binding: { ...input.region.binding, source: { ...input.region.binding.source } }, approvedAlpha8: input.region.approvedAlpha8.slice() } };
      } catch { return null; }
      if (evaluateCreativePreservationProfileV1(retained, profile).code !== 'proven') return null;
      const handle: CreativePreservationProofHandleV1 = Object.freeze({ kind: 'creative-preservation-proof-v1', token: Object.freeze({}) });
      proofs.set(handle, copyBinding(retained.binding, evidenceDigest(retained, profile)));
      return handle;
    },
    resolvePreservationProof(handle: CreativePreservationProofHandleV1): CreativePreservationProofBindingV1 | null {
      const binding = handle?.kind === 'creative-preservation-proof-v1' ? proofs.get(handle) : undefined;
      return binding ? copyBinding(binding) : null;
    },
    preservationProofIsCurrent(handle: CreativePreservationProofHandleV1, binding: CreativePreservationProofBindingV1): boolean {
      const retained = handle?.kind === 'creative-preservation-proof-v1' ? proofs.get(handle) : undefined;
      try { return retained !== undefined && bindingEquals(retained, binding); } catch { return false; }
    },
  });
}
