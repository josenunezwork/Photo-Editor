import type { DrawableKind } from '@/engine/Compositor';
import { noteEmptyLayer } from '@/lib/document/layerPixelRecord';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import { replaceLayers, updateLayer, type Document } from '@/model/Document';
import type { DuplicateLayerOptions, LayerDropPosition, NewGroupOptions, NewLayerOptions } from '@/model/EditorValueTypes';
import { activeLayerOf, createGroupLayer, createId, createRasterLayer, findLayerById, layerSourceSize, type Layer, type LayerColorLabel } from '@/model/Layer';
import { layerName, stringListsEqual } from '@/state/editorStateHelpers';
import { writeCutoutEdgeTiles } from '@/state/cutoutEdgeWrite';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import {
  cloneLayerForest,
  expandedLayerTreeIds,
  insertClonesAfterSourceAnchors,
  insertClonesAtDrop,
  insertLayer,
  insertionIndexAboveActive,
  insertionIndexBelowActive,
  isolateLayerVisibilityInDocument,
  layerCountHistoryLabel,
  layerFillColor,
  moveLayerSetOneStep,
  moveLayerSetToSiblingBoundary,
  normalizeSelectedLayerIds,
  normalizeLayerOperationIds,
  operationLayerIdsForRequestedLayer,
  parentBesideActive,
  parentForNewLayer,
  removeLayerForest,
  reorderLayerSet,
  restoreLayerVisibilityInDocument,
  setDocumentForLayerMutation,
  updateLayerSet,
  type LayerMutationState,
} from '@/state/layerStateHelpers';

export interface LayerBatchNamingMember {
  readonly layerId: string;
  readonly originalName: string;
  readonly name: string;
}

export interface LayerBatchNamingRequest {
  readonly expectedDocument: Document;
  readonly members: readonly LayerBatchNamingMember[];
}

export interface LayerStackSliceState extends LayerMutationState {
  document: Document | null;
  resourceBridge: LayerResourceBridge | null;
  foregroundColor: string;
  backgroundColor: string;
}

/** The layer stack: create, duplicate, delete and reorder layers, and set their per-layer flags. */
export interface LayerStackSlice {
  addLayer: (options?: NewLayerOptions) => void;
  addGroup: (options?: NewGroupOptions) => void;
  duplicateActiveLayer: (options?: DuplicateLayerOptions, includeSelection?: boolean) => void;
  deleteActiveLayer: (includeSelection?: boolean) => void;
  moveActiveLayer: (direction: -1 | 1) => void;
  moveActiveLayerToBoundary: (direction: -1 | 1) => void;
  reorderLayer: (layerId: string, targetId: string, position: LayerDropPosition) => void;
  /**
   * Showing and hiding (this, solo and Show All) is saved with the document and marks it unsaved, but is never a
   * History step and leaves Redo alone. `includeSelection` as a list names exactly the layers to change, whatever is selected.
   */
  setLayerVisibility: (layerId: string, visible: boolean, includeSelection?: boolean | readonly string[]) => void;
  isolateLayerVisibility: (layerId: string) => void;
  showAllLayers: () => void;
  setLayerLocked: (layerId: string, locked: boolean, includeSelection?: boolean | readonly string[]) => void;
  setLayerName: (layerId: string, name: string) => void;
  setLayerNames: (request: LayerBatchNamingRequest) => void;
  setLayerColorLabel: (layerId: string, colorLabel: LayerColorLabel, includeSelection?: boolean) => void;
  /** Folding is view state: saved with the document, but never a History step, and it leaves Redo alone. */
  toggleGroupCollapsed: (layerId: string) => void;
  setAllGroupsCollapsed: (collapsed: boolean) => void;
}

