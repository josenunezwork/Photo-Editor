import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type {
  CreativeTwoRegionCompositionInputV1, CreativeTwoRegionCompositionBindingV1, CreativeTwoRegionCompositionHandleV1,
  CreativeTwoRegionCompositionPortV1, CreativeTwoRegionCompositionReportV1,
} from '@/lib/automation/agent/creative/creativeSessionTypes';
import { creativePreservationAllocationBudgetV1 } from './regionalPreservationBudget';
import { creativeSourcePixelsAreOpaqueV1 } from './regionalCandidateAdmission';
import { creativeAcceptedRegionIsValidV1 } from './reviewedRegion';
import { creativeSourceStampEqualsV1, creativeSourceStampIsValidV1 } from './regionReferenceBinding';

/** Closed catalog: +2EV reference followed by +2EV outside exposure reaches 16. */
export const CREATIVE_COMPOSITION_MAX_CHANNEL_V1 = 16;

/** Binary16 spacing below the closed branch envelope, with a 2^-11 floor.
 * The tested framebuffer conversion can truncate rather than round to nearest. This bound is per sample, never used at q=0.
 * RGBA8 uses the established one-code-value bound. */
export function creativeCompositionSampleBoundV1(outside: number, inside: number, storage: 'rgba8' | 'rgba16f-float32'): number {
  if (storage === 'rgba8') return 1 / 255;
  const magnitude = Math.max(Math.abs(outside), Math.abs(inside));
  return 2 ** (Math.max(0, Math.ceil(Math.log2(magnitude || 1))) - 11);
}

function report(code: CreativeTwoRegionCompositionReportV1['code'], comparedSamples = 0, outsideSamples = 0, outsideMismatches = 0, maxError = 0, bound = 0): CreativeTwoRegionCompositionReportV1 {
  return Object.freeze({ code, comparedSamples, outsideSamples, outsideMismatches, maxError, bound });
}

function evidenceMatchesBinding(input: CreativeTwoRegionCompositionInputV1): boolean {
  const { binding, reference, outside, inside, candidate, region } = input;
  const identity = binding.candidate;
  if (!creativeAcceptedRegionIsValidV1(region) || !identity || !creativeSourceStampIsValidV1(identity.source)) return false;
  if (![identity.intentRevision, identity.sequence, binding.rendererGeneration].every(value => Number.isSafeInteger(value) && value >= 0)) return false;
  if (![identity.sessionId, identity.candidateId, binding.recipeDigest, binding.referenceRecipeDigest, binding.insideRecipeDigest, binding.outsideRecipeDigest].every(value => typeof value === 'string' && value.length > 0)) return false;
  if (identity.parentCandidateId !== binding.parentCandidateId || identity.referenceCandidateId !== binding.referenceCandidateId) return false;
  if (binding.referenceCandidateId !== region.binding.referenceCandidateId || binding.regionAcceptanceId !== region.binding.acceptanceId || binding.maskDigest !== region.binding.maskDigest) return false;
  if (reference.role !== 'reference' || outside.role !== 'outside' || inside.role !== 'inside' || candidate.role !== 'candidate') return false;
  if (reference.candidateId !== binding.referenceCandidateId || outside.candidateId !== identity.candidateId || inside.candidateId !== identity.candidateId || candidate.candidateId !== identity.candidateId) return false;
  if (reference.recipeDigest !== binding.referenceRecipeDigest || candidate.recipeDigest !== binding.recipeDigest || inside.recipeDigest !== binding.insideRecipeDigest || outside.recipeDigest !== binding.outsideRecipeDigest) return false;
  if (!creativeSourceStampEqualsV1(reference.source, region.binding.source)) return false;
  if (![outside, inside, candidate].every(frame => creativeSourceStampEqualsV1(frame.source, identity.source))) return false;
  return [reference, outside, inside, candidate].every(frame => frame.rendererGeneration === binding.rendererGeneration);
}

function nativeValue(snapshot: RawTextureSnapshot, index: number): number {
  return snapshot.storage === 'rgba8' ? snapshot.data[index]! / 255 : snapshot.data[index]!;
}

