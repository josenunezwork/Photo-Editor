import { createId, layerSourceSize, type Layer } from '@/model/Layer';
import type { Document } from '@/model/Document';
import type { VectorContent } from '@/model/VectorContent';
import { drawnOnPhoto, type RasterizedShape, type ShapeLayerGrowth } from '@/lib/vector/shapeSourcePlan';

import type { LayerResourceBridge } from './layerResourceBridge';
import { canChangeVectorTiles, prepareVectorTileChange, writeVectorTiles, type VectorDrawing, type VectorTileChange } from './vectorTileChange';

interface VectorSourceHistoryPorts {
  drawing: VectorDrawing;
  getBridge: () => LayerResourceBridge | null;
  /** The session's byte guard; it publishes its own refusal. */
  admit: (layer: Layer, keptBytes: number, workingBytes: number, undoDocument?: Document) => boolean;
  /** What the guard last refused with. */
  refusal: () => string;
  onCleanupFailure: () => void;
}

interface VectorEdit {
  layer: Layer;
  /** The layer Undo returns to: `layer` itself, or the layer as it was when the drag began. */
  previousLayer: Layer;
  next: VectorContent;
  /** The layer widened to `rect` of its present pixels, where `next` needs more room; `next` is counted from its corner. */
  growth?: ShapeLayerGrowth | null;
  /** The document of `previousLayer` when that is an earlier one than the current document. */
  undoDocument?: Document;
}

interface VectorSource {
  redo: (before: Document, after: Document) => void;
  undo: () => void;
  retire: () => void;
  memoryBytes: number;
  backupIds?: string[];
  /** The pixels the drag began with are no longer held, so this edit undoes to what the layer shows now. */
  ownStep?: boolean;
}

/** The pixels' half of Rasterize; the shape's own are the drawn ones already. */
export function rasterizedShapeReplay(bridge: () => LayerResourceBridge | null, before: Layer, { layer, rect }: RasterizedShape) {
  if (!rect) return undefined;
  const { w, h } = layerSourceSize(before);
  return {
    redo: () => { bridge()?.regridLayer?.(before, rect); },
    undo: () => { bridge()?.regridLayer?.(layer, { x: -rect.x, y: -rect.y, w, h }); },
  };
}

/**
 * Pixels for one shape edit and its Undo. With tile access only the changed tiles are drawn, kept and counted; a host
 * without it (none in the app itself) keeps a whole copy of the layer and is counted for one.
 */
