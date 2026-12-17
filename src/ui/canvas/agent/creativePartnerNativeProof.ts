import type { Compositor } from '@/engine/Compositor';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { Document } from '@/model/Document';
import type { CreativeAssignmentCompiledV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentDraftV1, CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativePartnerAcceptedMaskV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import { creativePreservationAllocationBudgetV1, CREATIVE_MAX_PROOF_BYTES_V1, CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { createCreativePartnerProofBufferPoolV1 } from '@/lib/automation/agent/creativePartner/resources/proofBufferPool';
import { digestCreativePartnerNativeSourceV1 } from '@/lib/automation/agent/creativePartner/resources/nativeSourceDigest';
import { sha256Bytes, sha256Text } from '@/lib/automation/core';

export interface CreativePartnerStreamedNativeFrameV1 {
  readonly nativeDigest: string;
  readonly examinedBytes: number;
  readonly examinedChannels: number;
  readonly tileCount: number;
  /** Bounded pool reservation for this stream. Accounting, never a process RSS measurement. */
  readonly reservedWorkingBytes: number;
  readonly seeThrough: boolean;
}

/**
 * Streams one complete native frame through the Compositor capture lease: bounded tile reads into a
 * pool reservation and an incremental raw SHA, with no full-resolution CPU carrier and no extra full
 * texture copy. The digest is the same value as hashing the whole frame, so every stored source and
 * proof digest stays comparable across the streamed and full-frame paths. MAGIC1 S2: at or below
 * `CREATIVE_PARTNER_NATIVE_HASH_MAX_PIXELS_V1` — where every other path already holds a carrier — the
 * examined strips are assembled into the frame and hashed once by WebCrypto; the value is identical.
 *
 * The stream examines every channel for finiteness and every alpha sample for opacity. It does not
 * repeat `creativeNativeColorPixelsAreValidV1`'s magnitude bound: the storage the lease reports is
 * the renderer's own RGBA8/RGBA16F destination, whose readback cannot exceed that range finitely.
 */
export async function digestCreativePartnerNativeFrameV1(input: Readonly<{
  renderer: Compositor; document: Document; width: number; height: number; localPreview?: boolean;
  allowTranslucent?: boolean;
  requireVisibleAlpha?: boolean;
  storage: 'rgba16f-float32' | 'rgba8'; isCurrent: () => boolean;
  /** Called when the read ended only because a redraw took back the copy it was reading; null then says nothing of the pixels. */
  onCaptureLost?: () => void;
}>): Promise<CreativePartnerStreamedNativeFrameV1 | null> {
  const { renderer, document, width, height, storage } = input;
  const pool = createCreativePartnerProofBufferPoolV1();
  // MAGIC1 S2. The caller's currentness check is complete and costly (model serialisation, resource
  // witnesses, GL error reads). It is evaluated in full once here, after every await of the stream
  // (`revalidate`) and before the result is returned; between those points no other task can run,
  // so the latch it leaves behind is the same answer at a fraction of the cost per tile. Once false
  // it never becomes true again.
  let live = false;
  const isCurrent = () => live;
  const revalidate = () => { try { live = live && input.isCurrent(); } catch { live = false; } return live; };
  try { live = input.isCurrent(); } catch { live = false; }
  if (!pool || !live) return null;
  const controller = new AbortController();
  let completed = false;
  let capture: Awaited<ReturnType<Compositor['openCreativeNativeCapture']>> = null;
  try {
    renderer.invalidate();
    capture = await renderer.openCreativeNativeCapture(document, { signal: controller.signal, isCurrent, maxRetainedBytes: input.localPreview ? width * height * (storage === 'rgba8' ? 4 : 8) : CREATIVE_MAX_PROOF_BYTES_V1, localPreview: input.localPreview });
    if (!capture || capture.width !== width || capture.height !== height || capture.storage !== storage || !revalidate()) return null;
    const ticket = capture;
    let large: CreativePartnerStreamedNativeFrameV1 | null = null;
    const current = () => isCurrent() && renderer.creativeNativeCaptureIsCurrent(ticket);
    if (
      input.localPreview === true
      && width * height > CREATIVE_MAX_SOURCE_PIXELS_V1
      && typeof renderer.reduceCreativeNativeCapture === 'function'
    ) {
      const reduce = (allowTranslucent: boolean | undefined) => renderer.reduceCreativeNativeCapture(ticket, {
        signal: controller.signal,
        isCurrent: current,
        allowTranslucent,
      });
      const reduced = await reduce(input.allowTranslucent);
      if (!reduced || !revalidate() || !current()) return null;
      // Averages can hide a pinhole, so an opaque photo is one the strict pass accepts.
      const seeThrough = input.requireVisibleAlpha === true && await reduce(false) === null;
      if (!revalidate() || !current()) return null;
      large = { nativeDigest: reduced.nativeDigest, examinedBytes: reduced.examinedBytes, examinedChannels: reduced.examinedChannels,
        tileCount: reduced.tileCount, reservedWorkingBytes: reduced.reservedWorkingBytes, seeThrough };
      // Averages can also miss a few visible pixels: only then is every pixel read below.
      if (!seeThrough || reduced.mostAlpha >= 16 / 255) {
        completed = true;
        return Object.freeze(large);
      }
    }
    const result = await digestCreativePartnerNativeSourceV1({ capture: ticket, pool, signal: controller.signal, isCurrent: current, revalidate, localPreview: input.localPreview, allowTranslucent: input.allowTranslucent, requireVisibleAlpha: input.requireVisibleAlpha,
      // R88/R106. The digest tallies the pixels each read reports, and the report is the Compositor's
      // own: its readback validates the tile it is handed against the capture texture's own grid,
      // refuses one that does not belong to it, and returns the extent of the rectangle it issued.
      // This wiring adds no arithmetic of its own, so a read that covers fewer pixels than the tile it
      // accepted arrives short here and the digest's completeness tally refuses the frame.
      readTileInto: (tile, target, lease) =>
        renderer.readCreativeNativeCaptureTileInto(ticket, { tile, target, lease, pool, signal: controller.signal, isCurrent: current, localPreview: input.localPreview }),
      // MAGIC1 S2. The same reads, a tile row at a time, in one GL error scope per batch.
      readTilesInto: (reads, lease) =>
        renderer.readCreativeNativeCaptureTilesInto(ticket, { reads, lease, pool, signal: controller.signal, isCurrent: current, localPreview: input.localPreview }) });
    if (!result || !revalidate() || !current()) return null;
    completed = true;
    if (large) return Object.freeze(large);
    return Object.freeze({ nativeDigest: result.sourceDigest, examinedBytes: result.examinedBytes,
      examinedChannels: result.examinedChannels, tileCount: result.tileCount, reservedWorkingBytes: result.reservedWorkingBytes, seeThrough: result.seeThrough });
  } catch { return null; }
  finally {
    if (!completed && capture && live && !renderer.creativeNativeCaptureIsCurrent(capture)) input.onCaptureLost?.();
    controller.abort();
    if (capture) renderer.releaseCreativeNativeCapture(capture);
    pool.dispose();
    renderer.invalidate();
  }
}

export interface CreativePartnerNativeProofV1 {
  readonly nativeDigest: string;
  readonly proofDigest: string;
  readonly kinds: readonly ('native-operations' | 'whole-photo-exact' | 'preserve-complement' | 'protected-reference')[];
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

function isTransparentFillStageLayer(layer: Document['layers'][number] | undefined): boolean {
  return Boolean(
    layer && layer.type === 'adjustment' && layer.effects.length === 1
    && layer.effects[0]!.type === 'color-fill' && layer.effects[0]!.params.subjectSafeMask === true
    && layer.effects[0]!.params.transparent === true,
  );
}

function maskedFrameValid(frame: RawTextureSnapshot | null, width: number, height: number, storage: 'rgba16f-float32' | 'rgba8', allowTranslucent = false): frame is RawTextureSnapshot {
  if (![width, height].every(value => Number.isSafeInteger(value) && value > 0) || !frame || frame.version !== 1 || frame.role !== 'resource-color' || frame.origin !== 'webgl-lower-left' || frame.storage !== storage || frame.width !== width || frame.height !== height
    || frame.data.length !== width * height * 4 || (storage === 'rgba8' ? !(frame.data instanceof Uint8Array) : !(frame.data instanceof Float32Array))) return false;
  const maximum = storage === 'rgba8' ? 255 : 65504;
  const maxAlpha = storage === 'rgba8' ? 255 : 1;
  for (let i = 0; i < frame.data.length; i++) {
    const value = frame.data[i]!;
    if (!Number.isFinite(value) || Math.abs(value) > maximum) return false;
    if (i % 4 === 3 && (allowTranslucent ? value < 0 || value > maxAlpha : value !== maxAlpha)) return false;
  }
  return true;
}

function transparentStageFramesMatch(outside: RawTextureSnapshot, inside: RawTextureSnapshot, candidate: RawTextureSnapshot, alpha8: Uint8Array): boolean {
  const { width, height, storage } = candidate;
  if (storage !== 'rgba8' && storage !== 'rgba16f-float32' || alpha8.length !== width * height
    || !maskedFrameValid(outside, width, height, storage, true) || !maskedFrameValid(inside, width, height, storage, true)
    || !maskedFrameValid(candidate, width, height, storage, true)) return false;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const mask = alpha8[(height - 1 - y) * width + x]!;
    const offset = (y * width + x) * 4;
    if (mask === 0) {
      for (let channel = 0; channel < 4; channel++) {
        if (candidate.data[offset + channel] !== outside.data[offset + channel]) return false;
      }
    } else {
      if (candidate.data[offset + 3]! < 0 || candidate.data[offset + 3]! > outside.data[offset + 3]!) return false;
      for (let channel = 0; channel < 4; channel++) {
        if (candidate.data[offset + channel] !== inside.data[offset + channel]) return false;
      }
    }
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
    const finalAllowsTranslucent = compiled.document.layers.some(layer => layer.visible && isTransparentFillStageLayer(layer));
    let final: RawTextureSnapshot | null = null;
    let nativeDigest: string | null = null;
    if (compiled.proofStages.length === 0 && !protection) {
      const streamed = await digestCreativePartnerNativeFrameV1({ renderer, document: compiled.document, width, height, storage, allowTranslucent: finalAllowsTranslucent, isCurrent: input.isCurrent });
      if (!streamed || !input.isCurrent()) return null;
      nativeDigest = streamed.nativeDigest;
    } else {
      final = capture(compiled.document);
      if (!maskedFrameValid(final, width, height, storage, finalAllowsTranslucent) || !input.isCurrent()) return null;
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
      const insideDocument = { ...compiled.document, layers: [...outsideDocument.layers, layer] };
      const stageDocument = { ...compiled.document, layers: compiled.document.layers.slice(0, index + 1) };
      const outside = capture(outsideDocument);
      renderer.invalidate(); const inside = renderer.captureCreativeNativeSnapshot(insideDocument, undefined, layer.id);
      const candidate = index === compiled.document.layers.length - 1 ? final : capture(stageDocument);
      const stageMatches = isTransparentFillStageLayer(layer)
        ? Boolean(outside && inside && candidate && transparentStageFramesMatch(outside, inside, candidate, mask.alpha8))
        : Boolean(outside && inside && candidate && creativePartnerMaskedFramesMatchV1(outside, inside, candidate, mask.alpha8));
      if (!input.isCurrent() || !stageMatches) return null;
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
