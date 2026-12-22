import { insertLayer } from '@/state/layerStateHelpers';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import type { Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { Rgb } from '@/lib/document/canvasFrame';

/** Pixels one geometry step adds beside its own work, so one History step puts both in and takes both out. */
export interface GeometryCompanion {
  /** Adds the layer to the resized document, with its pixels already in place. */
  readonly attach: (after: Document) => Document;
  /** Safe to call whether or not the pixels are there. */
  readonly install: () => void;
  readonly remove: () => void;
  /** After a step that did not finish: takes the pixels out unless the open photo already uses them. */
  readonly discard: () => void;
}

export const CANVAS_FILL_LAYER_NAME = 'Canvas Fill';

/**
 * One colored pixel stretched under the whole canvas: History and the GPU hold 4 bytes however large the photo is.
 * Locked, because a brush stroke would recolor that one pixel, and so the whole fill.
 */
export function canvasFillCompanion(color: Rgb): GeometryCompanion {
  const pixel = Uint8Array.of(color[0], color[1], color[2], 255);
  let layer: ReturnType<typeof createRasterLayer> | null = null;
  const remove = () => { if (layer) useEditorStore.getState().resourceBridge?.disposeLayer(layer.id); };
  const install = () => {
    if (!layer) return;
    remove();
    if (useEditorStore.getState().resourceBridge?.installLayerPixelsChecked?.(layer, 1, 1, pixel) !== true) {
      throw new Error('The canvas fill could not be installed.');
    }
  };
  return {
    attach: (after) => {
      layer = createRasterLayer({ height: after.height, locked: true, name: CANVAS_FILL_LAYER_NAME, sourceSize: { h: 1, w: 1 }, width: after.width });
      install();
      return { ...insertLayer(after, layer, 0), activeLayerId: after.activeLayerId, revision: after.revision };
    },
    discard: () => {
      if (!useEditorStore.getState().document?.layers.some((entry) => entry.id === layer?.id)) remove();
    },
    install,
    remove,
  };
}

/**
 * The same store, whose completed geometry command also replays the companion. Compensation mirrors it: a Redo that
 * fails takes the pixels out again, and an Undo that fails puts them back.
 */
export function withGeometryCompanion(state: EditorState, companion: GeometryCompanion | undefined): EditorState {
  if (!companion) return state;
  return {
    ...state,
    commitCompletedDocumentResourceCommand: (label, before, after, redo, undo, backupIds, memoryBytes, options) => {
      const recovery = options?.resourceReplayRecovery;
      return state.commitCompletedDocumentResourceCommand(label, before, after,
        () => { redo(); companion.install(); },
        () => { undo(); companion.remove(); },
        backupIds, memoryBytes,
        recovery && options ? {
          ...options,
          resourceReplayRecovery: {
            ...recovery,
            compensateRedo: () => { companion.remove(); recovery.compensateRedo(); },
            compensateUndo: () => { recovery.compensateUndo(); companion.install(); },
          },
        } : options);
    },
  };
}
