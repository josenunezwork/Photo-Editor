import type { Compositor } from '@/engine/Compositor';
import { effectStackIsPointwise } from '@/engine/ops/opSpatialClass';
import type { ReadbackPixels } from '@/engine/CompositorReadback';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { CREATIVE_ASSIGNMENT_NEW_LAYER_NAMES_V1, creativeAssignmentHistoryLabelV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';
import { createId, createRasterLayer, type Layer } from '@/model/Layer';
import { commandPublishedForWitness, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { Command, HistoryState } from '@/state/history';
import { fullLayerHistoryBytes } from '@/ui/canvas/pixelOps/regionTileHistory';
import { commitWholeLayerPixelOpTransaction, WholeLayerPixelOpIntegrityError } from '@/ui/canvas/pixelOps/wholeLayerPixelOpTransaction';
import { proveCreativePartnerKeptLayerFromAreaV1 } from './creativePartnerKeptProof';


/**
 * A pixel belongs to the new layer when the mark covers at least half of it. The edge is hard on purpose: a soft
 * edge split between two layers composites to less than the original alpha, so a lift would leave a faint seam.
 */
export const LAYER_FROM_AREA_COVERAGE_THRESHOLD_V1 = 128;

/**
 * The new layer's pixels (the source under the mark, transparent elsewhere) and, for a lift, the source with the
 * marked pixels cleared to transparent black. Straight sRGB RGBA, top-left rows, as `readLayerPixelsSrgb` returns.
 * Null when the mark holds no visible source pixel: a layer of nothing is not worth a History step.
 */
export function splitLayerFromAreaPixelsV1(source: Uint8Array, mask: Uint8Array, cut: boolean): Readonly<{ layer: Uint8Array; remaining: Uint8Array | null }> | null {
  if (source.length !== mask.length * 4) return null;
  const layer = new Uint8Array(source.length);
  const remaining = cut ? source.slice() : null;
  let visible = false;
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    if (mask[pixel]! < LAYER_FROM_AREA_COVERAGE_THRESHOLD_V1) continue;
    const offset = pixel * 4;
    layer.set(source.subarray(offset, offset + 4), offset);
    if (source[offset + 3]! > 0) visible = true;
    if (remaining) remaining.fill(0, offset, offset + 4);
  }
  return visible ? { layer, remaining } : null;
}

/**
 * The photo layer an area may be lifted from: the bottom layer, a visible unlocked raster covering the document with
 * no mask, transform, style or non-pointwise effects. Its own effects are copied onto the new layer by the caller so
 * the copy renders as the pixels it covers did.
 */
function sourceLayer(document: Document): Layer | null {
  const base = document.layers[0];
  if (!base || base.type !== 'raster' || !base.visible || base.locked || base.hasMask || base.clipToBelow || base.parentId !== null
    || base.offset.x !== 0 || base.offset.y !== 0 || base.rotation !== 0 || base.quad || base.size.w !== document.width || base.size.h !== document.height
    || base.sourceSize.w !== document.width || base.sourceSize.h !== document.height || base.opacity !== 1 || base.blendMode !== 'normal'
    || base.styles.length > 0 || base.blendIf || base.smartObject || base.text || base.vector) return null;
  return base;
}

/**
 * Keep for “lift this” / “duplicate this”: ONE History command that installs a full-size raster layer directly above
 * the photo layer holding the photo layer's pixels under the accepted mark, selects it, and — for a lift — clears
 * those pixels from the photo layer through the same whole-layer transaction denoise uses. Before publishing, the
 * installed pixels are read back from the GPU and proved against the mark (`proveCreativePartnerKeptLayerFromAreaV1`).
 * Undo restores the photo layer and disposes the new one.
 */
export function commitLayerFromAreaKeepV1(input: Readonly<{
  document: Document;
  history: HistoryState;
  renderer: Compositor;
  bridge: LayerResourceBridge;
  graph: CreativeAssignmentGraphV1;
  mask: Uint8Array;
  cut: boolean;
  isCurrent: () => boolean;
}>): { code: 'committed'; historyCommand: Command; layerId: string; compositeMustMatch: boolean } | { code: 'refused' } | { code: 'uncertain' } {
  const { document, history, renderer, bridge, graph, mask, cut, isCurrent } = input;
  const base = sourceLayer(document);
  const copyLayerChecked = bridge.copyLayerChecked, restoreLayerChecked = bridge.restoreLayerChecked;
  const storeCurrent = () => {
    const live = useEditorStore.getState();
    return live.document === document && live.history === history && live.resourceBridge === bridge;
  };
  const current = () => storeCurrent() && isCurrent();
  if (!base || mask.length !== document.width * document.height || !bridge.installLayerPixelsChecked
    || (cut && (!copyLayerChecked || !restoreLayerChecked)) || !current() || renderer.isContextLost()) return { code: 'refused' };
  const before = renderer.readLayerPixelsSrgb(base);
  if (!before || before.width !== document.width || before.height !== document.height) return { code: 'refused' };
  const split = splitLayerFromAreaPixelsV1(before.data, mask, cut);
  if (!split) return { code: 'refused' };
  const { width, height } = document;
  // A copy of a partly transparent pixel over itself composites more opaque (as Duplicate Layer does); a lift never
  // changes the composite, and neither does a copy of only fully opaque or fully clear pixels.
  let compositeMustMatch = true;
  if (!cut) for (let index = 3; index < split.layer.length; index += 4) if (split.layer[index]! > 0 && split.layer[index]! < 255) { compositeMustMatch = false; break; }
  // Pointwise effects (Ask's kept whole-photo look lives on the photo layer) are copied so the new layer renders as
  // the pixels under it did; a spatial effect would read the new layer's transparent surround and is refused.
  const effects = base.effects.filter(effect => effect.enabled);
  const layer: Layer = { ...createRasterLayer({ name: CREATIVE_ASSIGNMENT_NEW_LAYER_NAMES_V1[cut ? 'lift' : 'copy'], width, height }),
    effects: structuredClone(base.effects).map(effect => ({ ...effect, id: createId('effect') })) };
  if (effects.length > 0 && !effectStackIsPointwise(effects)) return { code: 'refused' };
  const layers = [document.layers[0]!, layer, ...document.layers.slice(1)];
  const after: Document = { ...document, layers, activeLayerId: layer.id };
  const pixelBytes = width * height * 4;
  const admission = admitPredictedDocumentByteGrowth({
    beforeDocument: document,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(after),
    historyBytes: history.estimatedMemoryBytes,
    additionalCommandHistoryBytes: pixelBytes + (cut ? fullLayerHistoryBytes(width, height) : 0),
  });
  if (!admission.admitted || !renderer.layerResourceAbsent(layer.id)) return { code: 'refused' };
  const install = (target: LayerResourceBridge | null | undefined) => {
    if (!target?.installLayerPixelsChecked?.(layer, width, height, split.layer)) throw new Error('The new layer could not be installed.');
  };
  const proved = () => {
    const installed = renderer.readLayerPixelsSrgb(layer);
    const remaining = renderer.readLayerPixelsSrgb(base);
    return !!installed && !!remaining && proveCreativePartnerKeptLayerFromAreaV1({ before: before.data, layer: installed.data, remaining: remaining.data, mask, cut });
  };
  const label = creativeAssignmentHistoryLabelV1(graph);
  const options = { selectedLayerIdsAfter: [layer.id] };
  let installed = false;
  try {
    if (!cut) {
      install(bridge); installed = true;
      if (!current() || !proved()) throw new Error('The new layer did not match the marked area.');
      const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(label, document, after,
        () => install(useEditorStore.getState().resourceBridge),
        () => useEditorStore.getState().resourceBridge?.disposeLayer(layer.id),
        undefined, pixelBytes, options);
      const command = commandPublishedForWitness(witness);
      if (command) return { code: 'committed', historyCommand: command, layerId: layer.id, compositeMustMatch };
    } else {
      const backupId = createId('op-backup'), finalId = createId('op-final');
      const remaining: ReadbackPixels = { width, height, data: split.remaining! };
      if (!current()) return { code: 'refused' };
      const witness = commitWholeLayerPixelOpTransaction({
        backupId, finalId, layerId: base.id, expectedDocumentId: document.id, expectedRevision: document.revision + 1,
        original: before, expected: remaining,
        copyLayer: copyLayerChecked!,
        upload: () => renderer.uploadPixelsToLayer(base.id, width, height, remaining.data),
        readback: () => renderer.readLayerPixelsSrgb(base),
        restoreLayer: restoreLayerChecked!,
        disposeBackup: bridge.disposeBackup,
        commit: () => {
          install(bridge); installed = true;
          // The upload above already changed the photo layer's resource, which the caller's currentness witnesses; it
          // was checked before the transaction began, and nothing yields in between, so only the store is checked here.
          if (!storeCurrent() || !proved()) throw new Error('The lifted layer did not match the marked area.');
          return useEditorStore.getState().commitCompletedDocumentResourceCommand(label, document, after,
            () => { const live = useEditorStore.getState().resourceBridge; live?.restoreLayer(finalId, base.id); install(live); },
            () => { const live = useEditorStore.getState().resourceBridge; live?.restoreLayer(backupId, base.id); live?.disposeLayer(layer.id); },
            [finalId, backupId], pixelBytes + fullLayerHistoryBytes(width, height), options);
        },
      });
      const command = commandPublishedForWitness(witness);
      if (command) return { code: 'committed', historyCommand: command, layerId: layer.id, compositeMustMatch };
    }
  } catch (error) {
    if (error instanceof WholeLayerPixelOpIntegrityError) return { code: 'uncertain' };
  }
  const live = useEditorStore.getState();
  if (live.document !== document || live.history !== history || live.resourceBridge !== bridge || live.automationIsolationQuarantine) return { code: 'uncertain' };
  if (installed) { try { bridge.disposeLayer(layer.id); } catch { /* Absence below decides whether a retry is safe. */ } }
  return { code: renderer.layerResourceAbsent(layer.id) ? 'refused' : 'uncertain' };
}
