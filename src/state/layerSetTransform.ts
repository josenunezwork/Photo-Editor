import { tileRectsForDirtyRect } from '@/engine/gl/rasterTileRects';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { layingPixelsAnew } from '@/lib/document/layerPixelRecord';
import {
  arrangeHistoryLabel, arrangeLayers, arrangeRefusal, arrangeUnits, eachSized, type ArrangeSide, type LayerArrangeKind, type LayerArrangeReference,
  type LayerArrangeRefusal,
} from '@/lib/layer/layerArrange';
import {
  evenScaleOf, frameCenter, isTranslation, layerSetFrame, layerSetTarget, mapPoint, mappedAreaEffects, mappedFrame, mappedLayer, mappedMaskLayer,
  mappedPlaces, mirrorMap, rememberLayerSetFrame, rotationMap, settledMaskLayer, type LayerSetMap, type LayerSetTarget,
} from '@/lib/layer/layerSetTransform';
import { layerDocumentCorners } from '@/lib/layer/layerTransform';
import { markMovedTextLayers } from '@/lib/text/readableInk';
import { renderVectorToPixels, vectorPaintBounds } from '@/lib/vector/vector';
import type { Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';

import { flushPendingRasterCommit, useEditorStore } from './editorStore';
import { graphicsMemoryNotice } from './graphicsMemoryNotice';
import { shapeLayerAtScale } from './sharpLayerScale';
import { canSizeTextLayer, createTextSourceHistory } from './textSourceHistory';
import { planUniformTextScale } from './textUniformScale';
import { createVectorSourceHistory } from './vectorSourceHistory';

type MirrorAxis = 'horizontal' | 'vertical';

/** What Free Transform holds in the open photo now; null when it is one layer. */
export function liveLayerSetTarget(): LayerSetTarget | null {
  const { document, selectedLayerIds } = useEditorStore.getState();
  return layerSetTarget(document, document?.activeLayerId, selectedLayerIds);
}

function admitted(retainedBytes: number, workingBytes: number): boolean {
  const { document, history } = useEditorStore.getState();
  return document !== null && admitPredictedDocumentByteGrowth({
    beforeDocument: document,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(document) + workingBytes,
    historyBytes: history.estimatedMemoryBytes,
    additionalCommandHistoryBytes: retainedBytes,
    history,
    afterKeepsLiveSelection: true,
  }).admitted;
}

/** The pixels of one layer that is drawn again, on both sides of the step. */
interface RedrawnPixels {
  readonly backupIds: readonly string[];
  readonly bytes: number;
  readonly redo: (before: Document, after: Document) => void;
  readonly undo: (before: Document, after: Document) => void;
  readonly retire: () => void;
}
/** `pixels` is null without a canvas: the document alone changes. */
interface Redrawn { readonly next: Layer; readonly pixels: RedrawnPixels | null }

/** Text set again at its new size, and the pixels that go with it; null when this text can only be stretched. */
function resetText(layer: Layer, map: LayerSetMap, pending: { bytes: number }): Redrawn | null {
  const scale = evenScaleOf(map);
  const bridge = useEditorStore.getState().resourceBridge;
  if (!layer.text || !bridge || scale === null || scale === 1) return null;
  const plan = planUniformTextScale(layer, scale, mapPoint(map, layerDocumentCorners(layer)[0]!), true);
  if (!plan || !canSizeTextLayer(bridge, plan.sourceSize)) return null;
  const next = { ...layer, ...plan };
  const backupId = createId('text-before');
  try {
    const source = createTextSourceHistory({
      layer, plannedLayer: next, beforeId: backupId, getState: useEditorStore.getState,
      renderCurrent: () => undefined,
      admit: (keptBytes, workingBytes) => admitted(pending.bytes + keptBytes, workingBytes),
      onCleanupFailure: () => undefined,
    });
    const bytes = source.memoryBytes ?? 0;
    pending.bytes += bytes;
    return { next, pixels: {
      backupIds: source.usesGpuBackup ? [backupId] : [], bytes, retire: source.retire,
      redo: (before, after) => source.redo(before, after), undo: (before, after) => source.undo(before, after),
    } };
  } catch { return null; }
}

/** A shape drawn at its new size, so that a frame keeps the width of its line; null when this shape can only be stretched. */
function redrawShape(layer: Layer, stretched: Layer, map: LayerSetMap, document: Document, pending: { bytes: number }): Redrawn | null {
  const { resourceBridge } = useEditorStore.getState();
  const sized = shapeLayerAtScale(layer, stretched, map, document, resourceBridge);
  if (!sized?.layer.vector) return null;
  if (!resourceBridge) return { next: sized.layer, pixels: null };
  const shapes = createVectorSourceHistory({
    drawing: { render: (...region) => renderVectorToPixels(...region), paintBounds: vectorPaintBounds, tileRects: tileRectsForDirtyRect },
    getBridge: () => useEditorStore.getState().resourceBridge,
    admit: (_layer, keptBytes, workingBytes) => admitted(pending.bytes + keptBytes, workingBytes),
    refusal: () => 'There is not enough memory for these shapes.',
    onCleanupFailure: () => undefined,
  });
  try {
    const source = shapes.prepare({ layer, previousLayer: layer, next: sized.layer.vector, growth: sized.growth });
    if (!source || source === 'refused') return null;
    pending.bytes += source.memoryBytes;
    return { next: sized.layer, pixels: {
      backupIds: source.backupIds ?? [], bytes: source.memoryBytes, redo: source.redo, undo: source.undo, retire: source.retire,
    } };
  } catch { return null; }
}

/** One map for all of them, or a map for each layer (and for each area of an adjustment layer); null leaves that one as it is. */
type LayerSetMaps = LayerSetMap | ((layer: Layer, node?: Layer['effects'][number]) => LayerSetMap | null);

/**
 * Moves, sizes, turns or mirrors every layer of the set in one History step. Text drawn larger or smaller is set again
 * at its new size and stays sharp, a frame keeps the width of its line, and a group's own mask is written where it
 * lands. False when nothing changed. `only` names what to change when it is not the live set, as for one layer.
 */
export function commitLayerSetMap(label: string, maps: LayerSetMaps, mirror?: MirrorAxis, only?: LayerSetTarget): boolean {
  const owner = useEditorStore.getState();
  if (owner.automationDocumentIsolationActive || owner.automationIsolationQuarantine || owner.studioPublicationTransitionQuarantine) return false;
  // A stroke still being written must land as its own step before its mask or pixels are copied and rewritten.
  flushPendingRasterCommit();
  const state = useEditorStore.getState();
  const before = state.document;
  const target = only ?? liveLayerSetTarget();
  const frame = target && layerSetFrame(target);
  if (!before || !target || !frame) return false;
  const shared = typeof maps === 'function' ? null : maps;
  if (shared && isTranslation(shared) && shared.e === 0 && shared.f === 0) return false;
  const mapOf = typeof maps === 'function' ? maps : () => maps;
  const bridge = state.resourceBridge;
  const changed = new Map<string, Layer>();
  const flips: string[] = [];
  const redrawn: { layer: Layer; pixels: RedrawnPixels; stretched: Layer }[] = [];
  const placed: Layer[] = [];
  // Bytes the layers drawn so far hold but History does not yet bill, so many of them cannot each pass alone.
  const pending = { bytes: 0 };

  for (const layer of target.members) {
    const map = mapOf(layer);
    if (!map) continue;
    const mirrorsPixels = mirror !== undefined && !layer.text && !layer.vector;
    if (mirrorsPixels && !bridge) return false;
    const next = mappedLayer(layer, map, mirrorsPixels ? mirror : undefined);
    if (!next) return false;
    if (mirrorsPixels) flips.push(layer.id);
    const again = layer.vector ? redrawShape(layer, next, map, before, pending) : resetText(layer, map, pending);
    if (again?.pixels) redrawn.push({ layer, pixels: again.pixels, stretched: next });
    changed.set(layer.id, again?.next ?? next);
  }
  for (const layer of target.masks) {
    const map = mapOf(layer);
    if (!map) continue;
    const next = mappedMaskLayer(layer, map);
    if (!next) return false;
    if (next.quad) placed.push(next);
    changed.set(layer.id, next.quad ? settledMaskLayer(layer) : next);
  }
  for (const layer of target.areas) {
    const places = shared ? mappedPlaces(layer, shared, target.canvas) : { effects: layer.effects.flatMap((node) => {
      const map = node.area ? mapOf(layer, node) : null;
      return map ? mappedAreaEffects({ ...layer, effects: [node] }, map, target.canvas) : [node];
    }) };
    changed.set(layer.id, { ...(changed.get(layer.id) ?? layer), ...places });
  }
  if (changed.size === 0) return false;
  // Undo keeps an RGBA8 copy of every rewritten mask. Copies that would fill the whole session limit alone are refused
  // before anything is written; a few are held as for any other mask edit.
  const copies = admitPredictedDocumentByteGrowth({
    beforeDocument: null, predictedAfterRetainedBytes: placed.reduce((sum, { sourceSize }) => sum + sourceSize.w * sourceSize.h * 4, 0),
    historyBytes: 0, additionalCommandHistoryBytes: 0,
  });
  if (!copies.admitted) {
    // Counted below zero, apart from the store's own numbers, so the canvas shows it once.
    useEditorStore.setState(({ documentByteAdmissionWarning: last }) => ({
      documentByteAdmissionWarning: { id: -(Math.abs(last?.id ?? 0) + 1), message: copies.refusal.message },
    }));
    return false;
  }
  const document = () => ({ ...before, layers: before.layers.map((layer) => changed.get(layer.id) ?? layer) });
  let after = document();

  const undoRedrawn = () => {
    for (const { pixels } of [...redrawn].reverse()) pixels.undo(before, after);
  };
  const undoRedrawnSoFar = (done: number) => {
    // The document still reads as before here, so each owner is looked up in it.
    for (const { pixels } of redrawn.slice(0, done).reverse()) pixels.undo(before, before);
  };
  // Each of these writes can refuse, so they run first and a refusal puts back the ones already written.
  const redraw = () => {
    let done = 0;
    try {
      for (const { pixels } of redrawn) {
        pixels.redo(before, after);
        done += 1;
      }
    } catch (error) {
      undoRedrawnSoFar(done);
      throw error;
    }
  };
  // Copied before anything is written, so a refusal changes nothing.
  const maskBackups = placed.map((layer) => ({ layer, backupId: createId('mask-before') }));
  const refuse = (error: unknown): false => {
    for (const backupId of [...maskBackups.map((mask) => mask.backupId), ...redrawn.flatMap(({ pixels }) => pixels.backupIds)]) bridge?.disposeBackup(backupId);
    for (const { pixels } of redrawn) pixels.retire();
    const historyMemoryWarning = graphicsMemoryNotice(error, 'edit');
    if (!historyMemoryWarning) throw error;
    useEditorStore.setState({ historyMemoryWarning });
    return false;
  };
  try {
    for (const { layer, backupId } of maskBackups) bridge?.copyMask(layer.id, backupId);
  } catch (error) {
    return refuse(error);
  }
  try {
    redraw();
  } catch {
    for (const { layer, pixels, stretched } of redrawn) {
      pixels.retire();
      for (const backupId of pixels.backupIds) bridge?.disposeBackup(backupId);
      changed.set(layer.id, stretched);
    }
    redrawn.length = 0;
    after = document();
  }
  pending.bytes = 0;

  // All of them or none: a second flip is the way back, so a step tried again must not find some already flipped.
  const flipPixels = () => {
    const live = useEditorStore.getState().resourceBridge;
    const flip = (id: string) => live?.flipLayer(id, mirror === 'horizontal', mirror === 'vertical');
    const done: string[] = [];
    try {
      for (const id of flips) {
        flip(id);
        done.push(id);
      }
    } catch (error) {
      for (const id of done.reverse()) flip(id);
      throw error;
    }
  };
  const writeMasks = () => {
    const live = useEditorStore.getState().resourceBridge;
    for (const { layer } of maskBackups) live?.bakeMaskPlacement?.(layer);
  };
  const restoreMasks = () => {
    const live = useEditorStore.getState().resourceBridge;
    for (const { layer, backupId } of maskBackups) live?.replaceMask(backupId, layer.id);
  };
  const writePixels = () => {
    let flipped = false;
    try {
      flipPixels();
      flipped = true;
      writeMasks();
    } catch (error) {
      if (flipped) {
        const live = useEditorStore.getState().resourceBridge;
        for (const { layer, backupId } of maskBackups) live?.restoreMask(backupId, layer.id);
        flipPixels();
      }
      undoRedrawnSoFar(redrawn.length);
      throw error;
    }
  };
  try {
    writePixels();
  } catch (error) {
    return refuse(error);
  }

  if (redrawn.length + flips.length + maskBackups.length === 0) {
    state.commitDocumentChange(label, before, after);
  } else {
    const backupIds = [...maskBackups.map(({ backupId }) => backupId), ...redrawn.flatMap(({ pixels }) => pixels.backupIds)];
    const bytes = redrawn.reduce((sum, { pixels }) => sum + pixels.bytes, 0)
      + maskBackups.reduce((sum, { layer }) => sum + layer.sourceSize.w * layer.sourceSize.h * 8, 0);
    const mirrored = { kind: 'mirror' as const, horizontal: mirror === 'horizontal', vertical: mirror === 'vertical', within: null };
    layingPixelsAnew(new Map(flips.map((id) => [id, mirrored])), state.commitCompletedDocumentResourceCommand)(label, before, after,
      () => { redraw(); writePixels(); },
      // The flip last: it is the one part that must not run twice when a refused Undo is pressed again.
      () => { restoreMasks(); undoRedrawn(); flipPixels(); },
      backupIds, bytes, { onRetire: () => { for (const { pixels } of redrawn) pixels.retire(); } });
  }
  markMovedTextLayers(before.layers, after.layers);
  const moved = shared && liveLayerSetTarget();
  if (moved) rememberLayerSetFrame(moved.members, mappedFrame(frame, shared, mirror), mirror !== undefined);
  return true;
}

/** The frame as it stands once a stroke still being written has landed. */
function settledFrame() {
  flushPendingRasterCommit();
  const target = liveLayerSetTarget();
  return target && layerSetFrame(target);
}

/** Lines up or spaces the selected layers and groups in one History step; the reason when it cannot. */
export function arrangeSelectedLayers(kind: LayerArrangeKind, reference: LayerArrangeReference): LayerArrangeRefusal | null {
  const { commitDocumentChange, document, selectedLayerIds } = useEditorStore.getState();
  const refusal = document ? arrangeRefusal(document, selectedLayerIds, arrangeUnits(document, selectedLayerIds), kind, reference) : 'no-layer';
  if (document && !refusal) {
    const arranged = arrangeLayers(document, selectedLayerIds, kind, reference);
    markMovedTextLayers(document.layers, arranged.layers);
    commitDocumentChange(arrangeHistoryLabel(kind, selectedLayerIds.length), document, arranged);
  }
  return refusal;
}

/** Gives every selected layer and group one width or height, each in its own shape, in one History step. */
export function sizeEachLayer(side: ArrangeSide, value: number): boolean {
  flushPendingRasterCommit();
  const { document, selectedLayerIds } = useEditorStore.getState();
  const sized = document && eachSized(document, selectedLayerIds, side, value);
  return sized ? commitLayerSetMap('Size layers', sized.mapOf, undefined, sized.target) : false;
}

/** Mirrors the set about the middle of its frame, so the group keeps its place and its layers swap sides. */
export function flipLayerSet(axis: MirrorAxis): boolean {
  const frame = settledFrame();
  return frame !== null && commitLayerSetMap(axis === 'horizontal' ? 'Flip Layers Horizontal' : 'Flip Layers Vertical', mirrorMap(frameCenter(frame), axis), axis);
}

export function rotateLayerSet(degrees: number): boolean {
  const frame = settledFrame();
  return frame !== null && commitLayerSetMap('Rotate layers', rotationMap(frameCenter(frame), degrees * Math.PI / 180));
}

/** The menus' and panels' turn and flip: the whole set when there is one, else the one layer. */
export function flipLayerOrSet(layerId: string, axis: MirrorAxis): void {
  if (liveLayerSetTarget()) flipLayerSet(axis);
  else useEditorStore.getState().flipLayer(layerId, axis);
}

export function rotateLayerOrSet(layerId: string, degrees: number): void {
  if (liveLayerSetTarget()) rotateLayerSet(degrees);
  else useEditorStore.getState().rotateLayerByDegrees(layerId, degrees);
}
