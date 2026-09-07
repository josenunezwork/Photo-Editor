import type { Compositor } from '@/engine/Compositor';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { Document } from '@/model/Document';
import type { CreativeAssignmentCompiledV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentDraftV1, CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerAcceptedMaskV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import { creativePartnerRegionSnapshotV1 } from '@/lib/automation/agent/creative/creativePartnerNativeResources';
import { creativeSourcePixelsAreOpaqueV1 } from '@/lib/automation/agent/creative/regions/regionalCandidateAdmission';
import { creativePreservationAllocationBudgetV1, CREATIVE_MAX_PROOF_BYTES_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { createCreativePartnerProofBufferPoolV1 } from '@/lib/automation/agent/creativePartner/resources/proofBufferPool';
import { digestCreativePartnerNativeSourceV1 } from '@/lib/automation/agent/creativePartner/resources/nativeSourceDigest';
import { evaluateCreativeTwoRegionCompositionV1 } from '@/lib/automation/agent/creative/regions/regionalCompositionProof';
import { sha256Bytes, sha256Text } from '@/lib/automation/core';

export interface CreativePartnerStreamedNativeFrameV1 {
  readonly nativeDigest: string;
  readonly examinedBytes: number;
  readonly examinedChannels: number;
  readonly tileCount: number;
  /** Bounded pool reservation for this stream. Accounting, never a process RSS measurement. */
  readonly reservedWorkingBytes: number;
}

/**
 * Streams one complete native frame through the Compositor capture lease: bounded tile reads into a
 * pool reservation and an incremental raw SHA, with no full-resolution CPU carrier and no extra full
 * texture copy. The digest is the same value as hashing the whole frame, so every stored source and
 * proof digest stays comparable across the streamed and full-frame paths.
 *
 * The stream examines every channel for finiteness and every alpha sample for opacity. It does not
 * repeat `creativeNativeColorPixelsAreValidV1`'s magnitude bound: the storage the lease reports is
 * the renderer's own RGBA8/RGBA16F destination, whose readback cannot exceed that range finitely.
 */
export async function digestCreativePartnerNativeFrameV1(input: Readonly<{
  renderer: Compositor; document: Document; width: number; height: number;
  storage: 'rgba16f-float32' | 'rgba8'; isCurrent: () => boolean;
}>): Promise<CreativePartnerStreamedNativeFrameV1 | null> {
  const { renderer, document, width, height, storage, isCurrent } = input;
  const pool = createCreativePartnerProofBufferPoolV1();
  if (!pool || !isCurrent()) return null;
  const controller = new AbortController();
  let capture: Awaited<ReturnType<Compositor['openCreativeNativeCapture']>> = null;
  try {
    renderer.invalidate();
    capture = await renderer.openCreativeNativeCapture(document, { signal: controller.signal, isCurrent, maxRetainedBytes: CREATIVE_MAX_PROOF_BYTES_V1 });
    if (!capture || capture.width !== width || capture.height !== height || capture.storage !== storage || !isCurrent()) return null;
    const ticket = capture;
    const current = () => isCurrent() && renderer.creativeNativeCaptureIsCurrent(ticket);
    const result = await digestCreativePartnerNativeSourceV1({ capture: ticket, pool, signal: controller.signal, isCurrent: current,
      readTileInto: (tile, target, lease) => renderer.readCreativeNativeCaptureTileInto(ticket, { tile, target, lease, pool, signal: controller.signal, isCurrent: current }) });
    if (!result || !current()) return null;
    return Object.freeze({ nativeDigest: result.sourceDigest, examinedBytes: result.examinedBytes,
      examinedChannels: result.examinedChannels, tileCount: result.tileCount, reservedWorkingBytes: result.reservedWorkingBytes });
  } catch { return null; }
  finally {
    controller.abort();
    if (capture) renderer.releaseCreativeNativeCapture(capture);
    pool.dispose();
    renderer.invalidate();
  }
}

export interface CreativePartnerNativeProofV1 {
  readonly nativeDigest: string;
  readonly proofDigest: string;
  readonly kinds: readonly ('whole-photo-exact' | 'preserve-complement' | 'protected-reference')[];
}

/** Complete native carriers, never samples or an sRGB screenshot. The Canvas adapter binds the actual displayed frame separately. */
export async function proveCreativePartnerNativeGraphV1(input: Readonly<{
  renderer: Compositor; sourceDocument: Document; compiled: CreativeAssignmentCompiledV1; draft: CreativeAssignmentDraftV1;
  mask: CreativePartnerAcceptedMaskV1 | null; reference: RawTextureSnapshot | null; isCurrent: () => boolean;
}>): Promise<CreativePartnerNativeProofV1 | null> {
  const { renderer, compiled, draft, mask } = input;
  const storage = renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';
  const { width, height } = input.sourceDocument;
  // The two branches below retain completely different amounts, and `resourcePlan` already says which
  // one this is, so each is charged its own measured term instead of one shared worst case.
  const path = compiled.resourcePlan.length === 0 ? 'whole-photo-stream' as const : 'region-carrier-proof' as const;
  if (compiled.strategy !== 'raster-carrier-v1' || compiled.proofStages.length !== 0 || !input.isCurrent() || draft.graph.protection !== null || compiled.resourcePlan.length > 1
    || !creativePreservationAllocationBudgetV1(width, height, storage, 32 * 1024 * 1024, path).allowed) return null;
  try {
    const kinds: ('whole-photo-exact' | 'preserve-complement')[] = ['whole-photo-exact'];
    let nativeDigest: string | null = null;
    if (compiled.resourcePlan.length === 0) {
      // Whole-photo evidence streams through the capture lease; no full-resolution CPU frame is held.
      const streamed = await digestCreativePartnerNativeFrameV1({ renderer, document: compiled.document, width, height, storage, isCurrent: input.isCurrent });
      if (!streamed || !input.isCurrent()) return null;
      nativeDigest = streamed.nativeDigest;
    } else {
      renderer.invalidate();
      const candidate = renderer.captureCreativeNativeSnapshot(compiled.document);
      if (!creativeSourcePixelsAreOpaqueV1(candidate) || !candidate || !input.isCurrent()) return null;
      if (!mask || !input.reference || mask.region.polarity !== 'edit-inside') return null;
      const resource = compiled.resourcePlan[0]!;
      if (resource.kind !== 'copy-region') return null;
      const base = compiled.document.layers.find(layer => layer.id === resource.sourceLayerId);
      const carrier = compiled.document.layers.find(layer => layer.id === resource.targetLayerId);
      if (!base || !carrier || resource.regionId !== mask.region.regionId) return null;
      const outsideDocument = structuredClone(compiled.document); outsideDocument.layers = [structuredClone(base)];
      const insideDocument = structuredClone(compiled.document); insideDocument.layers = [{ ...structuredClone(carrier), hasMask: false }];
      renderer.invalidate(); const outside = renderer.captureCreativeNativeSnapshot(outsideDocument);
      renderer.invalidate(); const inside = renderer.captureCreativeNativeSnapshot(insideDocument);
      if (!outside || !inside || !input.isCurrent()) return null;
      const region = creativePartnerRegionSnapshotV1(mask);
      const source = region.binding.source;
      const identity = { sessionId: draft.assignmentId, candidateId: draft.branchId, parentCandidateId: draft.parentBranchId ?? draft.branchId,
        referenceCandidateId: mask.region.referenceBranchId, source, intentRevision: draft.intentRevision, sequence: draft.intentRevision };
      const frame = (role: 'reference' | 'outside' | 'inside' | 'candidate', pixels: RawTextureSnapshot) => ({ role, pixels,
        candidateId: role === 'reference' ? mask.region.referenceBranchId : draft.branchId, recipeDigest: draft.graphDigest,
        source, rendererGeneration: mask.region.source.rendererGeneration });
      const report = evaluateCreativeTwoRegionCompositionV1({ reference: frame('reference', input.reference), outside: frame('outside', outside),
        inside: frame('inside', inside), candidate: frame('candidate', candidate), region,
        binding: { candidate: identity, recipeDigest: draft.graphDigest, referenceRecipeDigest: draft.graphDigest,
          insideRecipeDigest: draft.graphDigest, outsideRecipeDigest: draft.graphDigest, referenceCandidateId: mask.region.referenceBranchId,
          parentCandidateId: identity.parentCandidateId, regionAcceptanceId: mask.region.acceptanceId, maskDigest: mask.region.maskDigest,
          rendererGeneration: mask.region.source.rendererGeneration, proofDigest: 'pending' } });
      if (report.code !== 'proven') return null;
      kinds.push('preserve-complement');
      // Copy before hashing yields, so renderer/caller reuse cannot alter the evidence.
      const bytes = new Uint8Array(candidate.data.buffer, candidate.data.byteOffset, candidate.data.byteLength).slice();
      nativeDigest = await sha256Bytes(bytes);
    }
    if (!nativeDigest || !input.isCurrent()) return null;
    const proofDigest = await sha256Text(JSON.stringify({ domain: 'creative-partner-native-proof-v1', nativeDigest,
      graphDigest: draft.graphDigest, maskDigest: mask?.region.maskDigest ?? null, width, height, storage }));
    return input.isCurrent() ? Object.freeze({ nativeDigest, proofDigest, kinds: Object.freeze(kinds) }) : null;
  } catch { return null; }
  finally { renderer.invalidate(); }
}

/** Float32 mask normalization and mix, followed by one native destination quantization. */
export function creativePartnerMaskedSampleBoundV1(outside: number, inside: number, alpha8: number, storage: 'rgba16f-float32' | 'rgba8'): number {
  if (![outside, inside].every(Number.isFinite) || !Number.isInteger(alpha8) || alpha8 < 0 || alpha8 > 255) return NaN;
  if (alpha8 === 0 || alpha8 === 255) return 0;
  const q = alpha8 / 255;
  const expected = outside * (1 - q) + inside * q;
  // Five rounded float32 operations cover normalized A8 and either native mix evaluation order.
  const u = 2 ** -24;
  const arithmetic = (5 * u / (1 - 5 * u)) * (Math.abs(outside) + Math.abs(inside));
  const magnitude = Math.abs(expected) + arithmetic;
  const quantum = storage === 'rgba8' ? 1 / 255 : magnitude < 2 ** -14 ? 2 ** -24 : 2 ** (Math.floor(Math.log2(magnitude)) - 10);
  return arithmetic + quantum;
}

function maskedFrameValid(frame: RawTextureSnapshot | null, width: number, height: number, storage: 'rgba16f-float32' | 'rgba8'): frame is RawTextureSnapshot {
  if (![width, height].every(value => Number.isSafeInteger(value) && value > 0) || !frame || frame.version !== 1 || frame.role !== 'resource-color' || frame.origin !== 'webgl-lower-left' || frame.storage !== storage || frame.width !== width || frame.height !== height
    || frame.data.length !== width * height * 4 || (storage === 'rgba8' ? !(frame.data instanceof Uint8Array) : !(frame.data instanceof Float32Array))) return false;
  const maximum = storage === 'rgba8' ? 255 : 65504;
  for (let i = 0; i < frame.data.length; i++) {
    const value = frame.data[i]!;
    if (!Number.isFinite(value) || Math.abs(value) > maximum || i % 4 === 3 && value !== (storage === 'rgba8' ? 255 : 1)) return false;
  }
  return true;
}

/** Exhaustive linear native stage equation; the host supplies only privately rebuilt role documents. */
export function creativePartnerMaskedFramesMatchV1(outside: RawTextureSnapshot, inside: RawTextureSnapshot, candidate: RawTextureSnapshot, alpha8: Uint8Array): boolean {
  const { width, height, storage } = candidate;
  if (storage !== 'rgba8' && storage !== 'rgba16f-float32' || alpha8.length !== width * height
    || !maskedFrameValid(outside, width, height, storage) || !maskedFrameValid(inside, width, height, storage) || !maskedFrameValid(candidate, width, height, storage)) return false;
  const scale = storage === 'rgba8' ? 255 : 1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const mask = alpha8[(height - 1 - y) * width + x]!;
    const offset = (y * width + x) * 4;
    const q = mask / 255;
    for (let channel = 0; channel < 3; channel++) {
      const a = outside.data[offset + channel]! / scale; const b = inside.data[offset + channel]! / scale;
      const actual = candidate.data[offset + channel]! / scale;
      if (mask === 0 ? actual !== a : mask === 255 ? actual !== b
        : Math.abs(actual - (a * (1 - q) + b * q)) > creativePartnerMaskedSampleBoundV1(a, b, mask, storage)) return false;
    }
  }
  return true;
}

/**
 * Two protection bindings name the same independent frozen reference. Compare the four exact fields:
 * the canonical draft sorts its keys and the live binding does not, so a serialized comparison of the
 * same reference disagrees on key order alone.
 */
export function creativePartnerProtectionBindingsMatchV1(
  left: CreativeAssignmentGraphV1['protection'], right: CreativeAssignmentGraphV1['protection']): boolean {
  if (left === null || right === null) return left === right;
  return left.regionId === right.regionId && left.referenceBranchId === right.referenceBranchId
    && left.referenceFrameId === right.referenceFrameId && left.referenceGraphDigest === right.referenceGraphDigest;
}

/**
 * Protected alpha8 coverage `p`; the edit's coverage is `255 − p`. Defined once, here, for every
 * protection check. A value outside the closed byte range has no coverage and returns NaN.
 */
export function creativePartnerEditCoverageV1(protectedAlpha8: number): number {
  return Number.isInteger(protectedAlpha8) && protectedAlpha8 >= 0 && protectedAlpha8 <= 255 ? 255 - protectedAlpha8 : NaN;
}

/**
 * One protected native stage against the independent frozen reference. `edited` is the current edited
 * stack beneath the protection layer, `reference` the frozen reference it restores and `candidate` the
 * composited result. Exact protection holds where edit coverage is zero: the candidate equals the
 * reference byte for byte. The edited stack is preserved exactly where edit coverage is complete.
 * Feathered coverage in between uses the same weighted-blend oracle and renderer-derived tolerance as
 * an ordinary masked stage.
 */
export function creativePartnerProtectedFramesMatchV1(edited: RawTextureSnapshot, reference: RawTextureSnapshot,
  candidate: RawTextureSnapshot, protectedAlpha8: Uint8Array): boolean {
  if (!(protectedAlpha8 instanceof Uint8Array)) return false;
  const edit = new Uint8Array(protectedAlpha8.length);
  for (let index = 0; index < protectedAlpha8.length; index++) {
    const coverage = creativePartnerEditCoverageV1(protectedAlpha8[index]!);
    if (!Number.isInteger(coverage)) return false;
    edit[index] = coverage;
  }
  return creativePartnerMaskedFramesMatchV1(reference, edited, candidate, edit);
}

/** Separate CP backend: literal globals, then one masked native adjustment per ordered region. */
export async function proveCreativePartnerMaskedGraphV1(input: Readonly<{
  renderer: Compositor; sourceDocument: Document; compiled: CreativeAssignmentCompiledV1; draft: CreativeAssignmentDraftV1;
  masks: readonly CreativePartnerAcceptedMaskV1[];
  /** `referenceDigest` is the freeze-time hash of `pixels`, retained apart from them; see below. */
  protection?: Readonly<{ binding: NonNullable<CreativeAssignmentGraphV1['protection']>; pixels: RawTextureSnapshot; referenceDigest: string }> | null;
  isCurrent: () => boolean;
}>): Promise<CreativePartnerNativeProofV1 | null> {
  const { renderer, compiled, draft, masks } = input;
  const { width, height } = input.sourceDocument;
  const storage = renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';
  const protection = input.protection ?? null;
  if (compiled.strategy !== 'masked-adjustment-v1' || !creativePartnerProtectionBindingsMatchV1(protection?.binding ?? null, draft.graph.protection) || masks.length > 3
    || compiled.resourcePlan.length !== compiled.proofStages.length + (protection ? 1 : 0) || compiled.proofStages.length > 3
    || !input.isCurrent() || !creativePreservationAllocationBudgetV1(width, height, storage, 32 * 1024 * 1024,
      protection ? 'frozen-protection' : compiled.proofStages.length ? 'masked-stage-proof' : 'whole-photo-stream').allowed) return null;
  const capture = (document: Document) => { renderer.invalidate(); return renderer.captureCreativeNativeSnapshot(document); };
  try {
    // A whole-photo masked graph has nothing to compare stage by stage, so its evidence streams
    // through the capture lease. Ordered regions and frozen protection compare complete frames and
    // still hold them.
    let final: RawTextureSnapshot | null = null;
    let nativeDigest: string | null = null;
    if (compiled.proofStages.length === 0 && !protection) {
      const streamed = await digestCreativePartnerNativeFrameV1({ renderer, document: compiled.document, width, height, storage, isCurrent: input.isCurrent });
      if (!streamed || !input.isCurrent()) return null;
      nativeDigest = streamed.nativeDigest;
    } else {
      final = capture(compiled.document);
      if (!maskedFrameValid(final, width, height, storage) || !input.isCurrent()) return null;
    }
    let previousIndex = -1;
    for (let stageIndex = 0; stageIndex < compiled.proofStages.length; stageIndex++) {
      const stage = compiled.proofStages[stageIndex]!;
      const resource = compiled.resourcePlan[stageIndex]!;
      const mask = masks.find(value => value.region.regionId === stage.regionId);
      const index = compiled.document.layers.findIndex(layer => layer.id === stage.adjustmentLayerId);
      const layer = compiled.document.layers[index];
      const nativeMask = renderer.resources.getMask(stage.adjustmentLayerId);
      if (!mask || mask.region.polarity !== 'edit-inside' || resource.kind !== 'mask-only' || resource.targetLayerId !== stage.adjustmentLayerId
        || resource.regionId !== stage.regionId || index <= previousIndex || index < 1 || !layer || layer.type !== 'adjustment'
        || !layer.hasMask || !layer.maskEnabled || layer.opacity !== 1 || layer.adjustmentScope !== 'backdrop'
        || !nativeMask || nativeMask.width !== width || nativeMask.height !== height || !input.isCurrent()) return null;
      previousIndex = index;
      const outsideDocument = { ...compiled.document, layers: compiled.document.layers.slice(0, index) };
      const insideDocument = { ...compiled.document, layers: [...outsideDocument.layers, { ...layer, hasMask: false }] };
      const stageDocument = { ...compiled.document, layers: compiled.document.layers.slice(0, index + 1) };
      const outside = capture(outsideDocument); const inside = capture(insideDocument);
      const candidate = index === compiled.document.layers.length - 1 ? final : capture(stageDocument);
      if (!outside || !inside || !candidate || !input.isCurrent() || !creativePartnerMaskedFramesMatchV1(outside, inside, candidate, mask.alpha8)) return null;
    }
    if (protection) {
      const resource = compiled.resourcePlan[compiled.resourcePlan.length - 1]!;
      const layer = compiled.document.layers[compiled.document.layers.length - 1]!;
      const mask = masks.find(value => value.region.regionId === protection.binding.regionId);
      const nativeMask = renderer.resources.getMask(layer.id);
      if (!mask || resource.kind !== 'frozen-reference' || resource.targetLayerId !== layer.id
        || resource.regionId !== protection.binding.regionId || resource.referenceBranchId !== protection.binding.referenceBranchId
        || resource.referenceFrameId !== protection.binding.referenceFrameId || resource.referenceGraphDigest !== protection.binding.referenceGraphDigest
        || layer.type !== 'raster' || layer.effects.length !== 0 || !layer.hasMask || !layer.maskEnabled || layer.opacity !== 1
        || !nativeMask || nativeMask.width !== width || nativeMask.height !== height || !maskedFrameValid(protection.pixels, width, height, storage)) return null;
      // Independence, not self-consistency: the installed carrier is built from these very bytes, so
      // comparing the two only proves they agree. Re-deriving the digest from the retained snapshot and
      // requiring the freeze-time value binds this proof to the appearance the freeze actually inspected,
      // and refuses a reference whose bytes were altered after that check. The hash reads the retained
      // array in place — a detached copy here would add a full-resolution carrier to the accounted path.
      const frozenDigest = await sha256Bytes(new Uint8Array(protection.pixels.data.buffer, protection.pixels.data.byteOffset, protection.pixels.data.byteLength));
      if (frozenDigest !== protection.referenceDigest || !input.isCurrent()) return null;
      renderer.invalidate(); const installed = renderer.captureCreativeNativeSnapshot(compiled.document, layer.id);
      if (!maskedFrameValid(installed, width, height, storage) || installed.data.some((value, index) => value !== protection.pixels.data[index])) return null;
      const outside = capture({ ...compiled.document, layers: compiled.document.layers.slice(0, -1) });
      if (!outside || !final || !input.isCurrent() || !creativePartnerProtectedFramesMatchV1(outside, protection.pixels, final, mask.alpha8)) return null;
    }
    if (final) nativeDigest = await sha256Bytes(new Uint8Array(final.data.buffer, final.data.byteOffset, final.data.byteLength).slice());
    if (!nativeDigest || !input.isCurrent()) return null;
    const proofDigest = await sha256Text(JSON.stringify({ domain: 'creative-partner-masked-native-proof-v1', nativeDigest,
      graphDigest: draft.graphDigest, masks: masks.map(mask => mask.region.maskDigest), protection: protection?.binding ?? null, stages: compiled.proofStages, width, height, storage }));
    return input.isCurrent() ? Object.freeze({ nativeDigest, proofDigest,
      kinds: Object.freeze(protection ? ['whole-photo-exact', 'preserve-complement', 'protected-reference'] as const
        : compiled.proofStages.length ? ['whole-photo-exact', 'preserve-complement'] as const : ['whole-photo-exact'] as const) }) : null;
  } catch { return null; }
  finally { renderer.invalidate(); }
}