export function createVectorSourceHistory(ports: VectorSourceHistoryPorts) {
  // What the newest edit from a given starting layer can put back, for the next step of the same drag to take over.
  const tileChanges = new WeakMap<Layer, VectorTileChange>();
  const layerCopies = new WeakMap<Layer, string>();

  const prepareTiles = (bridge: LayerResourceBridge, edit: VectorEdit): VectorSource | 'refused' | null => {
    if (!canChangeVectorTiles(bridge)) return null;
    const { layer, next, growth, undoDocument } = edit;
    const rebased = undoDocument !== undefined && edit.previousLayer.vector !== layer.vector;
    const held = rebased ? tileChanges.get(edit.previousLayer) : undefined;
    const base = held && held.content === layer.vector ? held : null;
    const ownStep = rebased && !base;
    const previousLayer = ownStep ? layer : edit.previousLayer;
    const drawnLayer = growth?.layer ?? layer;
    const drawing = { ...ports.drawing, render: drawnOnPhoto(ports.drawing.render, drawnLayer) };
    let change = prepareVectorTileChange({ bridge, drawing, layer, next, base, rect: growth?.rect, stageId: createId('vector-stage'),
      admit: (kept, working) => ports.admit(layer, kept, working, ownStep ? undefined : undoDocument) });
    if (!change) return 'refused';
    let applied = false;
    const { w, h } = layerSourceSize(drawnLayer);
    // Replay holds one block at a time whatever the photo's size, so Undo is never refused for memory.
    const current = () => {
      if (!change) throw new Error('Vector history pixels have been retired.');
      return change;
    };
    const widen = (live: LayerResourceBridge, from: Layer, start: VectorTileChange['start'] | undefined) => {
      if (start) live.regridLayer!(from, { x: -start.x, y: -start.y, w, h });
    };
    const narrow = (live: LayerResourceBridge, start: VectorTileChange['start'] | undefined) => {
      if (start) live.regridLayer!(drawnLayer, start);
    };
    return {
      redo: () => {
        const live = ports.getBridge();
        if (!live) return;
        const { steps, firstSteps, start } = current();
        // The first run starts from what the layer shows now, every later one from what Undo went back to.
        const from = applied ? start : growth && { x: -growth.rect.x, y: -growth.rect.y, ...layerSourceSize(layer) };
        widen(live, applied ? previousLayer : layer, from);
        try {
          writeVectorTiles(live, layer.id, applied ? steps : firstSteps, 'after');
        } catch (error) {
          narrow(live, from);
          throw error;
        }
        if (applied || !change) return;
        applied = true;
        change = { ...change, firstSteps: [] };
        tileChanges.set(previousLayer, change);
      },
      undo: () => {
        const live = ports.getBridge();
        if (!live) return;
        const { steps, start } = current();
        writeVectorTiles(live, layer.id, steps, 'before');
        try {
          narrow(live, start);
        } catch (error) {
          writeVectorTiles(live, layer.id, steps, 'after');
          throw error;
        }
      },
      retire: () => {
        if (change && tileChanges.get(previousLayer) === change) tileChanges.delete(previousLayer);
        change = null;
      },
      memoryBytes: change.bytes,
      ownStep,
    };
  };

  const prepareLayerCopy = (initialBridge: LayerResourceBridge, { layer, previousLayer, undoDocument }: VectorEdit): VectorSource | 'refused' => {
    const { w, h } = layerSourceSize(layer);
    const pixelCount = w * h;
    // Kept: an 8 B/px copy for Undo and the 4 B/px drawn result for Redo.
    const memoryBytes = pixelCount * 12;
    // Meanwhile, on a host that proves its copies on the CPU: 8 B/px rollback + 32 B/px readbacks, 20 B/px for the
    // canvases and their bytes, 20 B/px for the staged replacement; without replacement, 40 B/px for a second copy.
    if (!ports.admit(layer, memoryBytes, pixelCount * (initialBridge.replaceLayerPixelsChecked ? 80 : 120), undoDocument)) return 'refused';
    const beforeId = createId('vector-before');
    let afterPixels: Uint8Array | null = null;
    let retained = false;
    const installAfter = (bridge: LayerResourceBridge, nextLayer: Layer, pixels: Uint8Array): void => {
      // Replacement stages once and keeps the live mask. A checked refusal
      // is final: installation cannot safely target that occupied source.
      if (bridge.replaceLayerPixelsChecked) {
        if (bridge.replaceLayerPixelsChecked(nextLayer, w, h, pixels) !== true) {
          throw new Error('Vector pixels could not be installed atomically.');
        }
        return;
      }
      // Older checked bridges only install fresh IDs. Never try replacement
      // on this absent stage; it would upload a full raster before refusing.
      const stageId = createId('vector-stage');
      try {
        if (bridge.installLayerPixelsChecked?.({ ...nextLayer, id: stageId }, w, h, pixels) !== true) {
          throw new Error('Vector pixels could not be installed atomically.');
        }
        if (bridge.restoreLayerChecked?.(stageId, layer.id) !== true) {
          throw new Error('Vector source could not be restored exactly.');
        }
      } finally {
        try { bridge.disposeBackup(stageId); } catch { ports.onCleanupFailure(); }
      }
    };
    return {
      redo: (_before, after) => {
        const bridge = ports.getBridge();
        if (!bridge) return;
        const nextLayer = after.layers.find(entry => entry.id === layer.id);
        if (!nextLayer?.vector) return;
        if (retained) {
          if (!ports.admit(layer, 0, pixelCount * (bridge.replaceLayerPixelsChecked ? 24 : 64))) throw new Error(ports.refusal());
          if (!afterPixels) throw new Error('Vector history pixels have been retired.');
          installAfter(bridge, nextLayer, afterPixels);
          return;
        }
        // Copy the exact pre-run native source before the previous coalesced
        // command is retired. Redo retains only the new immutable sRGB bytes;
        // it never re-rasterizes an archived sidecar on a different backend.
        const sourceId = undoDocument ? layerCopies.get(previousLayer) : layer.id;
        if (!sourceId || !bridge.copyLayerChecked || !bridge.restoreLayerChecked
          || (!bridge.replaceLayerPixelsChecked && !bridge.installLayerPixelsChecked)) {
          throw new Error('Vector history requires checked source copies and installation.');
        }
        try {
          if (bridge.copyLayerChecked(sourceId, beforeId) !== true) throw new Error('Vector source could not be retained exactly.');
          const rendered = drawnOnPhoto(ports.drawing.render, nextLayer)(nextLayer.vector, w, h);
          const pixels = new Uint8Array(rendered.buffer, rendered.byteOffset, rendered.byteLength);
          afterPixels = pixels.byteLength === pixels.buffer.byteLength ? pixels : pixels.slice();
          installAfter(bridge, nextLayer, afterPixels);
        } catch (error) {
          afterPixels = null;
          bridge.disposeBackup(beforeId);
          throw error;
        }
        retained = true;
        layerCopies.set(previousLayer, beforeId);
      },
      undo: () => {
        const bridge = ports.getBridge();
        if (!bridge) return;
        if (!ports.admit(layer, 0, pixelCount * 40)) throw new Error(ports.refusal());
        if (!retained || bridge.restoreLayerChecked?.(beforeId, layer.id) !== true) {
          throw new Error('Vector source could not be restored exactly.');
        }
      },
      retire: () => {
        afterPixels = null;
        if (layerCopies.get(previousLayer) === beforeId) layerCopies.delete(previousLayer);
      },
      memoryBytes,
      backupIds: [beforeId],
    };
  };

  return {
    /** Null without a canvas: the document alone changes. 'refused' after the guard has said why. */
    prepare(edit: VectorEdit): VectorSource | 'refused' | null {
      const bridge = ports.getBridge();
      return bridge && (prepareTiles(bridge, edit) ?? prepareLayerCopy(bridge, edit));
    },
  };
}