export interface LayerStackSlicePorts<State extends LayerStackSliceState> {
  get: () => State;
  /**
   * Settles an in-flight asynchronous stroke commit. An action that builds its after-state
   * from a document it read itself calls this BEFORE that read: the store's command core
   * settles the stroke too, but by then a snapshot taken here would already predate it.
   */
  settlePendingStroke: () => void;
  /**
   * The store's history-commit core, forwarded positionally. `options` is narrowed to the one
   * field these actions pass; `selectAfter` and `editTargetAfter` choose what is selected and
   * targeted once the command publishes, and Undo restores what was selected before.
   */
  runDocumentCommand: (
    label: string,
    buildNext: (document: Document) => Document,
    resourceDo?: (before: Document, after: Document) => void,
    resourceUndo?: (before: Document, after: Document) => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: { readonly consumesFreshCanvas?: boolean },
    selectAfter?: (before: Document, after: Document, beforeSelectedLayerIds: readonly string[]) => readonly string[],
    retainReplayWitness?: boolean,
    editTargetAfter?: { kind: DrawableKind; layerId: string },
  ) => void;
  /** Folds or opens every group that has layers in it to what the callback answers, outside History. */
  setGroupsCollapsed: (collapsedAfter: (group: Layer) => boolean) => void;
  /** Publishes a document that differs only in which layers are shown: a new revision, unsaved, but outside History. */
  changeLayerVisibility: (buildNext: (document: Document) => Document) => void;
  /** Refuses, with the store's one-shot warning, a change that would exceed the document byte budget. */
  admitDocumentGrowthOrWarn: (before: Document, after: Document) => boolean;
  renderTextLayerPixels: (layer: Layer) => void;
  renderVectorLayerPixels: (layer: Layer) => void;
}

