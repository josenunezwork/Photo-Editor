import { createMovedPixelsPainter, warmMovedPixels, type MovedPixelsPainter } from '@/engine/gl/movedPixels';
import type { Compositor } from '@/engine/Compositor';
import { layerOnPixelRect, unionRect } from '@/lib/layer/layerOnPixelRect';
import { sourceToDocumentPoint, tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import { updateLayer, type Document as EditorDocument } from '@/model/Document';
import { createId, layerSourceSize, type Layer } from '@/model/Layer';
import type { RectShape, Selection } from '@/model/Selection';
import type { Command } from '@/state/history';
import { withTransientRevision } from '@/state/effectStateHelpers';
import { useEditorStore } from '@/state/editorStore';
import { graphicsMemoryNotice } from '@/state/graphicsMemoryNotice';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { eraseCoverageForTarget, intersectRects, type DrawableTarget, type SelectionEditCoverage } from '@/ui/canvas/pixelOps/coverage';
import {
  createCompatibleRegionTileDiffCommandParts, fullLayerHistoryBytes, planRegionTileHistoryFromRects, regionTileRects,
} from '@/ui/canvas/pixelOps/regionTileHistory';

import { keepSelectionOnCanvas, shiftSelectionPastEdges } from './carriedSelection';
import { layerRoomForMove, widenedLayer } from './layerRoomForMove';
import { copyDrawableTarget, copyForRedo, redoFromCopy, restoreDrawableTarget } from './useDrawableTarget';
import { widenedMaskForMove } from './widenedMaskForMove';

// Moving selected pixels, loaded with the first selection the Move tool meets.
//
// Every step is drawn from the layer as it was before the move, so the preview is the result and soft edges are read
// once. That untouched copy outlives the drop: a second drag of the same selection starts from it again, and what the
// pixels covered in between comes back. It is let go as soon as History holds anything but this selection's moves.

interface MovedSelectionRun {
  readonly documentId: string;
  readonly layer: Layer;
  /** The layer before the first move. */
  readonly originalId: string;
  readonly coverage: SelectionEditCoverage;
  /** False after an Option-drag: the pixels it copied are still where they were. */
  readonly cut: boolean;
  /** The outline before the first move; every later one is a shift of it. */
  readonly selection: Selection;
  /** Where each of the run's History steps left the pixels, in document pixels from the first place. */
  readonly places: Map<Command, { readonly delta: LocalPoint; readonly selection: Selection | null }>;
}

let run: MovedSelectionRun | null = null;
let stopWatching: (() => void) | null = null;

const topCommand = (): Command | null => useEditorStore.getState().history.undoStack.at(-1) ?? null;

/** Lets go of the kept copy; the next drag then lifts whatever the selection holds. */
export function endMovedSelectionRun(): void {
  if (run) useEditorStore.getState().resourceBridge?.disposeBackup(run.originalId);
  run = null;
  stopWatching?.();
  stopWatching = null;
}

function keepRun(next: MovedSelectionRun): void {
  run = next;
  stopWatching ??= useEditorStore.subscribe((state) => {
    const top = state.history.undoStack.at(-1);
    if (run && (state.document?.id !== run.documentId || !top || !run.places.has(top))) endMovedSelectionRun();
  });
}

const sameGeometry = (a: Layer, b: Layer) => a.id === b.id && a.offset.x === b.offset.x && a.offset.y === b.offset.y
  && a.rotation === b.rotation && a.quad === b.quad && a.size.w === b.size.w && a.size.h === b.size.h;

/** The whole-pixel step in the layer's own pixels for a step on the canvas. The pixels are never resampled. */
function sourceDelta(layer: Layer, delta: LocalPoint): LocalPoint | null {
  const from = tryDocumentToSourcePoint(layer, layer.offset);
  const to = tryDocumentToSourcePoint(layer, { x: layer.offset.x + delta.x, y: layer.offset.y + delta.y });
  return from && to ? { x: Math.round(to.x - from.x) || 0, y: Math.round(to.y - from.y) || 0 } : null;
}

const shifted = (rect: RectShape, by: LocalPoint): RectShape => ({ ...rect, x: rect.x + by.x, y: rect.y + by.y });

/** Tells the person that the graphics card had no room; false when `error` is about something else. */
export function tellRefusal(error: unknown): boolean {
  const historyMemoryWarning = graphicsMemoryNotice(error, 'edit');
  if (historyMemoryWarning) useEditorStore.setState({ historyMemoryWarning });
  return historyMemoryWarning !== null;
}

export interface SelectedPixelsMove {
  /** Shows the pixels moved by `delta` canvas pixels from where the press found them; returns the step really taken. */
  moveTo(delta: LocalPoint): LocalPoint;
  /** One History step for the pixels and the outline. False when nothing was left to keep and the layer is as it was. */
  commit(): boolean;
  cancel(): void;
}

export function warmSelectedPixelsMove(canvas: HTMLCanvasElement): void {
  const gl = canvas.getContext('webgl2');
  if (gl && !gl.isContextLost()) warmMovedPixels(gl);
}

/** Lifts the selected pixels of `layer`; `copy` leaves the originals in place. Null when there is nothing to lift. */
export function beginSelectedPixelsMove(
  canvas: HTMLCanvasElement, compositor: Compositor, document: EditorDocument, layer: Layer, copy: boolean,
): SelectedPixelsMove | null {
  const { resourceBridge: bridge } = useEditorStore.getState();
  const gl = canvas.getContext('webgl2');
  const live = document.selection;
  if (!bridge?.applySelectionCoverage || !gl || gl.isContextLost() || !live?.bounds) return null;
  const own = layerSourceSize(layer);
  const top = topCommand();
  const place = top ? run?.places.get(top) : undefined;
  const kept = !copy && run && place && place.selection === live && run.documentId === document.id
    && sameGeometry(run.layer, layer) && compositor.resources.getTexture(run.originalId) ? run : null;
  if (!kept) endMovedSelectionRun();
  const coverage = kept?.coverage
    ?? eraseCoverageForTarget({ layer, kind: 'layer', width: own.w, height: own.h, offset: layer.offset }, live);
  if (!coverage) return null;
  const cut = kept?.cut ?? !copy;
  const home = kept?.selection ?? live;
  const start = kept && place ? place.delta : { x: 0, y: 0 };

  // While its pixels are dragged a small layer is as wide as the canvas; the drop cuts it back to what it holds.
  const room = layerRoomForMove(document, layer, bridge.maxTextureSize ?? Infinity);
  const wide = typeof room === 'object' ? room : null;
  // Marked as a preview: the tab would else store it, and storing ends a run of arrow keys after one press.
  const shown = wide ? withTransientRevision(wide.document) : document;
  const held = wide?.layer ?? layer;
  const { w: width, h: height } = layerSourceSize(held);
  const area = wide ? shifted(coverage.rect, { x: -wide.rect.x, y: -wide.rect.y }) : coverage.rect;
  const ownRect: RectShape = wide ? { x: -wide.rect.x, y: -wide.rect.y, w: own.w, h: own.h } : { x: 0, y: 0, w: own.w, h: own.h };
  const target: DrawableTarget = { layer: held, kind: 'layer', width, height, offset: held.offset };
  const regrid = (id: string, rect: RectShape) => bridge.resampleDrawable(id, 'layer', rect, rect.w, rect.h);

  const beforeId = createId('move-pixels-before');
  const mask = widenedMaskForMove(gl, compositor, bridge, layer);
  const originalId = kept?.originalId ?? (wide ? createId('move-pixels-original') : beforeId);
  /** Whether the layer may differ from its copy: nothing is written before the first real step of a drag. */
  let lifted = false;
  // The layer, its mask and its size as the press found them, wherever the move was stopped. Nothing here may need more
  // graphics memory than there is, since a full card is the likeliest reason to be here.
  const putBack = () => {
    const live = compositor.resources.getTexture(layer.id);
    const maskId = mask.keptId();
    // A new size has dropped the mask, so both go back together.
    if (maskId || (live && (live.width !== own.w || live.height !== own.h))) compositor.returnLayerFromBackup(beforeId, layer.id, maskId);
    else if (lifted) bridge.restoreLayer(beforeId, layer.id);
    if (wide) {
      if (kept) {
        // Without room for its old size the kept copy goes, and the next drag lifts what it finds.
        try { regrid(originalId, ownRect); } catch { endMovedSelectionRun(); }
      } else bridge.disposeBackup(originalId);
      const now = useEditorStore.getState();
      if (now.document === shown) now.previewDocument(document);
    }
    bridge.disposeBackup(beforeId);
    mask.dispose();
  };
  let painter: MovedPixelsPainter;
  try {
    if (wide) {
      // Refused up to here, the layer still has its size and its own mask.
      bridge.copyLayer(layer.id, beforeId);
      mask.keep();
      // The layer first: that fills in a kept copy which still borrows tiles from it.
      regrid(layer.id, wide.rect);
      mask.layOn(wide.rect);
      if (kept) regrid(originalId, wide.rect);
      else copyDrawableTarget(bridge, target, originalId);
    } else copyDrawableTarget(bridge, target, beforeId);
    painter = createMovedPixelsPainter(gl, area, coverage.bytes, cut);
  } catch (error) {
    // The kept copy may still have its old size, so it goes rather than being cut back.
    endMovedSelectionRun();
    putBack();
    tellRefusal(error);
    throw error;
  }
  const drawable = compositor.resources.getTexture(layer.id);
  const original = compositor.resources.getTexture(originalId);
  // The layer must belong to this canvas's own context, or the draw would be refused.
  if (!drawable || !original || drawable.width !== width || drawable.height !== height || original.width !== width
    || !gl.isTexture(drawable.handle)) {
    painter.dispose();
    putBack();
    return null;
  }
  if (wide) useEditorStore.getState().previewDocument(shown);

  const whole: RectShape = { x: 0, y: 0, w: width, h: height };
  const startSource = sourceDelta(held, start) ?? { x: 0, y: 0 };
  let total = start;
  let source = startSource;

  const paintWith = (brush: MovedPixelsPainter, from: string, grid: { readonly w: number; readonly h: number }, rect: RectShape, by: LocalPoint) => {
    const clipped = intersectRects(rect, { x: 0, y: 0, w: grid.w, h: grid.h });
    if (!clipped) return;
    // Zero coverage puts the original pixels back and, more to the point, copies the tiles this draw is about to
    // write into every backup and marks the region changed for the renderer. The draw itself does neither.
    if (!bridge.applySelectionCoverage!(layer.id, 'layer', from, grid.w, grid.h, clipped, null, [0, 0, 0, 0], true, 0)) {
      throw new Error('The selected pixels could not be moved.');
    }
    brush.draw(compositor.resources.getTexture(from)!, compositor.resources.getTexture(layer.id)!, clipped, by);
  };
  const paint = (rect: RectShape, by: LocalPoint) => paintWith(painter, originalId, whole, rect, by);
  const finish = () => painter.dispose();
  const cancel = () => {
    finish();
    putBack();
  };

  let keptOriginal = originalId;
  const move: SelectedPixelsMove = {
    moveTo: (delta) => {
      let next = keepSelectionOnCanvas(home, { x: start.x + delta.x, y: start.y + delta.y });
      let by = sourceDelta(held, next) ?? source;
      if (room === 'refused') {
        const inside = {
          x: Math.min(width - area.x - area.w, Math.max(-area.x, by.x)),
          y: Math.min(height - area.y - area.h, Math.max(-area.y, by.y)),
        };
        if (inside.x !== by.x || inside.y !== by.y) {
          const from = sourceToDocumentPoint(held, { x: 0, y: 0 });
          const to = sourceToDocumentPoint(held, inside);
          by = inside;
          next = { x: Math.round(to.x - from.x) || 0, y: Math.round(to.y - from.y) || 0 };
        }
      }
      if (by.x !== source.x || by.y !== source.y) {
        const previous = source;
        if (!lifted) paint(area, by);
        lifted = true;
        paint(shifted(area, previous), by);
        paint(shifted(area, by), by);
        // At its first place again the hole must close too.
        if ((by.x === 0 && by.y === 0) || (previous.x === 0 && previous.y === 0)) paint(area, by);
        source = by;
      }
      total = next;
      return { x: total.x - start.x, y: total.y - start.y };
    },
    commit: () => {
      const state = useEditorStore.getState();
      if (state.document !== shown || state.resourceBridge !== bridge
        || (total.x === start.x && total.y === start.y)) {
        cancel();
        return false;
      }
      finish();
      const selection = shiftSelectionPastEdges(home, total);
      const reach = shifted(area, source);
      const landed = intersectRects(reach, whole);
      // Pixels dropped past the canvas edge are kept on the layer, as a layer moved there keeps them.
      const past = landed?.w !== reach.w || landed.h !== reach.h
        ? widenedLayer(document, layer, held, unionRect(ownRect, reach), bridge.maxTextureSize ?? Infinity) : null;
      const rect = past ? unionRect(ownRect, reach) : wide && landed ? unionRect(ownRect, landed) : ownRect;
      const resized = rect.w !== own.w || rect.h !== own.h;
      const finalLayer = past ?? (resized ? layerOnPixelRect(held, rect) : layer);
      const finalArea = shifted(area, { x: -rect.x, y: -rect.y });
      if (past && originalId === beforeId) {
        keptOriginal = createId('move-pixels-original');
        bridge.copyLayer(beforeId, keptOriginal);
      }
      if (wide || past) {
        mask.keep();
        regrid(layer.id, rect);
        mask.layOn(wide ? shifted(rect, wide.rect) : rect);
        regrid(keptOriginal, rect);
      }
      if (past) {
        const last = createMovedPixelsPainter(gl, finalArea, coverage.bytes, cut);
        try {
          paintWith(last, keptOriginal, rect, shifted(finalArea, source), source);
        } finally {
          last.dispose();
        }
      }
      const finalTarget: DrawableTarget = { layer: finalLayer, kind: 'layer', width: rect.w, height: rect.h, offset: finalLayer.offset };
      const after: EditorDocument = { ...(resized ? updateLayer(document, layer.id, () => finalLayer) : document), selection };
      const seen = new Set<string>();
      const rects = [finalArea, shifted(finalArea, startSource), shifted(finalArea, source)]
        .flatMap((touched) => regionTileRects(touched, rect.w, rect.h))
        .filter(({ x, y }) => !seen.has(`${x},${y}`) && seen.add(`${x},${y}`));
      const halfFloat = { preferHalfFloat: true };
      const plan = !resized && bridge.captureDrawableTiles && bridge.restoreDrawableTilesChecked
        ? planRegionTileHistoryFromRects({
          captureTiles: (sourceId, tiles) => bridge.captureDrawableTiles!(layer.id, 'layer', sourceId, tiles, halfFloat),
          captureTilePair: bridge.captureDrawableTilePair
            ? (beforeSource, afterSource, tiles) => bridge.captureDrawableTilePair!(layer.id, 'layer', beforeSource, afterSource, tiles, halfFloat)
            : undefined,
        }, beforeId, layer.id, rects, rect.w, rect.h, 'layer')
        : { status: 'unavailable' as const };
      const label = copy ? 'Duplicate selected pixels' : 'Move selected pixels';
      const liveBridge = () => useEditorStore.getState().resourceBridge;
      // Set aside while the new step is published, or its arrival would end the run it belongs to.
      run = null;
      if (plan.status === 'no-op') {
        // The area was empty on this layer: only the outline has moved.
        bridge.disposeBackup(beforeId);
        if (keptOriginal !== beforeId) bridge.disposeBackup(keptOriginal);
        mask.dispose();
        if (shown !== document) state.previewDocument(document);
        state.setSelectionDirect(selection, 'Move selection');
        return true;
      }
      if (plan.status === 'tiles') {
        const parts = createCompatibleRegionTileDiffCommandParts({ layerId: layer.id, kind: 'layer' }, plan.diff, liveBridge);
        state.commitCompletedDocumentResourceCommand(label, document, after, parts.redo, parts.undo, undefined, parts.memoryBytes,
          { disposeRetainedSnapshots: parts.dispose, spillController: parts.spill });
        if (keptOriginal !== beforeId) bridge.disposeBackup(beforeId);
      } else {
        // More than half the layer, or a layer that grew: History keeps two whole copies, and the run needs one of its own.
        const afterId = createId('move-pixels-after');
        const masks = resized ? mask.copiesForHistory() : null;
        // A new size drops the mask, so the layer and its mask are replaced together or not at all.
        const putPixels = (id: string, maskId?: string) => (resized
          ? liveBridge()?.replaceLayer(id, layer.id, maskId) : restoreDrawableTarget(liveBridge(), finalTarget, id));
        const copyAfter = () => copyDrawableTarget(bridge, finalTarget, afterId);
        // Redo without its copy leaves the pixels alone, but a layer that grew would then be drawn stretched: no drop.
        const redoPixels = () => putPixels(afterId, masks?.afterId);
        if (resized) copyAfter();
        const redo = resized ? redoPixels : redoFromCopy(copyAfter, redoPixels);
        if (keptOriginal === beforeId) {
          keptOriginal = createId('move-pixels-original');
          copyForRedo(() => bridge.copyLayer(beforeId, keptOriginal));
        }
        state.commitCompletedDocumentResourceCommand(label, document, after,
          redo, () => putPixels(beforeId, masks?.beforeId),
          [afterId, beforeId, ...(masks ? [masks.afterId, masks.beforeId] : [])], fullLayerHistoryBytes(rect.w, rect.h) * (masks ? 2 : 1));
        if (masks) mask.release();
      }
      mask.dispose();
      const command = topCommand();
      const committed = useEditorStore.getState().document;
      if (committed) compositor.adoptCachedCompositeRevision(committed);
      if (command) {
        const next: MovedSelectionRun = {
          documentId: document.id, layer: finalLayer, originalId: keptOriginal, coverage: { rect: finalArea, bytes: coverage.bytes }, cut,
          selection: home, places: kept?.places ?? new Map(),
        };
        next.places.set(command, { delta: total, selection: committed?.selection ?? null });
        keepRun(next);
      }
      return true;
    },
    cancel,
  };
  return {
    ...move,
    commit: () => {
      const last = topCommand();
      try {
        return move.commit();
      } catch (error) {
        // The pixels have moved but no History step holds them, so they go back; else every earlier Undo would refuse them.
        if (topCommand() === last) {
          endMovedSelectionRun();
          if (keptOriginal !== beforeId) bridge.disposeBackup(keptOriginal);
          cancel();
        }
        if (tellRefusal(error)) return false;
        throw error;
      }
    },
  };
}