/** Numeric composition evidence only. The host attests exact graphs, raw source
 * alpha, current resource residency and the finite closed recipe catalog.
 * The original reference is provenance; it is NOT the outside comparison target. */
export function evaluateCreativeTwoRegionCompositionV1(input: CreativeTwoRegionCompositionInputV1): CreativeTwoRegionCompositionReportV1 {
  try {
    if (!evidenceMatchesBinding(input)) return report('unverifiable');
    const frames = [input.reference, input.outside, input.inside, input.candidate];
    const { width, height } = input.region.binding;
    const storage = input.reference.pixels.storage;
    if (storage !== 'rgba8' && storage !== 'rgba16f-float32') return report('unverifiable');
    if (!frames.every(frame => creativeSourcePixelsAreOpaqueV1(frame.pixels)
      && frame.pixels.width === width && frame.pixels.height === height && frame.pixels.storage === storage)) return report('unverifiable');
    if (frames.some(frame => frame.pixels.storage === 'rgba16f-float32'
      && frame.pixels.data.some(value => value < 0 || value > CREATIVE_COMPOSITION_MAX_CHANNEL_V1))) return report('unverifiable');
    let comparedSamples = 0;
    let outsideSamples = 0;
    let outsideMismatches = 0;
    let maxError = 0;
    let bound = 0;
    let failed = false;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const coverage = input.region.approvedAlpha8[(height - 1 - y) * width + x]! / 255;
        for (let channel = 0; channel < 4; channel += 1) {
          const index = (y * width + x) * 4 + channel;
          const outside = nativeValue(input.outside.pixels, index);
          const candidate = nativeValue(input.candidate.pixels, index);
          comparedSamples += 1;
          if (coverage === 0) {
            outsideSamples += 1;
            maxError = Math.max(maxError, Math.abs(candidate - outside));
            if (candidate !== outside) outsideMismatches += 1;
          } else {
            const inside = nativeValue(input.inside.pixels, index);
            const error = Math.abs(candidate - (outside + coverage * (inside - outside)));
            const sampleBound = creativeCompositionSampleBoundV1(outside, inside, storage);
            maxError = Math.max(maxError, error);
            bound = Math.max(bound, sampleBound);
            if (error > sampleBound) failed = true;
          }
        }
      }
    }
    return report(!failed && outsideMismatches === 0 ? 'proven' : 'failed', comparedSamples, outsideSamples, outsideMismatches, maxError, bound);
  } catch { return report('unverifiable'); }
}

function copyBinding(binding: CreativeTwoRegionCompositionBindingV1, proofDigest = binding.proofDigest): CreativeTwoRegionCompositionBindingV1 {
  return Object.freeze({ ...binding, candidate: Object.freeze({ ...binding.candidate, source: Object.freeze({ ...binding.candidate.source }) }), proofDigest });
}

function bindingEquals(left: CreativeTwoRegionCompositionBindingV1, right: CreativeTwoRegionCompositionBindingV1): boolean {
  const a = left.candidate;
  const b = right.candidate;
  return left.proofDigest === right.proofDigest && left.recipeDigest === right.recipeDigest && left.referenceRecipeDigest === right.referenceRecipeDigest
    && left.insideRecipeDigest === right.insideRecipeDigest && left.outsideRecipeDigest === right.outsideRecipeDigest
    && left.referenceCandidateId === right.referenceCandidateId && left.parentCandidateId === right.parentCandidateId
    && left.regionAcceptanceId === right.regionAcceptanceId && left.maskDigest === right.maskDigest && left.rendererGeneration === right.rendererGeneration
    && a.sessionId === b.sessionId && a.candidateId === b.candidateId
    && a.parentCandidateId === b.parentCandidateId && a.referenceCandidateId === b.referenceCandidateId
    && a.intentRevision === b.intentRevision && a.sequence === b.sequence && creativeSourceStampEqualsV1(a.source, b.source);
}