export function createLayerStackSlice<State extends LayerStackSliceState>(ports: LayerStackSlicePorts<State>): LayerStackSlice {
  const {
    get, settlePendingStroke, runDocumentCommand, setGroupsCollapsed, changeLayerVisibility, admitDocumentGrowthOrWarn, renderTextLayerPixels, renderVectorLayerPixels,
  } = ports;
  // The visibility every layer had before the last solo, kept in memory only. It is reused only
  // while the stack still shows exactly what that solo produced; otherwise solo-off shows all.
  let soloRestore = null as {
    documentId: string;
    layerId: string;
    before: ReadonlyMap<string, boolean>;
    soloed: ReadonlyMap<string, boolean>;
  } | null;

  /**
   * Layer via Copy: a new raster layer above `source` holding only the selected pixels,
   * feathered edges included. The source is read, never written. A selection that misses
   * the layer changes nothing rather than copying the whole layer.
   */
  const copySelectionToNewLayer = (before: Document, source: Layer, name: string | undefined) => {
    const sourceSelection = documentSelectionToSource(before.selection!, source);
    const bounds = sourceSelection.bounds;
    if (!bounds) return;

    const sourceSize = layerSourceSize(source);
    const rect = { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h };
    // Coverage is top-down (row 0 is the top) like the selection; 255 erases, 0 keeps.
    const coverage = new Uint8Array(rect.w * rect.h);
    for (let y = 0; y < rect.h; y += 1) {
      const row = (rect.y + y) * sourceSelection.width + rect.x;
      for (let x = 0; x < rect.w; x += 1) {
        const selected = Math.min(1, Math.max(0, sourceSelection.data[row + x] ?? 0));
        coverage[y * rect.w + x] = Math.round((1 - selected) * 255);
      }
    }

    const layer = createRasterLayer({
      name: name?.trim() || layerName(before, 'Layer'),
      width: source.size.w,
      height: source.size.h,
      sourceSize,
      offset: { ...source.offset },
      rotation: source.rotation,
      opacity: source.opacity,
      blendMode: source.blendMode,
      parentId: source.parentId,
      aiMade: source.aiMade,
    });
    if (source.quad) layer.quad = structuredClone(source.quad);
    const index = insertionIndexAboveActive(before, layer.parentId);

    if (!admitDocumentGrowthOrWarn(before, insertLayer(before, layer, index))) {
      return;
    }

    runDocumentCommand(
      'Layer via copy',
      (document) => insertLayer(document, layer, index),
      () => {
        const bridge = get().resourceBridge;
        if (!bridge) return;

        try {
          bridge.createLayer(layer, [0, 0, 0, 0]);
          // Outside `rect` the new layer stays transparent; inside it takes the source's
          // pixels with alpha scaled by the selection.
          const written = bridge.applySelectionCoverage?.(
            layer.id, 'layer', source.id, sourceSize.w, sourceSize.h, rect, coverage, [0, 0, 0, 0], true,
          );
          if (!written) throw new Error('The selected pixels could not be copied to a new layer.');
        } catch (error) {
          bridge.disposeLayer(layer.id);
          throw error;
        }
      },
      () => get().resourceBridge?.disposeLayer(layer.id),
      undefined,
      undefined,
      undefined,
      () => [layer.id],
      false,
      { kind: 'layer', layerId: layer.id },
    );
  };

  /**
   * Layer via Cut: the selected pixels leave `source` for a copy of it, in one step. The copy keeps the mask, adjustments,
   * styles and placement, so the photo looks the same until one of the two is moved. Layers clipped to `source` stay with it: they no longer show
   * over the cut piece, which goes above them.
   */
  const cutSelectionToNewLayer = (before: Document, source: Layer, name: string | undefined, edge: DuplicateLayerOptions['edge'] = []) => {
    const { bounds, data, width } = documentSelectionToSource(before.selection!, source);
    if (!bounds) return;

    const { w, h } = layerSourceSize(source);
    const rect = { x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h };
    const taken = new Uint8Array(rect.w * rect.h);
    for (let y = 0; y < rect.h; y += 1) {
      const row = (rect.y + y) * width + rect.x;
      for (let x = 0; x < rect.w; x += 1) taken[y * rect.w + x] = Math.round(Math.min(1, Math.max(0, data[row + x] ?? 0)) * 255);
    }
    if (!taken.some((value) => value > 0)) return;
    const left = taken.map((value) => 255 - value);
    /** What the copy loses whole: the bands above, below, left and right of `rect`. */
    const outside = [
      { x: 0, y: 0, w, h: rect.y },
      { x: 0, y: rect.y + rect.h, w, h: h - rect.y - rect.h },
      { x: 0, y: rect.y, w: rect.x, h: rect.h },
      { x: rect.x + rect.w, y: rect.y, w: w - rect.x - rect.w, h: rect.h },
    ].filter((band) => band.w > 0 && band.h > 0);

    const { clones, idMap } = cloneLayerForest(before, [source.id], source.id, name?.trim() || layerName(before, 'Layer'));
    const layer = clones[0];
    const layers = insertClonesAfterSourceAnchors(before, [source.id], clones, idMap);
    if (!layer || !admitDocumentGrowthOrWarn(before, replaceLayers(before, layers, layer.id))) return;

    const backup = createId('cut-to-layer-before');
    let kept = false;
    runDocumentCommand(
      'Layer via cut',
      (document) => replaceLayers(document, layers, layer.id),
      () => {
        const bridge = get().resourceBridge;
        if (!bridge) return;
        const erase = (id: string, from: string, area: typeof rect, coverage: Uint8Array | null) => {
          if (!bridge.applySelectionCoverage?.(id, 'layer', from, w, h, area, coverage, [0, 0, 0, 0], true)) {
            throw new Error('The selected pixels could not be cut to a new layer.');
          }
        };
        try {
          if (!kept) bridge.copyLayer(source.id, backup);
          kept = true;
          bridge.duplicateLayer(source.id, layer);
          for (const band of outside) erase(layer.id, backup, band, null);
          erase(layer.id, backup, rect, left);
          writeCutoutEdgeTiles(bridge, layer.id, { w, h }, edge);
          erase(source.id, backup, rect, taken);
        } catch (error) {
          bridge.disposeLayer(layer.id);
          if (kept) bridge.restoreLayer(backup, source.id);
          throw error;
        }
      },
      () => {
        get().resourceBridge?.disposeLayer(layer.id);
        get().resourceBridge?.restoreLayer(backup, source.id);
      },
      [backup],
      w * h * 8,
      undefined,
      () => [layer.id],
      false,
      { kind: 'layer', layerId: layer.id },
    );
  };

  return {
    addLayer: (options = {}) => {
      const before = get().document;

      if (!before) {
        return;
      }

      const parentId = options.below ? activeLayerOf(before)?.parentId ?? null : parentForNewLayer(before);
      const name = options.name?.trim() || layerName(before, 'Layer');
      const fill = options.fill ?? 'transparent';
      const layer = createRasterLayer({
        name,
        width: before.width,
        height: before.height,
        parentId,
        blendMode: options.blendMode,
        opacity: options.opacity,
      });
      const index = options.below ? insertionIndexBelowActive(before) : insertionIndexAboveActive(before, layer.parentId);
      const fillColor = layerFillColor(fill, get().foregroundColor, get().backgroundColor);

      // A new layer retains a document-sized RGBA16F texture; admit that growth
      // before the bridge allocates anything or history records the command.
      if (!admitDocumentGrowthOrWarn(before, insertLayer(before, layer, index))) {
        return;
      }
      if (fill === 'transparent') noteEmptyLayer(before.id, layer.id);

      runDocumentCommand(
        options.step ?? 'Add layer',
        (document) => insertLayer(document, layer, index),
        () => {
          const bridge = get().resourceBridge;

          try {
            bridge?.createLayer(layer, fillColor);
          } catch (error) {
            // createLayer may fail after allocating the texture. Keep the
            // model/history transaction all-or-nothing by releasing its id.
            bridge?.disposeLayer(layer.id);
            throw error;
          }
        },
        () => get().resourceBridge?.disposeLayer(layer.id),
        undefined,
        undefined,
        { consumesFreshCanvas: fill !== 'transparent' },
      );
    },
    addGroup: (options = {}) => {
      const before = get().document;

      if (!before) {
        return;
      }

      const parentId = parentBesideActive(before);
      const group = createGroupLayer({
        name: options.name?.trim() || layerName(before, 'Group'),
        width: before.width,
        height: before.height,
        parentId,
      });
      const index = insertionIndexAboveActive(before, group.parentId);

      runDocumentCommand('Add group', (document) => insertLayer(document, group, index));
    },
    duplicateActiveLayer: (options = {}, includeSelection = true) => {
      settlePendingStroke();
      const beforeState = get();
      const before = beforeState.document;
      const active = activeLayerOf(before);

      if (!before || !active) {
        return;
      }

      // A cut takes from one layer; it never turns into a plain duplicate.
      if (options.cut && beforeState.selectedLayerIds.length > 1) return;

      if (options.fromSelection && before.selection?.bounds && active.type === 'raster' && beforeState.selectedLayerIds.length <= 1) {
        if (options.cut) cutSelectionToNewLayer(before, active, options.name, options.edge);
        else copySelectionToNewLayer(before, active, options.name);
        return;
      }

      const rootIds = options.moved
        ? normalizeLayerOperationIds(before, options.moved.layerIds, 'structural')
        : operationLayerIdsForRequestedLayer(
          before,
          beforeState.selectedLayerIds,
          active.id,
          'structural',
          includeSelection,
        );
      const { clones, idMap, resourcePairs } = cloneLayerForest(
        before,
        rootIds,
        active.id,
        options.name,
      );
      const layersWithClones = options.dropAt
        ? insertClonesAtDrop(before, rootIds, clones, idMap, options.dropAt)
        : insertClonesAfterSourceAnchors(before, rootIds, clones, idMap);
      if (!layersWithClones) {
        return;
      }

      const activeCloneId = idMap.get(active.id) ?? clones[0]?.id ?? null;
      const selectedCloneIds = normalizeSelectedLayerIds(
        {
          ...before,
          layers: clones,
          activeLayerId: activeCloneId,
        },
        beforeState.selectedLayerIds
          .map((layerId) => idMap.get(layerId))
          .filter((layerId): layerId is string => layerId !== undefined),
        activeCloneId,
      );

      // Every cloned raster source (and mask) is a durable GPU copy; admit the
      // whole cloned forest before the first duplicateLayer bridge call.
      if (!admitDocumentGrowthOrWarn(before, replaceLayers(before, layersWithClones, activeCloneId ?? before.activeLayerId))) {
        return;
      }

      runDocumentCommand(
        options.step ?? layerCountHistoryLabel('Duplicate', rootIds.length),
        (document) => {
          const withCopies = replaceLayers(document, layersWithClones, activeCloneId ?? document.activeLayerId);
          return options.moved ? options.moved.place(withCopies, idMap) : withCopies;
        },
        (_before, after) => {
          const bridge = get().resourceBridge;
          const allocatedIds: string[] = [];

          try {
            for (const pair of resourcePairs) {
              // Track before the call: a WebGL upload can throw after the
              // destination texture has already been inserted into the map.
              allocatedIds.push(pair.target.id);
              const copy = findLayerById(after.layers, pair.target.id) ?? pair.target;
              const from = layerSourceSize(pair.target), to = layerSourceSize(copy);
              // Other words or a larger shape can need more room than the layer they were copied with.
              if (from.w === to.w && from.h === to.h) bridge?.duplicateLayer(pair.sourceId, pair.target);
              else bridge?.createLayer(copy);
              if (copy.text !== pair.target.text) renderTextLayerPixels(copy);
              if (copy.vector !== pair.target.vector) renderVectorLayerPixels(copy);
            }
          } catch (error) {
            for (const id of allocatedIds) {
              bridge?.disposeLayer(id);
            }

            throw error;
          }
        },
        () => {
          for (const pair of resourcePairs) {
            get().resourceBridge?.disposeLayer(pair.target.id);
          }
        },
        undefined,
        undefined,
        undefined,
        () => selectedCloneIds,
        false,
        activeCloneId ? { kind: beforeState.activeEditTarget?.kind ?? 'layer', layerId: activeCloneId } : undefined,
      );
    },
    deleteActiveLayer: (includeSelection = true) => {
      const beforeState = get();
      const document = beforeState.document;

      if (!document || !document.activeLayerId) {
        return;
      }

      const rootIds = operationLayerIdsForRequestedLayer(
        document,
        beforeState.selectedLayerIds,
        document.activeLayerId,
        'structural',
        includeSelection,
      );
      const deletedIds = expandedLayerTreeIds(document, rootIds);
      const deletedLayers = document.layers.filter((layer) => deletedIds.has(layer.id));
      const effectIds = deletedLayers.flatMap((layer) => layer.effects.map((effect) => effect.id));
      const resourceBackups = deletedLayers
        .filter((layer) => layer.type === 'raster' || layer.hasMask)
        .map((layer) => ({
          layer,
          layerBackup: layer.type === 'raster' ? createId('delete-layer-backup') : null,
          maskBackup: layer.hasMask ? createId('delete-mask-backup') : null,
        }));
      let backupsCaptured = false;

      runDocumentCommand(
        layerCountHistoryLabel('Delete', rootIds.length),
        (current) => removeLayerForest(current, rootIds),
        () => {
          const bridge = get().resourceBridge;
          const newlyCaptured: string[] = [];

          try {
            if (!backupsCaptured) {
              for (const backup of resourceBackups) {
                if (backup.layerBackup) {
                  newlyCaptured.push(backup.layerBackup);
                  bridge?.copyLayer(backup.layer.id, backup.layerBackup);
                }

                if (backup.maskBackup) {
                  newlyCaptured.push(backup.maskBackup);
                  bridge?.copyMask(backup.layer.id, backup.maskBackup);
                }
              }
            }

            for (const layerId of deletedIds) {
              bridge?.disposeLayer(layerId);
            }

            bridge?.invalidateEffectCaches(effectIds);
            backupsCaptured = true;
          } catch (error) {
            for (const backupId of newlyCaptured) {
              try {
                bridge?.disposeBackup(backupId);
              } catch {
                /* Preserve the layer deletion failure. */
              }
            }

            throw error;
          }
        },
        () => {
          for (const backup of resourceBackups) {
            if (backup.layerBackup) {
              get().resourceBridge?.replaceLayer(backup.layerBackup, backup.layer.id, backup.maskBackup ?? undefined);
            } else if (backup.maskBackup) {
              // Non-raster masks live beside a dummy source texture. Recreate
              // that owner entry before copying the retained mask back.
              get().resourceBridge?.createMask(backup.layer, 1);
              get().resourceBridge?.replaceMask(backup.maskBackup, backup.layer.id);
            }
          }
        },
        resourceBackups.flatMap((backup) => [backup.layerBackup, backup.maskBackup].filter(Boolean) as string[]),
        resourceBackups.reduce((sum, backup) => {
          const sourceSize = layerSourceSize(backup.layer);
          const retainedTextures = Number(backup.layerBackup !== null) + Number(backup.maskBackup !== null);
          return sum + sourceSize.w * sourceSize.h * 8 * retainedTextures;
        }, 0),
        undefined,
        (_before, _after, selectedLayerIds) => selectedLayerIds.filter((layerId) => !deletedIds.has(layerId)),
      );
    },
    moveActiveLayer: (direction) => {
      const document = get().document;

      if (!document || !document.activeLayerId) {
        return;
      }

      runDocumentCommand(direction > 0 ? 'Move layer up' : 'Move layer down', (current) => {
        const activeId = current.activeLayerId ?? '';
        const layerIds = operationLayerIdsForRequestedLayer(current, get().selectedLayerIds, activeId, 'structural');
        return moveLayerSetOneStep(current, layerIds, direction);
      });
    },
    moveActiveLayerToBoundary: (direction) => {
      const document = get().document;

      if (!document || !document.activeLayerId) {
        return;
      }

      runDocumentCommand(direction > 0 ? 'Move layer to top' : 'Move layer to bottom', (current) => {
        const activeId = current.activeLayerId ?? '';
        const layerIds = operationLayerIdsForRequestedLayer(current, get().selectedLayerIds, activeId, 'structural');
        return moveLayerSetToSiblingBoundary(current, layerIds, direction);
      });
    },
    reorderLayer: (layerId, targetId, position) => {
      runDocumentCommand('Reorder layer', (document) => {
        const layerIds = operationLayerIdsForRequestedLayer(
          document,
          get().selectedLayerIds,
          layerId,
          'structural',
        );
        return reorderLayerSet(document, layerIds, targetId, position);
      });
    },
    setLayerVisibility: (layerId, visible, includeSelection = true) => {
      changeLayerVisibility((document) => {
        const layerIds = typeof includeSelection === 'boolean' ? operationLayerIdsForRequestedLayer(
          document,
          get().selectedLayerIds,
          layerId,
          'property',
          includeSelection,
        ) : includeSelection;
        return updateLayerSet(document, layerIds, (layer) => (
          layer.visible === visible ? layer : { ...layer, visible }
        ));
      });
    },
    isolateLayerVisibility: (layerId) => {
      const before = get().document;
      if (!before || !before.layers.some((layer) => layer.id === layerId)) return;

      const isolated = isolateLayerVisibilityInDocument(before, layerId);
      if (isolated !== before) {
        soloRestore = {
          documentId: before.id,
          layerId,
          before: new Map(before.layers.map((layer) => [layer.id, layer.visible])),
          soloed: new Map(isolated.layers.map((layer) => [layer.id, layer.visible])),
        };
        changeLayerVisibility((document) => isolateLayerVisibilityInDocument(document, layerId));
        return;
      }

      // Already soloed on this layer: the same click turns solo off.
      const snapshot = soloRestore;
      const saved = snapshot
        && snapshot.documentId === before.id
        && snapshot.layerId === layerId
        && before.layers.every((layer) => (snapshot.soloed.get(layer.id) ?? layer.visible) === layer.visible)
        ? snapshot.before
        : null;
      changeLayerVisibility((document) => restoreLayerVisibilityInDocument(document, saved));
    },
    showAllLayers: () => {
      changeLayerVisibility((document) =>
        document.layers.every((layer) => layer.visible)
          ? document
          : replaceLayers(
            document,
            document.layers.map((layer) => ({ ...layer, visible: true })),
            document.activeLayerId,
          ),
      );
    },
    setLayerLocked: (layerId, locked, includeSelection = true) => {
      settlePendingStroke();
      const before = get().document;
      if (!before) return;
      const layerIds = [...new Set(typeof includeSelection === 'boolean' ? operationLayerIdsForRequestedLayer(
        before,
        get().selectedLayerIds,
        layerId,
        'property',
        includeSelection,
      ) : includeSelection)];
      const changedCount = layerIds.filter((id) => {
        const layer = findLayerById(before.layers, id);
        return layer !== undefined && layer.locked !== locked;
      }).length;
      runDocumentCommand(layerCountHistoryLabel(locked ? 'Lock' : 'Unlock', changedCount), (document) =>
        updateLayerSet(document, layerIds, (layer) => (
          layer.locked === locked ? layer : { ...layer, locked }
        )),
      );
    },
    setLayerName: (layerId, name) => {
      const trimmed = name.trim();
      const document = get().document;
      const layer = document ? findLayerById(document.layers, layerId) : undefined;

      if (!trimmed || !layer || layer.name === trimmed) {
        return;
      }

      runDocumentCommand('Rename layer', (document) =>
        updateLayer(document, layerId, (layer) => ({ ...layer, name: trimmed })),
      );
    },
    setLayerNames: (request) => {
      const state = get();
      const document = state.document;
      if (!document || document !== request.expectedDocument || request.members.length === 0
        || request.members.length !== state.selectedLayerIds.length) return;
      const layers = new Map(document.layers.map((layer) => [layer.id, layer]));
      const selected = new Set(state.selectedLayerIds);
      if (layers.size !== document.layers.length || selected.size !== state.selectedLayerIds.length) return;
      const names = new Map<string, string>();
      for (const member of request.members) {
        if (typeof member.layerId !== 'string' || !member.layerId.trim() || names.has(member.layerId)
          || !selected.has(member.layerId) || typeof member.originalName !== 'string'
          || typeof member.name !== 'string' || !member.name.trim()) return;
        const layer = layers.get(member.layerId);
        if (!layer || layer.name !== member.originalName) return;
        names.set(member.layerId, member.name === layer.name ? layer.name : member.name.trim());
      }
      if (![...names].some(([id, name]) => layers.get(id)?.name !== name)) return;
      runDocumentCommand('Rename layers', (before) => {
        if (before !== document || get().selectedLayerIds !== state.selectedLayerIds) return before;
        const after = updateLayerSet(before, [...names.keys()], (layer) => {
          const name = names.get(layer.id)!;
          return layer.name === name ? layer : { ...layer, name };
        });
        // replaceLayers may normalize legacy metadata; naming must never publish that repair.
        const sameFields = (a: object, b: object, except: readonly PropertyKey[]) => {
          const keys = Reflect.ownKeys(a);
          return keys.length === Reflect.ownKeys(b).length && keys.every((key) => Object.hasOwn(b, key)
            && (except.includes(key) || Object.is(Reflect.get(a, key), Reflect.get(b, key))));
        };
        if (after === before || after.revision !== before.revision + 1
          || !sameFields(before, after, ['layers', 'revision']) || after.layers.length !== before.layers.length
          || !before.layers.every((layer, index) => {
            const next = after.layers[index];
            return next !== undefined && sameFields(layer, next, ['name'])
              && next.name === (names.get(layer.id) ?? layer.name);
          })) return before;
        const context = setDocumentForLayerMutation(after, state, state.selectedLayerIds);
        if (context.activeLayerId !== state.activeLayerId || !stringListsEqual(context.selectedLayerIds, state.selectedLayerIds)
          || context.activeEditTarget?.kind !== state.activeEditTarget?.kind
          || context.activeEditTarget?.layerId !== state.activeEditTarget?.layerId
          || context.selectedEffectId !== state.selectedEffectId || context.effectSoloTarget !== state.effectSoloTarget
          || context.compareEffectsEnabled !== state.compareEffectsEnabled || context.compareEffectsPeek !== state.compareEffectsPeek) return before;
        return after;
      });
    },
    setLayerColorLabel: (layerId, colorLabel, includeSelection = true) => {
      runDocumentCommand('Change layer color label', (document) => {
        const layer = findLayerById(document.layers, layerId);

        if (!layer) {
          return document;
        }

        const layerIds = operationLayerIdsForRequestedLayer(
          document,
          get().selectedLayerIds,
          layerId,
          'property',
          includeSelection,
        );
        // updateLayerSet returns the same document when no layer changed, so an all-no-op label
        // still pushes no command — the same guarantee the single-layer early return gives.
        return updateLayerSet(document, layerIds, (current) => (
          current.colorLabel === colorLabel ? current : { ...current, colorLabel }
        ));
      });
    },
    toggleGroupCollapsed: (layerId) => setGroupsCollapsed((group) => (group.id === layerId ? !group.collapsed : group.collapsed)),
    setAllGroupsCollapsed: (collapsed) => setGroupsCollapsed(() => collapsed),
  };
}
