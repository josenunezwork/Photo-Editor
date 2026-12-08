import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import type { CreativePartnerAcceptedMaskV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import type { CreativeAssignmentCompiledV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { createCreativePartnerProofBufferPoolV1 } from '@/lib/automation/agent/creativePartner/resources/proofBufferPool';
import { createCreativePartnerTileCoverageV1, CREATIVE_PARTNER_PROOF_TILE_EDGE_V1 } from '@/lib/automation/agent/creativePartner/resources/tileCoverage';
import { effectStackIsPointwise } from '@/engine/ops/opSpatialClass';

/** Proves alpha and the unedited complement on the actual installed regional graph. */
export async function proveCreativePartnerKeptComplementV1(input: Readonly<{
  renderer: Compositor; compiled: CreativeAssignmentCompiledV1; masks: readonly CreativePartnerAcceptedMaskV1[];
  baselineDocument?: Document; isCurrent: () => boolean; signal: AbortSignal;
  sourceAllowsTranslucent?: boolean;
  onFinalNativeDigest?: (digest: string) => void;
}>): Promise<boolean> {
  const { renderer, compiled, masks, signal } = input;
  const { document } = compiled;
  const { width, height } = document;
  const pool = createCreativePartnerProofBufferPoolV1();
  const current = () => { try { return !signal.aborted && input.isCurrent() && !signal.aborted; } catch { return false; } };
  if (!pool || !current() || !Number.isSafeInteger(width * height) || width < 1 || height < 1
    || compiled.proofStages.length > 3 || compiled.resourcePlan.length !== compiled.proofStages.length) return false;
  const storage = renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';
  const bytesPerPixel = storage === 'rgba8' ? 4 : 8;
  const maximumRetainedBytes = width * height * bytesPerPixel * 2;
  const maxTilePixels = Math.min(width, CREATIVE_PARTNER_PROOF_TILE_EDGE_V1) * Math.min(height, CREATIVE_PARTNER_PROOF_TILE_EDGE_V1);
  const lease = pool.reserve(maxTilePixels * (storage === 'rgba8' ? 8 : 32));
  if (!lease) { pool.dispose(); return false; }
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  let previousIndex = -1;
  let promotedFinalComposite = false;
  try {
    const isTransparentFillLayer = (candidate: Document['layers'][number] | undefined): boolean => Boolean(
      candidate && candidate.type === 'adjustment' && candidate.effects.length === 1
      && candidate.effects[0]!.type === 'color-fill' && candidate.effects[0]!.params.subjectSafeMask === true
      && candidate.effects[0]!.params.transparent === true,
    );
    const isSolidSubjectFillLayer = (candidate: Document['layers'][number] | undefined): boolean => Boolean(
      candidate && candidate.type === 'adjustment' && candidate.effects.length === 1
      && candidate.effects[0]!.type === 'color-fill' && candidate.effects[0]!.params.subjectSafeMask === true
      && candidate.effects[0]!.params.transparent !== true,
    );
    const finalAllowsTranslucent = input.sourceAllowsTranslucent === true
      || document.layers.some(candidate => candidate.visible && isTransparentFillLayer(candidate));
    // A neighbourhood op (blur, pixelize, sharpen) averages alpha with its neighbours, so over a
    // translucent backdrop it moves alpha inside its mask; a pointwise op never does. Only that
    // pairing may change alpha, only where the mask covers, and only within [0, max]: an opaque
    // backdrop stays opaque, and outside the mask every channel must still be identical.
    const isSpatialLayer = (candidate: Document['layers'][number] | undefined): boolean => Boolean(
      candidate && candidate.visible && candidate.type === 'adjustment' && !effectStackIsPointwise(candidate.effects.filter(effect => effect.enabled)),
    );
    const translucentBelow = (layers: Document['layers']): boolean => input.sourceAllowsTranslucent === true
      || layers.some(candidate => candidate.visible && isTransparentFillLayer(candidate));
    const maxAlpha = storage === 'rgba8' ? 255 : 1;
    const first = storage === 'rgba8' ? new Uint8Array(maxTilePixels * 4) : new Float32Array(maxTilePixels * 4);
    const second = storage === 'rgba8' ? new Uint8Array(maxTilePixels * 4) : new Float32Array(maxTilePixels * 4);
    const selection = compiled.proofStages.length === 0 ? document.selection : null;
    const stageCount = selection ? 1 : compiled.proofStages.length;
    for (let stageIndex = 0; stageIndex < stageCount; stageIndex += 1) {
      let beforeDocument: Document;
      let afterDocument: Document;
      let coverageValues: Uint8Array | Float32Array;
      let stageAllowsAlphaReduction = false;
      let stageAllowsAlphaIncrease = false;
      let stageAllowsMaskedAlphaChange = false;
      if (selection) {
        if (!input.baselineDocument || input.baselineDocument.width !== width || input.baselineDocument.height !== height
          || selection.width !== width || selection.height !== height || !(selection.data instanceof Float32Array)
          || selection.data.length !== width * height) return false;
        beforeDocument = input.baselineDocument;
        afterDocument = document;
        coverageValues = selection.data;
        const added = document.layers.filter(candidate => !input.baselineDocument!.layers.some(prior => prior.id === candidate.id));
        stageAllowsMaskedAlphaChange = added.some(isSpatialLayer) && translucentBelow(input.baselineDocument.layers);
      } else {
        const stage = compiled.proofStages[stageIndex]!;
        const resource = compiled.resourcePlan[stageIndex];
        const mask = masks.find(value => value.region.regionId === stage.regionId);
        const index = document.layers.findIndex(layer => layer.id === stage.adjustmentLayerId);
        const layer = document.layers[index];
        const nativeMask = renderer.resources.getMask(stage.adjustmentLayerId);
        if (!current() || !mask || mask.region.polarity !== 'edit-inside' || mask.region.width !== width || mask.region.height !== height
          || !(mask.alpha8 instanceof Uint8Array) || mask.alpha8.length !== width * height
          || resource?.kind !== 'mask-only' || resource.targetLayerId !== stage.adjustmentLayerId || resource.regionId !== stage.regionId
          || index <= previousIndex || index < 1 || !layer || layer.type !== 'adjustment' || !layer.hasMask || !layer.maskEnabled
          || layer.opacity !== 1 || layer.adjustmentScope !== 'backdrop' || !nativeMask || nativeMask.width !== width || nativeMask.height !== height) return false;
        previousIndex = index;
        stageAllowsAlphaReduction = isTransparentFillLayer(layer);
        stageAllowsAlphaIncrease = input.sourceAllowsTranslucent === true && isSolidSubjectFillLayer(layer);
        stageAllowsMaskedAlphaChange = isSpatialLayer(layer) && translucentBelow(document.layers.slice(0, index));
        beforeDocument = { ...document, layers: document.layers.slice(0, index) };
        afterDocument = { ...document, layers: document.layers.slice(0, index + 1) };
        coverageValues = mask.alpha8;
      }
      const coverage = createCreativePartnerTileCoverageV1(width, height, width * height);
      if (!coverage) return false;
      let before: Awaited<ReturnType<Compositor['openCreativeNativeCapture']>> = null;
      let after: Awaited<ReturnType<Compositor['openCreativeNativeCapture']>> = null;
      try {
        renderer.invalidate();
        const largeSource = width * height > CREATIVE_MAX_SOURCE_PIXELS_V1;
        before = await renderer.openCreativeNativeCapture(beforeDocument,
          { signal: controller.signal, isCurrent: current, maxRetainedBytes: maximumRetainedBytes, localPreview: true });
        if (!before || !current()) return false;
        if (largeSource) {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          if (!current() || !renderer.creativeNativeCaptureIsCurrent(before)) return false;
        }
        after = await renderer.openCreativeNativeCapture(afterDocument,
          { signal: controller.signal, isCurrent: current, maxRetainedBytes: maximumRetainedBytes, localPreview: true });
        if (!after || !current() || before.width !== width || before.height !== height || after.width !== width || after.height !== height
          || before.storage !== storage || after.storage !== storage) return false;
        const valid = () => current() && renderer.creativeNativeCaptureIsCurrent(before!) && renderer.creativeNativeCaptureIsCurrent(after!);
        if (largeSource && !stageAllowsAlphaIncrease && !stageAllowsMaskedAlphaChange && typeof renderer.verifyCreativeNativeComplementGpu === 'function') {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          if (!valid()) return false;
          const verified = await renderer.verifyCreativeNativeComplementGpu(before, after, coverageValues, {
            signal: controller.signal,
            isCurrent: valid,
            allowMaskedAlphaReduction: stageAllowsAlphaReduction,
          });
          if (!verified || !valid()) return false;
          if (
            input.onFinalNativeDigest
            && stageIndex === stageCount - 1
            && afterDocument.layers.length === document.layers.length
            && afterDocument.selection === document.selection
            && typeof renderer.reduceCreativeNativeCapture === 'function'
          ) {
            const reduced = await renderer.reduceCreativeNativeCapture(after, {
              signal: controller.signal,
              isCurrent: valid,
              allowTranslucent: finalAllowsTranslucent,
            });
            if (!reduced || !valid()) return false;
            input.onFinalNativeDigest(reduced.nativeDigest);
            if (typeof renderer.promoteCreativeNativeCaptureToComposite === 'function') {
              if (before) {
                renderer.releaseCreativeNativeCapture(before);
                before = null;
              }
              renderer.promoteCreativeNativeCaptureToComposite(after, document, document.revision + 1);
              promotedFinalComposite = true;
              after = null;
            }
          }
          continue;
        }
        let deadline = performance.now() + 8;
        for (let tile = coverage.next(); tile; tile = coverage.next()) {
          if (!valid()) return false;
          const pixels = tile.width * tile.height;
          const a = first.subarray(0, pixels * 4);
          const b = second.subarray(0, pixels * 4);
          const baseCount = await renderer.readCreativeNativeCaptureTileInto(before, { tile, target: a, pool, lease, signal: controller.signal, isCurrent: valid, localPreview: true });
          const resultCount = await renderer.readCreativeNativeCaptureTileInto(after, { tile, target: b, pool, lease, signal: controller.signal, isCurrent: valid, localPreview: true });
          if (baseCount !== pixels || resultCount !== pixels || !valid()) return false;
          for (let y = 0; y < tile.height; y += 1) for (let x = 0; x < tile.width; x += 1) {
            const maskOffset = (height - 1 - (tile.glY + y)) * width + tile.x + x;
            const offset = (y * tile.width + x) * 4;
            const selected = coverageValues[maskOffset]!;
            if (!Number.isFinite(selected) || selected < 0 || (selection && selected > 1)) return false;
            for (let channel = 0; channel < 4; channel += 1) {
              const left = a[offset + channel]!, right = b[offset + channel]!;
              if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
              if (channel === 3 && stageAllowsAlphaReduction && selected > 0) {
                if (right < 0 || right > left || left > maxAlpha) return false;
              } else if (channel === 3 && stageAllowsAlphaIncrease && selected > 0) {
                if (left < 0 || right < left || right > maxAlpha) return false;
              } else if (channel === 3 && stageAllowsMaskedAlphaChange && selected > 0) {
                if (left < 0 || left > maxAlpha || right < 0 || right > maxAlpha) return false;
              } else if ((channel === 3 || selected === 0) && left !== right) {
                return false;
              }
            }
          }
          if (!coverage.accept(tile)) return false;
          if (performance.now() >= deadline) {
            await new Promise<void>(resolve => setTimeout(resolve, 0));
            if (!valid()) return false;
            deadline = performance.now() + 8;
          }
        }
        if (!coverage.complete() || !valid()) return false;
      } finally {
        if (after) renderer.releaseCreativeNativeCapture(after);
        if (before) renderer.releaseCreativeNativeCapture(before);
      }
    }
    const ok = current();
    if (!ok) promotedFinalComposite = false;
    return ok;
  } catch { promotedFinalComposite = false; return false; }
  finally { signal.removeEventListener('abort', abort); controller.abort(); pool.release(lease); pool.dispose(); if (!promotedFinalComposite) renderer.invalidate(); }
}

/**
 * Proves a kept “lift this” / “duplicate this” on the GPU readbacks of the installed layers, against the photo layer
 * read before the Keep and the accepted mark (straight sRGB RGBA, top-left rows). Where the mark covers at least half
 * a pixel the new layer holds exactly the photo layer's pixel; everywhere else it is fully transparent. A copy leaves
 * the photo layer exactly as it was; a lift clears it to alpha 0 where the new layer holds the pixel, so on every
 * pixel the two alphas add back to the original and the composite is unchanged.
 */
export function proveCreativePartnerKeptLayerFromAreaV1(input: Readonly<{
  before: Uint8Array; layer: Uint8Array; remaining: Uint8Array; mask: Uint8Array; cut: boolean;
}>): boolean {
  const { before, layer, remaining, mask, cut } = input;
  if (before.length !== mask.length * 4 || layer.length !== before.length || remaining.length !== before.length) return false;
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const offset = pixel * 4;
    const inside = mask[pixel]! >= 128;
    const alpha = before[offset + 3]!, layerAlpha = layer[offset + 3]!, remainingAlpha = remaining[offset + 3]!;
    if (layerAlpha !== (inside ? alpha : 0)) return false;
    if (cut ? layerAlpha + remainingAlpha !== alpha || remainingAlpha !== (inside ? 0 : alpha) : remainingAlpha !== alpha) return false;
    for (let channel = 0; channel < 3; channel += 1) {
      if (layerAlpha > 0 && layer[offset + channel] !== before[offset + channel]) return false;
      if (remainingAlpha > 0 && remaining[offset + channel] !== before[offset + channel]) return false;
    }
  }
  return true;
}