/** Same-process correlation checksum, not a cryptographic or transferable authority. */
function evidenceDigest(input: CreativeTwoRegionCompositionInputV1): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (const data of [input.region.approvedAlpha8, ...[input.reference, input.outside, input.inside, input.candidate].map(frame => frame.pixels.data)]) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    for (const byte of bytes) {
      first = Math.imul(first ^ byte, 0x01000193);
      second = Math.imul(second ^ byte, 0x85ebca6b);
    }
  }
  return `cc-composition-v1:${first >>> 0}:${second >>> 0}`;
}

/** Frozen records behind private handle identity; a cloned token shape never resolves. */
export function createCreativeTwoRegionCompositionRegistryV1(): CreativeTwoRegionCompositionPortV1 {
  let proofs = new WeakMap<object, CreativeTwoRegionCompositionBindingV1>();
  return Object.freeze({
    revokeCompositionProof(handle: CreativeTwoRegionCompositionHandleV1): void { proofs.delete(handle); },
    clear(): void { proofs = new WeakMap(); },
    proveComposition(input: CreativeTwoRegionCompositionInputV1): CreativeTwoRegionCompositionHandleV1 | null {
      const frames = [input?.reference, input?.outside, input?.inside, input?.candidate];
      if (!frames.every(frame => frame && creativeSourcePixelsAreOpaqueV1(frame.pixels)) || !creativeAcceptedRegionIsValidV1(input.region)) return null;
      // Do not allocate four unchecked full-frame copies before byte admission.
      const storage = input.reference.pixels.storage;
      if (storage !== 'rgba16f-float32' && storage !== 'rgba8') return null;
      // Host must include its other retained frames/scratch before capture. This
      // second check admits the known proof-local envelope before cloning.
      if (!creativePreservationAllocationBudgetV1(input.region.binding.width, input.region.binding.height, storage, 0, 'region-registry-proof').allowed) return null;
      if (typeof SharedArrayBuffer !== 'undefined' && [input.region.approvedAlpha8, ...frames.map(frame => frame.pixels.data)].some(data => data.buffer instanceof SharedArrayBuffer)) return null;
      // Clone native carriers before validation; the host keeps no mutable alias to this evidence.
      let retained: CreativeTwoRegionCompositionInputV1;
      try {
        const copyFrame = (frame: CreativeTwoRegionCompositionInputV1['reference']): CreativeTwoRegionCompositionInputV1['reference'] => {
          const pixels = frame.pixels;
          if (pixels.storage === 'rgba16f-float32') return { ...frame, source: { ...frame.source }, pixels: { ...pixels, data: pixels.data.slice() } };
          if (pixels.storage === 'rgba8') return { ...frame, source: { ...frame.source }, pixels: { ...pixels, data: pixels.data.slice() } };
          throw new Error('Only native RGBA carriers can prove creative composition.');
        };
        retained = { ...input, binding: copyBinding(input.binding), reference: copyFrame(input.reference), outside: copyFrame(input.outside), inside: copyFrame(input.inside), candidate: copyFrame(input.candidate), region: { ...input.region, binding: { ...input.region.binding, source: { ...input.region.binding.source } }, approvedAlpha8: input.region.approvedAlpha8.slice() } };
      } catch { return null; }
      if (evaluateCreativeTwoRegionCompositionV1(retained).code !== 'proven') return null;
      const handle: CreativeTwoRegionCompositionHandleV1 = Object.freeze({ kind: 'creative-two-region-composition-v1', token: Object.freeze({}) });
      proofs.set(handle, copyBinding(retained.binding, evidenceDigest(retained)));
      return handle;
    },
    resolveCompositionProof(handle: CreativeTwoRegionCompositionHandleV1): CreativeTwoRegionCompositionBindingV1 | null {
      const binding = handle?.kind === 'creative-two-region-composition-v1' ? proofs.get(handle) : undefined;
      return binding ? copyBinding(binding) : null;
    },
    compositionProofIsCurrent(handle: CreativeTwoRegionCompositionHandleV1, binding: CreativeTwoRegionCompositionBindingV1): boolean {
      const retained = handle?.kind === 'creative-two-region-composition-v1' ? proofs.get(handle) : undefined;
      try { return retained !== undefined && bindingEquals(retained, binding); } catch { return false; }
    },
  });
}
