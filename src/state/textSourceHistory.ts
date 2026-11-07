import { findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { Document } from '@/model/Document';

import type { LayerResourceBridge, useEditorStore } from './editorStore';

type EditorState = ReturnType<typeof useEditorStore.getState>;

type TextSourceHistoryOptions = {
  layer: Layer;
  beforeId: string;
  getState: () => EditorState;
  render: (layer: Layer, width: number, height: number) => Uint8Array;
  renderCurrent: (layer: Layer) => void;
  admit: (retainedBytes: number, workingBytesPerPixel: number) => boolean;
  onResourceEntry?: () => void;
  onCleanupFailure: () => void;
};

/** Keeps the imported native source for Undo and the first rendered result for Redo. */
export function createTextSourceHistory(options: TextSourceHistoryOptions) {
  const { layer, beforeId, getState } = options;
  const initialOwner = getState();
  const initialBridge = initialOwner.resourceBridge;
  const size = layerSourceSize(layer);
  const memoryBytes = initialBridge ? size.w * size.h * 12 : undefined;
  const admissionError = new Error('Text history exceeds available memory.');
  let retained = false;
  let afterPixels: Uint8Array | null = null;

  const ownerFor = (expected: Document, requireInitial: boolean) => {
    const state = getState();
    const current = findLayerById(state.document?.layers, layer.id);
    const expectedLayer = findLayerById(expected.layers, layer.id);
    const bridge = state.resourceBridge;
    if (!state.document || state.document.id !== expected.id || !current?.text || current.text !== expectedLayer?.text || !bridge
      || (requireInitial && !bridge.copyLayerChecked) || !bridge.restoreLayerChecked
      || (!bridge.replaceLayerPixelsChecked && !bridge.installLayerPixelsChecked)) {
      throw new Error('Text source history owner is unavailable.');
    }
    if (requireInitial && (state.document !== initialOwner.document
      || state.documentReplacementEpoch !== initialOwner.documentReplacementEpoch
      || state.history !== initialOwner.history || bridge !== initialBridge
      || state.activeLayerId !== initialOwner.activeLayerId || state.selectedLayerIds !== initialOwner.selectedLayerIds
      || state.activeEditTarget !== initialOwner.activeEditTarget)) {
      throw new Error('Text source history lost its admitted owner.');
    }
    const copy = bridge.copyLayerChecked;
    const restore = bridge.restoreLayerChecked;
    const replace = bridge.replaceLayerPixelsChecked;
    const install = bridge.installLayerPixelsChecked;
    const revision = state.document.revision;
    const locked = current.locked;
    const assertOwner = () => {
      const latest = getState();
      if (latest.document !== state.document || latest.document?.revision !== revision
        || current.locked !== locked || latest.documentReplacementEpoch !== state.documentReplacementEpoch
        || latest.history !== state.history || latest.activeLayerId !== state.activeLayerId
        || latest.selectedLayerIds !== state.selectedLayerIds || latest.activeEditTarget !== state.activeEditTarget
        || latest.resourceBridge !== bridge || bridge.copyLayerChecked !== copy || bridge.restoreLayerChecked !== restore
        || bridge.replaceLayerPixelsChecked !== replace || bridge.installLayerPixelsChecked !== install
        || findLayerById(latest.document?.layers, layer.id) !== current || current.text !== expectedLayer?.text) {
        throw new Error('Text source history lost its resource owner.');
      }
    };
    return { bridge, copy, restore, replace, install, assertOwner };
  };

  const disposeBackup = (bridge: LayerResourceBridge, id: string) => {
    try { bridge.disposeBackup(id); } catch { options.onCleanupFailure(); }
  };
  const installAfter = (owner: ReturnType<typeof ownerFor>, nextLayer: Layer, pixels: Uint8Array) => {
    if (owner.replace) {
      if (owner.replace.call(owner.bridge, nextLayer, size.w, size.h, pixels) !== true) {
        throw new Error('Text pixels could not be installed atomically.');
      }
      return;
    }
    const stageId = `${beforeId}-stage`;
    try {
      if (owner.install?.call(owner.bridge, { ...nextLayer, id: stageId }, size.w, size.h, pixels) !== true) {
        throw new Error('Text pixels could not be staged atomically.');
      }
      owner.assertOwner();
      if (owner.restore.call(owner.bridge, stageId, layer.id) !== true) {
        throw new Error('Text pixels could not be installed atomically.');
      }
    } finally {
      disposeBackup(owner.bridge, stageId);
    }
  };

  return {
    memoryBytes,
    isAdmissionError: (error: unknown) => error === admissionError,
    redo(before: Document, after: Document) {
      if (!initialBridge) {
        const nextLayer = findLayerById(after.layers, layer.id);
        if (nextLayer?.text) options.renderCurrent(nextLayer);
        return;
      }
      const owner = ownerFor(before, !retained);
      const nextLayer = findLayerById(after.layers, layer.id);
      if (!nextLayer?.text) throw new Error('Text history target is unavailable.');
      const nextSize = layerSourceSize(nextLayer);
      if (nextSize.w !== size.w || nextSize.h !== size.h) throw new Error('Text source dimensions changed.');
      const workingBytes = retained ? (owner.replace ? 24 : 64) : (owner.replace ? 84 : 124);
      if (!options.admit(retained ? 0 : memoryBytes!, workingBytes)) {
        throw admissionError;
      }
      owner.assertOwner();
      if (retained) {
        if (!afterPixels) throw new Error('Text history pixels have been retired.');
        installAfter(owner, nextLayer, afterPixels);
        owner.assertOwner();
        return;
      }
      try {
        if (owner.copy?.call(owner.bridge, layer.id, beforeId) !== true) throw new Error('Text source could not be retained exactly.');
        owner.assertOwner();
        const rendered = options.render(nextLayer, size.w, size.h);
        if (rendered.byteLength !== size.w * size.h * 4) throw new Error('Text pixels do not match the source size.');
        afterPixels = rendered.slice();
        owner.assertOwner();
        options.onResourceEntry?.();
        installAfter(owner, nextLayer, afterPixels);
        owner.assertOwner();
        retained = true;
      } catch (error) {
        afterPixels = null;
        disposeBackup(owner.bridge, beforeId);
        throw error;
      }
    },
    undo(before: Document, after: Document) {
      if (!initialBridge) {
        const previousLayer = findLayerById(before.layers, layer.id);
        if (previousLayer?.text) options.renderCurrent(previousLayer);
        return;
      }
      const owner = ownerFor(after, false);
      if (!options.admit(0, 40)) throw new Error('Text history exceeds available memory.');
      owner.assertOwner();
      if (!retained || owner.restore.call(owner.bridge, beforeId, layer.id) !== true) {
        throw new Error('Text source could not be restored exactly.');
      }
      owner.assertOwner();
    },
    retire() {
      afterPixels = null;
    },
  };
}
