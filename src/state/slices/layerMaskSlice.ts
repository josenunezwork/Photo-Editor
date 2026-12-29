import type { DrawableKind } from '@/engine/Compositor';
import { layerMaskApplyDisabledReason, layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { documentSelectionToSource, sourceSelectionToDocument } from '@/lib/layer/layerTransform';
import { maskGeometry, type MaskProperties } from '@/lib/layer/maskProperties';
import { updateLayer, type Document } from '@/model/Document';
import type { ShapeLayerGrowth } from '@/lib/vector/shapeSourcePlan';
import type { MaskFill } from '@/model/EditorValueTypes';
import { activeLayerOf, createId, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
import type { Command } from '@/state/history';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { normalizeSelectedLayerIds } from '@/state/layerStateHelpers';
import { createPutLayerBehind, type InFrontCoverage } from './putLayerBehind';
import type { MaskOrigin } from '@/state/maskOrigins';
import { rasterizedShapeReplay } from '@/state/vectorSourceHistory';

/** Raw top-down mask coverage and the effective pose it occupied on its source layer. */
export interface LayerMaskClipboardRaw {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
  readonly offset: { readonly x: number; readonly y: number };
  readonly size: { readonly w: number; readonly h: number };
  readonly rotation: number;
  readonly quad?: Layer['quad'];
}

/** A copied mask: document-space coverage plus the properties and optional exact source plane that travel with it. */
export interface LayerMaskClipboard {
  selection: Selection;
  properties: Layer['maskProperties'];
  enabled: boolean;
  raw?: LayerMaskClipboardRaw;
}

declare const maskPropertiesDraftToken: unique symbol;
export type MaskPropertiesDraftToken = Readonly<{ [maskPropertiesDraftToken]: true }>;
export type MaskPropertiesDraftBeginResult =
  | Readonly<{ status: 'started'; token: MaskPropertiesDraftToken }>
  | Readonly<{ status: 'refused' }>;
export type MaskPropertiesDraftResult = Readonly<{
  status: 'previewed' | 'committed' | 'cancelled' | 'unchanged' | 'conflict' | 'refused';
  undoReady?: boolean;
}>;

type MaskEditTarget = { kind: DrawableKind; layerId: string } | null;

export interface LayerMaskSliceState {
  document: Document | null;
  documentReplacementEpoch: number;
  resourceBridge: LayerResourceBridge | null;
  activeEditTarget: MaskEditTarget;
  selectedLayerIds: string[];
  droppedSelection: { readonly documentId: string; readonly selection: Selection } | null;
  maskClipboard: LayerMaskClipboard | null;
}

export interface LayerMaskSlice {
  maskClipboard: LayerMaskClipboard | null;
  /** On the active layer, or on `layerId`, which the step then makes active and its Undo leaves again. */
  addLayerMask: (fill: MaskFill, layerId?: string) => void;
  deleteLayerMask: (layerId: string) => void;
  toggleLayerMaskEnabled: (layerId: string) => void;
  applyLayerMask: (layerId: string) => void;
  setLayerMaskProperties: (layerId: string, properties: MaskProperties) => void;
  beginMaskPropertiesDraft: (layerId: string) => MaskPropertiesDraftBeginResult;
  previewMaskPropertiesDraft: (token: MaskPropertiesDraftToken, properties: MaskProperties) => MaskPropertiesDraftResult;
  commitMaskPropertiesDraft: (token: MaskPropertiesDraftToken) => MaskPropertiesDraftResult;
  cancelMaskPropertiesDraft: (token: MaskPropertiesDraftToken) => MaskPropertiesDraftResult;
  toggleLayerMaskLinked: (layerId: string) => void;
  copyLayerMaskToClipboard: (sourceId: string) => void;
  pasteLayerMask: (targetId: string, snapshot?: LayerMaskClipboard) => void;
  copyLayerMask: (sourceId: string, targetId: string) => void;
  /** Lets what the coverage shows stand in front of the layer, wherever that is moved. False when nothing changed. */
  putLayerBehind: (layerId: string, inFront: InFrontCoverage) => boolean;
}

type SetState = (partial: Partial<Pick<LayerMaskSliceState, 'activeEditTarget' | 'maskClipboard' | 'selectedLayerIds'>>) => void;

export interface LayerMaskSlicePorts<State extends LayerMaskSliceState & Pick<LayerMaskSlice, 'pasteLayerMask'>> {
  set: SetState;
  get: () => State;
  /**
   * Settles an in-flight asynchronous stroke commit. An action that builds its after-state
   * from a document it read itself calls this BEFORE that read: the store's command core
   * settles the stroke too, but by then a snapshot taken here would already predate it.
   */
  settlePendingStroke: () => void;
  /** The store's history-commit core: `runDocumentCommand`'s first six parameters, positionally. */
  commitDocumentChange: (
    label: string,
    buildNext: (document: Document) => Document,
    resourceDo?: (before: Document, after: Document) => void,
    resourceUndo?: (before: Document, after: Document) => void,
    backupIds?: string[],
    memoryBytes?: number,
  ) => void;
  /** Runs and records a command whose do/undo publish their documents through `publishCommandDocument`. */
  executeCommand: (command: Command, options?: Readonly<{ maskOrigin?: MaskOrigin }>) => void;
  /** The only way a command's do/undo may install a document (`setDocumentFromCommand`). */
  publishCommandDocument: (document: Document) => void;
  /** Refuses, with the store's one-shot warning, a change that would exceed the document byte budget. */
  admitDocumentGrowthOrWarn: (before: Document, after: Document) => boolean;
  /** A shape's layer may end where the shape does while its blur goes on: a new mask needs room for all that shows. */
  roomForMask: (document: Document, layer: Layer) => ShapeLayerGrowth | null;
  /** Store-owned transient draft lifecycle for live mask-property preview before one History commit. */
  maskPropertiesDraft: {
    begin: (layerId: string) => MaskPropertiesDraftBeginResult;
    preview: (
      token: MaskPropertiesDraftToken,
      applyPreview: (document: Document, layerId: string) => Document,
    ) => MaskPropertiesDraftResult;
    commit: (
      token: MaskPropertiesDraftToken,
      planCommit: (before: Document, after: Document, layerId: string) => { label: string } | null,
    ) => MaskPropertiesDraftResult;
    cancel: (token: MaskPropertiesDraftToken) => MaskPropertiesDraftResult;
  };
}

/** The History label for the mask eye: names the state it moves to, from the state it is in. */
export function layerMaskToggleLabel(maskEnabled: boolean): 'Disable layer mask' | 'Enable layer mask' {
  return maskEnabled ? 'Disable layer mask' : 'Enable layer mask';
}

/** The History label for a mask property edit: the one property changed, or the general form. */
function layerMaskPropertiesLabel(properties: MaskProperties): string {
  const keys = Object.keys(properties).filter((key) => properties[key as keyof MaskProperties] !== undefined);
  if (keys.length === 1 && keys[0] === 'feather') return 'Feather layer mask';
  if (keys.length === 1 && keys[0] === 'density') return 'Layer mask density';
  if (keys.length === 1 && keys[0] === 'inverted') return 'Invert layer mask';
  return 'Change layer mask';
}

function maskPropertiesSignature(props: MaskProperties | undefined): string {
  return JSON.stringify({
    feather: props?.feather ?? 0,
    density: props?.density ?? 1,
    inverted: props?.inverted ?? false,
  });
}

function applyMaskPropertiesToLayer(layer: Layer, properties: MaskProperties): Layer {
  if (!layer.hasMask) return layer;
  const next = { ...layer.maskProperties, ...properties };
  if (next.feather !== undefined) next.feather = Number.isFinite(next.feather) ? Math.max(0, Math.min(1000, next.feather)) : 0;
  if (next.density !== undefined) next.density = Number.isFinite(next.density) ? Math.max(0, Math.min(1, next.density)) : 1;
  return maskPropertiesSignature(next) === maskPropertiesSignature(layer.maskProperties) ? layer : { ...layer, maskProperties: next };
}

function maskPropertiesDiffLabel(before: MaskProperties | undefined, after: MaskProperties | undefined): string {
  const changed: MaskProperties = {};
  if ((before?.feather ?? 0) !== (after?.feather ?? 0)) changed.feather = after?.feather ?? 0;
  if ((before?.density ?? 1) !== (after?.density ?? 1)) changed.density = after?.density ?? 1;
  if ((before?.inverted ?? false) !== (after?.inverted ?? false)) changed.inverted = after?.inverted ?? false;
  return layerMaskPropertiesLabel(changed);
}

/** Extracts normalized coverage (0..1) from an RGBA8 mask readback (coverage in red). */
function maskCoverageFromPixels(pixels: { width: number; height: number; data: ArrayLike<number> }): Float32Array {
  const data = new Float32Array(pixels.width * pixels.height);
  for (let i = 0; i < data.length; i += 1) data[i] = (pixels.data[i * 4] ?? 0) / 255;
  return data;
}

function cloneQuad(quad: Layer['quad']): Layer['quad'] {
  if (!quad) return undefined;
  return {
    corners: [
      { x: quad.corners[0].x, y: quad.corners[0].y },
      { x: quad.corners[1].x, y: quad.corners[1].y },
      { x: quad.corners[2].x, y: quad.corners[2].y },
      { x: quad.corners[3].x, y: quad.corners[3].y },
    ],
  };
}

function sameQuad(left: Layer['quad'], right: Layer['quad']): boolean {
  if (!left && !right) return true;
  if (!left || !right) return false;
  for (let i = 0; i < 4; i += 1) {
    if (left.corners[i]!.x !== right.corners[i]!.x || left.corners[i]!.y !== right.corners[i]!.y) return false;
  }
  return true;
}

function sameMaskPose(raw: LayerMaskClipboardRaw, target: Layer): boolean {
  const targetSource = layerSourceSize(target);
  return raw.width > 0
    && raw.height > 0
    && raw.width === targetSource.w
    && raw.height === targetSource.h
    && raw.data instanceof Float32Array
    && raw.data.length === raw.width * raw.height
    && raw.offset.x === target.offset.x
    && raw.offset.y === target.offset.y
    && raw.size.w === target.size.w
    && raw.size.h === target.size.h
    && raw.rotation === target.rotation
    && sameQuad(raw.quad, target.quad);
}

export function createLayerMaskSlice<State extends LayerMaskSliceState & Pick<LayerMaskSlice, 'pasteLayerMask'>>(
  ports: LayerMaskSlicePorts<State>,
): LayerMaskSlice {
  const { set, get, settlePendingStroke, commitDocumentChange, executeCommand, publishCommandDocument, admitDocumentGrowthOrWarn, roomForMask, maskPropertiesDraft } = ports;

  /** Reads a layer's mask as a clipboard entry, or null when the document or bridge moved meanwhile. */
  const readMaskSnapshot = (sourceId: string): LayerMaskClipboard | null => {
    const before = get().document;
    const source = findLayerById(before?.layers, sourceId);
    const bridge = get().resourceBridge;
    if (!before || !source?.hasMask || !bridge?.readMaskPixels) return null;
    const pixels = bridge.readMaskPixels(source);
    if (!pixels) return null;
    const coverage = maskCoverageFromPixels(pixels);
    const pose = maskGeometry(source);
    const selection = sourceSelectionToDocument(createSelectionFromMask(pixels.width, pixels.height, coverage), pose, before);
    if (get().document !== before || get().resourceBridge !== bridge) return null;

    const sourceSize = layerSourceSize(source);
    const raw: LayerMaskClipboardRaw | undefined =
      pixels.width > 0 && pixels.height > 0 && pixels.width === sourceSize.w && pixels.height === sourceSize.h
        ? {
            width: pixels.width,
            height: pixels.height,
            data: coverage,
            offset: { x: pose.offset.x, y: pose.offset.y },
            size: { w: pose.size.w, h: pose.size.h },
            rotation: pose.rotation,
            ...(pose.quad ? { quad: cloneQuad(pose.quad) } : {}),
          }
        : undefined;

    return {
      selection,
      properties: source.maskProperties ? { ...source.maskProperties, offset: undefined } : undefined,
      enabled: source.maskEnabled,
      ...(raw ? { raw } : {}),
    };
  };

  /** True when a lock on the layer or a group it sits in refuses mask edits. */
  const maskEditLocked = (document: Document | null, layerId: string): boolean =>
    Boolean(document && layerMaskEditLockedReason(document, findLayerById(document.layers, layerId)));

  return {
    maskClipboard: null,
    putLayerBehind: createPutLayerBehind({ admitDocumentGrowthOrWarn, commitDocumentChange, get, settlePendingStroke }),
    addLayerMask: (fill, layerId) => {
      settlePendingStroke();
      const before = get().document;
      const layer = layerId === undefined ? activeLayerOf(before) : findLayerById(before?.layers, layerId);
      const beforeTarget = get().activeEditTarget;

      if (!before || !layer || layer.hasMask || maskEditLocked(before, layer.id) || !get().resourceBridge) {
        return;
      }

      const beforeSelectedLayerIds = normalizeSelectedLayerIds(before, get().selectedLayerIds);

      if ((fill === 'selection' || fill === 'selection-inverted') && !before.selection?.bounds) {
        return;
      }

      const fillValue = fill === 'black' ? 0 : 1;
      const growth = roomForMask(before, layer);
      const owner = growth?.layer ?? layer;
      const room = growth && rasterizedShapeReplay(() => get().resourceBridge, layer, growth);
      const masked = updateLayer(before, layer.id, () => ({
        ...owner,
        hasMask: true,
        maskEnabled: true,
        maskLinked: true,
        maskProperties: undefined,
      }));
      // The mask takes the selection, as a new adjustment layer does: left live it would stop every stroke that
      // mends the mask at the very edge being mended. Reselect brings it back.
      const taken = fill === 'selection' || fill === 'selection-inverted' ? before.selection : null;
      const after = { ...masked, activeLayerId: layer.id, ...(taken ? { selection: null } : {}) };
      const afterSelectedLayerIds = layer.id === before.activeLayerId ? beforeSelectedLayerIds : [layer.id];
      const label = fill === 'black' ? 'Add black mask' : fill === 'selection' ? 'Add mask from selection' : fill === 'selection-inverted' ? 'Hide selection with mask' : 'Add white mask';

      // A mask retains 4 B/px beside its owner; admit before createMask allocates it.
      if (!admitDocumentGrowthOrWarn(before, after)) {
        return;
      }

      // Capture exact selection bytes once from the reviewed source document.
      // Each history invocation deliberately resolves its bridge afresh so a
      // post-context-restore bridge owns redo/undo rather than a stale GL host.
      const sourceSelection = (fill === 'selection' || fill === 'selection-inverted') && before.selection
        ? documentSelectionToSource(before.selection, owner)
        : null;
      if (sourceSelection && fill === 'selection-inverted') {
        for (let index = 0; index < sourceSelection.data.length; index += 1) sourceSelection.data[index] = 1 - sourceSelection.data[index]!;
      }
      const releaseCreatedMask = (bridge: LayerResourceBridge): void => {
        if (layer.type === 'raster') bridge.deleteMask(layer.id);
        else bridge.disposeLayer(layer.id);
      };
      const createMaskOnLiveBridge = (): void => {
        const bridge = get().resourceBridge;
        if (!bridge) throw new Error('The canvas backing store is unavailable for layer-mask history.');
        // Set this before allocation: a bridge may allocate then throw while
        // uploading, and its resource must still be released fail-closed.
        let allocationAttempted = false;
        room?.redo();
        try {
          allocationAttempted = true;
          bridge.createMask(owner, fillValue);
          if (get().resourceBridge !== bridge) throw new Error('The canvas backing store changed while creating the mask.');
          if (sourceSelection) (bridge.uploadMaskTopDown ?? bridge.uploadMask)(layer.id, sourceSelection.width, sourceSelection.height, sourceSelection.data);
          if (get().resourceBridge !== bridge) throw new Error('The canvas backing store changed while uploading the mask.');
        } catch (error) {
          if (allocationAttempted) {
            try { releaseCreatedMask(bridge); } catch { /* Preserve the allocation/upload failure. */ }
            try { room?.undo(); } catch { /* Preserve it here too. */ }
          }
          throw error;
        }
      };
      const removeMaskOnLiveBridge = (): void => {
        const bridge = get().resourceBridge;
        if (!bridge) throw new Error('The canvas backing store is unavailable for layer-mask history.');
        releaseCreatedMask(bridge);
        room?.undo();
        if (get().resourceBridge !== bridge) throw new Error('The canvas backing store changed while removing the mask.');
      };

      executeCommand({
        label,
        do: () => {
          createMaskOnLiveBridge();
          publishCommandDocument(after);
          set({
            activeEditTarget: { kind: 'mask', layerId: layer.id }, selectedLayerIds: afterSelectedLayerIds,
            ...(taken ? { droppedSelection: { documentId: before.id, selection: taken } } : {}),
          });
        },
        undo: () => {
          removeMaskOnLiveBridge();
          publishCommandDocument(before);
          set({ activeEditTarget: beforeTarget, selectedLayerIds: beforeSelectedLayerIds });
        },
      }, fill === 'selection' ? { maskOrigin: { layerId: layer.id, before, fromSelection: true } } : undefined);
    },
    deleteLayerMask: (layerId) => {
      const document = get().document;
      const layer = findLayerById(document?.layers, layerId) ?? null;

      if (!layer?.hasMask || maskEditLocked(document, layerId) || !get().resourceBridge) {
        return;
      }

      const maskBackup = createId('delete-mask-backup');
      let backupCaptured = false;

      commitDocumentChange(
        'Delete layer mask',
        (current) => updateLayer(current, layerId, (currentLayer) => ({
          ...currentLayer,
          hasMask: false,
          maskEnabled: true,
          maskLinked: true,
          maskProperties: undefined,
        })),
        () => {
          const bridge = get().resourceBridge;
          if (!bridge) throw new Error('The canvas backing store is unavailable for mask history.');
          const newlyCaptured: string[] = [];

          try {
            if (!backupCaptured) {
              newlyCaptured.push(maskBackup);
              bridge.copyMask(layerId, maskBackup);
            }

            bridge.deleteMask(layerId);
            backupCaptured = true;
          } catch (error) {
            for (const id of newlyCaptured) {
              try {
                bridge.disposeBackup(id);
              } catch {
                /* Preserve the mask deletion failure. */
              }
            }
            throw error;
          }
        },
        () => {
          const bridge = get().resourceBridge;
          if (!bridge) throw new Error('The canvas backing store is unavailable for mask history.');
          bridge.restoreMask(maskBackup, layerId);
        },
        [maskBackup],
        // Billed at 8 B/px although `Compositor.copyMaskTexture` now allocates
        // the backup as RGBA8 (4 B/px) through
        // `ResourceManager.createMaskBackupTexture`. The figure matches the
        // three sibling retained-texture bills — Delete layer, Layer crop, Apply
        // layer mask — and `documentStats.RGBA16F_BYTES_PER_PIXEL`; over-billing
        // is the safe direction for a trim/admission budget.
        layerSourceSize(layer).w * layerSourceSize(layer).h * 8,
      );
    },
    toggleLayerMaskEnabled: (layerId) => {
      const document = get().document;
      const layer = findLayerById(document?.layers, layerId) ?? null;

      if (!layer?.hasMask || maskEditLocked(document, layerId)) {
        return;
      }

      commitDocumentChange(layerMaskToggleLabel(layer.maskEnabled), (document) =>
        updateLayer(document, layerId, (layer) => ({ ...layer, maskEnabled: !layer.maskEnabled })),
      );
    },
    applyLayerMask: (layerId) => {
      const { document, documentReplacementEpoch, resourceBridge } = get();
      const layer = findLayerById(document?.layers, layerId);

      if (!layer || layerMaskApplyDisabledReason(layer) || maskEditLocked(document, layerId) || !resourceBridge) {
        return;
      }

      const backupId = createId('mask-apply-backup');
      const maskBackupId = createId('mask-apply-coverage-backup');
      let hasBackup = false;

      commitDocumentChange(
        'Apply layer mask',
        (currentDocument) => {
          // Settling a pending stroke can publish a new document before Apply builds its command.
          if (get().documentReplacementEpoch !== documentReplacementEpoch
            || layerMaskApplyDisabledReason(findLayerById(currentDocument.layers, layerId))) {
            return currentDocument;
          }
          return updateLayer(currentDocument, layerId, (current) => ({
            ...current,
            hasMask: false,
            maskEnabled: true,
            maskLinked: true,
            maskProperties: undefined,
          }));
        },
        () => {
          const bridge = get().resourceBridge;
          if (!bridge) throw new Error('The canvas backing store is unavailable for mask history.');
          const newlyCaptured: string[] = [];

          try {
            if (!hasBackup) {
              newlyCaptured.push(backupId);
              bridge.copyLayer(layerId, backupId);
              newlyCaptured.push(maskBackupId);
              bridge.copyMask(layerId, maskBackupId);
            }

            bridge.applyMask(layerId);
            hasBackup = true;
          } catch (error) {
            for (const id of newlyCaptured) {
              try {
                bridge.disposeBackup(id);
              } catch {
                /* Preserve the mask apply failure. */
              }
            }
            throw error;
          }
        },
        () => { const live = get().resourceBridge; if (!live) throw new Error('The canvas backing store is unavailable for mask history.'); /* The mask first: if its copy is not there, the layer must stay as the document says. */ live.restoreMask(maskBackupId, layerId); live.restoreLayer(backupId, layerId); },
        [backupId, maskBackupId],
        layerSourceSize(layer).w * layerSourceSize(layer).h * 16,
      );
    },
    setLayerMaskProperties: (layerId, properties) => {
      if (maskEditLocked(get().document, layerId)) return;
      commitDocumentChange(layerMaskPropertiesLabel(properties), document => updateLayer(document, layerId, layer =>
        applyMaskPropertiesToLayer(layer, properties)));
    },
    beginMaskPropertiesDraft: (layerId) => maskEditLocked(get().document, layerId) ? { status: 'refused' } : maskPropertiesDraft.begin(layerId),
    previewMaskPropertiesDraft: (token, properties) => {
      if ((properties.feather !== undefined && !Number.isFinite(properties.feather))
        || (properties.density !== undefined && !Number.isFinite(properties.density))) {
        return { status: 'refused' };
      }
      return maskPropertiesDraft.preview(token, (document, layerId) =>
        updateLayer(document, layerId, layer => applyMaskPropertiesToLayer(layer, properties)));
    },
    commitMaskPropertiesDraft: (token) => maskPropertiesDraft.commit(token, (before, after, layerId) => {
      const beforeLayer = findLayerById(before.layers, layerId);
      const afterLayer = findLayerById(after.layers, layerId);
      if (!beforeLayer?.hasMask || !afterLayer?.hasMask) return null;
      if (maskPropertiesSignature(beforeLayer.maskProperties) === maskPropertiesSignature(afterLayer.maskProperties)) return null;
      return { label: maskPropertiesDiffLabel(beforeLayer.maskProperties, afterLayer.maskProperties) };
    }),
    cancelMaskPropertiesDraft: (token) => maskPropertiesDraft.cancel(token),
    toggleLayerMaskLinked: (layerId) => {
      if (maskEditLocked(get().document, layerId)) return;
      const linked = findLayerById(get().document?.layers, layerId)?.maskLinked;
      commitDocumentChange(linked ? 'Unlink layer mask' : 'Link layer mask', document => updateLayer(document, layerId, layer =>
        layer.hasMask ? { ...layer, maskLinked: !layer.maskLinked } : layer));
    },
    copyLayerMaskToClipboard: (sourceId) => {
      const snapshot = readMaskSnapshot(sourceId);
      if (snapshot) set({ maskClipboard: snapshot });
    },
    copyLayerMask: (sourceId, targetId) => {
      if (sourceId === targetId) return;
      const snapshot = readMaskSnapshot(sourceId);
      if (snapshot) get().pasteLayerMask(targetId, snapshot);
    },
    pasteLayerMask: (targetId, snapshot = get().maskClipboard ?? undefined) => {
      // The pasted document is built here, not inside the command, so the stroke settles first.
      settlePendingStroke();
      const before = get().document;
      const target = findLayerById(before?.layers, targetId);
      const bridge = get().resourceBridge;
      if (!before || !snapshot || !target || maskEditLocked(before, targetId) || !bridge?.readMaskPixels) return;
      const samePose = snapshot.raw && sameMaskPose(snapshot.raw, target) ? snapshot.raw : null;
      const growth = samePose ? null : roomForMask(before, target);
      const owner = growth?.layer ?? target;
      const room = growth && rasterizedShapeReplay(() => get().resourceBridge, target, growth);
      const mapped = samePose
        ? { width: samePose.width, height: samePose.height, data: samePose.data.slice() }
        : documentSelectionToSource(snapshot.selection, owner);
      const previous = target.hasMask ? bridge.readMaskPixels(target) : null;
      if (target.hasMask && !previous) return;
      const previousData = previous ? new Float32Array(previous.width * previous.height) : null;
      if (previous && previousData) for (let i = 0; i < previousData.length; i += 1) previousData[i] = (previous.data[i * 4] ?? 0) / 255;
      if (get().document !== before || get().resourceBridge !== bridge) return;
      const after = updateLayer(before, targetId, () => ({ ...owner, hasMask: true, maskEnabled: snapshot.enabled, maskLinked: true,
        maskProperties: snapshot.properties ? { ...snapshot.properties } : undefined }));
      if (!admitDocumentGrowthOrWarn(before, after)) return;
      const restorePrevious = (live: LayerResourceBridge): void => {
        if (previous && previousData) (live.uploadMaskTopDown ?? live.uploadMask)(targetId, previous.width, previous.height, previousData);
        else if (target.type === 'raster') live.deleteMask(targetId); else live.disposeLayer(targetId);
      };
      commitDocumentChange(snapshot === get().maskClipboard ? 'Paste layer mask' : 'Copy layer mask', () => after, () => {
        const live = get().resourceBridge;
        if (!live) throw new Error('The canvas backing store is unavailable for mask copy.');
        room?.redo();
        try {
          if (!target.hasMask) live.createMask(owner, 0);
          (live.uploadMaskTopDown ?? live.uploadMask)(targetId, mapped.width, mapped.height, mapped.data);
          if (get().resourceBridge !== live) throw new Error('The canvas backing store changed while copying the mask.');
        }
        catch (error) {
          room?.undo();
          restorePrevious(live);
          throw error;
        }
      }, () => {
        const live = get().resourceBridge;
        if (!live) throw new Error('The canvas backing store is unavailable for mask copy.');
        room?.undo();
        restorePrevious(live);
      }, undefined, mapped.data.byteLength + (previousData?.byteLength ?? 0));
    },
  };
}
