import { findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { Document } from '@/model/Document';
import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import { MAX_RAW_TEXTURE_SNAPSHOT_BYTES } from '@/engine/gl/rawTextureSnapshot';

import type { LayerResourceBridge, useEditorStore } from './editorStore';

type EditorState = ReturnType<typeof useEditorStore.getState>;

type TextSourceHistoryOptions = {
  layer: Layer;
  beforeId: string;
  plannedLayer?: Layer;
  getState: () => EditorState;
  render: (layer: Layer, width: number, height: number) => Uint8Array;
  renderCurrent: (layer: Layer) => void;
  admit: (retainedBytes: number, workingBytesPerPixel: number, workingBytes?: number) => boolean;
  onResourceEntry?: () => void;
  onCleanupFailure: () => void;
};

/** Keeps the imported native source for Undo and the first rendered result for Redo. */
export function createTextSourceHistory(options: TextSourceHistoryOptions) {
  const { layer, beforeId, getState } = options;
  const initialOwner = getState();
  const initialBridge = initialOwner.resourceBridge;
  const size = layerSourceSize(layer);
  const plannedSize = options.plannedLayer ? layerSourceSize(options.plannedLayer) : size;
  const grows = plannedSize.w !== size.w || plannedSize.h !== size.h;
  const oldArea = size.w * size.h;
  const newArea = plannedSize.w * plannedSize.h;
  const memoryBytes = initialBridge ? grows ? 16 * (oldArea + newArea) : oldArea * 12 : undefined;
  let beforeSnapshot: LayerResourceSnapshot | null = null;
  let afterSnapshot: LayerResourceSnapshot | null = null;
  const admissionError = new Error('Text history exceeds available memory.');
  let retained = false;
  let afterPixels: Uint8Array | null = null;

  const ownerFor = (expected: Document, requireInitial: boolean) => {
    const state = getState();
    const current = findLayerById(state.document?.layers, layer.id);
    const expectedLayer = findLayerById(expected.layers, layer.id);
    const bridge = state.resourceBridge;
    if (!state.document || state.document.id !== expected.id || !current?.text || current.text !== expectedLayer?.text || !bridge
      || (!grows && ((requireInitial && !bridge.copyLayerChecked) || !bridge.restoreLayerChecked
        || (!bridge.replaceLayerPixelsChecked && !bridge.installLayerPixelsChecked)))
      || (grows && (!bridge.captureLayerResourceSnapshot || !bridge.restoreLayerResourceSnapshotChecked || !bridge.installLayerPixelsChecked))
      || (grows && current !== expectedLayer)) {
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
    const captureSnapshot = bridge.captureLayerResourceSnapshot;
    const restoreSnapshot = bridge.restoreLayerResourceSnapshotChecked;
    const maxTextureSize = bridge.maxTextureSize;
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
        || bridge.captureLayerResourceSnapshot !== captureSnapshot || bridge.restoreLayerResourceSnapshotChecked !== restoreSnapshot
        || bridge.maxTextureSize !== maxTextureSize
        || findLayerById(latest.document?.layers, layer.id) !== current || current.text !== expectedLayer?.text) {
        throw new Error('Text source history lost its resource owner.');
      }
    };
    return { bridge, copy, restore, replace, install, captureSnapshot, restoreSnapshot, maxTextureSize, assertOwner };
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
      if (owner.restore?.call(owner.bridge, stageId, layer.id) !== true) {
        throw new Error('Text pixels could not be installed atomically.');
      }
    } finally {
      disposeBackup(owner.bridge, stageId);
    }
  };

  const verifySnapshot = (snapshot: LayerResourceSnapshot | null, id: string, width: number, height: number) => {
    if (!snapshot || snapshot.id !== id || snapshot.mask !== null || snapshot.source.role !== 'resource-color'
      || snapshot.source.width !== width || snapshot.source.height !== height
      || (snapshot.source.storage !== 'rgba16f-float32' && snapshot.source.storage !== 'rgba8')) {
      throw new Error('Text source snapshot could not be verified.');
    }
    return snapshot;
  };
  const redoGrowth = (before: Document, after: Document) => {
    const owner = ownerFor(before, !retained);
    const next = findLayerById(after.layers, layer.id);
    if (!next?.text || !owner.captureSnapshot || !owner.restoreSnapshot || !owner.install
      || !Number.isSafeInteger(owner.maxTextureSize) || plannedSize.w > owner.maxTextureSize! || plannedSize.h > owner.maxTextureSize!
      || oldArea * 16 > MAX_RAW_TEXTURE_SNAPSHOT_BYTES || newArea * 16 > MAX_RAW_TEXTURE_SNAPSHOT_BYTES) {
      throw new Error('Text source growth is unavailable.');
    }
    const working = retained ? 24 * (oldArea + newArea) : 24 * oldArea + 64 * newArea;
    if (!Number.isSafeInteger(working) || !Number.isSafeInteger(memoryBytes) || !options.admit(retained ? 0 : memoryBytes!, 0, working)) throw admissionError;
    owner.assertOwner();
    if (retained) {
      if (!afterSnapshot) throw new Error('Text source snapshot has been retired.');
      owner.restoreSnapshot.call(owner.bridge, afterSnapshot, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
      owner.assertOwner();
      return;
    }
    const stageId = `${beforeId}-stage`;
    let stageEntered = false;
    let installed = false;
    try {
      try {
        beforeSnapshot = verifySnapshot(owner.captureSnapshot.call(owner.bridge, layer.id, MAX_RAW_TEXTURE_SNAPSHOT_BYTES), layer.id, size.w, size.h);
        owner.assertOwner();
        const pixels = options.render(next, plannedSize.w, plannedSize.h);
        if (pixels.byteLength !== newArea * 4) throw new Error('Text pixels do not match the planned source.');
        owner.assertOwner();
        stageEntered = true;
        if (!owner.install.call(owner.bridge, { ...next, id: stageId }, plannedSize.w, plannedSize.h, pixels)) throw new Error('Text source could not be staged.');
        owner.assertOwner();
        const stage = verifySnapshot(owner.captureSnapshot.call(owner.bridge, stageId, MAX_RAW_TEXTURE_SNAPSHOT_BYTES), stageId, plannedSize.w, plannedSize.h);
        afterSnapshot = { ...stage, id: layer.id };
        owner.assertOwner();
        options.onResourceEntry?.();
        owner.restoreSnapshot.call(owner.bridge, afterSnapshot, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
        installed = true;
        owner.assertOwner();
      } finally {
        if (stageEntered) disposeBackup(owner.bridge, stageId);
      }
      owner.assertOwner();
      retained = true;
    } catch (error) {
      if (installed && beforeSnapshot) {
        try { owner.assertOwner(); owner.restoreSnapshot.call(owner.bridge, beforeSnapshot, MAX_RAW_TEXTURE_SNAPSHOT_BYTES); } catch { options.onCleanupFailure(); }
      }
      beforeSnapshot = null;
      afterSnapshot = null;
      throw error;
    }
  };

  return {
    memoryBytes,
    usesGpuBackup: !grows,
    isAdmissionError: (error: unknown) => error === admissionError,
    redo(before: Document, after: Document) {
      if (grows) {
        if (!initialBridge) throw new Error('Text source growth is unavailable.');
        redoGrowth(before, after);
        return;
      }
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
      if (!options.admit(retained ? 0 : memoryBytes!, 0, oldArea * workingBytes)) {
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
      if (grows && initialBridge) {
        const owner = ownerFor(after, false);
        if (!retained || !beforeSnapshot || !owner.restoreSnapshot) throw new Error('Text source snapshot is unavailable.');
        const working = 24 * (oldArea + newArea);
        if (!Number.isSafeInteger(working) || !options.admit(0, 0, working)) throw admissionError;
        owner.assertOwner();
        owner.restoreSnapshot.call(owner.bridge, beforeSnapshot, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
        owner.assertOwner();
        return;
      }
      if (!initialBridge) {
        const previousLayer = findLayerById(before.layers, layer.id);
        if (previousLayer?.text) options.renderCurrent(previousLayer);
        return;
      }
      const owner = ownerFor(after, false);
      if (!options.admit(0, 0, oldArea * 40)) throw new Error('Text history exceeds available memory.');
      owner.assertOwner();
      if (!retained || owner.restore?.call(owner.bridge, beforeId, layer.id) !== true) {
        throw new Error('Text source could not be restored exactly.');
      }
      owner.assertOwner();
    },
    retire() {
      beforeSnapshot = null;
      afterSnapshot = null;
      afterPixels = null;
    },
  };
}
