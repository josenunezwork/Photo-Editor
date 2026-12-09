import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import type { CreativePartnerAcceptedMaskV1 } from '@/lib/automation/agent/creative/creativePartnerNativePorts';
import type { CreativeAssignmentCompiledV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { createCreativePartnerProofBufferPoolV1 } from '@/lib/automation/agent/creativePartner/resources/proofBufferPool';
import { createCreativePartnerTileCoverageV1, CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, type CreativePartnerTileRectV1 } from '@/lib/automation/agent/creativePartner/resources/tileCoverage';
import { CREATIVE_PARTNER_TILE_BATCH_LIMIT_V1 } from '@/lib/automation/agent/creativePartner/resources/nativeSourceDigest';
import { effectStackIsPointwise } from '@/engine/ops/opSpatialClass';

/** One proof stage's alpha rules, in the order the per-pixel check applies them. */
export interface CreativePartnerKeptPixelRulesV1 {
  /** A transparent fill: alpha may only fall inside the mask. */
  readonly alphaReduction: boolean;
  /** A solid fill on a cutout: alpha may only rise, to at most `maxAlpha`, inside the mask. */
  readonly alphaIncrease: boolean;
  /** A blur or pixelation over a translucent backdrop: alpha may move within [0, maxAlpha] inside the mask. */
  readonly maskedAlphaChange: boolean;
  /** 255 for RGBA8 captures, 1 for float captures. */
  readonly maxAlpha: number;
  /** Coverage is a floating-point selection, so values above 1 are refused. */
  readonly selectionCoverage: boolean;
}

/**
 * The CPU kept proof's rule for one pixel (`a` before, `b` after, both RGBA at `offset`). Outside the mask every
 * channel is exact; inside it colour is free and alpha follows the stage's rule. The GPU complement shader in
 * `creativePartnerGpuProof.ts` applies the same rule; a browser test compares the two texel by texel.
 */
export function creativePartnerKeptPixelAcceptedV1(a: Uint8Array | Float32Array, b: Uint8Array | Float32Array, offset: number,
  selected: number, rules: CreativePartnerKeptPixelRulesV1): boolean {
  if (!Number.isFinite(selected) || selected < 0 || (rules.selectionCoverage && selected > 1)) return false;
  for (let channel = 0; channel < 4; channel += 1) {
    const left = a[offset + channel]!, right = b[offset + channel]!;
    if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
    if (channel === 3 && rules.alphaReduction && selected > 0) {
      if (right < 0 || right > left || left > rules.maxAlpha) return false;
    } else if (channel === 3 && rules.alphaIncrease && selected > 0) {
      if (left < 0 || right < left || right > rules.maxAlpha) return false;
    } else if (channel === 3 && rules.maskedAlphaChange && selected > 0) {
      if (left < 0 || left > rules.maxAlpha || right < 0 || right > rules.maxAlpha) return false;
    } else if ((channel === 3 || selected === 0) && left !== right) {
      return false;
    }
  }
  return true;
}

/**
 * Whether a live selection bounds a whole-photo Keep. Every adjustment layer an Ask compile adds ignores the live
 * selection (`adjustmentSelection: 'ignore'`, see `creativePartnerSelectionContext.ts`). Past the longest unchanged
 * prefix of layers, when every layer the Keep removes and every layer it adds or rewrites (a later Keep updates the
 * first Keep's layer in place) is such a top-level layer, the edit covers the whole photo and there is no complement
 * to prove. Anything else (effects appended to the photo layer, a layer that follows the selection, a nested layer
 * whose group would clip it) is still proved against the selection.
 */
export function selectionClipsKeptWork(document: Document, baseline: Document | undefined): boolean {
  if (!baseline) return true;
  let prefix = 0;
  while (prefix < baseline.layers.length && prefix < document.layers.length
    && JSON.stringify(document.layers[prefix]) === JSON.stringify(baseline.layers[prefix])) prefix += 1;
  const removed = baseline.layers.slice(prefix), added = document.layers.slice(prefix);
  if (removed.length === 0 && added.length === 0) return true;
  const kept = new Set(baseline.layers.slice(0, prefix).map(layer => layer.id));
  return [...removed, ...added].some(layer => layer.type !== 'adjustment' || layer.adjustmentSelection !== 'ignore'
    || (layer.parentId ?? null) !== null || kept.has(layer.id));
}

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
  // The caller's currentness check is complete and costly (model serialisation, resource witnesses, GL error
  // reads). It is evaluated in full after every await (`refresh`); between two awaits no other task can run, so
  // the latch it leaves (`latched`) is the same answer for the captures' and reads' own synchronous checks.
  // Nothing read is used before a full check after the read's await, and once false the latch stays false.
  let live = current();
  const latched = () => live && !signal.aborted;
  const refresh = () => { live = live && current(); return live; };
  if (!pool || !live || !Number.isSafeInteger(width * height) || width < 1 || height < 1
    || compiled.proofStages.length > 3 || compiled.resourcePlan.length !== compiled.proofStages.length) return false;
  const storage = renderer.deepColorReadbackSupported() ? 'rgba16f-float32' : 'rgba8';
  const bytesPerPixel = storage === 'rgba8' ? 4 : 8;
  const maximumRetainedBytes = width * height * bytesPerPixel * 2;
  const maxTilePixels = Math.min(width, CREATIVE_PARTNER_PROOF_TILE_EDGE_V1) * Math.min(height, CREATIVE_PARTNER_PROOF_TILE_EDGE_V1);
  // Tile reads go in batches of consecutive tiles, one GL error scope per batch (see `readCreativePartnerNativeTilesV1`).
  const batchLimit = typeof renderer.readCreativeNativeCaptureTilesInto === 'function' ? CREATIVE_PARTNER_TILE_BATCH_LIMIT_V1 : 1;
  const lease = pool.reserve(maxTilePixels * batchLimit * (storage === 'rgba8' ? 8 : 32));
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
    const first = storage === 'rgba8' ? new Uint8Array(maxTilePixels * 4 * batchLimit) : new Float32Array(maxTilePixels * 4 * batchLimit);
    const second = storage === 'rgba8' ? new Uint8Array(maxTilePixels * 4 * batchLimit) : new Float32Array(maxTilePixels * 4 * batchLimit);
    const selection = compiled.proofStages.length === 0 && selectionClipsKeptWork(document, input.baselineDocument) ? document.selection : null;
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
        if (!refresh() || !mask || mask.region.polarity !== 'edit-inside' || mask.region.width !== width || mask.region.height !== height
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
          { signal: controller.signal, isCurrent: latched, maxRetainedBytes: maximumRetainedBytes, localPreview: true });
        if (!before || !refresh()) return false;
        if (largeSource) {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          if (!refresh() || !renderer.creativeNativeCaptureIsCurrent(before)) return false;
        }
        after = await renderer.openCreativeNativeCapture(afterDocument,
          { signal: controller.signal, isCurrent: latched, maxRetainedBytes: maximumRetainedBytes, localPreview: true });
        if (!after || !refresh() || before.width !== width || before.height !== height || after.width !== width || after.height !== height
          || before.storage !== storage || after.storage !== storage) return false;
        // `valid` re-runs the caller's check in full; `validLatched` is for synchronous checks between two awaits.
        const valid = () => refresh() && renderer.creativeNativeCaptureIsCurrent(before!) && renderer.creativeNativeCaptureIsCurrent(after!);
        const validLatched = () => latched() && renderer.creativeNativeCaptureIsCurrent(before!) && renderer.creativeNativeCaptureIsCurrent(after!);
        // Above 3 MP the GPU applies the same per-texel rules (alpha reduction, increase or in-range change inside
        // the mask; every channel exact outside it) to every texel, so no full-size frame comes back to the CPU.
        if (largeSource && typeof renderer.verifyCreativeNativeComplementGpu === 'function') {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          if (!valid()) return false;
          const verified = await renderer.verifyCreativeNativeComplementGpu(before, after, coverageValues, {
            signal: controller.signal,
            isCurrent: valid,
            allowMaskedAlphaReduction: stageAllowsAlphaReduction,
            allowMaskedAlphaIncrease: stageAllowsAlphaIncrease,
            allowMaskedAlphaRange: stageAllowsMaskedAlphaChange,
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
        const pixelRules: CreativePartnerKeptPixelRulesV1 = { alphaReduction: stageAllowsAlphaReduction, alphaIncrease: stageAllowsAlphaIncrease,
          maskedAlphaChange: stageAllowsMaskedAlphaChange, maxAlpha, selectionCoverage: selection !== null };
        const edge = CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, columns = Math.ceil(width / edge);
        const tileAt = (index: number): CreativePartnerTileRectV1 => {
          const x = index % columns * edge, y = Math.floor(index / columns) * edge;
          const tileWidth = Math.min(edge, width - x), tileHeight = Math.min(edge, height - y);
          return Object.freeze({ index, x, y, width: tileWidth, height: tileHeight, glY: height - y - tileHeight });
        };
        const readInto = async (ticket: NonNullable<typeof before>, reads: readonly Readonly<{ tile: CreativePartnerTileRectV1; target: Uint8Array | Float32Array }>[]) => {
          if (batchLimit > 1) return renderer.readCreativeNativeCaptureTilesInto(ticket, { reads, pool, lease, signal: controller.signal, isCurrent: validLatched, localPreview: true });
          const count = await renderer.readCreativeNativeCaptureTileInto(ticket, { tile: reads[0]!.tile, target: reads[0]!.target, pool, lease, signal: controller.signal, isCurrent: validLatched, localPreview: true });
          return count === false ? false : [count];
        };
        let deadline = performance.now() + 8;
        for (let head = coverage.next(); head; head = coverage.next()) {
          if (!validLatched()) return false;
          const tiles: CreativePartnerTileRectV1[] = [];
          for (let index = head.index; index < Math.min(coverage.tileCount, head.index + batchLimit); index += 1) tiles.push(index === head.index ? head : tileAt(index));
          const baseReads: Readonly<{ tile: CreativePartnerTileRectV1; target: Uint8Array | Float32Array }>[] = [];
          const resultReads: typeof baseReads = [];
          let scratch = 0;
          for (const tile of tiles) {
            const elements = tile.width * tile.height * 4;
            baseReads.push(Object.freeze({ tile, target: first.subarray(scratch, scratch + elements) }));
            resultReads.push(Object.freeze({ tile, target: second.subarray(scratch, scratch + elements) }));
            scratch += elements;
          }
          const baseCounts = await readInto(before, baseReads);
          if (!baseCounts || !valid()) return false;
          const resultCounts = await readInto(after, resultReads);
          if (!resultCounts || !valid() || baseCounts.length !== tiles.length || resultCounts.length !== tiles.length) return false;
          for (let at = 0; at < tiles.length; at += 1) {
            const tile = tiles[at]!, pixels = tile.width * tile.height;
            const a = baseReads[at]!.target, b = resultReads[at]!.target;
            if (baseCounts[at] !== pixels || resultCounts[at] !== pixels) return false;
            for (let y = 0; y < tile.height; y += 1) for (let x = 0; x < tile.width; x += 1) {
              const maskOffset = (height - 1 - (tile.glY + y)) * width + tile.x + x;
              if (!creativePartnerKeptPixelAcceptedV1(a, b, (y * tile.width + x) * 4, coverageValues[maskOffset]!, pixelRules)) return false;
            }
            if (!coverage.accept(tile)) return false;
          }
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
    const ok = refresh();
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
